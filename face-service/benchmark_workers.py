"""Benchmark the local service with the same face fixture at 2–8 inference slots."""
import argparse
import concurrent.futures
from contextlib import closing
import http.client
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys
import time
import uuid


def benchmark(directory, workers, seconds, port):
    env = {**os.environ, "FACE_SERVICE_WORKERS": str(workers),
           "FACE_SERVICE_ORT_THREADS": "1", "FACE_SERVICE_BIND_HOST": "127.0.0.1",
           "PROCTORING_DETECTOR_INPUT_SIZE": "320"}
    env.pop("FACE_SERVICE_TLS_CERT_FILE", None)
    env.pop("FACE_SERVICE_TLS_KEY_FILE", None)
    with (directory / f"worker-{workers}.log").open("w") as log:
        service = subprocess.Popen([sys.executable, "app.py", str(port)], env=env,
                                   cwd=Path(__file__).parent, stdout=log, stderr=log)
        try:
            headers = {"Authorization": "Bearer " + env["FACE_SERVICE_SECRET"],
                       "Content-Type": "application/json"}
            student = str(uuid.uuid4())
            institution = str(uuid.uuid4())

            def call(connection, path, payload=None):
                connection.request("POST" if payload else "GET", path, payload, headers)
                response = connection.getresponse()
                return response.status, response.read()

            with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=5)) as conn:
                for _ in range(100):
                    try:
                        if call(conn, "/health")[0] == 200:
                            break
                    except (OSError, http.client.HTTPException):
                        conn.close()
                        time.sleep(.1)
                else:
                    raise RuntimeError("Face process failed to start")
                status, enrolled = call(conn, "/enroll", json.dumps({
                    "image": (directory / "reference.b64").read_text(),
                    "user_id": student, "institution_id": institution,
                }))
                if status != 200:
                    raise RuntimeError("Fixture enrollment failed")
                template = json.loads(enrolled)["template"]
            import base64
            frame = json.dumps({"image": base64.b64encode((directory / "webcam.jpg").read_bytes()).decode(),
                                "include_landmarks": False})
            identity = json.dumps({"template": template, "candidate_image": (directory / "match.b64").read_text(),
                                   "context": {"user_id": student, "institution_id": institution}})
            deadline = time.monotonic() + seconds

            def load(path, payload):
                times = []
                rejected = 0
                with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=8)) as conn:
                    while time.monotonic() < deadline:
                        start = time.monotonic()
                        status, response = call(conn, path, payload)
                        if status == 200 and (path != "/verify" or json.loads(response)["verified"]):
                            times.append((time.monotonic() - start) * 1000)
                        else:
                            rejected += 1
                            time.sleep(.075)
                        if path == "/verify":
                            time.sleep(.18)
                return times, rejected

            data = {}
            with concurrent.futures.ThreadPoolExecutor(max_workers=9) as load_threads:
                runs = {"/observe": [load_threads.submit(load, "/observe", frame) for _ in range(7)],
                        "/verify": [load_threads.submit(load, "/verify", identity) for _ in range(2)]}
                for path, results in runs.items():
                    results = [result.result() for result in results]
                    timings = [time for times, _ in results for time in times]
                    data[path] = {"completed": len(timings), "rejected": sum(r for _, r in results),
                                  "p95_ms": round(statistics.quantiles(timings, n=20)[18], 2) if len(timings) > 1 else None}
            print(json.dumps({"workers": workers, "seconds": seconds, **data}), flush=True)
        finally:
            service.terminate()
            service.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixtures", type=Path)
    parser.add_argument("--seconds", type=float, default=8)
    parser.add_argument("--port", type=int, default=8248)
    args = parser.parse_args()
    for slots in range(2, 9):
        benchmark(args.fixtures, slots, args.seconds, args.port)
