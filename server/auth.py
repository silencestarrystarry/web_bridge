#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ed25519 request authentication for Web Bridge.

Protocol v1 signs method, request-target, timestamp, nonce, body digest and UI origin.
Only public keys are stored by the agent. Private keys remain in the browser profile.
Python 3.7+, standard library only.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

_Q = 2 ** 255 - 19
_L = 2 ** 252 + 27742317777372353535851937790883648493
_D = (-121665 * pow(121666, _Q - 2, _Q)) % _Q
_I = pow(2, (_Q - 1) // 4, _Q)
_IDENTITY = (0, 1, 1, 0)
_B_Y = (4 * pow(5, _Q - 2, _Q)) % _Q
_MASK255 = (1 << 255) - 1


def _xrecover(y):
    xx = ((y * y - 1) * pow((_D * y * y + 1) % _Q, _Q - 2, _Q)) % _Q
    x = pow(xx, (_Q + 3) // 8, _Q)
    if (x * x - xx) % _Q:
        x = (x * _I) % _Q
    if (x * x - xx) % _Q:
        raise ValueError("invalid Edwards point")
    if x & 1:
        x = _Q - x
    return x


def _decode_point(encoded):
    if len(encoded) != 32:
        raise ValueError("invalid point length")
    y = int.from_bytes(encoded, "little") & _MASK255
    sign = encoded[31] >> 7
    if y >= _Q:
        raise ValueError("non-canonical point")
    x = _xrecover(y)
    if x == 0 and sign:
        raise ValueError("non-canonical sign bit")
    if (x & 1) != sign:
        x = _Q - x
    # Ed25519 uses the twisted Edwards equation -x^2 + y^2 = 1 + d*x^2*y^2.
    if (y * y - x * x - 1 - _D * x * x * y * y) % _Q:
        raise ValueError("point is not on curve")
    return (x, y, 1, (x * y) % _Q)


def _add(p, q):
    x1, y1, z1, t1 = p
    x2, y2, z2, t2 = q
    a = ((y1 - x1) * (y2 - x2)) % _Q
    b = ((y1 + x1) * (y2 + x2)) % _Q
    c = (2 * _D * t1 * t2) % _Q
    d = (2 * z1 * z2) % _Q
    e = (b - a) % _Q
    f = (d - c) % _Q
    g = (d + c) % _Q
    h = (b + a) % _Q
    return ((e * f) % _Q, (g * h) % _Q, (f * g) % _Q, (e * h) % _Q)


def _scalar_mult(point, scalar):
    result = _IDENTITY
    addend = point
    n = int(scalar)
    while n:
        if n & 1:
            result = _add(result, addend)
        addend = _add(addend, addend)
        n >>= 1
    return result


def _point_equal(p, q):
    return ((p[0] * q[2] - q[0] * p[2]) % _Q == 0 and
            (p[1] * q[2] - q[1] * p[2]) % _Q == 0)


def _is_identity(point):
    return point[0] % _Q == 0 and (point[1] - point[2]) % _Q == 0


_BASE_X = _xrecover(_B_Y)
_BASE = (_BASE_X, _B_Y, 1, (_BASE_X * _B_Y) % _Q)


def ed25519_verify(public_key, message, signature):
    """Strict RFC 8032 Ed25519 verification; rejects non-canonical/small-order points."""
    try:
        if len(public_key) != 32 or len(signature) != 64:
            return False
        a_point = _decode_point(public_key)
        r_point = _decode_point(signature[:32])
        s = int.from_bytes(signature[32:], "little")
        if s >= _L:
            return False
        if _is_identity(a_point) or not _is_identity(_scalar_mult(a_point, _L)):
            return False
        if _is_identity(r_point) or not _is_identity(_scalar_mult(r_point, _L)):
            return False
        challenge = int.from_bytes(
            hashlib.sha512(signature[:32] + public_key + message).digest(), "little"
        ) % _L
        left = _scalar_mult(_BASE, s)
        right = _add(r_point, _scalar_mult(a_point, challenge))
        return _point_equal(left, right)
    except (ValueError, OverflowError, TypeError):
        return False


def b64url_encode(data):
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def b64url_decode(value):
    text = str(value or "")
    if not text or not re.fullmatch(r"[A-Za-z0-9_-]+", text):
        raise ValueError("invalid base64url value")
    padded = text + ("=" * ((4 - len(text) % 4) % 4))
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def public_key_id(public_key):
    return hashlib.sha256(public_key).hexdigest()[:20]


def normalize_origin(value):
    raw = str(value or "").strip()
    if not raw or raw == "null":
        raise ValueError("origin is required")
    parsed = urlsplit(raw)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("origin must be an HTTP(S) origin")
    if parsed.username or parsed.password or parsed.path not in ("", "/") or parsed.query or parsed.fragment:
        raise ValueError("origin must not contain credentials, path, query or fragment")
    return parsed.scheme.lower() + "://" + parsed.netloc.lower()


class SignedRequestAuth:
    VERSION = 1
    MAX_CLOCK_SKEW_MS = 90000
    NONCE_TTL_MS = 180000
    MAX_NONCES = 8192
    MAX_KEYS = 128

    def __init__(self, keys_path, bootstrap_keys=None, allowed_origins=None):
        self.path = Path(keys_path).expanduser()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.keys = {}
        self.seen_nonces = {}
        self.allowed_origins = set()
        for origin in (allowed_origins or []):
            self.allowed_origins.add(normalize_origin(origin))
        self._load()
        for public_key in (bootstrap_keys or []):
            if public_key:
                self.add_key(public_key, label="Bootstrap browser", role="admin")

    def _load(self):
        if not self.path.is_file():
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            items = raw.get("keys", []) if isinstance(raw, dict) else []
            for item in items:
                if not isinstance(item, dict) or item.get("revokedAt"):
                    continue
                key = b64url_decode(item.get("publicKey", ""))
                if len(key) != 32:
                    continue
                kid = public_key_id(key)
                if item.get("id") != kid:
                    continue
                self.keys[kid] = {
                    "id": kid,
                    "publicKey": b64url_encode(key),
                    "label": str(item.get("label") or "Browser device")[:80],
                    "role": "admin" if item.get("role") == "admin" else "user",
                    "createdAt": int(item.get("createdAt") or 0),
                    "revokedAt": None,
                }
        except Exception:
            # A malformed key file must never silently disable authentication.
            self.keys = {}

    def _save(self):
        payload = {
            "version": self.VERSION,
            "updatedAt": int(time.time() * 1000),
            "keys": list(self.keys.values()),
        }
        tmp = self.path.with_suffix(self.path.suffix + ".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        try:
            os.chmod(str(tmp), 0o600)
        except OSError:
            pass
        os.replace(str(tmp), str(self.path))
        try:
            os.chmod(str(self.path), 0o600)
        except OSError:
            pass

    def has_keys(self):
        with self.lock:
            return bool(self.keys)

    def add_key(self, public_key_b64, label="Browser device", role="user"):
        raw = b64url_decode(public_key_b64)
        if len(raw) != 32:
            raise ValueError("Ed25519 public key must be 32 bytes")
        kid = public_key_id(raw)
        with self.lock:
            if kid in self.keys:
                return dict(self.keys[kid])
            if len(self.keys) >= self.MAX_KEYS:
                raise ValueError("authorized key limit reached")
            record = {
                "id": kid,
                "publicKey": b64url_encode(raw),
                "label": str(label or "Browser device")[:80],
                "role": "admin" if role == "admin" else "user",
                "createdAt": int(time.time() * 1000),
                "revokedAt": None,
            }
            self.keys[kid] = record
            self._save()
            return dict(record)

    def revoke_key(self, key_id):
        with self.lock:
            record = self.keys.get(str(key_id or ""))
            if not record:
                return False
            if record.get("role") == "admin":
                admins = [x for x in self.keys.values() if x.get("role") == "admin"]
                if len(admins) <= 1:
                    raise ValueError("cannot revoke the last administrator key")
            self.keys.pop(record["id"], None)
            self._save()
            return True

    def list_keys(self):
        with self.lock:
            return [
                {
                    "id": item["id"],
                    "label": item["label"],
                    "role": item["role"],
                    "createdAt": item["createdAt"],
                }
                for item in self.keys.values()
            ]

    def is_origin_allowed(self, origin, host=""):
        try:
            normalized = normalize_origin(origin)
        except ValueError:
            return False
        if normalized in self.allowed_origins:
            return True
        host = str(host or "").strip().lower()
        if host and normalized in ("http://" + host, "https://" + host):
            return True
        return False

    def verify_request(self, method, request_target, headers, body=b"", host=""):
        """Return (key_record, error). Nonce is consumed only after a valid signature."""
        try:
            key_id = str(headers.get("X-WB-Key-Id") or "").strip().lower()
            timestamp = str(headers.get("X-WB-Timestamp") or "").strip()
            nonce = str(headers.get("X-WB-Nonce") or "").strip()
            body_hash = str(headers.get("X-WB-Content-SHA256") or "").strip().lower()
            signature_b64 = str(headers.get("X-WB-Signature") or "").strip()
            client_origin = str(headers.get("X-WB-Origin") or "").strip()
            actual_origin = str(headers.get("Origin") or "").strip()

            if not all((key_id, timestamp, nonce, body_hash, signature_b64, client_origin)):
                return None, "missing signed-request headers"
            if not re.fullmatch(r"[0-9a-f]{20}", key_id):
                return None, "invalid key id"
            ts = int(timestamp)
            now_ms = int(time.time() * 1000)
            if abs(now_ms - ts) > self.MAX_CLOCK_SKEW_MS:
                return None, "request timestamp expired"
            nonce_bytes = b64url_decode(nonce)
            if len(nonce_bytes) != 16:
                return None, "invalid nonce"
            if not re.fullmatch(r"[0-9a-f]{64}", body_hash):
                return None, "invalid body digest"
            actual_hash = hashlib.sha256(body or b"").hexdigest()
            if not hmac.compare_digest(body_hash, actual_hash):
                return None, "request body digest mismatch"
            normalized_origin = normalize_origin(client_origin)
            if actual_origin and normalize_origin(actual_origin) != normalized_origin:
                return None, "origin header mismatch"
            if not self.is_origin_allowed(normalized_origin, host):
                return None, "origin is not authorized"

            with self.lock:
                record = self.keys.get(key_id)
                if not record:
                    return None, "unknown or revoked key"
                public_key = b64url_decode(record["publicKey"])

            canonical = "\n".join((
                "WB-AUTH-V1",
                str(method or "GET").upper(),
                str(request_target or "/"),
                timestamp,
                nonce,
                body_hash,
                normalized_origin,
            )).encode("utf-8")
            signature = b64url_decode(signature_b64)
            if not ed25519_verify(public_key, canonical, signature):
                return None, "invalid request signature"

            nonce_key = (key_id, nonce)
            with self.lock:
                cutoff = now_ms - self.NONCE_TTL_MS
                expired = [k for k, expires in self.seen_nonces.items() if expires < cutoff]
                for old_key in expired:
                    self.seen_nonces.pop(old_key, None)
                if nonce_key in self.seen_nonces:
                    return None, "replayed request nonce"
                if len(self.seen_nonces) >= self.MAX_NONCES:
                    oldest = min(self.seen_nonces, key=self.seen_nonces.get)
                    self.seen_nonces.pop(oldest, None)
                self.seen_nonces[nonce_key] = now_ms + self.NONCE_TTL_MS
                return dict(record), None
        except (ValueError, TypeError, OverflowError):
            return None, "malformed signed request"
