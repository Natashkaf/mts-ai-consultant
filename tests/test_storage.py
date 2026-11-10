import pytest

from storage import Storage


@pytest.fixture
def store(tmp_path):
    return Storage(str(tmp_path / "test.db"))


def test_new_session_has_empty_history(store):
    sid = store.create_session()
    assert store.get_history(sid) == []


def test_messages_keep_order(store):
    sid = store.create_session()
    store.add_message(sid, "user", "Растут счета за свет")
    store.add_message(sid, "assistant", "Какой у вас тип объекта?")
    history = store.get_history(sid)
    assert [m["role"] for m in history] == ["user", "assistant"]
    assert history[0]["content"] == "Растут счета за свет"


def test_new_dialog_does_not_see_old_history(store):
    old = store.create_session()
    store.add_message(old, "user", "старый вопрос")
    new = store.create_session()
    assert store.get_history(new) == []
    assert len(store.get_history(old)) == 1


def test_all_sessions_are_kept(store):
    store.create_session()
    store.create_session()
    assert len(store.list_sessions()) == 2


def test_message_to_unknown_session_fails(store):
    with pytest.raises(ValueError):
        store.add_message("нет-такой", "user", "привет")