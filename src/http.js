(function () {
  "use strict";
  const { $, button, icon, text, page, toast, modal, close, copy, table } = WB;
  const { httpURL, request } = WBBridge;
  const artwork = `<svg class="plane" viewBox="0 0 176 108" fill="none" aria-hidden="true">
    <path d="M9 79C51 110 74 67 43 69C19 71 42 108 87 77" stroke="#a9a8df" stroke-width="1.55" stroke-linecap="round" stroke-dasharray="4 5"/>
    <path d="M54 47 140 15 111 89 92 68 78 78 77 57Z" fill="#e0e0ff"/>
    <path d="M78 78 88 61 140 15 77 57Z" fill="#aaaaf5"/>
    <path d="M54 47 140 15 77 57Z" fill="#eaeaff"/>
    <path d="M54 47 140 15 111 89 88 61 78 78 77 57 54 47ZM77 57 140 15 88 61M78 78 94 69" stroke="#7070d4" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M43 27h9m-4.5-4.5v9m95 39h7m-3.5-3.5v7" stroke="#acace4" stroke-width="1.8" stroke-linecap="round"/>
    <circle cx="156" cy="45" r="2" fill="#bbbbfa"/><circle cx="73" cy="16" r="2" fill="#c5c4ff"/>
  </svg>`;
  const grid = id => `<div class="kv" id="${id}"><div class="kv-head"><span></span><span>名称</span><span>值</span><span></span></div><div class="kv-rows"></div></div>`;
  const panel = page("http", `
    <div class="request-line row">
      <div class="address row fill">
        <div class="method">
          <select id="method" aria-label="请求方法"><option>GET</option><option>POST</option><option>HEAD</option></select>${icon("ChevronDown",15)}
        </div>
        <input class="mono fill" id="url" type="url" autocomplete="off" spellcheck="false" aria-label="请求地址" placeholder="https://example.com/api">
        ${button("clear-url","X","清空地址","bare square")}
      </div>
      ${button("send","Send","发送","primary")}
    </div>
    <div class="req-editor">
      <div class="tabs">
        <button id="tab-params">查询参数<span></span></button><button id="tab-headers">请求头<span></span></button><button id="tab-body">请求体</button>
        <span class="fill"></span>${button("add-row","Plus","添加参数","bare compact-action")}
      </div>
      <div class="req-panes">
        ${grid("params")}${grid("headers")}
        <div id="body" class="stack">
          <div class="row">
            <select id="kind" aria-label="请求体格式"><option>JSON</option><option>Text</option></select>
            <button class="bare" id="pretty">格式化</button>
            <span id="body-hint" class="muted">选择 POST 后发送请求体</span>
          </div>
          <textarea id="payload" class="code fill" spellcheck="false" placeholder="{}" aria-label="请求体"></textarea>
        </div>
      </div>
    </div>
    <div id="splitter" role="separator" aria-label="调整请求区高度" tabindex="0" aria-orientation="horizontal"></div>
    <div class="response stack">
      <div class="row response-title"><h2>响应</h2><span class="fill" id="metrics"></span>
        <span class="row" id="res-actions" hidden>${button("copy-result","Copy","复制响应","bare square")}${button("clear-result","Trash2","清空响应","bare square")}</span>
      </div>
      <div class="empty" id="empty">${artwork}<strong>等待发送请求</strong>
        <small>点击发送或按 <kbd>Ctrl</kbd> + <kbd>Enter</kbd></small>
      </div>
      <div class="empty" id="feedback" role="status" hidden></div>
      <div class="result stack fill" hidden id="result">
        <div class="tabs"><button id="res-text">响应体</button><button id="res-headers">响应头</button><span class="fill"></span><button class="bare" id="raw">原文</button></div>
        <pre id="preview" class="code fill"></pre><div id="response-headers" hidden><table><tbody id="header-list"></tbody></table></div>
      </div>
    </div>`, button("history","History","历史记录","bare compact-action")+button("new-request","Plus","新建请求","compact-action"));
  let editor = "params", active = null, response, plain = false, history = [], changed = false;
  const getRows = id => [...$(id).querySelectorAll(".kv-row")];
  const values = id => getRows(id).filter(row => row.children[0].checked && row.children[1].value.trim())
    .map(row => [row.children[1].value.trim(), row.children[2].value]);
  function count(id) {
    const n = values(id).length;
    $("tab-"+id).querySelector("span").textContent = n ? String(n) : "";
  }
  function row(id, name="", value="") {
    const node = document.createElement("div");
    node.className = "kv-row";
    node.innerHTML = `<input type="checkbox" checked aria-label="启用"><input type="text" placeholder="${id==="params"?"参数名":"请求头名称"}" aria-label="名称"><input type="text" placeholder="${id==="params"?"参数值":"请求头值"}" aria-label="值"><button class="bare square" aria-label="移除此行">${icon("X",15)}</button>`;
    node.children[1].value = name;
    node.children[2].value = value;
    node.oninput = () => {
      changed = true;
      count(id);
      if (id==="params") updateURL();
    };
    node.lastElementChild.onclick = () => {
      node.remove();
      if (!getRows(id).length) row(id);
      node.oninput();
    };
    $(id).lastElementChild.append(node);
    return node.children[1];
  }
  function fill(id,list) {
    $(id).lastElementChild.replaceChildren();
    for (const [name,value] of list) row(id,name,value);
    if (!list.length) row(id);
    count(id);
  }
  function updateURL() {
    const [base,fragment] = $("url").value.split(/#(.*)/);
    const query = new URLSearchParams(values("params")).toString();
    $("url").value = base.split("?")[0]+(query?"?"+query:"")+(fragment?"#"+fragment:"");
  }
  function parseURL() {
    const base = $("url").value.split("#")[0];
    const list = base.includes("?") ? [...new URLSearchParams(base.slice(base.indexOf("?")+1))] : [];
    fill("params",list);
  }
  function select(name) {
    editor = name;
    for (const key of ["params","headers","body"]) {
      $(key).hidden = key!==name;
      $("tab-"+key).setAttribute("aria-current",String(name===key));
    }
    $("add-row").hidden = name==="body";
    $("add-row").querySelector("span").textContent = name==="params"?"添加参数":"添加请求头";
  }
  for (const name of ["params","headers","body"]) $("tab-"+name).onclick = () => select(name);
  $("add-row").onclick = () => row(editor).focus();
  $("url").oninput = parseURL;
  $("clear-url").onclick = () => { $("url").value = ""; changed = true; parseURL(); $("url").focus(); };
  function method() {
    const post = $("method").value==="POST";
    $("method").parentNode.classList.toggle("post",post);
    $("body-hint").hidden = post;
    select(post?"body":"params");
  }
  $("method").onchange = method;
  $("pretty").onclick = () => {
    try { $("payload").value = JSON.stringify(JSON.parse($("payload").value),null,2); }
    catch (_) { toast("请求体不是有效的 JSON"); }
  };
  function showResult(mode, msg="") {
    for (const key of ["empty","feedback","result"]) $(key).hidden = key!==mode;
    $("feedback").textContent = msg;
    $("res-actions").hidden = mode!=="result";
    if (mode!=="result") $("metrics").replaceChildren();
  }
  function clearResult() { response = null; showResult("empty"); }
  $("clear-result").onclick = clearResult;
  function setRequest(url,verb="GET",payload="") {
    if (active) { active.cancel(); active = null; sending(false); }
    $("url").value = url;
    $("method").value = verb;
    $("payload").value = payload;
    $("kind").value = "JSON";
    fill("headers",[]);
    parseURL();
    method();
    clearResult();
  }
  WB.useRequest = (url,verb,payload) => {
    setRequest(url,verb,payload);
    changed = true;
    WB.show("http");
  };
  WB.defaultURL = url => {
    if (!changed && !active && !response) { $("url").value = url; parseURL(); }
  };
  setRequest("");
  panel.addEventListener("input",()=> { changed = true; });
  $("new-request").onclick = () => { setRequest(""); changed = true; $("url").focus(); };
  function view(headers) {
    $("res-headers").setAttribute("aria-current",String(headers));
    $("res-text").setAttribute("aria-current",String(!headers));
    $("preview").hidden = headers;
    $("response-headers").hidden = !headers;
    $("raw").hidden = headers || response.pretty === response.text;
    $("raw").textContent = plain ? "格式化":"原文";
    $("preview").textContent = (plain?response.text:response.pretty) || "（无响应体）";
  }
  $("raw").onclick = () => { plain = !plain; view(false); };
  $("res-text").onclick = () => view(false);
  $("res-headers").onclick = () => view(true);
  $("copy-result").onclick = () => copy($("preview").hidden ? response.headers.map(h=>h.join(": ")).join("\n") : plain?response.text:response.pretty);
  function sending(state) {
    $("send").innerHTML = icon(state?"Square":"Send",17)+"<span>"+(state?"取消":"发送")+"</span>";
    $("send").title = state?"取消请求":"发送请求 (Ctrl + Enter)";
    $("send").setAttribute("aria-label",state?"取消":"发送");
  }
  function remember(entry) {
    history.unshift(entry);
    history.length = Math.min(history.length,30);
  }
  async function send() {
    if (active) { active.cancel(); return; }
    const verb = $("method").value;
    let url, op;
    try {
      url = httpURL($("url").value).href;
      const headers = new Headers(values("headers"));
      let body;
      if (verb==="POST") {
        body = $("payload").value;
        if (!headers.has("content-type")) headers.set("content-type",$("kind").value==="JSON"?"application/json":"text/plain;charset=utf-8");
      }
      changed = true;
      sending(true);
      showResult("feedback","正在等待响应…");
      active = op = request(url,{method:verb,headers,body});
      const data = await op.promise;
      if (active!==op) return;
      remember({verb,url,status:data.status+" · "+data.ms+" ms"});
      response = data;
      plain = false;
      data.pretty = data.text;
      if (!data.truncated && /^[\s]*[[{]/.test(data.text)) {
        try { data.pretty = JSON.stringify(JSON.parse(data.text),null,2); } catch (_) {}
      }
      WB.record(verb+" · "+new URL(url).host,"HTTP "+data.status+" · "+data.bytes+" B\n"+(data.pretty||"（无响应体）"),data.ok,data.ms);
      showResult("result");
      $("metrics").replaceChildren(text("b","HTTP "+data.status,data.ok?"good":"bad"),
        text("span",data.ms+" ms"),text("span",data.bytes+" B"+(data.truncated?" · 已截断":"")));
      table($("header-list"), data.headers.length?data.headers:[["无可见响应头"]]);
      view(false);
    } catch (e) {
      if (op && active!==op) return;
      if (op) remember({verb,url,status:e.message==="请求已取消"?"已取消":"失败"});
      WB.record(verb,e.message,false);
      showResult("feedback", e.message);
    } finally {
      if (op === active || !op) { active = null; sending(false); }
    }
  }
  $("send").onclick = send;
  $("url").onkeydown = e => {if (e.key==="Enter" && !e.ctrlKey && !e.metaKey) send();};
  document.addEventListener("keydown",e => {
    if (!$("dock").contains(e.target) && WB.current==="http" && !WB.busy && (e.ctrlKey||e.metaKey) && e.key==="Enter") {
      e.preventDefault();
      if (!active) send();
    }
  });
  $("history").onclick = () => {
    modal("历史记录",`<p>仅保留本页最近 30 次请求的地址、方法和状态。选择一条填入地址和方法。</p><div id="recent" class="stack"></div><button id="clear-history">清空记录</button>`);
    if (!history.length) $("recent").append(text("p","暂无记录"));
    for (const item of history) {
      const b = document.createElement("button");
      b.append(text("b",item.verb), text("span",item.url,"fill ellipsis mono"),text("small",item.status));
      b.onclick = () => { close(); WB.useRequest(item.url,item.verb); };
      $("recent").append(b);
    }
    $("clear-history").disabled = !history.length;
    $("clear-history").onclick = () => { history=[];close(); };
  };
  const handle = $("splitter");
  function resize(height) {
    panel.style.setProperty("--req-height",Math.max(164,Math.min(height,panel.clientHeight-295))+"px");
  }
  handle.onpointerdown = e => {
    handle.setPointerCapture(e.pointerId);
    const y = e.clientY, h = panel.querySelector(".req-editor").offsetHeight;
    handle.onpointermove = move => resize(h+move.clientY-y);
  };
  handle.onlostpointercapture = () => {handle.onpointermove = null;};
  handle.onkeydown = e => {
    if (["ArrowUp","ArrowDown"].includes(e.key)) {
      e.preventDefault();
      resize(panel.querySelector(".req-editor").offsetHeight+(e.key==="ArrowUp"?-20:20));
    }
  };
})();
