import {ReviewWatch} from "./review-watch.js";
import {runView} from "./runs.js";
import {failedCheck} from "../public/inbox.js";
import {validReferences} from "../public/references.js";
import {goodFiles} from "./cloud.js";
import {DEFAULT_MODEL} from "../public/models.js";
import {draftTarget,inheritPull} from "../public/pull-target.js";

const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const fail=(status,error)=>reply({error},status);
const missing=()=>fail(404,"보관 시간이 끝났거나 삭제된 작업입니다.");
const size=value=>new TextEncoder().encode(JSON.stringify(value)).length;
const limit=24*60*60*1000;
function repository(meta){
  if(!meta)return null;
  if(typeof meta.repo!=="string"||meta.repo.length>160||typeof meta.sha!=="string"||
    (meta.tree!=null&&(typeof meta.tree!=="string"||!/^[\da-f]{1,64}$/i.test(meta.tree)))||
    !/^[\w-]+\/[\w-][\w.-]*$/.test(meta.repo)||typeof meta.branch!=="string"||
    !/^[\da-f]{1,64}$/i.test(meta.sha)||!meta.branch||meta.branch.length>250)return null;
  return {repo:meta.repo,branch:meta.branch,sha:meta.sha,tree:meta.tree};
}

// One index per vault. The job namespace cannot be reached through the browser-only /cloud route.
export class PersonalTasks {
  constructor(storage,env){
    this.store=storage;
    this.sql=storage.sql;
    this.jobs=env?.TASKS;
    this.watch=new ReviewWatch(this.sql);
    this.sql.exec("CREATE TABLE IF NOT EXISTS work (id TEXT PRIMARY KEY, expires INTEGER, card TEXT, source TEXT)");
  }
  item(id){return Array.from(this.sql.exec("SELECT * FROM work WHERE id=? AND expires>?",id,Date.now()))[0];}
  async schedule(){
    const next=Array.from(this.sql.exec("SELECT min(expires) AS t FROM work"))[0]?.t;
    if(next)await this.store.setAlarm(next);
  }
  async purge(){
    this.sql.exec("DELETE FROM work WHERE expires<=?",Date.now());
    await this.schedule();
  }
  async handle(a,headers,repair=null,fingerprint=null){
    const now=Date.now(),id=a.id;
    this.sql.exec("DELETE FROM work WHERE expires<=?",now);
    if(["taskWatch","taskPause","taskWatchStatus"].includes(a.action))return this.watch.control(a,headers);
    if(a.action==="taskAuto")return this.watch.submit(a,headers,this);
    if(a.action==="taskList"){
      const tasks=Array.from(this.sql.exec("SELECT card FROM work ORDER BY rowid DESC"),r=>JSON.parse(r.card));
      const checks=new Map(Array.from(this.sql.exec("SELECT task,data FROM trials"),row=>{
        const trial=JSON.parse(row.data);
        return [row.task,failedCheck({...trial,run:runView(trial)})];
      }));
      for(const t of tasks)if(checks.get(t.id))t.failedCheck=true;
      return reply({tasks});
    }
    if(typeof id!=="string"||!/^[a-f0-9-]{36}$/.test(id))return missing();
    const existing=this.item(id);
    if(a.action==="taskCopy"){
      if(existing)return fail(409,"이미 저장된 검사 사본입니다.");
      if(!Array.isArray(a.files)||!a.files.length||a.files.length>32||size(a.files)>512000||
         !a.files.every(f=>goodFiles([f]))||new Set(a.files.map(f=>f.path.toLowerCase())).size!==a.files.length)
        return fail(400,"검사 파일 형식이나 크기를 확인하세요.");
      if(Array.from(this.sql.exec("SELECT count(*) AS n FROM work"))[0].n>=80)return fail(409,"개인 작업은 80개까지 보관할 수 있습니다.");
      const expires=Math.min(now+limit,Number(headers.get("X-Ends"))||Infinity);
      const version=Number.isSafeInteger(a.version)&&a.version>0?a.version:1;
      const card={id,at:now,expires,version,state:"done",copy:true,model:"검사 사본",title:String(a.title||"프로젝트").slice(0,68)};
      const files=a.files.map(({path,content})=>({path,content}));
      this.sql.exec("INSERT INTO work VALUES (?,?,?,?)",id,expires,JSON.stringify(card),JSON.stringify({base:files,inputs:files,cacheScope:crypto.randomUUID()}));
      await this.schedule();
      return reply({task:card});
    }
    if(!existing&&a.action!=="taskSubmit")return missing();
    const name="account:"+headers.get("X-Bucket")+":"+id;
    const stub=this.jobs.get(this.jobs.idFromName(name));
    const run=(method,input,expires)=>stub.fetch(new Request("https://tasks.internal/"+id,{
      method,headers:input?{"X-Expires":String(expires),Authorization:headers.get("Authorization"),"Content-Type":"application/json"}:{},
      body:input?JSON.stringify(input):undefined
    }));
    if(a.action==="taskSubmit"){
      if(existing)return fail(409,"이미 제출한 작업입니다.");
      const input=a.input;
      if(!input||input.model!==DEFAULT_MODEL||!headers.has("X-Model-Ready")||
        typeof input.prompt!=="string"||!input.prompt.trim()||!goodFiles(input.files)||
        !validReferences(input))return fail(400,"요청과 파일 크기, 모델 사용 권한을 확인하세요.");
      const rows=Array.from(this.sql.exec("SELECT count(*) AS n FROM work"));
      if(rows[0].n>=80)return fail(409,"보관함의 작업 80개 중 불필요한 작업을 먼저 삭제하세요.");
      const previous=typeof a.parent==="string"?this.item(a.parent):null;
      if(a.parent&&!previous)return missing();
      const parent=previous&&JSON.parse(previous.card);
      if(parent&&parent.state!=="done")return fail(409,"완료된 작업에서 이어서 수정하세요.");
      const prior=previous&&JSON.parse(previous.source);
      const meta=parent?.meta||repository(a.meta);
      if(a.meta&&!meta)return fail(400,"저장소 정보를 확인하세요.");
      const expires=Math.min(now+limit,Number(headers.get("X-Ends"))||Infinity);
      if(expires<=now)return fail(403,"연수가 종료되었습니다.");
      const card={id,meta,review:!!input.review,model:DEFAULT_MODEL,state:"queued",at:now,expires,
        title:String(a.title||input.prompt).slice(0,68),parent:parent?.id,version:(parent?.version||0)+1,
        priorCost:parent?(parent.priorCost||0)+(parent.cost||0):0};
      if(card.review&&meta&&Number.isSafeInteger(a.number)&&a.number>0){
        card.number=a.number;card.automatic=!!fingerprint;
        card.reviewPaths=input.files.map(f=>f.path);
      }
      inheritPull(card,parent);
      const source=card.review?null:{meta,cacheScope:prior?.cacheScope||crypto.randomUUID(),
        environment:repair?.environment??prior?.environment,inputs:repair?.inputs||input.files,base:prior?.base||input.files};
      if(repair){
        if(!parent||parent.review||parent.repairedBy||parent.repair)return fail(409,"이미 1회 수정을 사용했습니다. 작업 기록을 확인하세요.");
        card.repair=true;
        source.repair={scenario:repair.scenario,stage:repair.stage,key:repair.key};
        parent.repairedBy=id;
      }
      // Claim the parent and insert the child before yielding to another device.
      this.store.transactionSync(()=>{
        if(fingerprint)this.sql.exec("INSERT INTO reviewed VALUES (?,?)",fingerprint,now);
        if(repair)this.sql.exec("UPDATE work SET card=? WHERE id=?",JSON.stringify(parent),parent.id);
        this.sql.exec("INSERT INTO work VALUES (?,?,?,?)",id,expires,JSON.stringify(card),JSON.stringify(source));
      });
      await this.schedule();
      const res=await run("POST",{model:DEFAULT_MODEL,review:card.review,repair:!!repair,prompt:input.prompt,files:input.files,images:input.images,urls:input.urls},expires);
      if(!res.ok){
        this.sql.exec("DELETE FROM work WHERE id=?",id);
        return fail(res.status,"작업이 접수되지 않았습니다. 기록을 확인하세요.");
      }
      if(!this.item(id)){await run("DELETE");return missing();}
      return reply({task:card});
    }
    const card=JSON.parse(existing.card);
    if(a.action==="taskResolve"||a.action==="taskPublishStart"||a.action==="taskPublishEnd"){
      if(card.state!=="done")return fail(409,"완료된 작업만 처리할 수 있습니다.");
      if(a.action==="taskResolve")card.resolved=a.resolved===true;
      else{
        if(!card.review||!card.number||card.published)return fail(409,"이미 게시됐거나 게시할 수 없는 리뷰입니다.");
        if(a.action==="taskPublishStart"){
          if(card.publishing)return fail(409,"이미 게시를 시도했습니다. GitHub에서 확인하세요.");
          card.publishing=true;
        }else{
          if(!card.publishing)return fail(409,"게시 요청을 확인하세요.");
          if(Number.isSafeInteger(a.reviewId)&&a.reviewId>0){card.published=a.reviewId;card.resolved=true;}
          else if(!a.rejected)return fail(400,"게시 결과를 확인하세요.");
          delete card.publishing;
        }
      }
      this.sql.exec("UPDATE work SET card=? WHERE id=?",JSON.stringify(card),id);
      return reply({task:card});
    }
    if(a.action==="taskDelete"){
      this.sql.exec("DELETE FROM work WHERE id=?",id);
      if(!card.copy)await run("DELETE");
      return reply({ok:true});
    }
    if(a.action==="taskLink"){
      const linked=repository(a.linked);
      const n=a.linked?.number;
      if(card.state!=="done"||card.review||!linked||!draftTarget(card.meta,{...linked,number:n}))return fail(400,"PR 정보를 확인하세요.");
      const old=card.linked||card.pullTarget;
      if(old&&(old.number!==n||old.branch!==linked.branch))return fail(409,"기존 PR과 일치하지 않습니다.");
      if(card.linked)return old.sha===linked.sha?reply({ok:true}):fail(409,"이 버전은 이미 PR에 반영됐습니다.");
      if(a.expectedHead!==old?.sha||old?.sha===linked.sha)return fail(409,"기준 커밋이 일치하지 않습니다.");
      card.pr="https://github.com/"+linked.repo+"/pull/"+n;
      card.linked={...linked,number:n,url:card.pr};
      this.sql.exec("UPDATE work SET card=? WHERE id=?",JSON.stringify(card),id);
      return reply({ok:true});
    }
    if(a.action!=="taskRead")return missing();
    if(card.copy)return reply(a.summary?{state:"done"}:{state:"done",files:[],source:JSON.parse(existing.source),summary:"브라우저에서 선택한 파일로 만든 비공개 검사 사본입니다."});
    const res=await run("GET");
    if(!res.ok)return res.status===404?missing():fail(503,"결과를 불러오지 못했습니다.");
    const result=await res.json();
    const current=this.item(id);
    if(!current)return missing();
    const fresh=JSON.parse(current.card);
    if(fresh.parent&&!fresh.linked&&!fresh.pullTarget){
      const previous=this.item(fresh.parent);
      if(previous)inheritPull(fresh,JSON.parse(previous.card));
    }
    fresh.state=result.state;
    if(result.cost!=null)fresh.cost=Number(result.cost);
    this.sql.exec("UPDATE work SET card=? WHERE id=?",JSON.stringify(fresh),id);
    if(a.summary)return reply({state:fresh.state,cost:fresh.cost});
    return reply({...result,source:result.state==="done"?JSON.parse(current.source):null,
      resolved:fresh.resolved,published:fresh.published,publishing:fresh.publishing,linked:fresh.linked,pullTarget:fresh.pullTarget});
  }
}
