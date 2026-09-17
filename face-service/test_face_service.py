#!/usr/bin/env python3
"""
Unit tests for DI Test Face Verification Service
"""

import unittest
import base64
from app import compute_image_features, verify_images, detect_face

class TestFaceService(unittest.TestCase):
    def setUp(self):
        # Deterministic dummy image payloads (rich byte distribution to simulate real photo capture)
        self.face_img_1 = base64.b64encode(bytes(range(256)) * 4).decode("utf-8")
        self.face_img_1_clone = base64.b64encode(bytes(range(256)) * 4).decode("utf-8")
        
        # Another distinct image (reversed pattern)
        self.face_img_2 = base64.b64encode(bytes(reversed(range(256))) * 4).decode("utf-8")
        
        # Blank / flat bytes image (no face, low entropy)
        self.blank_img = base64.b64encode(b"\x00" * 200).decode("utf-8")

    def test_feature_extraction(self):
        feat = compute_image_features(self.face_img_1)
        self.assertTrue(feat["valid"])
        self.assertTrue(feat["has_face"])
        self.assertGreater(feat["entropy"], 3.0)

    def test_blank_image_no_face(self):
        feat = compute_image_features(self.blank_img)
        self.assertFalse(feat["has_face"])

        detect_res = detect_face(self.blank_img)
        self.assertFalse(detect_res["face_detected"])

    def test_verify_match(self):
        res = verify_images(self.face_img_1, self.face_img_1_clone)
        self.assertTrue(res["verified"])
        self.assertEqual(res["status"], "MATCH")
        self.assertGreaterEqual(res["confidence"], 99.0)

    def test_verify_no_face_in_candidate(self):
        res = verify_images(self.face_img_1, self.blank_img)
        self.assertFalse(res["verified"])
        self.assertEqual(res["status"], "NO_FACE")

if __name__ == "__main__":
    unittest.main()
