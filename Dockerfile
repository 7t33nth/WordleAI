# Multi-stage build: compile the React PWA, then run FastAPI from the same image.
# The built frontend is served by FastAPI, so the deployment is a single service.

FROM node:22-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    WORDLE_PROJECT_ROOT=/app \
    WORDLE_WEB_DIST=/app/web/dist \
    WORDLE_SESSION_DB=/data/sessions.sqlite3
WORKDIR /app

COPY pyproject.toml README.md ./
COPY wordle ./wordle
COPY solvers ./solvers
COPY environment ./environment
COPY evaluation ./evaluation
COPY ui ./ui
COPY api ./api
COPY main.py ./
COPY configs ./configs
COPY data/en ./data/en
COPY data/ru ./data/ru
COPY data/README.md ./data/README.md

# Editable install keeps ``wordle``/``api`` importable from /app even if a
# different ASGI server or working directory is used later.
RUN pip install --upgrade pip && pip install -e ".[product]"

COPY --from=web /app/web/dist ./web/dist

RUN useradd --create-home --uid 10001 wordle \
    && mkdir -p /data \
    && chown -R wordle:wordle /data /app
USER wordle
VOLUME ["/data"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/ready', timeout=4)"

CMD ["uvicorn", "api.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
