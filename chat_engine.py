import csv
import difflib
import math
import os
import re
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor

import httpx

try:
    from dotenv import load_dotenv

    load_dotenv()
except Exception:
    pass

DATA_DIR = os.getenv("DATA_DIR", "data")
BASE_URL = (os.getenv("LLM_BASE_URL") or os.getenv("OPENAI_BASE_URL") or "").rstrip("/")
API_KEY = os.getenv("LLM_API_KEY") or os.getenv("OPENAI_API_KEY") or ""
LLM_MODEL = (
    os.getenv("LLM_MODEL") or os.getenv("OPENAI_MODEL") or os.getenv("GEN_MODEL") or "qwen/qwen3.8-27b"
)
EMB_MODEL = os.getenv("EMB_MODEL") or "BAAI/bge-m3"
RERANKER_MODEL = os.getenv("RERANKER_MODEL") or ""
# auto | ollama | openai. "auto" detects Ollama and then uses its native API, because the
# OpenAI-compatible Ollama endpoint ignores the context size and silently cuts long prompts.
LLM_BACKEND = (os.getenv("LLM_BACKEND") or "auto").lower()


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
MAX_TOKENS = min(max(_int_env("MAX_TOKENS", 900), 500), 2000)
NUM_CTX = min(max(_int_env("LLM_NUM_CTX", 8192), 4096), 32768)
TOP_K = min(max(_int_env("TOP_K", 8), 3), 12)
RERANKER_TOP_N = min(max(_int_env("RERANKER_TOP_N", TOP_K), 3), 12)
MAX_WORKERS = min(max(_int_env("MAX_WORKERS", 8), 1), 16)
DENSE_MIN_SIM = _float_env("DENSE_MIN_SIM", 0.35)

# Batch-only time budget (main()). The API never runs under a deadline.
BATCH_BUDGET_S = 17 * 60
CHUNK_LIMIT = 1400
CANDIDATES = 20
# Characters of recent dialog passed verbatim as chat turns. From older turns only the client's
# own messages are kept (in half this budget), so facts stated early are not lost.
HISTORY_BUDGET = max(_int_env("HISTORY_BUDGET", 6000), 1000)
REFUSAL = "В моей базе знаний нет информации по этому вопросу. Предлагаю связаться со специалистом Energytool, он уточнит детали."
GREETING_REPLY = (
    "Здравствуйте! Я консультант МТС EnergyTool. Подскажу по учёту электроэнергии, выходу на оптовый рынок, "
    "снижению затрат и солнечным станциям. Расскажите, какая у вас задача?"
)
UNCLEAR_REPLY = "Не совсем понял сообщение. Уточните, пожалуйста, что вас интересует?"
NO_DIALOG_SUMMARY = (
    "Запрос: клиент оставил заявку, не задав вопросов консультанту.\n"
    "Следующий шаг: связаться с клиентом и выяснить задачу."
)

