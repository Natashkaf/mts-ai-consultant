import json

import httpx
import pytest
from fastapi.testclient import TestClient

import chat_engine as solution
from storage import Storage


class FakeLLM:
    def __init__(self, replies=None, status=200):
        self.replies = list(replies or [])
        self.status = status
        self.requests = []

    def __call__(self, request):
        body = json.loads(request.content or b"{}")
        self.requests.append((request.url.path, body))
        if request.url.path.endswith("/embeddings"):
            return httpx.Response(404, json={"error": "no embeddings"})
        if self.status != 200:
            return httpx.Response(self.status, json={"error": "down"})
        text = self.replies.pop(0) if self.replies else "Ответ по существу."
        if request.url.path.endswith("/api/chat"):
            return httpx.Response(200, json={"message": {"role": "assistant", "content": text}})
        return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

    def chats(self):
        return [body for path, body in self.requests if path.endswith(("/chat/completions", "/api/chat"))]


@pytest.fixture
def llm(monkeypatch):
    def install(replies=None, status=200, base_url="http://llm.test/v1"):
        fake = FakeLLM(replies, status)
        monkeypatch.setattr(solution, "BASE_URL", base_url)
        monkeypatch.setattr(solution, "_client", httpx.Client(transport=httpx.MockTransport(fake)))
        monkeypatch.setattr(solution.time, "sleep", lambda s: None)
        monkeypatch.setitem(solution._state, "native", None)
        monkeypatch.setitem(solution._state, "dense", False)
        monkeypatch.setitem(solution._state, "index", solution.Index(solution.load_chunks()))
        return fake

    return install


def hist(*pairs):
    out = []
    for role, text in pairs:
        out.append({"role": role, "content": text})
    return out


def test_llm_still_called_after_old_17_minute_budget(llm, monkeypatch):
    fake = llm(["Оптовый рынок доступен от 750 кВт."])
    monkeypatch.setattr(solution.time, "time", lambda: 10 ** 10)
    result = solution.answer([], "С какой мощности можно выйти на оптовый рынок?")
    assert result["text"] == "Оптовый рынок доступен от 750 кВт."
    assert len(fake.chats()) == 1


def test_llm_failure_raises_instead_of_dumping_knowledge_base(llm):
    llm(status=500)
    with pytest.raises(solution.LLMUnavailable):
        solution.answer([], "С какой мощности можно выйти на оптовый рынок?")


def test_batch_mode_keeps_fallback(llm):
    llm(status=500)
    assert solution.solve("Клиент: С какой мощности можно выйти на оптовый рынок?")


def test_greeting_and_gibberish_do_not_trigger_product_pitch(llm):
    fake = llm()
    greeting = solution.answer([], "привет")
    assert greeting["text"] == solution.GREETING_REPLY
    assert greeting["sources"] == []
    gibberish = solution.answer(hist(("user", "привет"), ("assistant", "Здравствуйте!")), "павпавпва")
    assert gibberish["text"] == solution.UNCLEAR_REPLY
    assert fake.chats() == []


def test_repeated_greeting_uses_llm_without_materials(llm):
    fake = llm(["Здравствуйте! Чем ещё могу помочь?"])
    solution.answer(hist(("user", "Что такое АСКУЭ?"), ("assistant", "Это система учёта.")), "Привет!")
    final = fake.chats()[0]["messages"][-1]["content"]
    assert "не найдены" in final
    assert "поздоровался" in final


def test_unknown_term_gets_no_materials(llm):
    fake = llm(["У меня нет сведений о таком термине. Уточните, что вы имели в виду?"])
    result = solution.answer([], "что такое чиназес")
    assert result["sources"] == []
    assert "не найдены" in fake.chats()[0]["messages"][-1]["content"]


def test_history_is_sent_as_real_dialog_turns(llm):
    fake = llm(["Для солнечной станции важна площадь кровли."])
    history = hist(
        ("user", "У нас склад в Казани, мощность 300 кВт"),
        ("assistant", "Понял. Что хотите сделать?"),
    )
    solution.answer(history, "Хотим поставить солнечную станцию на крыше")
    messages = fake.chats()[0]["messages"]
    assert [m["role"] for m in messages] == ["system", "user", "assistant", "user"]
    assert messages[1]["content"] == "У нас склад в Казани, мощность 300 кВт"
    assert "Материалы к этому сообщению" in messages[-1]["content"]
    assert messages[-1]["content"].endswith("Хотим поставить солнечную станцию на крыше")


def test_long_history_keeps_earlier_client_facts(llm, monkeypatch):
    monkeypatch.setattr(solution, "HISTORY_BUDGET", 1500)
    fake = llm(["Ответ."])
    history = [{"role": "user", "content": "Наш объект — молокозавод в Татарстане, мощность 2 МВт."}]
    for i in range(30):
        history.append({"role": "assistant", "content": f"Ответ консультанта номер {i}. " * 8})
        history.append({"role": "user", "content": f"Уточняющий вопрос {i}"})
    solution.answer(history, "А оптовый рынок нам подходит?")
    final = fake.chats()[0]["messages"][-1]["content"]
    assert "молокозавод в Татарстане" in final
    total = sum(len(m["content"]) for m in fake.chats()[0]["messages"])
    assert total < 20000


