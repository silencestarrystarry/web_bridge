/* Web Bridge Browser Mini. Classic script; no backend, dependencies or automatic network probes. */
(function (g) {
  "use strict";
  var MAX_FILE = 2 * 1024 * 1024, MAX_TOTAL = 8 * 1024 * 1024, MAX_FILES = 256;
  var own = function (obj, k) { return Object.prototype.hasOwnProperty.call(obj, k); };
  function pathOf(value) {
    var p = String(value || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
    var parts = p.split("/");
    if (!p || p.length > 240 || parts.some(function (x) {
      return !x || x === "." || x === ".." || /[\x00-\x1f<>:"|?*]/.test(x);
    })) throw new Error("无效的工作区路径");
    return p;
  }
  function byteLength(s) { return new Blob([s]).size; }
  function validate(input) {
    if (!input || input.version !== 1 || !Array.isArray(input.files) || input.files.length > MAX_FILES)
      throw new Error("工作区格式或数量无效");
    var seen = Object.create(null), total = 0;
    return { version: 1, files: input.files.map(function (f) {
      if (!f || typeof f.text !== "string") throw new Error("文件内容必须是文本");
      var path = pathOf(f.path), size = byteLength(f.text);
      if (own(seen, path) || size > MAX_FILE || (total += size) > MAX_TOTAL)
        throw new Error("文件重复或超过工作区容量");
      seen[path] = true;
      return { path: path, text: f.text };
    }) };
  }
  function upsert(doc, path, text) {
    path = pathOf(path);
    var files = doc.files.filter(function (f) { return f.path !== path; });
    files.push({ path: path, text: String(text) });
    return validate({ version: 1, files: files });
  }
  function readText(file) {
    if (file.size > MAX_TOTAL) return Promise.reject(new Error("文件过大"));
    if (typeof file.text === "function") return file.text();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { reject(r.error || new Error("读取失败")); };
      r.readAsText(file);
    });
  }
  function dbOpen() {
    return new Promise(function (resolve, reject) {
      var req;
      try { req = g.indexedDB.open("wb-browser-mini-v1", 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () { req.result.createObjectStore("workspace"); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("IndexedDB 不可用")); };
      req.onblocked = function () { reject(new Error("数据库被占用")); };
    });
  }
  function idbAdapter() {
    return dbOpen().then(function (db) {
      function transact(write, value) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction("workspace", write ? "readwrite" : "readonly");
          var req = write ? tx.objectStore("workspace").put(value, "current") : tx.objectStore("workspace").get("current");
          tx.oncomplete = function () { resolve(write ? undefined : req.result); };
          tx.onerror = tx.onabort = function () { reject(tx.error || new Error("存储失败")); };
        });
      }
      return { name: "IndexedDB", load: function () { return transact(false); },
        save: function (v) { return transact(true, v); } };
    });
  }
  function opfsAdapter() {
    if (!g.navigator.storage || !g.navigator.storage.getDirectory) return Promise.reject(new Error("OPFS 不支持"));
    return g.navigator.storage.getDirectory().then(function (root) {
      return { name: "OPFS",
        load: function () {
          return root.getFileHandle("wb-mini-workspace-v1.json").then(function (h) {
            return h.getFile().then(function (f) { return readText(f); }).then(JSON.parse);
          }).catch(function (e) { if (e.name === "NotFoundError") return undefined; throw e; });
        },
        save: function (v) {
          return root.getFileHandle("wb-mini-workspace-v1.json", {create:true}).then(function (h) {
            return h.createWritable().then(function (w) {
              return w.write(JSON.stringify(v)).then(function () { return w.close(); }).catch(function (e) {
                return Promise.resolve(w.abort()).catch(function () {}).then(function () { throw e; });
              });
            });
          });
        }
      };
    });
  }
  function memoryAdapter() {
    var value;
    return {name:"内存（刷新将丢失）",load:function(){return Promise.resolve(value);},
      save:function(v){value=v;return Promise.resolve();}};
  }
  function chooseStorage() {
    /* Existing but unreadable data is never silently replaced: load failures propagate. */
    return opfsAdapter().catch(function(){return idbAdapter();}).catch(memoryAdapter);
  }
  function capabilities() {
    var n=g.navigator || {}, st=n.storage || {};
    return [
      ["安全上下文", g.isSecureContext === true],
      ["文件选择", typeof g.FileReader === "function"],
      ["文件打开授权", typeof g.showOpenFilePicker === "function"],
      ["目录授权", typeof g.showDirectoryPicker === "function"],
      ["文件保存授权", typeof g.showSaveFilePicker === "function"],
      ["OPFS", typeof st.getDirectory === "function"],
      ["IndexedDB", typeof g.indexedDB !== "undefined"],
      ["WebCrypto", !!(g.crypto && g.crypto.subtle)],
      ["Service Worker", !!n.serviceWorker],
      ["Fetch", typeof g.fetch === "function"],
      ["剪贴板", !!n.clipboard]
    ].map(function (x) {return {name:x[0],status:x[1]?"API 存在（权限另行验证）":"未提供或被限制"};});
  }
  function classifyHealth(data) {
    if (data && data.ok === true && data.auth === "ed25519-v1" &&
        typeof data.version === "string" && Array.isArray(data.capabilities))
      return {status:"compatible",message:"收到兼容的健康响应；尚未认证服务身份或授权"};
    return {status:"unrecognized",message:"收到 HTTP 响应，但未确认 Web Bridge 协议"};
  }
  function probeKnownAgent(origin, fetcher, timeout) {
    /* Only the known loopback health endpoint. No port scan, credentials, redirects or commands. */
    if (["http://127.0.0.1:18999","http://localhost:18999"].indexOf(origin)<0)
      return Promise.reject(new Error("仅支持明确列出的本机 Agent 健康地址"));
    var controller=typeof g.AbortController==="function"?new g.AbortController():null;
    var timer, done=false;
    return new Promise(function(resolve) {
      function finish(result) {if(done)return;done=true;clearTimeout(timer);resolve(result);}
      timer=setTimeout(function(){if(controller)controller.abort();finish({status:"unknown",message:"超时；端口状态不确定"});},timeout||2500);
      var opts={method:"GET",mode:"cors",credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer"};
      if(controller)opts.signal=controller.signal;
      Promise.resolve().then(function(){return fetcher(origin+"/api/health",opts);})
        .then(function(r){if(!r.ok)return {status:"unrecognized",message:"HTTP "+r.status+"；未确认服务"};
          return r.json().then(classifyHealth).catch(function(){return {status:"unrecognized",message:"响应不是兼容的健康 JSON"};});})
        .then(finish).catch(function(){finish({status:"unknown",message:"请求失败；可能是服务离线、浏览器策略、CORS 或网络错误"});});
    });
  }
  g.WBMiniCore={pathOf:pathOf,validate:validate,upsert:upsert,classifyHealth:classifyHealth,probeKnownAgent:probeKnownAgent,memoryAdapter:memoryAdapter};
  if (!g.document) return;
  var d=g.document, root=d.getElementById("app") || d.body;
  var style=d.createElement("style");
  style.textContent=":root{color-scheme:light dark}body{margin:0;font:14px/1.55 system-ui,sans-serif;background:#f4f6fa;color:#182235}#app{padding:0!important;max-width:none!important;margin:0!important}.wb-mini{max-width:1080px;margin:auto;padding:24px 16px}.wb-mini h1{font-size:24px;margin:0}.wb-mini h2{font-size:18px;margin:0 0 10px}.wb-mini header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.wb-mini .sub{color:#64748b}.wb-mini nav,.wb-mini .actions{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}.wb-mini button,.wb-mini input,.wb-mini textarea,.wb-mini select{font:inherit;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:7px;padding:8px 10px;background:#fff;color:#182235}.wb-mini button{cursor:pointer}.wb-mini button:disabled{opacity:.45;cursor:default}.wb-mini button[aria-current=true],.wb-mini .primary{background:#234d9d;color:#fff;border-color:#234d9d}.wb-mini section{background:#fff;border:1px solid #dbe2ed;border-radius:12px;padding:18px;margin:12px 0}.wb-mini .grid{display:grid;grid-template-columns:minmax(180px,1fr) minmax(0,2.5fr);gap:14px}.wb-mini textarea{width:100%;min-height:220px;font-family:ui-monospace,monospace}.wb-mini input[type=text]{width:100%}.wb-mini .filelist{display:grid;gap:5px;align-content:start}.wb-mini .filelist button{text-align:left;overflow-wrap:anywhere}.wb-mini pre{white-space:pre-wrap;overflow-wrap:anywhere}.wb-mini .pill{font-size:12px;border:1px solid #cbd5e1;border-radius:20px;padding:4px 9px}.wb-mini .status{min-height:22px;overflow-wrap:anywhere}.wb-mini [hidden]{display:none!important}@media(max-width:680px){.wb-mini .grid{grid-template-columns:1fr}.wb-mini{padding:16px 10px}}@media(prefers-color-scheme:dark){body{background:#111827;color:#e5e7eb}.wb-mini section,.wb-mini button,.wb-mini input,.wb-mini textarea,.wb-mini select{background:#1f2937;color:#e5e7eb;border-color:#475569}.wb-mini .sub{color:#a5b4c8}}";
  d.head.appendChild(style);
  root.innerHTML='<main class="wb-mini"><header><div><h1>Web Bridge Mini</h1><div class="sub">浏览器原生工作区 · 无后端也能使用</div></div><span class="pill" id="mode">Browser Mini</span></header><nav aria-label="工作区"><button data-tab="home">概览</button><button data-tab="files">文件与编辑</button><button data-tab="diag">环境诊断</button><button data-tab="net">服务发现</button><button data-tab="tools">工具箱</button></nav><div id="status" class="status" role="status" aria-live="polite"></div><section data-page="home"><h2>本地工作区</h2><p>不连接系统服务也能创建、编辑、导入和导出文本文件。这里的工作区不是操作系统硬盘。</p><p id="storage-state">正在初始化存储…</p><div class="actions"><button data-go="files" class="primary">打开工作区</button><button id="offline">缓存离线入口</button></div><p class="sub">文件权限由浏览器和系统决定。离线缓存需要同源、安全上下文；清除站点数据可能删除工作区。</p></section><section data-page="files" hidden><h2>文件与编辑</h2><div class="actions"><button id="new">新建</button><button id="import">导入文本</button><button id="dir">授权目录</button><button id="backup">备份 JSON</button><button id="restore">恢复 JSON</button><input id="pick" type="file" multiple hidden><input id="restore-pick" type="file" accept=".json,application/json" hidden></div><div id="drop" class="sub">也可将文本文件拖到此区域（导入为副本）。</div><div class="grid"><div><div id="files" class="filelist"></div><div id="mounted"></div></div><div><label for="path">工作区相对路径</label><input id="path" type="text" value="notes.txt"><label for="editor">文本内容</label><textarea id="editor" spellcheck="false"></textarea><div class="actions"><button id="save" class="primary">保存到工作区</button><button id="export">导出文本</button><button id="saveas">授权另存为</button><button id="delete">删除工作区文件</button></div></div></div></section><section data-page="diag" hidden><h2>环境能力</h2><button id="refresh-diag">重新检测</button><pre id="diag-out"></pre><p class="sub">API 存在不等于已授权。未执行任意系统命令，也不枚举系统文件。</p></section><section data-page="net" hidden><h2>已知本机服务</h2><p>仅在你点击后对已知 Web Bridge 健康接口发起只读请求，不扫描其他端口。连接失败不能证明端口关闭。</p><select id="endpoint" aria-label="已知服务地址"><option>http://127.0.0.1:18999</option><option>http://localhost:18999</option></select><div class="actions"><button id="probe" class="primary">检测健康接口</button></div><pre id="net-out">尚未探测</pre><p class="sub">59997 / 18998 暂不提供未经认证的探测或执行通道。健康响应不会自动解锁完整控制能力。</p></section><section data-page="tools" hidden><h2>本地文本工具</h2><textarea id="tool-in" placeholder="输入文本"></textarea><div class="actions"><button id="encode">Base64 编码</button><button id="decode">Base64 解码</button><button id="hash">SHA-256</button><button id="json">JSON 格式化</button></div><textarea id="tool-out" readonly aria-label="工具输出"></textarea></section></main>';
  function el(id){return d.getElementById(id);}
  function tell(s){el("status").textContent=String(s);}
  function err(e){tell(e && e.message ? e.message : String(e));}
  function tab(name){
    Array.prototype.forEach.call(root.querySelectorAll("[data-page]"),function(x){x.hidden=x.getAttribute("data-page")!==name;});
    Array.prototype.forEach.call(root.querySelectorAll("[data-tab]"),function(x){x.setAttribute("aria-current",String(x.getAttribute("data-tab")===name));});
  }
  Array.prototype.forEach.call(root.querySelectorAll("[data-tab],[data-go]"),function(x){x.onclick=function(){tab(x.getAttribute("data-tab")||x.getAttribute("data-go"));};});
  var doc={version:1,files:[]}, store=null, queue=Promise.resolve(), selected="", dirty=false, ready=false;
  function redraw(){
    var list=el("files");list.textContent="";
    doc.files.slice().sort(function(a,b){return a.path.localeCompare(b.path);}).forEach(function(f){
      var b=d.createElement("button");b.textContent=f.path;b.setAttribute("aria-current",String(selected===f.path));
      b.onclick=function(){if(dirty&&!g.confirm("放弃未保存编辑？"))return;openFile(f);};list.appendChild(b);
    });
    el("storage-state").textContent="存储："+(store?store.name:"未就绪")+" · "+doc.files.length+" 个文本文件";
  }
  function openFile(f){selected=f.path;el("path").value=f.path;el("editor").value=f.text;dirty=false;redraw();}
  function persist(next) {
    if(!ready)return Promise.reject(new Error("存储未就绪；请先导出当前文本"));
    var operation=queue.catch(function(){}).then(function(){return store.save(next);}).then(function(){doc=next;redraw();});
    queue=operation;return operation;
  }
  function change(fn) {
    /* Serialize read-modify-write so parallel imports cannot overwrite each other. */
    if(!ready)return Promise.reject(new Error("存储未就绪"));
    var operation=queue.catch(function(){}).then(function(){var next=fn(doc);return store.save(next).then(function(){doc=next;redraw();});});
    queue=operation;return operation;
  }
  function download(name, content, type) {
    var url=g.URL.createObjectURL(new Blob([content],{type:type||"text/plain;charset=utf-8"})),a=d.createElement("a");
    a.href=url;a.download=name;a.style.display="none";d.body.appendChild(a);a.click();a.remove();
    setTimeout(function(){g.URL.revokeObjectURL(url);},30000);
  }
  function importFiles(files){
    var list=Array.prototype.slice.call(files);
    return list.reduce(function(p,f){return p.then(function(){
      if(f.size>MAX_FILE)throw new Error("文件过大："+f.name);
      return readText(f).then(function(t){
        if(t.indexOf("\u0000")>=0)throw new Error("不支持二进制文件："+f.name);
        return change(function(current){var path=pathOf(f.name),i=1;
          while(current.files.some(function(x){return x.path===path;}))path=pathOf("copy-"+(i++)+"-"+f.name);
          return upsert(current,path,t);});
      });
    });},Promise.resolve()).then(function(){tell("已导入文本副本");});
  }
  el("path").oninput=el("editor").oninput=function(){dirty=true;};
  el("new").onclick=function(){if(dirty&&!g.confirm("放弃未保存编辑？"))return;openFile({path:"notes.txt",text:""});selected="";redraw();el("path").focus();};
  el("save").onclick=function(){
    var path,text;
    try{path=pathOf(el("path").value);text=el("editor").value;}catch(e){err(e);return;}
    change(function(current){return upsert(current,path,text);}).then(function(){selected=path;dirty=el("editor").value!==text||el("path").value!==path;redraw();tell("已保存到 "+store.name);}).catch(err);
  };
  el("delete").onclick=function(){
    if(!selected||!g.confirm("删除工作区副本 "+selected+"？"))return;
    var old=selected;change(function(current){return {version:1,files:current.files.filter(function(f){return f.path!==old;})};}).then(function(){if(selected===old){openFile({path:"notes.txt",text:""});selected="";redraw();}tell("已删除工作区副本");}).catch(err);
  };
  el("import").onclick=function(){el("pick").click();};
  el("pick").onchange=function(){importFiles(this.files).catch(err);this.value="";};
  el("drop").ondragover=function(e){e.preventDefault();};
  el("drop").ondrop=function(e){e.preventDefault();importFiles(e.dataTransfer.files).catch(err);};
  el("export").onclick=function(){try{download(pathOf(el("path").value).split("/").pop(),el("editor").value);tell("已请求浏览器下载");}catch(e){err(e);}};
  el("backup").onclick=function(){download("web-bridge-workspace.json",JSON.stringify(doc,null,2),"application/json");tell("已请求下载已保存的工作区备份");};
  el("restore").onclick=function(){el("restore-pick").click();};
  el("restore-pick").onchange=function(){
    var f=this.files[0];this.value="";if(!f)return;
    readText(f).then(function(t){var next=validate(JSON.parse(t));if(!g.confirm("替换当前工作区？未保存编辑将丢失。"))return;
      return persist(next).then(function(){openFile({path:"notes.txt",text:""});selected="";redraw();tell("备份已恢复");});}).catch(err);
  };
  el("saveas").disabled=typeof g.showSaveFilePicker!=="function";
  el("saveas").onclick=function(){
    var text=el("editor").value;
    try{g.showSaveFilePicker({suggestedName:pathOf(el("path").value).split("/").pop()}).then(function(h){
      return h.createWritable().then(function(w){return w.write(text).then(function(){return w.close();}).catch(function(e){return Promise.resolve(w.abort()).catch(function(){}).then(function(){throw e;});});});
    }).then(function(){tell("已保存到你选择的文件");}).catch(err);}catch(e){err(e);}
  };
  el("dir").disabled=typeof g.showDirectoryPicker!=="function";
  el("dir").onclick=function(){
    g.showDirectoryPicker({mode:"read"}).then(function(handle){
      var area=el("mounted");area.textContent="授权目录："+handle.name;
      var it=handle.values(),count=0;
      function next(){return it.next().then(function(item){
        if(item.done||count++>=100)return;
        var h=item.value;if(h.kind==="file"){
          var b=d.createElement("button");b.textContent="导入 "+h.name;
          b.onclick=function(){h.getFile().then(function(f){return importFiles([f]);}).catch(err);};area.appendChild(b);
        }return next();
      });}return next();
    }).catch(err);
  };
  function diag(){
    var lines=capabilities().map(function(x){return x.name+"： "+x.status;});
    lines.push("当前来源："+location.origin,"当前存储："+(store?store.name:"未就绪"));
    el("diag-out").textContent=lines.join("\n");
    if(g.navigator.storage&&g.navigator.storage.estimate)g.navigator.storage.estimate().then(function(x){
      el("diag-out").textContent+="\n估计站点存储："+Math.round((x.usage||0)/1024)+" KiB / "+Math.round((x.quota||0)/1024)+" KiB";
    }).catch(function(){});
  }
  el("refresh-diag").onclick=diag;
  el("probe").onclick=function(){
    var button=this;button.disabled=true;el("net-out").textContent="正在检测…";
    probeKnownAgent(el("endpoint").value,function(url,opts){return g.fetch(url,opts);},2500)
      .then(function(r){el("net-out").textContent=r.message;}).catch(function(e){el("net-out").textContent=e.message;})
      .then(function(){button.disabled=false;});
  };
  function tool(fn){try{var result=fn(el("tool-in").value);Promise.resolve(result).then(function(v){el("tool-out").value=v;}).catch(err);}catch(e){err(e);}}
  el("encode").onclick=function(){tool(function(s){var bytes=new TextEncoder().encode(s),raw="";for(var i=0;i<bytes.length;i++)raw+=String.fromCharCode(bytes[i]);return btoa(raw);});};
  el("decode").onclick=function(){tool(function(s){var raw=atob(s),bytes=new Uint8Array(raw.length);for(var i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);return new TextDecoder("utf-8",{fatal:true}).decode(bytes);});};
  el("hash").onclick=function(){tool(function(s){if(!g.crypto||!g.crypto.subtle)throw new Error("当前环境不提供 WebCrypto");return g.crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)).then(function(b){return Array.prototype.map.call(new Uint8Array(b),function(n){return ("0"+n.toString(16)).slice(-2);}).join("");});});};
  el("json").onclick=function(){tool(function(s){return JSON.stringify(JSON.parse(s),null,2);});};
  el("offline").onclick=function(){
    try{
      var base=new URL(g.__WB_MINI_ROOT__||"./",location.href);
      if(!g.navigator.serviceWorker||base.origin!==location.origin||!g.isSecureContext)throw new Error("此入口不能注册同源离线缓存；当前页面仍可使用");
      g.navigator.serviceWorker.register(new URL("mini-sw.js",base).href,{scope:base.pathname}).then(function(){tell("已请求安装离线缓存；请在诊断中确认就绪。");}).catch(err);
    }catch(e){err(e);}
  };
  chooseStorage().then(function(s){store=s;return s.load();}).then(function(value){
    if(value!==undefined)doc=validate(value);
    ready=true;redraw();diag();
  }).catch(function(e){tell("已有存储无法读取，未覆盖任何数据："+e.message+"。仍可编辑并导出文本。");diag();});
  tab("home");diag();
})(typeof globalThis!=="undefined"?globalThis:window);
