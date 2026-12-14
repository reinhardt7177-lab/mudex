const assert=require("node:assert/strict");
const path=require("node:path");
module.exports=async function checkPullFlow(page,finish){
  const start="a".repeat(40),first="b".repeat(40),last="c".repeat(40);
  const repo="demo/example";
  let tip=first,branch,created=0,updates=0,checked="";
  // Make the interval between rendering the detail and restoring its file selection observable.
  await page.route("**/space/account",async route=>{
    if(route.request().postDataJSON().action==="checkStatus")await new Promise(resolve=>setTimeout(resolve,400));
    await route.fallback();
  });
  await page.route("https://api.github.com/**",async route=>{
    const r=route.request(),url=new URL(r.url()),p=url.pathname.replace("/repos/"+repo,"");
    const send=json=>route.fulfill({json});
    if(r.method()==="OPTIONS")return route.fulfill({status:204});
    if(!p)return send({default_branch:"main"});
    if(p==="/commits/main")return send({sha:start,commit:{tree:{sha:start}}});
    if(p==="/git/trees/"+start)return send({tree:[]});
    if(p==="/git/trees")return send({sha:"d".repeat(40)});
    if(p==="/git/commits")return send({sha:first});
    if(p==="/git/refs"){branch=r.postDataJSON().ref.slice("refs/heads/".length);return send({});}
    if(p==="/pulls"){created++;return send({number:17,html_url:"https://github.com/"+repo+"/pull/17"});}
    if(p==="/pulls/17")return send({state:"open",draft:true,head:{ref:branch,sha:tip,repo:{full_name:repo}},base:{ref:"main",repo:{full_name:repo}}});
    if(p==="/git/commits/"+first)return send({tree:{sha:"draft"}});
    if(p==="/git/trees/draft")return send({tree:[{type:"blob",mode:"100644",path:"main.js",size:5,sha:"blob"}]});
    if(p==="/git/blobs/blob")return send({content:btoa("first")});
    if(p==="/graphql"){
      const {input}=r.postDataJSON().variables;
      assert.equal(input.expectedHeadOid,first);
      assert.equal(input.branch.branchName,branch);
      assert.deepEqual(input.fileChanges.additions,[{path:"main.js",contents:btoa("second")}]);
      tip=last;updates++;
      return send({data:{createCommitOnBranch:{commit:{oid:last}}}});
    }
    if(p==="/actions/runs"){
      checked=url.searchParams.get("head_sha");
      return send({workflow_runs:[]});
    }
    return route.abort();
  });
  await page.click('[data-page="github"]');
  await page.fill("#repository",repo);
  await page.fill("#githubToken","sample-credential");
  await page.click("#connectGit");await page.click("#chooseSource");
  await page.fill("#taskPrompt","First change");
  await page.click("#submitTask");
  await page.locator("[data-task]").first().waitFor();
  await finish();
  await page.locator("[data-task]").first().click();
  await page.click("#createPull");
  await page.locator('a[href$="/pull/17"]').waitFor();
  await page.click("#continueTask");await page.fill("#followText","Follow PR");
  await page.click("#sendFollow");
  await page.locator("[data-task]").first().waitFor();
  await finish();
  await page.locator("[data-task]").first().click();
  await page.waitForSelector("#comparePull",{timeout:3000});
  assert.equal(await page.locator("#createPull").count(),0);
  await page.click("#comparePull");
  await page.locator('[data-pr-pick="1"]').uncheck();
  await page.locator("#pullReview").scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(require("os").tmpdir(),"mudex-pull-delta.png")});
  await page.setViewportSize({width:390,height:844});
  await page.locator("#pullReview").scrollIntoViewIfNeeded();
  assert(await page.locator("#pullReview").evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.screenshot({path:path.join(require("os").tmpdir(),"mudex-pull-phone.png")});
  let refused=false;
  await page.route("**/space/account",route=>{
    if(!refused&&route.request().postDataJSON().action==="taskLink"){
      refused=true;
      return route.fulfill({status:503,json:{error:"Connection interrupted"}});
    }
    return route.fallback();
  });
  await page.click("#appendPull");
  await page.waitForSelector("#retryLink");
  assert.equal(await page.locator("#appendPull,#createPull").count(),0);
  await page.click("#retryLink");
  await page.waitForSelector("#retryLink",{state:"detached"});
  await page.locator(".commitChecks").filter({hasText:"ccccccc"}).waitFor();
  assert.equal(checked,last);
  assert.equal(updates,1);assert.equal(created,1);
  assert.equal(await page.locator("#comparePull,#createPull").count(),0);
  await page.click("#parentTask");
  await page.locator(".commitChecks").filter({hasText:"bbbbbbb"}).waitFor();
  assert.equal(await page.locator('a[href$="/pull/17"]').count(),1);
  assert(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes("sample-credential"));
  console.log("Single draft PR and selected follow-up files, pinned checks and previous version passed");
};
