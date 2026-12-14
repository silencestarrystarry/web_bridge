/**
 * Permanent compatibility shim for the existing Web Maker URL / short link.
 * Keep this file path stable. It resolves one immutable commit SHA, then loads
 * the v2 bootstrap from that exact revision through jsDelivr mirrors.
 */
(function () {
  "use strict";

  var OWNER = "silencestarrystarry";
  var REPO = "web_bridge";
  var BRANCH = "main";
  var MIRRORS = [
    "https://testingcf.jsdelivr.net",
    "https://fastly.jsdelivr.net",
    "https://cdn.jsdelivr.net",
    "https://gcore.jsdelivr.net"
  ];
  var app = document.getElementById("app") || document.body;

  function showError(message) {
    if (app) app.textContent = message;
  }

  function loadBoot(ref, mirrorIndex) {
    if (mirrorIndex >= MIRRORS.length) {
      showError("新版启动器加载失败。请检查 CDN 网络，或使用 GitHub Pages 独立入口。");
      return;
    }

    var root = MIRRORS[mirrorIndex] + "/gh/" + OWNER + "/" + REPO + "@" + ref + "/";
    window.__WEB_BRIDGE_BOOT_REF__ = ref;
    window.__WEB_BRIDGE_BOOT_BASE__ = root;
    window.__WEB_BRIDGE_SHA_ATTEMPTED__ = true;

    var script = document.createElement("script");
    script.src = root + "src/boot.js";
    script.onerror = function () {
      script.remove();
      loadBoot(ref, mirrorIndex + 1);
    };
    document.head.appendChild(script);
  }

  function resolveSha() {
    return new Promise(function (resolve, reject) {
      var controller = typeof AbortController === "function" ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (controller) controller.abort();
        reject(new Error("GitHub API timeout"));
      }, 4500);
      var options = {
        headers: { Accept: "application/vnd.github.sha" },
        cache: "no-store"
      };
      if (controller) options.signal = controller.signal;

      Promise.resolve()
        .then(function () {
          return fetch("https://api.github.com/repos/" + OWNER + "/" + REPO + "/commits/" + BRANCH, options);
        })
        .then(function (response) {
          if (!response.ok) throw new Error("GitHub API HTTP " + response.status);
          return response.text();
        })
        .then(function (value) {
          var sha = String(value || "").trim();
          if (!/^[0-9a-f]{40}$/i.test(sha)) throw new Error("Invalid commit SHA");
          resolve(sha);
        })
        .catch(reject)
        .finally(function () { clearTimeout(timer); });
    });
  }

  resolveSha().then(
    function (sha) {
      loadBoot(sha, 0);
    },
    function () {
      // Last resort only. A branch URL may be cached by the CDN temporarily.
      loadBoot(BRANCH, 0);
    }
  );
})();
