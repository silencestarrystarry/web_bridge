import test from "node:test";
import assert from "node:assert/strict";
import "../src/mini.js";
import "../src/analysis.js";
import "../src/reports.js";
import "../src/terminal.js";
const {batch,catalogue,inspect,build,csv}=globalThis.WBAnalysis;
const {compare,select}=globalThis.WBReports;
const {run}=globalThis.WBTerminal;
const empty={version:1,files:[]};

test("all offline protocol templates are distinct and pass their format rules",()=>{
  assert.equal(new Set(catalogue.map(r=>r.scheme)).size,catalogue.length);
  assert.ok(catalogue.length>=100);
  for(const item of catalogue) assert.equal(inspect(item.example).status,"通过",item.example);
  assert.equal(batch("# comment\n\nHTTPS://[2001:db8::1]:443/")[0].line,3);
  assert.equal(inspect("HTTPS://[2001:db8::1]:443/").host,"[2001:db8::1]:443");
  assert.throws(()=>batch("https://example.org\n".repeat(5001)),/5000/);
});
test("invalid, unknown and blocked schemes are distinct and exports omit credentials",()=>{
  for(const v of ["missing","https:example.org","http://:12","https://a:65536","https://a:0",
    "mailto:broken","https://example.org/%xx","sftp://user:secret@example.org",
    "https://example.org/%0a","geo:99,222","tel:abcd","mongodb+srv://host:99/a"])
    assert.equal(inspect(v).status,"错误",v);
  assert.equal(inspect("custom:hello").status,"未知");
  assert.equal(inspect("javascript:void(0)").status,"受限");
  assert.doesNotMatch(JSON.stringify(batch("sftp://a:secret@host/\nhttps://example.org/?token=secret")),/secret/);
  assert.equal(build("https","example.org/path#a","k=a b&c\nk=2"),"https://example.org/path?k=a%20b%26c&k=2#a");
  assert.match(csv([["=1+1",'"test"']]),/^"'=1\+1","""test"""$/);
});
test("comparison distinguishes omissions, state changes and product changes",()=>{
  const row={address:"example",transport:"tcp",state:"open",name:"doc",service:"https",version:"1",key:"a",port:443};
  const old={rows:[row,{...row,key:"b",port:123},{...row,key:"c",port:44}]};
  const now={rows:[{...row,version:"2"},{...row,key:"c",port:44,state:"closed"},{...row,key:"d",port:443,transport:"udp"}]};
  const merged=compare(now,old);
  assert.deepEqual(merged.map(r=>r.change),["服务变化","状态变化","仅本次","仅基线"]);
  assert.equal(merged.at(-1).state,"未记录");
  assert.equal(select(merged,{ports:"44,441-443",transport:"tcp",query:"DOC"}).length,2);
  assert.throws(()=>select(merged,{ports:"300-200"}));
  assert.throws(()=>select(merged,{ports:"70000"}));
});
test("analysis pipeline reads report columns, counts and writes without modifying old documents",async()=>{
  const env={reports:{ports:()=>[["a","tcp",443,"open","https"],["b","tcp",443,"open","https"],["c","udp",53,"closed","dns"]]}};
  const result=await run(empty,'ports | grep open | cut 5 | freq > "result/out file.tsv"',env);
  assert.equal(empty.files.length,0);
  assert.equal(result.doc.files[0].text,"2\thttps");
  const {cwd}=await run(result.doc,"cd result");
  assert.equal((await run(result.doc,'cat "out file.tsv" | wc -l',{cwd})).output,"1");
  assert.equal((await run(empty,"echo 'x|y > z' | base64 | base64 -d")).output,"x|y > z");
  assert.match((await run(empty,"echo https://example.org | check")).output,/通过/);
  assert.equal((await run(empty,"schemes | wc -l")).output,String(catalogue.length));
  assert.equal((await run(empty,"echo abc | sha256")).output,"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});
test("summaries include hosts without ports and distinguish uncertain states from open",()=>{
  const report={hosts:[{address:"alpha"},{address:"beta"}],rows:[
    {address:"alpha",transport:"tcp",port:53,state:"open",service:"dns"},
    {address:"alpha",transport:"udp",port:53,state:"open|filtered",service:"dns"}]};
  const {hosts,services}=WBReports.summarize(report);
  assert.deepEqual(hosts.map(h=>[h.open,h.total]),[[1,2],[0,0]]);
  assert.equal(services[0].ports,"53/tcp");
});
test("invalid commands cannot change files or escape the workspace",async()=>{
  const {doc}=await run(empty,'write x "line one"');
  for(const s of ["echo z > x","cat x | rm x","cat missing > copy","echo hi > ../a","echo 'bad","echo x |","powershell","echo a | cut 0","ls | head -1"])
    await assert.rejects(run(doc,s),undefined,s);
  const appended=await run(doc,"echo two >> x");
  assert.equal((await run(appended.doc,"cat x | tail 1")).output,"two");
  assert.equal(doc.files[0].text,"line one");
});
