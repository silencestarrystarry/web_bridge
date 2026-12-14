(function (root) {
  "use strict";

  function utf8(text) {
    text = String(text);
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text);
    var encoded = unescape(encodeURIComponent(text));
    var out = new Uint8Array(encoded.length);
    for (var i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
    return out;
  }
  function concat() {
    var size = 0;
    for (var i = 0; i < arguments.length; i++) size += arguments[i].length;
    var out = new Uint8Array(size), offset = 0;
    for (var j = 0; j < arguments.length; j++) { out.set(arguments[j], offset); offset += arguments[j].length; }
    return out;
  }
  function bytesToHex(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) out += ("0" + bytes[i].toString(16)).slice(-2);
    return out;
  }
  function hexToBytes(hex) {
    if (typeof hex !== "string" || !/^[0-9a-f]{64}$/i.test(hex)) throw new Error("private key must be 32-byte hex");
    var out = new Uint8Array(32);
    for (var i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function base64Encode(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i += 3) {
      var a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
      out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] +
        (i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : "=") +
        (i + 2 < bytes.length ? B64[c & 63] : "=");
    }
    return out;
  }
  function base64Decode(text) {
    text = String(text).replace(/\s/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) throw new Error("invalid base64");
    var out = [];
    for (var i = 0; i < text.length; i += 4) {
      var a = B64.indexOf(text[i]), b = B64.indexOf(text[i + 1]);
      var c = text[i + 2] === "=" ? 0 : B64.indexOf(text[i + 2]);
      var d = text[i + 3] === "=" ? 0 : B64.indexOf(text[i + 3]);
      if (a < 0 || b < 0 || c < 0 || d < 0) throw new Error("invalid base64");
      out.push((a << 2) | (b >> 4));
      if (text[i + 2] !== "=") out.push(((b & 15) << 4) | (c >> 2));
      if (text[i + 3] !== "=") out.push(((c & 3) << 6) | d);
    }
    return new Uint8Array(out);
  }
  function base64UrlEncode(bytes) { return base64Encode(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
  function base64UrlDecode(text) {
    text = String(text).replace(/-/g, "+").replace(/_/g, "/");
    while (text.length % 4) text += "=";
    return base64Decode(text);
  }
  function readU32(bytes, offset) {
    if (offset + 4 > bytes.length) throw new Error("truncated SSH public key");
    return (((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]) >>> 0;
  }
  function sshString(bytes) {
    var n = bytes.length;
    return concat(new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]), bytes);
  }
  function readSshString(bytes, offset) {
    var n = readU32(bytes, offset), start = offset + 4, end = start + n;
    if (end > bytes.length) throw new Error("truncated SSH public key field");
    return {value:bytes.slice(start, end), next:end};
  }
  function bytesToBigInt(bytes) {
    var hex = bytesToHex(bytes);
    return BigInt("0x" + (hex || "0"));
  }
  function bigIntToBytes(value, length) {
    var hex = value.toString(16);
    while (hex.length < length * 2) hex = "0" + hex;
    if (hex.length > length * 2) throw new Error("integer overflow");
    return hexToBytes(hex);
  }
  function mod(value, modulus) { var result = value % modulus; return result < 0n ? result + modulus : result; }
  function modPow(base, exponent, modulus) {
    var result = 1n, value = mod(base, modulus), power = exponent;
    while (power > 0n) {
      if (power & 1n) result = (result * value) % modulus;
      value = (value * value) % modulus;
      power >>= 1n;
    }
    return result;
  }
  function inverse(value, modulus) {
    value = mod(value, modulus);
    if (value === 0n) throw new Error("cannot invert zero");
    return modPow(value, modulus - 2n, modulus);
  }

  var P = BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff");
  var A = P - 3n;
  var B = BigInt("0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b");
  var N = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
  var G = {
    x:BigInt("0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"),
    y:BigInt("0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5")
  };
  var INF = {x:0n, y:1n, z:0n};

  function pointDouble(point) {
    if (point.z === 0n || point.y === 0n) return INF;
    var delta = (point.z * point.z) % P;
    var gamma = (point.y * point.y) % P;
    var beta = (point.x * gamma) % P;
    var alpha = mod(3n * (point.x - delta) * (point.x + delta), P);
    var x3 = mod(alpha * alpha - 8n * beta, P);
    var z3 = mod((point.y + point.z) * (point.y + point.z) - gamma - delta, P);
    var y3 = mod(alpha * (4n * beta - x3) - 8n * gamma * gamma, P);
    return {x:x3, y:y3, z:z3};
  }
  function pointAddMixed(point, affine) {
    if (point.z === 0n) return {x:affine.x, y:affine.y, z:1n};
    var z2 = (point.z * point.z) % P;
    var u2 = (affine.x * z2) % P;
    var s2 = (affine.y * point.z * z2) % P;
    var h = mod(u2 - point.x, P);
    var r = mod(s2 - point.y, P);
    if (h === 0n) return r === 0n ? pointDouble(point) : INF;
    var hh = (h * h) % P;
    var hhh = (h * hh) % P;
    var v = (point.x * hh) % P;
    var x3 = mod(r * r - hhh - 2n * v, P);
    var y3 = mod(r * (v - x3) - point.y * hhh, P);
    var z3 = (point.z * h) % P;
    return {x:x3, y:y3, z:z3};
  }
  function scalarMultiply(scalar, affine) {
    if (scalar <= 0n || scalar >= N) throw new Error("invalid P-256 private scalar");
    var result = INF;
    for (var bit = 255; bit >= 0; bit--) {
      result = pointDouble(result);
      if ((scalar >> BigInt(bit)) & 1n) result = pointAddMixed(result, affine);
    }
    if (result.z === 0n) throw new Error("invalid P-256 point");
    var zi = inverse(result.z, P), zi2 = (zi * zi) % P;
    return {x:(result.x * zi2) % P, y:(result.y * zi2 * zi) % P};
  }
  function pointFromRaw(raw) {
    if (raw.length !== 65 || raw[0] !== 4) throw new Error("expected uncompressed P-256 public key");
    var x = bytesToBigInt(raw.slice(1, 33)), y = bytesToBigInt(raw.slice(33, 65));
    if (x >= P || y >= P || mod(y * y - (x * x % P * x + A * x + B), P) !== 0n) {
      throw new Error("public key is not on P-256");
    }
    return {x:x, y:y};
  }
  function rawFromPoint(point) { return concat(new Uint8Array([4]), bigIntToBytes(point.x, 32), bigIntToBytes(point.y, 32)); }
  function sshBlob(raw) {
    return concat(sshString(utf8("ecdsa-sha2-nistp256")), sshString(utf8("nistp256")), sshString(raw));
  }
  function keyIdFromBlob(blob) { return bytesToHex(sha256Bytes(blob)).slice(0, 24); }
  function publicLineFromRaw(raw) {
    pointFromRaw(raw);
    return "ecdsa-sha2-nistp256 " + base64Encode(sshBlob(raw));
  }
  function parsePublicKey(line) {
    var fields = String(line || "").trim().split(/\s+/);
    if (fields.length < 2 || fields[0] !== "ecdsa-sha2-nistp256") throw new Error("仅支持 SSH ecdsa-sha2-nistp256 公钥");
    var blob = base64Decode(fields[1]);
    var alg = readSshString(blob, 0);
    var curve = readSshString(blob, alg.next);
    var point = readSshString(blob, curve.next);
    function ascii(bytes) { var value = ""; for (var i = 0; i < bytes.length; i++) value += String.fromCharCode(bytes[i]); return value; }
    if (point.next !== blob.length ||
        ascii(alg.value) !== "ecdsa-sha2-nistp256" ||
        ascii(curve.value) !== "nistp256") throw new Error("SSH 公钥格式不正确");
    pointFromRaw(point.value);
    var normalized = publicLineFromRaw(point.value);
    var digest = sha256Bytes(blob);
    return {
      id:keyIdFromBlob(blob), publicKey:normalized,
      fingerprint:"SHA256:" + base64Encode(digest).replace(/=+$/g, ""),
      rawPublicKey:base64UrlEncode(point.value),
      comment:fields.slice(2).join(" ")
    };
  }
  function randomBytes(length) {
    var cryptoObject = root.crypto || root.msCrypto;
    if (!cryptoObject || typeof cryptoObject.getRandomValues !== "function") {
      throw new Error("浏览器没有可用的安全随机数生成器");
    }
    var bytes = new Uint8Array(length);
    cryptoObject.getRandomValues(bytes);
    return bytes;
  }
  function randomScalar() {
    for (var i = 0; i < 32; i++) {
      var value = bytesToBigInt(randomBytes(32));
      if (value > 0n && value < N) return value;
    }
    throw new Error("生成随机密钥失败");
  }
  function generateKeyPair() {
    var privateScalar = randomScalar();
    var privateBytes = bigIntToBytes(privateScalar, 32);
    var publicRaw = rawFromPoint(scalarMultiply(privateScalar, G));
    var publicKey = publicLineFromRaw(publicRaw);
    var parsed = parsePublicKey(publicKey);
    return {
      privateKey:base64UrlEncode(privateBytes),
      publicKey:publicKey,
      keyId:parsed.id,
      fingerprint:parsed.fingerprint
    };
  }
  function privateScalarFromEncoded(encoded) {
    var bytes = base64UrlDecode(encoded);
    if (bytes.length !== 32) throw new Error("private key length is invalid");
    var scalar = bytesToBigInt(bytes);
    if (scalar <= 0n || scalar >= N) throw new Error("private key scalar is invalid");
    return scalar;
  }
  function publicFromPrivate(encoded) {
    var scalar = privateScalarFromEncoded(encoded);
    return publicLineFromRaw(rawFromPoint(scalarMultiply(scalar, G)));
  }
  function signPure(encodedPrivateKey, message) {
    var d = privateScalarFromEncoded(encodedPrivateKey);
    var z = bytesToBigInt(sha256Bytes(utf8(message)));
    for (var i = 0; i < 32; i++) {
      var k = randomScalar();
      var point = scalarMultiply(k, G);
      var r = point.x % N;
      if (r === 0n) continue;
      var s = mod(inverse(k, N) * (z + r * d), N);
      if (s === 0n) continue;
      if (s > N / 2n) s = N - s;
      return base64UrlEncode(concat(bigIntToBytes(r, 32), bigIntToBytes(s, 32)));
    }
    throw new Error("ECDSA 签名失败");
  }
  var signingKeyCache = {};
  async function sign(encodedPrivateKey, message) {
    var cryptoObject = root.crypto || root.msCrypto;
    if (cryptoObject && cryptoObject.subtle && typeof cryptoObject.subtle.importKey === "function") {
      try {
        var cached = signingKeyCache[encodedPrivateKey];
        if (!cached) {
          var d = privateScalarFromEncoded(encodedPrivateKey);
          var point = scalarMultiply(d, G);
          var jwk = {
            kty:"EC", crv:"P-256",
            x:base64UrlEncode(bigIntToBytes(point.x, 32)),
            y:base64UrlEncode(bigIntToBytes(point.y, 32)),
            d:encodedPrivateKey, ext:true, key_ops:["sign"]
          };
          cached = cryptoObject.subtle.importKey(
            "jwk", jwk, {name:"ECDSA", namedCurve:"P-256"}, false, ["sign"]
          );
          signingKeyCache[encodedPrivateKey] = cached;
        }
        var key = await cached;
        var signature = await cryptoObject.subtle.sign(
          {name:"ECDSA", hash:"SHA-256"}, key, utf8(message)
        );
        return base64UrlEncode(new Uint8Array(signature));
      } catch (_) {
        delete signingKeyCache[encodedPrivateKey];
      }
    }
    return signPure(encodedPrivateKey, message);
  }
  function sha256Bytes(input) {
    var bitLength = input.length * 8;
    var paddedLength = Math.ceil((input.length + 9) / 64) * 64;
    var data = new Uint8Array(paddedLength);
    data.set(input);
    data[input.length] = 0x80;
    var high = Math.floor(bitLength / 0x100000000), low = bitLength >>> 0, tail = paddedLength - 8;
    data[tail] = (high >>> 24) & 255; data[tail + 1] = (high >>> 16) & 255;
    data[tail + 2] = (high >>> 8) & 255; data[tail + 3] = high & 255;
    data[tail + 4] = (low >>> 24) & 255; data[tail + 5] = (low >>> 16) & 255;
    data[tail + 6] = (low >>> 8) & 255; data[tail + 7] = low & 255;
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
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
    function rotr(v, n) { return (v >>> n) | (v << (32 - n)); }
    var W = new Array(64);
    for (var offset = 0; offset < paddedLength; offset += 64) {
      for (var t = 0; t < 16; t++) {
        var p = offset + t * 4;
        W[t] = ((data[p] << 24) | (data[p + 1] << 16) | (data[p + 2] << 8) | data[p + 3]) >>> 0;
      }
      for (var j = 16; j < 64; j++) {
        var x = W[j - 15], y = W[j - 2];
        var s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3), s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        W[j] = (W[j - 16] + s0 + W[j - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (var n = 0; n < 64; n++) {
        var sum1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25), choose = (e & f) ^ (~e & g);
        var temp1 = (h + sum1 + choose + K[n] + W[n]) >>> 0;
        var sum0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22), majority = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (sum0 + majority) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var output = new Uint8Array(32);
    for (var q = 0; q < 8; q++) {
      output[q * 4] = H[q] >>> 24; output[q * 4 + 1] = H[q] >>> 16;
      output[q * 4 + 2] = H[q] >>> 8; output[q * 4 + 3] = H[q];
    }
    return output;
  }
  function sha256Hex(text) { return bytesToHex(sha256Bytes(utf8(text))); }
  function randomHex(byteLength) { return bytesToHex(randomBytes(byteLength)); }

  var api = {
    generateKeyPair:generateKeyPair, publicFromPrivate:publicFromPrivate, sign:sign, signPure:signPure,
    parsePublicKey:parsePublicKey, sha256Hex:sha256Hex, randomHex:randomHex,
    base64UrlEncode:base64UrlEncode, base64UrlDecode:base64UrlDecode
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.WBAuth = api;
})(typeof window !== "undefined" ? window : (typeof global !== "undefined" ? global : this));
