import io
import math
import unittest
from unittest.mock import patch

from PIL import Image

from app import _provider
from observation import observe_frame
from test_face_service import _subject_crops


def encode_jpeg(image):
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG")
    return buffer.getvalue()


class WebcamObservationTest(unittest.TestCase):
    def test_presence_only_does_not_run_landmark_model(self):
        image = Image.fromarray(_subject_crops()[0])
        with patch("observation.load_landmark_model", side_effect=AssertionError("Unexpected landmark inference")):
            result = observe_frame(_provider, encode_jpeg(image), include_landmarks=False)
        self.assertEqual(result["faceCount"], 1)
        self.assertIsNone(result["pose"])
        self.assertIsNone(result["mouthOpening"])

    def test_face_measurements_do_not_return_landmarks_or_images(self):
        image = Image.fromarray(_subject_crops()[0])
        result = observe_frame(_provider, encode_jpeg(image))

        self.assertEqual(result["faceCount"], 1)
        self.assertEqual(set(result), {"faceCount", "confidence", "pose", "mouthOpening"})
        self.assertEqual(set(result["pose"]), {"pitch", "yaw", "roll"})
        self.assertTrue(all(math.isfinite(angle) for angle in result["pose"].values()))
        self.assertGreaterEqual(result["mouthOpening"], 0)

    def test_blank_frame_is_distinct_from_invalid_input(self):
        blank = Image.new("RGB", (320, 240))
        result = observe_frame(_provider, encode_jpeg(blank))
        self.assertEqual(result["faceCount"], 0)
        self.assertIsNone(result["pose"])
        self.assertIsNone(result["confidence"])

        with self.assertRaises((ValueError, OSError)):
            observe_frame(_provider, b"malformed")
        with self.assertRaises(ValueError):
            observe_frame(_provider, encode_jpeg(Image.new("RGB", (800, 640))))
