/* Read existing Nmap XML locally. No remote lookups, scripts or stylesheet loading. */
(function (g) {
  "use strict";
  const attr=(el,key)=> (el?.getAttribute(key)||"").replace(/[\x00-\x1f]/g," ").slice(0,256);
  const states=["open","closed","filtered","unfiltered","open|filtered","closed|filtered","unknown"];
  function readReport(xml) {
    if(xml.length>16*1024*1024) throw Error("单个报告上限 16 MiB");
    xml=xml.replace(/<\?xml-stylesheet\b[\s\S]*?\?>/gi,"")
      .replace(/<!DOCTYPE\s+nmaprun(?:\s+SYSTEM\s+["']nmap\.dtd["'])?\s*>/i,"");
    if(/<!DOCTYPE|<!ENTITY|<\?(?!xml\s)/i.test(xml)) throw Error("不接受外部声明或 XML 实体");
    const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
    if(root.nodeName!=="nmaprun" || root.querySelector("parsererror")) throw Error("需要完整的 Nmap XML，根节点为 nmaprun");
    const hosts=new Map(),rows=[],seen=new Set();
    let omitted=0,invalid=0;
    for(const host of root.querySelectorAll(":scope > host")) {
      const ip=attr(host.querySelector(':scope > address[addrtype="ipv4"]') ||
        host.querySelector(':scope > address[addrtype="ipv6"]') || host.querySelector(":scope > address"),"addr");
      const name=attr(host.querySelector(":scope > hostnames > hostname"),"name");
      const address=ip||name;
      if(!address) {invalid++;continue;}
      const status=attr(host.querySelector(":scope > status"),"state")||"unknown";
      hosts.set(address,{address,name,status});
      for(const e of host.querySelectorAll(":scope > ports > extraports")) {
        const n=Number(attr(e,"count"));
        if(Number.isSafeInteger(n)&&n>0) omitted+=n;
      }
      for(const port of host.querySelectorAll(":scope > ports > port")) {
        if(rows.length>=50000) throw Error("报告超过 50000 条端口明细，请分开导入");
        const transport=attr(port,"protocol").toLowerCase();
        const id=attr(port,"portid");
        if(!/^\d{1,5}$/.test(id)||Number(id)>65535||!["tcp","udp","sctp","ip"].includes(transport)) {invalid++;continue;}
        const key=JSON.stringify([address.toLowerCase(),transport,Number(id)]);
        if(seen.has(key)) throw Error("报告中同一地址和端口出现多次，请分开导入");
        seen.add(key);
        const st=port.querySelector(":scope > state"),svc=port.querySelector(":scope > service");
        const state=attr(st,"state");
        const service=[attr(svc,"tunnel"),attr(svc,"name")].filter(Boolean).join("/");
        rows.push({key,address,name,transport,port:Number(id),state:states.includes(state)?state:"unknown",
          service,version:[attr(svc,"product"),attr(svc,"version"),attr(svc,"extrainfo")].filter(Boolean).join(" "),
          reason:attr(st,"reason")});
      }
    }
    if(!hosts.size && !root.querySelector(":scope > runstats")) throw Error("没有可识别的主机记录");
    return {hosts:[...hosts.values()],rows,omitted,invalid,date:attr(root,"startstr")};
  }
  function compare(now,previous) {
    const old=new Map((previous?.rows||[]).map(r=>[r.key,r]));
    const result=now.rows.map(row=>{
      const before=old.get(row.key);
      old.delete(row.key);
      const change=!previous?"":!before?"仅本次":before.state!==row.state?"状态变化":
        (before.service!==row.service||before.version!==row.version)?"服务变化":"相同";
      return {...row,change,prior:before?.state||"",priorService:[before?.service,before?.version].filter(Boolean).join(" ")};
    });
    for(const before of old.values()) result.push({...before,change:"仅基线",prior:before.state,
      priorService:[before.service,before.version].filter(Boolean).join(" "),state:"未记录",reason:"",service:"",version:""});
    return result;
  }
  function summarize(report) {
    const hosts=new Map(report.hosts.map(h=>[h.address,{...h,total:0,open:0,services:new Set()}]));
    const services=new Map();
    for(const r of report.rows) {
      const host=hosts.get(r.address);
      host.total++;
      if(r.state!=="open") continue;
      host.open++;
      if(r.service) host.services.add(r.service);
      const key=r.service||"（未标识）";
      if(!services.has(key)) services.set(key,{service:key,total:0,addresses:new Set(),ports:new Set(),versions:new Set()});
      const entry=services.get(key);
      entry.total++;
      entry.addresses.add(r.address);
      entry.ports.add(r.port+"/"+r.transport);
      if(r.version) entry.versions.add(r.version);
    }
    const join=set=>[...set].sort().join(", ");
    return {
      hosts:[...hosts.values()].map(h=>({...h,services:join(h.services)})),
      services:[...services.values()].map(s=>({service:s.service,total:s.total,hosts:s.addresses.size,
        ports:join(s.ports),versions:join(s.versions)})).sort((a,b)=>b.total-a.total)
    };
  }
  function select(rows,{query="",transport="",state="",change="",ports=""}={}) {
    const ranges=ports.trim()?ports.trim().split(/[,，\s]+/).map(part=>{
      const pair=part.match(/^(\d{1,5})(?:-(\d{1,5}))?$/);
      if(!pair || +pair[1]>+(pair[2]||pair[1]) || +(pair[2]||pair[1])>65535) throw Error("端口范围无效，例如 53,80,443,8000-8080");
      return [+pair[1],+(pair[2]||pair[1])];
    }):[];
    if(ranges.length>100) throw Error("最多 100 段端口");
    const term=query.trim().toLowerCase();
    return rows.filter(r=>(!term||[r.address,r.name,r.service,r.version,r.priorService].join(" ").toLowerCase().includes(term)) &&
      (!transport||transport===r.transport) && (!state||state===r.state) && (!change||change===r.change) &&
      (!ranges.length||ranges.some(([lo,hi])=>r.port>=lo&&r.port<=hi)));
  }
  function example(baseline=false) {
    const data=[
      ["192.0.2.10","portal.example",[[443,"tcp","open","https","Web",baseline?"1.0":"1.1"],[80,"tcp",baseline?"open":"closed","http"],[8080,"tcp","filtered","http-alt"]]],
      ["192.0.2.20","mail.example",[[993,"tcp","open","imaps"],[587,"tcp","open","submission"],[25,"tcp","filtered","smtp"]]],
      ["2001:db8::12","dns.example",[[53,"udp","open","domain"],[53,"tcp","open","domain"],[853,"tcp",baseline?"filtered":"open","dns-over-tls"]]],
      baseline?["198.51.100.7","old.example",[[443,"tcp","open","https"]]]:
        ["198.51.100.8","calendar.example",[[443,"tcp","open","https"],[123,"udp","open|filtered","ntp"]]]
    ];
    return '<nmaprun>'+data.map(([addr,name,ports])=>
      '<host><status state="up"/><address addrtype="'+(addr.includes(":")?"ipv6":"ipv4")+'" addr="'+addr+'"/><hostnames><hostname name="'+name+'"/></hostnames><ports>'+
      ports.map(([id,p,state,s,product="",version=""])=>'<port protocol="'+p+'" portid="'+id+'"><state state="'+state+'"/><service name="'+s+'" product="'+product+'" version="'+version+'"/></port>').join("")+
      '</ports></host>').join("")+'</nmaprun>';
  }
  g.WBReports={readReport,compare,select,states,example,summarize};
})(globalThis);
