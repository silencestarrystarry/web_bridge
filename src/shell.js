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
  const groups = [
    ["网络调试",["http","Globe","HTTP 请求"],["ping","Activity","HTTP Ping"],["ports","Server","端口报告"],["uri","Link2","协议实验室"]],
    ["实用工具",["codec","Braces","文本处理"],["diagnostics","LaptopMinimal","环境自检"]],
    ["工作空间",["files","Files","文本文件"],["console","SquareTerminal","分析终端"]],
    ["服务",["overview","Server","服务概览"],["lab","FlaskConical","响应模拟"]]
  ];
  const pages = groups.flatMap(g => g.slice(1));
  const tab = (id,img,title) => `<button id="${id}" type="button">${icon(img,17)}<span>${title}</span></button>`;
  root.innerHTML = `
    <header>
      <div class="brand">
        <svg viewBox="0 0 32 32" width="31" height="31" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="#5354df"/>
          <path d="M6.5 22v-6.5a6 6 0 0 1 12 0V22M13.5 22v-6.5a6 6 0 0 1 12 0V22" fill="none" stroke="white" stroke-width="2.7" stroke-linecap="round"/>
        </svg>Web Bridge
      </div>
      <div class="row head-start">
        ${button("nav-trigger","PanelLeft","切换侧边栏","square bare")}
        <nav aria-label="视图">${tab("mini-tab","Cable","浏览器工具箱")}${tab("full-tab","Server","服务工作台")}</nav>
      </div>
      <div class="head-end row">
        <button id="connection" class="bare"><i class="dot"></i><span id="connection-label" aria-live="polite">仅浏览器</span>${icon("ChevronDown",15)}</button>
        <span class="vline"></span>
        ${button("theme","Moon","深色模式","square bare")}
      </div>
    </header>
    <div id="scrim" hidden></div>
    <aside id="sidebar">
      <div class="nav-list">${groups.map(([title,...items],i) => `
        <section data-side="${i===3?"full":"mini"}">
          <h3>${title}</h3>
          ${items.map(([id,img,label])=>tab("nav-"+id,img,label)).join("")}
        </section>`).join("")}
      </div>
      <button class="host" id="settings">
        <span class="machine">${icon("Monitor",19)}</span>
        <span><strong id="host-title">连接设置</strong><small id="host-address"></small></span>
        ${icon("Settings2",17)}
      </button>
    </aside>
    <main id="content">${pages.map(([id])=>`<section id="page-${id}" class="page" hidden></section>`).join("")}</main>
    <footer>
      <span id="stage">Stage 0</span><span class="vline"></span>
      <span id="profile"></span>
      <span class="fill"></span><span>${icon("Database",13)}<span id="store-label">初始化存储</span></span>
      <span class="vline"></span><span class="mono">v5.0.0</span>
    </footer>
    <div id="shade" hidden><section role="dialog" aria-modal="true" aria-labelledby="dialog-title" class="dialog">
      <div class="row"><h2 class="fill" id="dialog-title"></h2>${button("close","X","关闭","square bare")}</div>
      <div id="dialog-body"></div>
    </section></div>
    <div id="toast" role="status" hidden></div>`;

  let mini = "http", full = "overview", current, returnFocus, toastTimer;
  const narrow = () => matchMedia("(max-width: 760px)").matches;
  function toggleMenu(open) {
    if (narrow()) {
      root.classList.toggle("open",open);
      $("scrim").hidden = !open;
    } else {
      root.classList.toggle("compact",!open);
    }
    $("nav-trigger").setAttribute("aria-expanded", String(open));
  }
  $("nav-trigger").onclick = () => toggleMenu(narrow() ? !root.classList.contains("open") : root.classList.contains("compact"));
  $("scrim").onclick = () => toggleMenu(false);
  window.addEventListener("resize", () => {
    if (!narrow()) { root.classList.remove("open"); $("scrim").hidden = true; }
  });
  function show(id) {
    const service = id === "overview" || id === "lab";
    if (service) full = id;
    else mini = id;
    current = id;
    root.querySelectorAll("[data-side]").forEach(group => { group.hidden = group.dataset.side !== (service?"full":"mini"); });
    pages.forEach(([name]) => {
      $("page-"+name).hidden = name !== id;
      $("nav-"+name).setAttribute("aria-current", String(name === id));
    });
    $("full-tab").setAttribute("aria-current",String(service));
    $("mini-tab").setAttribute("aria-current",String(!service));
    if (narrow()) toggleMenu(false);
    document.title = pages.find(p => p[0]===id)[2] + " · Web Bridge";
  }
  for (const [id] of pages) $("nav-"+id).onclick = () => show(id);
  $("mini-tab").onclick = () => show(mini);
  $("full-tab").onclick = () => show(full);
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
    } else if (e.key==="Escape" && narrow()) toggleMenu(false);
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
  show("http");
  window.WB = {$, button, icon, page, text, show, load, save, toast, modal, close, copy, table,
    get current() { return current; }, get busy() { return !$("shade").hidden || root.classList.contains("open"); }};
})();
