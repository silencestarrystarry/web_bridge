(function () {
  "use strict";
  var $ = function (selector, root) { return (root || document).querySelector(selector); };
  var app = $("#app");
  var savedBaseUrl = localStorage.getItem("wb.baseUrl") || "";
  var isAndroidBrowser = /Android/i.test(navigator.userAgent || "");
  var agentOrigin = location.protocol === "http:" && location.port === "18999" ? location.origin : "";
  var defaultBaseUrl = agentOrigin || (isAndroidBrowser ? "http://10.0.2.2:18999" : "http://127.0.0.1:18999");
  var savedLocalhost = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(savedBaseUrl);
  var savedLegacyTaskManager = /:59997(?:[/?#]|$)/.test(savedBaseUrl);
  var initialBaseUrl = agentOrigin || (!savedBaseUrl || savedLegacyTaskManager || (isAndroidBrowser && savedLocalhost) ? defaultBaseUrl : savedBaseUrl);
  if (initialBaseUrl !== savedBaseUrl) {
    try { localStorage.setItem("wb.baseUrl", initialBaseUrl); } catch (_) {}
  }
  function loadDeviceKeys() {
    try {
      var items = JSON.parse(localStorage.getItem("wb.deviceKeys.v2") || "[]");
      return Array.isArray(items) ? items.filter(function (item) {
        return item && /^[0-9a-f]{24}$/.test(item.id || "") && item.publicKey;
      }) : [];
    } catch (_) { return []; }
  }
  function saveDeviceKeys() { localStorage.setItem("wb.deviceKeys.v2", JSON.stringify(state.deviceKeys)); }
  function activeDeviceKey() {
    return state.deviceKeys.find(function (item) { return item.id === state.activeKeyId && item.privateKey; }) ||
      state.deviceKeys.find(function (item) { return !!item.privateKey; }) || null;
  }
  function selectDeviceKey(keyId) {
    state.activeKeyId = keyId;
    localStorage.setItem("wb.activeKeyId", keyId);
  }
  function consumePrivateKeyFragment() {
    var match = /^#wb-key=([A-Za-z0-9_-]{43})$/.exec(location.hash);
    if (!match) return false;
    try { history.replaceState(null, "", location.pathname + location.search); } catch (_) {}
    var privateKey = match[1], publicKey = WBAuth.publicFromPrivate(privateKey);
    var parsed = WBAuth.parsePublicKey(publicKey);
    var existing = state.deviceKeys.find(function (item) { return item.id === parsed.id; });
    if (existing) {
      existing.privateKey = privateKey;
      if (!existing.label) existing.label = "导入的浏览器";
    } else {
      state.deviceKeys.push({
        id:parsed.id, label:"导入的浏览器", publicKey:parsed.publicKey,
        privateKey:privateKey, fingerprint:parsed.fingerprint, createdAt:Date.now()
      });
    }
    saveDeviceKeys();
    selectDeviceKey(parsed.id);
    toast("浏览器私钥已导入本地存储；URL 片段已清除");
    return true;
  }
  var state = {
    baseUrl: initialBaseUrl, deviceKeys: loadDeviceKeys(),
    activeKeyId: localStorage.getItem("wb.activeKeyId") || "",
    serverClockOffsetMs: 0, serverInstanceId: "", serverKeys: null,
    tmBaseUrl: localStorage.getItem("wb.tmBaseUrl") || "http://127.0.0.1:59997",
    shell: "ps", cwd: "", active: "commands", selected: "identity", category: "全部",
    search: "", taskId: "", taskSeq: 0, taskRunning: false, taskPoll: false,
    filePath: "", system: null, health: null, apps: null, processMode: false,
    deployCommand: "", deployBaseUrl: initialBaseUrl, editingKeyId: ""
  };
  try { localStorage.removeItem("wb.token"); } catch (_) {}
  function copyText(value, label) {
    var text = String(value || "");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast((label || "内容") + "已复制");
      }).catch(function () { window.prompt("复制以下内容", text); });
    } else window.prompt("复制以下内容", text);
  }
  function makeDeviceKey(label) {
    var pair = WBAuth.generateKeyPair();
    var item = {
      id:pair.keyId, label:String(label || "此浏览器").slice(0,48),
      publicKey:pair.publicKey, privateKey:pair.privateKey,
      fingerprint:pair.fingerprint, createdAt:Date.now()
    };
    var oldIndex = state.deviceKeys.findIndex(function (entry) { return entry.id === item.id; });
    if (oldIndex >= 0) state.deviceKeys[oldIndex] = item;
    else state.deviceKeys.push(item);
    saveDeviceKeys();
    selectDeviceKey(item.id);
    return item;
  }
  var templates = [
    {id:"identity",category:"基础",icon:"◉",name:"身份与主机",desc:"确认当前执行用户、主机名与 PowerShell 版本",shell:"ps",params:[],command:"whoami; hostname; $PSVersionTable.PSVersion.ToString()"},
    {id:"sysinfo",category:"系统",icon:"▦",name:"系统概况",desc:"操作系统版本、架构、内存与启动时间",shell:"ps",params:[],command:"Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,OSArchitecture,TotalVisibleMemorySize,LastBootUpTime | Format-List"},
    {id:"network",category:"网络",icon:"⌁",name:"网络配置",desc:"网卡、IP 地址、网关和 DNS",shell:"ps",params:[],command:"Get-NetIPConfiguration | Format-List InterfaceAlias,IPv4Address,IPv4DefaultGateway,DNSServer"},
    {id:"ports",category:"网络",icon:"⇄",name:"监听端口",desc:"查看本机 TCP 监听端口及进程 PID",shell:"ps",params:[],command:"Get-NetTCPConnection -State Listen | Sort-Object LocalPort | Select-Object LocalAddress,LocalPort,OwningProcess | Format-Table -AutoSize"},
    {id:"processes",category:"进程",icon:"▤",name:"进程概览",desc:"按内存占用查看前 30 个进程",shell:"ps",params:[],command:"Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 30 Id,ProcessName,@{N='MemMB';E={[math]::Round($_.WorkingSet64/1MB,1)}} | Format-Table -AutoSize"},
    {id:"disk",category:"文件",icon:"▣",name:"磁盘空间",desc:"查看文件系统磁盘容量与可用空间",shell:"ps",params:[],command:"Get-PSDrive -PSProvider FileSystem | Select-Object Name,Root,@{N='UsedGB';E={[math]::Round($_.Used/1GB,2)}},@{N='FreeGB';E={[math]::Round($_.Free/1GB,2)}} | Format-Table -AutoSize"},
    {id:"python",category:"开发",icon:"⌘",name:"Python 环境",desc:"定位 Python 解释器并显示版本",shell:"ps",params:[],command:"Get-Command python,python3 -ErrorAction SilentlyContinue | Select-Object Name,Source; python --version"},
    {id:"listdir",category:"文件",icon:"▱",name:"列出目录",desc:"查看指定目录内容",shell:"ps",params:[{key:"path",label:"目录路径",value:"$HOME"}],build:function(v){return "Get-ChildItem -LiteralPath "+psq(v.path)+" -Force | Select-Object Mode,Length,LastWriteTime,Name | Format-Table -AutoSize";}},
    {id:"findfile",category:"文件",icon:"⌕",name:"搜索文件",desc:"按文件名关键字搜索指定目录（限制深度）",shell:"ps",params:[{key:"root",label:"搜索目录",value:"$HOME\\Downloads"},{key:"name",label:"文件名包含",value:"*.zip"}],build:function(v){return "Get-ChildItem -LiteralPath "+psq(v.root)+" -Filter "+psq(v.name)+" -File -Recurse -ErrorAction SilentlyContinue | Select-Object -First 100 FullName,Length | Format-Table -AutoSize";}},
    {id:"pythonserve",category:"开发",icon:"⌁",name:"检查本地端口",desc:"快速检测 Web Bridge 服务端口",shell:"ps",params:[{key:"port",label:"端口",value:"18999"}],build:function(v){return "Test-NetConnection 127.0.0.1 -Port "+String(Number(v.port)||18999)+" | Format-List ComputerName,RemotePort,TcpTestSucceeded";}}
  ];
  function psq(value) { return "'" + String(value == null ? "" : value).replace(/'/g, "''") + "'"; }
  function esc(value) { return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) { return ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]; }); }
  function toast(message) {
    var old = $(".toast"); if (old) old.remove();
    var node = document.createElement("div"); node.className = "toast"; node.textContent = message;
    document.body.appendChild(node); setTimeout(function () { node.remove(); }, 2600);
  }
  function url(path) { return state.baseUrl.replace(/\/+$/, "") + path; }
  function connectionErrorMessage(error) {
    var message = error && error.message ? error.message : String(error || "未知错误");
    if (error && error.name === "AbortError") {
      return "连接超时：" + state.baseUrl + "。请确认服务端已启动并监听 18999。";
    }
    if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(message)) {
      var hint = /Android/i.test(navigator.userAgent || "")
        ? "若当前在 MuMu 中，请使用 http://10.0.2.2:18999，或直接在模拟器打开该地址。"
        : "请确认服务端已启动并监听 18999；若从 GitHub Pages 访问本机服务，请检查浏览器的本地网络访问权限。";
      return "无法访问 " + state.baseUrl + "。" + hint;
    }
    return message;
  }
  async function signedFetch(path, options) {
    options = Object.assign({}, options || {});
    var method = String(options.method || "GET").toUpperCase();
    var headers = Object.assign({}, options.headers || {});
    var bodyText = "";
    if (options.body !== undefined && options.body !== null) {
      bodyText = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
      options.body = bodyText;
      if (!headers["Content-Type"]) headers["Content-Type"] = "application/json";
    }
    if (!(method === "GET" && path === "/api/v1/health")) {
      var key = activeDeviceKey();
      if (!key) throw new Error("当前浏览器没有私钥，请先在「部署与授权」生成或导入设备密钥");
      if (!state.serverInstanceId) await probe();
      var instanceId = state.serverInstanceId;
      var timestamp = String(Math.floor(Date.now() + state.serverClockOffsetMs));
      var nonce = WBAuth.randomHex(16);
      var bodyHash = WBAuth.sha256Hex(bodyText);
      var canonical = "WB-REQUEST-V1\n" + instanceId + "\n" + key.id + "\n" + method + "\n" + path +
        "\n" + timestamp + "\n" + nonce + "\n" + bodyHash;
      headers["X-WB-Server-Instance"] = instanceId;
      headers["X-WB-Key-Id"] = key.id;
      headers["X-WB-Timestamp"] = timestamp;
      headers["X-WB-Nonce"] = nonce;
      headers["X-WB-Signature"] = await WBAuth.sign(key.privateKey, canonical);
    }
    options.headers = headers;
    return fetch(url(path), options);
  }
  async function api(path, options) {
    options = options || {};
    async function readResponse(response) {
      var type = response.headers.get("content-type") || "";
      return type.indexOf("application/json") >= 0 ? await response.json() : await response.text();
    }
    var response = await signedFetch(path, options);
    var data = await readResponse(response);
    if (response.status === 409 && String(options.method || "GET").toUpperCase() === "GET" &&
        data && /server instance changed/.test(data.error || "")) {
      await probe();
      response = await signedFetch(path, options);
      data = await readResponse(response);
    }
    if (!response.ok || (data && data.ok === false)) throw new Error((data && data.error) || ("HTTP " + response.status));
    return data;
  }
  function timeoutSignal(ms) {
    if (typeof AbortController === "undefined") return undefined;
    var controller = new AbortController();
    setTimeout(function () { controller.abort(); }, ms);
    return controller.signal;
  }
  async function probe() {
    try {
      var data = await api("/api/v1/health", {signal:timeoutSignal(2500)});
      if (data.authMode !== "ssh-p256-ecdsa-sha256" || !data.instanceId) {
        state.serverInstanceId = "";
        state.health = null;
        var oldVersion = data.version ? (" v" + data.version) : "";
        var oldMode = data.authMode || "未声明";
        throw new Error("检测到不兼容的旧版服务端" + oldVersion + "（认证模式：" + oldMode +
          "）。当前页面要求 SSH 公钥认证版本。请停止旧服务并重新部署。");
      }
      state.health = data;
      if (data.serverTimeMs) state.serverClockOffsetMs = data.serverTimeMs - Date.now();
      state.serverInstanceId = data.instanceId;
      return data;
    } catch (error) { state.health = null; throw error; }
  }
  function setConnected(health) {
    var dot = $(".connection .dot"), label = $(".connection span:last-child");
    if (dot) dot.className = "dot " + (health ? "online" : "offline");
    if (label) label.textContent = health ? ("已连接 · v" + health.version) : "未连接";
  }
  function frame() {
    app.innerHTML =
      '<div class="app-shell">' +
        '<header class="topbar">' +
          '<div class="brand"><div class="brand-mark">WB</div><div><div class="brand-name">Web Bridge</div><div class="brand-sub">LIGHTWEIGHT WORKSTATION</div></div></div>' +
          '<div class="top-center"><span>工作站</span><span>›</span><span class="crumb" id="crumb">命令中心</span></div>' +
          '<div class="top-actions"><div class="connection"><i class="dot offline"></i><span>检测连接中</span></div><button class="icon-btn mobile-terminal-btn" id="mobile-terminal" title="切换终端">&gt;_</button><button class="icon-btn" id="refresh" title="刷新状态">↻</button><button class="icon-btn" id="settings-top">⚙</button></div>' +
        '</header>' +
        '<div class="workspace" id="workspace">' +
          '<nav class="rail">' +
            '<button class="rail-btn" data-nav="home"><span class="glyph">⌂</span>概览</button>' +
            '<button class="rail-btn active" data-nav="commands"><span class="glyph">⌘</span>命令</button>' +
            '<button class="rail-btn" data-nav="files"><span class="glyph">▤</span>文件</button>' +
            '<button class="rail-btn" data-nav="apps"><span class="glyph">▦</span>应用</button>' +
            '<button class="rail-btn" data-nav="browser"><span class="glyph">◎</span>浏览器</button>' +
            '<button class="rail-btn" data-nav="taskmanager"><span class="glyph">↗</span>59997</button>' +
            '<button class="rail-btn" data-nav="deploy"><span class="glyph">⌑</span>部署</button>' +
            '<div class="rail-spacer"></div><button class="rail-btn" data-nav="settings"><span class="glyph">⚙</span>设置</button>' +
          '</nav>' +
          '<main class="workarea" id="workarea">' +
            '<section class="workspace-pane"><div id="pane"></div></section>' +
            '<aside class="terminal">' +
              '<div class="term-head"><div class="term-title"><span class="term-lights"><i></i><i></i><i></i></span> Terminal</div><div class="term-tools"><button id="term-clear">清屏</button><button id="term-copy">复制</button><button id="term-stop">中止</button></div></div>' +
              '<div class="term-context" id="term-context">PowerShell · 等待连接</div>' +
              '<div class="term-output" id="term-output"><span class="muted">Web Bridge terminal ready.\n选择命令卡片，或直接输入命令。</span>\n</div>' +
              '<div class="term-input"><div class="term-row"><select class="term-select" id="shell"><option value="ps">PowerShell</option><option value="cmd">CMD</option><option value="sh">Shell</option></select><input class="term-cwd" id="cwd" placeholder="工作目录（留空使用 Home）"></div>' +
                '<textarea class="term-editor" id="command-input" spellcheck="false" placeholder="输入命令…（Ctrl + Enter 执行）"></textarea>' +
                '<div class="term-footer"><span>Ctrl + Enter 执行</span><button class="btn primary" id="execute">运行命令　↵</button></div></div>' +
            '</aside>' +
          '</main>' +
        '</div>' +
      '</div>';
    document.querySelectorAll("[data-nav]").forEach(function (button) {
      button.addEventListener("click", function () { navigate(button.getAttribute("data-nav")); });
    });
    $("#refresh").onclick = refreshStatus;
    $("#settings-top").onclick = function () { navigate("settings"); };
    $("#mobile-terminal").onclick = function () { var work = $("#workspace"); work.classList.toggle("show-terminal"); $("#mobile-terminal").textContent = work.classList.contains("show-terminal") ? "工作区" : ">_"; };
    $("#shell").value = state.shell;
    $("#shell").onchange = function () { state.shell = $("#shell").value; };
    $("#cwd").value = state.cwd;
    $("#cwd").onchange = function () { state.cwd = $("#cwd").value; };
    $("#execute").onclick = executeTerminal;
    $("#command-input").addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); executeTerminal(); }
    });
    $("#term-clear").onclick = function () { $("#term-output").textContent = ""; };
    $("#term-copy").onclick = function () {
      if (navigator.clipboard) navigator.clipboard.writeText($("#term-output").textContent).then(function () { toast("终端输出已复制"); }).catch(function () { toast("剪贴板不可用"); });
    };
    $("#term-stop").onclick = cancelTask;
    navigate(state.active);
  }
  function navigate(page) {
    state.active = page;
    $("#workspace").classList.remove("show-terminal");
    $("#mobile-terminal").textContent = ">_";
    document.querySelectorAll(".rail-btn").forEach(function (button) {
      button.classList.toggle("active", button.getAttribute("data-nav") === page);
    });
    var names = {home:"工作站概览",commands:"命令中心",files:"文件管理器",apps:"应用与进程",browser:"浏览器",taskmanager:"TaskManager 兼容窗口",deploy:"部署与授权",settings:"连接设置"};
    $("#crumb").textContent = names[page] || "工作站";
    if (page === "home") renderHome();
    else if (page === "commands") renderCommands();
    else if (page === "files") renderFiles();
    else if (page === "apps") renderApps();
    else if (page === "browser") renderBrowser();
    else if (page === "taskmanager") renderTaskManager();
    else if (page === "deploy") renderDeployment();
    else renderSettings();
  }
  function paneHead(title, sub, actions) {
    return '<div class="pane-head"><div><div class="pane-title">' + title + '</div><div class="pane-sub">' + sub + '</div></div><div class="pane-actions">' + (actions || "") + '</div></div>';
  }
  function renderHome() {
    $("#pane").innerHTML = paneHead("工作站概览", "独立后端 · 文件、程序与命令统一入口", '<button class="btn" id="home-refresh">刷新</button>') +
      '<div class="pane-body"><div class="stats"><div class="stat"><div class="stat-label">后端版本</div><div class="stat-value">' + (state.health ? esc(state.health.version) : "—") + '</div><div class="stat-note">Native Agent</div></div><div class="stat"><div class="stat-label">运行状态</div><div class="stat-value">' + (state.health ? "在线" : "离线") + '</div><div class="stat-note">' + (state.health ? "API 正常响应" : "请先连接服务端") + '</div></div><div class="stat"><div class="stat-label">主机</div><div class="stat-value" style="font-size:15px">' + (state.system ? esc(state.system.hostname) : "—") + '</div><div class="stat-note">' + (state.system ? esc(state.system.username) : "等待信息") + '</div></div></div>' +
      '<div class="quick-grid"><div class="quick-card" data-go="commands"><div class="quick-glyph">⌘</div><div class="quick-title">命令中心</div><div class="quick-note">选择模板并在常驻终端执行</div></div><div class="quick-card" data-go="files"><div class="quick-glyph">▤</div><div class="quick-title">文件管理器</div><div class="quick-note">浏览、编辑、上传和下载文件</div></div><div class="quick-card" data-go="apps"><div class="quick-glyph">▦</div><div class="quick-title">应用管理</div><div class="quick-note">直接启动程序，不依赖 Explorer</div></div><div class="quick-card" data-go="browser"><div class="quick-glyph">◎</div><div class="quick-title">浏览器</div><div class="quick-note">内嵌预览或新标签打开网址</div></div></div>' +
      '<div style="margin-top:22px;font-size:12px;font-weight:700">连接信息</div><div class="help" style="margin-top:7px">API：' + esc(state.baseUrl) + '<br>能力：' + (state.health ? esc(state.health.capabilities.join(" · ")) : "尚未读取") + '</div></div>';
    $("#home-refresh").onclick = refreshStatus;
    document.querySelectorAll("[data-go]").forEach(function (el) { el.onclick = function () { navigate(el.getAttribute("data-go")); }; });
  }
  function templateValues(template) {
    var values = {};
    (template.params || []).forEach(function (p) { values[p.key] = p.value; });
    return values;
  }
  function renderCommands() {
    var categories = ["全部", "基础", "系统", "网络", "进程", "文件", "开发"];
    var visible = templates.filter(function (t) {
      return (state.category === "全部" || t.category === state.category) &&
        (!state.search || (t.name + t.desc + t.category).toLowerCase().indexOf(state.search.toLowerCase()) >= 0);
    });
    var selected = templates.find(function (t) { return t.id === state.selected; }) || templates[0];
    var list = '<div class="command-list"><div class="command-list-head"><input class="search" id="command-search" placeholder="搜索命令模板…" value="' + esc(state.search) + '"><div class="category-row">' +
      categories.map(function (c) { return '<button class="chip ' + (state.category === c ? "active" : "") + '" data-category="' + c + '">' + c + '</button>'; }).join("") +
      '</div></div><div class="command-scroll">';
    list += visible.map(function (t) {
      return '<div class="command-card ' + (t.id === selected.id ? "active" : "") + '" data-template="' + t.id + '"><div class="command-icon">' + t.icon + '</div><div><div class="command-name">' + esc(t.name) + '</div><div class="command-desc">' + esc(t.desc) + '</div></div></div>';
    }).join("");
    list += '</div></div>';
    var fields = (selected.params || []).map(function (p) {
      return '<div class="param"><label class="label">' + esc(p.label) + '</label><input class="field" data-param="' + p.key + '" value="' + esc(p.value) + '"></div>';
    }).join("");
    var command = selected.build ? selected.build(templateValues(selected)) : selected.command;
    $("#pane").innerHTML = paneHead("命令中心", "模板可选、参数可调；执行结果固定显示在右侧终端", '<span class="help">共 ' + templates.length + ' 个模板</span>') +
      '<div class="pane-body"><div class="command-layout"><div>' + list + '</div><div class="command-detail"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px"><div><h3>' + esc(selected.name) + '</h3><p>' + esc(selected.desc) + '</p></div><span class="chip">' + esc(selected.category) + '</span></div>' +
      fields + '<div class="label" style="margin-top:18px">命令预览</div><pre class="code-preview" id="command-preview">' + esc(command) + '</pre><div style="display:flex;gap:8px;margin-top:14px"><button class="btn" id="fill-command">填入终端</button><button class="btn primary" id="run-template">执行命令</button></div></div></div></div>';
    $("#command-search").oninput = function () {
      state.search = this.value; renderCommands();
      var el = $("#command-search"); el.focus(); el.setSelectionRange(el.value.length, el.value.length);
    };
    document.querySelectorAll("[data-category]").forEach(function (el) {
      el.onclick = function () { state.category = el.getAttribute("data-category"); renderCommands(); };
    });
    document.querySelectorAll("[data-template]").forEach(function (el) {
      el.onclick = function () { state.selected = el.getAttribute("data-template"); renderCommands(); };
    });
    function currentCommand() {
      var values = {};
      document.querySelectorAll("[data-param]").forEach(function (el) { values[el.getAttribute("data-param")] = el.value; });
      return selected.build ? selected.build(values) : selected.command;
    }
    document.querySelectorAll("[data-param]").forEach(function (el) {
      el.oninput = function () { $("#command-preview").textContent = currentCommand(); };
    });
    $("#fill-command").onclick = function () {
      $("#command-input").value = currentCommand(); $("#shell").value = selected.shell; state.shell = selected.shell; $("#command-input").focus();
    };
    $("#run-template").onclick = function () {
      $("#command-input").value = currentCommand(); $("#shell").value = selected.shell; state.shell = selected.shell; executeTerminal();
    };
  }
  async function renderFiles() {
    $("#pane").innerHTML = paneHead("文件管理器", "独立文件浏览与文本编辑，不调用系统 Explorer",
      '<button class="btn" id="file-up">上级</button><button class="btn" id="file-refresh">刷新</button><button class="btn" id="file-new">新建</button><button class="btn primary" id="file-upload">上传</button>') +
      '<div class="pane-body"><div class="file-toolbar"><input class="field file-path" id="file-path" placeholder="输入目录路径"><button class="btn" id="file-go">打开</button></div><div id="file-bookmarks" class="category-row" style="margin-bottom:12px"></div><div id="file-table"><div class="empty">正在读取目录…</div></div><input type="file" id="file-picker" hidden></div>';
    $("#file-path").value = state.filePath;
    $("#file-go").onclick = function () { state.filePath = $("#file-path").value; loadFiles(); };
    $("#file-path").onkeydown = function (e) { if (e.key === "Enter") $("#file-go").click(); };
    $("#file-refresh").onclick = loadFiles;
    $("#file-up").onclick = function () {
      if (!state.filePath) return;
      var p = state.filePath.replace(/[\\/]+$/, "");
      var i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
      state.filePath = i > 0 ? p.slice(0, i) : p;
      $("#file-path").value = state.filePath; loadFiles();
    };
    $("#file-new").onclick = createFileOrFolder;
    $("#file-upload").onclick = function () { $("#file-picker").click(); };
    $("#file-picker").onchange = uploadFile;
    if (!state.filePath) {
      try { var sys = await api("/api/v1/system"); state.system = sys; state.filePath = sys.downloads || sys.home; $("#file-path").value = state.filePath; } catch (e) {}
    }
    loadRoots(); loadFiles();
  }
  async function loadRoots() {
    try {
      var roots = await api("/api/v1/fs/roots");
      $("#file-bookmarks").innerHTML = (roots.bookmarks || []).map(function (b) {
        return '<button class="chip" data-bookmark="' + esc(b.path) + '">' + esc(b.name) + '</button>';
      }).join("") + (roots.drives || []).map(function (d) {
        return '<button class="chip" data-bookmark="' + esc(d.path) + '">' + esc(d.label) + '</button>';
      }).join("");
      document.querySelectorAll("[data-bookmark]").forEach(function (el) {
        el.onclick = function () { state.filePath = el.getAttribute("data-bookmark"); $("#file-path").value = state.filePath; loadFiles(); };
      });
    } catch (e) { toast(e.message); }
  }
  function fmtSize(size) {
    if (size < 1024) return size + " B";
    if (size < 1048576) return (size / 1024).toFixed(1) + " KB";
    return (size / 1048576).toFixed(1) + " MB";
  }
  async function loadFiles() {
    var target = state.filePath || $("#file-path").value;
    if (!target) return;
    $("#file-table").innerHTML = '<div class="empty">正在读取…</div>';
    try {
      var data = await api("/api/v1/fs/list?path=" + encodeURIComponent(target));
      state.filePath = data.path; $("#file-path").value = data.path;
      var rows = (data.entries || []).map(function (item) {
        return '<tr><td><button class="file-name" data-open="' + esc(item.path) + '" data-dir="' + (item.isDir ? "1" : "0") + '"><span>' + (item.isDir ? "📁" : "📄") + '</span>' + esc(item.name) + '</button></td><td class="file-meta">' + (item.isDir ? "文件夹" : fmtSize(item.size)) + '</td><td class="file-meta">' + (item.mtime ? new Date(item.mtime * 1000).toLocaleString() : "") + '</td><td><div class="file-actions">' +
          (!item.isDir ? (([".png",".jpg",".jpeg",".gif",".webp",".svg",".bmp",".pdf"].indexOf((item.ext||"").toLowerCase()) >= 0 ? '<button class="btn" data-preview="' + esc(item.path) + '" data-ext="' + esc(item.ext) + '">预览</button>' : '<button class="btn" data-edit="' + esc(item.path) + '">编辑</button>') + '<button class="btn" data-download="' + esc(item.path) + '">下载</button>') : "") +
          '<button class="btn" data-rename="' + esc(item.path) + '">重命名</button><button class="btn danger" data-delete="' + esc(item.path) + '">删除</button></div></td></tr>';
      }).join("");
      $("#file-table").innerHTML = '<table class="file-table"><thead><tr><th>名称</th><th>类型 / 大小</th><th>修改时间</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        (data.truncated ? '<div class="help">目录条目较多，仅显示前 2000 项。</div>' : "");
      document.querySelectorAll("[data-open]").forEach(function (el) {
        el.onclick = function () {
          var path = el.getAttribute("data-open");
          if (el.getAttribute("data-dir") === "1") { state.filePath = path; loadFiles(); }
          else {
            var ext = path.toLowerCase().slice(path.lastIndexOf("."));
            if ([".png",".jpg",".jpeg",".gif",".webp",".svg",".bmp",".pdf"].indexOf(ext) >= 0) previewFile(path, ext);
            else openEditor(path);
          }
        };
      });
      document.querySelectorAll("[data-edit]").forEach(function (el) { el.onclick = function () { openEditor(el.getAttribute("data-edit")); }; });
      document.querySelectorAll("[data-preview]").forEach(function (el) { el.onclick = function () { previewFile(el.getAttribute("data-preview"), (el.getAttribute("data-ext")||"").toLowerCase()); }; });
      document.querySelectorAll("[data-download]").forEach(function (el) { el.onclick = function () { downloadFile(el.getAttribute("data-download")); }; });
      document.querySelectorAll("[data-rename]").forEach(function (el) { el.onclick = function () { renamePath(el.getAttribute("data-rename")); }; });
      document.querySelectorAll("[data-delete]").forEach(function (el) { el.onclick = function () { deletePath(el.getAttribute("data-delete")); }; });
    } catch (e) { $("#file-table").innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
  }
  async function openEditor(path) {
    try {
      var data = await api("/api/v1/fs/read?path=" + encodeURIComponent(path));
      var modal = document.createElement("div"); modal.className = "editor-modal";
      modal.innerHTML = '<div class="editor-window"><div class="editor-head"><span>' + esc(path) + '　·　' + esc(data.encoding) + '</span><div style="display:flex;gap:7px"><button class="btn" id="editor-run">保存并填入终端</button><button class="btn primary" id="editor-save">保存</button><button class="btn" id="editor-close">关闭</button></div></div><textarea class="editor-area" spellcheck="false"></textarea></div>';
      document.body.appendChild(modal); $(".editor-area", modal).value = data.content;
      $("#editor-close", modal).onclick = function () { modal.remove(); };
      $("#editor-save", modal).onclick = async function () {
        try { await api("/api/v1/fs/write", {method:"POST", body:{path:path, content:$(".editor-area", modal).value, encoding:data.encoding}}); toast("文件已保存"); }
        catch (e) { toast(e.message); }
      };
      $("#editor-run", modal).onclick = async function () {
        try {
          await api("/api/v1/fs/write", {method:"POST", body:{path:path, content:$(".editor-area", modal).value, encoding:data.encoding}});
          modal.remove(); $("#command-input").value = "& " + psq(path); toast("已保存并填入终端，请检查后执行");
        } catch (e) { toast(e.message); }
      };
    } catch (e) { toast(e.message); }
  }
  async function previewFile(path, ext) {
    try {
      var response = await signedFetch("/api/v1/fs/download?path=" + encodeURIComponent(path));
      if (!response.ok) throw new Error("预览读取失败 HTTP " + response.status);
      var blob = await response.blob();
      var objectUrl = URL.createObjectURL(blob);
      var modal = document.createElement("div");
      modal.className = "editor-modal";
      var windowNode = document.createElement("div");
      windowNode.className = "editor-window";
      var head = document.createElement("div");
      head.className = "editor-head";
      var name = document.createElement("span");
      name.textContent = path;
      var close = document.createElement("button");
      close.className = "btn";
      close.textContent = "关闭";
      head.appendChild(name);
      head.appendChild(close);
      var media;
      if (ext === ".pdf") {
        media = document.createElement("iframe");
        media.style.cssText = "flex:1;width:100%;border:0;background:#eef1f6";
      } else {
        media = document.createElement("img");
        media.style.cssText = "max-width:100%;max-height:100%;object-fit:contain;margin:auto";
      }
      media.src = objectUrl;
      var body = document.createElement("div");
      body.style.cssText = "flex:1;min-height:0;display:flex;overflow:auto;background:#e9edf4";
      body.appendChild(media);
      windowNode.appendChild(head);
      windowNode.appendChild(body);
      modal.appendChild(windowNode);
      document.body.appendChild(modal);
      function cleanup() { URL.revokeObjectURL(objectUrl); modal.remove(); }
      close.onclick = cleanup;
      modal.addEventListener("click", function (event) { if (event.target === modal) cleanup(); });
    } catch (e) { toast(e.message); }
  }
  async function downloadFile(path) {
    try {
      var response = await signedFetch("/api/v1/fs/download?path=" + encodeURIComponent(path));
      if (!response.ok) throw new Error("下载失败 HTTP " + response.status);
      var blob = await response.blob(), link = document.createElement("a");
      link.href = URL.createObjectURL(blob); link.download = path.split(/[\\/]/).pop(); link.click();
      setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
    } catch (e) { toast(e.message); }
  }
  async function createFileOrFolder() {
    var name = prompt("输入新文件或目录名称："); if (!name) return;
    var isDir = confirm("创建目录？\n确定=目录，取消=空白文件");
    var sep = state.filePath.indexOf("\\") >= 0 ? "\\" : "/";
    var path = state.filePath.replace(/[\\/]+$/, "") + sep + name;
    try {
      if (isDir) await api("/api/v1/fs/mkdir", {method:"POST", body:{path:path}});
      else await api("/api/v1/fs/write", {method:"POST", body:{path:path, content:"", encoding:"utf-8"}});
      loadFiles();
    } catch (e) { toast(e.message); }
  }
  async function uploadFile() {
    var file = $("#file-picker").files[0]; if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast("单文件上传限制 20 MB"); return; }
    var reader = new FileReader();
    reader.onload = async function () {
      try {
        var bytes = new Uint8Array(reader.result), binary = "";
        for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        await api("/api/v1/fs/upload", {method:"POST", body:{path:state.filePath, name:file.name, contentBase64:btoa(binary)}});
        toast("上传完成"); loadFiles();
      } catch (e) { toast(e.message); }
    };
    reader.readAsArrayBuffer(file);
  }
  async function renamePath(path) {
    var old = path.split(/[\\/]/).pop(), name = prompt("新名称：", old); if (!name || name === old) return;
    var parent = path.slice(0, path.length - old.length);
    try { await api("/api/v1/fs/rename", {method:"POST", body:{path:path, newPath:parent + name}}); loadFiles(); }
    catch (e) { toast(e.message); }
  }
  async function deletePath(path) {
    if (!confirm("确定删除？\n" + path)) return;
    try { await api("/api/v1/fs/delete", {method:"POST", body:{path:path, recursive:false}}); loadFiles(); }
    catch (e) { toast(e.message + "（非空目录请先清空）"); }
  }
  async function renderApps() {
    $("#pane").innerHTML = paneHead("应用与进程", "直接调用服务端启动程序；不依赖系统 Explorer",
      '<button class="btn" id="apps-refresh">刷新</button><button class="btn" id="process-toggle">查看进程</button>') +
      '<div class="pane-body"><div id="apps-content"><div class="empty">正在扫描应用…</div></div></div>';
    $("#apps-refresh").onclick = renderApps;
    $("#process-toggle").onclick = function () { state.processMode = !state.processMode; renderAppsContent(); };
    try { state.apps = await api("/api/v1/apps"); renderAppsContent(); }
    catch (e) { $("#apps-content").textContent = e.message; }
  }
  function renderAppsContent() {
    if (state.processMode) { loadProcesses(); return; }
    var known = state.apps && state.apps.known || [];
    var dynamic = state.apps && state.apps.scoop || [];
    $("#apps-content").innerHTML = '<div class="app-grid">' + known.map(function (item) {
      return '<div class="app-card ' + (!item.installed ? "disabled" : "") + '"><div class="app-name">' + esc(item.name) + '</div><div class="app-path">' + esc(item.path || "未检测到") + '</div><button class="btn ' + (item.installed ? "primary" : "") + '" data-launch="' + esc(item.path) + '" ' + (!item.installed ? "disabled" : "") + '>启动</button></div>';
    }).join("") + '</div><div style="font-size:12px;font-weight:700;margin:18px 0 10px">Scoop 应用目录</div><div class="app-grid">' +
      dynamic.map(function (item) { return '<div class="app-card"><div class="app-name">' + esc(item.name) + '</div><div class="app-path">' + esc(item.path) + '</div><button class="btn" data-folder="' + esc(item.path) + '">打开目录</button></div>'; }).join("") + '</div>';
    document.querySelectorAll("[data-launch]").forEach(function (el) {
      el.onclick = async function () {
        try { var r = await api("/api/v1/apps/launch", {method:"POST", body:{target:el.getAttribute("data-launch")}}); toast("已启动 PID " + r.pid); }
        catch (e) { toast(e.message); }
      };
    });
    document.querySelectorAll("[data-folder]").forEach(function (el) {
      el.onclick = function () { state.filePath = el.getAttribute("data-folder"); navigate("files"); };
    });
  }
  async function loadProcesses() {
    $("#apps-content").innerHTML = '<div class="empty">正在读取进程…</div>';
    try {
      var data = await api("/api/v1/processes");
      $("#apps-content").innerHTML = '<table class="file-table"><thead><tr><th>进程</th><th>PID</th><th>操作</th></tr></thead><tbody>' +
        (data.items || []).map(function (p) { return '<tr><td>' + esc(p.name) + '</td><td>' + p.pid + '</td><td><button class="btn danger" data-kill="' + p.pid + '">结束进程</button></td></tr>'; }).join("") +
        '</tbody></table>';
      document.querySelectorAll("[data-kill]").forEach(function (el) {
        el.onclick = async function () {
          if (!confirm("结束 PID " + el.getAttribute("data-kill") + "？")) return;
          try { await api("/api/v1/processes/kill", {method:"POST", body:{pid:Number(el.getAttribute("data-kill"))}}); loadProcesses(); }
          catch (e) { toast(e.message); }
        };
      });
    } catch (e) { $("#apps-content").textContent = e.message; }
  }
  function renderBrowser() {
    $("#pane").innerHTML = paneHead("浏览器", "网页预览不是完整浏览器：部分网站禁止 iframe，遇到空白页请使用新标签打开",
      '<button class="btn primary" id="browser-new">在新标签打开</button>') +
      '<div class="pane-body"><div class="browser-bar"><input class="field" id="browser-url" value="https://www.bing.com" placeholder="输入网址或搜索地址"><button class="btn" id="browser-go">内嵌预览</button><button class="btn primary" id="browser-open">新标签打开</button></div><div class="browser-notice"><strong>关于内嵌预览</strong><span>网站可以通过安全策略禁止第三方页面嵌入。Bing、Google、YouTube 等站点通常需要新标签访问；这不代表云机没有网络。普通网页也可能因登录、Cookie 或脚本策略无法正常显示。</span></div><div class="browser-stage"><div class="browser-blocked" id="browser-blocked" style="display:none"><div class="browser-blocked-icon">↗</div><strong id="browser-blocked-title">该网站不支持内嵌预览</strong><span id="browser-blocked-text">请在新标签页中访问完整网站。</span><button class="btn primary" id="browser-blocked-open">打开网站</button></div><iframe class="browser-frame" id="browser-frame" sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-downloads" referrerpolicy="no-referrer"></iframe></div></div>';
    function target() {
      var value = $("#browser-url").value.trim();
      if (!/^https?:\/\//i.test(value)) value = "https://" + value;
      return value;
    }
    function isKnownFrameBlocked(value) {
      try {
        var host = new URL(value).hostname.toLowerCase();
        var blocked = ["bing.com", "google.com", "youtube.com", "youtu.be", "github.com", "microsoftonline.com"];
        return blocked.some(function (domain) { return host === domain || host.endsWith("." + domain); });
      } catch (_) { return false; }
    }
    function openExternal() { window.open(target(), "_blank", "noopener,noreferrer"); }
    function showBlocked(value) {
      $("#browser-frame").style.display = "none";
      $("#browser-blocked").style.display = "flex";
      $("#browser-blocked-title").textContent = "该站点通常禁止 iframe 嵌入";
      $("#browser-blocked-text").textContent = value + " 可以在普通浏览器标签页访问，但不能保证在 Web Bridge 页面内部显示。";
      $("#browser-blocked-open").onclick = openExternal;
    }
    $("#browser-go").onclick = function () {
      var value = target();
      if (isKnownFrameBlocked(value)) { showBlocked(value); return; }
      $("#browser-blocked").style.display = "none";
      $("#browser-frame").style.display = "block";
      $("#browser-frame").src = value;
    };
    $("#browser-new").onclick = openExternal;
    $("#browser-open").onclick = openExternal;
    $("#browser-url").onkeydown = function (e) { if (e.key === "Enter") $("#browser-go").click(); };
  }
  function renderTaskManager() {
    $("#pane").innerHTML = paneHead("TaskManager 兼容窗口", "仅用于旧接口、救援和一次性部署；日常操作请使用独立服务端", '<span class="chip">Legacy</span>') +
      '<div class="pane-body"><div class="settings-card"><h3>59997 直接交互</h3><div class="param"><label class="label">TaskManager 地址</label><input class="field" id="tm-url" value="' + esc(state.tmBaseUrl) + '"></div><div class="category-row"><button class="chip" id="tm-pc">本机 127.0.0.1</button><button class="chip" id="tm-mumu">MuMu 10.0.2.2</button></div><div class="param"><label class="label">Shell</label><select class="field" id="tm-shell"><option value="ps">PowerShell</option><option value="cmd">CMD</option></select></div><div class="param"><label class="label">命令</label><textarea class="field" id="tm-command" rows="4" style="font-family:var(--mono)">whoami; hostname</textarea></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="tm-copy-bootstrap">复制部署命令</button><button class="btn primary" id="tm-deploy">一键部署服务端</button><button class="btn" id="tm-run">发送自定义命令</button></div><div class="help" style="margin-top:10px">注意：TaskManager 是无鉴权的高权限执行接口，只建议本机使用。若浏览器提示 CORS 或混合内容，请改为在同源本地页面操作。</div></div><div class="tm-output" id="tm-output" style="margin-top:14px">等待操作…</div></div>';
    $("#tm-url").onchange = function () { state.tmBaseUrl = this.value; localStorage.setItem("wb.tmBaseUrl", state.tmBaseUrl); };
    $("#tm-pc").onclick = function () { $("#tm-url").value = "http://127.0.0.1:59997"; state.tmBaseUrl = $("#tm-url").value; };
    $("#tm-mumu").onclick = function () { $("#tm-url").value = "http://10.0.2.2:59997"; state.tmBaseUrl = $("#tm-url").value; };
    $("#tm-run").onclick = runTaskManager;
    $("#tm-deploy").onclick = function () { $("#tm-command").value = bootstrapCommand(); runTaskManager(); };
    $("#tm-copy-bootstrap").onclick = function () {
      var cmd = bootstrapCommand();
      if (navigator.clipboard) navigator.clipboard.writeText(cmd).then(function () { toast("一键部署命令已复制"); }).catch(function () { toast("复制失败，请手动复制"); });
    };
  }
  function bootstrapCommand() {
    var base = "https://testingcf.jsdelivr.net/gh/silencestarrystarry/web_bridge@workstation-rebuild/";
    return "$u='" + base + "scripts/bootstrap.ps1';$f=Join-Path $env:TEMP 'wb-bootstrap.ps1';iwr $u -OutFile $f -UseBasicParsing -TimeoutSec 8;& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $f";
  }
  async function runTaskManager() {
    var base = $("#tm-url").value.replace(/\/+$/, ""), shell = $("#tm-shell").value, command = $("#tm-command").value;
    state.tmBaseUrl = base; localStorage.setItem("wb.tmBaseUrl", base);
    $("#tm-output").textContent = "正在发送…";
    try {
      var response = await fetch(base + "/v1/taskmanager/exec?shell=" + encodeURIComponent(shell) + "&output=json", {
        method:"POST", headers:{"Content-Type":"text/plain"}, body:command
      });
      var text = await response.text();
      $("#tm-output").textContent = text;
    } catch (e) {
      $("#tm-output").textContent = "请求失败：" + e.message +
        "\n\n这通常是浏览器 CORS / 混合内容 / Private Network Access 限制。请在 TaskManager 原生交互环境执行，或先打开同源服务端页面。";
    }
  }
  var DEPLOY_SCRIPT_COMMIT = "756a18365c843d6ec358000a55c8cdd0c318c8d5";
  function deploymentKeys() {
    var source = state.serverKeys && state.serverKeys.length ? state.serverKeys : state.deviceKeys;
    var seen = {};
    return source.filter(function (item) {
      if (!item || !item.publicKey || seen[item.id]) return false;
      seen[item.id] = true;
      return true;
    });
  }
  function buildDeploymentCommand() {
    var keys = deploymentKeys().map(function (item) {
      var parsed = WBAuth.parsePublicKey(item.publicKey);
      var label = String(item.label || item.comment || "").replace(/^webbridge:/, "")
        .replace(/[^A-Za-z0-9._ -]/g, "_").trim().slice(0,48);
      return parsed.publicKey + (label ? " webbridge:" + label : "");
    });
    if (!keys.length) throw new Error("至少需要一个授权公钥");
    var port = Math.max(1024, Math.min(65535, Number($("#deploy-port") && $("#deploy-port").value) || 18999));
    var bind = $("#deploy-bind") ? $("#deploy-bind").value : "lan";
    var keyArg = keys.join(";");
    var scriptUrl = "https://testingcf.jsdelivr.net/gh/silencestarrystarry/web_bridge@" +
      DEPLOY_SCRIPT_COMMIT + "/scripts/bootstrap-pubkey.ps1";
    var command = "$u=" + psq(scriptUrl) +
      ";$f=Join-Path $env:TEMP 'wb-bootstrap-pubkey.ps1';iwr $u -OutFile $f -UseBasicParsing -TimeoutSec 20;& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $f -Port " +
      port + " -AuthorizedKeys " + psq(keyArg);
    if (bind === "loopback") command += " -LoopbackOnly";
    return command;
  }
  function connectionUrlForKey(base, key) {
    var target = new URL(String(base || "http://127.0.0.1:18999").trim());
    target.hash = "wb-key=" + key.privateKey;
    return target.toString();
  }
  function keyRowHtml(item, serverMode) {
    var local = state.deviceKeys.find(function (entry) { return entry.id === item.id; });
    var hasPrivate = !!(local && local.privateKey);
    var isCurrent = item.id === state.activeKeyId;
    var label = item.label || String(item.comment || "").replace(/^webbridge:/, "") || (hasPrivate ? "此浏览器" : "外部设备");
    var fingerprint = item.fingerprint || item.id;
    try { fingerprint = WBAuth.parsePublicKey(item.publicKey).fingerprint; } catch (_) {}
    return '<div class="auth-key-row"><div class="auth-key-meta"><div class="auth-key-name">' +
      esc(label) + (isCurrent ? ' <span class="key-tag">当前</span>' : '') +
      (hasPrivate ? ' <span class="key-tag local">有私钥</span>' : '') +
      '</div><div class="auth-key-id">' + esc(fingerprint) + '</div>' +
      '<details><summary>查看 SSH 公钥</summary><textarea class="field key-public" readonly rows="2">' +
      esc(item.publicKey) + '</textarea></details></div><div class="auth-key-actions">' +
      (hasPrivate && !isCurrent ? '<button class="btn" data-use-key="' + esc(item.id) + '">设为当前</button>' : '') +
      '<button class="btn" data-copy-key="' + esc(item.id) + '">复制</button>' +
      '<button class="btn" data-rename-key="' + esc(item.id) + '">改名</button>' +
      '<button class="btn danger" data-remove-key="' + esc(item.id) + '"' +
      ((isCurrent || (serverMode && deploymentKeys().length <= 1)) ? ' disabled' : '') + '>撤销</button></div></div>';
  }
  async function renderDeployment() {
    if (!state.deviceKeys.some(function (item) { return !!item.privateKey; })) {
      try { makeDeviceKey("此浏览器"); }
      catch (error) {
        $("#pane").innerHTML = paneHead("部署与授权", "当前浏览器无法生成安全密钥") +
          '<div class="pane-body"><div class="settings-card"><h3>密钥生成失败</h3><div class="help">' +
          esc(error.message) + '。请使用支持安全随机数和 BigInt 的现代浏览器。</div></div></div>';
        return;
      }
    }
    var currentKey = activeDeviceKey();
    state.serverKeys = null;
    if (state.health && currentKey) {
      try {
        var remote = await api("/api/v1/auth/keys");
        state.serverKeys = remote.keys || [];
      } catch (_) {}
    }
    var serverMode = !!state.serverKeys;
    var keyItems = serverMode ? state.serverKeys : state.deviceKeys;
    var command = state.deployCommand || buildDeploymentCommand();
    var connectBase = state.deployBaseUrl || "http://127.0.0.1:18999";
    var connectLink = currentKey ? connectionUrlForKey(connectBase, currentKey) : "";
    $("#pane").innerHTML = paneHead("部署与授权", "SSH 风格公钥 · 浏览器本地私钥 · 每次请求独立签名",
      '<button class="btn" id="deploy-new-key">生成新设备密钥</button>') +
      '<div class="pane-body"><div class="deploy-grid">' +
      '<div class="settings-card"><h3>当前浏览器身份</h3><div class="help">私钥只保存在当前浏览器本地存储，不会进入部署命令，也不会发送给服务端。</div>' +
      '<div class="auth-key-id" style="margin:10px 0">' + esc(currentKey ? currentKey.fingerprint || currentKey.id : "未生成") + '</div>' +
      '<div class="param"><label class="label">连接地址</label><input class="field" id="connect-base" value="' + esc(connectBase) + '" placeholder="http://127.0.0.1:18999"></div>' +
      '<div class="category-row"><button class="btn" id="copy-public-current">复制当前公钥</button><button class="btn primary" id="copy-connect-link">复制连接链接</button></div>' +
      '<div class="help">连接链接的 URL 片段携带私钥，只用于把当前身份导入服务端页面；片段不会发送到 HTTP 服务端，页面导入后会立即清除。不要把连接链接发给不可信的人。</div></div>' +
      '<div class="settings-card"><h3>授权设备 ' + (serverMode ? '<span class="key-tag local">服务端实时列表</span>' : '<span class="key-tag">本地部署清单</span>') + '</h3>' +
      '<div class="auth-key-list">' + (keyItems.length ? keyItems.map(function (item) { return keyRowHtml(item, serverMode); }).join("") :
        '<div class="help">还没有授权公钥。</div>') + '</div>' +
      '<div class="param"><label class="label">设备名称</label><input class="field" id="new-key-label" placeholder="例如：MuMu、笔记本、手机"></div>' +
      '<div class="param"><label class="label">SSH 公钥</label><textarea class="field" id="new-public-key" rows="3" placeholder="粘贴其他设备生成的 ecdsa-sha2-nistp256 公钥"></textarea></div>' +
      '<button class="btn primary" id="add-public-key">添加并授权</button>' +
      '<div class="help">其他设备先打开同一部署页面，生成自己的密钥，然后只把公钥复制到这里。该设备的私钥仍留在它自己的浏览器中。</div></div>' +
      '<div class="settings-card"><h3>生成部署指令</h3><div class="param"><label class="label">服务端端口</label><input class="field" id="deploy-port" value="18999" inputmode="numeric"></div>' +
      '<div class="param"><label class="label">监听范围</label><select class="field" id="deploy-bind"><option value="lan">局域网 / MuMu 可访问（0.0.0.0）</option><option value="loopback">仅本机（127.0.0.1）</option></select></div>' +
      '<div class="category-row"><button class="btn" id="rebuild-deploy-command">重新生成</button><button class="btn primary" id="copy-deploy-command">复制部署指令</button></div>' +
      '<textarea class="field deploy-command" id="deploy-command" rows="5" spellcheck="false">' + esc(command) + '</textarea>' +
      '<div class="help">指令可直接查看、编辑和复制。命令只包含公钥；启动后端时通过 --authorized-key 参数载入。增加或撤销设备后，可重新生成命令用于下次部署。</div></div>' +
      '</div></div>';
    $("#deploy-new-key").onclick = async function () {
      var previous = activeDeviceKey(), item = null;
      try {
        var label = window.prompt("设备名称", "新设备");
        if (label === null) return;
        item = makeDeviceKey(label || "新设备");
        if (serverMode && previous) {
          selectDeviceKey(previous.id);
          await api("/api/v1/auth/keys/add", {method:"POST", body:{publicKey:item.publicKey, label:item.label}});
          selectDeviceKey(item.id);
        }
        state.deployCommand = "";
        toast("已生成并授权：" + item.fingerprint);
        renderDeployment();
      } catch (error) {
        if (item && serverMode) {
          state.deviceKeys = state.deviceKeys.filter(function (entry) { return entry.id !== item.id; });
          saveDeviceKeys();
        }
        if (previous) selectDeviceKey(previous.id);
        toast("生成或授权失败：" + error.message);
      }
    };
    $("#copy-public-current").onclick = function () {
      var key = activeDeviceKey();
      if (key) copyText(key.publicKey, "SSH 公钥");
    };
    $("#copy-connect-link").onclick = function () {
      var key = activeDeviceKey();
      if (!key) return;
      state.deployBaseUrl = $("#connect-base").value.trim();
      copyText(connectionUrlForKey(state.deployBaseUrl, key), "连接链接");
    };
    $("#add-public-key").onclick = async function () {
      try {
        var parsed = WBAuth.parsePublicKey($("#new-public-key").value);
        var label = $("#new-key-label").value.trim() || "外部设备";
        var serverHasKey = serverMode && keyItems.some(function (item) { return item.id === parsed.id; });
        if (serverHasKey || (!serverMode && state.deviceKeys.some(function (item) { return item.id === parsed.id; }))) {
          throw new Error("该公钥已存在");
        }
        if (serverMode) await api("/api/v1/auth/keys/add", {method:"POST", body:{publicKey:parsed.publicKey, label:label}});
        var localExisting = state.deviceKeys.find(function (item) { return item.id === parsed.id; });
        if (localExisting) {
          localExisting.label = label;
          localExisting.publicKey = parsed.publicKey;
          localExisting.fingerprint = parsed.fingerprint;
        } else {
          state.deviceKeys.push({
            id:parsed.id, label:label, publicKey:parsed.publicKey,
            fingerprint:parsed.fingerprint, privateKey:"", createdAt:Date.now()
          });
        }
        saveDeviceKeys();
        $("#new-public-key").value = "";
        $("#new-key-label").value = "";
        toast("已添加授权公钥");
        state.deployCommand = "";
        renderDeployment();
      } catch (error) { toast("添加失败：" + error.message); }
    };
    document.querySelectorAll("[data-use-key]").forEach(function (button) {
      button.onclick = function () {
        selectDeviceKey(button.getAttribute("data-use-key"));
        state.deployCommand = "";
        renderDeployment();
      };
    });
    document.querySelectorAll("[data-copy-key]").forEach(function (button) {
      button.onclick = function () {
        var item = keyItems.find(function (entry) { return entry.id === button.getAttribute("data-copy-key"); });
        if (item) copyText(item.publicKey, "SSH 公钥");
      };
    });
    document.querySelectorAll("[data-rename-key]").forEach(function (button) {
      button.onclick = async function () {
        var id = button.getAttribute("data-rename-key");
        var item = keyItems.find(function (entry) { return entry.id === id; });
        if (!item) return;
        var oldLabel = item.label || item.comment || "设备";
        var label = window.prompt("修改设备名称", oldLabel);
        if (label === null) return;
        try {
          if (serverMode) await api("/api/v1/auth/keys/rename", {method:"POST", body:{keyId:id, label:label}});
          var local = state.deviceKeys.find(function (entry) { return entry.id === id; });
          if (local) { local.label = label; saveDeviceKeys(); }
          item.label = label;
          state.deployCommand = "";
          renderDeployment();
        } catch (error) { toast("改名失败：" + error.message); }
      };
    });
    document.querySelectorAll("[data-remove-key]").forEach(function (button) {
      button.onclick = async function () {
        var id = button.getAttribute("data-remove-key");
        if (!window.confirm("撤销此设备的授权？")) return;
        try {
          if (serverMode) await api("/api/v1/auth/keys/remove", {method:"POST", body:{keyId:id}});
          state.deviceKeys = state.deviceKeys.filter(function (entry) { return entry.id !== id; });
          saveDeviceKeys();
          if (state.activeKeyId === id) {
            var next = state.deviceKeys.find(function (entry) { return !!entry.privateKey; });
            if (next) selectDeviceKey(next.id);
          }
          state.deployCommand = "";
          toast("设备授权已撤销");
          renderDeployment();
        } catch (error) { toast("撤销失败：" + error.message); }
      };
    });
    $("#rebuild-deploy-command").onclick = function () {
      try {
        state.deployCommand = buildDeploymentCommand();
        $("#deploy-command").value = state.deployCommand;
        toast("部署指令已重新生成");
      } catch (error) { toast(error.message); }
    };
    $("#deploy-command").oninput = function () { state.deployCommand = this.value; };
    $("#copy-deploy-command").onclick = function () { copyText($("#deploy-command").value, "部署指令"); };
  }
  function renderSettings() {
    var key = activeDeviceKey();
    var authText = key ? ("已配置签名身份 · " + (key.fingerprint || key.id)) : "未配置私钥";
    $("#pane").innerHTML = paneHead("连接设置", "独立服务端连接", '<button class="btn primary" id="settings-save">保存并测试</button>') +
      '<div class="pane-body"><div class="settings-grid">' +
      '<div class="settings-card"><h3>服务端地址</h3><div class="param"><label class="label">API 地址</label><input class="field" id="setting-url" value="' + esc(state.baseUrl) + '" placeholder="http://127.0.0.1:18999"></div>' +
      '<div class="help">签名身份：' + esc(authText) + '</div><div class="help">所有管理 API 使用 ECDSA P-256 私钥签名；服务端仅保存 SSH 格式公钥。</div>' +
      '<div class="help">PC：通常使用 http://127.0.0.1:18999。MuMu：使用 http://10.0.2.2:18999；也可以直接在模拟器打开该地址，避免跨域和本地网络权限问题。</div></div>' +
      '<div class="settings-card"><h3>部署与设备授权</h3><div class="help">在部署页面生成公钥和启动指令，也可以添加、复制、改名或撤销其他设备的公钥。</div>' +
      '<button class="btn primary" id="go-deploy">打开部署与授权</button></div>' +
      '<div class="settings-card"><h3>手动启动</h3><div class="help">服务端启动时必须提供至少一个 --authorized-key。建议使用部署页面生成的完整命令。</div>' +
      '<pre class="code-preview">python wb_server.py --host 127.0.0.1 --port 18999 --authorized-key "SSH_PUBLIC_KEY"</pre></div>' +
      '</div></div>';
    $("#settings-save").onclick = saveSettings;
    $("#go-deploy").onclick = function () { navigate("deploy"); };
  }
  async function saveSettings() {
    var previousBase = state.baseUrl;
    state.baseUrl = $("#setting-url").value.trim().replace(/\/+$/, "");
    localStorage.setItem("wb.baseUrl", state.baseUrl);
    try {
      var health = await probe();
      setConnected(health);
      if (!activeDeviceKey()) {
        toast("服务端在线 · 请先配置浏览器私钥");
        renderDeployment();
        return;
      }
      state.system = await api("/api/v1/system");
      toast("连接成功 · v" + health.version);
      renderHome();
    } catch (error) {
      setConnected(null);
      toast("连接失败：" + connectionErrorMessage(error));
    }
  }
  async function refreshStatus() {
    try {
      var health = await probe();
      setConnected(health);
      if (health.os === "windows") {
        var shOption = $("#shell option[value=sh]");
        if (shOption) shOption.remove();
      } else {
        $("#shell").value = "sh"; state.shell = "sh";
      }
      if (!activeDeviceKey()) {
        $("#term-context").textContent = "服务端在线 · 尚未配置签名私钥，请打开部署页面";
        return;
      }
      state.system = await api("/api/v1/system");
      toast("状态已刷新");
      if (state.active === "home") renderHome();
    } catch (error) {
      setConnected(state.health && state.health.authMode === "ssh-p256-ecdsa-sha256" ? state.health : null);
      var prefix = state.health ? "健康检查正常，但工作 API 请求失败：" : "服务端状态异常：";
      toast(prefix + connectionErrorMessage(error));
    }
  }
  function termLine(text, cls) {
    var out = $("#term-output"), span = document.createElement("span");
    if (cls) span.className = cls;
    span.textContent = text; out.appendChild(span); out.scrollTop = out.scrollHeight;
  }
  async function executeTerminal() {
    if (state.taskRunning) { toast("已有任务运行中"); return; }
    var command = $("#command-input").value;
    if (!command.trim()) { toast("请输入命令"); return; }
    state.shell = $("#shell").value; state.cwd = $("#cwd").value;
    termLine("\n" + (state.shell === "ps" ? "PS" : state.shell.toUpperCase()) + "> " + command + "\n", "cmdline");
    $("#command-input").value = ""; state.taskRunning = true; $("#execute").disabled = true;
    try {
      var started = await api("/api/v1/commands", {method:"POST", body:{command:command, shell:state.shell, cwd:state.cwd, timeoutSec:300}});
      state.taskId = started.taskId; state.taskSeq = 0; state.taskPoll = true;
      $("#term-context").textContent = "运行中 · PID " + started.pid + " · " + started.cwd;
      await pollTask(started.taskId);
    } catch (e) { termLine("[错误] " + e.message + "\n", "error"); }
    finally {
      state.taskPoll = false; state.taskRunning = false; $("#execute").disabled = false;
      $("#term-context").textContent = "就绪 · " + state.baseUrl;
    }
  }
  async function pollTask(taskId) {
    while (state.taskPoll && state.taskId === taskId) {
      var result = await api("/api/v1/tasks/" + encodeURIComponent(taskId) + "?after=" + state.taskSeq);
      if (result.truncated) termLine("[提示] 部分早期输出已被缓冲区清理。\n", "muted");
      (result.chunks || []).forEach(function (chunk) { termLine(chunk.text); state.taskSeq = chunk.seq + 1; });
      if (result.status !== "running") {
        termLine("\n[完成] exit=" + result.exitCode + " · " + result.durationMs + "ms\n", result.exitCode === 0 ? "success" : "error");
        state.taskPoll = false; break;
      }
      await new Promise(function (resolve) { setTimeout(resolve, 350); });
    }
  }
  async function cancelTask() {
    if (!state.taskId || !state.taskRunning) return;
    state.taskPoll = false;
    try {
      await api("/api/v1/tasks/" + encodeURIComponent(state.taskId) + "/cancel", {method:"POST", body:{}});
      termLine("\n[已发送中止请求]\n", "error");
    } catch (e) { termLine("\n[中止失败] " + e.message + "\n", "error"); }
  }
  frame();
  (async function init() {
    try { consumePrivateKeyFragment(); } catch (error) { toast("导入私钥失败：" + error.message); }
    try {
      var health = await probe();
      setConnected(health);
      if (!activeDeviceKey()) {
        $("#term-context").textContent = "服务端在线 · 请先在部署与授权中生成或导入设备密钥";
        navigate("deploy");
        return;
      }
      try {
        state.system = await api("/api/v1/system");
        if (!state.filePath) state.filePath = state.system.downloads;
        if (health.os === "windows") {
          var shOption = $("#shell option[value=sh]");
          if (shOption) shOption.remove();
        } else {
          $("#shell").value = "sh"; state.shell = "sh";
        }
      } catch (authError) {
        var networkFailure = /Failed to fetch|NetworkError|Load failed|fetch failed/i.test(authError.message || "");
        $("#term-context").textContent = networkFailure
          ? "服务端健康检查通过，但受保护 API 请求失败（检查本地网络权限、CORS 或连接地址）：" + authError.message
          : "服务端在线 · 当前公钥未授权：" + authError.message;
        navigate("deploy");
        return;
      }
    } catch (error) {
      setConnected(null);
      $("#term-context").textContent = "未连接 · " + state.baseUrl + " · " + connectionErrorMessage(error);
      navigate("deploy");
    }
    if (state.active === "home" && state.system) renderHome();
  })();
})();