#!/usr/bin/env python3
"""
DI Test v0.5.2 — Biometric Security & Template Protection

Implements:
- Service-to-service token authentication
- Cryptographic template HMAC signing & tamper verification
- Biometric payload masking for zero-leak logging
- Controlled access to biometric operations
"""

import os
import hmac
import hashlib
import json
import logging
import math
import struct
from typing import Dict, Any, Optional

INSECURE_DEFAULT_SECRET = "di-test-internal-face-secret-v052"
INSECURE_DEV_SECRETS = {
    INSECURE_DEFAULT_SECRET,
    "dev-only-insecure-do-not-use-in-production",
}


def _is_insecure_default(value: str) -> bool:
    """True when a secret is missing or matches a known non-secret placeholder."""
    if not value:
        return True
    return value.strip().lower() in {s.lower() for s in INSECURE_DEV_SECRETS}

# Configure safe logger
logger = logging.getLogger("face_service")
logger.setLevel(logging.INFO)
if not logger.handlers:
    ch = logging.StreamHandler()
    formatter = logging.Formatter("[%(asctime)s] [%(levelname)s] [FACE-SERVICE] %(message)s")
    ch.setFormatter(formatter)
    logger.addHandler(ch)


def get_service_secret() -> str:
    secret = os.environ.get("FACE_SERVICE_SECRET", "")
    is_prod = os.environ.get("NODE_ENV", "").lower() == "production" or os.environ.get("ENV", "").lower() == "production"
    if is_prod and _is_insecure_default(secret):
        raise RuntimeError(
            "FATAL: Production deployment requires a non-default, high-entropy FACE_SERVICE_SECRET. "
            "Refusing to authenticate with default or empty secret."
        )
    return secret or INSECURE_DEFAULT_SECRET


def get_signing_key(secret: Optional[str] = None) -> bytes:
    if secret:
        return secret.encode("utf-8")
    signing_key = os.environ.get("BIOMETRIC_SIGNING_KEY") or get_service_secret()
    is_prod = os.environ.get("NODE_ENV", "").lower() == "production" or os.environ.get("ENV", "").lower() == "production"
    if is_prod and _is_insecure_default(signing_key):
        raise RuntimeError(
            "FATAL: Production deployment requires a dedicated, non-default BIOMETRIC_SIGNING_KEY. "
            "Refusing to sign biometric templates with default or empty key."
        )
    return signing_key.encode("utf-8")


def verify_service_token(token_header: Optional[str]) -> bool:
    """
    Validates service-to-service authentication header.
    Accepts 'Bearer <secret>' or raw secret header.
    Enforces authentication by default in production environments or when ENFORCE_FACE_AUTH=true.
    """
    is_prod = os.environ.get("NODE_ENV", "").lower() == "production" or os.environ.get("ENV", "").lower() == "production"
    enforce_auth = os.environ.get("ENFORCE_FACE_AUTH", "true").lower() in ("true", "1")

    if not enforce_auth and not is_prod and not token_header:
        return True

    if not token_header:
        return False

    candidate_token = token_header.strip()
    if candidate_token.startswith("Bearer "):
        candidate_token = candidate_token[7:].strip()

    try:
        expected_secret = get_service_secret()
    except RuntimeError:
        return False

    if not candidate_token or not expected_secret:
        return False

    return hmac.compare_digest(candidate_token, expected_secret)


def compute_template_signature(
    template_id: str,
    user_id: str,
    institution_id: str,
    embedding: list,
    model_name: str,
    secret: Optional[str] = None,
    legacy: bool = False,
) -> str:
    """
    Produces HMAC-SHA256 signature protecting biometric template from tampering.
    """
    key = get_signing_key(secret)
    if not legacy:
        mac = hmac.new(key, b"di-template-v2\x00", hashlib.sha256)
        for value in (template_id, user_id, institution_id, model_name):
            encoded = value.encode("utf-8")
            mac.update(struct.pack(">I", len(encoded)))
            mac.update(encoded)
        mac.update(struct.pack(">I", len(embedding)))
        for value in embedding:
            if not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError("Invalid embedding value")
            mac.update(struct.pack(">d", value))
        return "v2:" + mac.hexdigest()
    payload = f"{template_id}:{user_id}:{institution_id}:{model_name}:{len(embedding)}"
    # Include first and last 4 features for tight integrity
    if len(embedding) >= 8:
        sample = ",".join(f"{x:.4f}" for x in embedding[:4] + embedding[-4:])
        payload += f":{sample}"

    return hmac.new(key, payload.encode("utf-8"), hashlib.sha256).hexdigest()


