// Only local, fixed assets are executable. An unavailable service never blocks Mini.
(function () {
  "use strict";
  const root = new URL("../", document.currentScript.src);
  const version = new URL(document.currentScript.src).searchParams.get("v") || "5.1.0";
  const asset = path => new URL(path+"?v="+encodeURIComponent(version),root).href;
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = asset("styles/workbench.css");
  document.head.appendChild(css);
  const app = document.getElementById("app") || document.body.appendChild(document.createElement("div"));
  app.id = "app";
  const files = [
    "src/mini.js", "src/icons.js", "src/bridge.js", "src/shell.js",
    "src/http.js", "src/tools.js", "src/analysis.js", "src/reports.js", "src/audit.js",
    "src/terminal.js", "src/workspace.js", "src/catalog.js", "src/dock.js", "src/commands.js", "src/service.js"
  ];
  for (const file of files) {
    const script = document.createElement("script");
    script.async = false;
    script.src = asset(file);
    script.onerror = () => { app.textContent = "无法载入 " + file + "，请检查文件是否完整。"; };
    document.head.appendChild(script);
  }
})();
