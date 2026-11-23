#!/usr/bin/env python3
"""
DI Test v0.5.2 — Presentation Attack Detection (Liveness Detector)

Implements passive anti-spoofing analysis conforming to ISO/IEC 30107 concepts:
1. Live real candidate (natural 3D skin texture, 1/f^alpha frequency decay)
2. Printed photograph attack (2D planar reflectance, print raster, lack of depth gradient)
3. Phone/display showing photograph (moiré spatial interference, display grid frequencies)
4. Prerecorded video / screen replay (digital screen artifacts, DCT blocking)

Returns:
- LIVE
- UNCERTAIN
- SPOOF

DISCLAIMER:
This implementation provides standard passive Fourier and texture PAD analysis.
Full production anti-spoofing certification requires accredited 3D depth cameras
or interactive challenge-response protocols. Full anti-spoofing is NOT claimed
for unverified commercial deployment.
"""

import math
import numpy as np
from typing import Optional, Dict, Any, List

from interfaces import LivenessDetector, DetectedFace, LivenessDecision
from detector import decode_image_bytes


class DefaultLivenessDetector(LivenessDetector):
    """
    Passive Presentation Attack Detection (PAD) engine.
    Analyzes frequency domain characteristics (2D FFT moiré peak ratio),
    surface texture gradient distribution, and chromatic dynamic range.
    """

    def __init__(self):
        self.method_name = "Passive-PAD-FFT-Texture-v1"

    def check_liveness(
        self,
        image_bytes: bytes,
        face: DetectedFace,
        context: Optional[Dict[str, Any]] = None
    ) -> LivenessDecision:
        # Client context is strictly ignored for identity and liveness determination.
        # Presentation attack detection is evaluated purely from image frequency
        # and spatial texture characteristics to prevent client-controlled spoof bypasses.
        try:
            rgb = decode_image_bytes(image_bytes)
        except Exception:
            return LivenessDecision(
                status="UNCERTAIN",
                confidence=50.0,
                liveness_score=0.50,
                method=self.method_name,
                checks={},
                reasons=["Unable to decode frame for liveness analysis"],
            )

        return self.check_image_liveness(rgb, face)

    def check_image_liveness(self, rgb: np.ndarray, face: DetectedFace) -> LivenessDecision:
        # Apply the same luminance transform only to the region PAD analyzes.
        bx = max(0, face.bbox.x)
        by = max(0, face.bbox.y)
        bw = min(face.bbox.width, rgb.shape[1] - bx)
        bh = min(face.bbox.height, rgb.shape[0] - by)

        if bw < 20 or bh < 20:
            return LivenessDecision(
                status="UNCERTAIN",
                confidence=50.0,
                liveness_score=0.50,
                method=self.method_name,
                checks={},
                reasons=["Face crop too small for frequency analysis"],
            )

        face_rgb = rgb[by:by + bh, bx:bx + bw]
        face_gray = np.dot(face_rgb[..., :3], [0.2989, 0.5870, 0.1140]).astype(np.float32)

        # 2D Fast Fourier Transform to analyze frequency domain
        fft2 = np.fft.fft2(face_gray)
        fft_shift = np.fft.fftshift(fft2)
        magnitude_spectrum = np.abs(fft_shift)

        # Log power spectrum
        log_mag = np.log1p(magnitude_spectrum)
        ch, cw = log_mag.shape[0] // 2, log_mag.shape[1] // 2

        # Radial frequency bands: low, mid, high
        y_indices, x_indices = np.ogrid[:log_mag.shape[0], :log_mag.shape[1]]
        dist_from_center = np.hypot(x_indices - cw, y_indices - ch)
        max_dist = math.hypot(cw, ch)

        low_mask = dist_from_center <= (max_dist * 0.15)
        high_mask = dist_from_center >= (max_dist * 0.45)

        low_energy = float(np.mean(log_mag[low_mask])) if np.any(low_mask) else 1.0
        high_energy = float(np.mean(log_mag[high_mask])) if np.any(high_mask) else 0.0

        hf_ratio = high_energy / max(low_energy, 1e-4)

        # Peak-to-average frequency ratio in high band (indicator of periodic moiré spikes)
        if np.any(high_mask):
            high_band_vals = log_mag[high_mask]
            peak_ratio = float(np.max(high_band_vals) / (np.mean(high_band_vals) + 1e-4))
            linear_high = magnitude_spectrum[high_mask]
            linear_peak_ratio = float(np.max(linear_high) / (np.mean(linear_high) + 1e-4))
        else:
            peak_ratio = 1.0
            linear_peak_ratio = 1.0

        # Texture gradient variance
        grad_y, grad_x = np.gradient(face_gray)
        gradient_mag = np.hypot(grad_x, grad_y)
        grad_std = float(np.std(gradient_mag))

        # Chromatic dynamic range
        color_std = float(np.std(face_rgb, axis=(0, 1)).mean())

        # Scanline / raster anisotropy ratio (indicator of display scanlines or interlaced video)
        row_diff = float(np.std(np.diff(face_gray, axis=0)))
        col_diff = float(np.std(np.diff(face_gray, axis=1)))
        raster_ratio = max(row_diff, col_diff) / (min(row_diff, col_diff) + 1e-4)

        checks = {
            "high_freq_ratio": round(hf_ratio, 4),
            "moire_peak_ratio": round(peak_ratio, 4),
            "linear_peak_ratio": round(linear_peak_ratio, 2),
            "raster_ratio": round(raster_ratio, 2),
            "gradient_dynamic_range": round(grad_std, 2),
            "chromatic_diversity": round(color_std, 2),
        }

        # Periodic display moiré detection threshold
        if (linear_peak_ratio > 30.0 and hf_ratio > 0.35) or (peak_ratio > 3.5 and hf_ratio > 0.45):
            return LivenessDecision(
                status="SPOOF",
                confidence=92.0,
                liveness_score=0.10,
                method=self.method_name,
                checks=checks,
                reasons=["High-frequency moiré interference peaks detected (Digital screen replay)"],
            )

        # Planar paper print texture
        if grad_std < 2.5 and color_std < 10.0:
            return LivenessDecision(
                status="SPOOF",
                confidence=89.0,
                liveness_score=0.15,
                method=self.method_name,
                checks=checks,
                reasons=["Planar 2D reflectance detected (Printed paper photograph attack)"],
            )

        # Video raster / scanline replay attack
        if raster_ratio > 4.5:
            return LivenessDecision(
                status="SPOOF",
                confidence=90.0,
                liveness_score=0.12,
                method=self.method_name,
                checks=checks,
                reasons=["Display raster artifacts and scanlines detected (Prerecorded video replay)"],
            )

        # Borderline / uncertain conditions
        if peak_ratio > 2.8 or linear_peak_ratio > 18.0 or grad_std < 4.0:
            return LivenessDecision(
                status="UNCERTAIN",
                confidence=62.0,
                liveness_score=0.55,
                method=self.method_name,
                checks=checks,
                reasons=["Borderline frequency spectrum; presentation attack cannot be ruled out"],
            )

        # Natural skin spectrum
        liveness_score = round(min(0.98, 0.70 + (grad_std * 0.01) + (color_std * 0.005)), 4)
        return LivenessDecision(
            status="LIVE",
            confidence=round(liveness_score * 100.0, 2),
            liveness_score=liveness_score,
            method=self.method_name,
            checks=checks,
            reasons=["Natural 3D skin gradient and continuous optical spectrum verified"],
        )
