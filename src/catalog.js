// One declarative catalog for parameter forms, Mini input and JSON import.
// A template is data. Each command resolves to exactly one known operation.
(function (g) {
  "use strict";
  const groups = ["全部","收藏","环境","网络","文本","文件","自定义"];
  const field = (label, value="", type="text", options) => ({label,value,type,options});
  const message = '{"message":"Hello, Web Bridge"}';
  const address = field("请求地址","/api/health","url");
  const templates = [
    ["env","运行环境概览","环境","当前页面、存储和浏览器能力","Monitor",[
      field("查看范围","all","select",[["all","全部信息"],["page","当前页面"],["storage","存储与计算"]]),
      field("输出格式","text","select",[["text","纯文本"],["json","JSON"]])
    ]],
    ["check","浏览器自检","环境","实际读写测试与计算验证","ShieldCheck",[]],
    ["get","GET 请求","网络","读取 HTTP 响应与耗时","Globe",[address]],
    ["post","POST 请求","网络","发送 JSON 请求体","Send",[field("请求地址","/api/echo","url"),field("请求体",message,"area")]],
    ["head","响应头检查","网络","查看可读的 HTTP Headers","ClipboardList",[address]],
    ["ping","HTTP Ping","网络","单次请求的首包与总耗时","Activity",[address]],
    ["uri","协议格式检查","网络","按行解析 URI，不调用外部应用","Link2",[field("URI 列表","https://example.com/docs\nmailto:hello@example.com","area")]],
    ["json","JSON 格式化","文本","解析并缩进 JSON","Braces",[field("输入文本",message,"area")],"JSON 格式化"],
    ["base64","Base64 编码","文本","文本转 Base64","Code2",[field("输入文本","Web Bridge","area")],"Base64 编码"],
    ["unbase64","Base64 解码","文本","还原 UTF-8 文本","Code2",[field("输入文本","V2ViIEJyaWRnZQ==","area")],"Base64 解码"],
    ["sha256","SHA-256 摘要","文本","计算文本摘要","LockKeyhole",[field("输入文本","Web Bridge","area")],"SHA-256"],
    ["ls","文件列表","文件","列出浏览器工作区中的文件","FolderOpen",[field("路径前缀（可选）")]],
    ["cat","查看文件","文件","读取已保存的文本文件","FileText",[field("相对路径","notes.txt")]],
    ["write","写入文本","文件","在浏览器工作区创建或更新文件","SquarePen",[field("相对路径","notes.txt"),field("内容","Hello","area")]],
    ["help","命令帮助","环境","可用操作与键盘快捷键","BookOpen",[]]
  ].map(([id,title,group,desc,icon,fields,transform])=>({id,title,group,desc,icon,fields,transform}));
  const byName = new Map(templates.map(item=>[item.id,item]));
  const extra = new Set(g.WBTerminal.commands);
  const http = new Set(["get","post","head","ping"]);
  function parse(raw) {
    if (typeof raw!=="string" || raw.length>131072) throw new Error("命令长度上限为 128 Ki 字符。");
    const m = /^([a-z0-9]+)(?:[ \t\n]([\s\S]*))?$/i.exec(raw.trimStart());
    const id = m && m[1].toLowerCase();
    if (!byName.has(id) && !extra.has(id)) throw new Error("未知命令，输入 help 查看可用操作。");
    const args = m[2] || "";
    if (id==="env" && args.trim()) {
      const words = args.trim().split(/\s+/);
      if (words.length>2 || !["all","page","storage"].includes(words[0]) ||
          (words[1] && !["text","json"].includes(words[1]))) {
        throw new Error("用法  env [all | page | storage] [text | json]");
      }
    }
    if (http.has(id)) {
      const parts=/^(\S+)(?:\s+([\s\S]*))?$/.exec(args.trim());
      if (!parts || (id!=="post" && parts[2])) throw new Error("请输入单个 HTTP(S) 地址。");
      const url=g.WBBridge.httpURL(parts[1]).href;
      const body=id==="post"?parts[2]||"{}":undefined;
      if (body) JSON.parse(body);
      return {id,url,body,definition:byName.get(id)};
    }
    if (["check","help","clear"].includes(id) && args.trim()) throw new Error("该命令无需参数。");
    if (extra.has(id) && !["check","json","base64","sha256"].includes(id)) {
      const pipeline=g.WBTerminal.parse(raw);
      if (pipeline.stages.some(([cmd])=>!extra.has(cmd.toLowerCase()))) throw new Error("管道只能使用离线分析命令。");
    }
    return {id,args,definition:byName.get(id)};
  }
  function compile(template,values,origin) {
    if (template.custom) return values[0];
    const args = values.slice();
    if (http.has(template.id)) {
      if (!args[0].trim() || /\s/.test(args[0])) throw new Error("请输入单个 HTTP(S) 地址。");
      if (/^\/(?!\/)/.test(args[0])) args[0] = origin+args[0];
    }
    if (template.group==="文件") {
      if (template.id!=="ls" && !args[0].trim()) throw new Error("请填写文件名。");
      for (let i=0;i<args.length;i++) {
        if (!args[i] && template.id==="ls") continue;
        args[i]="'"+args[i].replace(/['\\]/g,c=>"\\"+c)+"'";
      }
    }
    return template.id+(args.length?" "+args.join(" "):"");
  }
  function validate(list) {
    if (!Array.isArray(list) || list.length>80) throw new Error("仅支持包含至多 80 个模板的 JSON 数组。");
    const names = new Set();
    return list.map(entry=>{
      if (!entry || typeof entry.title!=="string" || !entry.title.trim() || entry.title.length>50 ||
          typeof entry.command!=="string" || entry.command.length>16384) throw new Error("请检查模板名称和命令长度。");
      if (Object.keys(entry).some(key=>key!=="title"&&key!=="command")) throw new Error("只支持 title、command 两个字段。");
      const title = entry.title.trim();
      if (names.has(title)) throw new Error("模板重名 · "+title);
      names.add(title);
      parse(entry.command);
      return {title,command:entry.command};
    });
  }
  g.WBCatalog = {templates,groups,parse,compile,validate,http};
})(typeof globalThis==="undefined"?window:globalThis);
