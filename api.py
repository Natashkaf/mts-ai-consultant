
import time
import json
from datetime import datetime

from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from starlette.middleware.cors import CORSMiddleware

from consultant import LLMUnavailable, SummaryError, answer, summarize_dialog
from storage import ConflictError, NotFoundError, Storage


app = FastAPI(title="Energytool consultant")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

store = Storage()

LLM_UNAVAILABLE_DETAIL = "Ассистент временно не может ответить. Попробуйте ещё раз через минуту."
SUMMARY_FAILED_DETAIL = (
    "Не удалось подготовить резюме диалога для менеджера, поэтому заявка не сохранена. "
    "Попробуйте отправить её ещё раз."
)


def _answer_or_503(history, message):
    try:
        return answer(history, message)
    except LLMUnavailable as e:
        print(f"[error] answer failed: {e}")
        raise HTTPException(status_code=503, detail=LLM_UNAVAILABLE_DETAIL)


class ChatRequest(BaseModel):
    session_id: str
    message: str


class LeadRequest(BaseModel):
    session_id: str
    full_name: str
    phone: str
    company: str
    summary: str | None = None


class LeadStatusUpdate(BaseModel):
    status: str


class UpdateResponse(BaseModel):
    id: int
    session_id: str
    full_name: str
    phone: str
    company: str
    summary: str
    status: str
    created_at: datetime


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
    result = _answer_or_503(history, req.message)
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
        store.validate_lead(req.session_id, req.full_name, req.phone, req.company)
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ConflictError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))

    summary = (req.summary or "").strip()
    if not summary:
        # The summary is generated here, after validation, so a bad phone never costs an LLM call.
        # If it cannot be generated the lead is not saved: the client is told to retry instead of
        # the manager silently receiving an empty or fake summary.
        try:
            summary = summarize_dialog(store.get_history(req.session_id))
        except SummaryError as e:
            print(f"[error] lead summary failed for {req.session_id}: {e}")
            raise HTTPException(status_code=503, detail=SUMMARY_FAILED_DETAIL)

    try:
        lead_id = store.create_lead(
            req.session_id,
            req.full_name,
            req.phone,
            req.company,
            summary,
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

    return {
        **lead,
        "messages": store.get_history(lead["session_id"]),
    }


@app.patch("/leads/{lead_id}", response_model=UpdateResponse)
def update_lead(lead_id: int, req: LeadStatusUpdate):
    try:
        updated_lead = store.update_lead_status(lead_id, req.status)

        if updated_lead is None:
            raise HTTPException(status_code=404, detail="Заявка не найдена")

        return updated_lead

    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.get("/conversations")
def list_conversations():
    sessions = store.list_sessions()

    return {
        "conversations": [
            {
                "id": s["id"],
                "title": s["title"],
                "createdAt": s["created_at"],
                "updatedAt": s["created_at"],
                "hasLead": bool(s["has_lead"]),
            }
            for s in sessions
        ]
    }


@app.post("/conversations")
def create_conversation():
    session_id = store.create_session()

    return {
        "conversation": {
            "id": session_id,
            "title": "Новый диалог",
            "createdAt": "",
        }
    }


@app.get("/conversations/{conversation_id}")
def get_conversation(conversation_id: str):
    if not store.session_exists(conversation_id):
        raise HTTPException(status_code=404, detail="Сессия не найдена")

    messages = store.get_history(conversation_id)

    return {
        "conversation": {
            "id": conversation_id,
            "title": store.get_session_title(conversation_id),
            "createdAt": "",
        },
        "messages": [
            {
                "id": str(i),
                "role": m["role"],
                "content": m["content"],
                "createdAt": m["created_at"],
            }
            for i, m in enumerate(messages)
        ],
        "hasMore": False,
        "leadStage": "none",
    }


@app.post("/conversations/{conversation_id}/messages")
def send_message_stream(conversation_id: str, body: dict):
    if not store.session_exists(conversation_id):
        raise HTTPException(status_code=404, detail="Сессия не найдена")

    user_message = body.get("content") or body.get("text", "")

    if not isinstance(user_message, str) or not user_message.strip():
        raise HTTPException(status_code=422, detail="Пустое сообщение")

    history = store.get_history(conversation_id)
    result = _answer_or_503(history, user_message)

    store.add_message(conversation_id, "user", user_message)
    store.add_message(conversation_id, "assistant", result["text"])

    title = store.get_session_title(conversation_id)

    async def event_stream():
        yield (
            "event: user\n"
            f"data: {json.dumps({'message': {'id': '0', 'role': 'user', 'content': user_message, 'createdAt': ''}})}\n\n"
        )

        yield (
            "event: token\n"
            f"data: {json.dumps({'text': result['text']})}\n\n"
        )

        yield (
            "event: done\n"
            f"data: {json.dumps({'message': {'id': '1', 'role': 'assistant', 'content': result['text'], 'createdAt': ''}, 'conversation': {'id': conversation_id, 'title': title, 'createdAt': ''}})}\n\n"
        )

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
    )
