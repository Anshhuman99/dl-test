#!/usr/bin/env python3
"""
DI Test v0.5.2 — InsightFace buffalo_l Biometric Recognition Provider

Integrates the production-grade InsightFace buffalo_l deep neural network bundle:
- Face Detection & 5-point Keypoints: det_10g.onnx (SCRFD-10GF)
- Facial Alignment: Canonical 5-point similarity transformation (112x112 px)
- Biometric Feature Extraction: w600k_r50.onnx (ArcFace ResNet-50, 512 dimensions)
- 1:1 Biometric Verification: Cosine similarity on 512-dimensional L2-normalized embeddings
- Presentation Attack Detection: Passive Liveness Detector integration

Licensing & Production Disclaimer:
buffalo_l (SCRFD + ArcFace WebFace600K) is licensed for NON-COMMERCIAL RESEARCH ONLY.
Commercial production CBT deployment requires licensing or drop-in replacement with an
in-house trained model.
"""

import os
import io
import time
import math
import uuid
import datetime
import numpy as np
from PIL import Image
from typing import Dict, Any, List, Optional, Tuple

import cv2
import insightface
import onnxruntime
from insightface.model_zoo import get_model
from insightface.utils import face_align

from interfaces import (
    FaceDetector,
    FaceAligner,
    FaceEmbedder,
    FaceVerifier,
    LivenessDetector,
    FaceRecognitionProvider,
    DetectedFace,
    FaceBoundingBox,
    FaceLandmarks,
    FaceQuality,
    AlignedFace,
    BiometricTemplate,
    VerificationDecision,
    LivenessDecision,
)
from detector import decode_image_bytes, compute_face_quality
from liveness import DefaultLivenessDetector
from security import compute_template_signature, log_safe

# Default model directory resolution
DEFAULT_MODELS_DIR = os.path.abspath(
    os.environ.get("BUFFALO_L_DIR") or os.path.join(os.path.dirname(__file__), "models", "buffalo_l")
)

DEFAULT_BUFFALO_L_THRESHOLD_MATCH = 0.50
DEFAULT_BUFFALO_L_THRESHOLD_UNCERTAIN = 0.35

# Calibrated decision thresholds for ArcFace ResNet50 (buffalo_l)
# ArcFace cosine similarity range is [-1.0, 1.0], with intra-subject genuine pairs > 0.90 and impostor pairs < 0.25
BUFFALO_L_THRESHOLD_MATCH = float(os.environ.get("BUFFALO_L_THRESH_MATCH", str(DEFAULT_BUFFALO_L_THRESHOLD_MATCH)))
BUFFALO_L_THRESHOLD_UNCERTAIN = float(os.environ.get("BUFFALO_L_THRESH_UNCERTAIN", str(DEFAULT_BUFFALO_L_THRESHOLD_UNCERTAIN)))

def load_inference_model(path, providers):
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = max(1, int(os.environ.get("FACE_SERVICE_ORT_THREADS", "1")))
    options.inter_op_num_threads = 1
    options.execution_mode = onnxruntime.ExecutionMode.ORT_SEQUENTIAL
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    options.add_session_config_entry("session.inter_op.allow_spinning", "0")
    return get_model(path, providers=providers, sess_options=options)


