import assert from "node:assert/strict";
import { github, repoName } from "./public/github.js";
assert.equal(repoName("https://github.com/reinhardt7177-lab/mudex"),"reinhardt7177-lab/mudex");
assert.throws(()=>repoName("https://evil.example/user/repo"));
const calls=[];
const client=github("mock",async(url,opt)=>{
  assert(url.startsWith("https://api.github.com/repos/org/repo/"));
  assert.equal(opt.headers.Authorization,"Bearer mock");
  calls.push([url,JSON.parse(opt.body||'{}')]);
  return Response.json(url.includes("/pulls")?{html_url:"https://github.com/org/repo/pull/1"}:{sha:"abc",commit:{tree:{sha:"start"}}});
});
const meta={repo:"org/repo",branch:"main",sha:"abc",tree:"start",paths:["index.js"]};
await assert.rejects(client.pull({...meta,sha:"different"},"title",[{path:"index.js",content:"ok"}]));
await assert.rejects(client.pull(meta,"title",[{path:".env",content:"never"}]));
const link=await client.pull(meta,"title",[{path:"index.js",content:"ok"}]);
assert.equal(link,"https://github.com/org/repo/pull/1");
assert.equal(calls.at(-1)[1].draft,true);
assert.match(calls.at(-2)[1].ref,/^refs\/heads\/codex\//);
assert.equal(calls.at(-4)[1].base_tree,"start");
assert(!calls.some(([url,b])=>url.endsWith("/pulls") && b.head==="main"));
console.log("GitHub branch isolation, stale revision, draft PR tests passed");

import {guidePath} from "./public/guidance.js";
assert(guidePath(".agents/skills/test/SKILL.md"));
assert(guidePath("src/AGENTS.md"));
assert(!guidePath(".git/AGENTS.md"));
assert(!guidePath("node_modules/x/SKILL.md"));
assert(!guidePath("../SKILL.md"));
const requests=[];
let current="abc";
const run={id:501,head_sha:"abc",conclusion:"failure",status:"completed"};
const api=github("mock",async (url,opt)=>{
  requests.push([url,opt.method]);
  if(url.includes("/actions/runs?"))return Response.json({workflow_runs:[run,{id:502,head_sha:"other",conclusion:"success"}]});
  if(url.includes("/actions/runs/501"))return Response.json(run);
  if(url.includes("/files?"))return Response.json([{filename:"src/index.js",patch:"-x\n+y"},{filename:".env",patch:"secret"},{filename:"a.ts"}]);
  if(url.endsWith("/pulls/8"))return Response.json({state:"open",head:{sha:current,ref:"feature"},changed_files:3});
  throw Error(url);
});
assert.deepEqual((await api.checks(meta)).map(r=>r.id),[501]);
await assert.rejects(api.retry({...meta,sha:"other"},501));
await api.retry(meta,501);
assert.equal(requests.at(-1)[1],"POST");
assert(requests.at(-1)[0].endsWith("/rerun-failed-jobs"));
run.conclusion="success";
await assert.rejects(api.retry(meta,501));
const review=await api.reviewFiles("org/repo",8,"abc");
assert.deepEqual(review.files,[{path:"src/index.js",content:"-x\n+y"}]);
assert.equal(review.omitted,2);
current="different";
await assert.rejects(api.reviewFiles("org/repo",8,"abc"));
console.log("Review scope, commit checks and reruns passed");

const branch="codex/mudex-12345678-a",sha="a".repeat(40),updated="b".repeat(40);
const target={repo:meta.repo,number:91,branch,sha,url:"https://github.com/org/repo/pull/91"};
const pr={state:"open",draft:true,head:{repo:{full_name:meta.repo},ref:branch,sha},base:{ref:"main",repo:{full_name:meta.repo}}};
let remote=structuredClone(pr),race=false;
const writes=[];
const request=async(url,opt)=>{
  if(opt.method==="POST"){
    assert.equal(url,"https://api.github.com/graphql");
    const {query,variables:{input}}=JSON.parse(opt.body);
    assert.match(query,/createCommitOnBranch/);
    assert.equal(input.expectedHeadOid,sha);
    assert.deepEqual(input.branch,{branchName:branch,repositoryNameWithOwner:meta.repo});
    assert.equal(input.fileChanges.additions.length,1);
    assert.equal(input.fileChanges.additions[0].path,"app.js");
    assert.equal(Buffer.from(input.fileChanges.additions[0].contents,"base64").toString(),"수정 🎬");
    writes.push(input);
    if(race)return Response.json({errors:[{message:"head changed"}]});
    remote.head.sha=updated;
    return Response.json({data:{createCommitOnBranch:{commit:{oid:updated}}}});
  }
  if(url.endsWith("/pulls/91"))return Response.json(remote);
  if(url.endsWith("/git/commits/"+sha))return Response.json({tree:{sha:"tree"}});
  if(url.endsWith("/git/trees/tree?recursive=1"))return Response.json({tree:[
    {type:"blob",mode:"100644",size:3,path:"app.js",sha:"previous"},
    {type:"blob",mode:"120000",size:4,path:"link.js",sha:"link"}
  ]});
  if(url.endsWith("/git/blobs/previous"))return Response.json({content:btoa("old")});
  throw Error(url);
};
const editor=github("token",request);
const files=[{path:"app.js",content:"수정 🎬"},{path:"next.css",content:"hello"}];
const chosen=files.slice(0,1);
const append=()=>editor.appendPull(meta,target,"후속 요청",chosen);
await assert.rejects(github("",request).appendPull(meta,target,"title",chosen));
for(const bad of [{state:"closed"},{draft:false},{merged:true},{head:{...pr.head,ref:"main"}},
  {head:{...pr.head,sha:updated}},{head:{...pr.head,repo:{full_name:"fork/repo"}}},{base:{...pr.base,ref:"other"}}]){
  remote={...pr,...bad};
  await assert.rejects(append());
}
remote=structuredClone(pr);
assert.equal(writes.length,0);
await assert.rejects(editor.pullDiff(meta,target,[{path:"link.js",content:"bad"}]));
await assert.rejects(editor.appendPull(meta,target,"title",[{path:".env",content:"bad"}]));
assert.deepEqual(await editor.pullDiff(meta,target,[{path:"app.js",content:"old"}]),[]);
const delta=await editor.pullDiff(meta,target,files);
assert.deepEqual(delta.map(f=>[f.path,f.before]),[["app.js","old"],["next.css",null]]);
race=true;
await assert.rejects(append());
race=false;
assert.deepEqual(await append(),{...target,sha:updated});
await assert.rejects(append());
assert.equal(writes.length,2);
console.log("Draft PR update, selected files, no-op, branch identity, race and duplicate checks passed");

const posted=[];
const publisher=github("mock",async(url,opts)=>{
  if(opts.method==="POST"){posted.push(JSON.parse(opts.body));return Response.json({id:42});}
  return Response.json({state:"open",head:{sha:current,ref:"feature"}});
});
await assert.rejects(publisher.publishReview("org/repo",8,"abc","review"));
assert.equal(posted.length,0);
current="abc";
assert.equal(await publisher.publishReview("org/repo",8,"abc","review"),42);
assert.deepEqual(posted,[{event:"COMMENT",body:"review",commit_id:"abc"}]);
const {groups,reviewScope}=await import("./public/inbox.js");
const now=Date.now();
assert.deepEqual(groups({state:"done",review:true,expires:now+360000},now),["pending","soon"]);
assert.deepEqual(groups({state:"done",resolved:true,review:true},now),[]);
assert.deepEqual(groups({state:"done",failedCheck:true},now),["failed"]);
assert.deepEqual(groups({state:"expired"},now),[]);
assert.equal(reviewScope([{path:"a.js",content:"ok"},{path:"config.json",content:"password=not-public"}]).length,1);
console.log("Inbox grouping, patch scope and commit-bound comment approval passed");

const {autoReviews}=await import("./public/review-automation.js");
{
  const repo="org/repo",requests=[];
  const make=n=>({number:n,state:"open",head:{ref:"work",sha:String(n).repeat(40),repo:{full_name:repo}}});
  let ready=false;
  const client=github("test",async url=>{
    if(url.includes("/pulls?"))return Response.json(ready?[make(1),make(2),make(3)]:[]);
    if(url.includes("/pulls/1/"))return Response.json({message:"Gone"},{status:404});
    if(url.includes("/files?"))return Response.json([{filename:"main.js",patch:"+const a=1;"}]);
    if(url.endsWith("/pulls/2"))return Response.json(make(4)); // head changed during the scan
    if(url.endsWith("/pulls/3"))return Response.json(make(3));
    throw Error(url);
  });
  const space={request:async(action,input)=>{
    if(action==="taskWatch")return {session:"one",cap:2,used:0};
    if(action==="taskWatchStatus")return {active:true,cap:2,used:requests.length};
    if(action==="taskAuto"){requests.push(input.number);return {task:{}};}
    throw Error(action);
  }};
  const watcher=autoReviews(space,()=>true,()=>{});
  globalThis.confirm=()=>true;
  try{
    await watcher.start(client,repo,2);
    ready=true;
    await watcher.scan();
    await watcher.scan();
    assert.deepEqual(requests,[3]);
    assert.match(watcher.current.note,/2건/);
  }finally{watcher.clear();delete globalThis.confirm;}
  console.log("Changed and unavailable PRs do not block other reviews or cause repeat charges");
}
