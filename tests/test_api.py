import pytest
from fastapi.testclient import TestClient

from storage import Storage


@pytest.fixture
def client(tmp_path, monkeypatch):
    import api
    monkeypatch.setattr(api, "store", Storage(str(tmp_path / "t.db")))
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