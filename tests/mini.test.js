import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {webcrypto} from "node:crypto";
const ctx={Blob,Promise,setTimeout,clearTimeout,AbortController};
vm.runInNewContext(readFileSync(new URL("../src/mini.js",import.meta.url),"utf8"),ctx);
const c=ctx.WBMiniCore;
test("workspace paths stay relative and reject traversal",()=>{
  assert.equal(c.pathOf("folder\\notes.txt"),"folder/notes.txt");
  for(const p of ["../x","x/../y","C:/secret","x//y",""])assert.throws(()=>c.pathOf(p));
});
test("workspace validates version, duplicate names and capacity",()=>{
  assert.throws(()=>c.validate({version:2,files:[]}));
  assert.throws(()=>c.validate({version:1,files:[{path:"x",text:"a"},{path:"x",text:"b"}]}));
  assert.throws(()=>c.upsert({version:1,files:[]},"x","a".repeat(2097153)));
  const before={version:1,files:[{path:"x",text:"old"}]};
  const after=c.upsert(before,"x","new");
  assert.equal(before.files[0].text,"old");assert.equal(after.files[0].text,"new");
});
test("memory fallback round trips workspace",async()=>{
  const s=c.memoryAdapter();await s.save({version:1,files:[]});assert.equal((await s.load()).version,1);
});
test("health requires protocol marker, not just HTTP success",()=>{
  assert.equal(c.classifyHealth({ok:true}).status,"unrecognized");
  assert.equal(c.classifyHealth({ok:true,auth:"ed25519-v1",version:"5",capabilities:[]}).status,"compatible");
});
test("probe sends only a read-only request to the known endpoint",async()=>{
  let calls=0;
  const r=await c.probeKnownAgent("http://127.0.0.1:18999",async(url,opts)=>{
    calls++;assert.equal(url,"http://127.0.0.1:18999/api/health");assert.equal(opts.method,"GET");
    assert.equal(opts.credentials,"omit");assert.equal(opts.redirect,"error");
    return {ok:true,json:async()=>({ok:true,auth:"ed25519-v1",version:"5",capabilities:[]})};
  },100);
  assert.equal(calls,1);assert.equal(r.status,"compatible");
  await assert.rejects(c.probeKnownAgent("http://localhost:59997",()=>{throw Error("unexpected");}));
});
test("network failure and timeout remain unknown",async()=>{
  assert.equal((await c.probeKnownAgent("http://localhost:18999",()=>Promise.reject(Error("network")),100)).status,"unknown");
  assert.equal((await c.probeKnownAgent("http://localhost:18999",()=>new Promise(()=>{}),5)).status,"unknown");
});
test("default boot does not load the full runtime",()=>{
  const boot=readFileSync(new URL("../src/boot.js",import.meta.url),"utf8");
  assert.match(boot,/src\/mini\.js/);assert.doesNotMatch(boot,/src\/main\.js|fetch\s*\(/);
});

test("LAN targets accept bounded private IPv4 CIDR and ranges only",()=>{
  const subnet=c.parseLanTargets("192.168.1.0/30");
  assert.equal(subnet.hosts.join(","),"192.168.1.1,192.168.1.2");
  assert.equal(c.parseLanTargets("192.168.1.10-192.168.1.12").hosts.join(","),"192.168.1.10,192.168.1.11,192.168.1.12");
  assert.equal(c.parseLanTargets("10.0.0.5/32").hosts[0],"10.0.0.5");
  assert.throws(()=>c.parseLanTargets("8.8.8.8"));
  assert.throws(()=>c.parseLanTargets("192.168.0.0/16"));
  assert.throws(()=>c.parseLanTargets("not-an-ip"));
});

test("LAN plan enforces request budget and filters browser-unsafe ports",()=>{
  const plan=c.buildLanPlan("192.168.1.0/24","80,443,8080,18999");
  assert.equal(plan.hosts.length,254);
  assert.equal(plan.total,1016);
  const ports=c.parseLanPorts("22,80,443,80");
  assert.equal(ports.ports.join(","),"80,443");
  assert.equal(ports.skipped.join(","),"22");
  assert.throws(()=>c.buildLanPlan("192.168.1.0/24","80,443,8080,18999,8000"));
});

test("LAN probes use credential-free HEAD and treat opaque HTTP responses as reachable",async()=>{
  let request;
  const result=await c.probeHttpEndpoint("192.168.1.20",80,async(url,opts)=>{
    request={url,opts};return {type:"opaque",status:0};
  },100);
  assert.equal(request.url,"http://192.168.1.20:80/");
  assert.equal(request.opts.method,"HEAD");
  assert.equal(request.opts.mode,"no-cors");
  assert.equal(request.opts.credentials,"omit");
  assert.equal(request.opts.redirect,"manual");
  assert.equal(result.status,"responded");
  assert.equal(result.httpStatus,null);
  assert.equal(result.opaque,true);
});

test("LAN probe failures remain unknown, never falsely closed",async()=>{
  const failed=await c.probeHttpEndpoint("192.168.1.21",8080,()=>Promise.reject(new TypeError("Failed to fetch")),100);
  assert.equal(failed.status,"unknown");
  const timed=await c.probeHttpEndpoint("192.168.1.22",8080,()=>new Promise(()=>{}),5);
  assert.equal(timed.status,"timeout");
  await assert.rejects(c.probeHttpEndpoint("1.1.1.1",80,()=>Promise.resolve({type:"opaque",status:0}),100));
});

test("LAN discovery is explicit and not started during Mini boot",()=>{
  const mini=readFileSync(new URL("../src/mini.js",import.meta.url),"utf8");
  assert.match(mini,/el\("lan-start"\)\.onclick=startLanScan/);
  assert.doesNotMatch(mini,/startLanScan\(\);/);
  assert.match(mini,/method:"HEAD",mode:"no-cors",credentials:"omit"/);
});

test("local IP hint accepts only private IPv4 host candidates and uses no STUN",()=>{
  const candidates=[
    "candidate:1 1 udp 2122260223 192.168.1.42 53321 typ host",
    "candidate:2 1 udp 2122260222 8.8.8.8 53322 typ host",
    "candidate:3 1 udp 2122260221 169.254.0.8 53323 typ host",
    "candidate:4 1 udp 2122260220 device.local 53324 typ host"
  ].join("\n");
  assert.equal(c.extractPrivateCandidates(candidates).join(","),"192.168.1.42,169.254.0.8");
  const mini=readFileSync(new URL("../src/mini.js",import.meta.url),"utf8");
  assert.match(mini,/iceServers:\[\]/);
  assert.doesNotMatch(mini,/stun:/i);
});

test("browser smoke harness is self-contained and performs no network probes",()=>{
  const html=readFileSync(new URL("./browser-smoke.html",import.meta.url),"utf8");
  const js=readFileSync(new URL("./browser-smoke.js",import.meta.url),"utf8");
  assert.match(html,/<script src="\.\/browser-smoke\.js"><\/script>/);
  assert.doesNotMatch(html,/https?:\/\//i);
  assert.doesNotMatch(js,/\bfetch\s*\(|XMLHttpRequest|WebSocket/);
  assert.match(js,/iceServers:\[\]/);
  assert.match(js,/indexedDB\.deleteDatabase/);
  assert.match(js,/removeEntry/);
  assert.doesNotMatch(js,/\beval\s*\(|new Function\s*\(/);
  assert.doesNotThrow(()=>new vm.Script(js));
});

test("Mini self-check uses a selectable in-page report without external actions",()=>{
  const mini=readFileSync(new URL("../src/mini.js",import.meta.url),"utf8");
  assert.match(mini,/id="browser-smoke"/);
  assert.match(mini,/<textarea id="smoke-report" readonly/);
  const handler=mini.slice(mini.indexOf('el("browser-smoke").onclick'),mini.indexOf('el("probe").onclick'));
  assert.match(handler,/await runLocalSmoke\(g\)/);
  assert.doesNotMatch(handler,/\b(?:open|fetch|click|showOpenFilePicker|writeText)\s*\(/);
  assert.match(mini,/本地网络权限：未主动请求或验证/);
});

test("inline self-check writes and removes an isolated key and verifies SHA-256",async()=>{
  const values=new Map([["existing","keep"]]);
  const rows=await c.runLocalSmoke({crypto:webcrypto,TextEncoder,localStorage:{
    setItem:(k,v)=>values.set(k,v),getItem:k=>values.get(k),removeItem:k=>values.delete(k)
  }});
  assert.equal(rows[0].status,"通过");
  assert.equal(rows[1].status,"API 不可用");
  assert.equal(rows[2].status,"API 不可用");
  assert.equal(rows[3].status,"通过");
  assert.deepEqual([...values],[["existing","keep"]]);
});
test("inline self-check reports blocked and stalled capabilities separately",async()=>{
  const rows=await c.runLocalSmoke({
    get localStorage(){throw Object.assign(new Error("sensitive diagnostic"),{name:"SecurityError"});},
    navigator:{storage:{getDirectory:()=>new Promise(()=>{})}}
  },15);
  assert.equal(rows[0].status,"受限");
  assert.equal(rows[0].reason,"SecurityError");
  assert.equal(rows[2].status,"超时，未确认");
  assert.doesNotMatch(JSON.stringify(rows),/sensitive diagnostic/);
});
