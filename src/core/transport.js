/**
 * Decoupled Transport & Environment Diagnostics Engine
 *
 * Compatibility notes:
 * 1. Initiates `fetch()` synchronously inside the user click handler, before any await or modal prompt.
 * 2. Keeps the verified `POST` + `Content-Type: text/plain` request shape and does not force
 *    `targetAddressSpace`; browser Local Network Access and iframe policies remain browser-controlled.
 * 3. Exposes browser-context diagnostics without claiming that a generic `Failed to fetch` identifies its cause.
 */

export function detectEnvironmentId(
  endpointsConfig,
  ua = (typeof navigator !== "undefined" ? navigator.userAgent : "")
) {
  const envs = (endpointsConfig && endpointsConfig.environments) || [];
  if (!envs.length) return "custom";

  // Check Android / MuMu first since Android UAs sometimes also contain Linux/X11 tokens
  const mumuEnv = envs.find((e) => e.id === "mumu-emulator");
  if (mumuEnv && /Android|MuMu|Adr/i.test(ua)) {
    return mumuEnv.id;
  }

  for (const env of envs) {
    if (env.matchUserAgent) {
      try {
        if (new RegExp(env.matchUserAgent, "i").test(ua)) {
          return env.id;
        }
      } catch (_) {}
    }
  }
  return envs[0].id;
}

