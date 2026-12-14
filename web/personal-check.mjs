import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {WorkspaceVault,spaceRequest} from "./src/space.js";
import {CloudJob,cloudRequest} from "./src/cloud.js";
import {sourcePath} from "./public/site-paths.js";
const dbs=new Map();
const env={VAULT:{idFromName:k=>k,get:k=>{
  if(!dbs.has(k)){
    const db=new DatabaseSync(":memory:");
    const sql={exec:(q,...args)=>db.prepare(q).all(...args)};
    dbs.set(k,new WorkspaceVault({storage:{sql,transactionSync(cb){db.exec("BEGIN");try{const v=cb();db.exec("COMMIT");return v;}catch(e){db.exec("ROLLBACK");throw e;}},setAlarm:async()=>{}}},env));
  }
  return dbs.get(k);
}}};
const origin="https://mudex.mumuworld.com";
const key="a".repeat(64),other="b".repeat(64);
const call=(data,k=key,code="demo")=>spaceRequest(new Request(origin+"/space/account",{method:"POST",headers:{"X-Mudex-Key":k,Authorization:"Bearer "+code,Origin:origin},body:JSON.stringify(data)}),env);
const go=async d=>{const r=await call(d);const out=await r.json();assert.equal(r.status,200,JSON.stringify(out));return out;};
const view=url=>spaceRequest(new Request(url),env);
const jobs=new Map();
env.TASKS={idFromName:k=>k,get:k=>{
  if(!jobs.has(k)){
    const data=new Map();
    const storage={get:key=>data.get(key),put:(k,v)=>data.set(k,v),deleteAll:()=>data.clear(),setAlarm:t=>{storage.deadline=t;},deleteAlarm:()=>{}};
    jobs.set(k,new CloudJob({storage}));
  }
  return jobs.get(k);
}};
const model="gpt-6.1-terra";
let calls=0;
let ends=Date.now()+3600000;
global.fetch=async(url,opt)=>{
  if(url.endsWith("/status"))return Response.json({models:[model],cohort:{ends_at:new Date(ends).toISOString()}},{status:opt.headers.Authorization.includes("disabled")?403:200});
  calls++;
  const data=JSON.parse(opt.body);
  assert(!opt.body.includes("local-only"));
  assert(!opt.body.includes(key));
  return Response.json({mudex:{cost_usd:0.03},output:[{content:[{type:"output_text",text:JSON.stringify({summary:"ok",files:[{path:"main.js",content:"new"}]})}]}]});
};
assert(!sourcePath("../key.json")&&!sourcePath(".env")&&!sourcePath("src/.git/config")&&!sourcePath(".mudex/meta.json"));
assert.equal((await call({action:"list"},key,"disabled")).status,403);
assert.equal((await call({action:"list"},other)).status,404);
await go({action:"create",name:"demo"});

await call({action:"create",name:"other"},other);
const id=crypto.randomUUID();
const source=[{path:"main.js",content:"old"}];
const task={action:"taskSubmit",id,title:"test",input:{model,prompt:"edit",files:source},base:source,project:"local-only"};
assert.equal((await cloudRequest(new Request(origin+"/cloud/"+id,{headers:{Authorization:"Bearer disabled"}}),env)).status,403);
await go(task);
assert.equal((await call(task)).status,409);
assert.equal((await call({action:"taskRead",id},other)).status,404);
assert.equal((await call({action:"taskRead",id},key,"disabled")).status,403);
await [...jobs.values()][0].alarm();
assert.equal([...jobs.values()][0].db.deadline,ends);
const result=await (await call({action:"taskRead",id},key,"second")).json();
assert.equal(result.state,"done");
assert.equal(result.source.base[0].content,"old");
assert.equal(result.files[0].content,"new");
assert(!JSON.stringify(result).includes("Bearer"));
const list=await go({action:"taskList"});
assert.equal(list.tasks[0].state,"done");
assert.equal(list.tasks[0].cost,0.03);
assert(!JSON.stringify(list).includes("old"));
assert.equal((await (await call({action:"taskList"},other)).json()).tasks.length,0);
const child=crypto.randomUUID();
await go({...task,id:child,parent:id,input:{model,prompt:"continue",files:result.files}});
await [...jobs.values()][1].alarm();
const next=await go({action:"taskRead",id:child});
assert.equal(next.source.inputs[0].content,"new");
assert.equal(next.source.base[0].content,"old");
assert.equal((await go({action:"taskList"})).tasks.find(t=>t.id===child).priorCost,0.03);
assert.equal(calls,2);
await go({action:"taskDelete",id});
assert.equal((await call({action:"taskRead",id})).status,404);
const real=Date.now;
const expired=ends+1;
Date.now=()=>expired;
assert.equal((await call({action:"taskRead",id:child})).status,403);
assert.equal((await [...jobs.values()][1].fetch(new Request(origin))).status,404);
ends+=86400000;
assert.equal((await call({action:"taskRead",id:child})).status,404);
assert.equal((await go({action:"taskList"})).tasks.length,0);
Date.now=real;
console.log("Personal cloud history, device switch, versions, revocation and expiry passed");
