FROM python:3.11-slim
WORKDIR /app

# Zero external dependencies for standard lib mode, or install requirements
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt || true

COPY *.py .
COPY models/ ./models/

# The buffalo_l weights are licensed artefacts and are not committed. Fail the
# build with an actionable message rather than shipping an image that cannot
# serve biometrics.
RUN python3 -c "\
import os,sys;\
d='./models/buffalo_l';\
req=['det_10g.onnx','w600k_r50.onnx'];\
missing=[f for f in req if not os.path.exists(os.path.join(d,f))];\
sys.exit('FATAL: missing buffalo_l weights: %s. Run ./scripts/fetch-buffalo-l-models.sh before building, or mount them into the image.' % ', '.join(missing)) if missing else None"

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD python3 -c 'import urllib.request; urllib.request.urlopen("http://localhost:8000/health")' || exit 1

CMD ["python3", "app.py", "8000"]
