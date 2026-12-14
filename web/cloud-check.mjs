import assert from 'node:assert/strict';
import { CloudJob, cloudRequest, validPath } from './src/cloud.js';
for (const path of ['../a.js','.git/hooks/x','.env','/a','x//a','.mudex/meta.json','.github/workflows/build.yml','id_rsa','foo.pem','x\\y','x/.env.local']) assert(!validPath(path),path);
assert(validPath('src/앱.js'));
const jobs = new Map();
const env = { TASKS:{idFromName:name=>name,get(name){
  if(!jobs.has(name)){
    const store = new Map();
    const storage = {get:key=>store.get(key),put:(k,v)=>store.set(k,v),deleteAll:()=>store.clear(),setAlarm:t=>store.set('alarm',t),deleteAlarm:()=>store.delete('alarm')};
    jobs.set(name,new CloudJob({storage},{}));
  }
  return jobs.get(name);
}}};
let ran=0, sentEffort;
global.fetch = async(url,opts)=>{
  if(url.endsWith('/status')) return Response.json({models:['gpt-5-mini','gpt-6.1-terra']});
  ran++;
  if(ran===2)return Response.json({output:[],mudex:{cost_usd:0.025}});
  sentEffort=JSON.parse(opts.body).reasoning.effort;
  assert.match(opts.body,/abc.js/);
  return Response.json({output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({summary:'ok',files:[{path:'abc.js',content:'test'}]})}]}]});
};
const id=crypto.randomUUID(), data={model:'gpt-6.1-terra',prompt:'fix',effort:'low',files:[{path:'abc.js',content:'before'}]};
const run=(method='GET',body,code='test')=>cloudRequest(new Request('https://example.org/cloud/'+id,{method,headers:{Authorization:code?'Bearer '+code:'','Content-Type':'application/json'},body:body&&JSON.stringify(body)}),env);
assert.equal((await run('POST',data,'')).status,401);
assert.equal((await run('POST',{...data,model:'gpt-5-mini'})).status,400);
assert.equal((await run('POST',data)).status,202);
assert.equal((await run('POST',data)).status,409);
const job=[...jobs.values()][0];
assert.equal((await (await run()).json()).state,'queued');
assert.equal((await run('GET',null,'other')).status,404);
await job.alarm();
const final=await (await run()).json();
assert.equal(final.state,'done');
assert.equal(sentEffort,'high');
assert.equal(final.files[0].content,'test');
assert(!JSON.stringify(final).includes('before'));
assert.equal(ran,1);
await run('DELETE');
assert.equal((await run()).status,404);
assert.equal((await run('POST',data)).status,202);
await job.alarm();
const failed=await (await run()).json();
assert.equal(failed.state,'error');
assert.equal(failed.cost,0.025);
await run('DELETE');
assert.equal((await run('POST',{...data,review:true})).status,202);
await job.alarm();
const review=await (await run()).json();
assert.equal(review.summary,"ok");
assert.deepEqual(review.files,[]);
await run("DELETE");
console.log('Cloud job auth, isolation, output, cleanup passed');

const {repairPlan,validRepairOutput}=await import("./public/repair-plan.js");
const project=[{path:"package.json",content:'{"scripts":{"test":"node a.js"}}'},...data.files,{path:"main.test.js",content:"test()"}];
const plan=stage=>repairPlan({run:{stage,state:"failed"}},project);
assert.deepEqual(plan("install").candidates.map(f=>f.path),["package.json"]);
assert.deepEqual(plan("build").candidates.map(f=>f.path),["package.json","abc.js"]);
assert.equal(plan("queued"),null);
assert.equal(repairPlan({run:{stage:"install",state:"cancelled"}},project),null);
assert(!validRepairOutput(project,[{path:"abc.js",content:"before"}]));
assert(!validRepairOutput(project,[{path:"main.test.js",content:"skip()"}]));
assert(!validRepairOutput(project,[{path:"package.json",content:"{}"}]));
assert(!validRepairOutput(project,[{path:"other.js",content:"added"}]));
assert(validRepairOutput(project,[{path:"abc.js",content:"fixed"}]));
console.log("Repair stages, protected tests, scope and unchanged output checks passed");

const image="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==";
const refs={...data,images:[image],urls:["https://example.org/docs"]};
for(const urls of [["file:///read"],["https://user@host.com/"],["http://localhost/"],["https://example.org/?token=abc"]]){
  assert.equal((await run("POST",{...data,urls})).status,400);
}
assert.equal((await run("POST",{...refs,images:Array(7).fill(image)})).status,400);
assert.equal((await run("POST",{...refs,images:["https://example.org/pic.png"]})).status,400);
assert.equal((await run("POST",{...refs,review:true})).status,400);
assert.equal((await run("POST",refs)).status,202);
let upstream;
global.fetch=async(url,opts)=>{
  if(url.endsWith("/status"))return Response.json({models:[data.model]});
  upstream=JSON.parse(opts.body);
  return Response.json({output:[{type:"web_search_call",status:"completed"},{content:[{type:"output_text",text:JSON.stringify({summary:"ok",files:[]})}]}]});
};
await job.alarm();
assert.equal(upstream.input[0].content[1].image_url,image);
assert.equal(upstream.tools[0].type,"web_search");
assert.match(upstream.input[0].content[0].text,/example.org/);
const ready=await (await run()).json();
assert.equal(ready.searches,1);
assert(!JSON.stringify(ready).includes(image));
const {recommend}=await import("./public/explore.js");
const paths=["src/Quiz.ts","tests/Quiz.test.ts","other/Page.ts","src/AGENTS.md","AGENTS.md","other/AGENTS.md",".agents/skills/quiz/SKILL.md"];
const rec=recommend("Quiz 오류 수정",paths.map(path=>({path,size:40})),[]);
for(const path of paths)assert.equal(rec.has(path),!path.startsWith("other/"),path);
assert(recommend("",paths.map(path=>({path,size:40})),["src/Quiz.ts"]).has("tests/Quiz.test.ts"));
console.log("Cloud screenshots, URL validation, search, scoped guidance and recommendations passed");
