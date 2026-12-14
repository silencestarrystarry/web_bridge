/**
 * Web Bridge v2 bootstrap.
 * - The legacy shim can pass an immutable commit SHA and its CDN root.
 * - GitHub Pages uses its own origin first (top-level page avoids preview iframe policy limits).
 * - CDN failover tests the actual CSS + ES module load, not only a HEAD response.
 * - The fixed Web Maker HTML skeleton and loader URL do not need to change.
 */
(function () {
  "use strict";

  var DEFAULT_REPO = { owner: "silencestarrystarry", repo: "web_bridge", branch: "main" };
  var CDN_MIRRORS = [
    "https://testingcf.jsdelivr.net",
    "https://fastly.jsdelivr.net",
    "https://cdn.jsdelivr.net",
    "https://gcore.jsdelivr.net"
  ];
  var SHA_CACHE_KEY = "web_bridge_latest_sha_cache_v2";
  var SHA_TTL_MS = 15000;
  var BOOT_SCRIPT_URL = document.currentScript && document.currentScript.src
    ? document.currentScript.src
    : "";

  function detectRepoCoords() {
    if (window.__WEB_BRIDGE_REPO__ && window.__WEB_BRIDGE_REPO__.owner && window.__WEB_BRIDGE_REPO__.repo) {
      return window.__WEB_BRIDGE_REPO__;
    }
    var host = (location.hostname || "").toLowerCase();
    if (host.endsWith(".github.io")) {
      var owner = host.slice(0, -".github.io".length);
      var segments = location.pathname.split("/").filter(Boolean);
      if (owner && segments.length) return { owner: owner, repo: segments[0], branch: "main" };
    }
    return DEFAULT_REPO;
  }

  function isLocalDevHost() {
    var host = (location.hostname || "").toLowerCase();
    return location.protocol !== "file:" && (
      host === "localhost" || host === "127.0.0.1" || host === "::1" ||
      /^192\.168\./.test(host) || /^10\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function renderBootStatus(message, isError) {
    var app = document.getElementById("app");
    if (!app) return;
    app.innerHTML =
      '<div style="font:14px/1.6 system-ui,Microsoft YaHei,sans-serif;max-width:540px;margin:40px auto;padding:20px 24px;border-radius:12px;background:' +
      (isError ? "#fef2f2;border:1px solid #fecaca;color:#991b1b" : "#f8fafc;border:1px solid #e2e8f0;color:#334155") +
      '"><div style="font-weight:600;margin-bottom:6px">' +
      (isError ? "⚠️ 工作台加载异常" : "⚡ 正在加载 Web Bridge 工作台...") +
      '</div><div style="font-size:13px;word-break:break-all">' + escapeHtml(message) + "</div></div>";
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer;
    var requestOptions = Object.assign({}, options || {});
    if (controller) requestOptions.signal = controller.signal;
    var request = fetch(url, requestOptions);
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        if (controller) controller.abort();
        reject(new Error("请求超时: " + url));
      }, timeoutMs || 4000);
    });
    return Promise.race([request, timeout]).finally(function () { clearTimeout(timer); });
  }

  async function resolveLatestCommitSha(coords, forceFresh) {
    var seeded = window.__WEB_BRIDGE_BOOT_REF__;
    if (!forceFresh && seeded && /^[0-9a-f]{40}$/i.test(seeded)) return seeded;

    // The legacy shim already tried GitHub API. Do not issue the same request twice
    // during startup. A user-triggered force refresh is allowed to query again.
    if (!forceFresh && window.__WEB_BRIDGE_SHA_ATTEMPTED__) return null;

    if (!forceFresh) {
      try {
        var cached = JSON.parse(sessionStorage.getItem(SHA_CACHE_KEY) || "null");
        if (cached && /^[0-9a-f]{40}$/i.test(cached.sha) && Date.now() - cached.ts < SHA_TTL_MS) {
          return cached.sha;
        }
      } catch (_) {}
    }

    var apiUrl = "https://api.github.com/repos/" + encodeURIComponent(coords.owner) + "/" +
      encodeURIComponent(coords.repo) + "/commits/" + encodeURIComponent(coords.branch || "main");
    var response = await fetchWithTimeout(apiUrl, {
      headers: { Accept: "application/vnd.github.sha" },
      cache: "no-store"
    }, 4500);
    if (!response.ok) throw new Error("GitHub API HTTP " + response.status);
    var sha = (await response.text()).trim();
    if (!/^[0-9a-f]{40}$/i.test(sha)) throw new Error("GitHub API 返回的 SHA 格式无效");
    try { sessionStorage.setItem(SHA_CACHE_KEY, JSON.stringify({ sha: sha, ts: Date.now() })); } catch (_) {}
    return sha;
  }

  function getBootAssetRoot() {
    if (window.__WEB_BRIDGE_BOOT_BASE__) return window.__WEB_BRIDGE_BOOT_BASE__;
    if (BOOT_SCRIPT_URL) {
      try {
        var scriptUrl = new URL(BOOT_SCRIPT_URL);
        var marker = "/src/boot.js";
        if (scriptUrl.pathname.endsWith(marker)) {
          return scriptUrl.href.slice(0, -marker.length) + "/";
        }
      } catch (_) {}
    }
    return null;
  }

  function uniqueRoots(roots) {
    var seen = new Set();
    return roots.filter(function (root) {
      if (!root || seen.has(root)) return false;
      seen.add(root);
      return true;
    });
  }

  function makeCdnRoots(coords, ref, preferredRoot) {
    var suffix = "/gh/" + coords.owner + "/" + coords.repo + "@" + ref + "/";
    var roots = [];
    if (preferredRoot) roots.push(preferredRoot);
    CDN_MIRRORS.forEach(function (origin) { roots.push(origin + suffix); });
    return uniqueRoots(roots);
  }

  function loadStylesheet(root, cacheToken, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var link = document.createElement("link");
      var timer = setTimeout(function () {
        cleanup();
        reject(new Error("CSS 加载超时: " + link.href));
      }, timeoutMs || 7000);
      function cleanup() {
        clearTimeout(timer);
        link.onload = null;
        link.onerror = null;
      }
      link.id = "wb-v2-style-attempt";
      link.rel = "stylesheet";
      link.href = root + "styles/workbench.css" + (cacheToken ? "?v=" + encodeURIComponent(cacheToken) : "");
      link.onload = function () { cleanup(); resolve(link); };
      link.onerror = function () {
        var failedUrl = link.href;
        cleanup();
        link.remove();
        reject(new Error("CSS 加载失败: " + failedUrl));
      };
      document.head.appendChild(link);
    });
  }

  function loadModule(root, cacheToken, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      var timer = setTimeout(function () {
        cleanup();
        script.remove();
        reject(new Error("主模块加载超时: " + script.src));
      }, timeoutMs || 12000);
      function cleanup() {
        clearTimeout(timer);
        script.onload = null;
        script.onerror = null;
      }
      script.type = "module";
      script.crossOrigin = "anonymous";
      script.src = root + "src/main.js" + (cacheToken ? "?v=" + encodeURIComponent(cacheToken) : "");
      script.onload = function () { cleanup(); resolve(script); };
      script.onerror = function () {
        var failedUrl = script.src;
        cleanup();
        script.remove();
        reject(new Error("主模块加载失败: " + failedUrl));
      };
      document.head.appendChild(script);
    });
  }

  async function tryLoadRoot(root, cacheToken) {
    var previous = document.getElementById("wb-v2-style");
    if (previous) previous.remove();
    var oldAttempt = document.getElementById("wb-v2-style-attempt");
    if (oldAttempt) oldAttempt.remove();

    var link = await loadStylesheet(root, cacheToken, 7000);
    link.id = "wb-v2-style";
    try {
      await loadModule(root, cacheToken, 12000);
      return true;
    } catch (error) {
      link.remove();
      throw error;
    }
  }


  function makeRuntime(coords, details) {
    var runtime = Object.assign({ coords: coords }, details);
    runtime.resolveLatestCommitSha = function () {
      if (runtime.mode === "local") return Promise.resolve(null);
      return resolveLatestCommitSha(coords, true);
    };
    runtime.resolveLatestAssetRoot = function (sha) {
      if (runtime.mode === "local" || runtime.mode === "gh-pages") return runtime.baseRoot;
      var origin = runtime.cdnOrigin || "https://cdn.jsdelivr.net";
      return origin + "/gh/" + coords.owner + "/" + coords.repo + "@" + sha + "/";
    };
    runtime.forceUpdateApp = function () {
      try { sessionStorage.removeItem(SHA_CACHE_KEY); } catch (_) {}
      var url = new URL(location.href);
      url.searchParams.set("refresh", "1");
      url.searchParams.set("_v", String(Date.now()));
      location.replace(url.toString());
    };
    window.__WEB_BRIDGE_RUNTIME__ = runtime;
    return runtime;
  }

  async function startBoot() {
    var coords = detectRepoCoords();
    var params = new URLSearchParams(location.search);
    var forceFresh = params.get("refresh") === "1";

    if (location.protocol === "file:") {
      renderBootStatus("请通过本地静态 HTTP 服务打开 index.html，不要直接使用 file://。", true);
      return;
    }

    if (isLocalDevHost() && params.get("source") !== "cdn") {
      var localRoot = BOOT_SCRIPT_URL ? new URL("../", BOOT_SCRIPT_URL).href : new URL("./", location.href).href;
      var runtime = makeRuntime(coords, {
        mode: "local",
        sha: "local-dev",
        shortSha: "LOCAL",
        sourceLabel: "本地开发 · 直连",
        baseRoot: localRoot,
        cdnOrigin: null
      });
      try {
        await tryLoadRoot(localRoot, "dev-" + Date.now());
      } catch (error) {
        renderBootStatus("本地资源加载失败。请确认静态服务根目录正确，并可读取 src/ 与 styles/。详情: " + error.message, true);
      }
      return;
    }

    renderBootStatus("正在解析仓库版本并加载工作台...", false);
    var sha = null;
    try { sha = await resolveLatestCommitSha(coords, forceFresh); } catch (_) {}
    var ref = sha || window.__WEB_BRIDGE_BOOT_REF__ || coords.branch || "main";
    var preferredRoot = getBootAssetRoot();
    var isGitHubPages = (location.hostname || "").toLowerCase().endsWith(".github.io");
    var ghPagesRoot = isGitHubPages ? new URL("./", location.href).href : null;
    if (ghPagesRoot && preferredRoot === ghPagesRoot) preferredRoot = null;
    var roots = [];

    // The page itself remains top-level on GitHub Pages. Load immutable SHA-pinned
    // assets from CDN first, then fall back to same-origin Pages assets.
    roots = roots.concat(makeCdnRoots(coords, ref, preferredRoot));
    if (ghPagesRoot) roots.push(ghPagesRoot);
    roots = uniqueRoots(roots);

    var errors = [];
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      var isPagesRoot = Boolean(ghPagesRoot && root === ghPagesRoot);
      var sourceLabel = isPagesRoot ? "GitHub Pages 同源" : new URL(root).hostname;
      var runtime = makeRuntime(coords, {
        mode: isPagesRoot ? "gh-pages" : "cdn",
        sha: sha || ref,
        shortSha: sha ? sha.slice(0, 7) : "@" + ref,
        sourceLabel: sourceLabel + " · " + (sha ? "@" + sha.slice(0, 7) : "@" + ref),
        baseRoot: root,
        cdnOrigin: isPagesRoot ? null : new URL(root).origin
      });

      renderBootStatus("正在尝试资源源 " + (i + 1) + "/" + roots.length + "：" + sourceLabel, false);
      try {
        // Runtime must be installed before main.js executes.
        await tryLoadRoot(root, sha || ref);
        return runtime;
      } catch (error) {
        errors.push(error && error.message ? error.message : String(error));
      }
    }

    renderBootStatus(
      "所有可用资源源均加载失败。请检查 GitHub Pages 部署状态和网络连接。\n" + errors.join("\n"),
      true
    );
  }

  startBoot().catch(function (error) {
    renderBootStatus(error && error.message ? error.message : String(error), true);
  });
})();
