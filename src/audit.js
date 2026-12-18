(function () {
  "use strict";
  const {page,$,text,table,button,modal,close,toast}=WB;
  const {batch,build,catalogue,csv}=WBAnalysis;
  const {readReport,compare,select,states,example,summarize}=WBReports;
  const options=values=>values.map(v=>"<option>"+v+"</option>").join("");
  const unique=items=>[...new Set(items)];
  function download(name,content,mime) {
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([content],{type:mime}));
    a.download=name;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function grid(id,headers,values,numeric) {
    const root=$(id+"-grid");
    root.innerHTML=`<div class="box report-table"><table><thead><tr></tr></thead><tbody id="${id}-list"></tbody></table>
      <p class="no-data"></p></div>
      <div class="row wrap grid-foot"><small class="fill" role="status"></small>
        <button data-op="back" aria-label="上一页">‹</button><span class="counter mono"></span><button data-op="next" aria-label="下一页">›</button>
        <button data-op="csv">导出 CSV</button><button data-op="json">JSON</button></div>`;
    const btn=name=>root.querySelector('[data-op="'+name+'"]');
    const buttons=headers.map((h,i)=>{
      const th=document.createElement("th"),b=text("button",h,"bare");
      th.append(b);root.querySelector("thead tr").append(th);
      b.onclick=()=>{dir=col===i?-dir:1;col=i;refresh(data,empty);};
      return b;
    });
    let data=[],sorted=[],offset=0,col=-1,dir=1,empty="";
    const collator=new Intl.Collator("zh-CN",{numeric:true});
    function refresh(rows,message="没有匹配的结果") {
      data=rows;empty=message;offset=0;
      sorted=col<0?rows:rows.map(r=>[r,values(r)[col]]).sort((a,b)=>dir*(numeric.includes(col)?a[1]-b[1]:collator.compare(a[1],b[1]))).map(r=>r[0]);
      buttons.forEach((b,i)=>{b.textContent=headers[i]+(i===col?(dir===1?" ↑":" ↓"):"");});
      render();
    }
    function render() {
      const tbody=$(id+"-list");
      table(tbody,sorted.slice(offset,offset+50).map(values));
      for(const r of tbody.rows) {
        if(id!=="uri" && id!=="port") continue;
        const cell=r.cells[id==="uri"?4:3];
        if(["通过","open"].includes(cell.textContent)) cell.className="good";
        if(["错误","受限","closed"].includes(cell.textContent)) cell.className="bad";
      }
      root.querySelector("p").hidden=!!sorted.length;
      root.querySelector("p").textContent=empty;
      root.querySelector("small").textContent="筛选结果 "+sorted.length+" 条";
      root.querySelector(".counter").textContent=(sorted.length?offset/50+1:0)+" / "+Math.ceil(sorted.length/50);
      btn("back").disabled=!offset;
      btn("next").disabled=offset+50>=sorted.length;
      btn("csv").disabled=btn("json").disabled=!sorted.length;
      root.querySelector(".report-table").scrollTop=0;
    }
    btn("back").onclick=()=>{offset-=50;render();};
    btn("next").onclick=()=>{offset+=50;render();};
    btn("csv").onclick=()=>download(id+".csv","\ufeff"+csv([headers,...sorted.map(values)]),"text/csv;charset=utf-8");
    btn("json").onclick=()=>download(id+".json",JSON.stringify(sorted,(k,v)=>k==="key"?undefined:v,2),"application/json");
    return {refresh,rows:()=>sorted};
  }
  const input=(id,label,placeholder)=>`<input type="search" class="fill" aria-label="${label}" placeholder="${placeholder}" id="${id}">`;
  const chooser=(id,label,values)=>`<select aria-label="${label}" id="${id}"><option value="">${label}</option>${options(values)}</select>`;
  page("ports",`
    <div class="row wrap import-head">
      <button class="primary" id="report-open">导入 Nmap XML</button>
      <button id="baseline-open" disabled>对比基线</button><button class="bare" id="remove-base" hidden>移除基线</button>
      <input hidden id="report-file" type="file" accept=".xml,text/xml,application/xml">
      <input hidden id="baseline-file" type="file" accept=".xml,text/xml,application/xml">
      <span class="fill"></span><button id="demo-report">载入对比示例</button>
    </div>
    <div id="report-drop" tabindex="0" role="button" aria-label="选择 Nmap XML 报告">
      ${WB.icon("Files",32)}<h2>拖入已有的 Nmap XML 报告</h2>
      <p>按主机、服务和端口查看记录。导入第二份报告，比较状态与版本变化。</p>
      <small>本地解析 · 每份 16 MiB 以内 · 不发起扫描</small>
    </div>
    <p id="report-error" role="alert" class="bad" hidden></p>
    <div class="stack" id="report-summary" hidden>
      <div class="row wrap"><strong id="report-name" class="fill"></strong><small id="base-name"></small></div>
      <div class="audit-metrics" id="port-stats"></div>
      <p id="report-info"></p>
      <div id="report-views" class="tabs">
        <button id="view-port">端口明细</button><button id="view-host">主机汇总</button><button id="view-service">开放服务</button>
      </div>
      <div id="port-filters" class="row wrap filters">
        ${input("report-query","搜索报告","地址、主机名、服务或版本")}
        ${input("report-ports","端口范围","端口 53,443,8000-8080")}
        ${chooser("report-protocol","传输协议",["tcp","udp","sctp","ip"])}
        ${chooser("report-state","端口状态",[...states,"未记录"])}
        ${chooser("report-change","全部变化",["仅本次","仅基线","状态变化","服务变化","相同"])}
        <button id="reset-report" class="bare">重置</button>
      </div>
      <div id="port-grid"></div>
      <div class="row wrap filters" id="summary-filters" hidden>
        ${input("summary-query","搜索当前汇总","搜索汇总中的任意字段")}
        <small>按本次报告汇总，开放数只计 open</small>
      </div>
      <div id="host-grid" hidden></div><div id="service-grid" hidden></div>
    </div>`,button("clear-report","Trash2","清空","bare"));
  const portGrid=grid("port",["地址 / 主机","传输","端口","状态","服务 / 版本","对比","基线状态 / 服务"],
    r=>[[r.address,r.name].filter(Boolean).join(" · "),r.transport,r.port,r.state,[r.service,r.version].filter(Boolean).join(" ")||"—",
        r.change||"—",[r.prior,r.priorService].filter(Boolean).join(" ")||"—"],[2]);
  const hostGrid=grid("host",["地址","主机名","主机状态","明细数","开放数","已标识开放服务"],
    r=>[r.address,r.name||"—",r.status,r.total,r.open,r.services||"—"],[3,4]);
  const serviceGrid=grid("service",["服务","主机数","记录数","端口 / 传输","版本"],
    r=>[r.service,r.hosts,r.total,r.ports,r.versions||"—"],[1,2]);
  let current=null,baseline=null,merged=[],generation=0,summary={hosts:[],services:[]};
  function filterSummary() {
    const q=$("summary-query").value.trim().toLowerCase();
    const matches=r=>!q || Object.values(r).join(" ").toLowerCase().includes(q);
    hostGrid.refresh(summary.hosts.filter(matches));
    serviceGrid.refresh(summary.services.filter(matches));
  }
  function selectView(view) {
    for(const v of ["port","host","service"]) {
      $("view-"+v).setAttribute("aria-current",String(view===v));
      $(v+"-grid").hidden=view!==v;
    }
    $("port-filters").hidden=view!=="port";
    $("summary-filters").hidden=view==="port";
    $("summary-query").value="";
    filterSummary();
  }
  for(const v of ["port","host","service"]) $("view-"+v).onclick=()=>selectView(v);
  $("summary-query").oninput=filterSummary;
  const keys=["query","ports","protocol","state","change"];
  function message(error="") { $("report-error").hidden=!error;$("report-error").textContent=error; }
  function filterReport() {
    message();
    try {
      const [query,ports,transport,state,change]=keys.map(k=>$("report-"+k).value);
      portGrid.refresh(select(merged,{query,ports,transport,state,change}));
    } catch(err) {message(err.message);portGrid.refresh([],"请修正筛选条件");}
  }
  function resetReport() {
    for(const key of keys) $("report-"+key).value="";
    filterReport();
  }
  function redraw() {
    $("report-drop").hidden=!!current;
    $("report-summary").hidden=$("baseline-open").disabled=!current;
    $("remove-base").hidden=$("report-change").hidden=!baseline;
    merged=current?compare(current,baseline):[];
    summary=current?summarize(current):{hosts:[],services:[]};
    selectView("port");
    resetReport();
    $("report-name").textContent=current?.source||"";
    $("base-name").textContent=baseline?"基线 · "+baseline.source:"";
    if(!current) return;
    const stats=[["主机",current.hosts.length],["端口记录",current.rows.length],
      ["明确开放",current.rows.filter(r=>r.state==="open").length],["服务类型",unique(current.rows.map(r=>r.service).filter(Boolean)).length]];
    if(baseline) stats.push(["状态或服务变化",merged.filter(r=>r.change.endsWith("变化")).length]);
    const box=$("port-stats"); box.replaceChildren();
    for(const [label,count] of stats) {
      const node=document.createElement("div");
      node.append(text("small",label),text("strong",count));box.append(node);
    }
    $("report-info").textContent=[current.date,"仅当前页保留",current.omitted?"另有 "+current.omitted+" 个端口只提供汇总数据":"",
      current.invalid?"跳过 "+current.invalid+" 条无效记录":"",
      baseline?"按地址、传输协议与端口匹配。仅基线表示本次未列出，不能据此判断已关闭。":""].filter(Boolean).join(" · ");
  }
  async function loadFile(file,base) {
    if(!file) return;
    const ticket=++generation;
    try {
      if(file.size>16*1024*1024) throw Error("单个报告上限 16 MiB");
      const xml=await file.text();
      if(ticket!==generation) return;
      const report={...readReport(xml),source:file.name};
      if(base) baseline=report;
      else {current=report;baseline=null;}
      redraw();
    } catch(err) {if(ticket===generation) message(err.message+"。原有报告保持不变。");}
  }
  for(const id of ["report","baseline"]) {
    const picker=$(id+"-file");
    $(id+"-open").onclick=()=>picker.click();
    picker.onchange=()=>{loadFile(picker.files[0],id==="baseline");picker.value="";};
  }
  const drop=$("report-drop");
  drop.onclick=()=>$("report-open").click();
  drop.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();drop.click();}};
  drop.ondragover=e=>{e.preventDefault();drop.classList.add("dragging");};
  drop.ondragleave=()=>drop.classList.remove("dragging");
  drop.ondrop=e=>{e.preventDefault();drop.ondragleave();loadFile(e.dataTransfer.files[0],false);};
  $("demo-report").onclick=()=>{
    generation++;
    current={...readReport(example()),source:"演示数据 · 当前报告"};
    baseline={...readReport(example(true)),source:"演示数据 · 上期报告"};
    redraw();
  };
  $("remove-base").onclick=()=>{generation++;baseline=null;redraw();};
  $("clear-report").onclick=()=>{generation++;current=baseline=null;redraw();};
  $("reset-report").onclick=resetReport;
  for(const k of keys) $("report-"+k).oninput=filterReport;
  redraw();

  page("uri",`
    <div class="catalog-layout">
      <div class="stack">
        <div class="row wrap"><h2 class="fill">批量检查</h2><button id="uri-example" class="bare">填入示例</button>
          <button id="uri-import">导入文本</button><button id="assemble">组装 URI</button>
          <input hidden type="file" id="uri-file" accept=".txt,.list,text/plain"></div>
        <textarea id="uris" class="code" spellcheck="false" aria-label="待检查的 URI" rows="7"
           placeholder="https://example.com/docs&#10;mailto:hello@example.com&#10;ssh://dev@example.com:22"></textarea>
        <div class="row wrap"><button class="primary" id="inspect">立即检查</button>
          <label class="row"><input type="checkbox" id="uri-auto" checked>自动检查</label>
          <small>每行一个，# 开头为注释，最多 5000 条</small>
        </div>
      </div>
      <div class="stack catalog-box">
        <div class="row wrap"><h2 class="fill" id="catalog-count"></h2><button class="bare" id="check-all">检查整库</button></div>
        <div class="row">${input("catalog-query","搜索模板","搜索协议或名称")}${chooser("catalog-group","全部类别",unique(catalogue.map(r=>r.category)))}</div>
        <div id="catalog-list"></div>
        <button id="add-matches">添加所选分组</button>
      </div>
    </div>
    <p>在浏览器内检查格式和字段，不打开链接、不探测应用安装情况。导出省略原文、用户信息与查询参数。</p>
    <div class="row wrap filters">${chooser("uri-status","全部结果",["通过","错误","未知","受限"])}
      ${input("uri-query","搜索检查结果","筛选协议、主机或错误原因")}
      <span id="uri-total" role="status"></span>
    </div>
    <div id="uri-grid"></div>`,button("clear-uris","Trash2","清空","bare"));
  const uriGrid=grid("uri",["行号","协议","分类","主机与端口","结果","检查信息"],
    r=>[r.line,r.scheme||"—",r.category||"—",r.host||"—",r.status,r.note],[0]);
  let all=[],matched=[],timer,revision=0;
  function filterURI() {
    const q=$("uri-query").value.toLowerCase(),state=$("uri-status").value;
    uriGrid.refresh(all.filter(r=>(!state||state===r.status)&&[r.scheme,r.host,r.note,r.category].join(" ").toLowerCase().includes(q)),
      all.length?"没有匹配的结果":"输入 URI 或从协议库添加模板");
  }
  function check() {
    clearTimeout(timer);
    all=[];
    try {
      all=batch($("uris").value);
      const ok=all.filter(r=>r.status==="通过").length;
      $("uri-total").textContent=all.length?"共 "+all.length+" 条 · 通过 "+ok+" · 需复核 "+(all.length-ok):"";
    } catch(err) { $("uri-total").textContent=err.message; }
    filterURI();
  }
  const editor=$("uris");
  editor.addEventListener("beforeinput", e=>{
    // Avoid thousands of native line insertions for a single pasted list.
    if(!e.cancelable || e.isComposing || !["insertText","insertFromPaste"].includes(e.inputType) ||
       !e.data || e.data.length<4096 || !e.data.includes("\n")) return;
    e.preventDefault();
    if(editor.value.length-editor.selectionEnd+editor.selectionStart+e.data.length>2097152) {
      toast("输入超过 2 MiB，原文保持不变");
      return;
    }
    editor.setRangeText(e.data,editor.selectionStart,editor.selectionEnd,"end");
    editor.dispatchEvent(new Event("input",{bubbles:true}));
  });
  $("uris").oninput=()=>{
    revision++;clearTimeout(timer);all=[];filterURI();
    $("uri-total").textContent="待检查";
    if($("uri-auto").checked) timer=setTimeout(check,220);
  };
  $("uri-auto").onchange=()=>{clearTimeout(timer);if($("uri-auto").checked) check();};
  $("inspect").onclick=check;
  $("uri-status").onchange=$("uri-query").oninput=filterURI;
  function fill(value) {
    revision++;
    $("uris").value=value;
    $("uri-query").value=$("uri-status").value="";
    check();
  }
  function append(lines) {
    const existing=$("uris").value.trim();
    fill([existing,...lines].filter(Boolean).join("\n"));
    $("uris").scrollTop=$("uris").scrollHeight;
  }
  $("clear-uris").onclick=()=>fill("");
  $("uri-example").onclick=()=>fill($("uris").placeholder);
  $("check-all").onclick=()=>{
    const run=()=>fill(catalogue.map(x=>x.example).join("\n"));
    if(!$("uris").value.trim()) return run();
    modal("检查整库",'<p>将用全部内置示例替换当前输入。</p><button class="primary" id="replace-batch">替换并检查</button>');
    $("replace-batch").onclick=()=>{close();run();};
  };
  $("uri-import").onclick=()=>$("uri-file").click();
  $("uri-file").onchange=async e=>{
    const file=e.target.files[0],ticket=++revision;
    e.target.value="";
    if(!file) return;
    if(file.size>2097152) return toast("文本上限 2 MiB");
    try {const value=await file.text();if(ticket===revision) append([value]);}
    catch {toast("无法读取文本文件");}
  };
  function drawCatalogue() {
    const q=$("catalog-query").value.trim().toLowerCase(),cat=$("catalog-group").value;
    matched=catalogue.filter(r=>(!cat||r.category===cat)&&(r.scheme+" "+r.label).toLowerCase().includes(q));
    $("catalog-count").textContent="协议库 · "+matched.length;
    $("add-matches").textContent="添加筛选中的 "+matched.length+" 个示例";
    $("add-matches").disabled=!matched.length;
    const root=$("catalog-list");root.replaceChildren();
    for(const item of matched) {
      const b=text("button","","bare");
      b.append(text("strong",item.scheme,"mono"),text("small",item.label),text("span","+"));
      b.title=item.example;
      b.onclick=()=>append([item.example]);
      root.append(b);
    }
    if(!matched.length) root.append(text("p","未找到模板"));
  }
  $("catalog-query").oninput=$("catalog-group").onchange=drawCatalogue;
  $("add-matches").onclick=()=>append(matched.map(x=>x.example));
  $("assemble").onclick=()=>{
    modal("组装 URI",`<div class="stack">
      <select id="builder-kind" aria-label="协议">${options(catalogue.map(x=>x.scheme))}</select>
      <input id="builder-part" placeholder="主机和路径，或协议内容" aria-label="地址内容">
      <textarea id="builder-params" rows="3" class="code" placeholder="查询参数，每行 键=值" aria-label="查询参数"></textarea>
      <pre id="builder-output" class="code"></pre><p id="builder-state" role="status"></p>
      <button id="builder-add" class="primary">加入检查列表</button></div>`);
    const kind=$("builder-kind"),part=$("builder-part"),params=$("builder-params");
    function update() {
      let value="",note="";
      try {value=build(kind.value,part.value,params.value);const r=WBAnalysis.inspect(value);note=r.status+" · "+r.note;}
      catch(err) {note=err.message;}
      $("builder-state").textContent=note;
      $("builder-output").textContent=value;
      $("builder-add").disabled=!value;
    }
    kind.onchange=()=>{part.value=catalogue[kind.selectedIndex].example.slice(kind.value.length+1);params.value="";update();};
    part.oninput=params.oninput=update;
    kind.value=matched[0]?.scheme||"https";kind.onchange();
    $("builder-add").onclick=()=>{append([$("builder-output").textContent]);close();};
  };
  drawCatalogue();check();
  WB.reports={
    ports:()=>portGrid.rows().map(r=>[r.address,r.transport,r.port,r.state,r.service,r.version,r.change,r.prior,r.priorService]),
    uris:()=>uriGrid.rows().map(r=>[r.line,r.scheme,r.status,r.host,r.note]),
    hosts:()=>current?.hosts.map(r=>[r.address,r.name,r.status])||[]
  };
})();
