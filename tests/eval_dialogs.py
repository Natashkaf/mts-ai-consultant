import os
import re
import sys
import time
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.chdir(ROOT)

import chat_engine as solution

SCENARIOS = [
    {
        "name": "Простой вопрос",
        "turns": ["С какой мощности предприятие может выйти на оптовый рынок электроэнергии?"],
        "expect": {0: {"contains_any": ["750"]}},
        "summary_any": ["оптов"],
    },
    {
        "name": "Длинный диалог с деталями",
        "turns": [
            "Здравствуйте! У нас молокозавод в Казани, присоединённая мощность около 2 МВт.",
            "Потребляем примерно 1,2 млн кВт·ч в месяц, сейчас третья ценовая категория. Хотим платить меньше.",
            "А сколько конкретно мы сэкономим?",
            "Какие данные нужны, чтобы вы посчитали?",
            "Регион имеет значение?",
        ],
        "expect": {
            1: {"contains_any": ["оптов"]},
            2: {"not_ask": ["мощност", "регион"]},
            3: {"not_ask": ["регион"]},
        },
        "summary_any": ["молокозавод", "2 МВт", "1,2"],
    },
    {
        "name": "Клиент меняет требования",
        "turns": [
            "Хочу солнечные панели на свой дачный дом.",
            "Ладно, тогда для нашего склада: кровля новая, мощность около 300 кВт.",
            "Хотя нет, нам важнее не экономия, а чтобы склад работал при отключениях сети.",
        ],
        "expect": {
            0: {"contains_any": ["бизнес", "частн", "жил"]},
            2: {"contains_any": ["гибрид", "накопител"]},
        },
        "summary_any": ["склад", "отключ", "надёжн", "надежн"],
    },
    {
        "name": "Неоднозначный запрос",
        "turns": ["Хотим платить меньше за свет."],
        "expect": {0: {"asks_question": True}},
        "summary_any": [],
    },
    {
        "name": "Оффтоп, мусор и повторы",
        "turns": [
            "привет",
            "павпавпва",
            "Какая сегодня погода в Москве?",
            "Что такое ценовая категория?",
            "Что такое ценовая категория?",
        ],
        "expect": {
            2: {"contains_any": ["не ", "энергет", "электроэнерг", "EnergyTool"]},
            4: {"not_repeat_previous": True},
        },
        "summary_any": ["ценов"],
    },
    {
        "name": "Нет сведений в базе знаний",
        "turns": [
            "Есть ли у вашей платформы учёта готовая интеграция с 1С:Бухгалтерией?",
            "А ветрогенераторы вы ставите?",
        ],
        "expect": {
            0: {"admits_unknown": True},
            1: {"admits_unknown": True},
        },
        "summary_any": ["1С", "1с", "ветр"],
    },
]

ADMIT_RE = re.compile(
    r"нет (информации|сведений|данных)|не располага|не могу (подтвердить|сказать)|не указан|специалист|уточн",
    re.I,
)
CJK_RE = re.compile(r"[぀-ヿ㐀-鿿가-힯]")
PHONE_RE = re.compile(r"\+?\d[\d\s().-]{8,}\d")


def knowledge_text():
    path = os.path.join(solution.DATA_DIR, "knowledge-base.zip")
    if not os.path.exists(path):
        return ""
    with zipfile.ZipFile(path) as z:
        return "\n".join(
            z.read(n).decode("utf-8", errors="replace") for n in z.namelist() if n.lower().endswith((".md", ".txt"))
        )


def numbers(text):
    return {n.replace(",", ".") for n in re.findall(r"\d+(?:[.,]\d+)?", text) if len(n) >= 2}


