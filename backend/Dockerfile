FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    LAKESHORE_DB=/app/data/lakeshore.db

WORKDIR /app
COPY pyproject.toml ./
COPY app ./app
RUN pip install --no-cache-dir .

# Mount a persistent volume at /app/data
VOLUME ["/app/data"]
EXPOSE 8000

CMD ["sh", "-c", "python -m app.seed --if-missing && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
