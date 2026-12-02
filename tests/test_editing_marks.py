import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from machon import auth, server


class EditingMarksTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.doc_path = Path(self.directory.name, "oc-1.json")
        self.doc = {
            "gate": "orach_chaim", "siman": 1, "siman_he": "א",
            "title": {"hu": "**Szimán**", "he": ""},
            "description": {"hu": "", "he": ""},
            "seifim": [
                {"id": n, "letter": str(n), "hebrew": ["szöveg"],
                 "hungarian": {"title": f"*Cím {n}*", "items": []}}
                for n in (1, 2)
            ],
        }
        self.doc_path.write_text(json.dumps(self.doc), encoding="utf8")
        self.env = patch.dict(os.environ, {"OIDC_ISSUER": "https://issuer.example"})
        self.env.start()
        self.addCleanup(self.env.stop)
        with patch.object(server.ai, "load_env"):
            self.client = server.create_app(self.directory.name).test_client()
        self.verifier = patch.object(
            auth, "verify",
            side_effect=lambda token: {"iss": "https://issuer.example", "sub": token} if token in ("alice", "bob") else None,
        )
        self.verifier.start()
        self.addCleanup(self.verifier.stop)

    def headers(self, user):
        return {"Authorization": f"Bearer {user}"}

    def test_multiple_marks_persist_and_are_private(self):
        alice, bob = self.headers("alice"), self.headers("bob")
        for n in (1, 2):
            self.assertEqual(self.client.put(f"/api/editing-marks/oc-1/{n}", headers=alice).status_code, 200)
        self.assertEqual(self.client.put("/api/editing-marks/oc-1/1", headers=alice).status_code, 200)
        response = self.client.get("/api/editing-marks", headers=alice)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        marks = sorted(response.json, key=lambda mark: mark["seifId"])
        self.assertEqual([mark["seifId"] for mark in marks], [1, 2])
        self.assertEqual(marks[0]["docTitle"], "Szimán")
        self.assertEqual(marks[0]["seifTitle"], "Cím 1")
        self.assertEqual(self.client.get("/api/editing-marks", headers=bob).json, [])
        self.assertEqual(self.client.get("/api/editing-marks").status_code, 401)
        self.assertEqual(self.client.delete("/api/editing-marks/oc-1/1", headers=bob).status_code, 200)
        self.assertEqual(len(self.client.get("/api/editing-marks", headers=alice).json), 2)
        with patch.object(server.ai, "load_env"):
            other_client = server.create_app(self.directory.name).test_client()
        self.assertEqual(len(other_client.get("/api/editing-marks", headers=alice).json), 2)
        self.assertEqual(self.client.delete("/api/editing-marks/oc-1/1", headers=alice).status_code, 200)
        self.assertEqual([m["seifId"] for m in self.client.get("/api/editing-marks", headers=alice).json], [2])

    def test_invalid_or_missing_targets_and_stale_marks(self):
        headers = self.headers("alice")
        self.assertEqual(self.client.put("/api/editing-marks/oc-1/9", headers=headers).status_code, 404)
        self.assertEqual(self.client.put("/api/editing-marks/xx-1/1", headers=headers).status_code, 404)
        self.client.put("/api/editing-marks/oc-1/1", headers=headers)
        self.doc["seifim"] = self.doc["seifim"][1:]
        self.doc_path.write_text(json.dumps(self.doc), encoding="utf8")
        self.assertFalse(self.client.get("/api/editing-marks", headers=headers).json[0]["available"])
        self.assertEqual(self.client.delete("/api/editing-marks/oc-1/1", headers=headers).status_code, 200)
        self.assertEqual(self.client.get("/api/editing-marks", headers=headers).json, [])

    def test_title_is_hungarian_and_missing_document_is_not_linkable(self):
        headers = self.headers("alice")
        self.doc["title"] = {"hu": "", "he": "כותרת"}
        self.doc_path.write_text(json.dumps(self.doc), encoding="utf8")
        self.client.put("/api/editing-marks/oc-1/1", headers=headers)
        mark = self.client.get("/api/editing-marks", headers=headers).json[0]
        self.assertEqual(mark["docTitle"], "")
        self.assertTrue(mark["docAvailable"])
        self.doc_path.unlink()
        mark = self.client.get("/api/editing-marks", headers=headers).json[0]
        self.assertFalse(mark["docAvailable"])
        self.assertFalse(mark["available"])

    def test_no_anonymous_marks_when_auth_disabled(self):
        with patch.dict(os.environ, {"OIDC_ISSUER": ""}):
            self.assertEqual(self.client.get("/api/editing-marks").status_code, 401)
            self.assertEqual(self.client.put("/api/editing-marks/oc-1/1").status_code, 401)


if __name__ == "__main__":
    unittest.main()
