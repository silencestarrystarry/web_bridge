(function(){
"use strict";
var rows=[],running=false;
var byId=function(id){return document.getElementById(id);};
function setStatus(s){byId("status").textContent=s;}
function add(name,status,detail){
  rows.push({name:name,status:status,detail:detail});
  var tr=document.createElement("tr");
  var a=document.createElement("td"),b=document.createElement("td"),c=document.createElement("td");
  a.textContent=name;b.textContent=status;b.className="result "+(status==="通过"?"pass":status==="受限"||status==="不支持"||status==="未验证"?"warn":"fail");c.textContent=detail;
  tr.appendChild(a);tr.appendChild(b);tr.appendChild(c);byId("results").appendChild(tr);
}
function embedded(){try{return window.top!==window.self;}catch(_){return true;}}
function sandboxInfo(){
  if(!embedded())return "顶层页面";
  try{
    var frame=window.frameElement;
    if(!frame)return "处于 iframe；父页面跨域或浏览器隐藏 frameElement";
    if(frame.hasAttribute("sandbox"))return "iframe sandbox 属性："+(frame.getAttribute("sandbox")||"空（限制最严格）");
    return "处于 iframe；未发现 sandbox 属性";
  }catch(_){return "处于 iframe；无法读取父页面沙箱属性";}
}
function showContext(){
  var n=navigator||{};
  var lines=[
    "浏览器："+(n.userAgent||"未知"),
    "来源："+location.origin,
    "协议："+location.protocol,
    "安全上下文："+(window.isSecureContext?"是":"否"),
    "页面位置："+(embedded()?"iframe":"顶层页面"),
    "沙箱："+sandboxInfo(),
    "语言："+(n.language||"未知"),
    "在线状态："+(n.onLine?"浏览器报告在线":"浏览器报告离线（不代表无局域网）")
  ];
  byId("context").textContent=lines.join("\n");
}
function requestResult(req){
  return new Promise(function(resolve,reject){
    req.onsuccess=function(){resolve(req.result);};
    req.onerror=function(){reject(req.error||new Error("请求失败"));};
  });
}
async function testLocalStorage(){
  if(!window.localStorage)throw new Error("localStorage API 不存在");
  var key="wb-smoke-"+Date.now(),value="wb-local-storage-ok";
  try{localStorage.setItem(key,value);if(localStorage.getItem(key)!==value)throw new Error("写入后读取结果不一致");}
  finally{try{localStorage.removeItem(key);}catch(_){}}
  return "临时键写入、读取成功，已删除";
}
async function testIndexedDB(){
  if(!window.indexedDB)throw new Error("IndexedDB API 不存在");
  var name="wb-browser-smoke-"+Date.now()+"-"+Math.floor(Math.random()*100000);
  var req=indexedDB.open(name,1);
  req.onupgradeneeded=function(){req.result.createObjectStore("probe");};
  var db=await requestResult(req),key="temporary",value="wb-smoke-ok";
  try{
    await new Promise(function(resolve,reject){
      var tx=db.transaction("probe","readwrite");
      tx.objectStore("probe").put(value,key);
      tx.oncomplete=resolve;tx.onerror=tx.onabort=function(){reject(tx.error||new Error("写入失败"));};
    });
    var actual=await new Promise(function(resolve,reject){
      var tx=db.transaction("probe","readonly"),r=tx.objectStore("probe").get(key);
      r.onsuccess=function(){resolve(r.result);};r.onerror=function(){reject(r.error);};
    });
    if(actual!==value)throw new Error("写入后读取结果不一致");
  }finally{
    db.close();
    await new Promise(function(resolve){
      var del=indexedDB.deleteDatabase(name);
      del.onsuccess=del.onerror=del.onblocked=function(){resolve();};
    });
  }
  return "临时数据库写入、读取成功，已请求删除";
}
async function testOPFS(){
  if(!navigator.storage||typeof navigator.storage.getDirectory!=="function")throw new Error("OPFS API 不存在");
  var root=await navigator.storage.getDirectory();
  var name="wb-smoke-"+Date.now()+".txt",handle;
  try{
    handle=await root.getFileHandle(name,{create:true});
    var writer=await handle.createWritable();
    await writer.write("web-bridge-opfs-ok");await writer.close();
    var file=await handle.getFile(),value=await file.text();
    if(value!=="web-bridge-opfs-ok")throw new Error("写入后读取结果不一致");
  }finally{
    try{await root.removeEntry(name);}catch(_){}
  }
  return "临时文件写入、读取成功，已请求删除";
}
async function testStorageEstimate(){
  if(!navigator.storage||typeof navigator.storage.estimate!=="function")throw new Error("存储估算 API 不存在");
  var value=await navigator.storage.estimate();
  var usage=Math.round((value.usage||0)/1024),quota=Math.round((value.quota||0)/1024);
  var persistent="未知";
  if(typeof navigator.storage.persisted==="function"){
    try{persistent=(await navigator.storage.persisted())?"是":"否";}catch(_){}
  }
  return "估算用量 "+usage+" KiB / "+quota+" KiB；持久化授权："+persistent;
}
async function testWebCrypto(){
  if(!window.crypto||!window.crypto.subtle)throw new Error("WebCrypto 不可用（常见于非安全上下文）");
  var data=new TextEncoder().encode("abc");
  var digest=await crypto.subtle.digest("SHA-256",data);
  var hex=Array.prototype.map.call(new Uint8Array(digest),function(x){return x.toString(16).padStart(2,"0");}).join("");
  if(hex!=="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")throw new Error("SHA-256 结果不匹配");
  return "SHA-256 已通过标准测试向量";
}
function isPrivate(ip){
  var p=ip.split(".").map(Number);
  if(p.length!==4||p.some(function(x){return !Number.isInteger(x)||x<0||x>255;}))return false;
  return p[0]===10||p[0]===127||(p[0]===172&&p[1]>=16&&p[1]<=31)||(p[0]===192&&p[1]===168)||(p[0]===169&&p[1]===254);
}
async function testWebRTC(){
  var Peer=window.RTCPeerConnection||window.webkitRTCPeerConnection;
  if(typeof Peer!=="function")throw new Error("RTCPeerConnection 不可用");
  return new Promise(function(resolve,reject){
    var pc=null,ips=[],mdns=0,done=false,timer;
    function finish(){
      if(done)return;done=true;clearTimeout(timer);
      try{pc.close();}catch(_){}
      if(ips.length)resolve("发现本机候选 IPv4："+ips.join(", "));
      else if(mdns)resolve("发现 "+mdns+" 个 mDNS 隐藏候选；浏览器未暴露真实 IP");
      else resolve("未获得可见主机候选；可能被 mDNS、浏览器策略或网络环境限制");
    }
    timer=setTimeout(finish,2500);
    try{
      pc=new Peer({iceServers:[]});
      pc.onicecandidate=function(event){
        if(!event||!event.candidate){finish();return;}
        var candidate=String(event.candidate.candidate||"");
        var fields=candidate.split(/\s+/),ip=fields[4]||"";
        if(/\.local$/i.test(ip))mdns++;
        else if(isPrivate(ip)&&ips.indexOf(ip)<0)ips.push(ip);
      };
      pc.onicegatheringstatechange=function(){if(pc.iceGatheringState==="complete")finish();};
      pc.createDataChannel("wb-smoke-local-only");
      pc.createOffer().then(function(offer){return pc.setLocalDescription(offer);}).catch(function(error){if(done)return;done=true;clearTimeout(timer);try{pc.close();}catch(_){}reject(error);});
    }catch(e){reject(e);}
  });
}
async function runOne(name,fn){
  try{var detail=await fn();add(name,"通过",detail);}
  catch(e){add(name,"受限",e&&e.message?e.message:String(e));}
}
async function run(){
  if(running)return;running=true;rows=[];byId("results").textContent="";byId("run").disabled=true;byId("export").disabled=true;
  showContext();setStatus("正在运行本地自检…");
  add("安全上下文",window.isSecureContext?"通过":"受限",window.isSecureContext?"浏览器认为当前来源是安全上下文":"部分文件、存储、加密与剪贴板 API 可能不可用");
  add("页面嵌入",embedded()?"受限":"通过",sandboxInfo());
  add("File System Access",typeof window.showOpenFilePicker==="function"?"通过":"不支持","打开授权："+(typeof window.showOpenFilePicker==="function"?"可用":"不可用")+"；目录授权："+(typeof window.showDirectoryPicker==="function"?"可用":"不可用")+"；保存授权："+(typeof window.showSaveFilePicker==="function"?"可用":"不可用")+"。未弹出授权窗口");
  add("Service Worker",navigator.serviceWorker?"通过":"不支持",navigator.serviceWorker?"API 存在；是否可注册取决于来源与 iframe 限制":"API 不存在或被浏览器限制");
  add("Fetch / AbortController",typeof fetch==="function"&&typeof AbortController==="function"?"通过":"受限","仅检查 API，不发送网络请求");
  add("WebRTC API",typeof (window.RTCPeerConnection||window.webkitRTCPeerConnection)==="function"?"通过":"不支持","仅检查 API；后续会尝试本机 ICE 候选收集");
  add("剪贴板 API",navigator.clipboard?"通过":"受限",navigator.clipboard?"API 存在；权限与用户手势尚未验证":"API 不存在或当前上下文受限");
  add("WebCrypto API",window.crypto&&window.crypto.subtle?"通过":"受限",window.crypto&&window.crypto.subtle?"API 存在；后续执行 SHA-256 标准测试":"API 不存在");
  await runOne("localStorage 实际读写",testLocalStorage);
  await runOne("IndexedDB 实际读写",testIndexedDB);
  await runOne("OPFS 实际读写",testOPFS);
  await runOne("站点存储估算",testStorageEstimate);
  await runOne("WebCrypto 实际运算",testWebCrypto);
  await runOne("WebRTC 本机候选",testWebRTC);
  byId("export").disabled=false;byId("run").disabled=false;running=false;
  var pass=rows.filter(function(x){return x.status==="通过";}).length;
  var limited=rows.length-pass;
  setStatus("自检完成："+pass+" 项通过，"+limited+" 项受限/不支持。受限项不一定是故障，可能是浏览器或 iframe 的安全策略。");
}
function exportReport(){
  var report={generatedAt:new Date().toISOString(),context:byId("context").textContent,results:rows,notes:"本报告在浏览器本地生成；页面不会自动上传。"};
  var blob=new Blob([JSON.stringify(report,null,2)],{type:"application/json"});
  var url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="web-bridge-browser-smoke.json";a.click();
  setTimeout(function(){URL.revokeObjectURL(url);},10000);
}
byId("run").addEventListener("click",run);
byId("export").addEventListener("click",exportReport);
byId("clear").addEventListener("click",function(){rows=[];byId("results").textContent="";byId("export").disabled=true;setStatus("结果已清空");});
showContext();
})();