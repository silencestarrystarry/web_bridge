(function () {
  "use strict";
  var root = "https://testingcf.jsdelivr.net/gh/silencestarrystarry/web_bridge@workstation-rebuild/";
  var mirrors = [root, "https://fastly.jsdelivr.net/gh/silencestarrystarry/web_bridge@workstation-rebuild/"];
  var app = document.getElementById("app");
  if (!app) {
    app = document.createElement("div");
    app.id = "app";
    document.body.innerHTML = "";
    document.body.appendChild(app);
  }
  app.innerHTML = '<div class="boot-screen"><div class="boot-mark">WB</div><div class="boot-title">Web Bridge</div><div class="boot-sub">正在加载工作站…</div></div>';
  function loadAsset(index) {
    if (index >= mirrors.length) {
      app.innerHTML = '<div style="padding:24px;font:14px system-ui;color:#b42318">Web Bridge 资源加载失败。请检查 CDN 网络后刷新。</div>';
      return;
    }
    var base = mirrors[index];
    var css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = base + "web/app.css";
    css.onerror = function () { loadAsset(index + 1); };
    css.onload = function () {
      var script = document.createElement("script");
      script.src = base + "web/app.js";
      script.onerror = function () { loadAsset(index + 1); };
      document.head.appendChild(script);
    };
    document.head.appendChild(css);
  }
  loadAsset(0);
})();