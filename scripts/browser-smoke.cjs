// Run after "node scripts/bundle.mjs". Only a temporary loopback server and mocked requests are used.
const {chromium} = require("playwright");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const {pathToFileURL} = require("node:url");
const path = require("node:path");
const assert = require("node:assert/strict");
const service = spawn("python",["-c",[
  "from start import Server",
  "s=Server(('127.0.0.1',0))",
  "print(s.server_port,flush=True)",
  "s.serve_forever()"
].join("\n")],{windowsHide:true,stdio:["ignore","pipe","inherit"]});

async function main() {
  const [port] = await once(service.stdout,"data");
  const host = "http://127.0.0.1:"+String(port).trim();
  const file = pathToFileURL(path.resolve("dist/Web-Bridge.html")).href;
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || "msedge",headless:true});
  const errors=[];
  async function open(options={}) {
    const page=await browser.newPage(options);
    page.setDefaultTimeout(4500);
    page.on("pageerror",e=>errors.push(String(e)));
    return page;
  }
  try {
    const page=await open();
    const click = id => page.click("#"+id);
    const wait = id => page.waitForSelector("#"+id);
    const read = id => page.textContent("#"+id);
    await page.goto(host);
    await page.waitForSelector("#app[data-state=ready]");
    await wait("cmd-list");
    await click("full-tab");
    await wait("features");
    assert.equal(await read("connection-label"),"已连接");
    await click("to-echo");
    await page.fill("#url",host+"/api/echo?p=old");
    await click("tab-params");
    await page.fill("#params .kv-row input:nth-child(3)","中文");
    await click("tab-headers");
    await page.fill("#headers .kv-row input:nth-child(2)","X-Test");
    await page.fill("#headers .kv-row input:nth-child(3)","passed");
    await click("send");
    await wait("preview");
    const echo=JSON.parse(await read("preview"));
    assert.equal(echo.query.p[0],"中文");
    assert.equal(echo.method,"POST");
    assert.match(echo.body,/Web Bridge/);
    await click("res-headers");
    assert.match(await read("header-list"),/content-type/);
    await click("full-tab");
    await click("to-lab");
    await page.selectOption("#mock-status","429");
    await click("mock-run");
    await page.locator("#mock-result",{hasText:"HTTP 429"}).waitFor();
    await click("mini-tab");
    assert.equal(await page.inputValue("#method"),"POST");
    await click("res-text");
    assert.match(await read("preview"),/中文/);
    await click("nav-ping");
    await click("test-url");
    await page.waitForSelector("#samples td");
    assert.match(await read("samples"),/HTTP 200/);
    console.log("PASS live health, POST, parameters, response headers, mock, view switching, HTTP timing");

    await click("nav-files");
    await page.fill("#filename","notes/测试.txt");
    await page.fill("#document","保存前");
    await click("full-tab");
    await click("nav-files");
    assert.equal(await page.inputValue("#document"),"保存前");
    await click("backup");
    assert.equal(await page.isVisible("#backup-data"),false);
    await click("save");
    await page.locator("#dirty",{hasText:"已保存"}).waitFor();
    await click("backup");
    assert.equal(JSON.parse(await page.inputValue("#backup-data")).files[0].text,"保存前");
    await click("close");
    await page.reload();
    await page.waitForSelector("#app[data-state=ready]");
    await wait("command");
    await page.fill("#command","cat notes/测试.txt");
    await page.press("#command","Enter");
    await page.locator("#out",{hasText:"保存前"}).waitFor();
    await click("mini-tab");
    await click("nav-codec");
    await page.fill("#codec-input","你好");
    await page.selectOption("#transform","Base64 编码");
    await click("convert");
    await click("swap");
    await page.selectOption("#transform","Base64 解码");
    await click("convert");
    assert.equal(await page.inputValue("#codec-result"),"你好");
    await click("nav-uri");
    await click("uri-example");
    await click("inspect");
    assert.equal(await page.locator("#uri-list tr").count(),3);
    await click("nav-diagnostics");
    await click("run-smoke");
    await page.locator("#smoke-status",{hasText:"通过"}).waitFor();
    console.log("PASS draft, backup, persisted files, Mini Shell, UTF-8 Base64, URI and self-check");

    await click("nav-commands");
    await page.fill("#cmd-search","POST");
    await page.press("#cmd-search","Enter");
    await page.fill("#fields textarea",'{"note":"参数保留"}');
    await click("favorite");
    await click("execute-template");
    await page.locator("#out",{hasText:"参数保留"}).waitFor();
    await click("fill-terminal");
    assert.match(await page.inputValue("#command"),/参数保留/);
    await click("keep-command");
    await page.fill("#new-name","项目回显");
    await click("new-save");
    await click("cmd-io");
    assert.equal(JSON.parse(await page.inputValue("#template-json"))[0].title,"项目回显");
    await page.fill("#template-json",'[{"title":"sample","command":"unknown invalid"}]');
    await click("import");
    assert.match(await read("import-error"),/未知命令/);
    await page.fill("#template-json",'[{"title":"当前环境","command":"env page json"}]');
    await click("import");
    await click("execute-template");
    await page.locator("#out .line:last-child",{hasText:"页面来源"}).waitFor();
    await click("term-history");
    await page.click("#past button:first-child");
    assert.equal(await page.inputValue("#command"),"env page json");
    await click("nav-logs");
    await page.fill("#filter-log","参数保留");
    assert.equal(await page.locator("#entries button").count(),1);
    await click("nav-commands");
    await page.click('[data-group="收藏"]');
    await page.click('[data-key="post"]');
    assert.match(await page.inputValue("#fields textarea"),/参数保留/);
    await click("pick-mumu");
    assert.match(await page.inputValue("#fields input"),/^http:\/\/10\.0\.2\.2:18999/);
    await click("pick-auto");
    assert.equal(await page.inputValue("#quick-url"),host);
    await click("quick-connect");
    await page.waitForSelector("#app[data-state=ready]");
    await click("toggle-dock");
    assert.equal(await page.isVisible("#command"),false);
    await click("toggle-dock");
    assert.equal(await page.isVisible("#command"),true);
    await page.reload();
    await page.click('[data-group="自定义"]');
    assert.equal(await page.locator("#cmd-list .cmd-select").count(),2);
    console.log("PASS command forms, terminal, favorites, templates, invalid import, history, logs and target switching");
    for(const width of [320,390,768,1024,1366]){
      await page.setViewportSize({width,height:720});
      for(const id of ["commands","http","files","codec","diagnostics","uri","ping","logs","overview","lab"]) {
        await page.evaluate(name=>window.WB.show(name),id);
        const overflow=await page.evaluate(name=>{
          const panel=document.getElementById("page-"+name);
          return Math.max(document.documentElement.scrollWidth-window.innerWidth,panel.scrollWidth-panel.clientWidth);
        },id);
        assert.ok(overflow<=1, width+" "+id+" overflow "+overflow);
      }
    }
    console.log("PASS layout width at 320, 390, 768, 1024 and 1366 px");
    const mobile=await open({userAgent:"Mozilla/5.0 (Linux; Android 12; MuMu)",viewport:{width:390,height:780}});
    const calls=[];
    await mobile.route("**/api/health",route=>{
      calls.push(route.request().url());
      return route.abort("failed");
    });
    await mobile.goto(file+"?mode=mini");
    await mobile.waitForSelector("#app[data-state=idle]");
    assert.equal(calls.length,0);
    assert.equal(await mobile.inputValue("#url"),"http://10.0.2.2:18999/api/health");
    await mobile.goto(file);
    await mobile.waitForSelector("#app[data-state=idle]");
    assert.deepEqual(calls,["http://10.0.2.2:18999/api/health"]);
    await mobile.click("#connection");
    await mobile.selectOption("#mode","mumu");
    await mobile.fill("#mumu","192.0.2.33:9000");
    await mobile.click("#connect-now");
    await mobile.waitForSelector("#app[data-state=idle]");
    await mobile.reload();
    await mobile.waitForSelector("#app[data-state=idle]");
    assert.deepEqual(calls.slice(1),Array(2).fill("http://192.0.2.33:9000/api/health"));
    assert.equal(await mobile.isVisible("#page-commands"),true);
    await mobile.click('[data-key="env"]');
    await mobile.click("#execute-template");
    await mobile.waitForSelector("#out");
    await mobile.click("#to-work");
    await mobile.click("#back-list");
    await mobile.click("#mini-tab");
    await mobile.click("#nav-uri");
    await mobile.waitForSelector("#uris");
    console.log("PASS portable file, forced Mini, mocked MuMu target, persisted override and clean fallback");

    const blocked=await open();
    await blocked.addInitScript(()=>{
      for(const prop of ["localStorage","indexedDB"]) {
        Object.defineProperty(window,prop,{get(){throw new DOMException("denied","SecurityError");}});
      }
      Object.defineProperty(navigator,"storage",{get(){throw new DOMException("denied","SecurityError");}});
    });
    await blocked.goto(host+"/?mode=mini");
    await blocked.locator("#store-label",{hasText:"内存"}).waitFor();
    await blocked.click("#nav-files");
    await blocked.fill("#filename","temp.txt");
    await blocked.fill("#document","draft");
    await blocked.click("#save");
    await blocked.locator("#dirty",{hasText:"已保存"}).waitFor();
    console.log("PASS denied storage uses memory");
    const sandbox=await open();
    await sandbox.setContent('<iframe width="960" height="640" sandbox="allow-scripts" src="'+host+'/?mode=mini"></iframe>');
    const frame=sandbox.frameLocator("iframe");
    await frame.locator("#mini-tab").click();
    await frame.locator("#nav-diagnostics").click();
    await frame.locator("#run-smoke").click();
    await frame.locator("#smoke-status",{hasText:"通过"}).waitFor();
    assert.match(await frame.locator("#store-label").textContent(),/内存/);
    assert.match(await frame.locator("#smoke-report").textContent(),/受限|API 不可用/);
    console.log("PASS sandboxed iframe with scripts only");
    const slow = await open();
    let resolve;
    const gate = new Promise(r=>{resolve=r;});
    await slow.route("**/api/health", async route=>{ await gate; await route.continue(); });
    await slow.goto(host);
    await slow.click("#mini-tab");
    await slow.fill("#url",host+"/api/echo");
    resolve();
    await slow.waitForSelector("#app[data-state=ready]");
    assert.equal(await slow.isVisible("#page-http"),true);
    assert.equal(await slow.inputValue("#url"),host+"/api/echo");
    console.log("PASS no view change while editing");
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}

main().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>service.kill());
