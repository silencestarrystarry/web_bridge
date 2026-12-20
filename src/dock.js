(function () {
  "use strict";
  const {$,button,icon,page,text,copy,toast,dock} = WB;
  const {http,parse} = WBCatalog;
  $("dock").innerHTML = `
    <div class="term-head row">
      <strong>${icon("SquareTerminal",17)} 终端</strong>
      <div class="fill"></div>
      <button id="term-output">输出</button><button id="term-history">历史</button>
      ${button("copy-shell","Copy","复制输出","square")}
      ${button("clear-shell","Trash2","清空输出","square")}
      ${button("close-dock","PanelRight","收起终端","square")}
    </div>
    <div class="term-bar row"><span class="led"></span>分析终端<span class="fill"></span><span class="ellipsis" id="cwd">/workspace</span><button id="shell-help">帮助</button></div>
    <div id="out" role="log" aria-live="polite" class="fill"></div>
    <div id="past" class="fill" hidden></div>
    <form id="shell-form">
      <textarea rows="3" autocomplete="off" spellcheck="false" class="code" id="command" placeholder="输入 help 查看命令，↑ ↓ 翻阅历史" aria-label="Mini 命令"></textarea>
      <div class="row">
        <button type="button" id="clear-command">清空</button>
        <button type="button" id="keep-command">存为模板</button>
        <span class="fill"></span>
        <button id="stop" hidden type="button">中止</button>
        <button class="primary" id="run-command">${icon("Play",14)}执行 <small>Ctrl ↵</small></button>
      </div>
    </form>`;
  page("logs",`
    <div class="row"><input type="search" class="fill" id="filter-log" placeholder="过滤操作、时间或结果" aria-label="过滤日志">
      <select id="log-status" aria-label="筛选状态"><option value="">全部状态</option><option value="ok">成功</option><option value="error">失败</option></select>
    </div>
    <div id="entries"></div>
    <small>仅记录本页最近 40 次操作。点击记录查看当时的输出。</small>`,
    button("copy-log","Copy","复制摘要","bare compact-action")+button("clear-log","Trash2","清空日志","compact-action"));
  const history=[];
  let cursor=0, draft="", active=false, inflight, bytes=0;
  const printable = x => String(x).slice(0,65536)+(String(x).length>65536?"\n… 终端预览已截断":"");
  const time = () => new Date().toLocaleTimeString("zh-CN",{hour12:false});
  const screen=$("out"), input=$("command");
  function tab(past) {
    screen.hidden = past;
    $("past").hidden = !past;
    $("term-output").setAttribute("aria-current",String(!past));
    $("term-history").setAttribute("aria-current",String(past));
    if (!past) screen.scrollTop=screen.scrollHeight;
  }
  function print(item) {
    const line=text("div","","line");
    const meta=text("div","","row result-meta");
    meta.append(text("span",item.at),text("b",item.title,"fill"),text("span",item.ok?"OK":"ERR",item.ok?"ok":"err"));
    if (item.ms!=null) meta.append(text("span",item.ms+" ms"));
    line.append(meta,text("pre",item.body,item.ok?"":"err"));
    screen.append(line);
    while (screen.childElementCount>history.length) screen.firstElementChild.remove();
    screen.scrollTop=screen.scrollHeight;
  }
  function fillInput(value) {
    dock(true,true);
    input.value=value;
    input.setSelectionRange(value.length,value.length);
    tab(false);
  }
  function filtered() {
    const q=$("filter-log").value.trim().toLowerCase(), status=$("log-status").value;
    return history.filter(h=>(!status || status===(h.ok?"ok":"error")) &&
      (!q || (h.at+" "+h.title+" "+h.body).toLowerCase().includes(q)));
  }
  function lists() {
    for (const [node,items] of [[$("past"),history],[$("entries"),filtered()]]) {
      node.replaceChildren();
      if (!items.length) node.append(text("p","暂无匹配记录"));
      for (const item of items) {
        const row=text("button","","row log-entry");
        row.append(text("span",item.at),text("b",item.title,"fill ellipsis"),
          text("small",item.ms==null?"":item.ms+" ms"),text("strong",item.ok?"成功":"失败",item.ok?"ok":"err"));
        row.title = "查看结果";
        row.onclick=()=>{
          dock(true);tab(false);
          screen.replaceChildren();
          print(item);
          if (item.source) {input.value=item.source;cursor=0;}
        };
        node.append(row);
      }
    }
  }
  function record(title,body,ok=true,ms=null,source="") {
    const item = {title,body:printable(body),ok,ms,source,at:time()};
    history.unshift(item);
    bytes+=item.body.length+source.length;
    while (history.length>40 || bytes>1048576) {
      const last=history.pop();
      bytes-=last.body.length+last.source.length;
    }
    print(item);lists();cursor=0;
  }
  Object.assign(WB,{record,fillInput});
  $("term-output").onclick = () => tab(false);
  $("term-history").onclick = () => tab(true);
  $("filter-log").oninput = $("log-status").onchange = lists;
  $("clear-log").onclick = () => {
    history.length=bytes=cursor=0;
    screen.replaceChildren();lists();
  };
  $("copy-log").onclick = () => copy(filtered().map(h=>[h.at,h.title,h.ok?"成功":"失败",h.ms==null?"":h.ms+" ms"].join("\t")).join("\n"));
  $("copy-shell").onclick = () => copy([...screen.children].map(row=>row.innerText).join("\n\n"));
  $("clear-shell").onclick = () => {screen.replaceChildren();tab(false);};
  $("close-dock").onclick = () => dock(false);
  $("clear-command").onclick = () => {input.value="";input.focus();};
  $("keep-command").onclick = () => WB.editTemplate(input.value);
  $("stop").onclick = () => {if(inflight) inflight.cancel();};
  tab(false);
  lists();

  function environment(args) {
    const [area,format] = args.trim().split(/\s+/);
    const pageData = [
      ["页面来源",location.protocol==="file:"?"本地 HTML":location.origin],
      ["窗口类型",window===window.top?"独立窗口":"嵌入页面"],
      ["安全上下文",isSecureContext?"是":"否"],
      ["当前视口",innerWidth+" × "+innerHeight],
      ["页面语言",navigator.language]
    ];
    const storage = [
      ["工作区",$("store-label").textContent],
      ...WBMiniCore.capabilities().filter(x=>/IndexedDB|OPFS|WebCrypto|WebAssembly/.test(x.name))
        .map(x=>[x.name.replace(" API",""),x.status.startsWith("API 存在")?"已提供":"未提供或受限"])
    ];
    const rows=area==="page"?pageData:area==="storage"?storage:pageData.concat(storage);
    if (format==="json") return JSON.stringify(Object.fromEntries(rows),null,2);
    return rows.map(([key,value])=>key+" ".repeat(Math.max(2,16-key.replace(/[^\x00-\xff]/g,"xx").length))+value).join("\n");
  }
  async function singleRequest({id,url,body}) {
    const options={method:id==="ping"?"GET":id.toUpperCase(),max:65536};
    if(id==="post"){
      options.body=body;
      options.headers={"Content-Type":"application/json"};
    }
    if(id==="ping") options.timeout=5000;
    inflight=WBBridge.request(url,options);
    $("stop").hidden=false;
    const res=await inflight.promise;
    const head="HTTP "+res.status+" · "+res.bytes+" B · "+res.ms+" ms";
    let detail=res.text;
    if(id==="ping") detail="收到响应头    "+res.firstByte+" ms\n读取完成      "+res.ms+" ms";
    else if(id==="head") detail=res.headers.map(h=>h.join(": ")).join("\n");
    else if(!res.truncated && /^[\s]*[[{]/.test(detail)) {
      try {detail=JSON.stringify(JSON.parse(detail),null,2);} catch (_) {}
    }
    return {ok:res.ok,body:head+"\n"+detail+(res.truncated?"\n… 已截断":"")};
  }
  async function operate(command,source) {
    const {id,args,definition}=command;
    if (http.has(id)) return singleRequest(command);
    if (definition && definition.transform) return {body:await WB.transforms[definition.transform](args)};
    if (id==="env") return {body:environment(args)};
    if (id==="check") {
      const rows=await WB.selfCheck();
      return {body:rows.map(r=>r.name.padEnd(16)+r.status+" "+r.reason).join("\n")};
    }
    if (id==="uri") {
      const lines=WBAnalysis.batch(args).map(r=>[r.line,r.scheme,r.status,r.host,r.note]);
      return {body:lines.map(r=>r.join("   ")).join("\n")};
    }
    if (id==="help") return {body:"浏览器命令\n"+WBCatalog.templates.map(t=>t.id.padEnd(12)+t.title).join("\n")+
      "\n\n"+await WB.runMini("help")+"\n\nCtrl+K 搜索模板，Ctrl+Enter 执行，Shift+Enter 换行"};
    const output=await WB.runMini(source,history.filter(h=>h.source).map(h=>h.source).reverse());
    return {body:output,ok:!/^(用法：|文件不存在|文件已存在|路径无效|无效的工作区)/.test(output)};
  }
  async function run(source,title) {
    if (!source.trim()) {toast("请先输入命令");return;}
    if (active) {toast("请等待当前操作完成");return;}
    dock(true);tab(false);
    active=true;
    $("run-command").disabled=true;
    $("execute-template").disabled=true;
    $("dock").classList.add("running");
    const start=performance.now();
    let label=title || "Mini Shell";
    try {
      const cmd=parse(source);
      if (cmd.id==="clear") {screen.replaceChildren();return;}
      label=title || (cmd.definition?cmd.definition.title:cmd.id);
      const result=await operate(cmd,source);
      record(label,result.body,result.ok!==false,Math.round(performance.now()-start),source);
    } catch(e) {
      record(label,e.message,false,Math.round(performance.now()-start),source);
    } finally {
      active=false;inflight=null;
      $("stop").hidden=true;
      $("run-command").disabled=false;
      $("execute-template").disabled=false;
      $("dock").classList.remove("running");
    }
  }
  WB.run = run;
  $("shell-help").onclick=()=>run("help","命令帮助");
  $("shell-form").onsubmit = e=>{
    e.preventDefault();
    if (!input.value.trim()) {toast("请先输入命令");return;}
    if (!active) {
      const source=input.value;
      input.value="";cursor=0;draft="";
      run(source);
    }
  };
  input.onkeydown = e=>{
    if (e.isComposing) return;
    if (e.ctrlKey && e.key.toLowerCase()==="l") {e.preventDefault();$("clear-shell").click();return;}
    if (e.key==="Tab" && !e.shiftKey && input.value && input.selectionStart===input.value.length) {
      const word=input.value.split(/[\s|]/).at(-1);
      const prefix=input.value.slice(0,input.value.length-word.length);
      const items=!prefix.trim() || prefix.trim().endsWith("|") ?
        [...new Set([...WBTerminal.commands,...WBCatalog.templates.map(t=>t.id)])] : WB.completeFile();
      const matches=items.filter(v=>v.startsWith(word));
      if (matches.length) {
        e.preventDefault();
        if (matches.length===1) input.value=prefix+(/[\s|>]/.test(matches[0])?JSON.stringify(matches[0]):matches[0])+" ";
        else toast(matches.slice(0,10).join("  ·  "));
      }
      return;
    }
    if (e.key==="Enter" && !e.shiftKey && (!input.value.includes("\n") || e.ctrlKey || e.metaKey)) {
      e.preventDefault();e.stopPropagation();$("run-command").click();return;
    }
    if (!["ArrowUp","ArrowDown"].includes(e.key) || e.shiftKey ||
        (input.value.includes("\n") && !e.altKey)) return;
    const lines=history.filter(h=>h.source);
    if (!lines.length) return;
    e.preventDefault();
    if (!cursor) draft=input.value;
    cursor=Math.min(lines.length,Math.max(0,cursor+(e.key==="ArrowUp"?1:-1)));
    input.value=cursor?lines[cursor-1].source:draft;
  };
  WB.storageReady.then(()=>{
    if (!history.length) record("运行环境概览",environment("all text"));
  });
})();
