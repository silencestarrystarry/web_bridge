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
