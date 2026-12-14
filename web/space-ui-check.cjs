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
    const {WorkspaceVault,spaceRequest}=await import("./src/space.js");
    const {DatabaseSync}=require("node:sqlite");
    const vaults=new Map();
    const env={VAULT:{idFromName:k=>k,get:k=>{
      if(!vaults.has(k)){
        const db=new DatabaseSync(":memory:");
        const store={setAlarm:async()=>{},sql:{exec:(q,...args)=>db.prepare(q).all(...args)},transactionSync:cb=>cb()};
        vaults.set(k,new WorkspaceVault({storage:store},env));
      }
      return vaults.get(k);
    }}};
    const {CloudJob}=await import("./src/cloud.js");
    const jobs=new Map();
    env.TASKS={idFromName:k=>k,get:k=>{
      if(!jobs.has(k)){
        const m=new Map();
        jobs.set(k,new CloudJob({storage:{get:k=>m.get(k),put:(k,v)=>m.set(k,v),deleteAll:()=>m.clear(),setAlarm:()=>{},deleteAlarm:()=>{}}}));
      }
      return jobs.get(k);
    }};
    global.fetch=async (url,opts)=>{
      if(url.endsWith("/status"))return Response.json({models:["gpt-6.1-terra"]});
      calls.push(JSON.parse(opts.body));
      if(calls.at(-1).input.includes("검사 실패 수정")){
        const files=[{path:"main.js",content:"document.body.append('Fixed')"}];
        return Response.json({output:[{content:[{type:"output_text",text:JSON.stringify({summary:"Repair complete",files})}]}]});
      }
      if(calls.at(-1).input.includes("Follow PR")){
        const files=[{path:"main.js",content:"second"},{path:"color.css",content:"body{color:red}"}];
        return Response.json({output:[{content:[{type:"output_text",text:JSON.stringify({summary:"Follow-up",files})}]}]});
      }
      return Response.json({mudex:{cost_usd:0.015},output:[{content:[{type:"output_text",text:JSON.stringify({summary:"Synced result",files:[{path:"main.js",content:"document.body.append('Updated');document.body.style.minWidth='490px'"}]})}]}]});
    };
    const prod="https://mudex.mumuworld.com";
    const base=process.env.MUDEX_SITE||("http://127.0.0.1:"+server.address().port);
    async function prepare(p){
      p.on("dialog",d=>d.accept());
      await p.route("**/status",r=>r.fulfill({json:{models:["gpt-6.1-terra"],remaining_usd:5,budget_usd:5}}));
      await p.route("**/space/account",async r=>{
        const req=r.request();
        const response=await spaceRequest(new Request(prod+"/space/account",{method:"POST",headers:{...req.headers(),origin:prod},body:req.postData()}),env);
        return r.fulfill({status:response.status,json:await response.json()});
      });
      await p.addInitScript(()=>{if(window===top)localStorage.setItem("mudex.settings",JSON.stringify({code:"test"}));});
      await p.goto(base);
      await p.waitForSelector(".start");
    }
    await prepare(page);
    const upload=(name,data)=>({name,mimeType:"text/plain",buffer:Buffer.from(data)});
    await page.setInputFiles("#filePick",[upload("index.html",'<h1>Shared quiz</h1><button onclick="this.textContent=123">Play</button><script type="module" src="./main.js"></script>'),upload("main.js",'localStorage.setItem("level","1");document.body.append("Score saved")')]);
    await page.frameLocator(".pvframe").getByText("Shared quiz").waitFor();
    await page.click("#openSpace",{timeout:3000});
    await page.fill("#accountName","Quiz author");
    await page.click("#createAccount");
    const key=await page.inputValue("#issuedKey");
    assert.equal(key.length,64);
    assert(!JSON.stringify(await page.evaluate(()=>({...localStorage}))).includes(key));
    await page.click("#keySaved");
    await page.click("#pushSpace");
    await page.click("#privateSpace",{timeout:3000});
    await page.frameLocator("#privateFrame").getByText("Score saved").waitFor({timeout:3500});
    assert.equal(await page.locator("#previewLink").count(),0);
    await page.click("#endPrivate");
    await page.click("#makePreview");
    const preview=await page.locator("#previewLink").getAttribute("href");
    await page.click("#releaseSpace");
    const url=await page.locator("#liveLink").getAttribute("href");
    assert.notEqual(preview,url);
    assert.match(await (await spaceRequest(new Request(url),env)).text(),/Shared quiz/);
    const external=await browser.newPage();
    await external.route("**/*",async r=>{
      const response=await spaceRequest(new Request(r.request().url()),env);
      await r.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
    });
    await external.goto(url);
    await external.getByText("Score saved").waitFor({timeout:3000});
    await external.close();
    await page.screenshot({path:path.join(require("os").tmpdir(),"mudex-space.png")});
    await page.click("#closeSpace");
    await page.click("#cloudNew");
    await page.fill("#taskPrompt","Personal quiz edit");
    for(const box of await page.locator("#pickFiles input[type=checkbox]").all())await box.check();
    await page.click("#submitTask");
    await page.waitForSelector("[data-task]");
    assert(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes("Personal quiz edit"));
    await [...jobs.values()][0].alarm();
    await page.click("#closeCloud");
    const second=await browser.newPage({viewport:{width:390,height:844}});
    second.setDefaultTimeout(11000);
    await prepare(second);
    await second.click("#showSide");await second.click("#openSpace");
    await second.fill("#accountKey",key);await second.click("#loginAccount");
    await second.click("#accountTasks");
    await second.locator("[data-task]").first().click();
    await second.getByText("Synced result",{exact:true}).waitFor();
    assert.equal(await second.locator("#applyFiles").count(),0);
    await second.waitForSelector("#testSelection",{timeout:2500});
    await second.click("#trialFlow summary");
    await second.fill("#trialSteps","Play -> 123");
    await second.click("#testSelection");
    await second.waitForSelector('[data-screen="390"][data-ok="false"]');
    assert.equal(await second.locator('[data-screen="1280"][data-ok="true"]').count(),1);
    await second.screenshot({path:path.join(require("os").tmpdir(),"mudex-verify-mobile.png")});
    await second.click('[data-screen="390"]');
    await second.frameLocator("#trialFrame").getByText("Updated",{exact:false}).first().waitFor();
    await second.click("#exitTrial");
    await second.click("#repairOptions summary");
    await second.locator("#repairOptions").scrollIntoViewIfNeeded();
    assert(await second.locator(".cloudPanel[open] .cloudBody").evaluate(el=>el.scrollWidth<=el.clientWidth));
    await second.screenshot({path:path.join(require("os").tmpdir(),"mudex-repair-mobile.png")});
    await second.click("#trialFix");
    assert.match(await second.inputValue("#followText"),/390px/);
    await second.locator("[data-pick]").first().uncheck();
    await second.getByText("재검사 필요",{exact:true}).waitFor();
    assert.equal(await second.locator("[data-screen]").count(),0);
    await second.click("#testSelection");
    await second.waitForSelector('[data-screen="390"][data-ok="true"]');
    await second.locator("[data-pick]").first().check();
    if(!await second.locator("#followText").isVisible())await second.click("#continueTask");
    await second.fill("#followText","Next device");
    await second.click("#sendFollow");
    await second.waitForFunction(()=>document.querySelectorAll("[data-task]").length===2);
    await [...jobs.values()][1].alarm();
    assert(calls[1].input.includes("Updated"));
    await second.locator("[data-task]").first().click();
    await second.getByText("Synced result",{exact:true}).waitFor();
    await second.screenshot({path:path.join(require("os").tmpdir(),"mudex-personal.png")});
    await page.click("#openCloud");
    await page.locator("[data-task]").first().click();
    await page.getByText("Next device",{exact:true}).waitFor();
    await second.click("#deleteTask");
    await second.waitForFunction(()=>document.querySelectorAll("[data-task]").length===1);
    await page.click('[data-page="tasks"]');
    await page.waitForFunction(()=>document.querySelectorAll("[data-task]").length===1,{},{timeout:3000});
    await page.locator("[data-task]").first().click();
    await page.waitForSelector('[data-screen="390"][data-ok="true"]');
    assert(!await page.locator("[data-pick]").first().isChecked());
    await page.click('[data-page="tasks"]');
    await page.click("#changeScope");
    assert.equal(await page.locator("[data-task]").count(),0);
    await page.click("#changeScope");
    await page.waitForSelector("[data-task]");
    await page.click("#closeCloud");
    await second.click("#closeCloud");
    await second.click("#showSide");
    await second.click("#openSpace");
    await second.click("[data-space-id]");
    await second.screenshot({path:path.join(require("os").tmpdir(),"mudex-space-phone.png")});
    await second.click("#pullSpace");
    await second.click("#showPanel");
    await second.frameLocator(".pvframe").getByText("Shared quiz").waitFor();
    await page.click("#openSpace");
    await page.click("[data-space-id]");
    await page.click("#stopSpace");
    await page.waitForSelector("#liveLink",{state:"detached"});
    assert.equal((await spaceRequest(new Request(url),env)).status,404);
    await page.click("#spaceBack");
    await page.click("#spaceLogout");
    await page.click("#closeSpace");
    await page.click("#openCloud");
    await page.getByText("개인 키 로그인",{exact:true}).waitFor();
    assert.equal(await page.locator("[data-task]").count(),0);
    await page.click("#closeCloud");
    const projectData={action:"save",name:"Quiz Lab",files:[{path:"package.json",data:btoa('{"scripts":{"test":"node check.cjs"}}')}]};
    const saved=await spaceRequest(new Request(prod+"/space/account",{method:"POST",headers:{origin:prod,Authorization:"Bearer test","X-Mudex-Key":key},body:JSON.stringify(projectData)}),env);
    const {project:lab}=await saved.json();
    let agent;
    await page.route("https://api.github.com/**",async route=>{
      const req=route.request();
      if(req.method()==="OPTIONS")return route.fulfill({status:204});
      if(req.url().endsWith("/org/runner"))return route.fulfill({json:{private:true,default_branch:"main"}});
      if(req.method()==="GET")return route.fulfill({status:404});
      assert(req.url().includes("mudex-run-v2.yml"));
      if(req.method()==="POST"){
        const {endpoint,ticket}=req.postDataJSON().inputs;
        agent=data=>spaceRequest(new Request(endpoint,{method:data?"POST":"GET",headers:{Authorization:"Bearer "+ticket},body:data&&JSON.stringify(data)}),env);
      }
      return route.fulfill({status:204});
    });
    await page.click("#openSpace");
    await page.fill("#accountKey",key);await page.click("#loginAccount");
    const labButton='[data-space-id="'+lab.id+'"]';
    await page.click(labButton);
    await page.waitForSelector("#runState",{timeout:2400});
    assert(await page.isDisabled("#privateSpace"));
    await page.fill("#buildRepo","org/runner");
    await page.fill("#buildToken","example-only");
    await page.click("#buildSpace");
    await page.waitForSelector("#cancelBuild",{timeout:4000});
    assert.equal((await agent()).status,200);
    assert.equal((await agent({stage:"test"})).status,200);
    await page.click("#reloadSpace");
    await page.getByText("테스트 중",{exact:true}).waitFor();
    await page.screenshot({path:path.join(require("os").tmpdir(),"mudex-running.png")});
    await page.click("#cancelBuild");
    await page.getByText("중지 중",{exact:true}).waitFor();
    assert((await (await agent({heartbeat:true})).json()).stop);
    await agent({error:true});
    await page.click("#reloadSpace");await page.getByText("중지됨",{exact:true}).waitFor();
    await page.click("#buildSpace");
    await page.waitForSelector("#cancelBuild");
    await agent();
    await agent({stage:"test"});
    await agent({stage:"build",tests:"passed"});
    assert.equal((await agent({files:[{path:"index.html",data:btoa('<h1>Private build</h1>')}]})).status,200);
    await second.click("#maxBtn");
    await second.click("#showSide");await second.click("#openSpace");await second.click(labButton);
    await second.getByText("실행 완료",{exact:true}).waitFor();
    assert.match(await second.innerText("#runUsage"),/8/);
    assert.equal(await second.locator("#previewLink").count(),0);
    assert(await second.locator(".spacePanel .cloudBody").evaluate(el=>el.scrollWidth<=el.clientWidth));
    await second.screenshot({path:path.join(require("os").tmpdir(),"mudex-executed.png")});
    await second.click("#privateSpace");
    await second.frameLocator("#privateFrame").getByText("Private build").waitFor();
    await page.click("#closeSpace");
    const taskId=crypto.randomUUID();
    const req=await spaceRequest(new Request(prod+"/space/account",{method:"POST",headers:{origin:prod,Authorization:"Bearer test","X-Mudex-Key":key},
      body:JSON.stringify({action:"taskSubmit",id:taskId,input:{prompt:"Verify Vite",model:"gpt-6.1-terra",files:[{path:"package.json",content:'{"dependencies":{"vite":"7"}}'}]}})}),env);
    assert.equal(req.status,200);
    await [...jobs.values()][2].alarm();
    await page.click("#openCloud");await page.locator("[data-task]").first().click();
    await page.waitForSelector("#testSelection");
    const previous=agent;
    await page.click("#testSelection");
    await page.waitForSelector("#stopTrial");
    assert.notEqual(previous,agent);
    const submitted=await (await agent()).json();
    assert.equal(submitted.files.length,2);
    await agent({stage:"build",tests:"skipped"});
    await agent({files:[{path:"index.html",data:btoa("<h1>Built in task</h1><canvas></canvas>")}]});
    await page.waitForSelector('[data-screen="1280"][data-ok="true"]');
    assert.match(await page.innerText("#verifyTask"),/테스트 생략/);
    assert.match(await page.innerText("#verifyTask"),/게임 조작 미검사/);
    await page.screenshot({path:path.join(require("os").tmpdir(),"mudex-verify-pc.png")});
    await page.click('[data-screen="1280"]');
    await page.frameLocator("#trialFrame").getByText("Built in task").waitFor();
    await page.click("#exitTrial");
    const blank=await page.evaluate(async()=>{
      const {checkDocument,privateDocument}=await import("/preview.js");
      const html=await privateDocument([{path:"index.html",data:btoa("<canvas></canvas>")}]);
      return (await checkDocument(html,[],{strict:true,seconds:0.6})).screens.map(s=>s.ok);
    });
    assert.deepEqual(blank,[false,false]);
    await page.route("**/cloud/*",r=>r.fulfill({json:r.request().method()==="POST"?{state:"queued"}:{
      state:"done",summary:"Legacy",files:[{path:"package.json",content:"{}"}]
    }}));
    await page.click('[data-page="tasks"]');
    await page.click("#changeScope");
    await page.click("#another");
    await page.selectOption("#source","none");
    await page.fill("#taskPrompt","Legacy build");
    await page.click("#submitTask");
    await page.locator("[data-task]").first().click();
    await page.getByText("개인 검사 사본 만들기",{exact:true}).click();
    await page.getByText("격리 실행 및 검사",{exact:true}).waitFor();
    assert.match(await page.innerText(".cloudPanel[open]"),/비공개 검사 사본/);
    assert.equal(calls.length,3);
    const finishNext=async()=>{
      const job=[...jobs.values()].find(job=>job.db.get("job")?.state==="queued");
      assert(job);await job.alarm();
    };
    await page.click('[data-page="tasks"]');
    await page.locator("[data-task]").filter({hasText:"Personal quiz edit"}).first().click();
    await page.waitForSelector('[data-screen="390"][data-ok="true"]');
    await page.locator("[data-pick]").first().check();
    await page.click("#testSelection");
    await page.waitForSelector('[data-screen="390"][data-ok="false"]');
    await page.click("#repairOptions summary");
    await page.locator("#repairOptions label").filter({hasText:"index.html"}).locator("input").uncheck();
    await page.screenshot({path:path.join(require("os").tmpdir(),"mudex-repair.png")});
    await page.click("#repairOnce");
    await page.waitForSelector("#parentTask");
    await finishNext();
    await page.waitForSelector('[data-screen="390"][data-ok="true"]');
    assert.equal(await page.inputValue("#trialSteps"),"Play → 123");
    assert.match(await page.innerText("#verifyTask"),/두 화면 통과/);
    assert.deepEqual(JSON.parse(calls.at(-1).input).files.map(f=>f.path),["main.js"]);
    assert.equal(calls.length,4);
    await page.click("#parentTask");
    await page.click("#openRepair");
    await page.waitForSelector('[data-screen="390"][data-ok="true"]');
    assert.equal(calls.length,4);
    // Fail the isolated test twice. A rebuild requires a separate gesture, and failure never requeues the model.
    const retryId=crypto.randomUUID();
    const sample={action:"taskCopy",id:retryId,title:"Failed test",files:[{path:"package.json",content:'{"scripts":{"test":"node main.test.js"}}'},
      {path:"main.test.js",content:"check()"},{path:"main.js",content:"function check(){}"}]};
    const copied=await spaceRequest(new Request(prod+"/space/account",{method:"POST",headers:{origin:prod,Authorization:"Bearer test","X-Mudex-Key":key},body:JSON.stringify(sample)}),env);
    assert.equal(copied.status,200);
    await page.click('[data-page="tasks"]');
    await page.locator("[data-task]").filter({hasText:"Failed test"}).first().click();
    await page.waitForSelector("#testSelection");
    await page.click("#trialFlow summary");await page.fill("#trialSteps","Play -> Done");
    const failTest=async()=>{
      await page.click("#testSelection");
      await page.waitForSelector("#stopTrial");
      const inputs=await (await agent()).json();
      assert.equal(inputs.files.length,3);
      assert.equal((await agent({stage:"test"})).status,200);
      assert.equal((await agent({error:true})).status,200);
      await page.click("#pollTrial");
      await page.getByText("실행 실패",{exact:true}).waitFor();
    };
    await failTest();
    const failedRun=agent;
    await page.click("#repairOptions summary");
    assert.match(await page.innerText("#repairOptions"),/테스트 실패/);
    await page.click("#repairOnce");
    await page.waitForSelector("#parentTask");
    await finishNext();
    await page.getByText("재빌드 및 재검사",{exact:true}).waitFor();
    assert.equal(agent,failedRun);
    assert.equal(await page.inputValue("#trialSteps"),"Play → Done");
    await failTest();
    assert.match(await page.innerText("#repairPanel"),/자동 수정을 종료/);
    assert.equal(await page.locator("#repairOnce").count(),0);
    assert.equal(calls.length,5);
    // Browser-only source snapshots retain the original when a proposed change also fails.
    await page.click('[data-page="tasks"]');await page.click("#changeScope");
    const posts=[];
    await page.route("**/cloud/*",async r=>{
      if(r.request().method()==="POST"){
        posts.push({...r.request().postDataJSON(),url:r.request().url()});return r.fulfill({json:{state:"queued"}});
      }
      return r.fulfill({json:{state:"done",summary:"Browser",files:[{path:"index.html",content:"<h1 style='width:"+(r.request().url()===posts[0]?.url?490:450)+"px'>Too wide</h1>"}]}});
    });
    await page.click("#another");await page.selectOption("#source","none");
    await page.fill("#taskPrompt","Browser screen");await page.click("#submitTask");
    await page.locator("[data-task]").first().click();
    await page.click("#testSelection");
    await page.click("#repairOptions summary");
    await page.evaluate(()=>{const original=window.confirm;window.confirm=()=>{window.confirm=original;return false;};});
    await page.click("#repairOnce");
    assert.equal(posts.length,1);
    await page.click("#repairOnce");
    await page.getByText(/자동 수정을 종료/).waitFor();
    assert.equal(posts.length,2);
    assert.equal(posts[1].repair,true);
    assert.equal(await page.locator("#repairOnce").count(),0);
    await page.click("#parentTask");await page.waitForSelector("#openRepair");
    assert.match(await page.innerText("#trialBody"),/108px/);
    await page.click('[data-page="tasks"]');await page.click("#changeScope");
    await page.getByRole("button",{name:"브라우저 기록",exact:true}).waitFor();
    await require("./pull-flow.cjs")(page,finishNext);
    assert.deepEqual(errors,[]);
    console.log("Space UI private preview, cross-device history, deletion, logout, restore, isolated run cancellation and private build passed");
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
