import pytest
from fastapi.testclient import TestClient

from storage import ConflictError, NotFoundError, Storage, build_summary, normalize_phone


@pytest.fixture
def store(tmp_path):
    return Storage(str(tmp_path / "test.db"))


FAKE_SUMMARY = "Запрос: снизить счета за электроэнергию.\nСледующий шаг: уточнить ценовую категорию."


@pytest.fixture
def api(tmp_path, monkeypatch):
    import api as api_module
    s = Storage(str(tmp_path / "api.db"))
    monkeypatch.setattr(api_module, "store", s)
    seen = []

    def fake_summarize(history):
        seen.append(history)
        return FAKE_SUMMARY

    monkeypatch.setattr(api_module, "summarize_dialog", fake_summarize)
    client = TestClient(api_module.app)
    client.summaries_requested = seen
    return client, s


def seeded(store):
    sid = store.create_session()
    store.add_message(sid, "user", "Выросли счета за электричество")
    store.add_message(sid, "assistant", "Какая у вас ценовая категория?")
    return sid


def lead_body(sid, **over):
    body = {"session_id": sid, "full_name": "Иван Петров",
            "phone": "8 (900) 123-45-67", "company": "ООО Ромашка"}
    body.update(over)
    return body


def test_phone_normalized():
    assert normalize_phone("8 (900) 123-45-67") == "+79001234567"
    assert normalize_phone("+7 900 123-45-67") == "+79001234567"
    assert normalize_phone("9001234567") == "+79001234567"


def test_bad_phone_rejected(store):
    sid = store.create_session()
    with pytest.raises(ValueError):
        store.create_lead(sid, "Иван Петров", "123", "ООО")


def test_empty_name_rejected(store):
    sid = store.create_session()
    with pytest.raises(ValueError):
        store.create_lead(sid, " ", "+79001234567", "ООО")


def test_one_lead_per_session(store):
    sid = store.create_session()
    store.create_lead(sid, "Иван Петров", "+79001234567", "ООО")
    with pytest.raises(ConflictError):
        store.create_lead(sid, "Иван Петров", "+79001234567", "ООО")


def test_unknown_session_for_lead(store):
    with pytest.raises(NotFoundError):
        store.create_lead("нет", "Иван Петров", "+79001234567", "ООО")


def test_sessions_list_has_lead_flag(store):
    a = store.create_session()
    b = store.create_session()
    store.create_lead(a, "Иван Петров", "+79001234567", "ООО")
    by_id = {s["id"]: s for s in store.list_sessions()}
    assert by_id[a]["has_lead"] == 1
    assert by_id[b]["has_lead"] == 0


def test_auto_summary_from_history(store):
    sid = seeded(store)
    lead_id = store.create_lead(sid, "Иван Петров", "+79001234567", "ООО")
    summary = store.get_lead(lead_id)["summary"]
    assert "Выросли счета" in summary
    assert "ценовая категория" in summary
    assert "Выросли счета" in build_summary(store.get_history(sid))


def test_api_create_lead(api):
    client, store = api
    sid = seeded(store)
    r = client.post("/leads", json=lead_body(sid))
    assert r.status_code == 201
    data = r.json()
    assert data["phone"] == "+79001234567"
    assert data["summary"] == FAKE_SUMMARY
    assert client.summaries_requested[0][0]["content"] == "Выросли счета за электричество"


def test_api_custom_summary_kept(api):
    client, store = api
    sid = seeded(store)
    r = client.post("/leads", json=lead_body(sid, summary="Резюме от модели"))
    assert r.json()["summary"] == "Резюме от модели"


def test_api_conflict_409(api):
    client, store = api
    sid = seeded(store)
    client.post("/leads", json=lead_body(sid))
    assert client.post("/leads", json=lead_body(sid)).status_code == 409


def test_api_bad_phone_422(api):
    client, store = api
    sid = seeded(store)
    assert client.post("/leads", json=lead_body(sid, phone="123")).status_code == 422


def test_api_unknown_session_404(api):
    client, _ = api
    assert client.post("/leads", json=lead_body("нет")).status_code == 404


def test_api_lead_detail_and_list(api):
    client, store = api
    sid = seeded(store)
    lead_id = client.post("/leads", json=lead_body(sid)).json()["id"]
    detail = client.get(f"/leads/{lead_id}").json()
    assert len(detail["messages"]) == 2
    assert len(client.get("/leads").json()) == 1
    assert client.get("/leads/999").status_code == 404


def test_phone_variants():
    assert normalize_phone("79001234567") == "+79001234567"
    assert normalize_phone("+8 900 123-45-67") == "+79001234567"
    assert normalize_phone("+81 3 1234 5678") == "+81312345678"
    assert normalize_phone("+49 151 1234 5678") == "+4915112345678"


# Добавил новые тесты сюда
def test_update_lead_status(store):
    sid = seeded(store)
    lead_id = store.create_lead(**lead_body(sid))

    updated = store.update_lead_status(lead_id, "IN_PROGRESS")

    assert updated is not None
    assert updated["status"] == "IN_PROGRESS"


def test_update_status_missing_lead(store):
    updated = store.update_lead_status(9999, "COMPLETED")

    assert updated is None


def test_update_status_invalid_status(store):
    sid = seeded(store)
    lead_id = store.create_lead(**lead_body(sid))

    with pytest.raises(ValueError, match="Нет такого статуса"):
        store.update_lead_status(lead_id, "INVALID")