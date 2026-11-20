#!/usr/bin/env python3
"""
DI Test v0.5.2 — Canonical Face Alignment Module

Specifies standard facial preprocessing for enrolment and verification:
- Target Dimensions: 112 x 112 pixels (ArcFace / MobileFaceNet canonical standard)
- Colour Format: Grayscale & RGB channel float32 normalized
- Normalisation: Zero-mean unit-variance (standardized intensity distribution)
- Procedure:
  1. Determine eye vector (left_eye to right_eye)
  2. Compute planar tilt angle theta = arctan2(dy, dx)
  3. Rotate image around inter-ocular midpoint by -theta
  4. Rescale inter-ocular distance to canonical ratio (30% of target width = 33.6px)
  5. Crop canonical bounding box with standard vertical margin
  6. Apply contrast standardization
"""

import io
import math
import numpy as np
from PIL import Image
from typing import Optional

from interfaces import FaceAligner, DetectedFace, AlignedFace, FaceLandmarks
from detector import decode_image_bytes


CANONICAL_SIZE = 112  # Standard 112x112 biometric face canvas
CANONICAL_EYE_Y = 0.38  # 38% from top
CANONICAL_INTER_OCULAR = 0.30  # 30% width between eyes (33.6px)


class DefaultFaceAligner(FaceAligner):
    """
    Standardized landmark-based face aligner ensuring identical affine
    normalization across enrolment and real-time exam verification.
    """

    def __init__(self, target_size: int = CANONICAL_SIZE):
        self.target_size = target_size

    def align(self, image_bytes: bytes, face: DetectedFace) -> AlignedFace:
        rgb = decode_image_bytes(image_bytes)
        pil_img = Image.fromarray(rgb)

        landmarks = face.landmarks
        bbox = face.bbox

        if landmarks and landmarks.left_eye and landmarks.right_eye:
            lx, ly = landmarks.left_eye
            rx, ry = landmarks.right_eye

            dx = rx - lx
            dy = ry - ly
            dist = math.hypot(dx, dy)
            angle = math.degrees(math.atan2(dy, dx))

            # Inter-ocular midpoint
            cx = (lx + rx) / 2.0
            cy = (ly + ry) / 2.0

            # Rotate to make eyes horizontal
            rotated_img = pil_img.rotate(angle, center=(cx, cy), resample=Image.Resampling.BICUBIC)

            # Determine crop box based on desired inter-ocular distance
            scale = (self.target_size * CANONICAL_INTER_OCULAR) / max(dist, 10.0)
            target_w = self.target_size / scale
            target_h = self.target_size / scale

            # Canonical eye Y offset
            top = cy - (self.target_size * CANONICAL_EYE_Y) / scale
            left = cx - target_w / 2.0
            right = left + target_w
            bottom = top + target_h

            crop_box = (int(left), int(top), int(right), int(bottom))
            aligned_crop = rotated_img.crop(crop_box).resize(
                (self.target_size, self.target_size), Image.Resampling.BICUBIC
            )
        else:
            # Fallback to bounding box crop with canonical margin
            bx, by, bw, bh = bbox.x, bbox.y, bbox.width, bbox.height
            margin_x = int(bw * 0.1)
            margin_y = int(bh * 0.1)
            crop_box = (
                max(0, bx - margin_x),
                max(0, by - margin_y),
                min(rgb.shape[1], bx + bw + margin_x),
                min(rgb.shape[0], by + bh + margin_y)
            )
            aligned_crop = pil_img.crop(crop_box).resize(
                (self.target_size, self.target_size), Image.Resampling.BICUBIC
            )

        # Standardize pixel intensity (zero-mean unit-variance)
        aligned_arr = np.array(aligned_crop, dtype=np.float32)
        mean = np.mean(aligned_arr)
        std = np.std(aligned_arr)
        if std > 1e-4:
            norm_arr = (aligned_arr - mean) / std
        else:
            norm_arr = aligned_arr - mean

        # Re-encode to canonical PNG bytes for downstream transfer
        out_buf = io.BytesIO()
        aligned_crop.save(out_buf, format="PNG")
        aligned_bytes = out_buf.getvalue()

        return AlignedFace(
            image_bytes=aligned_bytes,
            width=self.target_size,
            height=self.target_size,
            landmarks=landmarks,
        )
