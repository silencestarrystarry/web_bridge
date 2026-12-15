/* Browser-first entry. No service probes, remote configuration or full runtime imports. */
(function () {
  "use strict";
  var app = document.getElementById("app");
  if (!app) { app = document.createElement("div"); app.id = "app"; document.body.appendChild(app); }
  var script = document.currentScript;
  var root = new URL("../", script && script.src ? script.src : location.href).href;
  window.__WB_MINI_ROOT__ = root;
  var mini = document.createElement("script");
  mini.src = new URL("src/mini.js", root).href;
  mini.onload = function () {};
  mini.onerror = function () {
    app.textContent = "Mini 加载失败。请检查静态资源是否可访问，或使用已保存的离线版本。";
  };
  document.head.appendChild(mini);
})();
