import test from "node:test";
import assert from "node:assert/strict";
import "../src/bridge.js";

const {LOCAL, MUMU, resolveTarget, originFor, httpURL, readHealth, inspectURI, connector, request} = globalThis.WBBridge;
const health = {ok:true, version:"5.0.0", service:"web-bridge", capabilities:["echo","mock"]};
const success = {text:JSON.stringify(health), ok:true, ms:31};

test("auto profiles respect the serving origin, MuMu preference, and explicit desktop choice", () => {
  assert.equal(resolveTarget({},{}).origin,LOCAL);
  for (const ua of ["Windows MuMu","Android webview","NemuPlayer"]) {
    assert.equal(resolveTarget({},{ua}).origin,MUMU);
    assert.equal(resolveTarget({},{ua,serviceOrigin:LOCAL}).origin,MUMU);
    assert.equal(resolveTarget({mode:"pc"},{ua}).origin,LOCAL);
  }
  assert.equal(resolveTarget({},{android:true}).origin,MUMU);
  assert.equal(resolveTarget({mode:"mumu",mumu:"192.0.2.4:5555"}, {ua:"Desktop",serviceOrigin:LOCAL}).origin,"http://192.0.2.4:5555");
  assert.equal(resolveTarget({mode:"custom",custom:"https://lab.example"},{android:true}).origin,"https://lab.example");
  assert.equal(resolveTarget({},{android:true,serviceOrigin:"http://192.0.2.4:9000"}).origin,"http://192.0.2.4:9000");
});

test("profile inputs normalize one endpoint only", () => {
  assert.equal(originFor("dev.example"),"http://dev.example:18999");
  assert.equal(originFor("https://dev.example/"),"https://dev.example");
  assert.equal(originFor("dev.example:80"),"http://dev.example");
  assert.equal(originFor("[::1]"),"http://[::1]:18999");
  for (const input of ["","a b","host:","host:0","host:65536","host/x/..","user:pass@host","https://a/b","https://a?x=2","host#bad","file://a","https://a\\fake"]) {
    assert.throws(()=>originFor(input),undefined,input);
  }
  assert.throws(()=>httpURL("https://foo:bar@example.com"));
  assert.throws(()=>httpURL("javascript:alert(1)"));
});

test("accept v4 health shape, omit unknown fields and reject arbitrary JSON successes", () => {
  const v4 = readHealth({ok:true,version:"4.2.0",webos:true,capabilities:["services"],username:"secret",home:"secret",ignition:{status:"ready"}});
  assert.equal(v4.progress,"ready");
  assert.equal(v4.companion,false);
  assert.doesNotMatch(JSON.stringify(v4),/secret/);
  assert.deepEqual(readHealth(health).capabilities,health.capabilities);
  for (const invalid of [null,{}, {ok:true}, {...health,ok:false}, {...health,capabilities:[null]}, {...health,service:"other"}]) {
    assert.throws(()=>readHealth(invalid));
  }
});

test("an unsuccessful connection produces one terminal idle update and no retry", async () => {
  for (const response of [{ok:false,status:403},{ok:true,text:"<html>"},{...success,truncated:true},{ok:true,text:"{}"}]) {
    const sent=[], states=[];
    const api = connector((url,options)=>{
      sent.push({url,options});return {promise:Promise.resolve(response),cancel(){}};
    }, s=>states.push(s));
    await api.connect(MUMU);
    assert.deepEqual(sent,[{url:MUMU+"/api/health",options:{timeout:3200,max:65536}}]);
    assert.deepEqual(states.map(s=>s.state),["checking","idle"]);
    assert.ok(states[1].error);
  }
});

test("late health results cannot replace a newer session, even after disconnect",async()=>{
  const states=[], queue=[];
  const api = connector(()=> {
    const op = {cancel(){op.cancelled=true;}};
    op.promise = new Promise(resolve=>{op.resolve=resolve;});
    queue.push(op);
    return op;
  },state=>states.push(state));
  const a=api.connect(LOCAL), b=api.connect(MUMU);
  assert.equal(queue[0].cancelled,true);
  queue[1].resolve(success);await b;
  queue[0].resolve(success);await a;
  assert.equal(states.at(-1).origin,MUMU);
  assert.deepEqual(states.map(s=>s.state),["checking","checking","ready"]);
  const c=api.connect(LOCAL);
  api.stop();queue[2].resolve(success);await c;
  assert.equal(states.length,4);
});

test("one HTTP request omits credentials, rejects redirects, and bounds the preview",async t=>{
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    assert.equal(url,"https://demo.example/");
    assert.equal(init.credentials,"omit");
    assert.equal(init.redirect,"error");
    assert.equal(init.mode,"cors");
    return new Response("中文文本");
  });
  const r=await request("https://demo.example",{max:6}).promise;
  assert.equal(r.text,"中文");
  assert.equal(r.bytes,6);
  assert.equal(r.truncated,true);
});

test("timeouts and cancellation are distinct", async t=>{
  t.mock.method(globalThis,"fetch",(_,init)=>new Promise((_,reject)=>init.signal.addEventListener("abort",()=>reject(init.signal.reason))));
  const op=request(LOCAL,{timeout:10});
  await assert.rejects(op.promise,/超时/);
  const another=request(LOCAL);
  another.cancel();
  await assert.rejects(another.promise,/取消/);
});

test("offline URI format inspection distinguishes unsupported and malformed inputs",()=>{
  assert.deepEqual(inspectURI("ssh://user@dev.example:22"),["ssh","dev.example:22","格式有效"]);
  assert.deepEqual(inspectURI("mailto:user@example.com"),["mailto","—","格式有效"]);
  assert.equal(inspectURI("abc://test/%xx")[2],"格式错误");
  assert.equal(inspectURI("file:///tmp/example")[2],"不支持");
  assert.equal(inspectURI("http:missing")[2],"格式错误");
  assert.equal(inspectURI("not a url")[2],"格式错误");
  assert.doesNotMatch(JSON.stringify(inspectURI("ssh://user:secret@dev.example")),/secret/);
});
