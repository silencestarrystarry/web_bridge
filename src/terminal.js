/* Command pipelines over in-memory reports and the browser workspace only. */
(function (g) {
  "use strict";
  const groups=[
    ["报告","ports hosts uris schemes check","ports | cut 5 | freq"],
    ["文本","echo grep cut head tail sort uniq freq wc","schemes | grep 邮件 | head 5"],
    ["转换","json base64 sha256 urlencode urldecode","echo 'Hello World' | sha256"],
    ["文件","pwd cd ls find stat cat touch write append cp mv rm","ls | sort"],
    ["会话","help info whoami date history clear","history | tail 10"]
  ];
  const commands=groups.flatMap(r=>r[1].split(" "));
  const help=groups.map(([label,list])=>label+"  "+list).join("\n")+
    "\n\nports    地址 · 传输 · 端口 · 状态 · 服务 · 版本 · 对比 · 原状态 · 原服务"+
    "\nhosts    地址 · 主机名 · 报告中的主机状态"+
    "\nuris     行号 · 协议 · 结果 · 主机 · 检查信息"+
    "\nschemes  协议 · 分类 · 名称 · 示例   |   cat uris.txt | check"+
    "\n\n报告列用制表符分隔。cut 1,3 取列，grep -i 关键字 忽略大小写，grep -v 关键字 排除。"+
    "\nsort -r 倒序，uniq 去重，freq 计数，head 10 / tail 10 取行，wc -l 统计行数。"+
    "\ncat 文件 | json / base64 [-d] / sha256 / urlencode / urldecode"+
    "\nwrite 文件 文本，append 文件 文本，cp 源 目标，mv 源 目标，rm 文件。"+
    "\n> 新建文件，>> 追加。含空格或管道符的参数请用引号。Tab 补全，Ctrl+L 清屏。";
  function parse(input) {
    if(input.length>16384) throw Error("命令过长");
    const stages=[[]];
    let token="",started=false,quote="",redirect="",file="";
    function push() {
      if(!started) return;
      if(redirect) {
        if(file || !token) throw Error("只允许一个输出文件");
        file=token;
      } else stages.at(-1).push(token);
      token="";started=false;
    }
    for(let i=0;i<input.length;i++) {
      const c=input[i];
      if(quote) {
        if(c===quote) quote="";
        else if(c==="\\" && (input[i+1]===quote || input[i+1]==="\\")) token+=input[++i];
        else token+=c;
      } else if(c==='"'||c==="'") {quote=c;started=true;}
      else if(/\s/.test(c)) push();
      else if(c==="|"||c===">") {
        push();
        if(!stages.at(-1).length || redirect) throw Error("管道或重定向位置无效");
        if(c==="|") stages.push([]);
        else {redirect=">";if(input[i+1]===">"){redirect=">>";i++;}}
      } else {token+=c;started=true;}
    }
    if(quote) throw Error("引号未闭合");
    push();
    if(!stages.at(-1).length || stages.length>24 || (redirect&&!file)) throw Error("命令不完整或超过 24 段");
    return {stages,redirect,file};
  }
  const lines=s=>s===""?[]:s.replace(/\r?\n$/,"").split(/\r?\n/);
  const tsv=rows=>rows.map(row=>row.map(x=>String(x??"").replace(/[\t\r\n]/g," ")).join("\t")).join("\n");
  const bytes=s=>new TextEncoder().encode(s);
  function encode64(s) {
    const data=bytes(s);
    let binary="";
    for(let i=0;i<data.length;i+=8192) binary+=String.fromCharCode(...data.subarray(i,i+8192));
    return btoa(binary);
  }
  function pathFor(cwd,arg,dir=false) {
    if(!arg) throw Error("缺少文件名");
    const parts=arg.startsWith("/")?[]:cwd.split("/").filter(Boolean);
    for(const piece of arg.replace(/^\/workspace(\/|$)/,"/").split("/")) {
      if(!piece||piece===".") continue;
      if(piece==="..") {
        if(!parts.length) throw Error("无法离开工作区");
        parts.pop();
      } else parts.push(piece);
    }
    return dir&&!parts.length?"":WBMiniCore.pathOf(parts.join("/"));
  }
  const compare=new Intl.Collator("zh-CN",{numeric:true});
  async function run(doc,input,env={}) {
    const {stages,redirect,file}=parse(input);
    let cwd=env.cwd||"",out="",next=doc;
    const path=arg=>pathFor(cwd,arg);
    const find=name=>doc.files.find(f=>f.path===name);
    const read=name=>{
      const f=find(name);
      if(!f) throw Error("文件不存在 "+name);
      return f.text;
    };
    function save(name,value,mode) {
      const old=find(name);
      if(mode===">"&&old) throw Error("文件已存在，请换一个文件名或用 >> 追加");
      const prefix=mode===">>"&&old?old.text+(old.text&&!old.text.endsWith("\n")?"\n":""):"";
      next=WBMiniCore.upsert(next,name,prefix+value);
      out="已保存 "+name+" · "+bytes(prefix+value).length+" B";
    }
    for(const [index,stage] of stages.entries()) {
      const [raw,...args]=stage,cmd=raw.toLowerCase(),[a,b]=args;
      const standalone=stages.length===1&&!redirect;
      const requireArgs=(min,max=min)=>{
        if(args.length<min||args.length>max) throw Error(cmd+" 参数数量不正确，请输入 help");
      };
      if(!commands.includes(cmd)) throw Error("未知命令 "+cmd+"，输入 help 查看命令");
      if(["cd","clear","touch","write","append","cp","mv","rm"].includes(cmd)&&!standalone)
        throw Error("此命令需要独立运行");
      if(index && !"grep cut head tail sort uniq freq wc json base64 sha256 urlencode urldecode check".split(" ").includes(cmd))
        throw Error(cmd+" 不接受管道输入");
      if(["ports","hosts","uris"].includes(cmd)) {
        requireArgs(0);
        const rows=env.reports?.[cmd]?.()||[];
        if(!rows.length) throw Error(cmd==="uris"?"请在协议实验室检查地址并确认筛选结果":"请先导入报告或载入示例，并确认筛选结果");
        out=tsv(rows);
      } else if(cmd==="schemes") {
        requireArgs(0);
        out=tsv(WBAnalysis.catalogue.map(r=>[r.scheme,r.category,r.label,r.example]));
      } else if(cmd==="help") out=help;
      else if(cmd==="history") out=(env.history||[]).map((v,i)=>(i+1)+"  "+v).join("\n");
      else if(cmd==="date") out=new Date().toISOString();
      else if(cmd==="clear") return {doc,cwd,clear:true,output:""};
      else if(cmd==="info"||cmd==="whoami") out=WBMiniCore.runMiniCommand(doc,cmd).output;
      else if(cmd==="pwd") out="/workspace"+(cwd?"/"+cwd:"");
      else if(cmd==="cd") {
        requireArgs(0,1);
        const dir=pathFor(cwd,a||"/",true);
        if(dir&&!doc.files.some(f=>f.path.startsWith(dir+"/"))) throw Error("目录不存在");
        cwd=dir;out="/workspace"+(cwd?"/"+cwd:"");
      } else if(cmd==="ls"||cmd==="find") {
        requireArgs(0,1);
        const root=cwd?cwd+"/":"";
        out=doc.files.map(f=>f.path).filter(p=>p.startsWith(root)).map(p=>p.slice(root.length))
          .filter(p=>cmd==="ls"?p.startsWith(a||""):p.toLowerCase().includes((a||"").toLowerCase())).sort().join("\n");
      } else if(cmd==="cat"||cmd==="stat") {
        requireArgs(1);
        const s=read(path(a));
        out=cmd==="cat"?s:path(a)+"\t"+bytes(s).length+" B\t"+lines(s).length+" 行";
      } else if(cmd==="touch"||cmd==="write"||cmd==="append") {
        if(cmd==="touch") requireArgs(1);else requireArgs(2,10000);
        save(path(a),args.slice(1).join(" "),cmd==="touch"?">":cmd==="append"?">>":"write");
      } else if(cmd==="cp"||cmd==="mv"||cmd==="rm") {
        requireArgs(cmd==="rm"?1:2);
        const from=path(a),value=read(from);
        if(cmd!=="cp") next={version:1,files:doc.files.filter(f=>f.path!==from)};
        if(cmd==="rm") out="已删除 "+from;
        else save(path(b),value,">");
      } else if(cmd==="echo") out=args.join(" ");
      else {
        if(!index) throw Error("请通过管道传入文本，例如 cat 文件 | "+cmd);
        if(cmd==="grep") {
          const flags=/^-(?:i|v|iv|vi)$/.test(a)?a:"";
          requireArgs(flags?2:1);
          const norm=s=>flags.includes("i")?s.toLowerCase():s;
          const keyword=norm(flags?b:a);
          out=lines(out).filter(s=>norm(s).includes(keyword)!==flags.includes("v")).join("\n");
        } else if(cmd==="cut") {
          requireArgs(1);
          if(!/^[1-9]\d?(,[1-9]\d?){0,15}$/.test(a)) throw Error("示例 cut 1,3");
          const cols=a.split(",").map(Number);
          out=lines(out).map(s=>{const parts=s.split("\t");return cols.map(c=>parts[c-1]||"").join("\t");}).join("\n");
        } else if(cmd==="head"||cmd==="tail") {
          requireArgs(0,1);
          if(a!==undefined&&!/^[1-9]\d{0,4}$/.test(a)) throw Error("行数应为 1 到 99999");
          out=(cmd==="head"?lines(out).slice(0,+(a||10)):lines(out).slice(-Number(a||10))).join("\n");
        } else if(cmd==="sort") {
          if(args.length && (args.length>1||a!=="-r")) throw Error("用法 sort [-r]");
          const list=lines(out).sort(compare.compare);
          out=(a?list.reverse():list).join("\n");
        } else if(cmd==="uniq") {requireArgs(0);out=[...new Set(lines(out))].join("\n");}
        else if(cmd==="freq") {
          requireArgs(0);
          const counts=new Map();
          for(const line of lines(out)) counts.set(line,(counts.get(line)||0)+1);
          out=[...counts].sort((x,y)=>y[1]-x[1]).map(([v,n])=>n+"\t"+v).join("\n");
        } else if(cmd==="wc") {
          if(args.length && (args.length>1||a!=="-l")) throw Error("用法 wc [-l]");
          out=a?String(lines(out).length):lines(out).length+" 行 · "+bytes(out).length+" B";
        } else if(cmd==="base64") {
          if(args.length && (args.length>1||a!=="-d")) throw Error("用法 base64 [-d]");
          out=a?new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(atob(out),x=>x.charCodeAt(0))):encode64(out);
        } else {
          requireArgs(0);
          if(cmd==="check") out=tsv(WBAnalysis.batch(out).map(r=>[r.line,r.scheme,r.status,r.host,r.note]));
          if(cmd==="json") out=JSON.stringify(JSON.parse(out),null,2);
          if(cmd==="urlencode") out=encodeURIComponent(out);
          if(cmd==="urldecode") out=decodeURIComponent(out);
          if(cmd==="sha256") out=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes(out))),n=>n.toString(16).padStart(2,"0")).join("");
        }
      }
      if(out.length>8*1024*1024 || out.split("\n",100002).length>100000) throw Error("中间结果过大，请缩小范围");
    }
    if(redirect) save(path(file),out,redirect);
    if(out.length>48000) out=out.slice(0,48000)+"\n… 仅显示前 48000 字符，使用 > 文件名 保存结果";
    return {doc:next,cwd,output:out};
  }
  g.WBTerminal={run,commands,groups,parse};
})(globalThis);
