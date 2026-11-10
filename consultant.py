import time


def answer(history: list[dict], question: str) -> dict:
    started = time.perf_counter()
    return {
        "text": f"Заглушка. Вы написали: {question}",
        "sources": [],
        "timings": {"total_ms": round((time.perf_counter() - started) * 1000, 1)},
    }