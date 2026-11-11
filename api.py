import time

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from consultant import answer
from storage import ConflictError, NotFoundError, Storage

app = FastAPI(title="Energytool consultant")
store = Storage()


class ChatRequest(BaseModel):
    session_id: str
    message: str


class LeadRequest(BaseModel):
    session_id: str
    full_name: str
    phone: str
    company: str
    summary: str | None = None


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/sessions")
def create_session():
    return {"session_id": store.create_session()}


@app.get("/sessions")
def list_sessions():
    return store.list_sessions()


@app.get("/sessions/{session_id}")
def get_session(session_id: str):
    if not store.session_exists(session_id):
        raise HTTPException(status_code=404, detail="Сессия не найдена")
    return {
        "session_id": session_id,
        "messages": store.get_history(session_id),
        "lead": store.get_lead_by_session(session_id),
    }


@app.post("/chat")
def chat(req: ChatRequest):
    if not store.session_exists(req.session_id):
        raise HTTPException(status_code=404, detail="Сессия не найдена")
    if not req.message.strip():
        raise HTTPException(status_code=422, detail="Пустое сообщение")

    history = store.get_history(req.session_id)

    started = time.perf_counter()
    result = answer(history, req.message)
    total_ms = round((time.perf_counter() - started) * 1000, 1)

    store.add_message(req.session_id, "user", req.message)
    store.add_message(req.session_id, "assistant", result["text"])

    return {
        "answer": result["text"],
        "debug": {
            "total_ms": total_ms,
            "timings": result.get("timings", {}),
            "sources": result.get("sources", []),
        },
    }


@app.post("/leads", status_code=201)
def create_lead(req: LeadRequest):
    try:
        lead_id = store.create_lead(
            req.session_id, req.full_name, req.phone, req.company, req.summary
        )
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ConflictError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return store.get_lead(lead_id)


@app.get("/leads")
def list_leads():
    return store.list_leads()


@app.get("/leads/{lead_id}")
def get_lead(lead_id: int):
    lead = store.get_lead(lead_id)
    if lead is None:
        raise HTTPException(status_code=404, detail="Заявка не найдена")
    return {**lead, "messages": store.get_history(lead["session_id"])}