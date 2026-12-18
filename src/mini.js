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
      "\n系统命令：不可用"};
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

  function available(read) { try { return !!read(); } catch (_) { return false; } }
  function capabilities() {
    var nav = g.navigator || {};
    return [
      ["JavaScript", true],
      ["安全上下文", g.isSecureContext === true],
      ["Fetch API（仅检测存在）", typeof g.fetch === "function"],
      ["WebSocket API（仅检测存在）", typeof g.WebSocket === "function"],
      ["WebRTC API（仅检测存在）", typeof g.RTCPeerConnection === "function"],
      ["Web Worker API（仅检测存在）", typeof g.Worker === "function"],
      ["IndexedDB API", available(function () { return g.indexedDB; })],
      ["OPFS API", available(function () { return nav.storage && typeof nav.storage.getDirectory === "function"; })],
      ["WebCrypto API", available(function () { return g.crypto && g.crypto.subtle; })],
      ["WebAssembly API", !!g.WebAssembly],
      ["Service Worker API（仅检测存在）", available(function () { return nav.serviceWorker; })]
    ].map(function (item) {
      return {name:item[0], status:item[1] ? "API 存在（实际能力另行验证）" : "未提供或被限制"};
    });
  }

  g.WBMiniCore = {
    pathOf:pathOf, validate:validate, upsert:upsert, memoryAdapter:memoryAdapter,
    runMiniCommand:runMiniCommand, runLocalSmoke:runLocalSmoke,
    capabilities:capabilities, chooseStorage:chooseStorage
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
