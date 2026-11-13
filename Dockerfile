FROM python:3.12-slim

WORKDIR /app

# Копируем pyproject.toml и uv.lock
COPY pyproject.toml uv.lock ./

# Устанавливаем uv и зависимости
RUN pip install uv && uv sync --frozen

# Копируем остальной код
COPY . .

CMD ["uv", "run", "uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8000"]