import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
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
