(function () {
  "use strict";
  const { $, text, icon, button, save, load, show, toast, modal, close } = WB;
  const { groups,templates,compile,validate,http,parse } = WBCatalog;
  const root=$("page-commands");
  root.innerHTML=`
    <div class="cmd-head stack">
      <div class="row">
        <label class="cmd-search row fill">${icon("Search",16)}
          <input class="fill" id="cmd-search" type="search" placeholder="搜索命令名称、标签或内容" aria-label="搜索命令">
          <kbd>Ctrl K</kbd>
        </label>
        ${button("cmd-new","Plus","新建","primary")}
        ${button("cmd-io","ArrowLeftRight","JSON")}
      </div>
      <div class="row" id="cmd-groups"></div>
    </div>
    <div class="cmd-split fill">
      <div id="cmd-list" aria-label="命令列表"></div>
      <p id="cmd-empty" hidden>可切换分类或清空搜索条件。</p>
      <div id="inspector" class="stack">
        <div class="row">
          <button id="back-list" class="square bare" title="返回命令列表">${icon("ArrowLeft")}</button>
          <h1 class="fill" id="cmd-title"></h1>
          ${button("favorite","Star","收藏","bare")}
        </div>
        <p id="cmd-desc"></p>
        <div class="row"><span class="tag" id="category"></span><span class="tag" id="scope"></span></div>
        <div class="row" id="custom-controls">${button("cmd-edit","SquarePen","编辑")}${button("cmd-remove","Trash2","删除")}</div>
        <div id="fields" class="stack"></div>
        <div id="preview-label" class="row"><strong class="fill">命令预览</strong>${button("copy-preview","Copy","复制","bare")}</div>
        <pre id="cmd-preview" class="code"></pre>
        <div class="row wrap" id="cmd-actions">
          <button class="primary" id="execute-template">${icon("Play",15)}执行 <small>Ctrl ↵</small></button>
          ${button("fill-terminal","ArrowRightToLine","填入终端")}
          ${button("save-template","Save","另存为","bare")}
        </div>
        <div class="row" id="cmd-links"><button class="bare" id="advanced"></button><span class="fill"></span><button class="bare" id="reset-fields">重置参数</button></div>
      </div>
    </div>`;

  const query=$("cmd-search"), list=$("cmd-list"), inspector=$("inspector");
  const drafts=new Map(), favorites=new Set(Array.isArray(load("stars"))?load("stars"):[]);
  let saved=[], category="全部", current=templates[0], origin=WBBridge.LOCAL;
  try { saved=validate(load("recipes")||[]); } catch (_) {toast("模板数据异常，本次已跳过读取");}
  const custom = entry => ({
    title:entry.title,desc:"浏览器中保存的模板",group:"自定义",custom:true,id:"local:"+entry.title,icon:"SquareTerminal",
    fields:[{type:"area",label:"命令内容",value:entry.command}]
  });
  function persist(key,value) {
    if (!save(key,value)) toast("当前存储不可用，修改仅在本页生效。");
  }
  function toggle(id) {
    if (favorites.has(id)) favorites.delete(id);else favorites.add(id);
    persist("stars",[...favorites]);
    if (category==="收藏") search();
    else {drawList();syncFavorite();}
  }
  function syncFavorite() {
    const liked=favorites.has(current.id);
    $("favorite").setAttribute("aria-pressed",String(liked));
    $("favorite").querySelector("span").textContent=liked?"已收藏":"收藏";
  }
  function all() {return saved.map(custom).concat(templates);}
  function drawList() {
    const term=query.value.trim().toLowerCase();
    const rows=all().filter(t=>(category==="全部" || category===t.group || category==="收藏"&&favorites.has(t.id)) &&
      [t.id,t.title,t.group,t.desc,...t.fields.map(f=>f.value)].join(" ").toLowerCase().includes(term));
    list.replaceChildren();
    $("cmd-groups").querySelectorAll("button").forEach(b=>{
      b.setAttribute("aria-current",String(b.dataset.group===category));
    });
    inspector.hidden=!rows.length;
    $("cmd-empty").hidden=!!rows.length;
    if (!rows.length) list.append(text("p",category==="收藏"?"暂无匹配的收藏":"没有匹配的命令"));
    for (const t of rows) {
      const row=text("div","","row cmd-row");
      row.classList.toggle("chosen",t.id===current.id);
      const choose=text("button","","fill cmd-select");
      choose.innerHTML=icon(t.icon,17);
      const caption=text("span","","fill");
      caption.append(text("b",t.title,"ellipsis"),text("small",t.desc,"ellipsis"));
      choose.append(caption);
      choose.title=t.desc;
      choose.dataset.key=t.id;
      choose.setAttribute("aria-current",String(t.id===current.id));
      choose.onclick=()=>select(t,true);
      const star=text("button","","square bare star");
      star.innerHTML=icon("Star",15);
      star.title=favorites.has(t.id)?"取消收藏":"收藏";
      star.setAttribute("aria-label",star.title+" "+t.title);
      star.setAttribute("aria-pressed",String(favorites.has(t.id)));
      star.onclick=()=>toggle(t.id);
      row.append(choose,star);list.append(row);
    }
    return rows;
  }
  list.onkeydown=e=>{
    if (!["ArrowUp","ArrowDown"].includes(e.key)) return;
    const row=e.target.closest(".cmd-row");
    if (!row) return;
    e.preventDefault();
    const next=e.key==="ArrowUp"?row.previousElementSibling:row.nextElementSibling;
    if (next) next.querySelector(".cmd-select").focus();
  };
  function select(t,expand=false) {
    current=t;
    if (expand) root.classList.add("inspecting");
    drawList();syncFavorite();
    $("cmd-title").textContent=t.title;
    $("cmd-desc").textContent=t.desc;
    $("category").textContent=t.group;
    $("custom-controls").hidden=!t.custom;
    $("fields").replaceChildren();
    $("fields").hidden=!t.fields.length;
    const values=drafts.get(t.id);
    t.fields.forEach((f,i)=>{
      const label=text("label",f.label,"stack");
      const el=document.createElement(f.type==="select"?"select":f.type==="area"?"textarea":"input");
      if (f.options) for(const [key,caption] of f.options) el.add(new Option(caption,key));
      if (f.type==="area") el.rows=5;
      if (f.type!=="select") el.className="mono";
      el.spellcheck=false;
      el.value=values?values[i]:f.type==="url"?origin+f.value:f.value;
      el.setAttribute("aria-label",f.label);
      label.append(el);
      $("fields").append(label);
    });
    const advanced = http.has(t.id)?"http":t.transform?"codec":t.id==="uri"?"uri":t.id==="check"?"diagnostics":t.group==="文件"?"files":"";
    $("advanced").hidden=!advanced;
    $("advanced").textContent=({http:"打开请求编辑器",codec:"打开文本工具",uri:"打开协议检查",diagnostics:"查看自检详情",files:"打开文件区"})[advanced]||"";
    $("advanced").onclick=()=>{
      const vals=readFields();
      if (advanced==="http") {
        const url=/^\/(?!\/)/.test(vals[0])?origin+vals[0]:vals[0];
        WB.useRequest(url,t.id==="ping"?"GET":t.id.toUpperCase(),vals[1]||"");return;
      }
      if (advanced==="codec") {
        $("transform").value=t.transform;
        $("codec-input").value=vals[0];$("codec-input").oninput();
      }
      if (advanced==="uri") {$("uris").value=vals[0];$("uris").oninput();}
      show(advanced);
    };
    $("reset-fields").hidden=!t.fields.length;
    inspector.scrollTop=0;
    preview();
  }
  const readFields=()=>Array.from($("fields").querySelectorAll("input,textarea,select"),el=>el.value);
  function preview() {
    const output=$("cmd-preview");
    try {
      const value=compile(current,readFields(),origin);
      const {id}=parse(value);
      output.textContent=value;
      output.classList.remove("bad");
      $("scope").textContent=http.has(id)?"HTTP · 单次请求":"纯前端";
      return value;
    } catch(e) {
      output.textContent=e.message;output.classList.add("bad");$("scope").textContent="待检查";
      return "";
    }
  }
  $("fields").oninput=()=>{
    drafts.set(current.id,readFields());preview();
  };
  $("reset-fields").onclick=()=>{drafts.delete(current.id);select(current);};
  $("back-list").onclick=()=>root.classList.remove("inspecting");
  $("favorite").onclick=()=>toggle(current.id);
  for (const group of groups) {
    const b=text("button",group);
    b.dataset.group=group;
    b.onclick=()=>{category=group;search();};
    $("cmd-groups").append(b);
  }
  function search() {
    root.classList.remove("inspecting");
    list.scrollTop=0;
    const rows=drawList();
    if (rows.length && !rows.some(item=>item.id===current.id)) select(rows[0]);
    else syncFavorite();
  }
  query.oninput=search;
  query.onkeydown=e=>{
    if (e.key==="Enter" && !e.isComposing && !e.ctrlKey && !e.metaKey) {
      const first=list.querySelector(".cmd-select");
      if (first) first.click();
    }
  };
  $("execute-template").onclick=()=>{
    const value=preview();
    if (value) WB.run(value,current.title);
  };
  $("fill-terminal").onclick=()=>{const value=preview();if(value)WB.fillInput(value);};
  $("copy-preview").onclick=()=>{const value=preview();if(value)WB.copy(value);};
  function replaceCustom(next,selected) {
    saved=validate(next);
    persist("recipes",saved);
    query.value="";category="自定义";list.scrollTop=0;
    close();
    if (selected) select(custom(selected),true);
    else if (saved.length) select(custom(saved[0]));
    else {category="全部";select(templates[0]);root.classList.remove("inspecting");}
  }
  function editTemplate(value,entry) {
    modal(entry?"编辑模板":"新建模板",`<div class="stack editor-form">
      <label>名称<input id="new-name" maxlength="50" placeholder="例如 项目自检"></label>
      <label>命令<textarea class="code" rows="5" id="new-source" spellcheck="false" placeholder="例如 check"></textarea></label>
      <small>只支持 help 中的浏览器命令。模板会在浏览器中明文保存，请勿填写密钥或密码。</small>
      <p id="new-error" class="bad"></p>
      <div class="row end"><button id="new-save" class="primary">保存模板</button></div></div>`);
    $("new-name").value=entry?entry.title:"";
    $("new-source").value=value;
    $("new-name").focus();
    $("new-save").onclick=()=>{
      try {
        const row={title:$("new-name").value.trim(),command:$("new-source").value};
        const next=validate([row,...saved.filter(x=>!entry || entry.title!==x.title)]);
        if (entry) {
          drafts.delete(entry.id);
          if (favorites.delete(entry.id)) {favorites.add(custom(row).id);persist("stars",[...favorites]);}
        }
        replaceCustom(next,row);
      } catch (e) {$("new-error").textContent=e.message;}
    };
  }
  WB.editTemplate=editTemplate;
  $("cmd-new").onclick=()=>editTemplate("");
  $("save-template").onclick=()=>editTemplate(preview());
  $("cmd-edit").onclick=()=>editTemplate(readFields()[0],current);
  $("cmd-remove").onclick=()=>{
    modal("删除模板？",'<p id="removing"></p><div class="row end"><button id="delete-template">确认删除</button></div>');
    $("removing").textContent=current.title;
    $("delete-template").onclick=()=>{
      drafts.delete(current.id);favorites.delete(current.id);persist("stars",[...favorites]);
      replaceCustom(saved.filter(item=>item.title!==current.title));
    };
  };
  $("cmd-io").onclick=()=>{
    modal("自定义模板 · JSON",`<p>复制现有模板，或粘贴含 title 和 command 的数组追加导入。重名或无效时整批取消。</p>
      <textarea rows="9" id="template-json" class="code" aria-label="模板 JSON" spellcheck="false"></textarea>
      <p class="bad" id="import-error"></p>
      <div class="row end"><button id="select-json">全选</button><button id="import" class="primary">追加导入</button></div>`);
    $("template-json").value=JSON.stringify(saved,null,2);
    $("select-json").onclick=()=>$("template-json").select();
    $("import").onclick=()=>{
      try {
        const batch=validate(JSON.parse($("template-json").value));
        if(!batch.length)throw new Error("没有可导入的模板。");
        replaceCustom([...batch,...saved],batch[0]);
      } catch(e) {$("import-error").textContent=e.message;}
    };
  };
  document.addEventListener("keydown",e=>{
    if (WB.busy || e.isComposing || !(e.ctrlKey||e.metaKey)) return;
    if (e.key.toLowerCase()==="k") {
      e.preventDefault();show("commands");root.classList.remove("inspecting");query.select();query.focus();
    }
    if (e.key==="Enter" && WB.current==="commands" && inspector.getClientRects().length &&
        (e.target===document.body || root.contains(e.target)) && e.target!==query) {
      e.preventDefault();$("execute-template").click();
    }
  });
  WB.setTarget = value=>{
    if (origin===value) return;
    const old=origin;origin=value;
    for(const t of templates.filter(t=>http.has(t.id))) {
      const values=drafts.get(t.id);
      if (values && values[0]===old+t.fields[0].value) values[0]=value+t.fields[0].value;
    }
    if(http.has(current.id)) select(current);
  };
  select(current);
})();
