const {chromium}=require("playwright");
const path=require("node:path");
const {mkdirSync}=require("node:fs");
const {pathToFileURL}=require("node:url");
const assert=require("node:assert/strict");
const root=process.argv.includes("--live")?"https://silencestarrystarry.github.io/web_bridge/":pathToFileURL(path.resolve("index.html")).href;

async function test(browser,url,capture) {
  const p=await browser.newPage({viewport:{width:1400,height:900},acceptDownloads:true});
  p.setDefaultTimeout(7000);
  const errors=[],requests=[];
  p.on("pageerror",e=>errors.push(String(e)));
  p.on("request",r=>{ if(r.url().startsWith("http")&&!r.url().startsWith("https://silencestarrystarry.github.io/web_bridge/")) requests.push(r.url()); });
  const click=id=>p.click("#"+id);
  const read=id=>p.textContent("#"+id);
  async function shot(name) {
    if(capture) await p.screenshot({path:".checks/"+name+".png"});
  }
  await p.goto(url+"?mode=mini",{timeout:40000});
  await click("mini-tab");
  await click("nav-uri");
  await click("check-all");
  await p.locator("#uri-total",{hasText:"通过 112"}).waitFor();
  assert.equal(await p.locator("#uri-list tr").count(),50);
  await p.click('#uri-grid [data-op="next"]');
  assert.equal(await p.locator("#uri-list td").first().textContent(),"51");
  await click("clear-uris");
  const large=Array.from({length:5000},(_,i)=>"https://example.org/docs/"+i).join("\n");
  await p.setInputFiles("#uri-file",{name:"list.txt",mimeType:"text/plain",buffer:Buffer.from(large)});
  await p.locator("#uri-total",{hasText:"通过 5000"}).waitFor();
  assert.equal(await p.textContent("#uri-grid .counter"),"1 / 100");
  await click("clear-uris");
  await p.focus("#uris");
  await p.keyboard.insertText(large);
  await p.locator("#uri-total",{hasText:"通过 5000"}).waitFor();
  assert.equal(await p.locator("#uri-list tr").count(),50);
  await click("clear-uris");
  await p.fill("#uris","https://example.org/\nmailto:hello@example.org\nmailto:broken\nmystery:1\nfile:///local\nhttps://example.org:99999/\ngeo:31.23,121.47");
  await p.locator("#uri-total",{hasText:"通过 3"}).waitFor();
  await p.selectOption("#uri-status","错误");
  assert.equal(await p.locator("#uri-list tr").count(),2);
  await p.selectOption("#uri-status","");
  await shot("protocols");
  await click("assemble");
  await p.selectOption("#builder-kind","https");
  await p.fill("#builder-part","example.org/");
  await p.fill("#builder-params","title=hello world");
  assert.match(await read("builder-output"),/title=hello%20world/);
  await click("builder-add");
  assert.equal(await p.locator("#uri-list tr").count(),8);
  await click("nav-ports");
  await click("demo-report");
  await p.waitForSelector("#port-list tr");
  assert.equal(await p.locator("#port-list tr").count(),12);
  await shot("ports");
  await click("view-host");
  assert.equal(await p.locator("#host-list tr").count(),4);
  await click("view-service");
  await p.fill("#summary-query","https");
  assert.equal(await p.locator("#service-list tr").count(),1);
  assert.equal(await p.locator("#service-list tr td:nth-child(2)").textContent(),"2");
  await click("view-port");
  await p.selectOption("#report-change","仅基线");
  assert.match(await read("port-list"),/未记录/);
  await click("reset-report");
  await p.fill("#report-ports","443");
  await p.selectOption("#report-state","open");
  assert.equal(await p.locator("#port-list tr").count(),2);
  const download=p.waitForEvent("download");
  await p.click('#port-grid [data-op="csv"]');
  const csv=await (await download).path();
  const data=require("node:fs").readFileSync(csv,"utf8");
  assert.equal(data.trim().split("\n").length,3);
  await p.waitForSelector("#command");
  async function cmd(input,match) {
    await p.fill("#command",input);
    await p.press("#command","Enter");
    await p.locator("#out",{hasText:match}).waitFor();
  }
  await cmd("ports | cut 5 | freq",/2\s+https/);
  await cmd("ports | cut 1,3,5 > reports/services.tsv","已保存 reports/services.tsv");
  await cmd("cat reports/services.tsv",/192\.0\.2\.10\s+443\s+https/);
  await cmd("schemes | cut 2 | freq",/24\s+桌面与应用/);
  await cmd("uris | grep 错误",/需要 user@domain/);
  await shot("terminal");
  await click("nav-ports");
  const xml='<?xml version="1.0"?>\n<!DOCTYPE nmaprun>\n<?xml-stylesheet href="https://example.org/off.xsl" type="text/xsl"?>\n<nmaprun><host><status state="up"/><address addr="192.0.2.1" addrtype="ipv4"/><ports><extraports count="99" state="closed"/><port protocol="tcp" portid="9000"><state state="open"/><service name="demo" product="&lt;strong&gt;Example&lt;/strong&gt;"/></port></ports></host></nmaprun>';
  const upload=(id,raw)=>p.setInputFiles("#"+id+"-file",{name:"test.xml",mimeType:"text/xml",buffer:Buffer.from(raw)});
  await upload("report",xml);
  await p.locator("#port-list",{hasText:"9000"}).waitFor();
  assert.equal(await p.locator("#port-list strong").count(),0);
  assert.match(await read("report-info"),/99/);
  await upload("baseline",xml.replace('state="open"','state="closed"'));
  await p.locator("#port-list",{hasText:"状态变化"}).waitFor();
  await upload("report","<!DOCTYPE nmaprun [<!ENTITY name 'untrusted'>]><nmaprun/>");
  await p.waitForSelector("#report-error");
  assert.match(await read("port-list"),/9000/);
  await click("demo-report");
  await p.click("#theme");
  for(const width of [320,390,768,1024,1366]) {
    await p.setViewportSize({width,height:780});
    for(const name of ["uri","ports","console"]) {
      await p.evaluate(n=>WB.show(n),name);
      const overflow=await p.evaluate(n=>{
        const panel=document.getElementById(n==="console"?"dock":"page-"+n);
        return Math.max(document.documentElement.scrollWidth-window.innerWidth,panel.scrollWidth-panel.clientWidth);
      },name);
      assert.ok(overflow<=1,name+" at "+width+" overflow "+overflow);
    }
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(requests,[]);
  console.log("PASS",url,"catalogue, auto-check, builder, reports, filters, safe XML, CSV, shell pipelines, storage, 5 widths; no external probes");
  await p.close();
}
(async()=>{
  mkdirSync(".checks",{recursive:true});
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"msedge"});
  try {
    await test(browser,root,true);
    await test(browser,new URL("dist/Web-Bridge.html",root).href,false);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
