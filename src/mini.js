/* Web Bridge Browser Mini: strict L0 runtime.
 * Current-page only. No host filesystem, native dialogs, downloads, clipboard,
 * network requests, LAN discovery, local-agent probes, or OS command execution.
 */
(function (g) {
  "use strict";
  var MAX_FILE = 2 * 1024 * 1024, MAX_TOTAL = 8 * 1024 * 1024, MAX_FILES = 256;
  var own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  function pathOf(value) {
    var p = String(value || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
    var parts = p.split("/");
    if (!p || p.length > 240 || parts.some(function (part) {
      return !part || part === "." || part === ".." || /[\x00-\x1f<>:"|?*]/.test(part);
    })) throw new Error("无效的工作区相对路径");
    return p;
  }
  function byteLength(value) { return new Blob([value]).size; }
  function validate(input) {
    if (!input || input.version !== 1 || !Array.isArray(input.files) || input.files.length > MAX_FILES)
      throw new Error("工作区格式或文件数量无效");
    var seen = Object.create(null), total = 0;
    var files = input.files.map(function (file) {
      if (!file || typeof file.text !== "string") throw new Error("文件内容必须是文本");
      var path = pathOf(file.path), size = byteLength(file.text);
      if (own(seen, path)) throw new Error("工作区存在重复路径");
      if (size > MAX_FILE) throw new Error("单个文件超过 2 MiB");
      total += size;
      if (total > MAX_TOTAL) throw new Error("工作区总容量超过 8 MiB");
      seen[path] = true;
      return { path: path, text: file.text };
    });
    return { version: 1, files: files };
  }
  function upsert(doc, path, text) {
    path = pathOf(path);
    var files = doc.files.filter(function (file) { return file.path !== path; });
    files.push({ path: path, text: String(text) });
    return validate({ version: 1, files: files });
  }
  function memoryAdapter() {
    var value;
    return {
      name: "内存（刷新后丢失）",
      load: function () { return Promise.resolve(value); },
      save: function (next) { value = next; return Promise.resolve(); }
    };
  }
  function dbOpen() {
    return new Promise(function (resolve, reject) {
      var request;
      try {
        if (!g.indexedDB) throw new Error("IndexedDB 不可用");
        request = g.indexedDB.open("wb-browser-mini-l0", 1);
      } catch (error) { reject(error); return; }
      request.onupgradeneeded = function () {
        if (!request.result.objectStoreNames.contains("workspace")) request.result.createObjectStore("workspace");
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error("IndexedDB 打开失败")); };
      request.onblocked = function () { reject(new Error("IndexedDB 被其他页面占用")); };
    });
  }
  function idbAdapter() {
    return dbOpen().then(function (db) {
      function transact(write, value) {
        return new Promise(function (resolve, reject) {
          try {
            var transaction = db.transaction("workspace", write ? "readwrite" : "readonly");
            var store = transaction.objectStore("workspace");
            var request = write ? store.put(value, "current") : store.get("current");
            transaction.oncomplete = function () { resolve(write ? undefined : request.result); };
            transaction.onerror = transaction.onabort = function () {
              reject(transaction.error || new Error("IndexedDB 事务失败"));
            };
          } catch (error) { reject(error); }
        });
      }
      return {
        name: "IndexedDB",
        load: function () { return transact(false); },
        save: function (value) { return transact(true, value); }
      };
    });
  }
  function opfsAdapter() {
    try {
      if (!g.navigator || !g.navigator.storage || typeof g.navigator.storage.getDirectory !== "function")
        return Promise.reject(new Error("OPFS 不可用"));
      return g.navigator.storage.getDirectory().then(function (root) {
        return {
          name: "OPFS",
          load: function () {
            return root.getFileHandle("wb-mini-workspace-l0.json").then(function (handle) {
              return handle.getFile().then(function (file) { return file.text().then(JSON.parse); });
            }).catch(function (error) {
              if (error && error.name === "NotFoundError") return undefined;
              throw error;
            });
          },
          save: function (value) {
            return root.getFileHandle("wb-mini-workspace-l0.json", {create:true}).then(function (handle) {
              return handle.createWritable().then(function (writer) {
                return writer.write(JSON.stringify(value)).then(function () { return writer.close(); })
                  .catch(function (error) {
                    return Promise.resolve(writer.abort()).catch(function () {}).then(function () { throw error; });
                  });
              });
            });
          }
        };
      });
    } catch (error) { return Promise.reject(error); }
  }
  function chooseStorage() {
    return opfsAdapter().catch(function () { return idbAdapter(); }).catch(function () { return memoryAdapter(); });
  }

  function runMiniCommand(doc, command) {
    var input = String(command || "").trim();
    if (!input) return {doc:doc, output:""};
    var match = input.match(/^(\S+)(?:\s+([\s\S]*))?$/);
    var name = match[1].toLowerCase(), args = match[2] || "", files = doc.files;
    if (name === "help") return {doc:doc, output:[
      "Mini Shell：只操作浏览器虚拟工作区，不执行系统命令。",
      "help                 显示帮助",
      "pwd                  显示虚拟路径",
      "ls [前缀]             列出文件",
      "cat <路径>            读取文本",
      "touch <路径>          新建空文件",
      "write <路径> <文本>   写入文本",
      "rm <路径>             删除虚拟文件",
      "whoami               显示虚拟身份",
      "info                 显示 L0 状态",
      "clear                清空终端输出"
    ].join("\n")};
    if (name === "clear") return {doc:doc, output:"", clear:true};
    if (name === "pwd") return {doc:doc, output:"/workspace"};
    if (name === "whoami") return {doc:doc, output:"browser-mini（虚拟身份；不代表 Windows 系统账户）"};
    if (name === "info") return {doc:doc, output:"运行级别：L0 Browser-only\n存储文件："+files.length+
      "\n系统命令：不可用\n本地服务：未连接"};
    if (name === "ls") {
      var prefix = args.trim().replace(/^\/+|\/+$/g, "");
      var listed = files.filter(function (file) { return !prefix || file.path.indexOf(prefix) === 0; })
        .map(function (file) { return file.path; }).sort();
      return {doc:doc, output:listed.length ? listed.join("\n") : "(空)"};
    }
    if (name === "cat") {
      if (!args.trim()) return {doc:doc, output:"用法：cat <路径>"};
      var target;
      try { target = pathOf(args); } catch (_) { return {doc:doc, output:"路径无效"}; }
      var found = files.find(function (file) { return file.path === target; });
      return {doc:doc, output:found ? found.text : "文件不存在："+target};
    }
    if (name === "touch") {
      if (!args.trim()) return {doc:doc, output:"用法：touch <路径>"};
      try {
        var touchPath = pathOf(args);
        if (files.some(function (file) { return file.path === touchPath; }))
          return {doc:doc, output:"文件已存在："+touchPath};
        return {doc:upsert(doc, touchPath, ""), output:"已创建："+touchPath};
      } catch (error) { return {doc:doc, output:error.message}; }
    }
    if (name === "write") {
      var writeMatch = args.match(/^(\S+)\s+([\s\S]*)$/);
      if (!writeMatch) return {doc:doc, output:"用法：write <路径> <文本>"};
      try {
        var writePath = pathOf(writeMatch[1]);
        return {doc:upsert(doc, writePath, writeMatch[2]), output:"已写入："+writePath};
      } catch (error) { return {doc:doc, output:error.message}; }
    }
    if (name === "rm") {
      if (!args.trim()) return {doc:doc, output:"用法：rm <路径>"};
      try {
        var removePath = pathOf(args);
        if (!files.some(function (file) { return file.path === removePath; }))
          return {doc:doc, output:"文件不存在："+removePath};
        return {
          doc:validate({version:1, files:files.filter(function (file) { return file.path !== removePath; })}),
          output:"已删除虚拟文件："+removePath
        };
      } catch (error) { return {doc:doc, output:error.message}; }
    }
    return {doc:doc, output:"未知命令。Mini Shell 只支持 help、pwd、ls、cat、touch、write、rm、whoami、info、clear。"};
  }

  function runLocalSmoke(env, timeoutMs) {
    env = env || {};
    var timeout = timeoutMs || 3000;
    var key = "wb-l0-smoke-" + Date.now() + "-" + Math.random().toString(36).slice(2);
    var value = "web-bridge-l0-ok";
    function unsupported() { return {status:"API 不可用"}; }
    function requestResult(request) {
      return new Promise(function (resolve, reject) {
        request.onsuccess = function () { resolve(request.result); };
        request.onerror = function () { reject(request.error || new Error("请求失败")); };
      });
    }
    async function testLocalStorage() {
      var storage = env.localStorage;
      if (!storage) return unsupported();
      try {
        storage.setItem(key, value);
        if (storage.getItem(key) !== value) throw new Error("读回不一致");
      } finally { try { storage.removeItem(key); } catch (_) {} }
    }
    async function testIndexedDB() {
      if (!env.indexedDB) return unsupported();
      var request = env.indexedDB.open(key, 1);
      request.onupgradeneeded = function () { request.result.createObjectStore("probe"); };
      var db = await requestResult(request);
      try {
        await new Promise(function (resolve, reject) {
          var transaction = db.transaction("probe", "readwrite"), store = transaction.objectStore("probe"), read;
          transaction.oncomplete = function () {
            if (read && read.result === value) resolve();
            else reject(new Error("读回不一致"));
          };
          transaction.onerror = transaction.onabort = function () {
            reject(transaction.error || new Error("事务失败"));
          };
          store.put(value, "test");
          read = store.get("test");
        });
      } finally {
        db.close();
        await new Promise(function (resolve) {
          try {
            var deletion = env.indexedDB.deleteDatabase(key);
            deletion.onsuccess = deletion.onerror = deletion.onblocked = resolve;
          } catch (_) { resolve(); }
        });
      }
    }
    async function testOPFS() {
      var storage = env.navigator && env.navigator.storage;
      if (!storage || typeof storage.getDirectory !== "function") return unsupported();
      var root = await storage.getDirectory(), fileName = key + ".txt", writer;
      try {
        var handle = await root.getFileHandle(fileName, {create:true});
        writer = await handle.createWritable();
        await writer.write(value);
        await writer.close();
        writer = null;
        if (await (await handle.getFile()).text() !== value) throw new Error("读回不一致");
      } finally {
        if (writer && typeof writer.abort === "function") {
          try { await writer.abort(); } catch (_) {}
        }
        try { await root.removeEntry(fileName); } catch (_) {}
      }
    }
    async function testWebCrypto() {
      if (!env.crypto || !env.crypto.subtle || typeof env.TextEncoder !== "function") return unsupported();
      var bytes = new env.TextEncoder().encode("abc");
      var digest = await env.crypto.subtle.digest("SHA-256", bytes);
      var hex = Array.prototype.map.call(new Uint8Array(digest), function (byte) {
        return ("0" + byte.toString(16)).slice(-2);
      }).join("");
      if (hex !== "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        throw new Error("摘要结果不一致");
    }
    async function testWebAssembly() {
      if (!env.WebAssembly || typeof env.WebAssembly.instantiate !== "function") return unsupported();
      var bytes = new Uint8Array([
        0,97,115,109,1,0,0,0,1,5,1,96,0,1,127,3,2,1,0,
        7,7,1,3,114,117,110,0,0,10,6,1,4,0,65,42,11
      ]);
      var result = await env.WebAssembly.instantiate(bytes);
      if (!result.instance || result.instance.exports.run() !== 42) throw new Error("WASM 执行结果不一致");
    }
    var checks = [
      ["localStorage", testLocalStorage],
      ["IndexedDB", testIndexedDB],
      ["OPFS", testOPFS],
      ["WebCrypto", testWebCrypto],
      ["WebAssembly", testWebAssembly]
    ];
    return Promise.all(checks.map(function (check) {
      var timer;
      var timeoutResult = new Promise(function (resolve) {
        timer = setTimeout(function () { resolve({status:"超时，未确认"}); }, timeout);
      });
      return Promise.race([
        Promise.resolve().then(check[1]).then(function (result) { return result && result.status ? result : {status:"通过"}; }),
        timeoutResult
      ]).catch(function (error) {
        var name = error && error.name ? error.name : "Error";
        var restricted = /^(SecurityError|NotAllowedError|QuotaExceededError)$/.test(name);
        var unsupportedName = /^(NotSupportedError|InvalidStateError)$/.test(name);
        return {status:restricted ? "受限" : unsupportedName ? "API 不可用" : "失败", reason:name};
      }).finally(function () { clearTimeout(timer); }).then(function (result) {
        return {name:check[0], status:result.status, reason:result.reason || ""};
      });
    }));
  }

  function capabilities() {
    var nav = g.navigator || {}, storage = nav.storage || {};
    return [
      ["JavaScript", true],
      ["安全上下文", g.isSecureContext === true],
      ["Fetch API（仅检测存在）", typeof g.fetch === "function"],
      ["WebSocket API（仅检测存在）", typeof g.WebSocket === "function"],
      ["WebRTC API（仅检测存在）", typeof g.RTCPeerConnection === "function"],
      ["Web Worker API（仅检测存在）", typeof g.Worker === "function"],
      ["IndexedDB API", !!g.indexedDB],
      ["OPFS API", typeof storage.getDirectory === "function"],
      ["WebCrypto API", !!(g.crypto && g.crypto.subtle)],
      ["WebAssembly API", !!g.WebAssembly],
      ["Service Worker API（仅检测存在）", !!nav.serviceWorker]
    ].map(function (item) {
      return {name:item[0], status:item[1] ? "API 存在（实际能力另行验证）" : "未提供或被限制"};
    });
  }

  g.WBMiniCore = {
    pathOf:pathOf, validate:validate, upsert:upsert, memoryAdapter:memoryAdapter,
    runMiniCommand:runMiniCommand, runLocalSmoke:runLocalSmoke,
    capabilities:capabilities, chooseStorage:chooseStorage
  };
  if (!g.document) return;

  var d = g.document, root = d.getElementById("app") || d.body;
  var style = d.createElement("style");
  style.textContent =
    ":root{color-scheme:light dark}body{margin:0;font:14px/1.55 system-ui,sans-serif;background:#f3f5f9;color:#172033}" +
    "#app{padding:0!important;max-width:none!important;margin:0!important}.wb-mini{max-width:1080px;margin:auto;padding:22px 16px}" +
    ".wb-mini h1{font-size:23px;margin:0}.wb-mini h2{font-size:18px;margin:0 0 10px}" +
    ".wb-mini header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}" +
    ".wb-mini .sub{color:#64748b}.wb-mini nav,.wb-mini .actions{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}" +
    ".wb-mini button,.wb-mini input,.wb-mini textarea{font:inherit;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:8px;padding:9px 11px;background:#fff;color:#172033}" +
    ".wb-mini button{cursor:pointer}.wb-mini button:disabled{opacity:.45;cursor:default}" +
    ".wb-mini button[aria-current=true],.wb-mini .primary{background:#244e9a;color:#fff;border-color:#244e9a}" +
    ".wb-mini section{background:#fff;border:1px solid #d9e0ea;border-radius:12px;padding:17px;margin:12px 0}" +
    ".wb-mini .workspace{display:grid;grid-template-columns:minmax(160px,1fr) minmax(0,2.4fr);gap:14px}" +
    ".wb-mini .filelist{display:grid;gap:6px;align-content:start}.wb-mini .filelist button{text-align:left;overflow-wrap:anywhere}" +
    ".wb-mini textarea{width:100%;min-height:210px;font-family:ui-monospace,monospace;resize:vertical}" +
    ".wb-mini #editor{min-height:320px}.wb-mini #backup-text{min-height:130px}.wb-mini #shell-output{min-height:240px;background:#111827;color:#d1fae5}" +
    ".wb-mini input[type=text]{width:100%}.wb-mini label{display:block;margin:9px 0 4px}" +
    ".wb-mini .pill{font-size:12px;border:1px solid #cbd5e1;border-radius:20px;padding:4px 9px}" +
    ".wb-mini .status{min-height:22px;overflow-wrap:anywhere}.wb-mini pre{white-space:pre-wrap;overflow-wrap:anywhere}" +
    ".wb-mini [hidden]{display:none!important}@media(max-width:680px){.wb-mini{padding:15px 10px}.wb-mini .workspace{grid-template-columns:1fr}.wb-mini section{padding:12px}}" +
    "@media(prefers-color-scheme:dark){body{background:#111827;color:#e5e7eb}.wb-mini section,.wb-mini button,.wb-mini input,.wb-mini textarea{background:#1f2937;color:#e5e7eb;border-color:#475569}.wb-mini .sub{color:#a5b4c8}.wb-mini .pill{border-color:#64748b}}";
  d.head.appendChild(style);

  root.innerHTML =
    '<main class="wb-mini">' +
    '<header><div><h1>Web Bridge Mini</h1><div class="sub">L0 · 当前浏览器内运行 · 不依赖本地服务</div></div><span class="pill" id="mode">Browser-only</span></header>' +
    '<nav aria-label="工作区"><button data-tab="home">概览</button><button data-tab="workspace">虚拟文件</button><button data-tab="shell">Mini Shell</button><button data-tab="diag">环境诊断</button><button data-tab="tools">文本工具</button></nav>' +
    '<div id="status" class="status" role="status" aria-live="polite"></div>' +
    '<section data-page="home"><h2>浏览器工作区</h2><p>这里是浏览器私有虚拟文件系统，不是 Windows 磁盘，也不会访问宿主文件。</p>' +
    '<p id="storage-state">正在初始化存储…</p><div class="actions"><button data-go="workspace" class="primary">打开虚拟文件</button><button data-go="diag">运行环境诊断</button><button data-go="shell">打开 Mini Shell</button></div>' +
    '<p class="sub">L0 不连接 59997、18998、18999，不扫描网络，不调用系统组件。浏览器权限不可用时自动降级到内存。</p></section>' +
    '<section data-page="workspace" hidden><h2>虚拟文件与文本编辑</h2><div class="actions"><button id="new-file">新建文件</button><button id="save-file" class="primary">保存</button><button id="discard-file">放弃修改</button><button id="delete-file">删除</button><button id="cancel-delete" hidden>取消删除</button></div>' +
    '<div class="workspace"><div><div id="files" class="filelist"></div><p class="sub">文件保存在当前网站的浏览器私有存储中。</p></div><div><label for="path">虚拟路径</label><input id="path" type="text" value="notes.txt" autocomplete="off" spellcheck="false"><label for="editor">文本内容</label><textarea id="editor" spellcheck="false"></textarea><p class="sub" id="edit-state">未修改</p></div></div>' +
    '<h3>文本备份与恢复</h3><div class="actions"><button id="make-backup">生成备份文本</button><button id="restore-backup">从文本恢复</button></div><textarea id="backup-text" spellcheck="false" placeholder="备份 JSON 将显示在这里；也可以粘贴之前保存的 JSON 文本。"></textarea>' +
    '<p class="sub">不使用文件选择器、剪贴板 API 或下载。备份只在当前页面文本框中生成。</p></section>' +
    '<section data-page="shell" hidden><h2>Mini Shell</h2><p>这是虚拟工作区命令行，不是系统终端。只支持有限的文件操作命令，不执行 PowerShell、CMD、Python 或任意 JavaScript。</p>' +
    '<label for="shell-command">命令</label><input id="shell-command" type="text" placeholder="输入 help 查看命令" autocomplete="off" spellcheck="false"><div class="actions"><button id="run-command" class="primary">运行</button><button id="clear-terminal">清空输出</button></div>' +
    '<textarea id="shell-output" readonly spellcheck="false">Mini Shell 已就绪。输入 help 查看支持的命令。</textarea></section>' +
    '<section data-page="diag" hidden><h2>环境诊断</h2><div class="actions"><button id="refresh-diag">刷新能力列表</button><button id="run-smoke" class="primary">运行当前页自检</button></div>' +
    '<pre id="diag-out"></pre><label for="smoke-report">本地自检报告（可在当前页面查看和选择文本）</label><textarea id="smoke-report" readonly spellcheck="false">尚未运行。</textarea>' +
    '<p class="sub">自检只测试浏览器私有存储、WebCrypto 和 WebAssembly；不会访问网络、局域网、宿主文件或系统进程。</p></section>' +
    '<section data-page="tools" hidden><h2>文本工具</h2><label for="tool-input">输入文本</label><textarea id="tool-input" placeholder="输入文本、JSON 或 Base64"></textarea>' +
    '<div class="actions"><button id="encode">Base64 编码</button><button id="decode">Base64 解码</button><button id="hash">SHA-256</button><button id="format-json">JSON 格式化</button></div>' +
    '<label for="tool-output">处理结果</label><textarea id="tool-output" readonly></textarea></section></main>';

  function el(id) { return d.getElementById(id); }
  function tell(message) { el("status").textContent = String(message); }
  function errorText(error) { return error && error.message ? error.message : String(error); }
  function tab(name) {
    Array.prototype.forEach.call(root.querySelectorAll("[data-page]"), function (page) {
      page.hidden = page.getAttribute("data-page") !== name;
    });
    Array.prototype.forEach.call(root.querySelectorAll("[data-tab]"), function (button) {
      button.setAttribute("aria-current", String(button.getAttribute("data-tab") === name));
    });
  }
  Array.prototype.forEach.call(root.querySelectorAll("[data-tab],[data-go]"), function (button) {
    button.onclick = function () {
      var target = button.getAttribute("data-tab") || button.getAttribute("data-go");
      if (target === "workspace" && dirty) {
        tell("当前编辑尚未保存。请先保存或放弃修改，再切换文件。");
        return;
      }
      tab(target);
    };
  });

  var doc = {version:1, files:[]}, store = null, queue = Promise.resolve();
  var selected = "", dirty = false, ready = false, deletePending = false;

  function redraw() {
    var list = el("files");
    list.textContent = "";
    doc.files.slice().sort(function (a, b) { return a.path.localeCompare(b.path); }).forEach(function (file) {
      var button = d.createElement("button");
      button.textContent = file.path;
      button.setAttribute("aria-current", String(selected === file.path));
      button.onclick = function () {
        if (dirty) { tell("当前编辑尚未保存。请先保存或放弃修改。"); return; }
        openFile(file);
      };
      list.appendChild(button);
    });
    el("storage-state").textContent = "存储：" + (store ? store.name : "未就绪") +
      " · " + doc.files.length + " 个文本文件";
    el("edit-state").textContent = dirty ? "有未保存修改" : "未修改";
    el("delete-file").disabled = !selected;
  }
  function openFile(file) {
    selected = file.path;
    el("path").value = file.path;
    el("editor").value = file.text;
    dirty = false;
    deletePending = false;
    el("delete-file").textContent = "删除";
    el("cancel-delete").hidden = true;
    redraw();
  }
  function persist(next) {
    if (!ready || !store) return Promise.reject(new Error("存储尚未就绪"));
    var operation = queue.catch(function () {}).then(function () { return store.save(next); })
      .then(function () { doc = next; redraw(); });
    queue = operation;
    return operation;
  }
  function saveCurrent() {
    try {
      var path = pathOf(el("path").value), text = el("editor").value;
      var next = upsert(doc, path, text);
      return persist(next).then(function () {
        selected = path; dirty = false; deletePending = false; redraw();
        tell("已保存到浏览器私有工作区：" + path);
      });
    } catch (error) { return Promise.reject(error); }
  }
  el("path").oninput = el("editor").oninput = function () { dirty = true; redraw(); };
  el("new-file").onclick = function () {
    if (dirty) { tell("当前编辑尚未保存。请先保存或放弃修改，再新建文件。"); return; }
    var name = "notes.txt", index = 2;
    while (doc.files.some(function (file) { return file.path === name; })) name = "notes-" + index++ + ".txt";
    selected = ""; el("path").value = name; el("editor").value = ""; dirty = true;
    deletePending = false; redraw(); tell("新文件草稿已创建；点击保存后写入浏览器工作区。");
  };
  el("save-file").onclick = function () { saveCurrent().catch(function (error) { tell(errorText(error)); }); };
  el("discard-file").onclick = function () {
    if (selected) {
      var current = doc.files.find(function (file) { return file.path === selected; });
      if (current) openFile(current);
      else openFile({path:selected, text:""});
    } else { el("editor").value = ""; dirty = false; redraw(); }
    tell("已放弃未保存修改。");
  };
  el("delete-file").onclick = function () {
    if (!selected) { tell("请先选择一个已保存的虚拟文件。"); return; }
    if (!deletePending) {
      deletePending = true; el("delete-file").textContent = "再次点击确认删除";
      el("cancel-delete").hidden = false; tell("再次点击“确认删除”才会删除虚拟文件。"); return;
    }
    var target = selected;
    var next = validate({version:1, files:doc.files.filter(function (file) { return file.path !== target; })});
    persist(next).then(function () {
      selected = ""; el("path").value = "notes.txt"; el("editor").value = ""; dirty = false;
      deletePending = false; el("delete-file").textContent = "删除"; el("cancel-delete").hidden = true;
      redraw(); tell("已删除虚拟文件：" + target);
    }).catch(function (error) { tell(errorText(error)); });
  };
  el("cancel-delete").onclick = function () {
    deletePending = false; el("delete-file").textContent = "删除";
    el("cancel-delete").hidden = true; tell("已取消删除。");
  };
  el("make-backup").onclick = function () {
    if (dirty) { tell("当前编辑尚未保存。请先保存或放弃修改，再生成备份。"); return; }
    el("backup-text").value = JSON.stringify(doc, null, 2);
    tell("备份 JSON 已生成在文本框中；不会下载或访问剪贴板。");
  };
  el("restore-backup").onclick = function () {
    if (dirty) { tell("当前编辑尚未保存。请先保存或放弃修改，再恢复备份。"); return; }
    try {
      var next = validate(JSON.parse(el("backup-text").value));
      persist(next).then(function () {
        selected = ""; el("path").value = "notes.txt"; el("editor").value = ""; dirty = false;
        redraw(); tell("已从文本备份恢复 " + doc.files.length + " 个文件。");
      }).catch(function (error) { tell(errorText(error)); });
    } catch (error) { tell("备份无效：" + errorText(error)); }
  };

  function diag() {
    var lines = capabilities().map(function (item) { return item.name + "： " + item.status; });
    var embedded = false;
    try { embedded = g.top !== g.self; } catch (_) { embedded = true; }
    lines.push("当前来源：" + (g.location && g.location.origin || "未知"));
    lines.push("来源协议：" + (g.location && g.location.protocol || "未知"));
    lines.push("页面位置：" + (embedded ? "iframe" : "顶层页面"));
    lines.push("运行级别：L0 Browser-only");
    lines.push("本地服务：未连接、未探测");
    lines.push("局域网：未扫描");
    lines.push("宿主文件与系统进程：未访问");
    lines.push("系统命令执行：不提供");
    lines.push("文件选择器、剪贴板和下载：不使用");
    lines.push("当前存储：" + (store ? store.name : "未就绪"));
    el("diag-out").textContent = lines.join("\n");
    if (g.navigator && g.navigator.storage && typeof g.navigator.storage.estimate === "function") {
      g.navigator.storage.estimate().then(function (estimate) {
        el("diag-out").textContent += "\n站点存储估算：" +
          Math.round((estimate.usage || 0) / 1024) + " KiB / " +
          Math.round((estimate.quota || 0) / 1024) + " KiB";
      }).catch(function () {});
    }
  }
  el("refresh-diag").onclick = diag;
  el("run-smoke").onclick = function () {
    var button = this, output = el("smoke-report");
    button.disabled = true; output.value = "正在检测浏览器私有能力…";
    runLocalSmoke(g).then(function (rows) {
      var report = {
        level:"L0 Browser-only", generatedAt:new Date().toISOString(),
        secureContext:g.isSecureContext === true, storage:store ? store.name : "未就绪",
        results:rows,
        boundaries:[
          "未访问宿主文件或系统进程",
          "未发送网络请求或扫描局域网",
          "未连接本地 Agent 或远程执行服务",
          "未调用文件选择器、剪贴板、下载或弹窗"
        ]
      };
      output.value = JSON.stringify(report, null, 2);
      tell("当前页自检完成；报告保留在本页面。");
    }).catch(function () {
      output.value = "自检未完成。无法据此判断宿主沙箱规则是否完备。";
      tell("自检未完成。");
    }).finally(function () { button.disabled = false; });
  };

  function appendShell(text) {
    var output = el("shell-output");
    output.value += (output.value ? "\n" : "") + String(text);
    output.scrollTop = output.scrollHeight;
  }
  function executeShell() {
    var command = el("shell-command").value;
    if (!command.trim()) return;
    el("shell-command").value = "";
    var result;
    try { result = runMiniCommand(doc, command); }
    catch (error) { appendShell("> " + command + "\n" + errorText(error)); return; }
    if (result.clear) { el("shell-output").value = ""; return; }
    var commit = result.doc === doc ? Promise.resolve() : persist(result.doc);
    commit.then(function () { appendShell("> " + command + "\n" + result.output); })
      .catch(function (error) { appendShell("> " + command + "\n保存失败：" + errorText(error)); });
  }
  el("run-command").onclick = executeShell;
  el("shell-command").onkeydown = function (event) {
    if (event.key === "Enter") { event.preventDefault(); executeShell(); }
  };
  el("clear-terminal").onclick = function () { el("shell-output").value = ""; };

  function setToolOutput(value) { el("tool-output").value = String(value); }
  el("encode").onclick = function () {
    try {
      var bytes = new TextEncoder().encode(el("tool-input").value), raw = "";
      for (var i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i]);
      setToolOutput(g.btoa(raw));
    } catch (error) { tell(errorText(error)); }
  };
  el("decode").onclick = function () {
    try {
      var raw = g.atob(el("tool-input").value.trim()), bytes = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      setToolOutput(new TextDecoder("utf-8", {fatal:true}).decode(bytes));
    } catch (error) { tell("Base64 解码失败：" + errorText(error)); }
  };
  el("hash").onclick = function () {
    if (!g.crypto || !g.crypto.subtle) { tell("当前环境不提供 WebCrypto。"); return; }
    g.crypto.subtle.digest("SHA-256", new TextEncoder().encode(el("tool-input").value))
      .then(function (digest) {
        setToolOutput(Array.prototype.map.call(new Uint8Array(digest), function (byte) {
          return ("0" + byte.toString(16)).slice(-2);
        }).join(""));
      }).catch(function (error) { tell(errorText(error)); });
  };
  el("format-json").onclick = function () {
    try { setToolOutput(JSON.stringify(JSON.parse(el("tool-input").value), null, 2)); }
    catch (error) { tell("JSON 格式无效：" + errorText(error)); }
  };

  tab("home");
  diag();
  chooseStorage().then(function (adapter) {
    store = adapter;
    return adapter.load();
  }).then(function (value) {
    if (value !== undefined) doc = validate(value);
    ready = true; redraw(); diag(); tell("L0 工作区已就绪。");
  }).catch(function (error) {
    store = memoryAdapter(); ready = true; doc = {version:1, files:[]};
    redraw(); diag();
    tell("已有浏览器存储无法读取，未覆盖原数据；当前改用临时内存工作区。原因：" +
      (error && error.name ? error.name : "读取失败"));
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
