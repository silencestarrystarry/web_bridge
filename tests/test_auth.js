"use strict";
const assert = require("assert");
const WBAuth = require("../web/auth.js");

assert.strictEqual(
  WBAuth.sha256Hex(""),
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
);
assert.strictEqual(
  WBAuth.sha256Hex("abc"),
  "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
);
assert.strictEqual(
  WBAuth.hmacHex("0b".repeat(20), "Hi There"),
  "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"
);
assert.strictEqual(WBAuth.hmacHex("4a656665", "what do ya want for nothing?"),
  "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
console.log("Web Bridge browser HMAC/SHA-256 tests passed.");
