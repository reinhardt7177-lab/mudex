const assert=require("node:assert/strict");
const fs=require("node:fs"),http=require("node:http"),path=require("node:path");
const {chromium}=require(process.argv[2]);
const server=http.createServer((req,res)=>{
  const {pathname}=new URL(req.url,"http://localhost");
  const file=path.join(__dirname,"public",pathname==="/"?"index.html":pathname==="/admin"?"admin.html":pathname);
  if(!fs.existsSync(file))return res.writeHead(404).end();
  res.writeHead(200,{"Content-Type":({".html":"text/html",".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml"})[path.extname(file)]||"text/plain"});
  fs.createReadStream(file).pipe(res);
});

async function main(){
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const origin=process.env.MUDEX_CHECK_ORIGIN||"http://127.0.0.1:"+server.address().port;
  const browser=await chromium.launch({executablePath:process.argv[3]});
  try{
    const context=await browser.newContext({viewport:{width:1366,height:820}});
    context.setDefaultTimeout(8500);
    const errors=[];
    context.on("page",p=>p.on("pageerror",e=>errors.push(e.message)));
    const cohort={name:"교육 실습",id:"test",entry_code:"ABC123",open:true,trainees:0,spent:0,ends_at:new Date(Date.now()+3600000).toISOString()};
    await context.route("**/*",r=>{
      const req=r.request(),url=new URL(req.url());
      if(url.origin===origin)return r.continue();
      const headers={"access-control-allow-origin":"*","access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"*"};
      if(req.method()==="OPTIONS")return r.fulfill({headers,status:204});
      const ok=json=>r.fulfill({headers,json});
      if(url.pathname.endsWith("/status")){
        const code=req.headers().authorization?.slice(7);
        return ok(code==="MDX-DEMO"?{remaining_usd:48,budget_usd:50,cohort:null}:
          {cohort,trainee_name:code,spent_usd:code==="A"?1.23:0.45,remaining_usd:code==="A"?3.77:4.55,budget_usd:5});
      }
      if(url.pathname.endsWith("/join")){
        const b=req.postDataJSON();
        if(b.password!=="test-pwd-"+b.name||b.device_id)return r.fulfill({headers,status:403,json:{error:{message:"비밀번호 확인"}}});
        return ok({code:b.name,cohort,participant_id:"participant-"+b.name});
      }
      if(url.pathname.endsWith("/teacher/self-code"))return ok({code:"MDX-DEMO"});
      if(url.pathname.endsWith("/teacher/login"))return ok({ok:true});
      if(url.pathname.endsWith("/teacher/cohorts"))return ok({cohorts:[cohort]});
      if(url.pathname.endsWith("/teacher/cohorts/test"))return ok({cohort,trainees:[]});
      return r.abort();
    });
    const p=await context.newPage();
    await p.goto(origin+"/?code=MDX-DEMO");
    const logout=p.getByRole("button",{name:"로그아웃",exact:true});
    const manage=p.getByRole("link",{name:"연수 관리",exact:true});
    await manage.waitFor();
    await logout.waitFor();
    const shot=(page,name)=>page.screenshot({path:path.join(require("node:os").tmpdir(),"mudex-session-"+name+".png")});
    await shot(p,"desktop");
    const [admin]=await Promise.all([context.waitForEvent("page"),manage.click()]);
    await admin.fill("#pw","mock");
    await admin.click("#f button");
    await admin.getByRole("heading",{name:"연수 관리",exact:true}).waitFor();
    await admin.locator("#detail h2").waitFor();
    await admin.locator("#close").waitFor();
    await admin.setViewportSize({width:390,height:844});
    assert(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await shot(admin,"admin");
    const [studio]=await Promise.all([context.waitForEvent("page"),admin.click("#useMudex")]);
    await studio.locator(".accountActions a").waitFor();
    assert.equal(await studio.evaluate(()=>sessionStorage.getItem("mudex.teacher")),null);
    assert.equal(new URL(studio.url()).search,"");
    await studio.close();
    await admin.click("#lock");
    await admin.waitForSelector("#pw");
    assert(await logout.isVisible());
    await admin.fill("#pw","mock");
    await admin.click("#f button");
    await admin.locator("#detail h2").waitFor();
    await p.click('[data-room="video"]');
    await p.setViewportSize({width:390,height:844});
    await p.click("#showSide");
    await manage.waitFor();
    await shot(p,"mobile");
    const other=await context.newPage();
    await other.goto(origin+"/");
    await other.locator("#logout").waitFor();
    await p.evaluate(()=>{
      sessionStorage.setItem("mudex.mcp.demo.token","only-for-test");
      localStorage.setItem("mudex.room.sample","code");
    });
    p.once("dialog",d=>d.dismiss());
    await logout.click();
    assert(await manage.isVisible());
    p.once("dialog",d=>d.accept());
    await logout.click();
    await Promise.all([p.waitForSelector("#entry"),other.waitForSelector("#entry"),admin.waitForSelector("#pw")]);
    assert.equal(await admin.evaluate(()=>sessionStorage.getItem("mudex.teacher")),null);
    assert(await p.evaluate(()=>!sessionStorage.getItem("mudex.mcp.demo.token")&&!JSON.parse(localStorage.getItem("mudex.settings")).code&&localStorage.getItem("mudex.room.sample")==="code"));
    const signIn=async (name,password="test-pwd-"+name)=>{
      await p.fill("#eCode","ABC123");await p.fill("#eName",name);
      assert.equal(await p.locator("#ePassword").count(),1,"Participant password is required");
      await p.fill("#ePassword",password);
      await p.click("#entryForm button");
      if(password!=="test-pwd-"+name){await p.getByText("비밀번호 확인",{exact:true}).waitFor();return;}
      await p.waitForSelector("#logout",{state:"attached"});
    };
    await shot(p,"entry");
    await signIn("A");
    await p.click("#showSide");
    await logout.waitFor();
    assert.equal(await manage.count(),0);
    p.once("dialog",d=>d.accept());
    await logout.click();
    await p.waitForSelector("#entry");
    assert.equal(await p.inputValue("#eName"),"");
    assert.equal(await p.inputValue("#eCode"),"");
    await p.setViewportSize({width:1366,height:820});
    await signIn("A","incorrect");
    assert.equal(await p.locator(".job").count(),0);
    await signIn("A");
    const seed=async owner=>p.evaluate(async owner=>{
      const {Workspace}=await import("/opfs.js");
      const project=new Workspace("shared-name");
      await project.write("sample.txt",owner+"-file");
      const raw=await (await project.fileHandle("sample.txt")).getFile();
      if((await raw.text())===owner+"-file")throw Error("Unencrypted project content");
      const {saveSource}=await import("/task-sources.js");
      await saveSource("shared-task",{owner});
      await project.write(".mudex/events.jsonl",JSON.stringify({type:"user",text:owner+"-private-message"})+"\n");
    },owner);
    const signOut=async()=>{
      p.once("dialog",d=>d.accept());await logout.click();
      await p.waitForSelector("#entry");
      assert.equal(await p.locator(".job").count(),0);
    };
    const check=async owner=>{
      await p.reload();
      await p.locator('.job[data-id="shared-name"]').click();
      await p.getByText(owner+"-private-message",{exact:true}).waitFor();
      assert.equal(await p.evaluate(async()=>new (await import("/opfs.js")).Workspace("shared-name").readText("sample.txt")),owner+"-file");
      await p.locator("#conn").getByText(owner==="A"?/1[.]23/:/0[.]45/).first().waitFor();
      assert(!await p.evaluate(()=>JSON.stringify(localStorage).includes("test-pwd-")));
    };
    await seed("A");await check("A");
    const oldURL=await p.evaluate(async()=>{
      const {mediaRoot}=await import("/account.js");
      const url=mediaRoot+"/f/shared-name/sample.txt";
      if(await (await fetch(url)).text()!=="A-file")throw Error("Media must be readable to owner");
      return url;
    });
    await signOut();await signIn("B");
    assert.equal(await p.locator(".job").count(),0);
    assert.equal(await p.evaluate(async()=>(await fetch("/api/jobs/shared-name")).status),404);
    assert.equal(await p.evaluate(async()=>(await import("/task-sources.js")).readSource("shared-task")),null);
    await seed("B");await check("B");
    assert.equal(await p.evaluate(async url=>(await fetch(url)).status,oldURL),404);
    assert.equal(await p.evaluate(async()=>(await fetch("/f/shared-name/sample.txt")).status),404);
    await signOut();await signIn("A");await check("A");
    assert.deepEqual(await p.evaluate(async()=>(await import("/task-sources.js")).readSource("shared-task")),{owner:"A"});
    await signOut();
    await admin.fill("#pw","mock");
    await admin.click("#f button");
    await admin.waitForSelector("#adminLogout");
    admin.once("dialog",d=>d.accept());
    await admin.click("#adminLogout");
    await admin.waitForSelector("#pw");
    assert.equal(await admin.evaluate(()=>sessionStorage.getItem("mudex.teacher")),null);
    assert.deepEqual(errors,[]);
    console.log("Teacher controls, logout, learner isolation, protected media, cloud sources, individual costs and re-entry passed");
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());