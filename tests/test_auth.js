"use strict";
const assert = require("assert");
const crypto = require("crypto");
const WBAuth = require("../web/auth.js");

function verifyWithOpenSSL(publicKey, message, signature) {
  const rawPoint = WBAuth.base64UrlDecode(publicKey.rawPublicKey);
  const jwk = {
    kty:"EC", crv:"P-256",
    x:Buffer.from(rawPoint.slice(1, 33)).toString("base64url"),
    y:Buffer.from(rawPoint.slice(33, 65)).toString("base64url"),
    ext:true
  };
  const key = crypto.createPublicKey({key:jwk, format:"jwk"});
  return crypto.verify(
    "sha256", Buffer.from(message, "utf8"),
    {key:key, dsaEncoding:"ieee-p1363"}, Buffer.from(signature)
  );
}

async function main() {
  assert.strictEqual(
    WBAuth.sha256Hex(""),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  );
  assert.strictEqual(
    WBAuth.sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  );

  const pair = WBAuth.generateKeyPair();
  assert.strictEqual(pair.privateKey.length, 43);
  assert.ok(pair.publicKey.startsWith("ecdsa-sha2-nistp256 "));
  assert.strictEqual(WBAuth.publicFromPrivate(pair.privateKey), pair.publicKey);

  const parsed = WBAuth.parsePublicKey(pair.publicKey);
  assert.strictEqual(parsed.id, pair.keyId);
  assert.ok(parsed.fingerprint.startsWith("SHA256:"));

  const message = "WB-REQUEST-V1\n" + pair.keyId + "\nGET\n/api/v1/system\n1765700000000\n" +
    "0123456789abcdef0123456789abcdef\n" + WBAuth.sha256Hex("");

  const webCryptoSignature = WBAuth.base64UrlDecode(await WBAuth.sign(pair.privateKey, message));
  assert.strictEqual(webCryptoSignature.length, 64);
  assert.ok(verifyWithOpenSSL(parsed, message, webCryptoSignature),
    "WebCrypto ECDSA signature must verify with an independent OpenSSL implementation");

  const fallbackSignature = WBAuth.base64UrlDecode(WBAuth.signPure(pair.privateKey, message));
  assert.strictEqual(fallbackSignature.length, 64);
  assert.ok(verifyWithOpenSSL(parsed, message, fallbackSignature),
    "pure-JS ECDSA fallback must verify with an independent OpenSSL implementation");

  const altered = Buffer.from(webCryptoSignature);
  altered[0] ^= 1;
  assert.ok(!verifyWithOpenSSL(parsed, message, altered), "tampered signature must fail");

  assert.throws(
    () => WBAuth.parsePublicKey("ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ=="),
    /ecdsa-sha2-nistp256/
  );
  console.log("Web Bridge SSH-format P-256 key generation and ECDSA signing tests passed.");
}

main().catch(function (error) {
  console.error(error);
  process.exitCode = 1;
});
