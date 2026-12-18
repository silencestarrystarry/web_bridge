import http.client
import json
import threading
import unittest
from unittest.mock import patch

from start import Server


class ServiceTest(unittest.TestCase):
    def setUp(self):
        self.server = Server(("127.0.0.1", 0))
        self.runner = threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True)
        self.runner.start()

    def tearDown(self):
        self.server.shutdown()
        self.runner.join()
        self.server.server_close()

    def send(self, path, method="GET", body=None, headers=None):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=3)
        try:
            conn.request(method, path, body=body, headers=headers or {})
            resp = conn.getresponse()
            return resp.status, resp.headers, resp.read()
        finally:
            conn.close()

    def test_static_and_lazy_load(self):
        self.assertIn(b'wb-service', self.send("/")[2])
        self.assertEqual(self.send("/src/boot.js")[0], 200)
        self.assertIsNone(self.server.service)
        status, _, data = self.send("/api/health")
        self.assertEqual(status, 200)
        self.assertIn("mock", json.loads(data)["capabilities"])
        first = self.server.service
        self.assertEqual(self.send("/api/health", "HEAD")[2], b"")
        self.assertIs(first, self.server.service)

    def test_static_survives_backend_disabled_or_missing(self):
        self.server.static = True
        self.assertNotIn(b"wb-service", self.send("/")[2])
        self.assertEqual(self.send("/api/health")[0], 404)
        self.server.static = False
        with patch.object(self.server, "activate", side_effect=ImportError):
            self.assertEqual(self.send("/api/health")[0], 503)
            self.assertEqual(self.send("/")[0], 200)

    def test_allowlisted_assets_and_hosts(self):
        for path in ("/.git/config", "/../start.py", "/server/companion.py", "/src/../index.html", "/api/other"):
            self.assertEqual(self.send(path)[0], 404)
        self.assertEqual(self.send("/", headers={"Host": "untrusted.example"})[0], 403)
        self.assertEqual(self.send("/api/health", headers={"Origin": "https://foreign.example"})[0], 403)
        self.assertIsNone(self.server.service)

    def test_origin_specific_capabilities(self):
        file = {"Origin": "null"}
        status, headers, data = self.send("/api/health", headers=file)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Access-Control-Allow-Origin"], "null")
        self.assertEqual(json.loads(data)["capabilities"], ["health"])
        self.assertEqual(self.send("/api/echo", headers=file)[0], 403)
        self.server.ui_origin = "https://ui.example"
        status, headers, _ = self.send("/api/echo", "OPTIONS", headers={"Origin": self.server.ui_origin})
        self.assertEqual(status, 204)
        self.assertEqual(headers["Access-Control-Allow-Origin"], self.server.ui_origin)

    def test_echo_omits_request_headers(self):
        status, _, body = self.send("/api/echo?item=x&item=y", "POST", "中文".encode(), {"Authorization": "private"})
        self.assertEqual(status, 200)
        self.assertNotIn(b"private", body)
        self.assertEqual(json.loads(body)["query"], {"item": ["x", "y"]})
        self.assertEqual(json.loads(body)["body"], "中文")

    def test_pages_preflight_and_diagnostics(self):
        origin = "https://silencestarrystarry.github.io"
        for path, method in (("/api/health", "GET"), ("/api/echo", "POST"), ("/api/mock", "POST")):
            status, headers, _ = self.send(path, "OPTIONS", headers={
                "Origin": origin, "Access-Control-Request-Method": method,
                "Access-Control-Request-Headers": "content-type",
                "Access-Control-Request-Private-Network": "true",
            })
            self.assertEqual(status, 204)
            self.assertEqual(headers["Access-Control-Allow-Origin"], origin)
            self.assertEqual(headers["Access-Control-Allow-Private-Network"], "true")
            self.assertIn("Content-Type", headers["Access-Control-Allow-Headers"])
            self.assertIn(method, headers["Access-Control-Allow-Methods"])
            status, headers, _ = self.send(path, method, "{}" if method == "POST" else None,
                                           {"Origin": origin, "Content-Type": "application/json"})
            self.assertEqual(status, 200)
            self.assertEqual(headers["Access-Control-Allow-Origin"], origin)
            self.assertNotIn("Access-Control-Allow-Credentials", headers)
            self.assertNotIn("Access-Control-Allow-Private-Network", headers)

    def test_pages_trust_is_exact_and_can_be_disabled(self):
        for origin in ("https://other.github.io", "http://silencestarrystarry.github.io",
                       "https://silencestarrystarry.github.io.example", "https://silencestarrystarry.github.io:444"):
            for method in ("GET", "OPTIONS"):
                status, headers, _ = self.send("/api/health", method, headers={
                    "Origin": origin, "Access-Control-Request-Private-Network": "true"})
                self.assertEqual(status, 403)
                self.assertNotIn("Access-Control-Allow-Origin", headers)
                self.assertNotIn("Access-Control-Allow-Private-Network", headers)
        self.server.allow_pages = False
        self.assertEqual(self.send("/api/health", headers={"Origin": "https://silencestarrystarry.github.io"})[0], 403)
        self.assertEqual(self.send("/api/health")[0], 200)

    def test_simulation_is_bounded(self):
        for query in ("status=888", "delay=2001", "delay=-1", "status=X"):
            self.assertEqual(self.send("/api/mock?"+query, "POST", "{}")[0], 400)
        self.assertEqual(self.send("/api/mock?status=201", "POST", "{}")[0], 201)
        self.assertEqual(self.send("/api/mock?status=204", "POST", "{}")[2], b"")
        self.assertEqual(self.send("/api/mock", "POST", "invalid")[0], 400)
        self.assertEqual(self.send("/api/mock", "POST", "x"*65537)[0], 413)
        self.assertEqual(self.send("/api/mock")[0], 405)


if __name__ == "__main__":
    unittest.main()
