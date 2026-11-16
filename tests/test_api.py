import pytest
from fastapi.testclient import TestClient

from storage import Storage


def fake_answer(history, message):
    return {"text": "Тестовый ответ консультанта", "sources": [], "timings": {}}


@pytest.fixture
def client(tmp_path, monkeypatch):
    import api
    monkeypatch.setattr(api, "store", Storage(str(tmp_path / "t.db")))
    monkeypatch.setattr(api, "answer", fake_answer)
    return TestClient(api.app)


def test_chat_saves_both_messages(client):
    sid = client.post("/sessions").json()["session_id"]
    r = client.post("/chat", json={"session_id": sid, "message": "Выросли счета"})
    assert r.status_code == 200
    assert "total_ms" in r.json()["debug"]
    msgs = client.get(f"/sessions/{sid}").json()["messages"]
    assert [m["role"] for m in msgs] == ["user", "assistant"]


def test_new_session_is_empty(client):
    a = client.post("/sessions").json()["session_id"]
    client.post("/chat", json={"session_id": a, "message": "привет"})
    b = client.post("/sessions").json()["session_id"]
    assert client.get(f"/sessions/{b}").json()["messages"] == []


def test_unknown_session_404(client):
    r = client.post("/chat", json={"session_id": "нет", "message": "привет"})
    assert r.status_code == 404


def test_empty_message_rejected(client):
    sid = client.post("/sessions").json()["session_id"]
    r = client.post("/chat", json={"session_id": sid, "message": "   "})
    assert r.status_code == 422

# Для api тоже

def test_api_update_lead_status(client):
    sid = client.post("/sessions").json()["session_id"]

    response = client.post("/leads", json={
        "session_id": sid,
        "full_name": "Иван Петров",
        "phone": "8 (900) 123-45-67",
        "company": "ООО Ромашка"
    })

    lead_id = response.json()["id"]

    response = client.patch(
        f"/leads/{lead_id}",
        json={"status": "IN_PROGRESS"}
    )

    assert response.status_code == 200
    assert response.json()["status"] == "IN_PROGRESS"


def test_api_update_missing_lead(client):
    response = client.patch(
        "/leads/9999",
        json={"status": "COMPLETED"}
    )

    assert response.status_code == 404


def test_api_update_invalid_status(client):
    sid = client.post("/sessions").json()["session_id"]

    response = client.post("/leads", json={
        "session_id": sid,
        "full_name": "Иван Петров",
        "phone": "8 (900) 123-45-67",
        "company": "ООО Ромашка"
    })

    lead_id = response.json()["id"]

    response = client.patch(
        f"/leads/{lead_id}",
        json={"status": "INVALID"}
    )

    assert response.status_code == 422
