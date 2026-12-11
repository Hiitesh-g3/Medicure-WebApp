# syntax=docker/dockerfile:1
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MEDICURE_DB_PATH=/data/medicure_memory.db \
    FASTEMBED_CACHE_PATH=/models

# Tesseract is required for OCR; libglib/libgl are needed by OpenCV
RUN apt-get update \
 && apt-get install -y --no-install-recommends tesseract-ocr libglib2.0-0 libgl1 curl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt requirements-dev.txt requirements-medgemma.txt ./
RUN pip install -r requirements.txt
# INSTALL_DEV=true adds pytest (used to run the test suite inside a container)
ARG INSTALL_DEV=false
RUN if [ "$INSTALL_DEV" = "true" ]; then pip install -r requirements-dev.txt; fi
# INSTALL_MEDGEMMA=true adds torch and transformers for LLM_PROVIDER=medgemma (large)
ARG INSTALL_MEDGEMMA=false
RUN if [ "$INSTALL_MEDGEMMA" = "true" ]; then pip install -r requirements-medgemma.txt; fi

COPY . .
RUN useradd --create-home --uid 10001 medicure \
 && mkdir -p /data /models && chown -R medicure:medicure /data /models /app
USER medicure

EXPOSE 9000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
  CMD curl -fsS http://127.0.0.1:9000/ || exit 1
CMD ["uvicorn", "ml_api:app", "--host", "0.0.0.0", "--port", "9000"]
