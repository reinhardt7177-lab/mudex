import {validSteps} from "../public/environment.js";
import {repairPlan} from "../public/repair-plan.js";
import {DEFAULT_MODEL} from "../public/models.js";
import {snapshot,asAssets} from "../public/snapshot.js";
import {changesOf,mergeFiles} from "../public/versions.js";
import {reserve,saveEnvironment,finish,usage,runView} from "./runs.js";

const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const fail=(status,error)=>reply({error},status);
const stale=()=>fail(409,"검사할 버전이나 선택 파일이 달라졌습니다. 작업을 다시 열어 주세요.");
const missing=()=>fail(404,"검사할 작업이 삭제되었거나 만료됐습니다.");
const active=p=>p?.ticketHash&&p.deadline>Date.now();
function publicTrial(p){
  if(!p)return null;
  const {key,selected,report,scenario}=p;
  return {key,selected,report,scenario,run:runView(p)};
}
function validReport(r){
  const text=v=>typeof v==="string"&&v.length<=400;
  return r&&JSON.stringify(r).length<=16000&&validSteps(r.scenario)&&Array.isArray(r.screens)&&r.screens.length===2&&
    r.screens.every((s,i)=>s?.width===[1280,390][i]&&Array.isArray(s.errors)&&s.errors.every(text)&&
      Array.isArray(s.steps)&&s.steps.length<=r.scenario.length&&s.steps.every(a=>typeof a?.passed==="boolean"));
}