def test_search_query_does_not_drag_first_topic_forever():
    history = hist(
        ("user", "Расскажите про солнечные станции"),
        ("assistant", "Солнечные станции..."),
        ("user", "Понятно"),
        ("assistant", "Хорошо."),
    )
    query = solution._search_query(history, "Какие данные нужны для поиска коммерческих потерь в сети?")
    assert "солнечные" not in query.lower()
    follow_up = solution._search_query(
        hist(("user", "Расскажите про оптовый рынок"), ("assistant", "Оптовый рынок...")), "а сколько это стоит?"
    )
    assert "оптовый рынок" in follow_up.lower()


def test_ollama_uses_native_api_with_large_context(llm):
    fake = llm(["Ответ из Ollama."], base_url="http://host.docker.internal:11434/v1")
    result = solution.answer([], "Что такое ценовая категория?")
    assert result["text"] == "Ответ из Ollama."
    path, body = [r for r in fake.requests if r[0].endswith("/api/chat")][0]
    assert path == "/api/chat"
    assert body["options"]["num_ctx"] >= 8192
    assert body["stream"] is False


def test_repeated_answer_is_regenerated(llm):
    same = "Для точного подбора решения укажите тип объекта, мощность и регион."
    fake = llm([same, "Для склада подойдёт платформа учёта: она собирает показания автоматически."])
    history = hist(("user", "Нужно автоматизировать учёт"), ("assistant", same))
    result = solution.answer(history, "У нас склад, 40 счётчиков")
    assert result["text"].startswith("Для склада подойдёт")
    assert len(fake.chats()) == 2


def test_summary_is_generated_and_validated(llm):
    good = (
        "Запрос: снизить затраты на электроэнергию для молокозавода.\n"
        "Объект и детали: Татарстан, мощность около 2 МВт по оценке клиента.\n"
        "Следующий шаг: подготовить предварительную оценку выхода на оптовый рынок."
    )
    fake = llm(["Клиент: хочу снизить счета\nКонсультант: понял", good])
    history = hist(
        ("user", "Здравствуйте, у нас молокозавод в Татарстане, около 2 МВт, хотим платить меньше"),
        ("assistant", "Можно рассмотреть оптовый рынок."),
    )
    assert solution.summarize_dialog(history) == good
    assert len(fake.chats()) == 2
    assert "Переписка" in fake.chats()[0]["messages"][1]["content"]


def test_summary_rejects_copied_messages(llm):
    message = "Нам нужно автоматизировать сбор показаний с сорока счётчиков на трёх складах в Подмосковье"
    llm([f"Запрос: {message}"] * 3)
    with pytest.raises(solution.SummaryError):
        solution.summarize_dialog(hist(("user", message), ("assistant", "Подойдёт платформа учёта.")))


def test_summary_failure_is_reported(llm):
    llm(status=500)
    with pytest.raises(solution.SummaryError):
        solution.summarize_dialog(hist(("user", "Хотим солнечную станцию"), ("assistant", "Хорошо")))


def test_summary_without_dialog_is_explicit():
    assert solution.summarize_dialog([]) == solution.NO_DIALOG_SUMMARY


@pytest.fixture
def app(tmp_path, monkeypatch):
    import api

    store = Storage(str(tmp_path / "e2e.db"))
    monkeypatch.setattr(api, "store", store)
    return TestClient(api.app), store


def test_end_to_end_summary_reaches_manager(app, llm):
    client, store = app
    summary = (
        "Запрос: подключить автоматический сбор показаний.\n"
        "Объект и детали: три склада, около 40 счётчиков.\n"
        "Следующий шаг: подготовить предварительную оценку платформы учёта."
    )
    llm(["Для этого подходит облачная платформа учёта.", summary])
    sid = client.post("/conversations").json()["conversation"]["id"]
    r = client.post(f"/conversations/{sid}/messages", json={"content": "У нас три склада и 40 счётчиков, хотим собирать показания автоматически"})
    assert r.status_code == 200
    lead = client.post(
        "/leads", json={"session_id": sid, "full_name": "Иван Петров", "phone": "89001234567", "company": "ООО Склад"}
    )
    assert lead.status_code == 201
    assert lead.json()["summary"] == summary
    leads = client.get("/leads").json()
    assert leads[0]["summary"] == summary
    assert leads[0]["full_name"] == "Иван Петров"


def test_lead_is_not_saved_when_summary_fails(app, llm):
    client, store = app
    llm(status=500)
    sid = store.create_session()
    store.add_message(sid, "user", "Хотим солнечную станцию на складе")
    store.add_message(sid, "assistant", "Хорошо")
    r = client.post(
        "/leads", json={"session_id": sid, "full_name": "Иван Петров", "phone": "89001234567", "company": "ООО"}
    )
    assert r.status_code == 503
    assert "не сохранена" in r.json()["detail"]
    assert client.get("/leads").json() == []


def test_lead_validation_happens_before_llm(app, llm):
    client, store = app
    fake = llm()
    sid = store.create_session()
    store.add_message(sid, "user", "Хотим солнечную станцию")
    r = client.post("/leads", json={"session_id": sid, "full_name": "Иван", "phone": "123", "company": "ООО"})
    assert r.status_code == 422
    assert fake.chats() == []


def test_chat_failure_returns_503_and_keeps_history_clean(app, llm):
    client, store = app
    llm(status=500)
    sid = client.post("/conversations").json()["conversation"]["id"]
    r = client.post(f"/conversations/{sid}/messages", json={"content": "Что такое ценовая категория?"})
    assert r.status_code == 503
    assert store.get_history(sid) == []
