#!/usr/bin/env python3
"""
DI Test v0.5.2 — Modular Face Recognition Provider

Orchestrates the complete biometric pipeline:
Candidate webcam / image
      ↓
face detection
      ↓
quality validation
      ↓
face alignment
      ↓
face embedding
      ↓
comparison with enrolled template
      ↓
identity result & liveness result
"""

import uuid
import datetime
from typing import Dict, Any, Optional, List

from interfaces import (
    FaceDetector,
    FaceAligner,
    FaceEmbedder,
    FaceVerifier,
    LivenessDetector,
    FaceRecognitionProvider,
    BiometricTemplate,
    DetectedFace,
)
from detector import DefaultFaceDetector
from aligner import DefaultFaceAligner
from embedder import DefaultFaceEmbedder
from verifier import DefaultFaceVerifier
from liveness import DefaultLivenessDetector
from security import compute_template_signature, log_safe


class ModularFaceRecognitionProvider(FaceRecognitionProvider):
    def __init__(
        self,
        detector: Optional[FaceDetector] = None,
        aligner: Optional[FaceAligner] = None,
        embedder: Optional[FaceEmbedder] = None,
        verifier: Optional[FaceVerifier] = None,
        liveness_detector: Optional[LivenessDetector] = None,
    ):
        self.detector = detector or DefaultFaceDetector()
        self.aligner = aligner or DefaultFaceAligner()
        self.embedder = embedder or DefaultFaceEmbedder()
        self.verifier = verifier or DefaultFaceVerifier()
        self.liveness = liveness_detector or DefaultLivenessDetector()

    def detect_faces(self, image_bytes: bytes) -> Dict[str, Any]:
        detected = self.detector.detect(image_bytes)
        face_count = len(detected)

        if face_count == 0:
            return {
                "face_detected": False,
                "face_count": 0,
                "confidence": 0.0,
                "faces": [],
            }

        primary = detected[0]
        return {
            "face_detected": True,
            "face_count": face_count,
            "confidence": primary.confidence,
            "faces": [f.to_dict() for f in detected],
            "quality": primary.quality.to_dict(),
        }

    def enroll_face(
        self,
        image_bytes: bytes,
        user_id: str = "",
        institution_id: str = ""
    ) -> Dict[str, Any]:
        """
        Enrols reference image:
        detect -> exactly one face -> quality validation -> alignment -> embedding -> template.
        Strictly rejects 0 faces, multiple faces, and poor quality images.
        """
        faces = self.detector.detect(image_bytes)
        face_count = len(faces)

        if face_count == 0:
            return {
                "success": False,
                "error_code": "NO_FACE",
                "error": "No human face detected in the enrolment image. Ensure good lighting and face the camera directly.",
            }

        if face_count > 1:
            return {
                "success": False,
                "error_code": "MULTIPLE_FACES",
                "error": f"Multiple faces ({face_count}) detected in enrolment image. Exactly one candidate face is required.",
            }

        face = faces[0]

        # Quality validation gate
        if not face.quality.usable:
            reasons_str = "; ".join(face.quality.reasons) if face.quality.reasons else "Poor image quality"
            return {
                "success": False,
                "error_code": "POOR_QUALITY",
                "error": f"Enrolment rejected due to image quality: {reasons_str}",
                "quality": face.quality.to_dict(),
            }

        # Canonical alignment
        aligned = self.aligner.align(image_bytes, face)

        # Feature embedding
        embedding = self.embedder.embed(aligned)

        # Build protected biometric template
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

        log_safe("Face enrolled successfully", {
            "template_id": template_id,
            "user_id": user_id,
            "model": self.embedder.model_name,
            "dimension": self.embedder.dimension,
        })

        return {
            "success": True,
            "template_id": template_id,
            "template": template.to_dict(include_embedding=True),
            "protected_template": template.to_dict(include_embedding=False),
            "quality": face.quality.to_dict(),
            "model_info": {
                "name": self.embedder.model_name,
                "version": self.embedder.model_version,
                "dimension": self.embedder.dimension,
                "licence": self.embedder.licence,
                "licence_status": self.embedder.licence_status,
            },
        }

    def verify_face(
        self,
        reference_template: Dict[str, Any],
        candidate_image_bytes: bytes,
        context: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """
        1:1 verification comparing enrolled biometric template with candidate snapshot.
        Evaluates candidate face detection, quality, presentation attack detection (liveness),
        canonical alignment, embedding extraction, and cosine similarity decision.
        """
        context = context or {}

        # 1. Detect face in candidate frame
        faces = self.detector.detect(candidate_image_bytes)
        face_count = len(faces)

        if face_count == 0:
            return {
                "verified": False,
                "confidence": 0.0,
                "status": "NO_FACE",
                "message": "No human face detected in candidate snapshot",
                "face_count": 0,
            }

        if face_count > 1:
            return {
                "verified": False,
                "confidence": 0.0,
                "status": "MULTIPLE_FACES",
                "message": f"Multiple faces ({face_count}) detected during verification",
                "face_count": face_count,
            }

        face = faces[0]

        # 2. Quality validation
        if not face.quality.usable:
            reasons_str = "; ".join(face.quality.reasons) if face.quality.reasons else "Poor frame quality"
            log_safe("Verification frame quality rejected", {"reasons": face.quality.reasons})

        # 3. Liveness / Presentation Attack Detection
        liveness_decision = self.liveness.check_liveness(candidate_image_bytes, face, context)

        # 4. Extract enrolled embedding from template
        ref_embedding = reference_template.get("embedding")
        if not ref_embedding or not isinstance(ref_embedding, list):
            # If a reference image payload was provided instead of a pre-extracted template
            # (backwards compatibility mode with prototype)
            ref_image_raw = reference_template.get("photo_data") or reference_template.get("raw_image")
            if ref_image_raw and isinstance(ref_image_raw, bytes):
                ref_enroll = self.enroll_face(ref_image_raw)
                if not ref_enroll["success"]:
                    return {
                        "verified": False,
                        "confidence": 0.0,
                        "status": "FAILED",
                        "error": ref_enroll.get("error", "Invalid reference template"),
                    }
                ref_embedding = ref_enroll["template"]["embedding"]
            else:
                return {
                    "verified": False,
                    "confidence": 0.0,
                    "status": "FAILED",
                    "error": "Missing valid biometric template embedding",
                }

        # 5. Canonical alignment of candidate face
        aligned = self.aligner.align(candidate_image_bytes, face)

        # 6. Feature extraction
        cand_embedding = self.embedder.embed(aligned)

        # 7. 1:1 Cosine verification decision
        decision = self.verifier.compare(ref_embedding, cand_embedding)

        # 8. Check liveness override
        # If liveness detected a definitive SPOOF attack, verification MUST fail
        effective_verified = decision.verified
        effective_status = decision.status

        if liveness_decision.status == "SPOOF":
            effective_verified = False
            effective_status = "FAILED"
        elif liveness_decision.status == "UNCERTAIN" and decision.verified:
            # If face matched but liveness is uncertain, escalate decision to UNCERTAIN
            effective_verified = False
            effective_status = "UNCERTAIN"

        log_safe("Verification evaluated", {
            "status": effective_status,
            "verified": effective_verified,
            "similarity": decision.similarity,
            "liveness_status": liveness_decision.status,
            "review_required": decision.review_required or (liveness_decision.status != "LIVE"),
        })

        # Backward compatibility alias: 'MATCH' for 'VERIFIED'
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
            },
        }
