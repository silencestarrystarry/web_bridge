(function () {
  "use strict";
  const { $, page, button, show, modal, close, text, toast, load, save, table } = WB;
  const { resolveTarget, originFor, connector, request, MUMU } = WBBridge;
  const modes = [["auto","自动选择"],["pc","本机"],["mumu","MuMu"],["custom","自定义"]];
  const env = {
    ua:navigator.userAgent,
    android:!!navigator.userAgentData && navigator.userAgentData.platform==="Android",
    serviceOrigin:(document.querySelector('meta[name="wb-service"]') || location.port==="18999") ? location.origin : ""
  };
  const miniOnly = new URLSearchParams(location.search).get("mode")==="mini";
  let prefs = load("profile") || {};
  let target, session, manual=false, editing=false;
  try { target = resolveTarget(prefs,env); }
  catch (_) { prefs = {};target = resolveTarget({},env); }

  page("overview",`
    <div class="server-top row wrap">
      <div class="fill"><h2 id="service-name"></h2><p id="service-desc"></p></div>
      ${button("retry","RotateCw","重新连接","primary")}
      <button id="detach">断开</button>
    </div>
    <div class="box"><table><tbody id="details"></tbody></table></div>
    <div id="features" hidden>
      <h2>可用操作</h2>
      <div class="row wrap">
        <button id="to-health">查看健康响应</button>
        <button id="to-echo">创建回显请求</button>
        <button id="to-lab">打开响应模拟</button>
      </div>
      <h2>服务声明的能力</h2><pre id="caps" class="code"></pre>
    </div>
    <div id="start-help">
      <h2>启动本地服务</h2>
      <p>在宿主机项目目录运行下方命令，再点击连接。也可以直接使用浏览器工具箱。</p>
      <pre class="code">python start.py</pre>
      ${location.origin === "https://silencestarrystarry.github.io" ? `
        <p>请使用 <a href="https://github.com/silencestarrystarry/web_bridge/archive/refs/heads/codex/web-bridge-v5-workbench.zip">V5 源码包</a> 中的启动器。解压后在项目目录运行命令。浏览器询问本地网络访问权限时，选择允许，再点「连接」。</p>
        <p>只使用浏览器工具箱时，可打开 <a href="?mode=mini">纯前端模式</a>，跳过本地连接。</p>` : ""}
      <p>MuMu 使用宿主机地址。请在连接设置中填写实际可达的服务地址，或直接打开该服务托管的工作台。</p>
    </div>`,button("edit-host","Settings2","连接设置","bare"));
  page("lab",`
    <p>用本地服务模拟 HTTP 状态和延迟，预览客户端收到的响应。</p>
    <div id="lab-off" class="row wrap"><span>需要连接支持响应模拟的服务。</span><button id="to-service">查看服务</button></div>
    <div id="lab-on" class="stack" hidden>
      <div class="row wrap">
        <label>状态码 <select id="mock-status">${[200,201,204,400,401,403,404,409,429,500,502,503].map(n=>"<option>"+n+"</option>").join("")}</select></label>
        <label>延迟 <select id="mock-delay">${[0,100,300,500,1000,2000].map(n=>`<option value="${n}">${n} ms</option>`).join("")}</select></label>
      </div>
      <textarea id="mock-text" class="code" rows="8" aria-label="JSON 响应体" spellcheck="false">{
  "message": "Hello, Web Bridge"
}</textarea>
      <div class="row wrap"><button id="mock-run" class="primary">测试响应</button><button id="mock-in-http">在请求工具中编辑</button></div>
      <pre class="code" id="mock-result" role="status">等待测试</pre>
    </div>`);
  let simulation;
  function mockURL() {
    return session.origin+"/api/mock?status="+$("mock-status").value+"&delay="+$("mock-delay").value;
  }
  $("mock-in-http").onclick = () => WB.useRequest(mockURL(),"POST",$("mock-text").value);
  $("mock-run").onclick = async () => {
    const body = $("mock-text").value;
    try {
      JSON.parse(body);
      $("mock-run").disabled = true;
      const op = request(mockURL(),{method:"POST",headers:{"Content-Type":"application/json"},body});
      simulation = op;
      $("mock-result").textContent = "正在等待响应…";
      const res = await op.promise;
      if (simulation===op) {
        $("mock-result").textContent = "HTTP "+res.status+" · "+res.ms+" ms\n\n"+(res.text || "（无响应体）");
        WB.record("响应模拟",$("mock-result").textContent,res.ok,res.ms);
      }
    } catch (err) { $("mock-result").textContent = err.message; }
    finally { simulation = null; $("mock-run").disabled = false; }
  };
  $("to-service").onclick = () => show("overview");
  $("to-lab").onclick = () => show("lab");
  $("to-health").onclick = () => WB.useRequest(session.origin+"/api/health");
  $("to-echo").onclick = () => WB.useRequest(session.origin+"/api/echo","POST",'{\n  "message": "Hello, Web Bridge"\n}');

  function update(next) {
    session = next;
    const checking = next.state==="checking", ready = next.state==="ready", health = next.health;
    const can = name => ready && health.companion && health.capabilities.includes(name);
    $("app").dataset.state = next.state;
    $("stage").textContent = ready?"Stage 2":checking?"Stage 1":"Stage 0";
    $("connection-label").textContent = ready?"已连接":checking?"连接中":"仅浏览器";
    $("connection").title = next.error || next.origin;
    $("profile").textContent = target.label;
    $("host-address").textContent = new URL(target.origin).host;
    $("settings").title = "连接设置 · "+target.origin;
    if (!editing) $("quick-url").value=target.origin;
    WB.setTarget(target.origin);
    for (const id of ["auto","pc","mumu"]) {
      $("pick-"+id).setAttribute("aria-current",String(!editing && (prefs.mode||"auto")===id));
    }
    $("quick-connect").textContent=checking?"取消":ready && !editing?"刷新":"连接";
    $("service-name").textContent = ready?"Web Bridge · "+health.version:checking?"正在检查服务":"服务未连接";
    $("service-desc").textContent = ready?"健康检查通过":next.error || (checking?"正在等待健康响应…":"浏览器工具箱可独立使用。");
    const details = [["目标",target.label],["服务地址",next.origin],["自动连接",miniOnly?"本次跳过":prefs.auto===false?"关闭":"开启"]];
    if (ready) {
      if (!next.checkedAt) next.checkedAt = new Date().toLocaleString();
      details.push(["连接耗时",next.ms+" ms"],["检查时间",next.checkedAt]);
      if (health.uptime!=null) details.push(["检查时已运行",health.uptime+" 秒"]);
      if (health.progress) details.push(["后端启动状态",health.progress]);
    }
    table($("details"),details);
    $("retry").disabled = checking;
    $("retry").querySelector("span").textContent = ready?"刷新状态":"连接";
    $("detach").hidden = !(ready || checking);
    $("detach").textContent = checking?"取消":"断开";
    $("features").hidden = !ready;
    $("caps").textContent = ready?health.capabilities.join("  ·  ") || "无":"";
    $("start-help").hidden = ready || checking;
    $("to-echo").hidden = !can("echo");
    $("to-lab").hidden = $("lab-on").hidden = !can("mock");
    $("lab-off").hidden = can("mock");
    if (!ready && simulation) simulation.cancel();
    WB.defaultURL(target.origin+"/api/health");
    WB.pingDefault(target.origin+"/api/health");
    if (!checking && manual) {
      if (ready || next.error) WB.record("服务连接 · "+new URL(next.origin).host,ready?"Web Bridge "+health.version+" · "+health.capabilities.join(", "):next.error,ready,next.ms);
      manual=false;
    }
  }
  const connection = connector(request,update);
  function connect(userAction=true) {
    manual=userAction;
    connection.connect(target.origin);
  }
  function disconnect() {
    connection.stop();
    update({state:"idle",origin:target.origin});
  }
  function useTarget(config,now) {
    const selected=resolveTarget(config,env);
    const moved=selected.origin!==target.origin;
    editing=false;
    prefs=config;
    target=selected;
    const stored=save("profile",prefs);
    if (moved || session.state==="checking") disconnect();
    if (now) connect();
    else update(session);
    if (!stored) toast("无法持久保存，本次页面内有效。");
    return stored;
  }
  for (const id of ["auto","pc","mumu"]) {
    $("pick-"+id).onclick=()=>useTarget({...prefs,mode:id},false);
  }
  $("quick-url").oninput=()=>{
    editing=true;
    if (session.state==="checking") disconnect();
    $("quick-connect").textContent="连接";
    for (const id of ["auto","pc","mumu"]) $("pick-"+id).setAttribute("aria-current","false");
  };
  $("quick-url").onkeydown=e=>{
    if (e.key==="Escape") {editing=false;update(session);$("quick-url").blur();}
  };
  $("quick-form").onsubmit=e=>{
    e.preventDefault();
    if (session.state==="checking") {disconnect();return;}
    if (!editing) {connect();return;}
    try {
      const url=originFor($("quick-url").value);
      const mumu=prefs.mode==="mumu" || (prefs.mode!=="custom" && target.label==="MuMu 宿主机");
      useTarget(mumu?{...prefs,mode:"mumu",mumu:url}:{...prefs,mode:"custom",custom:url},true);
    } catch(err) { toast(err.message);$("quick-url").focus(); }
  };
  $("retry").onclick = () => { editing=false;connect(); };
  $("detach").onclick = () => { disconnect(); $("mini-tab").click(); };
  function settings() {
    modal("连接设置",`
      <div class="stack" id="config">
        <label for="mode">运行环境</label>
        <select id="mode">${modes.map(([key,title])=>`<option value="${key}">${title}</option>`).join("")}</select>
        <label id="mumu-row">MuMu 宿主机<input id="mumu" class="mono" spellcheck="false" placeholder="10.0.2.2:18999"></label>
        <label id="custom-row">服务地址<input id="custom" class="mono" spellcheck="false" placeholder="主机 IP 或完整 HTTP(S) 地址"></label>
        <label class="row"><input id="auto" type="checkbox">打开页面时尝试一次连接</label>
        <p id="preview-target"></p>
        <small>自动模式优先使用服务所在地址。普通静态页在 Android 环境下使用 MuMu 配置。若模拟器开启了桌面模式，请手动选择 MuMu。</small>
        <p class="bad" id="cfg-error" role="alert"></p>
        <div class="row end wrap"><button id="save-settings">保存</button><button class="primary" id="connect-now">保存并连接</button></div>
      </div>`);
    $("mode").value = prefs.mode || "auto";
    $("mumu").value = prefs.mumu || new URL(MUMU).host;
    $("custom").value = prefs.custom || "";
    $("auto").checked = prefs.auto!==false;
    function read() {
      const mode = $("mode").value;
      const mumu = ["auto","mumu"].includes(mode)?originFor($("mumu").value || MUMU):prefs.mumu;
      const custom = mode==="custom"?originFor($("custom").value):prefs.custom;
      return {mode,mumu,custom,auto:$("auto").checked};
    }
    function preview() {
      $("custom-row").hidden = $("mode").value!=="custom";
      $("mumu-row").hidden = !["auto","mumu"].includes($("mode").value);
      $("cfg-error").textContent = "";
      try {
        const resolved = resolveTarget(read(),env);
        $("preview-target").textContent = resolved.label+" · "+resolved.origin;
      } catch (e) { $("preview-target").textContent = ""; $("cfg-error").textContent = e.message; }
    }
    function apply(now) {
      try {
        const stored=useTarget(read(),now);
        close();
        if (now) show("overview");
        else if (stored) toast("连接设置已保存");
      } catch (e) { if ($("cfg-error")) $("cfg-error").textContent = e.message; }
    }
    $("config").oninput = preview;
    $("save-settings").onclick = () => apply(false);
    $("connect-now").onclick = () => apply(true);
    preview();
  }
  $("connection").onclick = $("settings").onclick = $("edit-host").onclick = settings;
  if (!miniOnly && prefs.auto!==false) connect(false);
  else disconnect();
  if (new URLSearchParams(location.search).get("mode")==="full") show("overview");
})();
