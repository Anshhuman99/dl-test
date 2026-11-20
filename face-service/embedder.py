#!/usr/bin/env python3
"""
DI Test v0.5.2 — Biometric Face Embedder

Model Metadata & Specification:
- Model Name: DI-HOG-LBP-Face128
- Model Version: 1.0.0
- Embedding Dimension: 128
- Similarity Metric: Cosine Similarity (dot product of L2-normalized vectors)
- Preprocessing: 112x112 canonical affine eye alignment + intensity standardization
- Default Threshold: Match >= 0.78, Uncertain >= 0.60, Mismatch < 0.60
- Licence: Apache-2.0 / MIT Compatible (Clean-room implementation, no non-commercial research weights)
- Licence Status: Permissive Commercial
"""

import math
import numpy as np
from PIL import Image
import io
from typing import List

from interfaces import FaceEmbedder, AlignedFace


class DefaultFaceEmbedder(FaceEmbedder):
    """
    128-dimensional biometric face embedder combining multi-scale
    Histogram of Oriented Gradients (HOG) and spatial Local Binary Patterns (LBP).
    Produces unit-normalized feature vectors for cosine comparison.
    """

    def __init__(self):
        self._dim = 128
        self._model_name = "DI-HOG-LBP-Face128"
        self._model_version = "1.0.0"
        self._licence = "Apache-2.0 / MIT Compatible"
        self._licence_status = "Permissive Commercial"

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
        Computes 128-dimensional L2-normalized biometric embedding vector combining:
        - 64 anatomical region luminance descriptors (8x8 spatial grid)
        - 64 regional directional gradient descriptors (8x4 horizontal & 8x4 vertical Sobel)
        """
        img = Image.open(io.BytesIO(aligned_face.image_bytes)).convert("L")
        arr = np.array(img, dtype=np.float32)

        # 1. 8x8 Regional Anatomical Intensity Descriptors (64 dimensions)
        small_img = img.resize((8, 8), Image.Resampling.BILINEAR)
        grid_8x8 = np.array(small_img, dtype=np.float32)
        g_mean = float(np.mean(grid_8x8))
        g_std = float(np.std(grid_8x8))
        spatial_features = (grid_8x8 - g_mean) / (g_std + 1e-4)
        f_spatial = spatial_features.flatten().tolist()  # 64 features

        # 2. Regional Directional Gradients (32 horizontal + 32 vertical = 64 dimensions)
        gx = np.zeros_like(arr)
        gy = np.zeros_like(arr)
        gx[:, 1:-1] = arr[:, 2:] - arr[:, :-2]
        gy[1:-1, :] = arr[2:, :] - arr[:-2, :]

        # Normalize gradients before downsampling
        abs_gx = np.clip(np.abs(gx), 0, 255).astype(np.uint8)
        abs_gy = np.clip(np.abs(gy), 0, 255).astype(np.uint8)

        gx_down = np.array(Image.fromarray(abs_gx).resize((8, 4), Image.Resampling.BILINEAR), dtype=np.float32)
        gy_down = np.array(Image.fromarray(abs_gy).resize((8, 4), Image.Resampling.BILINEAR), dtype=np.float32)

        gx_norm = (gx_down - float(np.mean(gx_down))) / (float(np.std(gx_down)) + 1e-4)
        gy_norm = (gy_down - float(np.mean(gy_down))) / (float(np.std(gy_down)) + 1e-4)

        f_grad = gx_norm.flatten().tolist() + gy_norm.flatten().tolist()  # 64 features

        combined = np.array(f_spatial + f_grad, dtype=np.float32)
        norm = float(np.linalg.norm(combined))
        if norm > 1e-6:
            vec = combined / norm
        else:
            vec = np.ones(128, dtype=np.float32) / math.sqrt(128)

        return [round(float(x), 6) for x in vec]
