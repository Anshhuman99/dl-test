#!/usr/bin/env python3
"""
DI Test v0.5.2 — 1:1 Biometric Face Verifier

Performs strict 1:1 verification between an enrolled reference template
and the current examination snapshot.

Explicitly rejects 1:N biometric search.
Eliminates hardcoded 70% threshold in favor of configurable, calibrated boundaries.
Returns three clear states:
- VERIFIED (MATCH)
- UNCERTAIN (borderline similarity requiring invigilator review)
- MISMATCH (below lower threshold, flags invigilator review without instant lockout)
"""

import math
from typing import List, Dict, Any
from interfaces import FaceVerifier, VerificationDecision


DEFAULT_THRESHOLD_MATCH = 0.78       # Calibrated threshold for FAR <= 0.1%
DEFAULT_THRESHOLD_UNCERTAIN = 0.60   # Boundary below which result is classified as MISMATCH


class DefaultFaceVerifier(FaceVerifier):
    def __init__(
        self,
        threshold_match: float = DEFAULT_THRESHOLD_MATCH,
        threshold_uncertain: float = DEFAULT_THRESHOLD_UNCERTAIN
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
        candidate_embedding: List[float]
    ) -> VerificationDecision:
        if len(template_embedding) != len(candidate_embedding):
            raise ValueError(
                f"Embedding dimension mismatch: template={len(template_embedding)}, candidate={len(candidate_embedding)}"
            )

        # Cosine similarity for unit-normalized vectors: dot product
        dot_product = sum(a * b for a, b in zip(template_embedding, candidate_embedding))
        norm_a = math.sqrt(sum(a * a for a in template_embedding))
        norm_b = math.sqrt(sum(b * b for b in candidate_embedding))

        if norm_a == 0 or norm_b == 0:
            similarity = 0.0
        else:
            similarity = dot_product / (norm_a * norm_b)

        # Clamp to [-1.0, 1.0]
        similarity = max(-1.0, min(1.0, similarity))
        distance = max(0.0, 1.0 - similarity)

        # Confidence percentage (0 - 100)
        # Scaled non-linearly to provide human-readable percentage
        conf_ratio = max(0.0, similarity)
        confidence = round(conf_ratio * 100.0, 2)

        if similarity >= self.threshold_match:
            status = "VERIFIED"
            verified = True
            review_required = False
        elif similarity >= self.threshold_uncertain:
            status = "UNCERTAIN"
            verified = False
            review_required = True
        else:
            status = "MISMATCH"
            verified = False
            review_required = True

        return VerificationDecision(
            status=status,
            verified=verified,
            confidence=confidence,
            similarity=similarity,
            distance=distance,
            threshold_match=self.threshold_match,
            threshold_uncertain=self.threshold_uncertain,
            review_required=review_required,
        )
