import hashlib
import hmac
import importlib.util
import json
import secrets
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
    PC_CODE = "11" * 32
    MUMU_CODE = "22" * 32

    @classmethod
    def setUpClass(cls):
        now = time.time()
        wb.PAIR_CODES = {
            "pc": {"secret": bytes.fromhex(cls.PC_CODE), "expiresAt": now + 600},
            "mumu": {"secret": bytes.fromhex(cls.MUMU_CODE), "expiresAt": now + 600}
        }
        wb.CHALLENGES = {}
        wb.SESSIONS = {}
        wb.AUTH_LOCK = threading.RLock()
        wb.STATIC_ROOT = ROOT
        cls.server = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.BridgeHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = "http://127.0.0.1:%s" % cls.server.server_address[1]
        cls.temp = tempfile.TemporaryDirectory()
        helper = cls()
        helper.base = cls.base
        cls.session = helper.pair("pc", cls.PC_CODE)

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.temp.cleanup()
        wb.PAIR_CODES = {}
        wb.CHALLENGES = {}
        wb.SESSIONS = {}

    def raw_request(self, path, method="GET", raw=b"", headers=None):
        headers = dict(headers or {})
        req = urllib.request.Request(
            self.base + path, data=(raw if method != "GET" else None),
            headers=headers, method=method
        )
        try:
            with urllib.request.urlopen(req, timeout=5) as response:
                data = response.read()
                if "application/json" in response.headers.get("Content-Type", ""):
                    return response.status, json.loads(data.decode("utf-8"))
                return response.status, data
        except urllib.error.HTTPError as exc:
            data = exc.read()
            try:
                return exc.code, json.loads(data.decode("utf-8"))
            except Exception:
                return exc.code, data

    def pair(self, slot, pair_code):
        status, challenge = self.raw_request("/api/v1/auth/challenge")
        if status != 200:
            raise AssertionError("challenge failed: %r" % challenge)
        client_nonce = "ab" * 16
        timestamp_ms = challenge["serverTimeMs"]
        message = "WB-PAIR-V1\n%s\n%s\n%s\n%d" % (
            slot, challenge["challengeId"], client_nonce, timestamp_ms
        )
        proof = hmac.new(bytes.fromhex(pair_code), message.encode("utf-8"), hashlib.sha256).hexdigest()
        body = {
            "slot": slot, "challengeId": challenge["challengeId"],
            "clientNonce": client_nonce, "timestampMs": timestamp_ms, "proof": proof
        }
        raw = json.dumps(body, separators=(",", ":")).encode("utf-8")
        status, result = self.raw_request(
            "/api/v1/auth/pair", "POST", raw, {"Content-Type": "application/json"}
        )
        if status != 200:
            raise AssertionError("pair failed: %r" % result)
        session_message = "WB-SESSION-V1\n%s\n%s\n%s\n%s" % (
            slot, challenge["challengeId"], client_nonce, result["sessionId"]
        )
        secret = hmac.new(bytes.fromhex(pair_code), session_message.encode("utf-8"), hashlib.sha256).digest()
        return {"sessionId": result["sessionId"], "secret": secret}

    def request(self, path, method="GET", body=None, session=None,
                timestamp_ms=None, nonce=None, signature_override=None, signed=True):
        raw = b"" if body is None else json.dumps(
            body, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
        headers = {}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if signed:
            session = session or self.session
            timestamp_ms = int(time.time() * 1000) if timestamp_ms is None else timestamp_ms
            nonce = nonce or secrets.token_hex(16)
            canonical = "%s\n%s\n%s\n%s\n%s" % (
                method.upper(), path, timestamp_ms, nonce, hashlib.sha256(raw).hexdigest()
            )
            signature = signature_override or hmac.new(
                session["secret"], canonical.encode("utf-8"), hashlib.sha256
            ).hexdigest()
            headers.update({
                "X-WB-Session": session["sessionId"],
                "X-WB-Timestamp": str(timestamp_ms),
                "X-WB-Nonce": nonce,
                "X-WB-Signature": signature
            })
        return self.raw_request(path, method, raw, headers)

    def test_health_and_static_entrypoint_are_public(self):
        status, health = self.raw_request("/api/v1/health")
        self.assertEqual(status, 200)
        self.assertTrue(health["ok"])
        self.assertEqual(health["authMode"], "hmac-sha256-v1")
        self.assertTrue(health["authRequired"])
        status, page = self.raw_request("/")
        self.assertEqual(status, 200)
        self.assertIn(b"Web Bridge", page)

    def test_auth_challenge_is_public_and_pair_code_is_one_use(self):
        status, challenge = self.raw_request("/api/v1/auth/challenge")
        self.assertEqual(status, 200)
        self.assertEqual(len(challenge["challengeId"]), 32)
        self.assertNotIn("mumu", challenge)
        self.assertNotIn("pc", wb.PAIR_CODES)  # the PC code was consumed during setUpClass pairing
        second = self.pair("mumu", self.MUMU_CODE)
        self.assertTrue(second["sessionId"])
        status, repeated = self.pair_attempt("mumu", self.MUMU_CODE)
        self.assertEqual(status, 401)
        self.assertIn("expired", repeated["error"])

    def pair_attempt(self, slot, pair_code):
        status, challenge = self.raw_request("/api/v1/auth/challenge")
        client_nonce = "ef" * 16
        timestamp_ms = challenge["serverTimeMs"]
        message = "WB-PAIR-V1\n%s\n%s\n%s\n%d" % (
            slot, challenge["challengeId"], client_nonce, timestamp_ms
        )
        proof = hmac.new(bytes.fromhex(pair_code), message.encode("utf-8"), hashlib.sha256).hexdigest()
        body = {"slot":slot, "challengeId":challenge["challengeId"], "clientNonce":client_nonce,
                "timestampMs":timestamp_ms, "proof":proof}
        raw = json.dumps(body, separators=(",", ":")).encode("utf-8")
        return self.raw_request("/api/v1/auth/pair", "POST", raw, {"Content-Type":"application/json"})

    def test_protected_api_rejects_missing_and_invalid_signatures(self):
        status, data = self.request("/api/v1/fs/roots", signed=False)
        self.assertEqual(status, 401)
        self.assertIn("pairing link", data["error"])
        status, data = self.request("/api/v1/fs/roots", signature_override="00" * 32)
        self.assertEqual(status, 401)
        self.assertIn("signature", data["error"])

    def test_replayed_signature_is_rejected(self):
        nonce = "31" * 16
        timestamp_ms = int(time.time() * 1000)
        status, first = self.request("/api/v1/fs/roots", nonce=nonce, timestamp_ms=timestamp_ms)
        self.assertEqual(status, 200)
        status, replay = self.request("/api/v1/fs/roots", nonce=nonce, timestamp_ms=timestamp_ms)
        self.assertEqual(status, 409)
        self.assertIn("replayed", replay["error"])

    def test_expired_timestamp_is_rejected(self):
        old_timestamp = int(time.time() * 1000) - 60000
        status, data = self.request("/api/v1/fs/roots", nonce="41" * 16, timestamp_ms=old_timestamp)
        self.assertEqual(status, 401)
        self.assertIn("timestamp", data["error"])

    def test_pair_link_is_derived_without_returning_the_pair_secret(self):
        status, data = self.request("/api/v1/auth/pair-link", "POST", {"slot":"mumu"})
        self.assertEqual(status, 200)
        self.assertIn("pairNonce", data)
        self.assertNotIn("pairCode", data)
        message = "WB-PAIR-LINK-V1\nmumu\n%s\n%s" % (data["pairNonce"], self.session["sessionId"])
        expected = hmac.new(self.session["secret"], message.encode("utf-8"), hashlib.sha256).digest()
        self.assertEqual(wb.PAIR_CODES["mumu"]["secret"], expected)

    def test_atomic_file_write_and_read(self):
        path = str(Path(self.temp.name) / "hello.txt")
        status, data = self.request("/api/v1/fs/write", "POST",
                                    {"path":path, "content":"hello 世界", "encoding":"utf-8"},
                                    nonce="51" * 16)
        self.assertEqual(status, 200)
        status, data = self.request("/api/v1/fs/read?path=" + urllib.parse.quote(path),
                                    nonce="52" * 16)
        self.assertEqual(status, 200)
        self.assertEqual(data["content"], "hello 世界")

    def test_binary_file_is_not_opened_as_text(self):
        path = str(Path(self.temp.name) / "sample.bin")
        Path(path).write_bytes(bytes((0, 1, 2, 255)))
        status, data = self.request("/api/v1/fs/read?path=" + urllib.parse.quote(path),
                                    nonce="61" * 16)
        self.assertEqual(status, 415)
        self.assertIn("binary file", data["error"])

    def test_async_command_returns_then_streams_output(self):
        if sys.platform == "win32":
            command, shell = "Write-Output 'bridge-ok'", "ps"
        else:
            command, shell = "printf 'bridge-ok'", "sh"
        status, started = self.request("/api/v1/commands", "POST",
                                       {"command":command, "shell":shell,
                                        "cwd":self.temp.name, "timeoutSec":10},
                                       nonce="71" * 16)
        self.assertEqual(status, 202)
        task_id = started["taskId"]
        deadline = time.time() + 8
        output = ""
        task_status = "running"
        poll_nonce = 80
        while time.time() < deadline and task_status == "running":
            status, result = self.request("/api/v1/tasks/%s?after=0" % task_id,
                                          nonce=("%032x" % poll_nonce))
            poll_nonce += 1
            output = "".join(x["text"] for x in result["chunks"])
            task_status = result["status"]
            if task_status == "running":
                time.sleep(0.1)
        self.assertEqual(task_status, "done")
        self.assertIn("bridge-ok", output)

    def test_generated_bundle_contains_all_ui_assets(self):
        bundle_path = ROOT / "dist" / "wb_server.py"
        spec = importlib.util.spec_from_file_location("wb_dist_bundle", str(bundle_path))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        bundle = module._ui_bundle()
        self.assertIn("index.html", bundle)
        self.assertIn("web/app.css", bundle)
        self.assertIn("web/auth.js", bundle)
        self.assertIn("web/app.js", bundle)
        self.assertIn("Web Bridge", bundle["index.html"])


if __name__ == "__main__":
    unittest.main()
