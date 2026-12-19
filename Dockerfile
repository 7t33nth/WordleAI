# Multi-stage build: compile the React PWA, then run FastAPI from the same image.
# The built frontend is served by FastAPI, so the deployment is a single service.

FROM node:22-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./

# The research metrics generator refuses to build without the frozen
# evaluation artifacts.  Copy exactly the four files it reads; .dockerignore
# re-includes only these paths under results/.
COPY results/analysis/stage4/metrics.json /app/results/analysis/stage4/metrics.json
COPY results/hard_mode/stage7/summary.json /app/results/hard_mode/stage7/summary.json
COPY results/russian/stage8/summary.json /app/results/russian/stage8/summary.json
COPY results/transfer/stage6/summary.json /app/results/transfer/stage6/summary.json

RUN npm run build

FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    TORCH_NUM_THREADS=1 \
    PORT=8000 \
    WORDLE_PROJECT_ROOT=/app \
    WORDLE_WEB_DIST=/app/web/dist \
    WORDLE_SESSION_DB=/data/sessions.sqlite3 \
    WORDLE_SESSION_SECRET_FILE=/data/session_secret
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

# Original trained BC checkpoints shipped with the product.  They are small
# (about 6 MB total) and are verified at startup/`/api/ai/bc` with a real
# inference smoke test.
COPY models/bc_en5/bc_model.pt ./models/bc_en5/bc_model.pt
COPY models/bc_en5_hard_subset/bc_model.pt ./models/bc_en5_hard_subset/bc_model.pt
COPY models/bc_multilength/bc_model.pt ./models/bc_multilength/bc_model.pt
COPY models/bc_ru5/bc_model.pt ./models/bc_ru5/bc_model.pt
COPY models/transfer_en7/fewshot_50/bc_model.pt ./models/transfer_en7/fewshot_50/bc_model.pt

# Editable install keeps ``wordle``/``api`` importable from /app even if a
# different ASGI server or working directory is used later.  CPU-only PyTorch
# keeps the image small enough for free hosting and avoids CUDA wheels.
RUN pip install --upgrade pip \
    && pip install --index-url https://download.pytorch.org/whl/cpu "torch>=2.3,<3" \
    && pip install -e ".[product]"

COPY --from=web /app/web/dist ./web/dist

RUN useradd --create-home --uid 10001 wordle \
    && mkdir -p /data \
    && chown -R wordle:wordle /data /app
USER wordle
VOLUME ["/data"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/api/ready' % os.environ.get('PORT', '8000'), timeout=4)"

# Shell form so ${PORT} is expanded; exec keeps uvicorn as PID 1 for clean shutdown.
# Render scans the port it is told about (PORT), so the server must bind exactly it.
CMD exec uvicorn api.main:create_app --factory --host 0.0.0.0 --port ${PORT:-8000}
