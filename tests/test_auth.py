import base64
import hashlib
import unittest

from server.auth import (
    SignedRequestAuth, _BASE, _L, _Q, _D, _add, _scalar_mult,
    b64url_encode, ed25519_verify, public_key_id
)


def _encode_point(point):
    x, y, z, _ = point
    zi = pow(z, _Q - 2, _Q)
    x = (x * zi) % _Q
    y = (y * zi) % _Q
    encoded = bytearray(y.to_bytes(32, "little"))
    encoded[31] |= (x & 1) << 7
    return bytes(encoded)


def _test_public_key(seed):
    import hashlib
    h = hashlib.sha512(seed).digest()
    a = bytearray(h[:32])
    a[0] &= 248
    a[31] &= 63
    a[31] |= 64
    scalar = int.from_bytes(a, "little")
    return _encode_point(_scalar_mult(_BASE, scalar))


def _test_sign(seed, message):
    import hashlib
    h = hashlib.sha512(seed).digest()
    a = bytearray(h[:32])
    a[0] &= 248
    a[31] &= 63
    a[31] |= 64
    scalar = int.from_bytes(a, "little")
    prefix = h[32:]
    public_key = _test_public_key(seed)
    r = int.from_bytes(hashlib.sha512(prefix + message).digest(), "little") % _L
    encoded_r = _encode_point(_scalar_mult(_BASE, r))
    k = int.from_bytes(hashlib.sha512(encoded_r + public_key + message).digest(), "little") % _L
    s = (r + k * scalar) % _L
    return encoded_r + s.to_bytes(32, "little")


class Ed25519Tests(unittest.TestCase):
    def test_rfc8032_empty_message_vector(self):
        public_key = bytes.fromhex(
            "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"
        )
        signature = bytes.fromhex(
            "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
            "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
        )
        self.assertTrue(ed25519_verify(public_key, b"", signature))
        self.assertFalse(ed25519_verify(public_key, b"tampered", signature))

    def test_noncanonical_zero_x_sign_bit_is_rejected(self):
        public_key = bytearray((1).to_bytes(32, "little"))
        public_key[31] |= 0x80
        signature = bytes.fromhex(
            "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
            "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
        )
        self.assertFalse(ed25519_verify(bytes(public_key), b"", signature))

    def test_signed_request_and_replay_rejection(self):
        seed = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
        public_key = _test_public_key(seed)
        kid = public_key_id(public_key)
        body = b'{"command":"whoami"}'
        body_hash = hashlib.sha256(body).hexdigest()
        timestamp = "1900000000000"
        nonce = b64url_encode(bytes(range(16)))
        origin = "https://example.test"
        target = "/api/exec/run?mode=ps"
        canonical = "\n".join((
            "WB-AUTH-V1", "POST", target, timestamp, nonce, body_hash, origin
        )).encode("utf-8")
        signature = b64url_encode(_test_sign(seed, canonical))

        class FakeClockAuth(SignedRequestAuth):
            MAX_CLOCK_SKEW_MS = 10 ** 15

        auth = FakeClockAuth("/tmp/wb-auth-test-keys.json", [b64url_encode(public_key)], [origin])
        headers = {
            "X-WB-Key-Id": kid,
            "X-WB-Timestamp": timestamp,
            "X-WB-Nonce": nonce,
            "X-WB-Content-SHA256": body_hash,
            "X-WB-Signature": signature,
            "X-WB-Origin": origin,
            "Origin": origin,
        }
        first, error = auth.verify_request("POST", target, headers, body, "agent.local:18999")
        self.assertIsNone(error)
        self.assertEqual(first["id"], kid)
        second, error = auth.verify_request("POST", target, headers, body, "agent.local:18999")
        self.assertIsNone(second)
        self.assertEqual(error, "replayed request nonce")

    def test_body_tampering_is_rejected(self):
        seed = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
        public_key = _test_public_key(seed)
        origin = "https://example.test"
        body = b"original"
        body_hash = hashlib.sha256(body).hexdigest()
        timestamp = "1900000000000"
        nonce = b64url_encode(bytes(range(16)))
        target = "/api/test"
        canonical = "\n".join(("WB-AUTH-V1", "POST", target, timestamp, nonce, body_hash, origin)).encode()
        signature = b64url_encode(_test_sign(seed, canonical))

        class FakeClockAuth(SignedRequestAuth):
            MAX_CLOCK_SKEW_MS = 10 ** 15

        auth = FakeClockAuth("/tmp/wb-auth-test-keys-2.json", [b64url_encode(public_key)], [origin])
        headers = {
            "X-WB-Key-Id": public_key_id(public_key),
            "X-WB-Timestamp": timestamp,
            "X-WB-Nonce": nonce,
            "X-WB-Content-SHA256": body_hash,
            "X-WB-Signature": signature,
            "X-WB-Origin": origin,
            "Origin": origin,
        }
        key, error = auth.verify_request("POST", target, headers, b"changed", "agent.local:18999")
        self.assertIsNone(key)
        self.assertEqual(error, "request body digest mismatch")


if __name__ == "__main__":
    unittest.main()
