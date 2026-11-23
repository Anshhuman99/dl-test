"""Frame measurements for live exam observations."""

import io
import os
from functools import lru_cache

import cv2
import numpy as np
from insightface.app.common import Face
from PIL import Image
from buffalo_provider import BuffaloLFaceDetector, load_inference_model

WEBCAM_DETECTOR_SIZE = int(os.environ.get("PROCTORING_DETECTOR_INPUT_SIZE", "640"))
if WEBCAM_DETECTOR_SIZE not in (320, 480, 640):
    raise ValueError("PROCTORING_DETECTOR_INPUT_SIZE must be 320, 480, or 640")


@lru_cache(maxsize=1)
def load_landmark_model(model_path):
    if not os.path.isfile(model_path):
        return None
    model = load_inference_model(model_path, ["CPUExecutionProvider"])
    if model is None or model.taskname != "landmark_3d_68":
        return None
    # The CPU provider was set at construction. Preparing it again recreates the session.
    model.prepare(ctx_id=0)
    return model


def observe_frame(provider, raw_bytes, include_landmarks=True):
    with Image.open(io.BytesIO(raw_bytes)) as frame:
        if frame.format != "JPEG" or min(frame.size) < 20 or max(frame.size) > 640:
            raise ValueError("Invalid webcam frame")
        image = np.asarray(frame.convert("RGB"))

    if isinstance(provider.detector, BuffaloLFaceDetector):
        faces = provider.detector.detect_image(
            image, (WEBCAM_DETECTOR_SIZE, WEBCAM_DETECTOR_SIZE), assess_quality=False
        )
    else:
        faces = provider.detector.detect(raw_bytes)
    observation = {
        "faceCount": len(faces),
        "confidence": min(face.confidence for face in faces) if faces else None,
        "pose": None,
        "mouthOpening": None,
    }
    models_dir = getattr(provider, "models_dir", None)
    if not include_landmarks or len(faces) != 1 or not models_dir:
        return observation

    model = load_landmark_model(os.path.join(models_dir, "1k3d68.onnx"))
    if model is None:
        return observation

    box = faces[0].bbox
    face = Face(bbox=np.array([box.x, box.y, box.x + box.width, box.y + box.height]))
    points = model.get(cv2.cvtColor(image, cv2.COLOR_RGB2BGR), face)[:, :2]
    if not np.isfinite(points).all() or not np.isfinite(face.pose).all():
        return observation

    pitch, yaw, roll = face.pose
    observation["pose"] = {axis: round(float(value), 2) for axis, value in
                           zip(("pitch", "yaw", "roll"), (pitch, yaw, roll))}

    # Inner lip pairs in the 68-point landmark model. Project onto the normal to
    # the mouth corners to make the ratio insensitive to in-plane head rotation.
    mouth_axis = points[54] - points[48]
    width = np.linalg.norm(mouth_axis)
    if width > 0:
        normal = np.array([-mouth_axis[1], mouth_axis[0]]) / width
        lip_gaps = (points[[67, 66, 65]] - points[[61, 62, 63]]) @ normal
        observation["mouthOpening"] = round(float(np.median(np.abs(lip_gaps)) / width), 4)
    return observation