class BuffaloLFaceDetector(FaceDetector):
    """
    SCRFD-10GF Face Detector from InsightFace buffalo_l bundle (det_10g.onnx).
    Extracts bounding boxes, detection scores, and 5 facial landmarks.
    Strictly returns empty list when no face meets detection threshold.
    Never falls back to synthetic or HOG/LBP face generators.
    """

    def __init__(self, model_path: Optional[str] = None, providers: Optional[List[str]] = None):
        if model_path is None:
            model_path = os.path.join(DEFAULT_MODELS_DIR, "det_10g.onnx")

        if not os.path.exists(model_path):
            raise FileNotFoundError(
                f"buffalo_l detection model not found at {model_path}. "
                "Ensure det_10g.onnx is extracted in face-service/models/buffalo_l/"
            )

        self.model_path = model_path
        self.providers = providers or ["CPUExecutionProvider"]
        self.detector = load_inference_model(model_path, self.providers)
        self.detector.prepare(ctx_id=0, input_size=(640, 640), det_thresh=0.50)
        log_safe(f"Loaded SCRFD detector from {model_path} with providers {self.providers}")

    def detect(self, image_bytes: bytes) -> List[DetectedFace]:
        try:
            rgb = decode_image_bytes(image_bytes)
        except Exception:
            return []
        return self.detect_image(rgb)

    def detect_image(self, rgb: np.ndarray, input_size: Optional[Tuple[int, int]] = None, *, assess_quality: bool = True) -> List[DetectedFace]:
        if rgb is None or rgb.size == 0 or rgb.shape[0] < 20 or rgb.shape[1] < 20:
            return []

        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)

        # Run SCRFD detection
        bboxes, kpss = self.detector.detect(bgr, input_size=input_size, max_num=0, metric="default")

        # If SCRFD detects no face, return empty list. No synthetic fallback permitted.
        if bboxes is None or len(bboxes) == 0:
            return []

        detected_faces: List[DetectedFace] = []
        for i in range(len(bboxes)):
            bbox_raw = bboxes[i]
            x1, y1, x2, y2, score = float(bbox_raw[0]), float(bbox_raw[1]), float(bbox_raw[2]), float(bbox_raw[3]), float(bbox_raw[4])
            if score < 0.50:
                continue

            w = max(1, int(x2 - x1))
            h = max(1, int(y2 - y1))
            bx = max(0, int(x1))
            by = max(0, int(y1))

            landmarks: Optional[FaceLandmarks] = None
            if kpss is not None and i < len(kpss):
                pts = kpss[i]  # 5x2 array: left_eye, right_eye, nose, mouth_left, mouth_right
                landmarks = FaceLandmarks(
                    left_eye=(int(pts[0][0]), int(pts[0][1])),
                    right_eye=(int(pts[1][0]), int(pts[1][1])),
                    nose_tip=(int(pts[2][0]), int(pts[2][1])),
                    mouth_left=(int(pts[3][0]), int(pts[3][1])),
                    mouth_right=(int(pts[4][0]), int(pts[4][1])),
                )

            # Crop for quality evaluation
            quality = None
            if assess_quality:
                crop = rgb[by:by + h, bx:bx + w]
                gray_crop = cv2.cvtColor(crop, cv2.COLOR_RGB2GRAY) if crop.size > 0 else np.zeros((16, 16), dtype=np.uint8)
                quality = compute_face_quality(gray_crop)

            detected_faces.append(
                DetectedFace(
                    bbox=FaceBoundingBox(bx, by, w, h),
                    landmarks=landmarks,
                    confidence=round(score * 100.0, 2),
                    quality=quality,
                )
            )

        return detected_faces


class BuffaloLFaceAligner(FaceAligner):
    """
    Standard ArcFace 5-point Similarity Alignment (112x112 px).
    Uses insightface.utils.face_align.norm_crop to perform canonical affine transformation.
    """

    def __init__(self, image_size: int = 112):
        self.image_size = image_size

    def align(self, image_bytes: bytes, face: DetectedFace) -> AlignedFace:
        aligned_crop = self.align_image(decode_image_bytes(image_bytes), face)
        out_buf = io.BytesIO()
        Image.fromarray(aligned_crop).save(out_buf, format="PNG")
        return AlignedFace(
            image_bytes=out_buf.getvalue(),
            width=self.image_size,
            height=self.image_size,
            landmarks=face.landmarks,
        )

    def align_image(self, rgb: np.ndarray, face: DetectedFace) -> np.ndarray:
        if face.landmarks:
            lm = face.landmarks
            kps = np.array([
                lm.left_eye,
                lm.right_eye,
                lm.nose_tip,
                lm.mouth_left,
                lm.mouth_right,
            ], dtype=np.float32)

            return face_align.norm_crop(rgb, landmark=kps, image_size=self.image_size)
        else:
            # Fallback to bounding box crop if landmarks unavailable
            bx = max(0, face.bbox.x)
            by = max(0, face.bbox.y)
            bw = min(face.bbox.width, rgb.shape[1] - bx)
            bh = min(face.bbox.height, rgb.shape[0] - by)
            crop = rgb[by:by + bh, bx:bx + bw]
            return cv2.resize(crop, (self.image_size, self.image_size), interpolation=cv2.INTER_CUBIC)


