"""Generate web test inputs from the Python suite's installed sample images."""

import json

import numpy as np

from test_face_service import _subject_crops, _to_png_b64


def banded_snapshot(face: np.ndarray, strength: int) -> str:
    banded = face.copy()
    banded[::2] = np.clip(banded[::2].astype(np.int16) - strength, 0, 255)
    return _to_png_b64(banded)


if __name__ == "__main__":
    candidate, impostor, *_ = _subject_crops()
    noise = np.random.default_rng(42).integers(
        0, 256, size=candidate.shape, dtype=np.uint8
    )
    print(json.dumps({
        "candidateAPhoto": _to_png_b64(candidate),
        "candidateAMatchSnapshot": _to_png_b64(candidate, brightness=5),
        "impostorSnapshot": _to_png_b64(impostor),
        "printAttackSnapshot": banded_snapshot(candidate, 20),
        "videoAttackSnapshot": banded_snapshot(candidate, 18),
        "noisePhoto": _to_png_b64(noise),
        "darkPhoto": _to_png_b64(np.full_like(candidate, 8)),
        "blankPhoto": _to_png_b64(np.zeros_like(candidate)),
    }))
