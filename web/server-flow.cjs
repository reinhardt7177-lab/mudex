const assert=require("node:assert/strict");
const path=require("node:path");
module.exports=async(page,agent,key,prepare)=>{
  if(await page.isVisible("#cancelBuild"))await page.click("#reloadSpace");
  await page.waitForSelector("#startServer",{state:"attached"});
  if(!await page.isVisible("#startServer"))await page.click(".projectEnv summary");
  await page.click("#startServer",{timeout:3000});
  await page.waitForSelector("#cancelBuild");
  const api=agent();
  assert.equal((await (await api()).json()).server,true);
  assert.equal((await api({ready:true})).status,200);
  await page.click("#reloadSpace");
  await page.waitForSelector("#openServer");
  assert(!await page.isVisible("#privateSpace"));
  assert(await page.locator(".serverLive #cancelBuild").isVisible());
  const address=await page.getAttribute("#openServer","href");
  assert(!address.includes(key)&&address.includes("#server/"));
  const shot=name=>page.screenshot({path:path.join(require("os").tmpdir(),"mudex-server-"+name+".png")});
  await shot("desktop");
  await page.setViewportSize({width:390,height:844});
  assert(await page.locator(".spacePanel .cloudBody").evaluate(el=>el.scrollWidth<=el.clientWidth));
  await shot("mobile");
  const clock=page.locator(".serverLive small");
  const before=await clock.innerText();
  assert(!before.includes("0분 00초 남음"));
  await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async()=>{}}}));
  await page.click("#copyServer");
  await page.waitForFunction(old=>document.querySelector(".serverLive small")?.innerText!==old,before,{timeout:3200});
  assert(await page.locator("#copyServer").evaluate(el=>el===document.activeElement));
  await page.evaluate(()=>{delete navigator.clipboard;});
  let submitted=0;
  await page.route("**/space/account",async route=>{
    if(route.request().postDataJSON().path==="/api/test"){
      submitted++;
      await new Promise(resolve=>setTimeout(resolve,4300));
    }
    await route.fallback();
  });
  const send=async(path,type,body)=>{
    // A four-second poll may end before the browser's request reaches the vault.
    let job;
    for(let i=0;i<3&&!job;i++){
      const poll=await api({poll:true});
      assert.equal(poll.status,200);
      const message=await poll.json();
      assert(!message.stop);
      job=message.job;
    }
    assert.equal(job?.path,path);
    assert.equal((await api({reply:{id:job.id,status:200,type,body}})).status,200);
    return job;
  };
  const html='<h1>Lab</h1><button onclick="test(this)">Run</button><script>async function test(button){button.textContent="Sending";let r=await fetch("/api/test",{method:"POST",body:"demo"});document.body.append((await r.json()).answer)}</script>';
  const open=async(p,keyboard=false)=>{
    await send("/","text/html",html);
    await p.waitForSelector(".spacePanel[open]:not([aria-busy]) .cloudBody:not([inert]) #privateFrame");
    const frame=p.frameLocator("#privateFrame");
    const run=frame.getByRole("button",{name:"Run",exact:true});
    await run.waitFor();
    // The resized modal and its sandbox are composited separately in headless Chrome.
    await p.bringToFront();
    await run.evaluate(async button=>{
      await document.fonts.ready;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      if(button.disabled)throw Error("Disabled preview control");
    });
    if(!keyboard){
      await run.hover();
      await frame.locator("button:hover").waitFor();
    }
    // Confirm the app sent its request before asking the independent runner to collect it.
    const sent=p.waitForRequest(req=>req.url().endsWith("/space/account")&&req.method()==="POST"&&req.postDataJSON().path==="/api/test");
    await Promise.all([sent,keyboard?run.press("Enter"):run.click(),
      frame.getByText("Sending",{exact:true}).waitFor({timeout:3500})]);
    const job=await send("/api/test","application/json",'{"answer":"API connected"}');
    assert.equal(job.body,"demo");
    await frame.getByText("API connected").waitFor();
  };
  await page.click("#openServer");
  await open(page);
  assert.equal(submitted,1,"Do not retry an app POST");
  const frame=page.frameLocator("#privateFrame");
  let statusCalls=0;
  await page.route("**/space/account",async route=>{
    if(route.request().postDataJSON().action==="serverStatus"&&++statusCalls===1)
      return route.fulfill({status:503,json:{error:"temporary test outage"}});
    await route.fallback();
  });
  await page.getByText(/연결을 다시 확인/).waitFor({timeout:8500});
  await frame.getByText("API connected").waitFor({timeout:6000});
  assert(statusCalls>=2);
  assert.equal(submitted,1);
  const external=await page.context().browser().newPage();
  external.setDefaultTimeout(8000);
  await external.route("https://mumu-visit-counter.**",r=>r.abort());
  await prepare(external,address);
  await external.fill("#accountKey",key,{timeout:4000});
  await external.click("#loginAccount");
  await open(external,true);
  // A full reload must drop the personal key but keep the owner-only route.
  await external.reload();
  await external.fill("#accountKey",key);
  await external.click("#loginAccount");
  await open(external);
  await page.click("#stopServer");
  await page.waitForSelector("#cancelBuild");
  assert((await (await api({poll:true})).json()).stop);
  await api({closed:true});
  await external.waitForSelector("#privateFrame",{state:"detached",timeout:10000});
  await external.close();
  await page.setViewportSize({width:1440,height:900});
  console.log("Desktop, phone, owner URL, API bridge and remote stop passed");
};
