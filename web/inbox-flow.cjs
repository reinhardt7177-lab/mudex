const assert=require("node:assert/strict");
const path=require("node:path");
module.exports=async function checkInbox(page,finish){
  const repo="demo/watch",root="/repos/"+repo;
  let head="1".repeat(40),requests=0,claims=0;
  const posts=[];
  const pull=()=>({number:84,state:"open",draft:false,changed_files:2,head:{ref:"feat",sha:head,repo:{full_name:repo}}});
  await page.route("**/space/account",async r=>{
    const data=r.request().postDataJSON();
    if(data.action==="taskAuto"){
      assert.deepEqual(data.files.map(f=>f.path),["src/review.js"]);
      assert(!r.request().postData().includes("watch-test-token"));
      claims++;
    }
    await r.fallback();
  });
  await page.route("https://api.github.com/**",async r=>{
    const req=r.request(),url=new URL(req.url()),p=url.pathname.slice(root.length);
    if(!url.pathname.startsWith(root))return r.fallback();
    if(req.method()==="OPTIONS")return r.fulfill({status:204});
    const send=json=>r.fulfill({json});
    if(!p)return send({default_branch:"main"});
    if(p==="/commits/main")return send({sha:head,commit:{tree:{sha:head}}});
    if(p.startsWith("/git/trees/"))return send({tree:[]});
    if(p==="/actions/runs")return send({workflow_runs:[]});
    if(p==="/pulls")return send([pull(),{...pull(),draft:true,number:85}]);
    if(p==="/pulls/84/files"){requests++;return send([{filename:"src/review.js",patch:"-x\n+y"},{filename:"keys.json",patch:"secret"}]);}
    if(p==="/pulls/84")return send(pull());
    if(p==="/pulls/84/reviews"&&req.method()==="POST"){posts.push(req.postDataJSON());return send({id:333});}
    return r.abort();
  });
  await page.waitForSelector(".cloudPanel[open] .cloudBody:not([inert])");
  await page.click('[data-page="github"]');
  await page.fill("#repository",repo);
  await page.fill("#githubToken","watch-test-token");
  await page.click("#connectGit");
  await page.click(".watchSetup summary");
  await page.selectOption("#watchCap","1");
  await page.evaluate(()=>{
    const schedule=window.setTimeout;
    window.setTimeout=(fn,delay,...args)=>{
      if(delay===180000)window.reviewTick=fn;
      return schedule(fn,delay,...args);
    };
  });
  await page.click("#watchStart");
  await page.waitForSelector("#watchScan");
  await page.click("#watchScan");
  await page.getByText(/새 변경 없음/).waitFor();
  assert.equal(requests,0);
  head="2".repeat(40);
  await page.evaluate(()=>window.reviewTick());
  await page.getByText(/리뷰 1건 접수/).waitFor();
  await finish();
  await page.click("#watchScan");
  await page.getByText(/추가 요청 중지/).waitFor();
  assert.equal(claims,1);
  await page.click('[data-page="tasks"]');
  const draft=page.locator("[data-task]").filter({hasText:"자동 리뷰 · PR #84"});
  await draft.filter({hasText:"검토 대기"}).waitFor();
  await page.click('[data-inbox="failed"]');
  assert.equal(await draft.count(),0);
  assert(await page.locator("[data-task]").count()>0);
  await page.click('[data-inbox="pending"]');
  await draft.waitFor();
  const pending=page.locator('[data-inbox="pending"]');
  assert(await pending.evaluate(el=>el===document.activeElement),"Filter must retain keyboard focus");
  let attempts=0;
  await page.route("**/space/account",async r=>{
    if(r.request().postDataJSON().action==="taskList"&&++attempts===1)
      return r.fulfill({status:503,json:{error:"Temporary failure"}});
    await r.fallback();
  });
  await page.click("#refreshInbox");
  await page.locator("#syncInbox").filter({hasText:"다시 시도"}).waitFor();
  assert(await draft.isVisible());
  await pending.focus();
  await page.locator("#syncInbox").filter({hasText:"업데이트"}).waitFor({timeout:8500});
  assert.equal(attempts,2);
  assert(await pending.evaluate(el=>el===document.activeElement&&el.getAttribute("aria-pressed")==="true"));
  assert(await draft.isVisible());
  const shot=name=>page.screenshot({path:path.join(require("os").tmpdir(),"mudex-inbox-"+name+".png")});
  await page.setViewportSize({width:1440,height:900});
  await shot("desktop");
  await page.setViewportSize({width:390,height:844});
  assert(await page.locator(".cloudPanel[open] .cloudBody").evaluate(el=>el.scrollWidth<=el.clientWidth));
  await shot("mobile");
  await page.click("#watchPause");
  await page.waitForSelector("#watchPause",{state:"detached"});
  await page.evaluate(()=>window.reviewTick());
  assert.equal(claims,1);
  await page.evaluate(()=>{
    const schedule=window.setTimeout;
    window.setTimeout=(fn,delay,...args)=>{
      if(delay===30000)window.detailCheck=fn;
      return schedule(fn,delay,...args);
    };
  });
  await draft.click();
  await page.click(".reviewPost summary");
  await page.fill("#reviewBody","Checked comment");
  let disrupted=false;
  await page.route("**/space/account",async r=>{
    const data=r.request().postDataJSON();
    if(!disrupted&&data.action==="taskRead"&&data.summary){
      disrupted=true;
      return r.fulfill({status:503,json:{error:"Temporary failure"}});
    }
    await r.fallback();
  });
  await page.evaluate(()=>window.detailCheck());
  assert(disrupted);
  assert(await page.locator("#reviewBody").isVisible(),"A transient check failure removed the draft");
  assert.equal(await page.inputValue("#reviewBody"),"Checked comment");
  await page.getByText(/다시 확인/).first().waitFor();
  await page.locator("#cloudError").waitFor({state:"hidden",timeout:7500});
  assert.equal(await page.inputValue("#reviewBody"),"Checked comment");
  assert.equal(posts.length,0);
  await page.evaluate(()=>{const original=window.confirm;window.confirm=()=>{window.confirm=original;return false;};});
  await page.click("#postReview");
  assert.equal(posts.length,0);
  head="3".repeat(40);
  await page.click("#postReview");
  await page.getByText(/댓글을 게시하지 않았습니다/).waitFor();
  assert.equal(posts.length,0);
  head="2".repeat(40);
  await page.click("#postReview");
  await page.getByText("GitHub에 댓글을 게시했습니다.",{exact:true}).waitFor();
  assert.deepEqual(posts,[{event:"COMMENT",commit_id:head,body:"Checked comment"}]);
  await page.click("#backInbox");
  await page.waitForSelector('[data-inbox="pending"][aria-pressed="true"]');
  assert.equal(await draft.count(),0);
  await page.click('[data-inbox="all"]');
  await draft.filter({hasText:"댓글 게시됨"}).waitFor();
  console.log("Inbox filters, new PR commits, review limits, pause and explicit comment consent passed");
};
