const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require(process.argv[2]);

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = path.join(__dirname, "public", pathname === "/" ? "index.html" : pathname);
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css" })[path.extname(file)] ?? "text/plain" });
  fs.createReadStream(file).pipe(res);
});

async function main() {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: process.argv[3] });
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(4500);
    const errors = [], calls = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/status", r => r.fulfill({json:{image_models:["image-test","image-two"],models:["gpt-5-mini","gpt-5-nano"],budget_usd:5,remaining_usd:5}}));
    await page.route("**/v1/responses", r => {
      calls.push(r.request().postDataJSON());
      if (calls.length === 3) return r.fulfill({json:{output:[
        {type:"function_call",call_id:"change1",name:"edit_file",arguments:JSON.stringify({path:"index.html",old_text:"Hello",new_text:"Welcome"})},
      ]}});
      return r.fulfill({json:{output:[{type:"message",content:[{type:"output_text",text:"완료"}]}]}});
    });
    await page.addInitScript(() => {
      if (!localStorage.getItem("mudex.settings")) localStorage.setItem("mudex.settings",JSON.stringify({code:"test",model:"gpt-5-mini"}));
    });
    await page.goto("http://127.0.0.1:"+server.address().port);
    const shot = name => page.screenshot({path:path.join(require("os").tmpdir(),name+".png")});
    await page.waitForSelector("#model option[value='gpt-5-nano|medium']",{state:"attached"});
    await shot("mudex-home");
    await page.selectOption("#imageModel","image-two");
    await page.click("#skills");
    await page.click("dialog summary");
    await page.setInputFiles('dialog input[type=file]', {name:"SKILL.md",mimeType:"text/markdown",buffer:Buffer.from("---\nname: my-check\n---\n반드시 테스트하기")});
    await page.waitForFunction(()=>document.querySelector("dialog textarea").value==="반드시 테스트하기");
    await page.click("dialog .pri");
    await page.click('[data-skill="my-check"]');
    await page.selectOption("#model","gpt-5-nano|medium");
    await page.click("#addUrl");
    await page.fill(".modal input","https://example.org/docs");
    await page.click(".modal .pri");
    await page.click("#skills");
    await page.click("dialog [data-skill]");
    await page.fill("#input","웹 만들어줘");
    await page.click("#send");
    await page.waitForSelector(".job.on");
    await page.getByText("완료",{exact:true}).first().waitFor();
    assert.equal(calls[0].model,"gpt-5-nano");
    assert.match(JSON.stringify(calls[0].input),/example.org.*|https:/);
    assert.match(JSON.stringify(calls[0].input),/적용 스킬/);
    assert(JSON.stringify(calls[0].input).includes("반드시 테스트하기"));
    await page.click('[data-tab="changes"]');
    await page.getByText("아직 기록된 코드 변경이 없어요.").waitFor();
    assert(!calls[0].tools.some(t=>t.name==="trim"));
    await page.click('[data-room="video"]');
    assert.equal(await page.locator(".job").count(),0);
    await page.selectOption("#videoModel","Veo");
    await page.fill("#input","영상 편집");
    await page.click("#send");
    await page.getByText("완료",{exact:true}).first().waitFor();
    assert(JSON.stringify(calls[1].input).includes("Veo"));
    assert(!JSON.stringify(calls[1].input).includes("my-check"));
    assert(calls[1].tools.some(t=>t.name==="trim"));
    assert(!calls[1].tools.some(t=>t.name==="check_page"));
    await page.reload();
    await page.waitForSelector(".job.on");
    assert.equal(await page.locator(".job.on .nm").textContent(),"영상 편집");
    await shot("mudex-video");
    await page.setViewportSize({width:390,height:844});
    await shot("mudex-phone");
    await page.click("#showPanel");
    await page.click("#maxBtn");
    await page.click("#showSide");
    await page.click('[data-room="code"]');
    await page.waitForSelector(".job.on",{state:"attached"});
    assert.equal(await page.locator(".job.on .nm").textContent(),"웹 만들어줘");
    await page.getByRole("heading",{name:"웹 만들어줘"}).waitFor();
    await page.click("#showSide");
    await page.click(".jmore");
    await page.click('[data-a="move"]');
    await page.waitForSelector("body[data-studio=video] .job.on",{state:"attached"});
    assert.equal(await page.locator(".job").count(),2);
    await page.setViewportSize({width:1366,height:768});
    await page.click('[data-room="code"]');
    await page.waitForSelector(".start");
    await page.setInputFiles("#filePick",{name:"index.html",mimeType:"text/html",buffer:Buffer.from("<h1>Hello</h1>")});
    await page.waitForSelector(".pvframe");
    await page.fill("#input","인사 바꿔줘");
    await page.click("#send");
    await page.getByText("완료",{exact:true}).first().waitFor();
    await page.click('[data-tab="changes"]');
    await page.click(".change summary");
    assert.deepEqual(await page.locator(".change pre").allTextContents(),["Hello","Welcome"]);
    await page.reload();
    await page.waitForSelector("#model option[value='gpt-5-nano|medium']",{state:"attached"});
    assert.equal(await page.inputValue("#model"),"gpt-5-nano|medium");
    if (process.argv[4]) {
      await page.click('[data-room="video"]');
      await page.getByRole("heading",{name:"웹 만들어줘"}).waitFor();
      await page.setInputFiles("#filePick",process.argv[4]);
      await page.waitForSelector("#pv");
      await page.click('[data-tab="review"]');
      await page.waitForFunction(()=>document.querySelector("#reviewClip")?.readyState >= 2);
      await page.click("#stepForward");
      await page.click("#markTime");
      assert.match(await page.inputValue("#input"),/0\.125초/);
      await shot("mudex-review");
    }
    assert.deepEqual(errors,[]);
    console.log("studio checks passed");
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
