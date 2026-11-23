#!/usr/bin/env python3
"""
DI Test v0.5.2 — Biometric Identity & Liveness Provider Interfaces

Defines the abstract interfaces and dataclasses for:
- FaceDetector
- FaceAligner
- FaceEmbedder
- FaceVerifier
- LivenessDetector
- FaceRecognitionProvider
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field, asdict
from typing import Dict, Any, List, Optional, Tuple


@dataclass
class FaceBoundingBox:
    x: int
    y: int
    width: int
    height: int

    def to_dict(self) -> Dict[str, int]:
        return {"x": self.x, "y": self.y, "width": self.width, "height": self.height}


@dataclass
class FaceLandmarks:
    left_eye: Tuple[int, int]
    right_eye: Tuple[int, int]
    nose_tip: Tuple[int, int]
    mouth_left: Tuple[int, int]
    mouth_right: Tuple[int, int]

    def to_dict(self) -> Dict[str, List[int]]:
        return {
            "left_eye": list(self.left_eye),
            "right_eye": list(self.right_eye),
            "nose_tip": list(self.nose_tip),
            "mouth_left": list(self.mouth_left),
            "mouth_right": list(self.mouth_right),
        }


@dataclass
class FaceQuality:
    sharpness: float      # Laplacian variance (> 25.0 considered sharp)
    luminance: float      # Mean gray level [0-255], target 30-225
    contrast: float       # Standard deviation of gray levels, target > 20.0
    resolution: Tuple[int, int]  # (width, height) of face region
    usable: bool          # Composite determination
    reasons: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "sharpness": round(self.sharpness, 2),
            "luminance": round(self.luminance, 2),
            "contrast": round(self.contrast, 2),
            "resolution": list(self.resolution),
            "usable": self.usable,
            "reasons": self.reasons,
        }


@dataclass
class DetectedFace:
    bbox: FaceBoundingBox
    landmarks: Optional[FaceLandmarks]
    confidence: float  # 0.0 to 100.0
    quality: Optional[FaceQuality]

    def to_dict(self) -> Dict[str, Any]:
        return {
            "bbox": self.bbox.to_dict(),
            "landmarks": self.landmarks.to_dict() if self.landmarks else None,
            "confidence": round(self.confidence, 2),
            "quality": self.quality.to_dict() if self.quality else None,
        }


@dataclass
class AlignedFace:
    image_bytes: bytes
    width: int
    height: int
    landmarks: Optional[FaceLandmarks] = None


@dataclass
class BiometricTemplate:
    template_id: str
    model_name: str
    model_version: str
    dimension: int
    embedding: List[float]
    quality: FaceQuality
    created_at: str
    signature: str

    def to_dict(self, include_embedding: bool = False) -> Dict[str, Any]:
        d = {
            "template_id": self.template_id,
            "model_name": self.model_name,
            "model_version": self.model_version,
            "dimension": self.dimension,
            "quality": self.quality.to_dict(),
            "created_at": self.created_at,
            "signature": self.signature,
        }
        if include_embedding:
            d["embedding"] = self.embedding
        return d


@dataclass
class VerificationDecision:
    status: str       # 'VERIFIED', 'UNCERTAIN', 'MISMATCH'
    verified: bool
    confidence: float # 0.0 to 100.0
    similarity: float # Cosine similarity score [0.0 - 1.0]
    distance: float   # 1.0 - similarity
    threshold_match: float
    threshold_uncertain: float
    review_required: bool

    def to_dict(self) -> Dict[str, Any]:
        return {
            "status": self.status,
            "verified": self.verified,
            "confidence": round(self.confidence, 2),
            "similarity": round(self.similarity, 4),
            "distance": round(self.distance, 4),
            "threshold_match": round(self.threshold_match, 4),
            "threshold_uncertain": round(self.threshold_uncertain, 4),
            "review_required": self.review_required,
        }


@dataclass
class LivenessDecision:
    status: str       # 'LIVE', 'UNCERTAIN', 'SPOOF'
    confidence: float # 0.0 to 100.0
    liveness_score: float # 0.0 to 1.0
    method: str
    checks: Dict[str, Any]
    reasons: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "status": self.status,
            "confidence": round(self.confidence, 2),
            "liveness_score": round(self.liveness_score, 4),
            "method": self.method,
            "checks": self.checks,
            "reasons": self.reasons,
        }


class FaceDetector(ABC):
    @abstractmethod
    def detect(self, image_bytes: bytes) -> List[DetectedFace]:
        """Detect faces, bounding boxes, landmarks and quality metrics."""
        pass


class FaceAligner(ABC):
    @abstractmethod
    def align(self, image_bytes: bytes, face: DetectedFace) -> AlignedFace:
        """Align face canonically using eye landmarks and crop to standard size."""
        pass


class FaceEmbedder(ABC):
    @property
    @abstractmethod
    def dimension(self) -> int:
        pass

    @property
    @abstractmethod
    def model_name(self) -> str:
        pass

    @property
    @abstractmethod
    def model_version(self) -> str:
        pass

    @property
    @abstractmethod
    def licence(self) -> str:
        pass

    @property
    @abstractmethod
    def licence_status(self) -> str:
        pass

    @abstractmethod
    def embed(self, aligned_face: AlignedFace) -> List[float]:
        """Extract high-dimensional L2-normalized feature vector."""
        pass


class FaceVerifier(ABC):
    @abstractmethod
    def compare(
        self,
        template_embedding: List[float],
        candidate_embedding: List[float]
    ) -> VerificationDecision:
        """Compare candidate embedding against reference template."""
        pass

    @abstractmethod
    def calibrate(self, threshold_match: float, threshold_uncertain: float) -> None:
        """Update decision thresholds."""
        pass


class LivenessDetector(ABC):
    @abstractmethod
    def check_liveness(
        self,
        image_bytes: bytes,
        face: DetectedFace,
        context: Optional[Dict[str, Any]] = None
    ) -> LivenessDecision:
        """Perform presentation attack detection (PAD)."""
        pass


class FaceRecognitionProvider(ABC):
    @abstractmethod
    def detect_faces(self, image_bytes: bytes) -> Dict[str, Any]:
        pass

    @abstractmethod
    def enroll_face(self, image_bytes: bytes, user_id: str, institution_id: str) -> Dict[str, Any]:
        pass

    @abstractmethod
    def verify_face(
        self,
        reference_template: Dict[str, Any],
        candidate_image_bytes: bytes,
        context: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        pass
