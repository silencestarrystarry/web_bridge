// Live GitHub Pages test. Requires port 18999 to be free and an installed browser.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdirSync } = require("node:fs");
const assert = require("node:assert/strict");
const site = "https://silencestarrystarry.github.io/web_bridge/";
const local = "http://127.0.0.1:18999";

async function main() {
  mkdirSync(".checks",{recursive:true});
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || "msedge"});
  let service;
  const errors = [], api = [], localRequests = [];
  try {
    console.log("Browser",browser.version());
    const context = await browser.newContext({viewport:{width:1366,height:800}});
    const p = await context.newPage();
    p.setDefaultTimeout(12000);
    p.setDefaultNavigationTimeout(40000);
    p.on("pageerror", e => errors.push(e.message));
    p.on("request", r => {
      if (r.url().startsWith(local+"/")) localRequests.push(r.url());
    });
    p.on("requestfailed", r => console.log("Request failed",r.url(),r.failure()));
    p.on("console", m => {if (m.type()==="error") console.log("Browser",m.text());});
    p.on("response", r => {
      if (r.url().startsWith(site) && r.status() >= 400) errors.push(r.status()+" "+r.url());
      if (r.url().startsWith(local+"/api/")) {
        const record = [r.request().method(), new URL(r.url()).pathname, r.status()];
        console.log("API",record,r.headers()["access-control-allow-origin"]);
        api.push(record);
      }
    });
    const visit = async (suffix) => {
      const res = await p.goto(site+suffix);
      console.log(res.status(),res.url(),await p.title(),res.headers()["last-modified"]);
      assert.equal(res.status(),200);
      assert.match(await res.text(),/<title>Web Bridge · 工作台<\/title>/);
    };
    const click = id => p.click("#"+id);
    await visit("?mode=mini");
    await p.waitForSelector("#app[data-state=idle]");
    await click("mini-tab");
    await click("nav-codec");
    await p.fill("#codec-input","你好");
    await p.selectOption("#transform","Base64 编码");
    await click("convert");
    assert.equal(await p.inputValue("#codec-result"), Buffer.from("你好").toString("base64"));
    await click("nav-files");
    await p.fill("#filename","test/pages.txt");
    await p.fill("#document","V5 测试");
    await click("save");
    await p.locator("#dirty",{hasText:"已保存"}).waitFor();
    await p.reload();
    await p.waitForSelector("#command");
    await p.fill("#command","cat test/pages.txt");
    await p.press("#command","Enter");
    await p.locator("#out",{hasText:"V5 测试"}).waitFor();
    await click("mini-tab");
    await click("nav-diagnostics");
    await click("run-smoke");
    await p.locator("#smoke-status",{hasText:"通过"}).waitFor();
    await p.screenshot({path:".checks/pages-mini.png"});
    await visit("dist/Web-Bridge.html?mode=mini");
    await p.waitForSelector("#app[data-state=idle]");
    assert.deepEqual(localRequests,[]);
    console.log("PASS live toolbox, Base64, persisted file, shell, diagnostics, single-file page");

    service = spawn("python",["-u","start.py"],{windowsHide:true,stdio:["ignore","pipe","inherit"]});
    const started = await Promise.race([once(service.stdout,"data"),once(service,"exit").then(()=>{throw Error("Could not start local service");})]);
    assert.ok(String(started[0]).includes(local));
    await context.grantPermissions(["local-network-access"],{origin:new URL(site).origin});
    await visit("");
    await p.waitForSelector("#app[data-state=ready]");
    await click("full-tab");
    await p.waitForSelector("#features");
    assert.equal(await p.textContent("#connection-label"),"已连接");
    assert.match(await p.textContent("#service-name"),/5\.1\.0/);
    await p.screenshot({path:".checks/pages-live.png"});
    await click("to-echo");
    await click("send");
    await p.waitForSelector("#preview");
    const echo = JSON.parse(await p.textContent("#preview"));
    assert.equal(echo.method,"POST");
    assert.match(echo.body,/Hello, Web Bridge/);
    await click("full-tab");
    await click("to-lab");
    await p.selectOption("#mock-status","201");
    await click("mock-run");
    await p.locator("#mock-result",{hasText:"HTTP 201"}).waitFor();
    assert.deepEqual(api,[["GET","/api/health",200],["POST","/api/echo",200],["POST","/api/mock",201]]);
    console.log("PASS public HTTPS to loopback through the actual V5 UI");
    const stopped = once(service,"exit");
    service.kill();
    await stopped;
    await visit("");
    await p.waitForSelector("#app[data-state=idle]");
    await click("mini-tab");
    await click("nav-codec");
    assert.equal(await p.textContent("#connection-label"),"仅浏览器");
    assert.equal(localRequests.length,4);
    assert.equal(localRequests.at(-1),local+"/api/health");
    assert.deepEqual(errors,[]);
    console.log("PASS offline fallback, no JavaScript errors");
  } finally {
    if (service && service.exitCode === null && !service.killed) service.kill();
    await browser.close();
  }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
