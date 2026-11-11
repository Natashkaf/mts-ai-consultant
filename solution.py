import csv
import io
import math
import os
import re
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor

import httpx

DATA_DIR = os.getenv("DATA_DIR", "data")
BASE_URL = (os.getenv("LLM_BASE_URL") or os.getenv("OPENAI_BASE_URL") or "").rstrip("/")
API_KEY = os.getenv("LLM_API_KEY") or os.getenv("OPENAI_API_KEY") or ""
LLM_MODEL = (
    os.getenv("LLM_MODEL") or os.getenv("OPENAI_MODEL") or os.getenv("GEN_MODEL") or "qwen/qwen3.8-27b"
)
EMB_MODEL = os.getenv("EMB_MODEL") or "BAAI/bge-m3"
RERANKER_MODEL = os.getenv("RERANKER_MODEL") or ""


def _int_env(name, default):
    try:
        return int(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


def _float_env(name, default):
    try:
        return float(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


TEMPERATURE = _float_env("TEMPERATURE", 0.1)
MAX_TOKENS = max(_int_env("MAX_TOKENS", 800), 800)
TOP_K = min(max(_int_env("TOP_K", 6), 3), 8)
RERANKER_TOP_N = min(max(_int_env("RERANKER_TOP_N", TOP_K), 3), 8)
MAX_WORKERS = min(max(_int_env("MAX_WORKERS", 8), 1), 16)

TOTAL_BUDGET_S = 17 * 60
CHUNK_LIMIT = 1400
CANDIDATES = 20
REFUSAL = "В моей базе знаний нет информации по этому вопросу. Предлагаю связаться со специалистом Energytool, он уточнит детали."

SYSTEM_PROMPT = """Ты — ИИ-консультант сайта МТС Energytool. Ты помогаешь бизнесу подобрать решение по электроэнергии и объясняешь простым языком.

Правила:
1. Факты о продуктах, ценах, сроках, условиях, ограничениях и законодательстве бери ТОЛЬКО из блока «Материалы базы знаний». Знания об энергетике из других источников не используй.
2. Отвечай по существу и с конкретикой из материалов (цифры, условия, названия решений). Обычно 3–6 предложений, не больше 150 слов. Без вступлений вроде «Согласно материалам».
3. Если материалы отвечают лишь частично, ответь на то, что подтверждено, и прямо скажи, чего в базе нет.
4. Если ответа в материалах нет совсем, скажи об этом прямо и предложи связаться со специалистом. Ничего не придумывай.
5. Если для точного ответа не хватает данных о клиенте (тип объекта, мощность, регион, ценовая категория, приборы учёта и т. п.), дай то, что можно сказать сейчас, и задай ОДИН уточняющий вопрос в конце.
6. Не обещай экономию, сроки, цены и результаты, которых нет в материалах.
7. Учитывай историю диалога. Отвечай на последнюю реплику клиента и не повторяй то, что уже сказано.
8. Не проси контакты, если клиент об этом не просил. Если клиент не хочет оставлять телефон, не настаивай и помоги по сути.
9. Пиши только на русском языке, обычным текстом, без заголовков. Короткие списки допустимы."""

STOPWORDS = set(
    "и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще "
    "нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом "
    "себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под "
    "будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда "
    "зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая "
    "много разве три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно "
    "всю между это ваш наш нам вас хотим хочу можете можно ли ли".split()
)


def _clean_md(text):
    lines = []
    for line in text.replace("\r", "").split("\n"):
        if re.fullmatch(r"[\s\-=|]+", line) and line.strip():
            continue
        line = line.strip()
        if line and not re.match(r"^([-*•]|\d+[.)])\s", line):
            line = re.sub(r"\s{3,}", " | ", line)
        line = line.replace("**", "")
        lines.append(line)
    return "\n".join(lines)


def _split_long(text, limit):
    if len(text) <= limit:
        return [text]
    parts, cur = [], ""
    for block in re.split(r"\n\s*\n", text):
        while len(block) > limit:
            cut = block.rfind(". ", 0, limit)
            cut = cut + 1 if cut > limit // 3 else limit
            if cur:
                parts.append(cur)
                cur = ""
            parts.append(block[:cut].strip())
            block = block[cut:].strip()
        if len(cur) + len(block) + 2 > limit and cur:
            parts.append(cur)
            cur = block
        else:
            cur = f"{cur}\n\n{block}" if cur else block
    if cur:
        parts.append(cur)
    return [p for p in parts if p.strip()]


def _chunk_markdown(filename, raw):
    sections, stack, body = [], [], []
    title = None

    def flush():
        text = "\n".join(body).strip()
        if text:
            sections.append((" > ".join(h for _, h in stack), text))
        body.clear()

    for line in raw.split("\n"):
        m = re.match(r"^(#{1,4})\s+(.*)$", line)
        if m:
            flush()
            level, head = len(m.group(1)), m.group(2).strip()
            if title is None:
                title = head
            stack[:] = [(lv, h) for lv, h in stack if lv < level]
            stack.append((level, head))
        else:
            body.append(line)
    flush()

    merged = []
    for path, text in sections:
        if merged and len(text) < 150 and len(merged[-1][1]) + len(text) < CHUNK_LIMIT:
            merged[-1] = (merged[-1][0], merged[-1][1] + "\n" + (f"{path}: " if path else "") + text)
        else:
            merged.append((path, text))

    chunks = []
    for path, text in merged:
        for piece in _split_long(_clean_md(text), CHUNK_LIMIT):
            if len(piece.strip()) < 40:
                continue
            head = f"[{filename.split('/')[-1]}] {path}".strip()
            chunks.append({"source": filename, "title": path or (title or ""), "text": f"{head}\n{piece}"})
    return chunks


def load_chunks():
    candidates = [
        os.path.join(DATA_DIR, "knowledge-base.zip"),
        os.path.join("data", "knowledge-base.zip"),
        "knowledge-base.zip",
    ]
    chunks = []
    for path in candidates:
        if not os.path.exists(path):
            continue
        with zipfile.ZipFile(path) as z:
            for name in sorted(z.namelist()):
                if name.endswith("/") or not name.lower().endswith((".md", ".txt")):
                    continue
                raw = z.read(name).decode("utf-8", errors="replace")
                chunks.extend(_chunk_markdown(name, raw))
        break
    return chunks


def tokenize(text):
    out = []
    for w in re.findall(r"\w+", text.lower().replace("ё", "е")):
        if w in STOPWORDS or len(w) < 2:
            continue
        out.append(w[:5] if len(w) > 5 else w)
    return out


class Index:
    def __init__(self, chunks):
        self.chunks = chunks
        self.docs = [tokenize(c["text"]) + tokenize(c["title"]) * 2 for c in chunks]
        self.N = len(chunks)
        self.avgdl = (sum(len(d) for d in self.docs) / self.N) if self.N else 1.0
        self.tf = []
        df = {}
        for d in self.docs:
            counts = {}
            for t in d:
                counts[t] = counts.get(t, 0) + 1
            self.tf.append(counts)
            for t in counts:
                df[t] = df.get(t, 0) + 1
        self.idf = {t: math.log(1 + (self.N - n + 0.5) / (n + 0.5)) for t, n in df.items()}
        self.vectors = None

    def bm25(self, query):
        q = tokenize(query)
        scores = []
        for i, counts in enumerate(self.tf):
            dl = len(self.docs[i]) or 1
            s = 0.0
            for t in q:
                f = counts.get(t)
                if f:
                    s += self.idf[t] * f * 2.5 / (f + 1.5 * (0.25 + 0.75 * dl / self.avgdl))
            scores.append(s)
        return scores


_client = httpx.Client(timeout=httpx.Timeout(60.0, connect=15.0), limits=httpx.Limits(max_connections=32))
_state = {"index": None, "thinking_kw": True, "rerank": bool(RERANKER_MODEL), "dense": True}
_lock = threading.Lock()
_START = time.time()


def _headers():
    return {"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"}


def _post(path, payload, retries=3, timeout=60.0):
    last = None
    for attempt in range(retries + 1):
        if time.time() - _START > TOTAL_BUDGET_S:
            break
        try:
            r = _client.post(f"{BASE_URL}{path}", headers=_headers(), json=payload, timeout=timeout)
            if r.status_code == 429 or r.status_code >= 500:
                last = RuntimeError(f"HTTP {r.status_code}")
                time.sleep(min(2 ** attempt, 8))
                continue
            return r
        except (httpx.TransportError, httpx.TimeoutException) as e:
            last = e
            time.sleep(min(2 ** attempt, 8))
    raise last or RuntimeError("deadline")


def _embed(texts):
    r = _post("/embeddings", {"model": EMB_MODEL, "input": texts}, timeout=120.0)
    r.raise_for_status()
    data = sorted(r.json()["data"], key=lambda x: x["index"])
    out = []
    for item in data:
        v = item["embedding"]
        n = math.sqrt(sum(x * x for x in v)) or 1.0
        out.append([x / n for x in v])
    return out


def _build_dense(index):
    if not BASE_URL:
        _state["dense"] = False
        return
    try:
        vectors = []
        texts = [c["text"][:2000] for c in index.chunks]
        for i in range(0, len(texts), 32):
            vectors.extend(_embed(texts[i : i + 32]))
        index.vectors = vectors
    except Exception as e:
        print(f"[warn] embeddings off: {e}")
        _state["dense"] = False


def get_index():
    with _lock:
        if _state["index"] is None:
            idx = Index(load_chunks())
            print(f"[info] chunks: {idx.N}")
            if idx.N:
                _build_dense(idx)
            _state["index"] = idx
        return _state["index"]


def _rank(scores):
    order = sorted(range(len(scores)), key=lambda i: scores[i], reverse=True)
    return {i: r for r, i in enumerate(order)}


def retrieve(index, query):
    if not index.N:
        return []
    bm = index.bm25(query)
    bm_rank = _rank(bm)
    fused = {i: 1.0 / (60 + r) for i, r in bm_rank.items() if bm[i] > 0}
    if index.vectors is not None and _state["dense"]:
        try:
            qv = _embed([query[:2000]])[0]
            sims = [sum(a * b for a, b in zip(qv, v)) for v in index.vectors]
            for i, r in _rank(sims).items():
                fused[i] = fused.get(i, 0.0) + 1.0 / (60 + r)
        except Exception as e:
            print(f"[warn] query embedding failed: {e}")
    ids = sorted(fused, key=fused.get, reverse=True)[:CANDIDATES]
    if not ids:
        return []
    if _state["rerank"] and len(ids) > RERANKER_TOP_N:
        try:
            r = _post(
                "/rerank",
                {
                    "model": RERANKER_MODEL,
                    "query": query[:2000],
                    "documents": [index.chunks[i]["text"][:1800] for i in ids],
                    "top_n": RERANKER_TOP_N,
                },
                retries=1,
                timeout=40.0,
            )
            r.raise_for_status()
            res = r.json().get("results") or r.json().get("data")
            res = sorted(res, key=lambda x: x.get("relevance_score", x.get("score", 0)), reverse=True)
            return [index.chunks[ids[x["index"]]] for x in res[:TOP_K]]
        except Exception as e:
            print(f"[warn] rerank off: {e}")
            _state["rerank"] = False
    return [index.chunks[i] for i in ids[:TOP_K]]


TURN_RE = re.compile(r"^\s*(Пользователь|Клиент|User|Ассистент|Консультант|Бот|Assistant)\s*:\s*", re.I | re.M)


def parse_question(raw):
    raw = (raw or "").strip()
    marks = list(TURN_RE.finditer(raw))
    if not marks:
        return [], raw
    turns = []
    for i, m in enumerate(marks):
        end = marks[i + 1].start() if i + 1 < len(marks) else len(raw)
        role = "assistant" if m.group(1).lower() in ("ассистент", "консультант", "бот", "assistant") else "user"
        turns.append({"role": role, "content": raw[m.end() : end].strip()})
    while turns and turns[-1]["role"] != "user":
        turns.pop()
    if not turns:
        return [], raw
    last = turns.pop()
    return turns, last["content"]


def _search_query(history, question):
    users = [t["content"] for t in history if t["role"] == "user"]
    prev = users[:1] + [u for u in users[-2:] if u not in users[:1]]
    return " ".join([question, question] + prev)


def _strip_output(text):
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S | re.I)
    text = re.sub(r"<think>.*", "", text, flags=re.S | re.I)
    text = re.sub(r"\*\*(.*?)\*\*", r"\1", text)
    text = re.sub(r"^#{1,6}\s*", "", text, flags=re.M)
    return text.strip()


def _has_cjk(text):
    return bool(re.search(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]", text))


def _llm(messages):
    for _ in range(2):
        payload = {"model": LLM_MODEL, "messages": messages, "temperature": TEMPERATURE, "max_tokens": MAX_TOKENS}
        if _state["thinking_kw"]:
            payload["chat_template_kwargs"] = {"enable_thinking": False}
        r = _post("/chat/completions", payload, retries=3, timeout=90.0)
        if r.status_code == 400 and "chat_template_kwargs" in payload:
            _state["thinking_kw"] = False
            continue
        r.raise_for_status()
        msg = r.json()["choices"][0]["message"]
        return _strip_output(msg.get("content") or "")
    raise RuntimeError("llm request rejected")


def _fallback_text(chunks):
    if not chunks:
        return REFUSAL
    body = chunks[0]["text"].split("\n", 1)[-1].strip()
    return (body[:600].rsplit(" ", 1)[0] + "…") if len(body) > 600 else body


def build_messages(history, question, chunks):
    context = "\n\n---\n\n".join(c["text"] for c in chunks)
    hist = "\n".join(
        f"{'Клиент' if t['role'] == 'user' else 'Консультант'}: {t['content']}" for t in history[-8:]
    )
    parts = [f"Материалы базы знаний:\n{context}"]
    if hist:
        parts.append(f"История диалога:\n{hist}")
    parts.append(f"Последняя реплика клиента:\n{question}")
    return [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": "\n\n".join(parts)},
    ]


def answer(history, question):
    t0 = time.perf_counter()
    history = [{"role": h["role"], "content": h["content"]} for h in (history or [])]
    index = get_index()
    t1 = time.perf_counter()
    chunks = retrieve(index, _search_query(history, question))
    t2 = time.perf_counter()

    text = ""
    if not chunks:
        text = REFUSAL
    elif time.time() - _START > TOTAL_BUDGET_S or not BASE_URL:
        text = _fallback_text(chunks)
    else:
        try:
            text = _llm(build_messages(history, question, chunks))
            if _has_cjk(text):
                msgs = build_messages(history, question, chunks)
                msgs[-1]["content"] += "\n\nОтветь только на русском языке."
                text = _llm(msgs)
                if _has_cjk(text):
                    text = re.sub(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+", "", text).strip()
        except Exception as e:
            print(f"[warn] llm failed: {e}")
            text = ""
        if not text:
            text = _fallback_text(chunks)
    t3 = time.perf_counter()

    return {
        "text": text,
        "sources": [{"doc": c["source"], "section": c["title"]} for c in chunks],
        "timings": {
            "index_ms": round((t1 - t0) * 1000, 1),
            "retrieve_ms": round((t2 - t1) * 1000, 1),
            "generate_ms": round((t3 - t2) * 1000, 1),
            "total_ms": round((t3 - t0) * 1000, 1),
        },
    }


def solve(raw_question):
    history, question = parse_question(raw_question)
    try:
        text = answer(history, question)["text"]
    except Exception as e:
        print(f"[warn] solve failed: {e}")
        text = REFUSAL
    text = (text or "").strip() or REFUSAL
    return text[:10000]


def _read_questions():
    path = os.path.join(DATA_DIR, "questions.csv")
    if not os.path.exists(path):
        path = os.path.join("data", "questions.csv")
    with open(path, "r", encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def main():
    rows = _read_questions()
    get_index()
    answers = {}

    def work(row):
        answers[row["id"]] = solve(row["question"])

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        list(pool.map(work, rows))

    seen = set()
    with open("submission.csv", "w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["id", "answer"])
        for row in rows:
            rid = row["id"]
            if rid in seen:
                continue
            seen.add(rid)
            writer.writerow([rid, answers.get(rid) or REFUSAL])
    print(f"done: {len(seen)} answers")


if __name__ == "__main__":
    main()
