(function () {
  "use strict";
  const {$, button, page, copy, table, text} = WB;
  const {request, httpURL, inspectURI} = WBBridge;
  page("ping",`
    <p>向指定的 HTTP 服务发送一次 GET 请求，测量浏览器收到响应所需的时间。</p>
    <form id="ping-form" class="row">
      <input id="ping-url" class="fill mono" aria-label="测试地址" type="url" required spellcheck="false">
      <button class="primary" id="test-url">开始测试</button>
    </form>
    <div id="ping-status" role="status"></div>
    <div class="box">
      <table><thead><tr><th>时间</th><th>状态</th><th>收到响应头</th><th>总耗时</th></tr></thead><tbody id="samples"></tbody></table>
      <p id="no-samples">暂无测试记录</p>
    </div>
    <p class="hint">每次最多读取 64 KiB，5 秒超时。耗时包含浏览器和服务处理时间，与 ICMP ping 不同。跨域限制也可能让请求失败。</p>`,
    button("clear-ping","Trash2","清空记录","bare"));
  let ping, edited = false, samples = [];
  WB.pingDefault = url => { if (!edited) $("ping-url").value = url; };
  function clearSamples() {
    samples = [];
    $("no-samples").hidden = false;
    $("ping-status").textContent = "";
    table($("samples"),[]);
  }
  $("ping-url").oninput = () => { edited = true;clearSamples(); };
  $("clear-ping").onclick = clearSamples;
  $("ping-form").onsubmit = async e => {
    e.preventDefault();
    if (ping) { ping.cancel(); return; }
    const address = $("ping-url").value;
    $("test-url").textContent = "取消";
    $("ping-url").readOnly = true;
    $("ping-status").textContent = "等待响应…";
    const time = new Date().toLocaleTimeString();
    try {
      edited = true;
      ping = request(httpURL(address).href,{timeout:5000,max:65536});
      const r = await ping.promise;
      samples.unshift([time,"HTTP "+r.status,r.firstByte+" ms",r.ms+" ms"]);
      $("ping-status").textContent = "收到 HTTP 响应"+(r.truncated?"，已截断":"");
    } catch (error) {
      samples.unshift([time,error.message.includes("取消")?"已取消":"未完成","—","—"]);
      $("ping-status").textContent = error.message;
    } finally {
      ping = null;
      $("test-url").textContent = "开始测试";
      $("ping-url").readOnly = false;
      $("no-samples").hidden = true;
      samples = samples.slice(0,15);
      table($("samples"),samples);
    }
  };

  page("uri",`
    <p>每行输入一个 URI，批量检查格式和主机字段。只做本地解析，无法判断设备是否安装或已打开对应应用。</p>
    <textarea id="uris" class="code" spellcheck="false" aria-label="待检查的 URI" rows="7" placeholder="https://example.com/docs&#10;mailto:hello@example.com&#10;ssh://dev@example.com:22"></textarea>
    <div class="row tool-row"><button id="inspect" class="primary">检查格式</button><button id="uri-example">填入示例</button><span id="uri-total" role="status"></span></div>
    <div class="box"><table><thead><tr><th>行号</th><th>协议</th><th>主机与端口</th><th>结果</th></tr></thead><tbody id="uri-list"></tbody></table></div>`,
    button("clear-uris","Trash2","清空","bare"));
  $("uris").oninput = () => {
    $("uri-total").textContent = "";
    table($("uri-list"),[]);
  };
  $("uri-example").onclick = () => { $("uris").value = $("uris").placeholder; $("uris").oninput(); };
  $("clear-uris").onclick = () => { $("uris").value = ""; $("uris").oninput(); };
  $("inspect").onclick = () => {
    const entries = $("uris").value.split("\n").map((s,i)=>[s.trim(),i+1]).filter(([v])=>v);
    if (entries.length>500 || !entries.length) {
      $("uri-total").textContent = "请填写 1 到 500 行地址。";
      return;
    }
    const lines = entries.map(([s,i])=>[i,...inspectURI(s)]);
    table($("uri-list"),lines);
    $("uri-total").textContent = "共 "+lines.length+" 条，格式有效 "+lines.filter(r=>r[3]==="格式有效").length+" 条";
  };

  const transforms = {
    "JSON 格式化": s => JSON.stringify(JSON.parse(s),null,2),
    "JSON 压缩": s => JSON.stringify(JSON.parse(s)),
    "URL 编码": encodeURIComponent, "URL 解码": decodeURIComponent,
    "Base64 编码": s => {
      const b = new TextEncoder().encode(s);
      let binary = "";
      for (let i=0;i<b.length;i+=8192) binary += String.fromCharCode(...b.subarray(i,i+8192));
      return btoa(binary);
    },
    "Base64 解码": s => new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(atob(s), x=>x.charCodeAt(0))),
    "SHA-256": async s => {
      if (!crypto.subtle) throw new Error("当前页面不支持 WebCrypto。");
      const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));
      return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2,"0")).join("");
    },
    "行去重": s => [...new Set(s.split("\n"))].join("\n"),
    "行排序": s => s.split("\n").sort((a,b)=>a.localeCompare(b)).join("\n")
  };
  page("codec",`<div class="row wrap tool-row">
    <select id="transform" aria-label="转换方式">${Object.keys(transforms).map(k=>" <option>"+k+"</option>").join("")}</select>
    <button class="primary" id="convert">转换</button>
    ${button("swap","ArrowLeftRight","交换","bare")}
    <span class="fill"></span><small id="codec-size"></small>
    </div>
    <div class="pair fill">
      <label class="stack">输入<textarea id="codec-input" spellcheck="false" class="code fill" placeholder="在此粘贴文本"></textarea></label>
      <label class="stack">输出<textarea id="codec-result" class="code fill" readonly placeholder="转换结果"></textarea></label>
    </div>
    <p role="status" class="bad" id="codec-error"></p>`,button("copy-codec","Copy","复制结果"));
  $("codec-input").oninput = () => {
    $("codec-size").textContent = new Blob([$("codec-input").value]).size + " B";
    $("codec-error").textContent = "";
  };
  $("convert").onclick = async () => {
    $("codec-error").textContent = "";
    $("convert").disabled = true;
    try { $("codec-result").value = await transforms[$("transform").value]($("codec-input").value); }
    catch (err) { $("codec-result").value = ""; $("codec-error").textContent = "转换失败 · "+err.message; }
    finally { $("convert").disabled = false; }
  };
  $("swap").onclick = () => {
    const old = $("codec-input").value;
    $("codec-input").value = $("codec-result").value;
    $("codec-result").value = old;
    $("codec-input").oninput();
  };
  $("copy-codec").onclick = () => copy($("codec-result").value);

  page("diagnostics",`
    <p>在当前页测试临时读写、摘要计算和 WebAssembly。报告保留在本页面。</p>
    <div class="row tool-row"><button id="run-smoke" class="primary">运行自检</button><span role="status" id="smoke-status"></span></div>
    <div class="box"><table><thead><tr><th>测试项</th><th>实际结果</th><th>原因</th></tr></thead><tbody id="smoke-report"></tbody></table></div>
    <h2>浏览器支持</h2>
    <div class="box"><table><tbody id="support"></tbody></table></div>`,button("copy-report","Copy","复制报告"));
  const caps = WBMiniCore.capabilities().map(x=>[x.name,x.status]);
  let report = ["localStorage","IndexedDB","OPFS","WebCrypto","WebAssembly"].map(x=>[x,"待检查","—"]);
  table($("support"),caps);
  table($("smoke-report"),report);
  $("run-smoke").onclick = async () => {
    $("run-smoke").disabled = true;
    $("smoke-status").textContent = "正在检查…";
    try {
      const rows = await WBMiniCore.runLocalSmoke(window);
      report = rows.map(r=>[r.name,r.status,r.reason||"—"]);
      table($("smoke-report"),report);
      $("smoke-status").textContent = rows.filter(r=>r.status==="通过").length+" / "+rows.length+" 通过";
    } catch (err) { $("smoke-status").textContent = err.message; }
    finally { $("run-smoke").disabled = false; }
  };
  $("copy-report").onclick = () => copy(JSON.stringify({tests:report,support:caps},null,2));
})();