export function normalizeBaseUrl(rawInput) {
  let value = String(rawInput || "").trim();
  if (!value) {
    throw new Error("请填写本地服务接口地址（如 http://127.0.0.1:59997）");
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:\/\//i.test(value)) {
    throw new Error("接口地址仅支持 HTTP 或 HTTPS 协议");
  }
  if (!/^https?:\/\//i.test(value)) value = "http://" + value;
  let parsed;
  try {
    parsed = new URL(value);
  } catch (_) {
    throw new Error("接口地址格式无效: " + rawInput);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("接口地址仅支持 HTTP 或 HTTPS 协议");
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return parsed.origin + cleanPath;
}

export function resolveActiveEndpoint(endpointsConfig, storeState) {
  const envs = (endpointsConfig && endpointsConfig.environments) || [];
  const envId = storeState.selectedEnvId || detectEnvironmentId(endpointsConfig);
  if (envId === "custom") {
    return {
      id: "custom",
      name: "自定义地址",
      badge: "Custom",
      baseUrl: storeState.customBaseUrl || "http://127.0.0.1:59997"
    };
  }
  const matched = envs.find((e) => e.id === envId) || envs[0];
  if (!matched) {
    return {
      id: "custom",
      name: "默认地址",
      badge: "127.0.0.1",
      baseUrl: "http://127.0.0.1:59997"
    };
  }
  return matched;
}

export function inspectBrowserContext(baseUrl) {
  let isEmbedded = false;
  let isCrossOriginIframe = false;
  try {
    isEmbedded = window.self !== window.top;
    if (isEmbedded) {
      try {
        isCrossOriginIframe = window.top.location.origin !== window.location.origin;
      } catch (_) {
        isCrossOriginIframe = true;
      }
    }
  } catch (_) {
    isEmbedded = true;
    isCrossOriginIframe = true;
  }

  let hostname = "";
  let targetOrigin = "";
  try {
    const target = new URL(baseUrl);
    hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    targetOrigin = target.origin;
  } catch (_) {}

  const isLoopback = hostname === "localhost" || hostname === "::1" || hostname.startsWith("127.");
  const permissionName = isLoopback ? "loopback-network" : "local-network";
  let policyAllowed = null;
  try {
    const policy = document.permissionsPolicy || document.featurePolicy;
    if (policy && typeof policy.allowsFeature === "function") {
      // `allowsFeature()` may return false for an unknown feature on older engines.
      // Only treat it as authoritative when the API can enumerate supported features.
      const supported = typeof policy.features === "function"
        ? policy.features()
        : typeof policy.allowedFeatures === "function"
          ? policy.allowedFeatures()
          : null;
      if (!supported || supported.includes(permissionName)) {
        policyAllowed = policy.allowsFeature(permissionName);
      }
    }
  } catch (_) {}

  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isAndroidLike = /Android|MuMu|Adr/i.test(ua);
  let envMismatchHint = null;
  if (isAndroidLike && isLoopback) {
    envMismatchHint = {
      targetEnvId: "mumu-emulator",
      message: "检测到当前为安卓 / MuMu 环境：回环地址指向模拟器自身，建议切换至 MuMu 宿主机映射地址。"
    };
  } else if (!isAndroidLike && hostname === "10.0.2.2") {
    envMismatchHint = {
      targetEnvId: "local-pc",
      message: "检测到当前为桌面浏览器环境：模拟器宿主机映射地址仅在模拟器内有效，建议切换至本机环境。"
    };
  }

  return {
    origin: window.location.origin,
    targetOrigin,
    secureContext: Boolean(window.isSecureContext),
    isEmbedded,
    isCrossOriginIframe,
    isLoopback,
    hostname,
    permissionName,
    policyAllowed,
    isAndroidLike,
    envMismatchHint
  };
}

export function buildRequestTarget(baseUrl, apiDef, payloadText) {
  const normalizedBase = normalizeBaseUrl(baseUrl);
  const path = apiDef.path.startsWith("/") ? apiDef.path : "/" + apiDef.path;
  const url = new URL(normalizedBase + path);

  if (apiDef.query && typeof apiDef.query === "object") {
    for (const [k, v] of Object.entries(apiDef.query)) {
      if (v !== undefined && v !== null) {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const method = (apiDef.method || "POST").toUpperCase();
  const headers = { ...(apiDef.headers || { "Content-Type": "text/plain" }) };

  let body;
  if (method !== "GET" && method !== "HEAD") {
    if (apiDef.bodyMode === "json") {
      body = typeof payloadText === "string" ? JSON.stringify({ command: payloadText }) : JSON.stringify(payloadText);
    } else if (apiDef.bodyMode !== "none") {
      body = String(payloadText ?? "");
    }
  }

  return {
    url: url.toString(),
    init: {
      method,
      mode: "cors",
      headers,
      body
    }
  };
}

export function parseResponsePayload(rawText, apiDef) {
  const responseSpec = (apiDef && apiDef.response) || { type: "json" };
  if (responseSpec.type !== "json") {
    return {
      isJson: false,
      outputText: rawText,
      meta: null,
      rawJson: null
    };
  }

  try {
    const parsed = JSON.parse(rawText);
    if (parsed && typeof parsed === "object") {
      const outFields = responseSpec.outputFields || ["body", "stdout", "output"];
      const metaFields = responseSpec.metaFields || ["ret", "exitCode", "code"];

      let outputText = null;
      for (const field of outFields) {
        if (parsed[field] !== undefined && parsed[field] !== null) {
          outputText = typeof parsed[field] === "string"
            ? parsed[field]
            : JSON.stringify(parsed[field], null, 2);
          break;
        }
      }
      if (outputText === null) {
        outputText = JSON.stringify(parsed, null, 2);
      }

      let meta = null;
      for (const mField of metaFields) {
        if (parsed[mField] !== undefined && parsed[mField] !== null) {
          meta = parsed[mField];
          break;
        }
      }

      return {
        isJson: true,
        outputText,
        meta,
        rawJson: parsed
      };
    }
  } catch (_) {
    // Fallback to raw text when endpoint returns plain error text
  }

  return {
    isJson: false,
    outputText: rawText,
    meta: null,
    rawJson: null
  };
}

export function diagnoseNetworkError(error, baseUrl) {
  const ctx = inspectBrowserContext(baseUrl);
  const tips = [];

  if (error && error.name === "AbortError") {
    tips.push("请求超时：浏览器未在限定时间内收到响应。超时不会保证服务端命令已停止，请先检查任务是否仍在执行。");
  } else {
    if (ctx.envMismatchHint) tips.push("【环境地址疑似选反】" + ctx.envMismatchHint.message);
    if (ctx.isEmbedded) {
      tips.push(
        "【嵌入页面】当前工作台运行在 iframe 中。外层页面可能限制本地网络访问；请使用独立页面入口进行对照测试。"
      );
    }
    if (ctx.isCrossOriginIframe && ctx.policyAllowed === false) {
      tips.push(
        `【Permissions-Policy】当前 iframe 的 ${ctx.permissionName} 策略报告为禁止。子页面无法自行授予该权限，请由外层页面委派，或改用独立页面。`
      );
    }
    if (!ctx.secureContext) {
      tips.push("【非安全上下文】浏览器的本地网络访问权限功能通常要求安全上下文。请优先使用 HTTPS 的独立页面入口。");
    }
    if (ctx.secureContext && baseUrl.startsWith("http://")) {
      tips.push("【HTTPS 页面访问 HTTP 本地服务】浏览器可能要求本地网络访问授权；若出现权限提示，请允许当前站点访问本地网络。");
    }
    tips.push("Failed to fetch 是浏览器的通用网络错误，无法单凭此信息区分 CORS、权限策略、混合内容、DNS 或端口连接失败。请核对接口响应是否包含允许当前页面 Origin 的 CORS 响应头。");
  }

  return { context: ctx, tips };
}

/**
 * Synchronously starts `fetch()` so user gesture activation stays intact,
 * then returns a promise resolving to a structured execution record.
 */
export function executeCommandSyncStart({
  baseUrl,
  apiId,
  apiDef,
  command,
  title = "自由命令",
  envLabel = "",
  timeoutMs = 30000
}) {
  if (!apiDef) return Promise.reject(new Error(`未找到接口配置: ${apiId}`));

  let built;
  try {
    built = buildRequestTarget(baseUrl, apiDef, command);
  } catch (err) {
    return Promise.reject(err);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(2000, Number(timeoutMs) || 30000));
  const startedAt = performance.now();
  const timestamp = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  let fetchPromise;

  // Start fetch synchronously in the caller's click handler. Do not await,
  // query permissions, or show a native modal before this call.
  try {
    fetchPromise = fetch(built.url, {
      ...built.init,
      signal: controller.signal
    });
  } catch (error) {
    clearTimeout(timer);
    const diagnostics = diagnoseNetworkError(error, built.url);
    return Promise.resolve({
      id: "run_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      ok: false,
      httpStatus: 0,
      exitCode: null,
      durationMs: Math.round(performance.now() - startedAt),
      timestamp,
      title,
      apiId,
      apiLabel: apiDef.shortLabel || apiId,
      envLabel,
      baseUrl,
      requestUrl: built.url,
      command,
      outputText: `${error.name || "Error"}: ${error.message || "请求创建失败"}`,
      meta: null,
      rawText: "",
      rawJson: null,
      isJson: false,
      diagnostics
    });
  }

  return (async () => {
    try {
      const response = await fetchPromise;
      const rawText = await response.text();
      const durationMs = Math.round(performance.now() - startedAt);
      const parsed = parseResponsePayload(rawText, apiDef);

      let exitCode = null;
      if (parsed.meta !== null && typeof parsed.meta === "object") {
        if ("exit_code" in parsed.meta) exitCode = parsed.meta.exit_code;
        else if ("code" in parsed.meta) exitCode = parsed.meta.code;
        else if ("exitCode" in parsed.meta) exitCode = parsed.meta.exitCode;
      } else if (typeof parsed.meta === "number") {
        exitCode = parsed.meta;
      }

      return {
        id: "run_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        ok: response.ok && (exitCode === null || exitCode === 0),
        httpStatus: response.status,
        exitCode,
        durationMs,
        timestamp,
        title,
        apiId,
        apiLabel: apiDef.shortLabel || apiId,
        envLabel,
        baseUrl,
        requestUrl: built.url,
        command,
        outputText: parsed.outputText,
        meta: parsed.meta,
        rawText,
        rawJson: parsed.rawJson,
        isJson: parsed.isJson,
        diagnostics: null
      };
    } catch (error) {
      const durationMs = Math.round(performance.now() - startedAt);
      return {
        id: "run_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        ok: false,
        httpStatus: 0,
        exitCode: null,
        durationMs,
        timestamp,
        title,
        apiId,
        apiLabel: apiDef.shortLabel || apiId,
        envLabel,
        baseUrl,
        requestUrl: built.url,
        command,
        outputText: `${error.name || "Error"}: ${error.message || "网络请求失败"}`,
        meta: null,
        rawText: "",
        rawJson: null,
        isJson: false,
        diagnostics: diagnoseNetworkError(error, built.url)
      };
    } finally {
      clearTimeout(timer);
    }
  })();
}