def check_answer(answer, history, rule, known_numbers):
    problems = []
    lower = answer.lower()
    if CJK_RE.search(answer):
        problems.append("есть символы не на русском")
    if re.search(r"^#{1,6}\s|\*\*", answer, re.M):
        problems.append("markdown в ответе")
    words = len(answer.split())
    if words > 180:
        problems.append(f"слишком длинно ({words} слов)")
    dialog_numbers = numbers(" ".join(t["content"] for t in history))
    unknown = sorted(n for n in numbers(answer) - known_numbers - dialog_numbers if not n.startswith("0"))
    if unknown:
        problems.append(f"числа, которых нет в базе и диалоге: {', '.join(unknown[:5])}")
    if rule.get("contains_any") and not any(k.lower() in lower for k in rule["contains_any"]):
        problems.append(f"нет ожидаемого: {' / '.join(rule['contains_any'])}")
    if rule.get("asks_question") and "?" not in answer:
        problems.append("нет уточняющего вопроса")
    if rule.get("admits_unknown") and not ADMIT_RE.search(answer):
        problems.append("не признал отсутствие сведений")
    for topic in rule.get("not_ask", []):
        for sentence in re.split(r"(?<=[.!?])\s+", answer):
            if sentence.strip().endswith("?") and topic in sentence.lower():
                problems.append(f"переспрашивает уже известное: «{sentence.strip()[:80]}»")
    previous = [t["content"] for t in history if t["role"] == "assistant"]
    if rule.get("not_repeat_previous") and previous and solution._too_similar(answer, previous[-1]):
        problems.append("повторил предыдущий ответ")
    return problems


def run():
    if not solution.BASE_URL:
        print("Задайте LLM_BASE_URL (и при необходимости LLM_MODEL, LLM_API_KEY), чтобы проверить настоящую модель.")
        return 2
    if not solution.get_index().N:
        print("База знаний data/knowledge-base.zip не найдена.")
        return 2
    known_numbers = numbers(knowledge_text())
    lines = [f"# Оценка диалогов\n\nМодель: `{solution.LLM_MODEL}`, сервер: `{solution.BASE_URL}`\n"]
    total_problems = 0
    for scenario in SCENARIOS:
        history = []
        lines.append(f"\n## {scenario['name']}\n")
        print(f"\n=== {scenario['name']}")
        for i, turn in enumerate(scenario["turns"]):
            started = time.perf_counter()
            try:
                result = solution.answer(history, turn)
                answer = result["text"]
                sources = [s["doc"].split("/")[-1] for s in result["sources"]]
            except Exception as e:
                answer, sources = f"[ОШИБКА] {e}", []
            elapsed = time.perf_counter() - started
            problems = check_answer(answer, history, scenario["expect"].get(i, {}), known_numbers)
            if answer.startswith("[ОШИБКА]"):
                problems.append("модель не ответила")
            total_problems += len(problems)
            status = "OK" if not problems else "ПРОВЕРИТЬ: " + "; ".join(problems)
            print(f"\nКлиент: {turn}\nКонсультант ({elapsed:.1f} c): {answer}\n→ {status}")
            lines.append(f"**Клиент:** {turn}\n\n**Консультант** ({elapsed:.1f} c, материалы: {', '.join(sources) or 'нет'}):\n\n{answer}\n\n→ {status}\n")
            history += [{"role": "user", "content": turn}, {"role": "assistant", "content": answer}]

        try:
            summary = solution.summarize_dialog(history)
            problems = []
            if scenario["summary_any"] and not any(k.lower() in summary.lower() for k in scenario["summary_any"]):
                problems.append(f"нет ключевых фактов: {' / '.join(scenario['summary_any'])}")
            if PHONE_RE.search(summary):
                problems.append("в резюме попали контакты")
            if len(summary.split()) > 140:
                problems.append("резюме длиннее 140 слов")
        except solution.SummaryError as e:
            summary, problems = f"[ОШИБКА] {e}", ["резюме не сформировано"]
        total_problems += len(problems)
        status = "OK" if not problems else "ПРОВЕРИТЬ: " + "; ".join(problems)
        print(f"\nРезюме для менеджера:\n{summary}\n→ {status}")
        lines.append(f"**Резюме для менеджера:**\n\n```\n{summary}\n```\n\n→ {status}\n")

    lines.append(f"\n---\nЗамечаний автоматической проверки: {total_problems}\n")
    with open("eval_report.md", "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    print(f"\nЗамечаний: {total_problems}. Полный отчёт: eval_report.md")
    return 0


if __name__ == "__main__":
    sys.exit(run())
