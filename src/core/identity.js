/**
 * Browser-side Ed25519 identity.
 *
 * The private CryptoKey is non-extractable and persisted in IndexedDB.
 * Only the raw public key is exported to the one-time deployment command.
 * Every API request gets a fresh timestamp and nonce and signs its exact body.
 */
const DB_NAME = "web-bridge-identity-v1";
const STORE_NAME = "identity";
const PRIMARY_ID = "primary";
const encoder = new TextEncoder();

let memoryIdentity = null;

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function openIdentityDb() {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("当前浏览器无法使用 IndexedDB，不能安全保存设备私钥。请使用 HTTPS 或本机 localhost/127.0.0.1 入口。"));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("打开设备密钥存储失败"));
    request.onblocked = () => reject(new Error("设备密钥存储正在被其他标签页占用，请关闭重复页面后重试"));
  });
}

async function readStoredIdentity() {
  const db = await openIdentityDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).get(PRIMARY_ID);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("读取设备密钥失败"));
    });
  } finally {
    db.close();
  }
}

async function writeStoredIdentity(record) {
  const db = await openIdentityDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record, PRIMARY_ID);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("保存设备密钥失败"));
      tx.onabort = () => reject(tx.error || new Error("保存设备密钥已中止"));
    });
  } finally {
    db.close();
  }
}

async function createIdentityRecord() {
  if (!globalThis.crypto || !crypto.subtle || typeof crypto.subtle.generateKey !== "function") {
    throw new Error("当前页面不是安全上下文，无法生成 Ed25519 私钥。请通过 HTTPS 页面或 localhost/127.0.0.1 打开 Web Bridge。");
  }
  let pair;
  try {
    pair = await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
  } catch (error) {
    throw new Error("当前浏览器不支持 WebCrypto Ed25519：" + (error && error.message ? error.message : String(error)));
  }
  const publicBytes = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  if (publicBytes.length !== 32) throw new Error("浏览器生成的 Ed25519 公钥长度异常");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", publicBytes));
  return {
    id: bytesToHex(digest).slice(0, 20),
    publicKey: bytesToBase64Url(publicBytes),
    privateKey: pair.privateKey,
    createdAt: Date.now(),
    label: "This browser"
  };
}

export async function getClientIdentity({ create = true, forceNew = false } = {}) {
  if (!forceNew && memoryIdentity) return memoryIdentity;
  if (!forceNew) {
    try {
      const stored = await readStoredIdentity();
      if (stored && stored.privateKey && stored.publicKey && stored.id) {
        memoryIdentity = stored;
        return stored;
      }
    } catch (error) {
      if (!create) throw error;
    }
  }
  if (!create) return null;
  const fresh = await createIdentityRecord();
  await writeStoredIdentity(fresh);
  memoryIdentity = fresh;
  return fresh;
}

export async function getClientIdentitySummary() {
  const identity = await getClientIdentity();
  return {
    id: identity.id,
    publicKey: identity.publicKey,
    createdAt: identity.createdAt,
    label: identity.label || "This browser"
  };
}

export async function createNewClientIdentity() {
  const fresh = await createIdentityRecord();
  await writeStoredIdentity(fresh);
  memoryIdentity = fresh;
  return getClientIdentitySummary();
}

export async function clearClientIdentity() {
  const db = await openIdentityDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(PRIMARY_ID);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("删除设备密钥失败"));
    });
  } finally {
    db.close();
  }
  memoryIdentity = null;
}

export function buildCanonicalRequestMessage({ method, requestTarget, timestamp, nonce, bodyHash, origin }) {
  return [
    "WB-AUTH-V1",
    String(method || "GET").toUpperCase(),
    String(requestTarget || "/"),
    String(timestamp),
    String(nonce),
    String(bodyHash),
    String(origin)
  ].join("\n");
}

export async function signRequestHeaders({ method = "GET", url, body = null, extra = {} } = {}) {
  const identity = await getClientIdentity();
  const targetUrl = new URL(url, location.href);
  const requestTarget = targetUrl.pathname + targetUrl.search;
  const origin = location.origin;
  if (!origin || origin === "null") {
    throw new Error("当前页面没有可验证的 Origin，请从 HTTPS 或本机 HTTP 页面打开");
  }

  let bodyBytes = new Uint8Array(0);
  if (typeof body === "string") {
    bodyBytes = encoder.encode(body);
  } else if (body instanceof Uint8Array) {
    bodyBytes = body;
  } else if (body instanceof ArrayBuffer) {
    bodyBytes = new Uint8Array(body);
  } else if (body != null) {
    throw new Error("签名请求暂不支持该 Body 类型");
  }

  const timestamp = String(Date.now());
  const nonce = randomNonce();
  const bodyDigest = new Uint8Array(await crypto.subtle.digest("SHA-256", bodyBytes));
  const bodyHash = bytesToHex(bodyDigest);
  const canonical = buildCanonicalRequestMessage({
    method,
    requestTarget,
    timestamp,
    nonce,
    bodyHash,
    origin
  });
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: "Ed25519" }, identity.privateKey, encoder.encode(canonical))
  );

  return {
    ...extra,
    "X-WB-Key-Id": identity.id,
    "X-WB-Timestamp": timestamp,
    "X-WB-Nonce": nonce,
    "X-WB-Content-SHA256": bodyHash,
    "X-WB-Signature": bytesToBase64Url(signature),
    "X-WB-Origin": origin
  };
}
