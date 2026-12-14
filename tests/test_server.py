import base64
import hashlib
import importlib.util
import json
import os
import secrets
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import unittest
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from server import wb_server as wb


def ssh_string(value):
    return len(value).to_bytes(4, "big") + value


def point_add(left, right):
    p = wb.P256_P
    if left is None:
        return right
    if right is None:
        return left
    x1, y1 = left
    x2, y2 = right
    if x1 == x2 and (y1 + y2) % p == 0:
        return None
    if left == right:
        slope = ((3 * x1 * x1 + wb.P256_A) * pow(2 * y1, p - 2, p)) % p
    else:
        slope = ((y2 - y1) * pow((x2 - x1) % p, p - 2, p)) % p
    x3 = (slope * slope - x1 - x2) % p
    y3 = (slope * (x1 - x3) - y1) % p
    return x3, y3


def point_mul(scalar, point=None):
    point = point or wb.P256_G
    result = None
    addend = point
    while scalar:
        if scalar & 1:
            result = point_add(result, addend)
        addend = point_add(addend, addend)
        scalar >>= 1
    return result


def public_key_line(private_scalar):
    x, y = point_mul(private_scalar)
    raw = b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big")
    blob = (ssh_string(b"ecdsa-sha2-nistp256") +
            ssh_string(b"nistp256") + ssh_string(raw))
    return "ecdsa-sha2-nistp256 " + base64.b64encode(blob).decode("ascii")


def sign(private_scalar, message, nonce_scalar=None):
    nonce_scalar = nonce_scalar or (secrets.randbelow(wb.P256_N - 1) + 1)
    point = point_mul(nonce_scalar)
    r = point[0] % wb.P256_N
    z = int.from_bytes(hashlib.sha256(message).digest(), "big")
    s = (pow(nonce_scalar, wb.P256_N - 2, wb.P256_N) *
         (z + r * private_scalar)) % wb.P256_N
    if s > wb.P256_N // 2:
        s = wb.P256_N - s
    return r.to_bytes(32, "big") + s.to_bytes(32, "big")


