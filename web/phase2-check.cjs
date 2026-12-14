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
    let release;
    const gate=new Promise(resolve=>{release=resolve});
    await page.route("**/v1/responses",async r=>{
      const input=r.request().postDataJSON();
      calls.push(input);
      const first=JSON.stringify(input.input).includes("slow-run");
      if(first)await gate;
      if(first&&!input.input.some(m=>m.type==="function_call_output")){
        return r.fulfill({json:{output:[{type:"function_call",name:"check_page",call_id:"probe",arguments:JSON.stringify({path:"index.html",steps})}]}});
      }
      return r.fulfill({json:{output:[{type:"message",content:[{type:"output_text",text:first?"first-done":"second-done"}]}]}});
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

    const upload=(name,html)=>({name,mimeType:"text/plain",buffer:Buffer.from(html)});
    const html=`<h1>Quiz</h1><button onclick="this.outerHTML='<button onclick=&quot;document.body.innerText=42&quot;>Finish</button>'">Start</button>`;
    await page.setInputFiles("#filePick",[upload("index.html",html),upload("AGENTS.md","PROJECT_GUIDE")]);
    await page.frameLocator(".pvframe").getByText("Start").waitFor();
    const probe=steps=>page.evaluate(async steps=>{
      const {CORE_TOOLS}=await import("/tools.js");
      return CORE_TOOLS.find(t=>t.name==="check_page").run({path:"index.html",steps},{job:document.querySelector(".job.on").dataset.id});
    },steps);
    const steps=[{button:"Start",expect:"Finish"},{button:"Finish",expect:"42"}];
    const report=await probe(steps);
    assert.deepEqual(report.screens.map(s=>s.width),[1280,390]);
    for(const s of report.screens)assert(s.ok && s.steps.length===2 && s.steps[1].passed);
    const failure=await probe([{button:"Missing",expect:"42"}]);
    assert(!failure.ok && failure.errors.some(e=>e.includes("Missing")));
    const mobile=await page.evaluate(async()=>{
      const {checkPage}=await import("/preview.js");
      const {Workspace}=await import("/opfs.js");
      const id=document.querySelector(".job.on").dataset.id;
      await new Workspace(id).write("wide.html",'<p style="width:600px">Wide</p><form><button>Submit</button></form>');
      return checkPage(id,"wide.html",0.5,[{button:"Submit",expect:"Done"}]);
    });
    assert.equal(mobile.screens[0].overflow,0);
    assert(mobile.screens[1].overflow>100);
    assert(mobile.screens.every(s=>!s.ok&&s.steps[0].problem.includes("양식")));
    await page.click('[data-tab="audit"]');
    await page.fill("#flowSteps","Start -> Finish\nFinish -> 42");
    await page.click("#testFlow");
    await page.waitForSelector(".screenResult[data-ok=true] + .screenResult[data-ok=true]");
    await shot("mudex-flow");
    await page.setViewportSize({width:390,height:844});
    await page.click("#showPanel");
    await page.waitForSelector(".screenResult");
    await shot("mudex-flow-mobile");
    await page.click("#maxBtn");
    await page.setViewportSize({width:1440,height:900});
    await page.click("#skills");
    await page.locator('[data-guide="AGENTS.md"]').click();
    await page.getByText("PROJECT_GUIDE",{exact:true}).waitFor();
    await page.click("#attachGuide");
    await page.fill("#input","slow-run");
    await page.click("#send");
    await page.waitForSelector("#send.stop");
    const first=await page.locator(".job.on").getAttribute("data-id");
    await page.click("#newJob");
    await page.fill(".modal input","second");
    await page.click(".modal .pri");
    await page.getByRole("heading",{name:"second"}).waitFor();
    await page.waitForSelector("#send:not(.stop)");
    await page.fill("#input","fast-run");
    await page.click("#send");
    await page.getByText("second-done",{exact:true}).waitFor();
    assert(JSON.stringify(calls[0].input).includes("PROJECT_GUIDE"));
    assert(!JSON.stringify(calls[1].input).includes("PROJECT_GUIDE"));
    assert.equal(await page.locator(".job .runBadge").count(),1);
    await shot("mudex-multi");
    release();
    await page.waitForSelector(".job .runBadge",{state:"detached"});
    await page.locator(".job").filter({hasText:first}).click();
    await page.getByText("first-done",{exact:true}).waitFor();
    assert(!(await page.locator("#feed").innerText()).includes("second-done"));
    const result=JSON.parse(calls.at(-1).input.find(i=>i.type==="function_call_output").output);
    assert(result.ok&&result.screens.every(s=>s.steps[1].passed));
    let review,moved=false;
    const sha="0123456789abc";
    await page.route("https://api.github.com/**",r=>{
      const u=new URL(r.request().url()),path=u.pathname;
      const pr={number:8,title:"Quiz",state:"open",head:{ref:"feature",sha},changed_files:2};
      const json=path.endsWith("/pulls")?[pr]:path.endsWith("/pulls/8")?pr:
        path.endsWith("/files")?[{filename:"index.html",patch:"-old\n+new"},{filename:".env",patch:"private"}]:
        path.endsWith("/actions/runs")?{workflow_runs:[{head_sha:sha,name:"Quiz test",status:"completed",conclusion:"success",id:7,event:"push"}]}:
        path.includes("/git/trees/")?{tree:[{path:".agents/skills/quiz/SKILL.md",mode:"100644",size:50,type:"blob",sha:"doc"},
          ...["src/Quiz.ts","src/Quiz.test.ts","src/AGENTS.md","other/Page.ts"].map(path=>({path,mode:"100644",size:50,type:"blob",sha:path}))]}:
        path.includes("/git/blobs/")?{content:Buffer.from("QUIZ_GUIDE").toString("base64")}:
        path.includes("/commits/")?{sha:moved?"bad":sha,commit:{tree:{sha:"tree"}}}:{default_branch:"main"};
      return r.fulfill({json});
    });
    await page.route("**/cloud/*",r=>{
      if(r.request().method()==="POST"){review=r.request().postDataJSON();return r.fulfill({json:{state:"queued"}});}
      return r.fulfill({json:{state:"done",summary:"Review ready",files:[],cost:0.012}});
    });
    page.on("dialog",d=>d.accept());
    await page.click("#cloudNew");
    await page.selectOption("#source","local");
    await page.fill("#taskPrompt","Local check");
    await page.locator("#pickFiles label").filter({hasText:"index.html"}).locator("input").check();
    const localGuide=page.locator('[data-guide="AGENTS.md"]');
    await localGuide.click();await page.click("#attachGuide");
    await localGuide.filter({hasText:"적용됨"}).waitFor();
    await page.evaluate(async()=>{
      const {Workspace}=await import("/opfs.js");
      await new Workspace(document.querySelector(".job.on").dataset.id).write("AGENTS.md","CHANGED");
    });
    await page.click("#submitTask");
    await page.getByText(/파일 또는 지침이 바뀌어/).waitFor();
    assert.equal(review,undefined);
    await page.click('[data-page="github"]');
    await page.fill("#repository","org/repo");
    await page.click("#connectGit");
    await page.getByText("자동 검사 · 통과",{exact:true}).waitFor();
    await page.click("#chooseSource");
    await page.fill("#taskPrompt","퀴즈 오류 수정 https://example.org/quiz");
    await page.click("#usePromptLinks");
    await page.locator('.refItems button').click();
    await page.fill("#taskPrompt","퀴즈 오류 수정");
    assert.match(await page.innerText("#pickFiles"),/관련 테스트/);
    assert.match(await page.innerText("#gitGuides"),/관련 폴더 지침/);
    const pick=page.locator("#pickFiles label").filter({hasText:"Quiz.ts"}).locator("input");
    const skill=page.locator('[data-guide=".agents/skills/quiz/SKILL.md"]');
    await skill.click();await page.click("#attachGuide");
    await skill.filter({hasText:"적용됨"}).waitFor();
    await pick.check();
    assert.match(await page.innerText("#cloudError"),/해제/);
    await skill.click();await page.click("#attachGuide");
    await skill.filter({hasText:"적용됨"}).waitFor();
    await page.evaluate(async()=>{
      const c=document.createElement("canvas");
      const png=await new Promise(resolve=>c.toBlob(resolve));
      const clip=new DataTransfer();
      clip.items.add(new File([png],"reference.png",{type:"image/png"}));
      document.querySelector("#taskPrompt").dispatchEvent(new ClipboardEvent("paste",{clipboardData:clip,bubbles:true,cancelable:true}));
    });
    await page.waitForSelector("#taskRefs img");
    await page.click("#addLink");
    await page.fill('#taskRefs input[type="url"]',"https://example.org/docs");
    await page.click("#keepLink");
    await page.setViewportSize({width:390,height:844});
    assert(await page.locator(".cloudPanel[open] .cloudBody").evaluate(el=>el.scrollWidth<=el.clientWidth));
    await shot("mudex-scope-mobile");
    await page.setViewportSize({width:1440,height:900});
    await shot("mudex-scope");
    moved=true;
    await page.click("#submitTask");
    await page.getByText(/저장소가 변경됐습니다/).waitFor();
    assert.equal(review,undefined);
    moved=false;
    await page.click("#submitTask");
    await page.waitForSelector(".remoteJob");
    assert.deepEqual(review.files.map(f=>f.path),["src/Quiz.ts"]);
    assert(review.prompt.includes("QUIZ_GUIDE"));
    assert.equal(review.urls[0],"https://example.org/docs");
    assert(review.images[0].startsWith("data:image/jpeg;"));
    await page.click('[data-page="github"]');
    await page.click("#reviews");
    await page.click("#readPatch");
    await page.check("[data-review]");
    assert.equal(await page.locator("[data-review]").count(),1);
    await page.locator(".commitChecks").last().getByText("자동 검사 · 통과").waitFor();
    await shot("mudex-review-pr");
    await page.click("#requestReview");
    await page.locator(".remoteJob").first().click();
    await page.getByText("Review ready",{exact:true}).waitFor();
    assert(review.review && review.files.length===1 && review.files[0].content.includes("+new"));
    assert.equal(await page.locator("#saveFiles,#createPull,#applyFiles").count(),0);
    assert.deepEqual(errors,[]);
    console.log("phase 2 checks passed");
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