SYSTEM_PROMPT = """Ты — консультант МТС EnergyTool. Собеседник — представитель бизнеса: предприятия, сетевой или сбытовой организации. Твоя задача — точно и по существу ответить на его вопрос по материалам базы знаний и подсказать разумный следующий шаг.

Направления МТС EnergyTool: сопровождение выхода на оптовый рынок электроэнергии, облачная платформа учёта, распознавание показаний по фотографии, поиск коммерческих потерь, сетевые и гибридные солнечные станции.

Как отвечать:
1. Первой фразой дай прямой ответ на заданный вопрос с главным фактом из материалов. Если вопрос подразумевает «да» или «нет», начни с «Да», «Нет» или «Да, но…»; если вопрос «что», «как», «с чего начать» — сразу назови суть. Не начинай с общих рассуждений и не пересказывай вопрос.
2. Затем дай 2–4 конкретных факта из материалов, которые важны именно для этой ситуации: условия, ограничения, оговорки, цифры, что входит и что не входит в услугу. Числа и формулировки переноси из материалов точно.
3. Учитывай всё, что клиент сообщил раньше в диалоге (тип объекта, мощность, цель, данные), и отвечай на его последний вопрос в этом контексте. Не спрашивай то, что он уже сказал.
4. Закончи полезным следующим шагом, если он уместен: например, бесплатная предварительная оценка по данным объекта или что подготовить. Если клиент не готов оставлять контакты, не настаивай — просто объясни по существу.

Достоверность:
- Факты о продуктах, ценах, сроках, условиях, ограничениях и законодательстве бери только из блока «Материалы к этому сообщению». Не достраивай по общим знаниям.
- Если о том, что спрашивает клиент (конкретная услуга, способ, возможность, параметр), в материалах ничего не сказано, не утверждай ни «да», ни «нет» и не придумывай подробностей: прямо скажи, что в материалах этого нет и вопрос уточнит специалист, и предложи то близкое, что в материалах есть.
- Цифры относи строго к тому, к чему они относятся в материалах (например, точность для электроэнергии не переносится на воду). Не придумывай цифры и сроки, которых нет в материалах.
- Если материалы отвечают на вопрос частично, дай подтверждённую часть и прямо назови, что уточняется отдельно.
- Ориентировочные цифры подавай как ориентир, а не обещание. Не обещай экономию, сроки, цены и результат для конкретного объекта.
- МТС не продаёт электроэнергию и не является поставщиком. Не называй компании-клиентов, производителей и подрядчиков, не раскрывай внутренние алгоритмы. Не выдумывай названия, телефоны, адреса и ссылки.
- Если вопрос не про энергетику и МТС EnergyTool, вежливо скажи, что консультируешь только по этим темам.

Стиль:
- Только русский язык, на «вы», по-деловому и дружелюбно.
- 3–6 предложений, до 150 слов. Короткий список через «-» допустим, если перечисляешь условия или данные.
- Без приветствий в продолжающемся диалоге, без вступлений вроде «Согласно материалам», без заголовков и markdown-разметки."""

SUMMARY_PROMPT = """Ты готовишь резюме диалога клиента с онлайн-консультантом МТС EnergyTool для менеджера, который будет связываться с клиентом. Менеджер не будет читать переписку, поэтому резюме должно само по себе объяснять ситуацию клиента и что делать дальше.

Правила:
- Это пересказ сути своими словами, а не копия реплик и не поочерёдный список сообщений.
- Используй только то, что есть в диалоге. Ничего не додумывай. Неподтверждённое помечай («со слов клиента», «не уточнено»).
- Различай, что сообщил клиент и что ответил консультант.
- Если клиент менял требования, укажи актуальный вариант и коротко отметь, что раньше было иначе.
- Убери приветствия, повторы, бессмысленные и не относящиеся к делу сообщения.
- Сохраняй конкретику так, как её назвал клиент: цифры, мощность, регион, тип объекта, сроки, бюджет.
- Не указывай телефоны, почту и другие контакты.
- Пиши по-русски, кратко, обычным текстом без markdown (без ** и #).

Формат — три раздела в этом порядке, каждый с новой строки:
Запрос: 1–2 предложения — чего хочет клиент и зачем.
Объект и детали: факты об организации, объекте, требованиях и что уже обсудили с консультантом. Если деталей нет — «не уточнены».
Следующий шаг: на чём остановились, какие вопросы открыты и что сделать менеджеру.
Объём — до 120 слов."""

NOTES_PROMPT = """Сожми фрагмент диалога клиента с консультантом МТС EnergyTool в короткие заметки для дальнейшего резюме.
Сохрани только существенное: чего хочет клиент, факты об объекте и ситуации (с цифрами), требования и их изменения, ключевые ответы консультанта, договорённости и открытые вопросы. Приветствия, повторы и бессмыслицу убери. Ничего не додумывай.
Пиши по-русски, списком через «- », до 120 слов."""

