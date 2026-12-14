(function (root) {
  "use strict";

  function utf8(value) {
    var text = String(value);
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text);
    var encoded = unescape(encodeURIComponent(text));
    var out = new Uint8Array(encoded.length);
    for (var i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
    return out;
  }

  function hexToBytes(hex) {
    if (typeof hex !== "string" || hex.length % 2 || !/^[0-9a-f]*$/i.test(hex)) {
      throw new Error("invalid hex key");
    }
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
  }

  function bytesToHex(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) out += ("0" + bytes[i].toString(16)).slice(-2);
    return out;
  }

  function rotr(value, bits) {
    return (value >>> bits) | (value << (32 - bits));
  }

  var K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];

  function sha256Bytes(input) {
    var bitLength = input.length * 8;
    var paddedLength = Math.ceil((input.length + 9) / 64) * 64;
    var data = new Uint8Array(paddedLength);
    data.set(input);
    data[input.length] = 0x80;
    var high = Math.floor(bitLength / 0x100000000);
    var low = bitLength >>> 0;
    var tail = paddedLength - 8;
    data[tail] = (high >>> 24) & 255;
    data[tail + 1] = (high >>> 16) & 255;
    data[tail + 2] = (high >>> 8) & 255;
    data[tail + 3] = high & 255;
    data[tail + 4] = (low >>> 24) & 255;
    data[tail + 5] = (low >>> 16) & 255;
    data[tail + 6] = (low >>> 8) & 255;
    data[tail + 7] = low & 255;

    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var W = new Array(64);
    for (var offset = 0; offset < paddedLength; offset += 64) {
      for (var t = 0; t < 16; t++) {
        var p = offset + t * 4;
        W[t] = ((data[p] << 24) | (data[p + 1] << 16) | (data[p + 2] << 8) | data[p + 3]) >>> 0;
      }
      for (var j = 16; j < 64; j++) {
        var x = W[j - 15], y = W[j - 2];
        var s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
        var s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        W[j] = (W[j - 16] + s0 + W[j - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3];
      var e = H[4], f = H[5], g = H[6], h = H[7];
      for (var n = 0; n < 64; n++) {
        var sum1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var choose = (e & f) ^ (~e & g);
        var temp1 = (h + sum1 + choose + K[n] + W[n]) >>> 0;
        var sum0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var majority = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (sum0 + majority) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
      H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
      H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var output = new Uint8Array(32);
    for (var q = 0; q < 8; q++) {
      output[q * 4] = H[q] >>> 24;
      output[q * 4 + 1] = H[q] >>> 16;
      output[q * 4 + 2] = H[q] >>> 8;
      output[q * 4 + 3] = H[q];
    }
    return output;
  }

  function hmacBytes(key, message) {
    if (key.length > 64) key = sha256Bytes(key);
    var inner = new Uint8Array(64 + message.length);
    var outer = new Uint8Array(64 + 32);
    for (var i = 0; i < 64; i++) {
      var byte = i < key.length ? key[i] : 0;
      inner[i] = byte ^ 0x36;
      outer[i] = byte ^ 0x5c;
    }
    inner.set(message, 64);
    outer.set(sha256Bytes(inner), 64);
    return sha256Bytes(outer);
  }

  function hmacHex(keyHex, message) {
    return bytesToHex(hmacBytes(hexToBytes(keyHex), utf8(message)));
  }

  function sha256Hex(message) {
    return bytesToHex(sha256Bytes(utf8(message)));
  }

  function randomHex(byteLength) {
    var cryptoObject = root.crypto || root.msCrypto;
    if (!cryptoObject || typeof cryptoObject.getRandomValues !== "function") {
      throw new Error("secure random generator is unavailable in this browser");
    }
    var bytes = new Uint8Array(byteLength);
    cryptoObject.getRandomValues(bytes);
    return bytesToHex(bytes);
  }

  var api = {hmacHex:hmacHex, sha256Hex:sha256Hex, randomHex:randomHex};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.WBAuth = api;
})(typeof window !== "undefined" ? window : (typeof global !== "undefined" ? global : this));
