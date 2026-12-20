import json
import os
import tempfile
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

from machon import auth, server


class PocketIdRequestTests(unittest.TestCase):
    def test_token_and_refresh_requests_identify_application(self):
        grants = [
            {"grant_type": "authorization_code", "code": "code"},
            {"grant_type": "refresh_token", "refresh_token": "refresh"},
        ]
        env = {"OIDC_ISSUER": "https://issuer.example", "OIDC_CLIENT_ID": "client",
               "OIDC_CLIENT_SECRET": "secret"}
        with patch.dict(os.environ, env), patch("urllib.request.urlopen") as urlopen:
            response = urlopen.return_value.__enter__.return_value
            response.status = 200
            response.read.return_value = b'{"access_token":"token"}'
            for grant in grants:
                status, body = auth.exchange(grant)
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(body), {"access_token": "token"})
                request = urlopen.call_args.args[0]
                self.assertEqual(request.full_url, "https://issuer.example/api/oidc/token")
                self.assertEqual(request.get_header("User-agent"), auth.USER_AGENT)
                form = parse_qs(request.data.decode())
                for key, value in {**grant, "client_id": "client", "client_secret": "secret"}.items():
                    self.assertEqual(form[key], [value])

    def test_jwks_request_identifies_application_and_verifies_token(self):
        private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(private_key.public_key()))
        jwk["kid"] = "test-key"
        requests = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append((self.path, self.headers.get("User-Agent")))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({"keys": [jwk]}).encode())

            def log_message(self, format, *args):
                pass

        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = Thread(target=server.serve_forever)
            thread.start()
            try:
                issuer = f"http://127.0.0.1:{server.server_port}"
                token = jwt.encode({"iss": issuer, "sub": "user", "exp": 4102444800},
                                   private_key, algorithm="RS256", headers={"kid": "test-key"})
                with patch.dict(os.environ, {"OIDC_ISSUER": issuer, "OIDC_AUDIENCE": ""}), \
                        patch.dict(auth._jwks, {}, clear=True):
                    self.assertEqual(auth.verify(token)["sub"], "user")
                self.assertEqual(requests, [("/.well-known/jwks.json", auth.USER_AGENT)])
            finally:
                server.shutdown()
                thread.join()


class AuthenticatedPageTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        doc = {
            "gate": "orach_chaim", "siman": 1, "siman_he": "א",
            "title": {"hu": "Cím", "he": ""},
            "description": {"hu": "", "he": ""},
            "seifim": [{
                "id": 1, "letter": "א", "hebrew": ["szöveg"],
                "hungarian": {"title": "Cím", "items": []},
            }],
        }
        Path(self.directory.name, "oc-1.json").write_text(json.dumps(doc), encoding="utf8")
        self.env = patch.dict(os.environ, {"OIDC_ISSUER": "https://issuer.example"})
        self.env.start()
        self.addCleanup(self.env.stop)
        with patch.object(server.ai, "load_env"):
            self.client = server.create_app(self.directory.name).test_client()
        self.verifier = patch.object(auth, "verify", side_effect=lambda token: {"sub": "user"} if token == "valid" else None)
        self.verifier.start()
        self.addCleanup(self.verifier.stop)

    def test_guest_cookie_and_bearer_pages(self):
        guest = self.client.get("/d/oc-1")
        self.assertIn(b'data-readonly', guest.data)
        self.assertNotIn("X-Machon-Authenticated-Page", guest.headers)

        bearer = self.client.get("/d/oc-1", headers={"Authorization": "Bearer valid"})
        self.assertNotIn(b'data-readonly', bearer.data)
        self.assertIn(b'contenteditable="true"', bearer.data)
        self.assertEqual(bearer.headers["X-Machon-Authenticated-Page"], "1")
        self.assertEqual(bearer.headers["Cache-Control"], "no-store")

        self.client.set_cookie("machon_at", "valid")
        cookie = self.client.get("/d/oc-1")
        self.assertNotIn(b'data-readonly', cookie.data)
        self.assertNotIn("X-Machon-Authenticated-Page", cookie.headers)

    def test_invalid_bearer_does_not_fall_back_to_cookie(self):
        self.client.set_cookie("machon_at", "valid")
        response = self.client.get("/d/oc-1", headers={"Authorization": "Bearer invalid"})
        self.assertEqual(response.status_code, 401)
        self.assertNotIn("X-Machon-Authenticated-Page", response.headers)

    def test_home_and_new_siman_accept_bearer_but_writes_require_it(self):
        headers = {"Authorization": "Bearer valid"}
        self.assertNotIn(b'data-readonly', self.client.get("/", headers=headers).data)
        self.assertEqual(self.client.get("/s/oc-2", headers=headers).status_code, 200)
        self.client.set_cookie("machon_at", "valid")
        self.assertEqual(self.client.put("/api/docs/oc-1/meta", json={}).status_code, 401)
        self.assertEqual(self.client.put("/api/docs/oc-1/meta", json={}, headers=headers).status_code, 200)


if __name__ == "__main__":
    unittest.main()
