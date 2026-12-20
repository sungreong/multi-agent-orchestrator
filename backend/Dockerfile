FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

RUN python -m pip install --no-cache-dir "pip>=26.3.1"

COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/pip \
    python -m pip install --target=/tmp/uv uv==0.7.8 && \
    /tmp/uv/bin/uv export --locked --extra dev --no-emit-project -o /tmp/requirements.txt && \
    python -m pip install --require-hashes -r /tmp/requirements.txt && \
    rm -rf /tmp/uv /tmp/requirements.txt

COPY . .
RUN python -m pip install --no-cache-dir --no-deps -e ".[dev]" && python -m pip check