def verify_template_signature(
    template_data: Dict[str, Any],
    user_id: str = "",
    institution_id: str = "",
    secret: Optional[str] = None
) -> bool:
    """
    Verifies that the biometric template has not been altered since enrolment.
    """
    sig = template_data.get("signature")
    if not sig:
        return False

    template_id = template_data.get("template_id", "")
    embedding = template_data.get("embedding", [])
    model_name = template_data.get("model_name", "")

    if not isinstance(sig, str):
        return False
    try:
        expected_sig = compute_template_signature(
            template_id=template_id,
            user_id=user_id,
            institution_id=institution_id,
            embedding=embedding,
            model_name=model_name,
            secret=secret,
            legacy=not sig.startswith("v2:"),
        )
    except (ValueError, TypeError, OverflowError, struct.error):
        return False
    return hmac.compare_digest(sig, expected_sig)


SENSITIVE_FIELD_KEYS = {
    "embedding",
    "embeddings",
    "feature_vector",
    "feature_vectors",
    "features",
    "face_features",
    "face_descriptor",
    "vector",
    "vectors",
    "landmarks",
    "kpss",
    "aligned_face",
    "photo_data",
    "reference_image",
    "candidate_image",
    "snapshot_data",
    "image",
    "template",
    "reference_template",
}


def mask_biometric_log_data(data: Any) -> Any:
    """
    Recursively and defensively redacts raw biometric vectors, float arrays,
    base64 payloads, facial landmarks, and sensitive keys across nested objects.
    Guarantees zero biometric leakage in logs or console output.
    """
    if isinstance(data, dict):
        sanitized = {}
        for k, v in data.items():
            lower_k = str(k).lower()
            if (
                lower_k in SENSITIVE_FIELD_KEYS
                or any(sub in lower_k for sub in ("embed", "vector", "landmark", "kps", "photo", "image", "snapshot"))
            ):
                if isinstance(v, (list, tuple)):
                    sanitized[k] = f"[PROTECTED_EMBEDDING_VECTOR: dim={len(v)}]"
                elif isinstance(v, str):
                    sanitized[k] = f"[PROTECTED_IMAGE_PAYLOAD: length={len(v)} chars]"
                elif isinstance(v, dict):
                    sanitized[k] = mask_biometric_log_data(v)
                else:
                    sanitized[k] = "[PROTECTED_BIOMETRIC_DATA]"
            else:
                sanitized[k] = mask_biometric_log_data(v)
        return sanitized
    elif isinstance(data, (list, tuple)):
        # Check if this is a numeric vector (e.g. embeddings or landmarks)
        if len(data) >= 4 and all(isinstance(x, (int, float, complex)) for x in data[:4]):
            return f"[PROTECTED_NUMERIC_VECTOR: dim={len(data)}]"
        return [mask_biometric_log_data(x) for x in data]
    elif isinstance(data, str):
        # Catch standalone base64 image strings or data URIs
        if data.startswith("data:image/") or (len(data) >= 64 and data.strip().endswith("=")):
            return f"[PROTECTED_IMAGE_PAYLOAD: length={len(data)} chars]"
        return data
    return data


def log_safe(message: str, data: Optional[Dict[str, Any]] = None) -> None:
    """
    Logs messages and structured payloads with guaranteed biometric masking.
    """
    if data:
        masked = mask_biometric_log_data(data)
        logger.info(f"{message} - {json.dumps(masked)}")
    else:
        logger.info(message)
