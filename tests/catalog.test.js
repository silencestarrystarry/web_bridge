import test from "node:test";
import assert from "node:assert/strict";
import "./../src/mini.js";
import "../src/bridge.js";
import "../src/terminal.js";
import "../src/catalog.js";

const {parse,compile,validate,templates}=globalThis.WBCatalog;
const get=id=>templates.find(t=>t.id===id);

test("all built-in command forms produce valid, unique operations",()=>{
  assert.equal(new Set(templates.map(t=>t.id)).size,templates.length);
  for (const t of templates) {
    const source=compile(t,t.fields.map(f=>f.value),"http://example.test");
    assert.equal(parse(source).id,t.id);
  }
});
test("HTTP accepts one URL and cannot be combined with a report pipeline",()=>{
  assert.equal(parse('post https://example.test {"x":"|"}').body,'{"x":"|"}');
  for (const raw of ["get http://a http://b","get file:///z","post https://example.test bad","echo ok | get https://a","get http://a | sort","env extra"]) {
    assert.throws(()=>parse(raw),undefined,raw);
  }
  assert.equal(parse("echo x | head 1").id,"echo");
});
test("a template batch with an invalid item, duplicate name or extra field is rejected",()=>{
  const item={title:"浏览器",command:"env page json"};
  assert.deepEqual(validate([item]),[item]);
  assert.throws(()=>validate([item,item]));
  assert.throws(()=>validate([item,{title:"错误",command:"invalid"}]));
  assert.throws(()=>validate([{...item,script:"unexpected"}]));
});
test("quoted workspace names and contents retain spaces and punctuation",async()=>{
  const value="it's a | b > c\n文 本\\";
  const raw=compile(get("write"),["稿 件.txt",value]);
  const result=await WBTerminal.run({version:1,files:[]},raw);
  assert.deepEqual(result.doc.files,[{path:"稿 件.txt",text:value}]);
});
