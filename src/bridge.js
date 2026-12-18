// Browser transport, independent from DOM, storage and the Mini runtime.
(function (g) {
  "use strict";
  const LOCAL = "http://127.0.0.1:18999";
  const MUMU = "http://10.0.2.2:18999";

  function httpURL(value) {
    const raw = value.trim();
    if (!/^https?:\/\/[^/\\\s]/i.test(raw) || /[\\\x00-\x1f]/.test(raw)) {
      throw new Error("请输入完整的 HTTP 或 HTTPS 地址。");
    }
    const url = new URL(raw);
    if (url.username || url.password) throw new Error("请从地址中移除用户名和密码。");
    return url;
  }

  function originFor(value) {
    const raw = value.trim();
    if (!raw || /[?#\s@]/.test(raw) || /:\/?$/.test(raw)) throw new Error("请输入单个主机地址，可附端口号。");
    const full = raw.includes("://");
    const url = httpURL(full ? raw : "http://" + raw);
    if (url.pathname !== "/" || raw.replace(/^https?:\/\//i,"").replace(/\/$/,"").includes("/")) throw new Error("服务地址不能包含路径。");
    if (url.port==="0") throw new Error("端口号范围为 1 到 65535。");
    if (!full && !/:\d+\/?$/.test(raw)) url.port = "18999";
    return url.origin;
  }

  function resolveTarget(settings, env) {
    const mode = settings.mode || "auto";
    const mobile = /Android|MuMu|NemuPlayer/i.test(env.ua || "") || env.android === true;
    const mumu = mode === "mumu" || (mode === "auto" && mobile);
    if (mode === "custom") return {origin:originFor(settings.custom), label:"自定义"};
    if (mode === "pc") return {origin:LOCAL, label:"本机"};
    if (mode === "auto" && env.serviceOrigin) {
      const url = httpURL(env.serviceOrigin);
      if (!mumu || !/^(localhost|127\..*|\[::1\])$/i.test(url.hostname)) {
        return {origin:url.origin, label:"同源服务"};
      }
    }
    if (mumu) return {origin:originFor(settings.mumu || MUMU), label:"MuMu 宿主机"};
    return {origin:LOCAL, label:"本机"};
  }

  function readHealth(value) {
    if (!value || value.ok !== true || typeof value.version !== "string" || !value.version.trim() ||
        !Array.isArray(value.capabilities) || value.capabilities.some(x => typeof x !== "string") ||
        !(value.service === "web-bridge" || typeof value.webos === "boolean")) {
      throw new Error("该地址没有返回可识别的 Web Bridge 服务信息。");
    }
    // Keep only public fields. Never forward system paths, account names or tokens.
    const progress = value.ignition;
    return {
      version:value.version.slice(0,80),
      capabilities:[...new Set(value.capabilities.slice(0,80).map(x => x.slice(0,60)))],
      uptime:Number.isFinite(value.uptime) ? value.uptime : null,
      progress:progress && typeof progress.status === "string" ? progress.status.slice(0,60) : "",
      companion:value.service === "web-bridge"
    };
  }

  async function readText(response, max) {
    if (!response.body || !response.body.getReader) {
      const raw = await response.arrayBuffer();
      const bytes = Math.min(raw.byteLength, max);
      return {text:new TextDecoder().decode(raw.slice(0, bytes)), bytes, truncated:raw.byteLength > max};
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "", bytes = 0, truncated = false;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        const chunk = part.value.subarray(0, max - bytes);
        text += decoder.decode(chunk, {stream:true});
        bytes += chunk.byteLength;
        if (chunk.byteLength < part.value.byteLength) {
          truncated = true;
          reader.cancel().catch(() => {});
          break;
        }
      }
      return {text:text + decoder.decode(), bytes, truncated};
    } finally { reader.releaseLock(); }
  }

  function request(url, options = {}) {
    // Cancellation and timeouts cover both response headers and the streamed body.
    const controller = new AbortController();
    const started = performance.now();
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      controller.abort();
    }, options.timeout || 12000);
    const run = async () => {
      try {
        const response = await fetch(httpURL(url).href, {
          method:options.method || "GET", headers:options.headers, body:options.body,
          signal:controller.signal, credentials:"omit", redirect:"error", cache:"no-store",
          referrerPolicy:"no-referrer", mode:"cors"
        });
        const firstByte = Math.round(performance.now() - started);
        const data = await readText(response, options.max || 512 * 1024);
        return Object.assign(data, {
          status:response.status, ok:response.ok, headers:Array.from(response.headers),
          ms:Math.round(performance.now() - started), firstByte
        });
      } catch (e) {
        if (controller.signal.aborted) throw new Error(expired ? "请求超时" : "请求已取消");
        if (e instanceof TypeError) throw new Error("浏览器未取得响应。请检查地址、服务状态、跨域许可或 HTTPS 限制。");
        throw e;
      } finally { clearTimeout(timer); }
    };
    return {promise:run(), cancel:() => controller.abort()};
  }

  function connector(send, update) {
    let active = null;
    function stop() {
      if (active) active.cancel();
      active = null;
    }
    async function connect(origin) {
      stop();
      const job = {cancel:() => {}};
      active = job;
      update({state:"checking", origin});
      try {
        const op = send(origin + "/api/health", {timeout:3200, max:65536});
        job.cancel = op.cancel;
        const res = await op.promise;
        if (job !== active) return;
        if (!res.ok) throw new Error("健康检查返回 HTTP " + res.status);
        if (res.truncated) throw new Error("服务信息超过 64 KiB。");
        let data;
        try { data = JSON.parse(res.text); } catch (_) { throw new Error("服务未返回 JSON。"); }
        const health = readHealth(data);
        active = null;
        update({state:"ready", origin, health, ms:res.ms});
      } catch (error) {
        if (job !== active) return;
        active = null;
        update({state:"idle", origin, error:error.message});
      }
    }
    return {connect, stop};
  }

  function inspectURI(line) {
    const raw = line.trim();
    const match = raw.match(/^([a-z][a-z0-9+.-]*):(.+)$/i);
    if (!match || /[\s\\\x00-\x1f]|%(?![a-f0-9]{2})/i.test(raw)) return ["—","—","格式错误"];
    const scheme = match[1].toLowerCase();
    try {
      const url = new URL(raw);
      if (["http","https","ws","wss","ssh"].includes(scheme) &&
          (!match[2].startsWith("//") || !url.hostname)) throw new Error();
      if (url.password) return [scheme, url.host, "含密码，请移除"];
      if (["javascript","data","file","intent","blob"].includes(scheme)) return [scheme,"—","不支持"];
      return [scheme, url.host || "—", "格式有效"];
    } catch (_) { return [scheme,"—","格式错误"]; }
  }
  g.WBBridge = {LOCAL, MUMU, httpURL, originFor, resolveTarget, readHealth, request, connector, inspectURI};
})(typeof globalThis === "undefined" ? window : globalThis);