// Private task artifacts never enter the project list or the public sharing routes.
export class Trials {
  constructor(vault,validate,nonce){
    this.v=vault;this.validate=validate;this.nonce=nonce;
    vault.sql.exec("CREATE TABLE IF NOT EXISTS trials (id TEXT PRIMARY KEY, task TEXT UNIQUE, data TEXT NOT NULL)");
    vault.sql.exec("CREATE TRIGGER IF NOT EXISTS remove_trial AFTER DELETE ON work BEGIN DELETE FROM parts WHERE project IN (SELECT id FROM trials WHERE task=OLD.id); DELETE FROM trials WHERE task=OLD.id; END");
  }
  get(id){
    return JSON.parse(this.v.rows("SELECT data FROM trials WHERE id=?",id)[0]?.data||"null");
  }
  save(p){
    this.v.sql.exec("INSERT OR REPLACE INTO trials VALUES (?,?,?)",p.id,p.task,JSON.stringify(p));
  }
  async handle(a,headers){
    const v=this.v;
    if(typeof a.id!=="string"||!v.tasks.item(a.id))return missing();
    let bundle;
    if(["checkBuild","checkRecord","checkRepair"].includes(a.action)){
      const result=await v.tasks.handle({action:"taskRead",id:a.id},headers);
      if(!result.ok)return result;
      const {source,files}=await result.json();
      if(!source||!Array.isArray(a.selected))return stale();
      const row=v.tasks.item(a.id);
      if(!row)return missing();
      const current=mergeFiles(source.inputs,files);
      const changes=new Set(changesOf(source.base,current).map(c=>c.path));
      if(a.selected.length>changes.size||!a.selected.every(path=>changes.has(path)))return stale();
      bundle=await snapshot(a.id,JSON.parse(row.card).version,source.base,current,a.selected);
      if(bundle.key!==a.key)return stale();
    }
    if(a.action==="checkRepair"){
      const row=v.tasks.item(a.id);
      if(!row)return missing();
      const old=JSON.parse(v.rows("SELECT data FROM trials WHERE task=?",a.id)[0]?.data||"null");
      if(!old||old.key!==bundle.key||old.report?.at!==a.at||old.run?.id!==a.runId)return stale();
      const plan=repairPlan(publicTrial(old),bundle.files);
      if(!plan)return stale();
      const files=plan.candidates.filter(f=>Array.isArray(a.paths)&&a.paths.includes(f.path));
      if(!files.length||files.length!==a.paths.length)return fail(400,"수정할 관련 파일을 선택하세요.");
      return v.tasks.handle({action:"taskSubmit",id:a.child,parent:a.id,title:"검사 수정 · "+JSON.parse(row.card).title,
        input:{model:DEFAULT_MODEL,files,prompt:plan.prompt}},headers,
        {inputs:bundle.files,environment:old.environment,scenario:plan.scenario,stage:plan.stage,key:bundle.key});
    }
    return v.store.transactionSync(()=>this.commit(a,headers,bundle));
  }
  commit(a,headers,bundle){
    const v=this.v,row=v.tasks.item(a.id);
    if(!row)return missing();
    const card=JSON.parse(row.card),owner=v.get("owner");
    if(!owner||card.review||card.state!=="done")return missing();
    const old=JSON.parse(v.rows("SELECT data FROM trials WHERE task=?",a.id)[0]?.data||"null");
    const result=p=>reply({trial:publicTrial(p),usage:usage(owner),repairedBy:card.repairedBy});
    if(a.action==="checkStatus")return result(old);
    if(a.action==="checkEnvironment"){
      const source=JSON.parse(row.source);
      const problem=saveEnvironment(source,a,active(old));
      if(problem)return fail(...problem);
      v.sql.exec("UPDATE work SET source=? WHERE id=?",JSON.stringify(source),a.id);
      return reply({version:source.environmentVersion});
    }
    if(a.action==="checkBuild"){
      if(active(old))return fail(409,"이 작업의 실행이 이미 진행 중입니다.");
      const files=asAssets(bundle.files);
      if(!this.validate(files)||!files.some(f=>f.path==="package.json"))return fail(400,"package.json과 빌드에 필요한 웹 소스를 선택해 주세요.");
      const scenario=a.scenario||[];
      if(!validSteps(scenario))return fail(400,"검사할 동작을 확인하세요.");
      const p={id:this.nonce(),task:a.id,key:bundle.key,scenario:scenario.map(({button,expect})=>({button,expect})),rev:card.version,selected:bundle.selected,paths:files.map(f=>f.path)};
      const end=Math.min(row.expires,Number(headers.get("X-Ends"))||Infinity);
      const source=JSON.parse(row.source);
      const env=a.environment??source.environment;
      const problem=reserve(owner,p,a.ticketHash,this.nonce(),end,env);
      if(problem)return fail(...problem);
      p.cacheScope=source.cacheScope||old?.cacheScope||this.nonce();
      p.environment=env;
      if(old)v.sql.exec("DELETE FROM parts WHERE project=?",old.id);
      v.put(p.id,"source",files);this.save(p);v.set(owner);
      return reply({trial:publicTrial(p),usage:usage(owner),endpoint:"https://mudex.mumuworld.com/build-agent/"+headers.get("X-Bucket")+"/"+p.id});
    }
    if(a.action==="checkRecord"){
      if(!validReport(a.report))return fail(400,"화면 검사 결과를 확인하세요.");
      const built=bundle.files.some(f=>f.path==="package.json");
      if(active(old)||built&&(!old?.run||old.run.id!==a.runId||old.key!==a.key||old.run.state!=="done"))return stale();
      if(!built&&old?.run)v.sql.exec("DELETE FROM parts WHERE project=?",old.id);
      const p=built?old:{id:this.nonce(),task:a.id,key:a.key,selected:bundle.selected};
      p.report={...a.report,at:Date.now()};
      this.save(p);return result(p);
    }
    if(!old?.run||old.key!==a.key||old.run.id!==a.runId)return stale();
    if(a.action==="checkInspect"&&old.run.state==="done")return reply({files:v.files(old.id,"preview")});
    if(a.action==="checkCancel"&&active(old)){
      if(old.run.stage==="queued")finish(owner,old,"cancelled");
      else old.run.state="stopping";
      this.save(old);v.set(owner);return result(old);
    }
    return stale();
  }
}
