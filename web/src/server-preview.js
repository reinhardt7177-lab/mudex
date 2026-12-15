import {siteType} from "../public/site-paths.js";
import {finish} from "./runs.js";

const json=(value,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store"}});
const error=(status,message)=>json({error:message},status);
const gone=()=>error(410,"서버 미리보기가 종료됐습니다. 보관함에서 다시 실행하세요.");
const bytes=s=>new TextEncoder().encode(s).length;
const active=p=>p?.ticketHash&&p.deadline>Date.now()&&p.run?.server&&p.run.stage==="serve"&&p.run.state==="running";
const typeOK=t=>["application/json","application/x-www-form-urlencoded","text/plain"].includes(t);
function allowed({path,method,type,body}){
  if(typeof path!=="string"||path.length>2048||/[\\\s#\x00-\x1f\x7f]/.test(path))return false;
  if(path==="/")return method==="GET"&&body==="";
  if(!/^\/api(?:\/|\?|$)/.test(path)||new URL(path,"http://localhost").pathname!==path.split("?")[0])return false;
  return ["GET","POST","PUT","PATCH","DELETE"].includes(method)&&typeOK(type)&&
    typeof body==="string"&&bytes(body)<=65536&&(method!=="GET"||!body);
}

// Only in-flight messages live here. Nothing is persisted or replayed after eviction.
export class ServerPreview {
  constructor(vault){
    this.vault=vault;
    this.queue=new Map();
    this.waiters=new Map();
  }
  close(id){
    this.waiters.get(id)?.();
    for(const pending of this.queue.values())if(pending.run===id)pending.complete(gone());
  }
  page(a){
    const p=typeof a.id==="string"&&this.vault.get(a.id);
    if(!p)return error(404,"보관함에 해당 프로젝트가 없습니다.");
    if(!active(p)||p.rev!==a.rev||p.run.id!==a.runId)return gone();
    if(a.action==="serverStatus")return json({until:p.deadline});
    if(a.action==="serverPage"){
      const source=this.vault.files(p.id,"source");
      const prefix=source.some(f=>f.path.startsWith("public/"))?"public/":"";
      const files=source.filter(f=>f.path.startsWith(prefix)).map(f=>({path:f.path.slice(prefix.length),data:f.data}))
        .filter(f=>siteType(f.path)&&!/^server\.[cm]?js$/i.test(f.path));
      return json({files,until:p.deadline});
    }
    if(!allowed(a))return error(400,"/api 경로와 요청 형식을 확인하세요. 본문은 최대 64KB입니다.");
    if(this.queue.size>=6||p.run.calls>=120)return error(429,"동시에 6개, 한 실행당 120개까지 요청할 수 있습니다.");
    p.run.calls++;this.vault.set(p);
    const id=crypto.randomUUID(),run=p.run.id;
    const {path,method,body}=a;
    const job={id,path,method,body,type:typeOK(a.type)?a.type:"text/plain"};
    return new Promise(resolve=>{
      const complete=response=>{clearTimeout(timer);this.queue.delete(id);resolve(response);};
      const timer=setTimeout(()=>complete(active(this.vault.get(p.id))?error(504,"서버가 응답하지 않습니다."):gone()),Math.min(16000,p.deadline-Date.now()));
      this.queue.set(id,{job,run,complete});
      this.waiters.get(run)?.();
    });
  }
  async agent(id,secret,input){
    const v=this.vault,p=v.get(id);
    if(!p?.run?.server||p.ticketHash!==secret||p.deadline<=Date.now())return error(403,"실행 권한이 만료됐습니다.");
    const run=p.run.id,owner=v.get("owner");
    if(input.closed||input.error){
      this.close(run);
      finish(owner,p,p.run.state==="stopping"?"cancelled":input.error?"failed":"expired");
      v.set(p);v.set(owner);
      return json({ok:true});
    }
    if(p.run.state==="stopping")return json({stop:true});
    if(input.ready&&p.run.stage==="install"){
      p.deadline=owner.slot.until=Math.min(p.deadline,Date.now()+300000);
      Object.assign(p.run,{stage:"serve",calls:0,until:p.deadline});
      v.set(p);v.set(owner);
      return json({until:p.deadline,remaining:p.deadline-Date.now()});
    }
    if(!active(p)||input.ready)return error(409,"서버 실행 순서를 확인하세요.");
    if(input.reply){
      const {id,status,type,body}=input.reply;
      const pending=this.queue.get(id);
      if(!pending?.sent||pending.run!==run)return gone();
      const ok=Number.isInteger(status)&&status>=200&&status<=599&&typeof body==="string"&&bytes(body)<=524288;
      pending.complete(ok?json({status,type:typeOK(type)||type==="text/html"?type:"text/plain",body}):error(502,"응답이 잘못됐거나 512KB를 초과했습니다."));
      return json({ok:true});
    }
    if(!input.poll||this.waiters.has(run))return error(409,"이미 요청을 확인 중입니다.");
    const next=()=>Array.from(this.queue.values()).find(q=>q.run===run&&!q.sent);
    if(!next())await new Promise(resolve=>{
      const wake=()=>{clearTimeout(timer);this.waiters.delete(run);resolve();};
      const timer=setTimeout(wake,Math.min(4000,p.deadline-Date.now()));
      this.waiters.set(run,wake);
    });
    const live=v.get(id);
    if(!active(live)||live.run.id!==run)return json({stop:true});
    const pending=next();
    if(pending)pending.sent=true;
    return json({job:pending?.job,remaining:live.deadline-Date.now()});
  }
}
