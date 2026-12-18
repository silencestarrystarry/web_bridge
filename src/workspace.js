(function () {
  "use strict";
  const { $, page, button, toast, modal, close, text } = WB;
  const core = WBMiniCore;
  let doc = {version:1,files:[]}, adapter, selected = "", saving = false;
  let commands = [], cursor = 0;
  page("files",`
    <div class="workspace fill">
      <div class="file-nav stack">
        <input id="filter" type="search" placeholder="搜索文件" aria-label="搜索文件">
        <div id="file-list"></div>
      </div>
      <div class="stack editor">
        <div class="row">
          <input class="fill mono" id="filename" placeholder="notes.txt" aria-label="文件名" disabled>
          ${button("remove","Trash2","删除文件","square bare")}
          <button class="primary" id="save" disabled>保存</button>
        </div>
        <textarea id="document" class="code fill" aria-label="文件内容" placeholder="在浏览器中编辑纯文本…" spellcheck="false" disabled></textarea>
        <div class="row"><small id="dirty" class="fill"></small><small id="capacity"></small></div>
      </div>
    </div>
    <p id="file-note">正在打开浏览器存储…</p>`,
    button("backup","Database","备份与恢复","bare compact-action")+button("create","FilePlus2","新建","compact-action"));
  page("console",`
    <p>只操作工具箱里的文本文件。输入 help 查看命令，按 ↑ 或 ↓ 浏览历史记录。</p>
    <div class="terminal stack fill">
      <pre id="out" class="fill" aria-live="polite">Web Bridge · Mini Shell&#10;/workspace</pre>
      <form class="row" id="shell-form"><span>$</span><input id="command" class="mono fill" spellcheck="false" autocomplete="off" aria-label="Mini 命令" placeholder="help" disabled><button>执行</button></form>
    </div>`,button("clear-shell","Trash2","清屏","bare"));
  const find = path => doc.files.find(f=>f.path===path);
  function dirty() {
    const original = find(selected);
    return $("filename").value!==selected || $("document").value!==(original?original.text:"");
  }
  function draw() {
    const dirtyNow = dirty();
    $("dirty").textContent = dirtyNow ? "尚未保存" : selected ? "已保存" : "新文件";
    $("capacity").textContent = doc.files.length+" 个文件 · "+new Blob([$("document").value]).size+" B";
    $("remove").disabled = !selected || saving;
    $("save").disabled = !adapter || saving || !dirtyNow;
    $("save").textContent = selected && $("filename").value!==selected ? "另存为" : "保存";
  }
  function list() {
    const query = $("filter").value.toLowerCase();
    const files = doc.files.map(f=>f.path).filter(p=>p.toLowerCase().includes(query)).sort();
    $("file-list").replaceChildren();
    if (!files.length) $("file-list").append(text("p",query?"未找到文件":"暂无文件"));
    for (const path of files) {
      const b = text("button",path,"bare ellipsis");
      b.title = path;
      b.setAttribute("aria-current",String(path===selected));
      b.onclick = () => { if (path!==selected && canLeave()) open(path); };
      $("file-list").append(b);
    }
  }
  function open(path) {
    const item = find(path);
    selected = item?item.path:"";
    $("filename").value = selected;
    $("document").value = item ? item.text : "";
    list();draw();
  }
  function canLeave() {
    if (saving || !adapter) { toast("请等待存储就绪");return false; }
    if (dirty()) { toast("请先保存或放弃修改");return false; }
    return true;
  }
  async function persist(next,path) {
    if (saving || !adapter) return false;
    saving = true;
    draw();
    $("filename").disabled = $("document").disabled = true;
    try {
      await adapter.save(next);
      doc = next;
      open(path);
      return true;
    } catch (err) {
      toast("未保存，请保留草稿 · "+err.name);
      return false;
    } finally {
      saving = false;
      $("filename").disabled = $("document").disabled = false;
      draw();
    }
  }
  function confirmAction(title,message,label,run) {
    modal(title,`<p id="question"></p><div class="row end"><button id="back">取消</button><button class="primary" id="proceed"></button></div>`);
    $("question").textContent = message;
    $("back").onclick = close;
    $("proceed").textContent = label;
    $("proceed").onclick = () => { close();run(); };
  }
  $("filter").oninput = list;
  $("filename").oninput = $("document").oninput = draw;
  $("create").onclick = () => {
    if (!adapter || saving) return;
    const create = () => {open(""); $("filename").focus();};
    if (dirty()) confirmAction("放弃修改？","当前草稿还没有保存。","放弃并新建",create);
    else create();
  };
  const discard = text("button","放弃修改","bare");
  $("dirty").after(discard);
  discard.onclick = () => {
    if (!dirty() || saving) return;
    confirmAction("放弃修改？","文件将恢复到上次保存时的内容。","放弃修改",()=>open(selected));
  };
  $("save").onclick = async () => {
    try {
      const path = core.pathOf($("filename").value);
      if (selected!==path && find(path)) throw new Error("同名文件已存在，请换一个名称。");
      if (await persist(core.upsert(doc,path,$("document").value),path)) toast("已保存到 "+adapter.name);
    } catch (err) {toast(err.message);}
  };
  $("remove").onclick = () => {
    if (!canLeave() || !selected) return;
    confirmAction("删除文件？",selected,"删除",()=>persist({version:1,files:doc.files.filter(f=>f.path!==selected)},""));
  };
  document.addEventListener("keydown",e => {
    if (WB.current==="files" && !WB.busy && (e.ctrlKey || e.metaKey) && e.key.toLowerCase()==="s") {
      e.preventDefault();
      $("save").click();
    }
  });
  window.addEventListener("beforeunload",e=>{
    if (dirty() || saving) {e.preventDefault();e.returnValue="";}
  });
  $("backup").onclick = () => {
    if (!canLeave()) return;
    modal("备份与恢复",`<p>复制下方 JSON 保存备份，或粘贴备份后恢复。恢复会替换当前文件。</p>
      <textarea id="backup-data" class="code" rows="10" spellcheck="false" aria-label="工作区 JSON"></textarea>
      <div class="row end"><button id="select-data">全选</button><button id="restore">恢复备份</button></div>`);
    $("backup-data").value = JSON.stringify(doc,null,2);
    $("select-data").onclick = () => $("backup-data").select();
    $("restore").onclick = () => {
      try {
        const restored = core.validate(JSON.parse($("backup-data").value));
        confirmAction("替换工作区？","将使用备份中的 "+restored.files.length+" 个文件替换现有 "+doc.files.length+" 个文件。","确认恢复",
          ()=>persist(restored,""));
      } catch (err) { toast("无法恢复 · "+err.message); }
    };
  };
  function print(value) {
    $("out").textContent = ($("out").textContent+"\n"+value).slice(-65536);
    $("out").scrollTop = $("out").scrollHeight;
  }
  $("clear-shell").onclick = () => { $("out").textContent = ""; };
  $("command").onkeydown = e => {
    if (!["ArrowUp","ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    cursor = Math.min(commands.length,Math.max(0,cursor+(e.key==="ArrowUp"?-1:1)));
    $("command").value = commands[cursor] || "";
  };
  $("shell-form").onsubmit = async e => {
    e.preventDefault();
    const c = $("command").value.trim();
    if (!c || !adapter || saving) return;
    commands = commands.concat(c).slice(-50);
    cursor = commands.length;
    $("command").value = "";
    print("$ "+c);
    const result = core.runMiniCommand(doc,c);
    if (result.clear) { $("out").textContent = "";return; }
    if (result.doc!==doc) {
      if (dirty()) {print("文件编辑器中有未保存的修改。请先保存或放弃修改。");return;}
      if (!await persist(result.doc,selected)) {print("写入失败");return;}
    }
    print(result.output);
  };

  async function init() {
    const storage = await core.chooseStorage();
    const content = await storage.load();
    return {storage,value:content==null ? doc : core.validate(content)};
  }
  let timer;
  Promise.race([init(),new Promise((_,reject)=>{ timer = setTimeout(reject,3000); })]).then(({storage,value})=>{
    adapter = storage;
    doc = value;
    $("file-note").textContent = "浏览器私有文件 · 单个文件上限 2 MiB，合计 8 MiB。修改文件名后另存为副本。";
  }).catch(()=>{
    adapter = core.memoryAdapter();
    $("file-note").textContent = "无法读取持久存储，原数据未改动。当前工作区刷新后丢失，请及时备份。";
  }).finally(()=>{
    clearTimeout(timer);
    $("store-label").textContent = adapter.name;
    $("filename").disabled = $("document").disabled = $("command").disabled = false;
    open(doc.files.length?doc.files[0].path:"");
  });
})();
