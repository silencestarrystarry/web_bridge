/* Offline report readers. The URI catalogue describes formats, never handlers. */
(function (g) {
  "use strict";
  const catalogue = [];
  function group(category, format, rows) {
    for (const row of rows.split("\n").map(x=>x.trim()).filter(Boolean)) {
      const [scheme,label,example] = row.split(" ");
      catalogue.push({category,scheme,label,format,example:scheme+":"+example});
    }
  }
  group("网站与文件","host",`
    http 网页 //example.org/docs
    https 加密网页 //example.org/docs?q=demo
    ws WebSocket //example.org/events
    wss 安全WebSocket //example.org/events
    ftp 文件传输 //files.example.org/public/
    ftps 加密文件传输 //files.example.org/
    sftp SSH文件传输 //files.example.org/docs/
    tftp 简单文件传输 //files.example.org/sample.txt
    dav WebDAV //example.org/docs/
    davs 安全WebDAV //example.org/docs/
    smb 文件共享 //files.example.org/shared
    nfs 网络文件系统 //files.example.org/share
    git 代码仓库 //example.org/project.git
    svn 版本管理 //example.org/repo/
    svn+ssh 加密版本管理 //example.org/repo/
    gopher 文档检索 //example.org/1/
    gemini Gemini文档 //example.org/guide
    ipfs 内容寻址 //example.invalid/readme
    ipns 可变名称 //example.org/docs
  `);
  group("远程与目录","host",`
    ssh 安全外壳 //dev@example.org:22
    telnet 远程文本会话 //example.org:23
    rdp 远程桌面 //desktop.example.org
    vnc 图形会话 //desktop.example.org
    ldap 目录服务 //directory.example.org/dc=example,dc=org
    ldaps 加密目录 //directory.example.org/
    ipp 网络打印 //print.example.org/printer
    ipps 加密打印 //print.example.org/printer
    snmp 网络管理 //example.org
    rsync 文件同步 //files.example.org/docs/
    s3 对象存储 //example-bucket/docs
    hdfs 分布式文件 //example.org/docs
  `);
  group("邮件与消息","host",`
    imap 邮件读取 //mail.example.org/inbox
    imaps 加密邮件读取 //mail.example.org/inbox
    pop 邮件下载 //mail.example.org
    smtp 邮件发送 //mail.example.org
    smtps 加密邮件发送 //mail.example.org
    irc 群聊 //chat.example.org/project
    ircs 加密群聊 //chat.example.org/project
    nntp 网络新闻 //news.example.org/group
    mqtt 物联网消息 //example.org
    mqtts 加密物联网消息 //example.org
    amqp 消息队列 //example.org/
    amqps 加密消息队列 //example.org/
    stomp 文本消息 //example.org/
  `);
  group("数据服务","host",`
    postgresql PostgreSQL //db.example.org/demo
    postgres PostgreSQL别名 //db.example.org/demo
    mysql MySQL //db.example.org/demo
    mariadb MariaDB //db.example.org/demo
    mongodb MongoDB //db.example.org/demo
    mongodb+srv MongoDB服务记录 //db.example.org/demo
    redis Redis //db.example.org/0
    rediss 加密Redis //db.example.org/0
    couchdb CouchDB //db.example.org/demo
    influxdb 时序数据库 //db.example.org/demo
    sqlserver SQLServer //db.example.org/demo
    neo4j 图数据库 //db.example.org
    bolt 图数据连接 //db.example.org
  `);
  group("媒体与订阅","host",`
    rtsp 流媒体控制 //media.example.org/stream
    rtsps 加密流媒体控制 //media.example.org/stream
    rtmp 实时媒体 //media.example.org/live
    rtmps 加密实时媒体 //media.example.org/live
    mms 媒体服务 //media.example.org/demo
    webcal 日历订阅 //example.org/calendar.ics
    webcals 加密日历 //example.org/calendar.ics
    feed 信息订阅 //example.org/feed
    itpc 播客订阅 //example.org/podcast
    rtspu 数据报流媒体 //media.example.org/stream
  `);
  group("通信与标识","value",`
    mailto 电子邮件 hello@example.org?subject=Hello
    tel 电话 +12025550123
    sms 短信 +12025550123
    smsto 短信草稿 +12025550123
    fax 传真 +12025550123
    sip 会话发起 user@example.org
    sips 安全会话 user@example.org
    xmpp 即时通信 user@example.org
    im 即时消息 user@example.org
    pres 在线状态 user@example.org
    news 新闻组 example.announcements
    mid 邮件标识 message@example.org
    cid 内容标识 logo@example.org
    geo 经纬坐标 31.23,121.47
    urn 统一资源名 isbn:9780306406157
    doi 数字对象 10.1000/182
    uuid 唯一标识 123e4567-e89b-12d3-a456-426614174000
    did 分布式标识 example:123
    acct 账号标识 hello@example.org
    dns 域名标识 example.org
    magnet 内容链接 ?xt=urn:btih:0000000000000000000000000000000000000000
  `);
  group("桌面与应用","app",`
    ms-settings Windows设置 display
    ms-calculator Windows计算器 -
    calculator 计算器 -
    ms-clock Windows时钟 -
    ms-photos Windows照片 -
    ms-windows-store 应用商店 //home
    ms-screenclip 屏幕截图 -
    ms-todo 任务清单 -
    ms-drive-to 地图导航 ?destination.name=Example
    bingmaps 地图 ?where=Shanghai
    outlook 邮件客户端 calendar
    onenote 笔记 -
    msteams 团队协作 //teams.microsoft.com/
    zoommtg 视频会议 //example.org
    slack 工作区 //open
    skype 网络通话 echo123?chat
    tg 消息客户端 //resolve?domain=example
    whatsapp 消息草稿 //send?text=Hello
    weixin 微信 //dl/
    spotify 音乐 search:Example
    vscode 编辑器 //file/example.txt
    obsidian 知识库 //open?vault=Example
    notion 协作文档 //example.org/notes
    thunderbird 邮件阅读器 -
  `);
  for (const item of catalogue) if(item.example.endsWith(":-")) item.example=item.scheme+":";
  const definitions = new Map(catalogue.map(item=>[item.scheme,item]));
  const denied = new Set("javascript vbscript data blob file intent shell ms-msdt ms-officecmd ms-appinstaller search-ms res mhtml ms-launchremotedesktop ms-rdx-document ms-mmsys".split(" "));
  function inspect(raw, line=1) {
    const value=raw.trim();
    const scheme=(/^([a-z][a-z\d+.-]*):/i.exec(value)?.[1] || "").toLowerCase();
    const item=definitions.get(scheme);
    const row={line,scheme:scheme.slice(0,64),category:item?.category || "",host:"",status:"",note:""};
    const done=(status,note)=>Object.assign(row,{status,note});
    const fail=reason=>done("错误",reason);
    if(value.length>4096) return fail("单行超过 4096 字符");
    if(!scheme) return fail("缺少协议前缀或冒号");
    if(denied.has(scheme)) return done("受限","不处理该类链接");
    if(/[\s\\\x00-\x1f\x7f]/.test(value)) return fail("含空白、反斜杠或控制字符");
    if(/%(?![a-f\d]{2})|%0[ad]|%00/i.test(value)) return fail("百分号编码异常或含控制字符");
    const part=value.slice(scheme.length+1);
    if(!part && item?.format!=="app") return fail("缺少协议内容");
    if(item?.format==="host" && !part.startsWith("//")) return fail("主机型协议需要 //");
    if(part.startsWith("//")) {
      const authority=part.slice(2).split(/[/?#]/,1)[0];
      if(!authority || authority.endsWith(":")) return fail("缺少主机或端口");
      if(authority.includes("@") && authority.slice(0,authority.lastIndexOf("@")).includes(":"))
        return fail("地址含密码，请移除");
      try {
        const u=new URL("https://"+authority+"/");
        if(!u.hostname || u.port==="0") return fail("主机或端口无效");
        const explicit=authority.match(/:(\d+)$/);
        row.host=u.hostname + (explicit ? ":"+Number(explicit[1]) : "");
      } catch {return fail("主机、IPv6 括号或端口无效");}
    }
    if(!item) return done("未知","自定义协议，未收录规则");
    const id=part.split(/[?;]/)[0];
    if(["mailto","acct","im","pres","xmpp","cid","mid"].includes(scheme) && !/^[^@:/]+@[^@:/]+$/.test(id)) return fail("需要 user@domain");
    if(["tel","sms","smsto","fax"].includes(scheme) && !/^\+?[\d().-]*\d[\d().-]*$/.test(id)) return fail("号码格式无效");
    if(scheme==="geo") {
      const coords=id.split(",");
      if(coords.length<2||coords.length>3||coords.some(n=>!/^[-+]?\d+(\.\d+)?$/.test(n))||
         Math.abs(Number(coords[0]))>90||Math.abs(Number(coords[1]))>180) return fail("经纬度无效");
    }
    if(["urn","did"].includes(scheme) && !/^[a-z\d-]+:.+$/i.test(part)) return fail("缺少命名空间或标识");
    if(scheme==="uuid" && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) return fail("UUID 格式无效");
    if(scheme==="doi" && !/^10\.\d{4,9}\/.+/.test(part)) return fail("DOI 格式无效");
    if(scheme==="magnet" && !new URLSearchParams(part).has("xt")) return fail("缺少 xt 参数");
    if(scheme==="mongodb+srv" && row.host.includes(":")) return fail("SRV 地址不能指定端口");
    if(scheme==="ms-settings" && !/^[a-z\d-]*$/i.test(id)) return fail("设置页标识无效");
    try { new URL(value); } catch {return fail("浏览器无法解析");}
    return done("通过",item.label+" · "+(item.format==="app"?"应用前缀":item.format==="host"?"主机格式":"内容格式"));
  }
  function batch(input) {
    if(input.length>2097152) throw Error("输入超过 2 MiB");
    const rows=[];
    input.split(/\r?\n/).forEach((raw,i)=>{
      if(!raw.trim() || raw.trimStart().startsWith("#")) return;
      if(rows.length>=5000) throw Error("一次最多 5000 条");
      rows.push(inspect(raw,i+1));
    });
    return rows;
  }
  function build(scheme,content,params) {
    const item=definitions.get(scheme);
    if(!item) throw Error("请选择协议");
    let body=content.trim().replaceAll(" ","%20");
    if(item.format==="host" && !body.startsWith("//")) body="//"+body;
    const query=new URLSearchParams();
    for(const pair of params.split("\n").filter(p=>p.trim())) {
      const i=pair.indexOf("=");
      if(i<1 || !pair.slice(0,i).trim()) throw Error("参数应写成 键=值");
      query.append(pair.slice(0,i).trim(),pair.slice(i+1));
    }
    const hash=body.indexOf("#");
    const suffix=hash<0?"":body.slice(hash);
    if(hash>=0) body=body.slice(0,hash);
    return scheme+":"+body+(query.toString()?(body.includes("?")?"&":"?")+query.toString().replaceAll("+","%20"):"")+suffix;
  }
  function csv(rows) {
    return rows.map(row=>row.map(v=>{
      const raw=String(v??"");
      const value=/^\s*[=+\-@]|^[\t\r\n]/.test(raw)?"'"+raw:raw;
      return '"'+value.replaceAll('"','""')+'"';
    }).join(",")).join("\r\n");
  }
  g.WBAnalysis={catalogue,inspect,batch,build,csv};
})(globalThis);
