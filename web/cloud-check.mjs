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
console.log('Cloud job auth, isolation, output, cleanup passed');