class BuffaloLFaceEmbedder(FaceEmbedder):
    """
    ArcFace ResNet-50 Face Recognition Embedder from buffalo_l (w600k_r50.onnx).
    Produces 512-dimensional L2-normalized unit vectors.
    """

    def __init__(self, model_path: Optional[str] = None, providers: Optional[List[str]] = None):
        if model_path is None:
            model_path = os.path.join(DEFAULT_MODELS_DIR, "w600k_r50.onnx")

        if not os.path.exists(model_path):
            raise FileNotFoundError(
                f"buffalo_l recognition model not found at {model_path}. "
                "Ensure w600k_r50.onnx is extracted in face-service/models/buffalo_l/"
            )

        self.model_path = model_path
        self.providers = providers or ["CPUExecutionProvider"]
        self.recognizer = load_inference_model(model_path, self.providers)
        self.recognizer.prepare(ctx_id=0)

        self._dim = 512
        self._model_name = "InsightFace-buffalo_l-w600k_r50"
        self._model_version = "1.0.0-buffalo_l"
        self._licence = "Non-Commercial Research Purpose Only (DeepInsight / WebFace600K)"
        self._licence_status = "Restricted Non-Commercial / Research-Only"

        log_safe(f"Loaded ArcFace ResNet50 embedder from {model_path} (dim=512) with providers {self.providers}")

    @property
    def dimension(self) -> int:
        return self._dim

    @property
    def model_name(self) -> str:
        return self._model_name

    @property
    def model_version(self) -> str:
        return self._model_version

    @property
    def licence(self) -> str:
        return self._licence

    @property
    def licence_status(self) -> str:
        return self._licence_status

    def embed(self, aligned_face: AlignedFace) -> List[float]:
        """
        Passes canonical 112x112 face through ArcFace ResNet50 to produce
        a 512-dimensional L2-normalized biometric vector.
        """
        with Image.open(io.BytesIO(aligned_face.image_bytes)) as img:
            return self.embed_image(np.asarray(img.convert("RGB")))

    def embed_image(self, rgb: np.ndarray) -> List[float]:
        # Preserve the existing channel order and ArcFace normalization.
        feat = self.recognizer.get_feat(rgb)  # Shape (1, 512)
        vec = feat[0].astype(np.float32)

        # Ensure unit L2 normalization: ||v|| = 1.0
        norm = np.linalg.norm(vec)
        if norm > 1e-6:
            vec = vec / norm
        else:
            vec = np.ones(512, dtype=np.float32) / math.sqrt(512)

        return [round(float(x), 6) for x in vec]


class BuffaloLFaceVerifier(FaceVerifier):
    """
    1:1 Cosine Similarity Verifier for 512-dimensional ArcFace embeddings.
    """

    def __init__(
        self,
        threshold_match: float = BUFFALO_L_THRESHOLD_MATCH,
        threshold_uncertain: float = BUFFALO_L_THRESHOLD_UNCERTAIN,
    ):
        self.threshold_match = threshold_match
        self.threshold_uncertain = threshold_uncertain

    def calibrate(self, threshold_match: float, threshold_uncertain: float) -> None:
        if threshold_uncertain >= threshold_match:
            raise ValueError("threshold_uncertain must be strictly less than threshold_match")
        self.threshold_match = float(threshold_match)
        self.threshold_uncertain = float(threshold_uncertain)

    def compare(
        self,
        template_embedding: List[float],
        candidate_embedding: List[float],
    ) -> VerificationDecision:
        if len(template_embedding) != len(candidate_embedding):
            raise ValueError(
                f"Embedding dimension mismatch: template={len(template_embedding)}, candidate={len(candidate_embedding)}"
            )

        dot_product = sum(a * b for a, b in zip(template_embedding, candidate_embedding))
        norm_a = math.sqrt(sum(a * a for a in template_embedding))
        norm_b = math.sqrt(sum(b * b for b in candidate_embedding))

        if norm_a == 0 or norm_b == 0:
            similarity = 0.0
        else:
            similarity = dot_product / (norm_a * norm_b)

        similarity = max(-1.0, min(1.0, float(similarity)))
        distance = max(0.0, 1.0 - similarity)

        # In ArcFace, similarity >= threshold_match indicates verified identity
        if similarity >= self.threshold_match:
            status = "VERIFIED"
            verified = True
            review_required = False
            # Scale confidence to [75, 99.9]
            confidence = min(99.9, 75.0 + (similarity - self.threshold_match) * 45.0)
        elif similarity >= self.threshold_uncertain:
            status = "UNCERTAIN"
            verified = False
            review_required = True
            confidence = 50.0 + (similarity - self.threshold_uncertain) / (self.threshold_match - self.threshold_uncertain) * 24.0
        else:
            status = "MISMATCH"
            verified = False
            review_required = True
            confidence = max(0.0, similarity * 100.0)

        return VerificationDecision(
            status=status,
            verified=verified,
            confidence=round(confidence, 2),
            similarity=round(similarity, 4),
            distance=round(distance, 4),
            threshold_match=self.threshold_match,
            threshold_uncertain=self.threshold_uncertain,
            review_required=review_required,
        )


