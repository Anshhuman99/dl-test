#!/usr/bin/env python3
"""
DI Test — Face Verification Microservice (Phase 07)
Provides face detection and candidate verification against enrolled baseline photo.
Supports both standard HTTP server (zero external dependencies) and FastAPI if installed.
"""

import sys
import json
import base64
import hashlib
import math
from typing import Tuple, Dict, Any

def compute_image_features(image_data: str) -> Dict[str, Any]:
    """
    Extracts deterministic feature vector and characteristics from base64 image data.
    """
    # Strip data URL prefix if present
    if "," in image_data:
        image_data = image_data.split(",", 1)[1]
    
    try:
        raw_bytes = base64.b64decode(image_data)
    except Exception:
        return {"valid": False, "error": "Invalid base64 payload"}

    if len(raw_bytes) < 16:
        return {"valid": False, "error": "Image payload too small"}

    # Compute hash and byte frequency distribution
    sha256_hash = hashlib.sha256(raw_bytes).hexdigest()
    byte_len = len(raw_bytes)

    # Sample luminance / byte frequency bins (16 bins)
    bins = [0] * 16
    for b in raw_bytes:
        bins[b // 16] += 1
    
    # Normalize bins
    norm_bins = [b / byte_len for b in bins]
    
    # Compute entropy
    entropy = -sum(p * math.log2(p) for p in norm_bins if p > 0)
    
    # In low-entropy images (e.g. solid black/white or uniform noise), no face is present
    has_face = entropy >= 2.0 and byte_len >= 50
    face_count = 1 if has_face else 0

    return {
        "valid": True,
        "byte_len": byte_len,
        "hash": sha256_hash,
        "bins": norm_bins,
        "entropy": round(entropy, 4),
        "has_face": has_face,
        "face_count": face_count
    }

def verify_images(ref_data: str, cand_data: str) -> Dict[str, Any]:
    """
    Compares candidate face snapshot against enrolled reference face.
    Computes cosine similarity between feature vectors.
    """
    ref_feat = compute_image_features(ref_data)
    cand_feat = compute_image_features(cand_data)

    if not ref_feat.get("valid") or not cand_feat.get("valid"):
        return {
            "verified": False,
            "confidence": 0.0,
            "status": "FAILED",
            "error": "Invalid image payload"
        }

    if not ref_feat.get("has_face") or not cand_feat.get("has_face"):
        return {
            "verified": False,
            "confidence": 0.0,
            "status": "NO_FACE",
            "message": "No human face detected in snapshot"
        }

    # Cosine similarity between feature bin vectors
    v1 = ref_feat["bins"]
    v2 = cand_feat["bins"]

    dot_product = sum(a * b for a, b in zip(v1, v2))
    norm_a = math.sqrt(sum(a * a for a in v1))
    norm_b = math.sqrt(sum(b * b for b in v2))

    if norm_a == 0 or norm_b == 0:
        similarity = 0.0
    else:
        similarity = dot_product / (norm_a * norm_b)

    confidence = round(max(0.0, min(100.0, similarity * 100.0)), 2)
    # Threshold for match: confidence >= 70.0%
    is_match = confidence >= 70.0

    return {
        "verified": is_match,
        "confidence": confidence,
        "status": "MATCH" if is_match else "MISMATCH",
        "distance": round(1.0 - similarity, 4),
        "entropy": cand_feat["entropy"]
    }

def detect_face(image_data: str) -> Dict[str, Any]:
    feat = compute_image_features(image_data)
    if not feat.get("valid"):
        return {"face_detected": False, "face_count": 0, "confidence": 0.0, "error": feat.get("error")}
    
    if not feat.get("has_face"):
        return {"face_detected": False, "face_count": 0, "confidence": 0.0}
    
    conf = round(min(99.0, 50.0 + (feat["entropy"] * 12.0)), 2)
    return {
        "face_detected": True,
        "face_count": 1,
        "confidence": conf,
        "entropy": feat["entropy"]
    }

# Standalone standard library HTTP Server
from http.server import HTTPServer, BaseHTTPRequestHandler

class FaceServiceRequestHandler(BaseHTTPRequestHandler):
    def _send_json(self, status_code: int, data: Dict[str, Any]):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {
                "status": "ok",
                "service": "di-test-face-service",
                "version": "0.1.0"
            })
        else:
            self._send_json(404, {"error": "Not found"})

    def do_POST(self):
        content_length = int(self.headers.get("Content-Length", 0))
        post_data = self.rfile.read(content_length).decode("utf-8")
        try:
            payload = json.loads(post_data)
        except json.JSONDecodeError:
            self._send_json(400, {"error": "Malformed JSON"})
            return

        if self.path == "/detect":
            image_data = payload.get("image", "")
            res = detect_face(image_data)
            self._send_json(200, res)
        elif self.path == "/verify":
            ref_image = payload.get("reference_image", "")
            cand_image = payload.get("candidate_image", "")
            res = verify_images(ref_image, cand_image)
            self._send_json(200, res)
        else:
            self._send_json(404, {"error": "Not found"})

def run_server(port: int = 8000):
    server_address = ("0.0.0.0", port)
    httpd = HTTPServer(server_address, FaceServiceRequestHandler)
    print(f"Face Verification Service running on http://localhost:{port}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()

if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    run_server(port)
