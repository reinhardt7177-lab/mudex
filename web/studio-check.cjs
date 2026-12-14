const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require(process.argv[2]);

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = path.join(__dirname, "public", pathname === "/" ? "index.html" : pathname);
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": ({ ".html": "text/html", ".svg": "image/svg+xml", ".js": "text/javascript", ".css": "text/css" })[path.extname(file)] ?? "text/plain" });
  fs.createReadStream(file).pipe(res);
});

async function main() {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: process.argv[3] });
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(12000);
    await page.context().route("https://mumu-visit-counter.**", r=>r.abort());
    const errors = [], calls = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/status", r => r.fulfill({json:{image_models:["image-test","image-two"],models:["gpt-4.1","gpt-4.1-mini","gpt-5","gpt-5-mini","gpt-5-nano","gpt-6.1-terra"],budget_usd:5,remaining_usd:5}}));
    await page.route("**/v1/responses", r => {
      calls.push(r.request().postDataJSON());
      if (calls.length === 3) return r.fulfill({json:{mudex:{cost_usd:0.02},output:[
        {type:"function_call",call_id:"change1",name:"edit_file",arguments:JSON.stringify({path:"index.html",old_text:"Hello",new_text:"Welcome<script>throw Error(\"sample failure\")</script>"})},
      ]}});
      if (calls.at(-1).text?.format?.name==="mudex_repair") {
        const edits=[{path:"index.html",find:'<script>throw Error("sample failure")</script>',replace:""}];
        return r.fulfill({json:{mudex:{cost_usd:0.03},output:[{type:"message",content:[{type:"output_text",text:JSON.stringify({edits})}]}]}});
      }
      return r.fulfill({json:{mudex:{cost_usd:0.01},output:[{type:"message",content:[{type:"output_text",text:"완료"}]}]}});
    });
    await page.addInitScript(() => {
      if (window !== top) return;
      if (!localStorage.getItem("mudex.settings")) localStorage.setItem("mudex.settings",JSON.stringify({code:"test",model:"gpt-5-mini",effort:"low"}));
    });
    await page.goto("http://127.0.0.1:"+server.address().port);
    const shot = name => page.screenshot({path:path.join(require("os").tmpdir(),name+".png")});
    await page.waitForSelector("#model");
    await page.waitForSelector("#imageModel option",{state:"attached"});
    assert.equal(await page.locator("#model").textContent(),"GPT-6.1 Terra · High");
    assert.equal(await page.locator("select#model").count(),0);
    await shot("mudex-home");
    const cloudCalls = [];
    await page.route("https://api.github.com/**", r => {
      const url=r.request().url();
      const data=url.includes("/git/blobs/")?{content:Buffer.from("hello").toString("base64")}:
        url.includes("/git/trees/")?{tree:[{type:"blob",mode:"100644",path:"index.js",sha:"abc",size:5}]}:
        url.includes("/commits/")?{sha:"abc",commit:{tree:{sha:"def"}}}:{default_branch:"main"};
      return r.fulfill({json:data});
    });
    await page.route("**/cloud/*",r=>{
      if(r.request().method()==="POST") {
        cloudCalls.push(r.request().postDataJSON());
        return r.fulfill({json:{state:"queued"},status:202});
      }
      if(cloudCalls.length===3){
        const html=cloudCalls.at(-1).files.find(f=>f.path==="index.html");
        return r.fulfill({json:{state:"done",cost:0.02,summary:"선택 적용",files:[
          {...html,content:html.content.replace("Hello","Cloud")},
          {path:"game.js",content:"// not selected"}
        ]}});
      }
      return r.fulfill({json:{state:"done",cost:0.04,summary:"원격 작업 완료",files:[{path:"index.js",content:"world"+cloudCalls.length}]}});
    });
    await page.click("#quickGit");
    await page.fill("#repository","org/repo");
    await page.fill("#githubToken","fake-test-token");
    await page.click("#connectGit");
    await page.click("#chooseSource");
    assert.equal(await page.locator("#remoteModel").textContent(),"GPT-6.1 Terra · High");
    assert.equal(await page.locator("select#remoteModel").count(),0);
    await page.fill("#taskPrompt","클라우드 확인");
    await page.check("#pickFiles input[type=checkbox]");
    await shot("mudex-cloud");
    await page.click("#submitTask");
    await page.waitForSelector(".remoteJob");
    assert.equal(cloudCalls[0].effort,"high");
    assert.equal(cloudCalls[0].model,"gpt-6.1-terra");
    assert.equal(cloudCalls[0].files[0].content,"hello");
    assert(!JSON.stringify(cloudCalls).includes("fake-test-token"));
    await page.reload();
    await page.click("#openCloud");
    await page.click(".remoteJob");
    await page.getByText("원격 작업 완료",{exact:true}).waitFor();
    await page.locator("#trialInfo").filter({hasText:"index.html"}).waitFor();
    assert(await page.isDisabled("#testSelection"));
    await page.click("#continueTask",{timeout:3000});
    await page.fill("#followText","한 번 더 수정");
    await page.click("#sendFollow");
    await page.waitForFunction(()=>document.querySelectorAll(".remoteJob").length===2);
    assert.equal(cloudCalls[1].files[0].content,"world1");
    await page.locator(".remoteJob").first().click();
    await page.waitForSelector("#continueTask");
    assert((await page.locator("dialog[open] .cloudBody").textContent()).includes("$0.0800"));
    await page.click("#closeCloud");
    await page.waitForSelector("#model");
    await page.selectOption("#imageModel","image-two");
    await page.click("#skills");
    await page.click("dialog summary");
    await page.setInputFiles('dialog input[type=file]', {name:"SKILL.md",mimeType:"text/markdown",buffer:Buffer.from("---\nname: my-check\n---\n반드시 테스트하기")});
    await page.waitForFunction(()=>document.querySelector("dialog textarea").value==="반드시 테스트하기");
    await page.click("dialog .pri");
    await page.click('[data-skill="my-check"]');
    await page.click("#addUrl");
    await page.fill(".modal input","https://example.org/docs");
    await page.click(".modal .pri");
    await page.click("#skills");
    await page.click("dialog [data-skill]");
    await page.fill("#input","웹 만들어줘");
    await page.evaluate(async()=>{
      const c=document.createElement("canvas");
      c.width=c.height=64;
      c.getContext("2d").fillRect(0,0,32,32);
      const png=await new Promise(resolve=>c.toBlob(resolve));
      const clip=new DataTransfer();
      clip.items.add(new File([png],"image.png",{type:"image/png"}));
      document.querySelector("#input").dispatchEvent(new ClipboardEvent("paste",{clipboardData:clip,bubbles:true,cancelable:true}));
    });
    await page.waitForSelector("#context img",{timeout:4000});
    assert.equal(await page.inputValue("#input"),"웹 만들어줘");
    await shot("mudex-paste");
    await page.click("#cloudNew");
    await page.waitForSelector("#taskRefs img");
    assert.match(await page.innerText("#taskRefs"),/example.org/);
    assert.match(await page.inputValue("#taskPrompt"),/반드시 테스트하기/);
    await page.click("#closeCloud");
    await page.click("#send");
    await page.waitForSelector(".job.on");
    await page.getByText("완료",{exact:true}).first().waitFor();
    assert.equal(calls[0].reasoning.effort,"high");
    assert(calls[0].input.at(-1).content.some(c=>c.type==="input_image" && c.image_url.startsWith("data:image/")));
    assert.equal(await page.locator("#context img").count(),0);
    assert.equal(calls[0].model,"gpt-6.1-terra");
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
    assert.equal(calls[1].reasoning.effort,"high");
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
    assert.equal(await page.locator(".job.on .nm").textContent(),"image.png");
    await page.getByRole("heading",{name:"image.png"}).waitFor();
    await page.click("#showSide");
    await page.click(".jmore");
    await page.click('[data-a="move"]');
    await page.waitForSelector("body[data-studio=video] .job.on",{state:"attached"});
    assert.equal(await page.locator(".job").count(),2);
    await page.setViewportSize({width:1366,height:768});
    await page.click('[data-room="code"]');
    await page.waitForSelector(".start");
    await page.setInputFiles("#filePick",[
      {name:"index.html",mimeType:"text/html",buffer:Buffer.from('<h1>Hello</h1><script src="game.js"></script>')},
      {name:"game.js",mimeType:"text/javascript",buffer:Buffer.from('localStorage.setItem("score","1");document.body.append(document.createElement("canvas"))')}
    ]);
    await page.waitForSelector(".pvframe");
    await page.frameLocator(".pvframe").locator("canvas").waitFor({timeout:3500});
    const report=await page.evaluate(async()=>{
      const {CORE_TOOLS}=await import("/tools.js");
      return CORE_TOOLS.find(t=>t.name==="check_page").run({path:"index.html"},{job:document.querySelector(".job.on").dataset.id});
    });
    assert.equal(report.text_chars,5);
    await page.fill("#input","인사 바꿔줘");
    await page.click("#send");
    await page.waitForFunction(()=>document.querySelectorAll(".audit").length>=2,null,{timeout:25000}).catch(async e=>{console.log(await page.locator("#feed").innerText());throw e;});

    assert.equal(await page.locator(".audit b").last().textContent(),"자동 수정 후 재검사 통과");
    await page.waitForSelector("#send:not(.stop)");
    await page.click('[data-tab="changes"]');
    await page.locator(".change summary").first().click();
    assert.equal(await page.locator(".change .del").count()>=1,true);
    assert.equal(calls.filter(c=>c.text?.format?.name==="mudex_repair").length,1);
    assert((await page.locator("#foot").textContent()).includes("$0.0600"));
    assert(errors.includes("sample failure"));
    await shot("mudex-versions");
    page.on("dialog",d=>d.accept());
    await page.locator("[data-restore]").first().click();
    await page.waitForFunction(()=>document.querySelectorAll("[data-restore]").length>=3);
    await page.locator(".change summary").nth(2).click();
    await page.locator("[data-restore]").nth(2).click();
    await page.waitForFunction(()=>document.querySelectorAll("[data-restore]").length>=4);
    await page.click('[data-tab="preview"]');
    await page.frameLocator(".pvframe").getByText("Hello",{exact:true}).waitFor();
    await page.click("#cloudNew");
    await page.selectOption("#source","local");
    await page.fill("#taskPrompt","제목 변경");
    await page.locator("#pickFiles label").filter({hasText:"index.html"}).locator("input").check();
    await page.click("#submitTask");
    await page.waitForFunction(()=>document.querySelectorAll(".remoteJob").length===3);
    await page.locator(".remoteJob").first().click();
    await page.locator('[aria-label="game.js 선택"]').uncheck();
    await page.click("#testSelection");
    await page.waitForSelector("[data-screen]");
    assert.match(await page.innerText("#verifyTask"),/불러오기 실패 · game.js/);
    assert.equal(await page.locator('[data-screen][data-ok="true"]').count(),0);
    await page.click('[data-page="tasks"]');
    await page.locator(".remoteJob").first().click();
    await page.waitForSelector("[data-screen]");
    assert(!await page.locator('[aria-label="game.js 선택"]').isChecked());
    await page.click("#applyFiles");
    await page.frameLocator(".pvframe").getByText("Cloud",{exact:true}).waitFor();
    await page.frameLocator(".pvframe").locator("canvas").waitFor();
    const [popup]=await Promise.all([page.context().waitForEvent("page"),page.click(".pvbar a")]);
    await popup.frameLocator("iframe").locator("canvas").waitFor({timeout:6000});
    await popup.close();
    await page.click("#newJob");
    await page.fill(".modal input","호환 확인");
    await page.click(".modal .pri");
    await page.getByRole("heading",{name:"호환 확인"}).waitFor();
    const sample='<script>const Phaser={Scene:class{}};class Scene extends Phaser.Scene{update(){this.items={children:{},getChildren:()=>[1]};this.items.children.iterate(x=>document.body.innerText="Running")}};onload=()=>new Scene().update()</script>';
    await page.setInputFiles("#filePick",{name:"sample.html",mimeType:"text/html",buffer:Buffer.from(sample)});
    await page.getByText("Phaser 호환 수정 · 무료",{exact:true}).click();
    await page.frameLocator(".pvframe").getByText("Running",{exact:true}).waitFor();
    assert(errors.includes("this.items.children.iterate is not a function"));
    await page.reload();
    await page.waitForSelector("#model");
    if (process.argv[4]) {
      await page.click('[data-room="video"]');
      await page.getByRole("heading",{name:"image.png"}).waitFor();
      await page.setInputFiles("#filePick",process.argv[4]);
      await page.waitForSelector("#pv");
      await page.click('[data-tab="review"]');
      await page.waitForFunction(()=>document.querySelector("#reviewClip")?.readyState >= 2);
      await page.click("#stepForward");
      await page.click("#markTime");
      assert.match(await page.inputValue("#input"),/0\.125초/);
      await shot("mudex-review");
    }
    await page.route("**/v1/responses", r=>r.fulfill({status:401,json:{error:{message:"Your API key has expired. Create a new API key to continue."}}}));
    await page.fill("#input","만료 안내 확인");
    await page.click("#send");
    await page.locator(".errcard").filter({hasText:"서버의 API 키가 만료"}).first().waitFor();
    const visitor=await browser.newPage({viewport:{width:1366,height:830}});
    await visitor.goto(page.url());
    await visitor.waitForSelector("#entry");
    await visitor.screenshot({path:path.join(require("os").tmpdir(),"mudex-entry.png")});
    await visitor.close();
    assert.deepEqual(errors.filter(e=>e!=="sample failure" && e!=="this.items.children.iterate is not a function"),[]);
    console.log("studio checks passed");
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
