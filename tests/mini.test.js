import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {webcrypto} from "node:crypto";
import {TextEncoder} from "node:util";

const ctx = {Blob, Promise, setTimeout, clearTimeout, AbortController, TextEncoder, WebAssembly};
vm.runInNewContext(readFileSync(new URL("../src/mini.js", import.meta.url), "utf8"), ctx);
const core = ctx.WBMiniCore;

test("workspace paths stay relative and reject traversal", () => {
  assert.equal(core.pathOf("folder\\notes.txt"), "folder/notes.txt");
  for (const path of ["../x", "x/../y", "C:/secret", "x//y", ""]) assert.throws(() => core.pathOf(path));
});

test("workspace validates duplicate paths and capacity", () => {
  assert.throws(() => core.validate({version:2, files:[]}));
  assert.throws(() => core.validate({version:1, files:[{path:"x",text:"a"},{path:"x",text:"b"}]}));
  assert.throws(() => core.upsert({version:1, files:[]}, "x", "a".repeat(2097153)));
  const before = {version:1, files:[{path:"x",text:"old"}]};
  const after = core.upsert(before, "x", "new");
  assert.equal(before.files[0].text, "old");
  assert.equal(after.files[0].text, "new");
});

test("memory storage adapter round trips data", async () => {
  const storage = core.memoryAdapter();
  await storage.save({version:1, files:[]});
  assert.equal((await storage.load()).version, 1);
});

test("Mini Shell only operates on the virtual workspace", () => {
  const empty = {version:1, files:[]};
  const created = core.runMiniCommand(empty, "touch notes.txt");
  assert.equal(created.doc.files.length, 1);
  const written = core.runMiniCommand(created.doc, "write notes.txt hello browser");
  assert.equal(core.runMiniCommand(written.doc, "cat notes.txt").output, "hello browser");
  assert.equal(core.runMiniCommand(written.doc, "pwd").output, "/workspace");
  assert.match(core.runMiniCommand(written.doc, "whoami").output, /虚拟身份/);
  assert.match(core.runMiniCommand(written.doc, "powershell Get-Process").output, /未知命令/);
  assert.match(core.runMiniCommand(written.doc, "process.exit()").output, /未知命令/);
  assert.equal(core.runMiniCommand(written.doc, "rm notes.txt").doc.files.length, 0);
  assert.equal(core.runMiniCommand(empty, "clear").clear, true);
});

test("Mini Shell does not mutate the original workspace", () => {
  const original = {version:1, files:[]};
  const result = core.runMiniCommand(original, "write a.txt data");
  assert.equal(original.files.length, 0);
  assert.equal(result.doc.files[0].text, "data");
});

test("browser boot stays local and loads only the Mini runtime", () => {
  const boot = readFileSync(new URL("../src/boot.js", import.meta.url), "utf8");
  assert.match(boot, /src\/mini\.js/);
  assert.doesNotMatch(boot, /src\/main\.js|fetch\s*\(|XMLHttpRequest/);
});

test("Mini has no host escape, picker, clipboard, download, popup or network entry points", () => {
  const mini = readFileSync(new URL("../src/mini.js", import.meta.url), "utf8");
  assert.doesNotMatch(mini, /showOpenFilePicker|showDirectoryPicker|showSaveFilePicker/);
  assert.doesNotMatch(mini, /navigator\.clipboard|createObjectURL|\.download\s*=/);
  assert.doesNotMatch(mini, /window\.open\s*\(|g\.open\s*\(|window\.confirm\s*\(|g\.confirm\s*\(|window\.alert\s*\(|window\.prompt\s*\(/);
  assert.doesNotMatch(mini, /\bfetch\s*\(|XMLHttpRequest|new\s+WebSocket\s*\(|new\s+RTCPeerConnection\s*\(/);
  assert.doesNotMatch(mini, /<input[^>]+type=["']file/i);
  assert.doesNotMatch(mini, /\beval\s*\(|new\s+Function\s*\(/);
  assert.match(mini, /L0 Browser-only/);
  assert.match(mini, /未扫描/);
});

test("Mini current-page self-check reports local capabilities without external actions", () => {
  const mini = readFileSync(new URL("../src/mini.js", import.meta.url), "utf8");
  assert.match(mini, /id="run-smoke"/);
  assert.match(mini, /id="smoke-report"/);
  assert.match(mini, /runLocalSmoke\(g\)/);
  assert.match(mini, /报告保留在本页面/);
  assert.match(mini, /当前编辑尚未保存。请先保存或放弃修改，再生成备份。/);
  assert.doesNotMatch(mini, /navigator\.serviceWorker\.register|navigator\.storage\.persist\s*\(/);
});

test("self-check verifies localStorage and SHA-256 without changing existing keys", async () => {
  const values = new Map([["existing", "keep"]]);
  const rows = await core.runLocalSmoke({
    crypto:webcrypto, TextEncoder, WebAssembly,
    localStorage:{
      setItem:(key,value)=>values.set(key,value),
      getItem:key=>values.get(key),
      removeItem:key=>values.delete(key)
    }
  });
  assert.equal(rows[0].status, "通过");
  assert.equal(rows[1].status, "API 不可用");
  assert.equal(rows[2].status, "API 不可用");
  assert.equal(rows[3].status, "通过");
  assert.equal(rows[4].status, "通过");
  assert.deepEqual([...values], [["existing", "keep"]]);
});

test("self-check separates blocked storage from unavailable APIs and timeouts", async () => {
  const rows = await core.runLocalSmoke({
    get localStorage() { throw Object.assign(new Error("private diagnostic"), {name:"SecurityError"}); },
    navigator:{storage:{getDirectory:()=>new Promise(()=>{})}}
  }, 15);
  assert.equal(rows[0].status, "受限");
  assert.equal(rows[0].reason, "SecurityError");
  assert.equal(rows[1].status, "API 不可用");
  assert.equal(rows[2].status, "超时，未确认");
  assert.doesNotMatch(JSON.stringify(rows), /private diagnostic/);
});

test("self-check WebAssembly test executes a known in-browser module", async () => {
  const rows = await core.runLocalSmoke({WebAssembly});
  assert.equal(rows[4].status, "通过");
});
