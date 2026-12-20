(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const icon = (name,size=18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${WBIcons[name]}</svg>`;
  const button = (id,name,label,cls="") => `<button type="button" id="${id}" class="${cls}" title="${label}" aria-label="${label}">${icon(name)}${cls.includes("square")?"":"<span>"+label+"</span>"}</button>`;
  const text = (tag,value,cls="") => {
    const node = document.createElement(tag);
    node.textContent = value;
    node.className = cls;
    return node;
  };
  function load(key) {
    try { return JSON.parse(localStorage.getItem("wb5." + key)); } catch (_) { return null; }
  }
  function save(key,value) {
    try { localStorage.setItem("wb5." + key,JSON.stringify(value)); return true; } catch (_) { return false; }
  }
  const root = $("app");
  root.removeAttribute("style");
  const pages = [
    ["commands","Zap","命令"],["http","Globe","HTTP 请求"],["ping","Activity","HTTP Ping"],
    ["ports","Server","端口报告"],["uri","Link2","协议实验室"],["codec","Braces","文本处理"],["diagnostics","LaptopMinimal","环境自检"],
    ["files","Files","文本文件"],["logs","ScrollText","运行日志"],["overview","Server","服务概览"],["lab","FlaskConical","响应模拟"]
  ];
  const tools = ["http","ping","ports","uri","codec","diagnostics"];
  const service = ["overview","lab"];
  const item = (id, name, title, hint=title) =>
    `<button id="${id}" type="button" title="${hint}">${icon(name,18)}<span>${title}</span></button>`;
  root.innerHTML = `
    <header>
      <div class="brand"><b>WB</b><span>Web Bridge</span></div>
      <div class="targets row">
        <div class="mode-strip row"><button id="pick-auto">自动</button><button id="pick-pc">本机</button><button id="pick-mumu">MuMu</button></div>
        <form class="row" id="quick-form">
          <input id="quick-url" aria-label="服务地址" spellcheck="false" autocomplete="off" class="mono">
          <button id="quick-connect" class="primary">连接</button>
        </form>
      </div>
      <div class="head-end row">
        <button id="connection" title="连接设置"><i class="dot"></i><span id="connection-label" aria-live="polite">仅浏览器</span>${icon("ChevronDown",14)}</button>
        ${button("settings","Settings2","连接设置","square")}
        ${button("theme","Moon","深色模式","square")}
        ${button("toggle-dock","PanelRight","切换终端","square")}
      </div>
    </header>
    <div class="mobile-tabs">
      ${item("to-work","PanelsTopLeft","工作区")}
      ${item("to-terminal","SquareTerminal","终端")}
    </div>
    <nav id="rail" aria-label="工作区">
      ${item("nav-commands","Zap","命令","命令模板 · Ctrl+K")}
      ${item("mini-tab","Wrench","工具箱","浏览器工具箱")}
      ${item("nav-files","FolderOpen","文件")}
      ${item("nav-logs","ScrollText","日志")}
      ${item("full-tab","Server","服务","服务工作台")}
      <div class="fill"></div>
      ${item("nav-console","SquareTerminal","终端","切换终端")}
    </nav>
    <main id="content">
      <div id="sections" class="row">${pages.filter(([id])=>tools.includes(id)||service.includes(id))
          .map(([id,img,title])=>item("nav-"+id,img,title)).join("")}</div>
      ${pages.map(([id])=>`<section id="page-${id}" class="page" hidden></section>`).join("")}
    </main>
    <div id="dock-divider" tabindex="0" role="separator" aria-label="调整终端宽度" aria-orientation="vertical" title="拖动调整终端宽度，双击复位"></div>
    <aside id="dock" aria-label="浏览器终端"></aside>
    <footer>
      <span id="stage">Stage 0</span><span class="vline"></span>
      <span id="profile"></span><span class="mono" id="host-address"></span>
      <span class="fill"></span><span>${icon("Database",13)}<span id="store-label">初始化存储</span></span>
      <span class="vline"></span><span class="mono">v5.1.0</span>
    </footer>
    <div id="shade" hidden><section role="dialog" aria-modal="true" aria-labelledby="dialog-title" class="dialog">
      <div class="row"><h2 class="fill" id="dialog-title"></h2>${button("close","X","关闭","square bare")}</div>
      <div id="dialog-body"></div>
    </section></div>
    <div id="toast" role="status" hidden></div>`;

  let mini = "http", current, returnFocus, toastTimer;
  const media = matchMedia("(max-width:960px)");
  function dock(open, focus=false) {
    if (media.matches) root.classList.toggle("terminal-only",open);
    else root.classList.toggle("dock-hidden",!open);
    $("to-terminal").setAttribute("aria-current",String(open));
    $("to-work").setAttribute("aria-current",String(!open));
    for (const key of ["nav-console","toggle-dock"]) $(key).setAttribute("aria-expanded",String(open));
    if (open && focus) $("command").focus();
  }
  const toggle = () => dock(media.matches ? !root.classList.contains("terminal-only") : root.classList.contains("dock-hidden"),true);
  $("toggle-dock").onclick = $("nav-console").onclick = toggle;
  $("to-work").onclick = () => dock(false);
  $("to-terminal").onclick = () => dock(true);
  function show(id) {
    if (id==="console") {dock(true,true);return;}
    const selected = pages.find(p=>p[0]===id);
    if (!selected) return;
    if (tools.includes(id)) mini = id;
    current = id;
    if (media.matches) dock(false);
    if (id==="commands") $("page-commands").classList.remove("inspecting");
    const tabs = tools.includes(id) ? tools : service.includes(id) ? service : [];
    $("sections").hidden = !tabs.length;
    for (const [name] of pages) {
      $("page-"+name).hidden = name!==id;
      const nav = $("nav-"+name);
      if (tabs.length && nav.parentNode===$("sections")) nav.hidden = !tabs.includes(name);
      nav.setAttribute("aria-current",String(name===id));
    }
    $("mini-tab").setAttribute("aria-current",String(tabs===tools));
    $("full-tab").setAttribute("aria-current",String(tabs===service));
    document.title = selected[2]+" · Web Bridge";
  }
  for (const [id] of pages) $("nav-"+id).onclick = () => show(id);
  $("mini-tab").onclick = () => show(mini);
  $("full-tab").onclick = () => show("overview");

  const divider = $("dock-divider");
  const width = value => {
    const size = Math.min(Math.max(320,Math.round(value)),Math.max(320,window.innerWidth-626));
    root.style.setProperty("--dock",size+"px");
    divider.setAttribute("aria-valuenow",size);
    return size;
  };
  function relayout() {
    if (!media.matches) {
      root.classList.remove("terminal-only");
      width(load("dockWidth") || innerWidth * 0.36);
    }
    dock(media.matches ? root.classList.contains("terminal-only") : !root.classList.contains("dock-hidden"));
  }
  window.addEventListener("resize",relayout);
  divider.onpointerdown = e => {
    divider.setPointerCapture(e.pointerId);
    divider.onpointermove = move => width(innerWidth-move.clientX);
  };
  divider.onlostpointercapture = () => {
    divider.onpointermove = null;
    save("dockWidth",$("dock").offsetWidth);
  };
  divider.ondblclick = () => save("dockWidth",width(innerWidth*0.36));
  divider.onkeydown = e => {
    if (["ArrowLeft","ArrowRight"].includes(e.key)) {
      e.preventDefault();
      save("dockWidth",width($("dock").offsetWidth+(e.key==="ArrowLeft"?24:-24)));
    }
  };
  relayout();
  function page(id, html, actions="") {
    const section = $("page-"+id);
    section.innerHTML = `<div class="title-row row"><h1 class="fill">${pages.find(p => p[0]===id)[2]}</h1>${actions}</div>${html}`;
    return section;
  }
  function toast(message) {
    clearTimeout(toastTimer);
    $("toast").textContent = message;
    $("toast").hidden = false;
    toastTimer = setTimeout(()=> { $("toast").hidden = true; },2900);
  }
  function close() {
    $("shade").hidden = true;
    $("dialog-body").replaceChildren();
    if (returnFocus) returnFocus.focus();
  }
  function modal(title,html) {
    if ($("shade").hidden) returnFocus = document.activeElement;
    $("dialog-title").textContent = title;
    $("dialog-body").innerHTML = html;
    $("shade").hidden = false;
    $("close").focus();
  }
  $("close").onclick = close;
  $("shade").onclick = e => { if(e.target===$("shade")) close(); };
  document.addEventListener("keydown",e => {
    if (!$("shade").hidden) {
      if (e.key === "Escape") close();
      if (e.key !== "Tab") return;
      const items = [...$("shade").querySelectorAll("button:enabled, input:enabled, select:enabled, textarea:enabled")].filter(el=>el.getClientRects().length);
      const first = items[0], last = items[items.length-1];
      if (e.shiftKey && document.activeElement===first) {e.preventDefault();last.focus();}
      if (!e.shiftKey && document.activeElement===last) {e.preventDefault();first.focus();}
    } else if (e.key==="Escape" && media.matches) dock(false);
  });
  function theme(dark) {
    root.dataset.theme = dark?"dark":"light";
    $("theme").innerHTML = icon(dark?"Sun":"Moon");
    $("theme").title = dark?"浅色模式":"深色模式";
    $("theme").setAttribute("aria-label",$("theme").title);
  }
  theme(load("dark") === true);
  $("theme").onclick = () => {
    const dark = root.dataset.theme !== "dark";
    theme(dark);
    save("dark",dark);
  };
  async function copy(value) {
    try { await navigator.clipboard.writeText(value); toast("已复制"); }
    catch (_) {
      modal("选择文本后复制", '<textarea class="code" id="manual-copy" rows="10" readonly></textarea>');
      $("manual-copy").value = value;
      $("manual-copy").select();
    }
  }
  function table(target, rows) {
    target.replaceChildren();
    for (const values of rows) {
      const tr = document.createElement("tr");
      values.forEach(value => tr.append(text("td",value)));
      target.append(tr);
    }
  }
  show("commands");
  window.WB = {$, button, icon, page, text, show, dock, load, save, toast, modal, close, copy, table,
    get current() { return current; }, get busy() { return !$("shade").hidden; }};
})();
