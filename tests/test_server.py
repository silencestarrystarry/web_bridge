import importlib.util
import json
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import urllib.parse
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from server import wb_server as wb


class ServerApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        wb.AUTH_TOKEN = "test-token"
        wb.STATIC_ROOT = ROOT
        cls.server = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.BridgeHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = "http://127.0.0.1:%s" % cls.server.server_address[1]
        cls.temp = tempfile.TemporaryDirectory()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.temp.cleanup()
        wb.AUTH_TOKEN = ""

    def request(self, path, method="GET", body=None, token=True):
        headers = {}
        if token:
            headers["X-WB-Token"] = "test-token"
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=5) as response:
                raw = response.read()
                if "application/json" in response.headers.get("Content-Type", ""):
                    return response.status, json.loads(raw.decode("utf-8"))
                return response.status, raw
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            return exc.code, json.loads(raw.decode("utf-8"))

    def test_health_is_public_and_reports_capabilities(self):
        status, data = self.request("/api/v1/health", token=False)
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertIn("filesystem", data["capabilities"])

    def test_static_entrypoint_is_served(self):
        status, body = self.request("/", token=False)
        self.assertEqual(status, 200)
        self.assertIn(b"Web Bridge", body)

    def test_protected_api_requires_token(self):
        status, data = self.request("/api/v1/fs/roots", token=False)
        self.assertEqual(status, 401)
        self.assertFalse(data["ok"])

    def test_atomic_file_write_and_read(self):
        path = str(Path(self.temp.name) / "hello.txt")
        status, data = self.request("/api/v1/fs/write", "POST",
                                    {"path": path, "content": "hello 世界", "encoding": "utf-8"})
        self.assertEqual(status, 200)
        status, data = self.request("/api/v1/fs/read?path=" + urllib.parse.quote(path))
        self.assertEqual(status, 200)
        self.assertEqual(data["content"], "hello 世界")

    def test_binary_file_is_not_opened_as_text(self):
        path = str(Path(self.temp.name) / "sample.bin")
        Path(path).write_bytes(bytes((0, 1, 2, 255)))
        status, data = self.request("/api/v1/fs/read?path=" + urllib.parse.quote(path))
        self.assertEqual(status, 415)
        self.assertIn("binary file", data["error"])

    def test_async_command_returns_then_streams_output(self):
        if sys.platform == "win32":
            command, shell = "Write-Output 'bridge-ok'", "ps"
        else:
            command, shell = "printf 'bridge-ok'", "sh"
        status, started = self.request("/api/v1/commands", "POST",
                                       {"command": command, "shell": shell,
                                        "cwd": self.temp.name, "timeoutSec": 10})
        self.assertEqual(status, 202)
        task_id = started["taskId"]
        deadline = time.time() + 8
        output = ""
        task_status = "running"
        while time.time() < deadline and task_status == "running":
            status, result = self.request("/api/v1/tasks/%s?after=0" % task_id)
            output = "".join(x["text"] for x in result["chunks"])
            task_status = result["status"]
            if task_status == "running":
                time.sleep(0.1)
        self.assertEqual(task_status, "done")
        self.assertIn("bridge-ok", output)

    def test_generated_bundle_contains_ui_assets(self):
        bundle_path = ROOT / "dist" / "wb_server.py"
        spec = importlib.util.spec_from_file_location("wb_dist_bundle", str(bundle_path))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        bundle = module._ui_bundle()
        self.assertIn("index.html", bundle)
        self.assertIn("web/app.css", bundle)
        self.assertIn("web/app.js", bundle)
        self.assertIn("Web Bridge", bundle["index.html"])


if __name__ == "__main__":
    unittest.main()