class ServerApiTests(unittest.TestCase):
    PRIVATE = 1
    PUBLIC_LINE = public_key_line(PRIVATE)
    KEY_ID, PUBLIC_POINT, CANONICAL_LINE, _ = wb._parse_authorized_key(PUBLIC_LINE)

    @classmethod
    def setUpClass(cls):
        cls.server = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.BridgeHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = "http://127.0.0.1:%s" % cls.server.server_address[1]
        cls.temp = tempfile.TemporaryDirectory()
        cls.auth_file = str(Path(cls.temp.name) / "authorized_keys")

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.temp.cleanup()

    def setUp(self):
        wb.AUTHORIZED_KEYS = {self.KEY_ID: self.PUBLIC_POINT}
        wb.AUTHORIZED_KEY_LINES = {self.KEY_ID: self.CANONICAL_LINE}
        wb.AUTHORIZED_KEYS_FILE = self.auth_file
        wb.NONCES = {}
        wb.SERVER_INSTANCE_ID = uuid.uuid4().hex
        wb.AUTH_LOCK = threading.RLock()
        wb.STATIC_ROOT = ROOT
        Path(self.auth_file).write_text(self.CANONICAL_LINE + "\n", encoding="utf-8")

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

    def signed_request(self, path, method="GET", body=None, nonce=None,
                       timestamp_ms=None, signature_override=None, raw_override=None,
                       server_instance=None):
        signed_raw = (b"" if body is None else json.dumps(
            body, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8"))
        send_raw = raw_override if raw_override is not None else signed_raw
        timestamp_ms = int(time.time() * 1000) if timestamp_ms is None else timestamp_ms
        nonce = nonce or secrets.token_hex(16)
        server_instance = server_instance or wb.SERVER_INSTANCE_ID
        canonical = "WB-REQUEST-V1\n%s\n%s\n%s\n%s\n%s\n%s\n%s" % (
            server_instance, self.KEY_ID, method.upper(), path, timestamp_ms, nonce,
            hashlib.sha256(signed_raw).hexdigest()
        )
        signature = signature_override or sign(self.PRIVATE, canonical.encode("utf-8"))
        headers = {
            "X-WB-Server-Instance": server_instance,
            "X-WB-Key-Id": self.KEY_ID,
            "X-WB-Timestamp": str(timestamp_ms),
            "X-WB-Nonce": nonce,
            "X-WB-Signature": base64.urlsafe_b64encode(signature).decode("ascii").rstrip("=")
        }
        if send_raw:
            headers["Content-Type"] = "application/json"
        return self.raw_request(path, method, send_raw, headers)

    def test_health_and_static_entrypoint_are_public(self):
        status, health = self.raw_request("/api/v1/health")
        self.assertEqual(status, 200)
        self.assertTrue(health["ok"])
        self.assertEqual(health["authMode"], "ssh-p256-ecdsa-sha256")
        self.assertTrue(health["authRequired"])
        self.assertIn("serverTimeMs", health)
        self.assertEqual(health["instanceId"], wb.SERVER_INSTANCE_ID)
        status, page = self.raw_request("/")
        self.assertEqual(status, 200)
        self.assertIn(b"Web Bridge", page)

    def test_missing_and_invalid_signatures_are_rejected(self):
        status, data = self.raw_request("/api/v1/fs/roots")
        self.assertEqual(status, 401)
        self.assertIn("signature required", data["error"])
        status, data = self.signed_request("/api/v1/fs/roots", signature_override=b"\x00" * 64)
        self.assertEqual(status, 401)
        self.assertIn("signature rejected", data["error"])

    def test_valid_ecdsa_signature_and_replay_rejection(self):
        nonce = "31" * 16
        timestamp_ms = int(time.time() * 1000)
        status, first = self.signed_request("/api/v1/fs/roots", nonce=nonce, timestamp_ms=timestamp_ms)
        self.assertEqual(status, 200)
        self.assertTrue(first["ok"])
        status, replay = self.signed_request("/api/v1/fs/roots", nonce=nonce, timestamp_ms=timestamp_ms)
        self.assertEqual(status, 409)
        self.assertIn("replayed", replay["error"])

    def test_expired_timestamp_is_rejected(self):
        old_timestamp = int(time.time() * 1000) - 60000
        status, data = self.signed_request("/api/v1/fs/roots", nonce="41" * 16, timestamp_ms=old_timestamp)
        self.assertEqual(status, 401)
        self.assertIn("timestamp", data["error"])

    def test_old_instance_request_is_rejected_after_server_restart(self):
        old_instance = wb.SERVER_INSTANCE_ID
        nonce = "42" * 16
        timestamp_ms = int(time.time() * 1000)
        status, first = self.signed_request(
            "/api/v1/fs/roots", nonce=nonce, timestamp_ms=timestamp_ms,
            server_instance=old_instance
        )
        self.assertEqual(status, 200)
        wb.SERVER_INSTANCE_ID = uuid.uuid4().hex
        status, replay = self.signed_request(
            "/api/v1/fs/roots", nonce=nonce, timestamp_ms=timestamp_ms,
            server_instance=old_instance
        )
        self.assertEqual(status, 409)
        self.assertIn("server instance changed", replay["error"])

    def test_signature_covers_body_and_exact_request_target(self):
        body = {"path":"/tmp/one.txt","content":"first"}
        raw_changed = json.dumps({"path":"/tmp/one.txt","content":"changed"},
                                 separators=(",", ":")).encode("utf-8")
        status, data = self.signed_request(
            "/api/v1/fs/write", "POST", body, nonce="51" * 16, raw_override=raw_changed
        )
        self.assertEqual(status, 401)
        self.assertIn("signature rejected", data["error"])

    def test_authorized_key_management_and_persistence(self):
        second_line = public_key_line(3)
        status, added = self.signed_request(
            "/api/v1/auth/keys/add", "POST",
            {"publicKey":second_line, "label":"mumu"}, nonce="61" * 16
        )
        self.assertEqual(status, 201)
        second_id = added["key"]["id"]
        self.assertIn("webbridge:mumu", added["key"]["publicKey"])
        saved = Path(self.auth_file).read_text(encoding="utf-8")
        self.assertIn(second_id, hashlib.sha256(base64.b64decode(second_line.split()[1])).hexdigest())
        self.assertIn("webbridge:mumu", saved)

        status, listing = self.signed_request("/api/v1/auth/keys", nonce="62" * 16)
        self.assertEqual(status, 200)
        self.assertEqual(len(listing["keys"]), 2)

        status, renamed = self.signed_request(
            "/api/v1/auth/keys/rename", "POST",
            {"keyId":second_id, "label":"workstation"}, nonce="63" * 16
        )
        self.assertEqual(status, 200)
        self.assertIn("webbridge:workstation", renamed["key"]["publicKey"])

        status, removed = self.signed_request(
            "/api/v1/auth/keys/remove", "POST", {"keyId":second_id}, nonce="64" * 16
        )
        self.assertEqual(status, 200)
        self.assertEqual(removed["removedKeyId"], second_id)

        status, last = self.signed_request(
            "/api/v1/auth/keys/remove", "POST", {"keyId":self.KEY_ID}, nonce="65" * 16
        )
        self.assertEqual(status, 400)
        self.assertIn("last authorized", last["error"])

    def test_ssh_public_key_parser_rejects_invalid_curve_points(self):
        with self.assertRaises(ValueError):
            wb._parse_authorized_key("ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ==")
        blob = (ssh_string(b"ecdsa-sha2-nistp256") + ssh_string(b"nistp256") +
                ssh_string(b"\x04" + (1).to_bytes(32, "big") + (1).to_bytes(32, "big")))
        bad_line = "ecdsa-sha2-nistp256 " + base64.b64encode(blob).decode("ascii")
        with self.assertRaises(ValueError):
            wb._parse_authorized_key(bad_line)

    def test_atomic_file_write_and_read(self):
        path = str(Path(self.temp.name) / "hello.txt")
        status, data = self.signed_request(
            "/api/v1/fs/write", "POST",
            {"path":path, "content":"hello 世界", "encoding":"utf-8"}
        )
        self.assertEqual(status, 200)
        status, data = self.signed_request(
            "/api/v1/fs/read?path=" + urllib.parse.quote(path)
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["content"], "hello 世界")

    def test_binary_file_is_not_opened_as_text(self):
        path = str(Path(self.temp.name) / "sample.bin")
        Path(path).write_bytes(bytes((0, 1, 2, 255)))
        status, data = self.signed_request(
            "/api/v1/fs/read?path=" + urllib.parse.quote(path)
        )
        self.assertEqual(status, 415)
        self.assertIn("binary file", data["error"])

    def test_async_command_returns_then_streams_output(self):
        if sys.platform == "win32":
            command, shell = "Write-Output 'bridge-ok'", "ps"
        else:
            command, shell = "printf 'bridge-ok'", "sh"
        status, started = self.signed_request(
            "/api/v1/commands", "POST",
            {"command":command, "shell":shell, "cwd":self.temp.name, "timeoutSec":10}
        )
        self.assertEqual(status, 202)
        task_id = started["taskId"]
        deadline = time.time() + 8
        output, task_status = "", "running"
        while time.time() < deadline and task_status == "running":
            status, result = self.signed_request(
                "/api/v1/tasks/%s?after=0" % task_id
            )
            output = "".join(x["text"] for x in result["chunks"])
            task_status = result["status"]
            if task_status == "running":
                time.sleep(0.1)
        self.assertEqual(task_status, "done")
        self.assertIn("bridge-ok", output)

    def test_generated_bundle_contains_all_ui_assets(self):
        bundle_path = ROOT / "dist" / "wb_server-pubkey.py"
        spec = importlib.util.spec_from_file_location("wb_dist_bundle", str(bundle_path))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        bundle = module._ui_bundle()
        self.assertIn("index.html", bundle)
        self.assertIn("web/app.css", bundle)
        self.assertIn("web/auth.js", bundle)
        self.assertIn("web/app.js", bundle)
        self.assertIn("WB-REQUEST-V1", bundle["web/app.js"])
        self.assertIn("Web Bridge", bundle["index.html"])


if __name__ == "__main__":
    unittest.main()