class BuffaloLFaceRecognitionProvider(FaceRecognitionProvider):
    """
    Authoritative InsightFace buffalo_l Biometric Recognition Provider.
    Coordinates SCRFD face detection, 5-point alignment, ArcFace 512-d embedding,
    1:1 verification, and passive presentation attack detection.
    """

    def __init__(
        self,
        models_dir: Optional[str] = None,
        providers: Optional[List[str]] = None,
    ):
        models_dir = models_dir or DEFAULT_MODELS_DIR
        self.models_dir = models_dir
        self.providers = providers or ["CPUExecutionProvider"]

        # Instantiate real buffalo_l components
        self.detector = BuffaloLFaceDetector(
            model_path=os.path.join(models_dir, "det_10g.onnx"),
            providers=self.providers,
        )
        self.aligner = BuffaloLFaceAligner(image_size=112)
        self.embedder = BuffaloLFaceEmbedder(
            model_path=os.path.join(models_dir, "w600k_r50.onnx"),
            providers=self.providers,
        )
        self.verifier = BuffaloLFaceVerifier(
            threshold_match=BUFFALO_L_THRESHOLD_MATCH,
            threshold_uncertain=BUFFALO_L_THRESHOLD_UNCERTAIN,
        )
        self.liveness = DefaultLivenessDetector()

        log_safe("BuffaloLFaceRecognitionProvider initialized successfully with det_10g.onnx and w600k_r50.onnx")

    def detect_faces(self, image_bytes: bytes) -> Dict[str, Any]:
        faces = self.detector.detect(image_bytes)
        face_count = len(faces)
        primary_face = faces[0] if face_count > 0 else None

        return {
            "face_detected": face_count > 0,
            "face_count": face_count,
            "confidence": primary_face.confidence if primary_face else 0.0,
            "faces": [f.to_dict() for f in faces],
            "quality": primary_face.quality.to_dict() if primary_face else {},
        }

    def _decode_and_detect(self, image_bytes: bytes):
        try:
            rgb = decode_image_bytes(image_bytes)
        except Exception:
            return None, []
        return rgb, self.detector.detect_image(rgb)

    def enroll_face(
        self,
        image_bytes: bytes,
        user_id: str = "",
        institution_id: str = "",
    ) -> Dict[str, Any]:
        rgb, faces = self._decode_and_detect(image_bytes)

        if len(faces) == 0:
            return {
                "success": False,
                "error": "No clear face detected in the enrolment image. Please face the camera directly.",
                "error_code": "NO_FACE",
                "template": None,
            }

        if len(faces) > 1:
            return {
                "success": False,
                "error": f"Multiple faces detected ({len(faces)}). Enrolment requires exactly one candidate.",
                "error_code": "MULTIPLE_FACES",
                "template": None,
            }

        face = faces[0]

        if not face.quality.usable:
            return {
                "success": False,
                "error": f"Face image quality unusable: {', '.join(face.quality.reasons)}",
                "error_code": "POOR_QUALITY",
                "template": None,
                "quality": face.quality.to_dict(),
            }

        embedding = self.embedder.embed_image(self.aligner.align_image(rgb, face))
        template_id = str(uuid.uuid4())
        created_at = datetime.datetime.now(datetime.timezone.utc).isoformat()

        signature = compute_template_signature(
            template_id=template_id,
            user_id=user_id,
            institution_id=institution_id,
            embedding=embedding,
            model_name=self.embedder.model_name,
        )

        template = BiometricTemplate(
            template_id=template_id,
            model_name=self.embedder.model_name,
            model_version=self.embedder.model_version,
            dimension=self.embedder.dimension,
            embedding=embedding,
            quality=face.quality,
            created_at=created_at,
            signature=signature,
        )

        template_dict = template.to_dict(include_embedding=True)
        template_dict["user_id"] = user_id
        template_dict["institution_id"] = institution_id

        log_safe("Face enrolled successfully via buffalo_l", {
            "template_id": template_id,
            "user_id": user_id,
            "model": self.embedder.model_name,
            "dimension": self.embedder.dimension,
        })

        return {
            "success": True,
            "error": None,
            "template": template_dict,
            "quality": face.quality.to_dict(),
        }

    def verify_face(
        self,
        reference_template: Dict[str, Any],
        candidate_image_bytes: bytes,
        context: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        template_embedding = reference_template.get("embedding")
        if not template_embedding or len(template_embedding) != self.embedder.dimension:
            return {
                "verified": False,
                "confidence": 0.0,
                "status": "FAILED",
                "error": f"Invalid reference biometric template: expected dim {self.embedder.dimension}, got {len(template_embedding) if template_embedding else 0}",
                "review_required": True,
            }

        # 1. Enforce biometric template integrity check (fail closed on tampering or missing signature)
        from security import verify_template_signature
        # When the caller supplies an expected identity, it must bind verification;
        # the signed template's own identifiers cannot override that expectation.
        t_user_id = context.get("user_id", "") if context and "user_id" in context else reference_template.get("user_id", "")
        t_inst_id = context.get("institution_id", "") if context and "institution_id" in context else reference_template.get("institution_id", "")
        if not reference_template.get("signature") or not verify_template_signature(reference_template, user_id=t_user_id, institution_id=t_inst_id):
            return {
                "verified": False,
                "confidence": 0.0,
                "status": "FAILED",
                "error": "Biometric template cryptographic integrity check failed: signature missing, tampered, or invalid",
                "review_required": True,
            }

        rgb, faces = self._decode_and_detect(candidate_image_bytes)

        if len(faces) == 0:
            return {
                "verified": False,
                "confidence": 0.0,
                "status": "NO_FACE",
                "error": "No face detected in candidate image snapshot",
                "review_required": True,
            }

        if len(faces) > 1:
            return {
                "verified": False,
                "confidence": 0.0,
                "status": "MULTIPLE_FACES",
                "error": f"Multiple faces ({len(faces)}) detected in candidate exam snapshot",
                "review_required": True,
            }

        face = faces[0]

        # 2. Reject unusable / poor quality candidate faces
        if not face.quality.usable:
            return {
                "verified": False,
                "confidence": 0.0,
                "status": "FAILED",
                "error": f"Candidate image quality unusable: {', '.join(face.quality.reasons)}",
                "review_required": True,
                "quality": face.quality.to_dict(),
            }

        cand_embedding = self.embedder.embed_image(self.aligner.align_image(rgb, face))

        # 1:1 Biometric Comparison
        decision = self.verifier.compare(template_embedding, cand_embedding)

        # Passive Presentation Attack Detection (Liveness)
        liveness_decision = self.liveness.check_image_liveness(rgb, face)

        effective_verified = decision.verified
        effective_status = decision.status

        if liveness_decision.status == "SPOOF":
            effective_verified = False
            effective_status = "FAILED"
        elif liveness_decision.status == "UNCERTAIN" and decision.verified:
            effective_verified = False
            effective_status = "UNCERTAIN"

        log_safe("Verification evaluated via buffalo_l", {
            "status": effective_status,
            "verified": effective_verified,
            "similarity": decision.similarity,
            "liveness_status": liveness_decision.status,
            "review_required": decision.review_required or (liveness_decision.status != "LIVE"),
        })

        status_compat = "MATCH" if effective_status == "VERIFIED" else effective_status

        return {
            "verified": effective_verified,
            "confidence": decision.confidence,
            "status": status_compat,
            "raw_status": effective_status,
            "similarity": decision.similarity,
            "distance": decision.distance,
            "threshold_match": decision.threshold_match,
            "threshold_uncertain": decision.threshold_uncertain,
            "review_required": decision.review_required or (liveness_decision.status != "LIVE"),
            "liveness": liveness_decision.to_dict(),
            "quality": face.quality.to_dict(),
            "model_info": {
                "name": self.embedder.model_name,
                "version": self.embedder.model_version,
                "dimension": self.embedder.dimension,
                "licence": self.embedder.licence,
                "licence_status": self.embedder.licence_status,
            },
        }
