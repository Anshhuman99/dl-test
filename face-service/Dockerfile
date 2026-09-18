FROM python:3.11-slim
WORKDIR /app

# Zero external dependencies for standard lib mode, or install requirements
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt || true

COPY app.py .

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD python3 -c 'import urllib.request; urllib.request.urlopen("http://localhost:8000/health")' || exit 1

CMD ["python3", "app.py", "8000"]