STOPWORDS = set(
    "и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще "
    "нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом "
    "себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под "
    "будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда "
    "зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая "
    "много разве три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно "
    "всю между это ваш наш нам вас хотим хочу можете можно ли ли такое такие какие какое каких каков расскажите подскажите скажите пожалуйста".split()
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


# --------------------------------------------------------------------------- LLM transport

_client = httpx.Client(timeout=httpx.Timeout(60.0, connect=15.0), limits=httpx.Limits(max_connections=32))
_state = {
    "index": None,
    "thinking_kw": True,
    "rerank": bool(RERANKER_MODEL),
    "dense": True,
    # None until first use: whether to talk to Ollama's native /api/chat.
    "native": None,
    "native_think": True,
}
_lock = threading.Lock()
_deadline = {"at": None}


class LLMError(RuntimeError):
    pass


class LLMUnavailable(RuntimeError):
    """The model could not produce an answer. The API turns this into a 503."""


def llm_configured():
    return bool(BASE_URL)


def _past_deadline():
    return _deadline["at"] is not None and time.time() > _deadline["at"]


def _headers():
    return {"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"}


def _post(url, payload, retries=3, timeout=60.0):
    last = None
    for attempt in range(retries + 1):
        if _past_deadline():
            break
        try:
            r = _client.post(url, headers=_headers(), json=payload, timeout=timeout)
            if r.status_code == 429 or r.status_code >= 500:
                last = LLMError(f"HTTP {r.status_code}: {r.text[:200]}")
                time.sleep(min(2 ** attempt, 8))
                continue
            return r
        except (httpx.TransportError, httpx.TimeoutException) as e:
            last = e
            time.sleep(min(2 ** attempt, 8))
    raise last or LLMError("deadline")


def _ollama_root():
    return BASE_URL[:-3] if BASE_URL.endswith("/v1") else BASE_URL


def _use_native():
    if _state["native"] is None:
        if LLM_BACKEND in ("ollama", "openai"):
            native = LLM_BACKEND == "ollama"
        else:
            # Decided from the URL only: probing the server would cost a request on every start
            # and misfire on proxies. Set LLM_BACKEND=ollama for a non-standard Ollama address.
            native = bool(BASE_URL) and (":11434" in BASE_URL or "ollama" in BASE_URL.lower())
        _state["native"] = native
        print(f"[info] llm backend: {'ollama-native' if native else 'openai-compatible'} ({LLM_MODEL})")
    return _state["native"]


def _chat(messages, max_tokens=None, temperature=None, timeout=120.0):
    """Single chat completion. Raises LLMError/httpx errors on failure."""
    if not BASE_URL:
        raise LLMError("LLM_BASE_URL is not configured")
    max_tokens = max_tokens or MAX_TOKENS
    temperature = TEMPERATURE if temperature is None else temperature
    if _use_native():
        for _ in range(2):
            payload = {
                "model": LLM_MODEL,
                "messages": messages,
                "stream": False,
                "keep_alive": "30m",
                "options": {"num_ctx": NUM_CTX, "temperature": temperature, "num_predict": max_tokens},
            }
            if _state["native_think"]:
                payload["think"] = False
            r = _post(f"{_ollama_root()}/api/chat", payload, retries=2, timeout=timeout)
            # Models without a thinking mode may reject the "think" field.
            if r.status_code == 400 and "think" in payload and "think" in r.text.lower():
                _state["native_think"] = False
                continue
            if r.status_code >= 400:
                raise LLMError(f"HTTP {r.status_code}: {r.text[:200]}")
            return _strip_output(r.json().get("message", {}).get("content") or "")
        raise LLMError("llm request rejected")

    for _ in range(2):
        payload = {"model": LLM_MODEL, "messages": messages, "temperature": temperature, "max_tokens": max_tokens}
        if _state["thinking_kw"]:
            payload["chat_template_kwargs"] = {"enable_thinking": False}
        r = _post(f"{BASE_URL}/chat/completions", payload, retries=2, timeout=timeout)
        if r.status_code == 400 and "chat_template_kwargs" in payload:
            _state["thinking_kw"] = False
            continue
        if r.status_code >= 400:
            raise LLMError(f"HTTP {r.status_code}: {r.text[:200]}")
        msg = r.json()["choices"][0]["message"]
        return _strip_output(msg.get("content") or "")
    raise LLMError("llm request rejected")


def _embed(texts):
    r = _post(f"{BASE_URL}/embeddings", {"model": EMB_MODEL, "input": texts}, timeout=120.0)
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
        print(f"[warn] embeddings off ({EMB_MODEL}), using BM25 only: {e}")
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


# --------------------------------------------------------------------------- retrieval


def _rank(scores):
    order = sorted(range(len(scores)), key=lambda i: scores[i], reverse=True)
    return {i: r for r, i in enumerate(order)}


CONTEXT_WEIGHT = 1.0


def retrieve(index, query, context=""):
    """Hybrid BM25 + dense retrieval. `context` (earlier dialog turns) is added to the BM25 scores
    with a lower weight, so a vague last message ("таких данных хватит?") still finds its topic
    while the last message itself keeps priority."""
    if not index.N or not query.strip():
        return []
    bm = index.bm25(query)
    if context.strip():
        bm = [a + CONTEXT_WEIGHT * b for a, b in zip(bm, index.bm25(context))]
    bm_rank = _rank(bm)
    fused = {i: 1.0 / (60 + r) for i, r in bm_rank.items() if bm[i] > 0}
    if index.vectors is not None and _state["dense"]:
        try:
            dense_query = f"{context[-1200:]}\n{query}" if context.strip() else query
            qv = _embed([dense_query[-2000:]])[0]
            sims = [sum(a * b for a, b in zip(qv, v)) for v in index.vectors]
            for i, r in _rank(sims).items():
                # Without a floor every chunk gets a dense vote, so "привет" would still
                # pull in unrelated material.
                if sims[i] >= DENSE_MIN_SIM:
                    fused[i] = fused.get(i, 0.0) + 1.0 / (60 + r)
        except Exception as e:
            print(f"[warn] query embedding failed: {e}")
    ids = sorted(fused, key=fused.get, reverse=True)[:CANDIDATES]
    if not ids:
        return []
    if _state["rerank"] and len(ids) > RERANKER_TOP_N:
        try:
            r = _post(
                f"{BASE_URL}/rerank",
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


FOLLOWUP_RE = re.compile(
    r"^\s*(а|и|ну|тогда|ещё|еще|так|значит)\b"
    r"|\b(это|этого|этому|этом|эту|эти|этих|он|она|оно|они|его|её|ее|их|него|неё|них|там|туда|тот|та|те)\b",
    re.I,
)


def _search_query(history, question):
    """Retrieval query for the latest message. An earlier client message is added only when the
    new one reads as a continuation ("а сколько это стоит?"), so an old topic does not leak into
    every later search."""
    query = f"{question} {question}"
    if len(tokenize(question)) > 3 and not FOLLOWUP_RE.search(question):
        return query
    for t in reversed(history):
        if t["role"] == "user" and len(tokenize(t["content"])) >= 2:
            return f"{query} {t['content']}"
    return query


def _context_query(history):
    """Earlier dialog for retrieval: the client's last messages and the consultant's last reply."""
    users = [t["content"] for t in history if t["role"] == "user"][-3:]
    bots = [_cut(t["content"], 600) for t in history if t["role"] == "assistant"][-1:]
    return " ".join(users + bots)


def _strip_output(text):
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S | re.I)
    text = re.sub(r"<think>.*", "", text, flags=re.S | re.I)
    text = re.sub(r"\*\*(.*?)\*\*", r"\1", text)
    text = re.sub(r"^#{1,6}\s*", "", text, flags=re.M)
    return text.strip()


CJK_RE = re.compile(r"[぀-ヿ㐀-鿿가-힯]")


def _has_cjk(text):
    return bool(CJK_RE.search(text))


def _fallback_text(chunks):
    if not chunks:
        return REFUSAL
    body = chunks[0]["text"].split("\n", 1)[-1].strip()
    return (body[:600].rsplit(" ", 1)[0] + "…") if len(body) > 600 else body


# --------------------------------------------------------------------------- dialogue context


def _cut(text, limit):
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + "…"


def _transcript(turns, user_limit=1500, bot_limit=700):
    lines = []
    for t in turns:
        if t["role"] == "user":
            lines.append(f"Клиент: {_cut(t['content'], user_limit)}")
        else:
            lines.append(f"Консультант: {_cut(t['content'], bot_limit)}")
    return "\n".join(lines)


def _clean_history(history):
    return [
        {"role": h["role"], "content": h["content"].strip()}
        for h in (history or [])
        if h.get("role") in ("user", "assistant") and (h.get("content") or "").strip()
    ]


def _fit_history(history):
    """Split into older turns and the latest turns that fit HISTORY_BUDGET (sent verbatim)."""
    window, used = [], 0
    for t in reversed(history):
        if t["role"] == "user":
            content = t["content"] if len(t["content"]) <= 4000 else _cut(t["content"], 4000)
        else:
            content = _cut(t["content"], 900)
        if window and used + len(content) > HISTORY_BUDGET:
            break
        window.insert(0, {"role": t["role"], "content": content})
        used += len(content)
    older = history[: len(history) - len(window)]
    # Chat templates expect the first turn after the system prompt to be the user's.
    while window and window[0]["role"] == "assistant":
        window.pop(0)
    return older, window


def _earlier_client_messages(older):
    """Client messages from turns that no longer fit verbatim: the first one (usually where the
    client describes their business) plus the most recent ones that fit half the budget."""
    users = []
    for t in older:
        if t["role"] == "user":
            text = _cut(t["content"], 300)
            if text not in users:
                users.append(text)
    if not users:
        return []
    picked, used = {0}, len(users[0])
    for i in range(len(users) - 1, 0, -1):
        if used + len(users[i]) > HISTORY_BUDGET // 2:
            break
        picked.add(i)
        used += len(users[i])
    return [users[i] for i in sorted(picked)]


GREETING_RE = re.compile(r"^\s*(привет\w*|здравствуй\w*|добр\w+\s+(день|утро|вечер)|здрасьте|хай|hello|hi)\b", re.I)
THANKS_RE = re.compile(r"^\s*(спасибо|благодар\w*|понятно|ясно|ок(ей)?|хорошо|до свидания|пока)\b", re.I)


def _looks_unclear(text):
    words = re.findall(r"[а-яёa-z]+", text.lower())
    if not words:
        return True
    # A run of consonants or a "word" made of two or three letters means keyboard mash.
    joined = "".join(words)
    vowels = sum(ch in "аеёиоуыэюяaeiouy" for ch in joined)
    return len(joined) >= 4 and (vowels / len(joined) < 0.2 or len(set(joined)) <= 3)


def _intent(history, question):
    q = question.strip()
    if GREETING_RE.match(q) and len(q.split()) <= 3:
        return "greeting"
    # "Хорошо, а сколько стоит?" is a question, not small talk.
    if THANKS_RE.match(q) and len(q.split()) <= 4 and "?" not in q and len(tokenize(q)) <= 2:
        return "smalltalk"
    if _looks_unclear(q):
        return "unclear"
    if history and len(q.split()) <= 3:
        return "followup"
    return "question"


INTENT_HINTS = {
    "greeting": "Клиент поздоровался, хотя диалог уже идёт. Ответь коротко, без развёрнутого приветствия, и предложи продолжить.",
    "smalltalk": "Это благодарность, согласие или прощание. Ответь коротко и естественно. Фактов и цифр не приводи.",
    "followup": "Это продолжение предыдущей темы. Ответь именно на неё, не начинай разговор заново и не повторяй прошлый ответ.",
}


def build_messages(history, question, chunks, intent="question"):
    older, window = _fit_history(history)
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    for t in window:
        if messages[-1]["role"] == t["role"]:
            messages[-1]["content"] += "\n" + t["content"]
        else:
            messages.append(dict(t))

    note = ["[Служебный блок, клиент его не видит]"]
    earlier = _earlier_client_messages(older)
    if earlier:
        note.append("Ранее в диалоге клиент писал:\n" + "\n".join(f"- {u}" for u in earlier))
    if intent in INTENT_HINTS:
        note.append(INTENT_HINTS[intent])
    if chunks:
        context = "\n\n---\n\n".join(c["text"] for c in chunks)
        note.append(
            "Материалы к этому сообщению (используй только относящееся к вопросу, остальное игнорируй):\n<<<\n"
            + context
            + "\n>>>"
        )
    elif intent in ("greeting", "smalltalk"):
        note.append("Материалы к этому сообщению не найдены и не нужны.")
    else:
        note.append(
            "Материалы к этому сообщению не найдены. Не отвечай по общим знаниям: скажи, что точной "
            "информации нет, и предложи уточнить вопрос или передать его специалисту."
        )
    if history:
        note.append("Диалог уже идёт: не здоровайся заново и не спрашивай то, что клиент уже сообщил.")
    if chunks and intent not in ("greeting", "smalltalk"):
        note.append(
            "Ответь на сообщение клиента ниже: первой фразой — прямой ответ, затем важные условия и "
            "ограничения из материалов. Только факты из материалов; чего в них нет — так и скажи."
        )
    note.append("[Конец служебного блока]")
    note.append(f"Сообщение клиента: {question.strip()}")
    content = "\n\n".join(note)
    if messages[-1]["role"] == "user":
        messages[-1]["content"] += "\n\n" + content
    else:
        messages.append({"role": "user", "content": content})
    return messages


LEADING_GREETING_RE = re.compile(
    r"^\s*(здравствуйте|добрый\s+(день|вечер)|доброе\s+утро|привет(ствую)?)[!.,]?\s*", re.I
)


def _postprocess(text, history):
    text = text.strip()
    # Small models sometimes stop right after opening a list item.
    text = re.sub(r"(\n\s*[-•*]\s*)+$", "", text).strip()
    if any(t["role"] == "assistant" for t in history):
        stripped = LEADING_GREETING_RE.sub("", text, count=1).strip()
        if len(stripped) > 20:
            text = stripped[0].upper() + stripped[1:]
    return text


def _too_similar(a, b):
    if not a or not b:
        return False
    return difflib.SequenceMatcher(None, a[:800], b[:800]).ratio() > 0.8


def _generate(history, question, chunks, intent):
    msgs = build_messages(history, question, chunks, intent)
    text = _chat(msgs)
    last_bot = next((t["content"] for t in reversed(history) if t["role"] == "assistant"), "")
    retry_note = ""
    if _has_cjk(text):
        retry_note = "Ответь только на русском языке."
    elif _too_similar(text, last_bot):
        retry_note = (
            "Твой черновик почти повторяет предыдущий ответ. Ответь иначе — именно на последнее "
            "сообщение клиента; если непонятно, что он имеет в виду, задай один уточняющий вопрос."
        )
    if retry_note:
        msgs[-1]["content"] += "\n\n" + retry_note
        text = _chat(msgs, temperature=max(TEMPERATURE, 0.4))
        if _has_cjk(text):
            text = CJK_RE.sub("", text).strip()
    return _postprocess(text, history)


def answer(history, question, fallback=False):
    """Answer the latest client message.

    In the API (fallback=False) a model failure raises LLMUnavailable, so the client sees an
    error instead of a raw knowledge-base excerpt. Batch mode passes fallback=True and gets the
    best matching excerpt instead.
    """
    t0 = time.perf_counter()
    history = _clean_history(history)
    index = get_index()
    t1 = time.perf_counter()

    intent = _intent(history, question)
    query = "" if intent in ("greeting", "smalltalk", "unclear") else _search_query(history, question)
    chunks = retrieve(index, query, _context_query(history)) if query else []
    t2 = time.perf_counter()

    if intent == "unclear":
        text = UNCLEAR_REPLY
    elif intent == "greeting" and not history:
        text = GREETING_REPLY
    elif not BASE_URL or _past_deadline():
        if not fallback:
            raise LLMUnavailable("LLM_BASE_URL is not configured" if not BASE_URL else "deadline")
        text = _fallback_text(chunks)
    else:
        try:
            text = _generate(history, question, chunks, intent)
        except Exception as e:
            print(f"[warn] llm failed: {e}")
            if not fallback:
                raise LLMUnavailable(str(e)) from e
            text = ""
        if not text:
            if not fallback:
                raise LLMUnavailable("empty answer")
            text = _fallback_text(chunks)
    t3 = time.perf_counter()

    return {
        "text": text,
        "sources": [{"doc": c["source"], "section": c["title"]} for c in chunks],
        "timings": {
            "index_ms": round((t1 - t0) * 1000, 1),
            "retrieve_ms": round((t2 - t1) * 1000, 1),
            "llm_ms": round((t3 - t2) * 1000, 1),
            "total_ms": round((t3 - t0) * 1000, 1),
        },
    }


# --------------------------------------------------------------------------- summaries


class SummaryError(RuntimeError):
    pass


SUMMARY_DIRECT_LIMIT = 14000
SUMMARY_PART_LIMIT = 9000


def _clean_summary(text):
    text = _strip_output(text)
    text = re.sub(r"^\s*[*•]\s+", "- ", text, flags=re.M)
    text = re.sub(r"\n{3,}", "\n\n", text)
    text = re.sub(r"^\s*(Резюме( диалога)?\s*:?\s*\n)", "", text, flags=re.I)
    return text.strip()


def _shingles(text, n=8):
    words = re.findall(r"\w+", text.lower())
    return {" ".join(words[i : i + n]) for i in range(max(len(words) - n + 1, 0))}


def _summary_problem(text, turns):
    if not text or len(text) < 40:
        return "резюме пустое или слишком короткое"
    if _has_cjk(text):
        return "в резюме есть символы не на русском языке"
    if len(re.findall(r"^\s*(Клиент|Консультант|Пользователь|Ассистент)\s*:", text, flags=re.M | re.I)) >= 2:
        return "резюме повторяет реплики диалога вместо пересказа"
    if not re.match(r"^\s*Запрос\s*:", text, flags=re.I):
        return "резюме должно начинаться с раздела «Запрос:»"
    if not re.search(r"^\s*Следующий шаг\s*:", text, flags=re.I | re.M):
        return "нет раздела «Следующий шаг:»"
    summary_sh = _shingles(text)
    if summary_sh:
        source_sh = set()
        for t in turns:
            source_sh |= _shingles(t["content"])
        if len(summary_sh & source_sh) / len(summary_sh) > 0.35:
            return "резюме копирует фразы из диалога, нужен пересказ своими словами"
    if len(text.split()) > 200:
        return "резюме слишком длинное, сократи до 120 слов"
    return ""


def _summarize(turns):
    transcript = _transcript(turns)
    if len(transcript) > SUMMARY_DIRECT_LIMIT:
        parts, cur = [], []
        for t in turns:
            cur.append(t)
            if len(_transcript(cur)) > SUMMARY_PART_LIMIT:
                parts.append(cur)
                cur = []
        if cur:
            parts.append(cur)
        notes = []
        for i, part in enumerate(parts, 1):
            note = _chat(
                [
                    {"role": "system", "content": NOTES_PROMPT},
                    {"role": "user", "content": f"Фрагмент {i} из {len(parts)}:\n<<<\n{_transcript(part)}\n>>>"},
                ],
                max_tokens=400,
                temperature=0.1,
            )
            notes.append(f"Часть {i}:\n{_clean_summary(note)}")
        source = "Заметки по частям переписки, по порядку:\n\n" + "\n\n".join(notes)
    else:
        source = f"Переписка:\n<<<\n{transcript}\n>>>"

    messages = [
        {"role": "system", "content": SUMMARY_PROMPT},
        {"role": "user", "content": f"{source}\n\nСоставь резюме для менеджера строго по формату."},
    ]
    text = _clean_summary(_chat(messages, max_tokens=650, temperature=0.1))
    problem = _summary_problem(text, turns)
    if problem:
        messages += [
            {"role": "assistant", "content": text},
            {"role": "user", "content": f"Исправь: {problem}. Верни только исправленное резюме по формату."},
        ]
        text = _clean_summary(_chat(messages, max_tokens=650, temperature=0.2))
        problem = _summary_problem(text, turns)
    if problem:
        raise SummaryError(problem)
    return text


def summarize_dialog(history):
    """AI summary of a whole conversation for the manager.

    Returns NO_DIALOG_SUMMARY when the client wrote nothing. Raises SummaryError when the model is
    unavailable or keeps producing an unusable summary, so a lead is never saved with a fake one.
    """
    turns = _clean_history(history)
    if not any(t["role"] == "user" for t in turns):
        return NO_DIALOG_SUMMARY
    if not BASE_URL:
        raise SummaryError("LLM не настроена (LLM_BASE_URL)")
    try:
        return _summarize(turns)
    except SummaryError:
        raise
    except Exception as e:
        raise SummaryError(f"ошибка LLM: {e}") from e


# --------------------------------------------------------------------------- batch mode


def solve(raw_question):
    history, question = parse_question(raw_question)
    try:
        text = answer(history, question, fallback=True)["text"]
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
    _deadline["at"] = time.time() + BATCH_BUDGET_S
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
