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
      ["WebRTC", typeof g.RTCPeerConnection === "function" || typeof g.webkitRTCPeerConnection === "function"],
      ["Permissions API", !!n.permissions],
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
  var MAX_LAN_HOSTS = 256, MAX_LAN_PORTS = 16, MAX_LAN_PROBES = 1024;
  var UNSAFE_BROWSER_PORTS = [1,7,9,11,13,15,17,19,20,21,22,23,25,37,42,43,53,69,77,79,87,95,101,102,103,104,109,110,111,113,115,117,119,123,135,137,139,143,161,179,389,427,465,512,513,514,515,526,530,531,532,540,548,554,556,563,587,601,636,989,990,993,995,1719,1720,1723,2049,3659,4045,5060,5061,6000,6566,6665,6666,6667,6668,6669,6697,10080];
  function ipv4ToNumber(value) {
    var parts=String(value||"").trim().split(".");
    if(parts.length!==4)throw new Error("请输入标准 IPv4 地址");
    var nums=parts.map(function(part){
      if(!/^(0|[1-9][0-9]{0,2})$/.test(part))throw new Error("IPv4 地址格式无效");
      var n=Number(part);if(n>255)throw new Error("IPv4 地址段必须在 0–255 之间");return n;
    });
    return nums[0]*16777216+nums[1]*65536+nums[2]*256+nums[3];
  }
  function numberToIPv4(n) {
    return [Math.floor(n/16777216)%256,Math.floor(n/65536)%256,Math.floor(n/256)%256,n%256].join(".");
  }
  function isPrivateIPv4(n) {
    var a=Math.floor(n/16777216),b=Math.floor(n/65536)%256;
    return a===10||a===127||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===169&&b===254);
  }
  function parseLanTargets(value) {
    var s=String(value||"").trim(),start,end,summary;
    if(!s)throw new Error("请输入局域网 IPv4 地址、CIDR 网段或起止范围");
    if(s.indexOf("/")>=0){
      var cidr=s.split("/");
      if(cidr.length!==2||!/^(0|[1-9][0-9]?)$/.test(cidr[1]))throw new Error("CIDR 格式应为 192.168.1.0/24");
      var prefix=Number(cidr[1]),ip=ipv4ToNumber(cidr[0]);
      if(prefix<1||prefix>32)throw new Error("CIDR 前缀必须在 /1 到 /32 之间");
      var block=Math.pow(2,32-prefix),network=Math.floor(ip/block)*block,broadcast=network+block-1;
      start=prefix<=30?network+1:network;end=prefix<=30?broadcast-1:broadcast;
      summary=numberToIPv4(network)+"/"+prefix;
    }else if(s.indexOf("-")>=0){
      var range=s.split("-");
      if(range.length!==2)throw new Error("地址范围格式应为 192.168.1.10-192.168.1.50");
      start=ipv4ToNumber(range[0]);end=ipv4ToNumber(range[1]);summary=numberToIPv4(start)+"-"+numberToIPv4(end);
    }else{
      start=end=ipv4ToNumber(s);summary=numberToIPv4(start);
    }
    if(end<start)throw new Error("IPv4 范围的结束地址不能小于起始地址");
    var count=end-start+1;
    if(count>MAX_LAN_HOSTS)throw new Error("单次最多探测 "+MAX_LAN_HOSTS+" 个地址；请缩小网段或拆分范围");
    var hosts=[];
    for(var n=start;n<=end;n++){
      if(!isPrivateIPv4(n))throw new Error("仅允许 RFC1918 私网、回环或链路本地 IPv4 地址；不扫描公网");
      hosts.push(numberToIPv4(n));
    }
    return {hosts:hosts,count:count,summary:summary,first:numberToIPv4(start),last:numberToIPv4(end)};
  }
  function parseLanPorts(value) {
    var raw=String(value||"").trim().split(/[\s,;]+/).filter(Boolean);
    if(!raw.length)throw new Error("至少输入一个 HTTP/HTTPS 端口");
    var ports=[],skipped=[];
    raw.forEach(function(item){
      if(!/^[0-9]{1,5}$/.test(item))throw new Error("端口必须是 1–65535 的整数");
      var p=Number(item);if(p<1||p>65535)throw new Error("端口必须在 1–65535 之间");
      if(UNSAFE_BROWSER_PORTS.indexOf(p)>=0){if(skipped.indexOf(p)<0)skipped.push(p);return;}
      if(ports.indexOf(p)<0)ports.push(p);
    });
    if(ports.length>MAX_LAN_PORTS)throw new Error("每次最多选择 "+MAX_LAN_PORTS+" 个端口");
    if(!ports.length)throw new Error("输入的端口均属于浏览器禁访端口，请换用其他端口");
    return {ports:ports,skipped:skipped};
  }
  function buildLanPlan(targetText,portText) {
    var target=parseLanTargets(targetText),portInfo=parseLanPorts(portText);
    var total=target.hosts.length*portInfo.ports.length;
    if(total>MAX_LAN_PROBES)throw new Error("本次需要 "+total+" 次请求，超过单次上限 "+MAX_LAN_PROBES+"；减少端口或缩小网段");
    return {hosts:target.hosts,ports:portInfo.ports,skippedPorts:portInfo.skipped,total:total,range:target.summary};
  }
  function extractPrivateCandidates(value) {
    var text=String(value||""),re=/\s(\d{1,3}(?:\.\d{1,3}){3})\s+\d+\s+typ\s+host(?:\s|$)/g;
    var found=[],match;
    while((match=re.exec(text))){
      try{var n=ipv4ToNumber(match[1]);if(isPrivateIPv4(n)&&found.indexOf(match[1])<0)found.push(match[1]);}catch(_){}
    }
    return found;
  }
  function detectLocalIPv4(timeout) {
    var Peer=g.RTCPeerConnection||g.webkitRTCPeerConnection;
    if(typeof Peer!=="function")return Promise.resolve({status:"unsupported",addresses:[]});
    return new Promise(function(resolve){
      var pc=null,addresses=[],done=false,timer;
      function finish(){
        if(done)return;done=true;if(timer)clearTimeout(timer);
        try{if(pc)pc.close();}catch(_){}
        resolve({status:addresses.length?"found":"hidden",addresses:addresses});
      }
      timer=setTimeout(finish,timeout||2200);
      try{
        pc=new Peer({iceServers:[]});
        pc.onicecandidate=function(event){
          if(event&&event.candidate&&event.candidate.candidate){
            extractPrivateCandidates(event.candidate.candidate).forEach(function(ip){
              if(addresses.indexOf(ip)<0)addresses.push(ip);
            });
          }else if(event&&!event.candidate)finish();
        };
        pc.onicegatheringstatechange=function(){
          if(pc&&pc.iceGatheringState==="complete")finish();
        };
        pc.createDataChannel("wb-mini-local-discovery");
        Promise.resolve().then(function(){return pc.createOffer();})
          .then(function(offer){return pc.setLocalDescription(offer);})
          .catch(function(){finish();});
      }catch(_){finish();}
    });
  }
  function probeHttpEndpoint(host,port,fetcher,timeout,externalSignal) {
    var address=ipv4ToNumber(host),p=Number(port);
    if(!isPrivateIPv4(address))return Promise.reject(new Error("仅允许探测私网 IPv4 地址"));
    if(!Number.isInteger(p)||p<1||p>65535)return Promise.reject(new Error("端口无效"));
    if(UNSAFE_BROWSER_PORTS.indexOf(p)>=0)return Promise.resolve({host:host,port:p,status:"blocked",detail:"浏览器禁访端口"});
    var scheme=(p===443||p===8443)?"https":"http";
    var url=scheme+"://"+host+":"+p+"/";
    fetcher=fetcher||g.fetch;
    if(typeof fetcher!=="function")return Promise.resolve({host:host,port:p,status:"unknown",detail:"当前浏览器不支持 Fetch"});
    if(externalSignal&&externalSignal.aborted)return Promise.resolve({host:host,port:p,status:"cancelled",detail:"已取消"});
    var controller=typeof g.AbortController==="function"?new g.AbortController():null;
    var timer=null,timedOut=false,cancelled=false,abortHandler=null;
    return new Promise(function(resolve){
      var done=false;
      function finish(result){
        if(done)return;done=true;if(timer)clearTimeout(timer);
        if(externalSignal&&abortHandler)externalSignal.removeEventListener("abort",abortHandler);
        resolve(result);
      }
      abortHandler=function(){
        cancelled=true;if(controller)controller.abort();
        finish({host:host,port:p,status:"cancelled",detail:"已取消"});
      };
      if(externalSignal)externalSignal.addEventListener("abort",abortHandler);
      timer=setTimeout(function(){
        timedOut=true;if(controller)controller.abort();
        finish({host:host,port:p,status:"timeout",detail:"请求超时；状态不确定"});
      },timeout||1200);
      var options={method:"HEAD",mode:"no-cors",credentials:"omit",redirect:"manual",cache:"no-store",referrerPolicy:"no-referrer"};
      if(controller)options.signal=controller.signal;
      Promise.resolve().then(function(){return fetcher(url,options);}).then(function(response){
        var opaque=!response||response.type==="opaque"||response.type==="opaqueredirect"||response.status===0;
        finish({host:host,port:p,status:"responded",scheme:scheme,httpStatus:opaque?null:response.status,opaque:opaque,
          detail:opaque?"收到 HTTP 响应（跨源内容不可读）":"收到 HTTP 响应（"+response.status+"）"});
      }).catch(function(error){
        finish({host:host,port:p,status:cancelled?"cancelled":(timedOut||(error&&error.name==="AbortError"))?"timeout":"unknown",
          detail:cancelled?"已取消":(timedOut||(error&&error.name==="AbortError"))?"请求超时；状态不确定":"请求失败；可能是无服务或浏览器网络策略拦截"});
      });
    });
  }
  // Browser-private checks only: no permission prompts, host paths, or network.
  async function runLocalSmoke(env, timeoutMs) {
    var key="wb-local-smoke-"+Date.now()+"-"+Math.random().toString(36).slice(2);
    var value="wb-smoke-ok", n=env.navigator||{};
    function unsupported() { return {status:"API 不可用"}; }
    function idbRequest(request) {
      return new Promise(function(resolve,reject){
        request.onsuccess=function(){resolve(request.result);};
        request.onerror=function(){reject(request.error||new Error("请求失败"));};
      });
    }
    async function testIDB() {
      if(!env.indexedDB)return unsupported();
      var request=env.indexedDB.open(key,1);
      request.onupgradeneeded=function(){request.result.createObjectStore("probe");};
      var db=await idbRequest(request);
      try{
        await new Promise(function(resolve,reject){
          var tx=db.transaction("probe","readwrite"), s=tx.objectStore("probe"), read;
          tx.oncomplete=function(){
            if(read.result===value)resolve();else reject(new Error("读回不一致"));
          };
          tx.onabort=tx.onerror=function(){reject(tx.error||new Error("事务失败"));};
          s.put(value,"value");
          read=s.get("value");
        });
      }finally{
        db.close();
        await idbRequest(env.indexedDB.deleteDatabase(key));
      }
    }
    var checks=[
      ["localStorage",function(){
        if(!env.localStorage)return unsupported();
        var storage=env.localStorage;
        storage.setItem(key,value);
        try{
          if(storage.getItem(key)!==value)throw new Error("读回不一致");
        }finally{storage.removeItem(key);}
      }],
      ["IndexedDB",testIDB],
      ["OPFS",async function(){
        if(!n.storage||typeof n.storage.getDirectory!=="function")return unsupported();
        var root=await n.storage.getDirectory(), name=key+".txt";
        var handle=await root.getFileHandle(name,{create:true}), writer;
        try{
          writer=await handle.createWritable();
          await writer.write(value);
          await writer.close();
          writer=null;
          var file=await handle.getFile();
          if(await file.text()!==value)throw new Error("读回不一致");
        }finally{
          if(writer&&typeof writer.abort==="function"){
            try{await writer.abort();}catch(_){}
          }
          await root.removeEntry(name);
        }
      }],
      ["WebCrypto",async function(){
        if(!env.crypto||!env.crypto.subtle||typeof env.TextEncoder!=="function")return unsupported();
        var bytes=new env.TextEncoder().encode("abc");
        var digest=await env.crypto.subtle.digest("SHA-256",bytes);
        var hex=Array.from(new Uint8Array(digest),function(b){return ("0"+b.toString(16)).slice(-2);}).join("");
        if(hex!=="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"){
          throw new Error("摘要结果不一致");
        }
      }]
    ];
    return Promise.all(checks.map(async function(check){
      var timer, result;
      try{
        result=await Promise.race([
          Promise.resolve().then(check[1]),
          new Promise(function(resolve){timer=setTimeout(function(){resolve({status:"超时，未确认"});},timeoutMs||2500);})
        ]);
      }catch(e){
        var code=e&&e.name;
        result={status:/^(SecurityError|NotAllowedError|QuotaExceededError)$/.test(code)?"受限":"失败",
          reason:/^(SecurityError|NotAllowedError|QuotaExceededError|AbortError|InvalidStateError|NotSupportedError|UnknownError)$/.test(code)?code:""};
      }finally{clearTimeout(timer);}
      return {name:check[0],status:result?result.status:"通过",reason:result&&result.reason||""};
    }));
  }
  g.WBMiniCore={runLocalSmoke:runLocalSmoke,pathOf:pathOf,validate:validate,upsert:upsert,classifyHealth:classifyHealth,
    probeKnownAgent:probeKnownAgent,memoryAdapter:memoryAdapter,parseLanTargets:parseLanTargets,
    parseLanPorts:parseLanPorts,buildLanPlan:buildLanPlan,probeHttpEndpoint:probeHttpEndpoint,
    isPrivateIPv4:isPrivateIPv4,extractPrivateCandidates:extractPrivateCandidates,detectLocalIPv4:detectLocalIPv4,MAX_LAN_PROBES:MAX_LAN_PROBES};
  if (!g.document) return;
  var d=g.document, root=d.getElementById("app") || d.body;
  var style=d.createElement("style");
  style.textContent=":root{color-scheme:light dark}body{margin:0;font:14px/1.55 system-ui,sans-serif;background:#f4f6fa;color:#182235}#app{padding:0!important;max-width:none!important;margin:0!important}.wb-mini{max-width:1080px;margin:auto;padding:24px 16px}.wb-mini h1{font-size:24px;margin:0}.wb-mini h2{font-size:18px;margin:0 0 10px}.wb-mini header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.wb-mini .sub{color:#64748b}.wb-mini nav,.wb-mini .actions{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}.wb-mini button,.wb-mini input,.wb-mini textarea,.wb-mini select{font:inherit;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:7px;padding:8px 10px;background:#fff;color:#182235}.wb-mini button{cursor:pointer}.wb-mini button:disabled{opacity:.45;cursor:default}.wb-mini button[aria-current=true],.wb-mini .primary{background:#234d9d;color:#fff;border-color:#234d9d}.wb-mini section{background:#fff;border:1px solid #dbe2ed;border-radius:12px;padding:18px;margin:12px 0}.wb-mini .grid{display:grid;grid-template-columns:minmax(180px,1fr) minmax(0,2.5fr);gap:14px}.wb-mini textarea{width:100%;min-height:220px;font-family:ui-monospace,monospace}.wb-mini input[type=text]{width:100%}.wb-mini .filelist{display:grid;gap:5px;align-content:start}.wb-mini .filelist button{text-align:left;overflow-wrap:anywhere}.wb-mini pre{white-space:pre-wrap;overflow-wrap:anywhere}.wb-mini .pill{font-size:12px;border:1px solid #cbd5e1;border-radius:20px;padding:4px 9px}.wb-mini .status{min-height:22px;overflow-wrap:anywhere}.wb-mini .scan-grid{grid-template-columns:1fr 1fr}.wb-mini #lan-results{max-height:420px;overflow:auto}.wb-mini #lan-progress{font-weight:600}@media(max-width:680px){.wb-mini .scan-grid{grid-template-columns:1fr}}.wb-mini [hidden]{display:none!important}@media(max-width:680px){.wb-mini .grid{grid-template-columns:1fr}.wb-mini{padding:16px 10px}}@media(prefers-color-scheme:dark){body{background:#111827;color:#e5e7eb}.wb-mini section,.wb-mini button,.wb-mini input,.wb-mini textarea,.wb-mini select{background:#1f2937;color:#e5e7eb;border-color:#475569}.wb-mini .sub{color:#a5b4c8}}";
  d.head.appendChild(style);
  root.innerHTML='<main class="wb-mini"><header><div><h1>Web Bridge Mini</h1><div class="sub">浏览器原生工作区 · 无后端也能使用</div></div><span class="pill" id="mode">Browser Mini</span></header><nav aria-label="工作区"><button data-tab="home">概览</button><button data-tab="files">文件与编辑</button><button data-tab="diag">环境诊断</button><button data-tab="net">服务发现</button><button data-tab="lan">局域网探测</button><button data-tab="tools">工具箱</button></nav><div id="status" class="status" role="status" aria-live="polite"></div><section data-page="home"><h2>本地工作区</h2><p>不连接系统服务也能创建、编辑、导入和导出文本文件。这里的工作区不是操作系统硬盘。</p><p id="storage-state">正在初始化存储…</p><div class="actions"><button data-go="files" class="primary">打开工作区</button><button id="offline">缓存离线入口</button></div><p class="sub">文件权限由浏览器和系统决定。离线缓存需要同源、安全上下文；清除站点数据可能删除工作区。</p></section><section data-page="files" hidden><h2>文件与编辑</h2><div class="actions"><button id="new">新建</button><button id="import">导入文本</button><button id="dir">授权目录</button><button id="backup">备份 JSON</button><button id="restore">恢复 JSON</button><input id="pick" type="file" multiple hidden><input id="restore-pick" type="file" accept=".json,application/json" hidden></div><div id="drop" class="sub">也可将文本文件拖到此区域（导入为副本）。</div><div class="grid"><div><div id="files" class="filelist"></div><div id="mounted"></div></div><div><label for="path">工作区相对路径</label><input id="path" type="text" value="notes.txt"><label for="editor">文本内容</label><textarea id="editor" spellcheck="false"></textarea><div class="actions"><button id="save" class="primary">保存到工作区</button><button id="export">导出文本</button><button id="saveas">授权另存为</button><button id="delete">删除工作区文件</button></div></div></div></section><section data-page="diag" hidden><h2>环境能力</h2><div class="actions"><button id="refresh-diag">重新检测</button><button id="browser-smoke">运行当前页自检</button></div><pre id="diag-out"></pre><p class="sub">自检只使用浏览器私有存储和加密 API，不访问网络或宿主文件，也不申请权限。不测试宿主策略是否生效。</p><label for="smoke-report">自检报告（可手动选中文字）</label><textarea id="smoke-report" readonly spellcheck="false">尚未运行。</textarea></section><section data-page="net" hidden><h2>已知本机服务</h2><p>仅在你点击后对已知 Web Bridge 健康接口发起只读请求，不扫描其他端口。连接失败不能证明端口关闭。</p><select id="endpoint" aria-label="已知服务地址"><option>http://127.0.0.1:18999</option><option>http://localhost:18999</option></select><div class="actions"><button id="probe" class="primary">检测健康接口</button></div><pre id="net-out">尚未探测</pre><p class="sub">59997 / 18998 暂不提供未经认证的探测或执行通道。健康响应不会自动解锁完整控制能力。</p></section><section data-page="lan" hidden><h2>局域网探测（浏览器版）</h2><p>输入你有权管理的私网 IPv4 地址。支持单 IP、CIDR（如 192.168.1.0/24）或起止范围。默认仅探测 HTTP/HTTPS 常见端口。</p><div class="grid scan-grid"><div><label for="lan-target">目标地址 / 网段</label><input id="lan-target" type="text" placeholder="例如 192.168.1.0/24" autocomplete="off" spellcheck="false"></div><div><label for="lan-ports">HTTP/HTTPS 端口（逗号分隔）</label><input id="lan-ports" type="text" value="80,443,8080,18999" autocomplete="off" spellcheck="false"></div></div><div class="actions"><button id="lan-local-ip">尝试识别本机 IP</button><button id="lan-start" class="primary">开始探测</button><button id="lan-stop" disabled>停止</button></div><p class="sub" id="lan-local-hint">可选：使用不配置 STUN 服务器的 WebRTC 主机候选尝试读取本机 IPv4；浏览器可能通过 mDNS 隐藏地址。不会上传地址。</p><p class="sub" id="lan-warning">仅发送不带凭据、无请求正文的 HEAD 请求；最多 256 个地址、16 个端口、1024 次请求。不会执行命令或写入目标设备。</p><pre id="lan-progress" class="status">尚未开始</pre><pre id="lan-results">结果将在这里显示。</pre><p class="sub">能力边界：浏览器没有原始 TCP/UDP/ICMP 套接字，因此这不是完整 Nmap。这里只能尝试 HTTP/HTTPS；SSH、SMB、UDP 服务无法识别。无响应统一标记为“不确定”，不能据此认定端口关闭。HTTPS 页面访问 HTTP 私网地址可能受混合内容或本地网络访问权限限制。</p></section><section data-page="tools" hidden><h2>本地文本工具</h2><textarea id="tool-in" placeholder="输入文本"></textarea><div class="actions"><button id="encode">Base64 编码</button><button id="decode">Base64 解码</button><button id="hash">SHA-256</button><button id="json">JSON 格式化</button></div><textarea id="tool-out" readonly aria-label="工具输出"></textarea></section></main>';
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
    var embedded=false;
    try{embedded=g.top!==g.self;}catch(_){embedded=true;}
    lines.push("当前来源："+location.origin);
    lines.push("来源协议："+location.protocol);
    lines.push("页面位置："+(embedded?"iframe":"顶层页面"));
    if(embedded){
      try{
        var frame=g.frameElement;
        lines.push("iframe 沙箱："+(frame&&frame.hasAttribute("sandbox")?(frame.getAttribute("sandbox")||"空 sandbox（限制最严格）"):"无法读取父页面沙箱属性"));
      }catch(_){lines.push("iframe 沙箱：父页面属性不可读");}
    }
    lines.push("本地网络权限：未主动请求或验证（首次访问可能由浏览器询问）");
    lines.push("当前存储："+(store?store.name:"未就绪"));
    el("diag-out").textContent=lines.join("\n");
    if(g.navigator.storage&&g.navigator.storage.estimate)g.navigator.storage.estimate().then(function(x){
      el("diag-out").textContent+="\n估计站点存储："+Math.round((x.usage||0)/1024)+" KiB / "+Math.round((x.quota||0)/1024)+" KiB";
    }).catch(function(){});
  }
  el("refresh-diag").onclick=diag;
  el("browser-smoke").onclick=async function(){
    var button=this, out=el("smoke-report");
    button.disabled=true;
    out.value="正在检测浏览器私有能力…";
    try{
      var rows=await runLocalSmoke(g);
      out.value=["Web Bridge Mini · 浏览器本地自检",
        "安全上下文："+(g.isSecureContext?"是":"否"),
        "工作区存储："+(store?store.name:"未就绪")].concat(rows.map(function(row){
          return row.name+"："+row.status+(row.reason?"（"+row.reason+"）":"");
        }),["未测试：系统文件、进程执行、局域网访问。"]).join("\n");
      tell("当前页自检完成。");
    }catch(_){out.value="自检未完成；不能据此判断沙箱规则。";}
    finally{button.disabled=false;}
  };
  el("probe").onclick=function(){
    var button=this;button.disabled=true;el("net-out").textContent="正在检测…";
    probeKnownAgent(el("endpoint").value,function(url,opts){return g.fetch(url,opts);},2500)
      .then(function(r){el("net-out").textContent=r.message;}).catch(function(e){el("net-out").textContent=e.message;})
      .then(function(){button.disabled=false;});
  };
  var lanScanState={running:false,stopRequested:false,completed:0,total:0,results:[],plan:null};
  var lanScanController=null;
  function updateLanView(){
    var progress=el("lan-progress"),out=el("lan-results"),stop=el("lan-stop");
    if(!progress||!out)return;
    var responsive=lanScanState.results.filter(function(r){return r.status==="responded";});
    var timeouts=lanScanState.results.filter(function(r){return r.status==="timeout";}).length;
    var unknown=lanScanState.results.filter(function(r){return r.status==="unknown";}).length;
    progress.textContent=(lanScanState.running?"探测中":"已结束")+" · "+lanScanState.completed+"/"+lanScanState.total+
      " · HTTP 响应 "+responsive.length+" · 超时 "+timeouts+" · 不确定 "+unknown+
      (lanScanState.stopRequested?" · 已手动停止":"");
    if(stop)stop.disabled=!lanScanState.running;
    var byHost=Object.create(null);
    responsive.forEach(function(r){(byHost[r.host]||(byHost[r.host]=[])).push(r);});
    var hosts=Object.keys(byHost).sort(function(a,b){return ipv4ToNumber(a)-ipv4ToNumber(b);});
    var lines=[];
    if(lanScanState.plan){
      lines.push("范围："+lanScanState.plan.range);
      lines.push("端口："+lanScanState.plan.ports.join(", "));
      if(lanScanState.plan.skippedPorts.length)lines.push("浏览器禁访端口已跳过："+lanScanState.plan.skippedPorts.join(", "));
      lines.push("");
    }
    lines.push("收到 HTTP/HTTPS 响应的主机："+hosts.length);
    hosts.forEach(function(host){
      var ports=byHost[host].sort(function(a,b){return a.port-b.port;}).map(function(r){
        return r.port+(r.httpStatus===null?" (opaque)":" (HTTP "+r.httpStatus+")");
      });
      lines.push(host+"  →  "+ports.join(", "));
    });
    if(!hosts.length)lines.push("目前没有确认到 HTTP/HTTPS 响应。");
    lines.push("");
    lines.push("未响应的请求不等于端口关闭；可能是目标无 HTTP 服务、TLS 证书错误、超时或浏览器网络权限/混合内容策略拦截。");
    out.textContent=lines.join("\n");
  }
  function stopLanScan(){
    if(!lanScanState.running)return;
    lanScanState.stopRequested=true;
    if(lanScanController)lanScanController.abort();
    updateLanView();
  }
  function startLanScan(){
    if(lanScanState.running)return;
    var plan;
    try{plan=buildLanPlan(el("lan-target").value,el("lan-ports").value);}
    catch(e){tell(e.message);return;}
    var promptText="即将对 "+plan.hosts.length+" 个私网地址的 "+plan.ports.length+
      " 个 HTTP/HTTPS 端口发送最多 "+plan.total+" 次无凭据 HEAD 请求。继续？";
    if(typeof g.confirm==="function"&&!g.confirm(promptText))return;
    lanScanState={running:true,stopRequested:false,completed:0,total:plan.total,results:[],plan:plan};
    lanScanController=typeof g.AbortController==="function"?new g.AbortController():null;
    var warning=[];
    if(g.location&&g.location.protocol==="https:"&&plan.ports.some(function(p){return p!==443&&p!==8443;}))
      warning.push("当前页面为 HTTPS，HTTP 私网探测可能被浏览器混合内容/本地网络策略拦截。");
    if(plan.skippedPorts.length)warning.push("已跳过浏览器禁访端口："+plan.skippedPorts.join(", "));
    el("lan-warning").textContent=warning.join(" ")||"仅发送无凭据 HEAD 请求；未发送命令、请求正文或认证信息。";
    el("lan-start").disabled=true;
    updateLanView();
    var endpoints=[];
    plan.hosts.forEach(function(host){plan.ports.forEach(function(port){endpoints.push({host:host,port:port});});});
    var cursor=0;
    function worker(){
      if(lanScanState.stopRequested)return Promise.resolve();
      var index=cursor++;
      if(index>=endpoints.length)return Promise.resolve();
      var item=endpoints[index];
      return probeHttpEndpoint(item.host,item.port,function(url,opts){return g.fetch(url,opts);},1000,
        lanScanController&&lanScanController.signal).then(function(result){
          if(result.status!=="cancelled"){lanScanState.results.push(result);lanScanState.completed+=1;updateLanView();}
          return worker();
        });
    }
    var workers=[];
    for(var i=0;i<Math.min(12,endpoints.length);i++)workers.push(worker());
    Promise.all(workers).then(function(){
      lanScanState.running=false;lanScanController=null;el("lan-start").disabled=false;updateLanView();
      tell(lanScanState.stopRequested?"局域网探测已停止":"局域网探测完成");
    });
  }
  el("lan-local-ip").onclick=function(){
    var button=this;button.disabled=true;el("lan-local-hint").textContent="正在尝试读取本机候选地址（无 STUN、无外部服务器）…";
    detectLocalIPv4(2200).then(function(result){
      if(result.status==="found"){
        el("lan-local-hint").textContent="检测到本机候选 IPv4："+result.addresses.join(", ")+
          "。浏览器未提供子网掩码；请根据实际网络配置填写 CIDR（例如 /24 只是常见猜测，不是检测结果）。";
      }else if(result.status==="unsupported"){
        el("lan-local-hint").textContent="当前浏览器不支持 WebRTC；请手动填写局域网 IPv4 网段。";
      }else{
        el("lan-local-hint").textContent="未获取到可见 IPv4。浏览器可能通过 mDNS 隐藏了主机地址；请手动填写局域网网段。";
      }
    }).catch(function(){el("lan-local-hint").textContent="读取失败；请手动填写局域网 IPv4 网段。";})
      .then(function(){button.disabled=false;});
  };
  el("lan-start").onclick=startLanScan;
  el("lan-stop").onclick=stopLanScan;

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
