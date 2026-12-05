(function () {
  "use strict";

  var root = document.getElementById("app") || document.body;
  root.innerHTML =
    '<style>' +
    'body{font:16px system-ui,"Microsoft YaHei",sans-serif;margin:16px;color:#222;background:#f6f8fb}' +
    '.wrap{max-width:760px;margin:auto;background:#fff;padding:16px;border:1px solid #e2e8f0;border-radius:12px}' +
    'h3{margin:0 0 14px}.muted{color:#64748b;font-size:13px}' +
    'input,textarea{box-sizing:border-box;width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:7px;font:14px Consolas,monospace}' +
    'textarea{min-height:120px;resize:vertical}.row{margin:12px 0}.presets{display:flex;gap:8px;flex-wrap:wrap;margin-top:7px}' +
    'button{padding:10px 18px;border:0;border-radius:7px;background:#2563eb;color:white;font-size:15px;cursor:pointer}' +
    'button.alt{background:#e2e8f0;color:#1e293b}button:disabled{opacity:.55;cursor:wait}' +
    'pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#111827;color:#a7f3d0;padding:12px;border-radius:8px;min-height:72px;max-height:55vh;overflow:auto}' +
    '</style>' +
    '<div class="wrap">' +
      '<h3>Local Exec Mini</h3>' +
      '<div class="row"><label for="bridge-host">本地接口地址</label>' +
      '<input id="bridge-host" value="" spellcheck="false">' +
      '<div class="presets"><button class="alt" id="bridge-local" type="button">本机浏览器 · 127.0.0.1</button>' +
      '<button class="alt" id="bridge-mumu" type="button">MuMu · 10.0.2.2</button></div>' +
      '<div class="muted">可直接修改主机、IP 或端口。接口路径固定为 /v1/taskmanager/exec。</div></div>' +
      '<div class="row"><label for="bridge-command">PowerShell 命令</label>' +
      '<textarea id="bridge-command" spellcheck="false">whoami</textarea></div>' +
      '<label class="muted"><input id="bridge-confirm" type="checkbox" style="width:auto;margin-right:6px">我确认执行上方 PowerShell 命令</label>' +
      '<button id="bridge-run" type="button">执行命令</button>' +
      '<pre id="bridge-output">Ready</pre>' +
      '<div class="muted">POST · text/plain · shell=ps · output=json</div>' +
    '</div>';

  var hostInput = document.getElementById("bridge-host");
  var commandInput = document.getElementById("bridge-command");
  var confirmInput = document.getElementById("bridge-confirm");
  // Default to the MuMu host alias for the current emulator test.
  // Desktop browsers can switch with the "本机浏览器" preset.
  hostInput.value = "http://10.0.2.2:59997";
  var runButton = document.getElementById("bridge-run");
  var output = document.getElementById("bridge-output");

  document.getElementById("bridge-local").onclick = function () {
    hostInput.value = "http://127.0.0.1:59997";
  };
  document.getElementById("bridge-mumu").onclick = function () {
    hostInput.value = "http://10.0.2.2:59997";
  };

  function getBaseUrl() {
    var value = hostInput.value.trim();
    if (!value) throw new Error("请填写本地接口地址");
    if (!/^https?:\/\//i.test(value)) value = "http://" + value;
    var parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("接口地址只支持 HTTP 或 HTTPS");
    }
    return parsed.origin;
  }

  runButton.onclick = async function () {
    var command = commandInput.value;
    if (!command.trim()) {
      output.textContent = "请输入命令";
      return;
    }
    if (!confirmInput.checked) {
      output.textContent = "请先勾选确认框，再执行命令。";
      return;
    }

    var base;
    try {
      base = getBaseUrl();
    } catch (error) {
      output.textContent = "地址错误：" + error.message;
      return;
    }

    runButton.disabled = true;
    output.textContent = "执行中...\n" + base;

    var targetHost = new URL(base).hostname.toLowerCase().replace("[", "").replace("]", "");
    var targetAddressSpace =
      targetHost === "localhost" || targetHost === "::1" || targetHost.split(".")[0] === "127"
        ? "loopback"
        : "local";
    var permissionName = targetAddressSpace === "loopback" ? "loopback-network" : "local-network";
    var pageOrigin = location.origin;
    var secureContext = window.isSecureContext;
    var policyState = "unknown";
    try {
      var policy = document.permissionsPolicy || document.featurePolicy;
      if (policy && typeof policy.allowsFeature === "function") {
        policyState = String(policy.allowsFeature(permissionName));
      }
    } catch (policyError) {}

    try {
      // Start fetch directly from the trusted click handler. Do not wait for
      // a permission query or a modal confirmation before requesting LNA.
      var request = fetch(base + "/v1/taskmanager/exec?shell=ps&output=json", {
        method: "POST",
        mode: "cors",
        targetAddressSpace: targetAddressSpace,
        headers: { "Content-Type": "text/plain" },
        body: command
      });
      var response = await request;
      var raw = await response.text();
      var data;
      try {
        data = JSON.parse(raw);
      } catch (parseError) {
        throw new Error("HTTP " + response.status + "，响应不是 JSON：\n" + raw);
      }
      output.textContent = "HTTP " + response.status + "\n" +
        (data.body == null ? "" : String(data.body)) +
        (data.ret ? "\n\nret: " + JSON.stringify(data.ret) : "");
      if (!response.ok) output.textContent = "HTTP 错误\n" + output.textContent;
    } catch (error) {
      output.textContent = "请求失败：" + error.name + "\n" + error.message +
        "\n\n页面 Origin: " + pageOrigin +
        "\nHTTPS 安全上下文: " + secureContext +
        "\n目标地址空间: " + targetAddressSpace +
        "\nPermissions-Policy(" + permissionName + "): " + policyState +
        "\n\n若浏览器提示本地网络访问权限，请允许；若策略为 false，需要 Web Maker 外层页面授权 iframe。";
    } finally {
      runButton.disabled = false;
    }
  };
}());