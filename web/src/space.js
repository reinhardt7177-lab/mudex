import {ServerPreview} from "./server-preview.js";
import {usage,reserve,saveEnvironment,finish,runView,advance} from "./runs.js";
import {Trials} from "./trials.js";
import {PersonalTasks} from "./personal.js";
import {DEFAULT_MODEL} from "../public/models.js";
import {sourcePath,siteType} from "../public/site-paths.js";

const app="https://mudex.mumuworld.com";
const host="https://mudex-web.reinhardt7177.workers.dev";
const relay="https://nqspbiprvsbjluqpjvpo.supabase.co/functions/v1/mudex-relay/status";
const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const fail=(status,error)=>json({error},status);
const missing=()=>fail(404,"항목이 없거나 보관 시간이 끝났습니다.");
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
const nonce=()=>hex(crypto.getRandomValues(new Uint8Array(24)));
const hash=async value=>hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))));
// The published page has an opaque origin. Keep ordinary quiz storage local to that page.
const memoryStore=`<script>(()=>{for(const key of ["localStorage","sessionStorage"]){
  const values=new Map();
  try{Object.defineProperty(window,key,{value:{getItem:k=>values.get(String(k))??null,
    setItem:(k,v)=>values.set(String(k),String(v)),removeItem:k=>values.delete(String(k)),clear:()=>values.clear(),
    key:n=>Array.from(values.keys())[n]??null,get length(){return values.size}}})}catch{}
}})();</script>`;
const MAX=8*1024*1024;
const day=86400000;
async function payload(req){
  if(Number(req.headers.get("content-length"))>MAX)throw Error("size");
  const bytes=await req.arrayBuffer();
  if(bytes.byteLength>MAX)throw Error("size");
  return JSON.parse(new TextDecoder().decode(bytes));
}

export async function spaceRequest(req,env){
  const u=new URL(req.url);
  let bucket,access;
  if(u.pathname==="/space/account"&&u.origin===app){
    if(req.method!=="POST" || (req.headers.has("origin")&&req.headers.get("origin")!==app))return fail(403,"요청 출처를 확인하세요.");
    const key=req.headers.get("X-Mudex-Key")||"",auth=req.headers.get("Authorization")||"";
    if(!/^[0-9a-f]{64}$/.test(key)||!/^Bearer [\w-]{3,128}$/.test(auth))return fail(401,"개인 키와 연수 코드를 확인하세요.");
    const valid=await fetch(relay,{headers:{Authorization:auth},redirect:"manual"});
    if(!valid.ok)return fail(403,"연수 코드가 만료됐거나 사용이 중단되었습니다.");
    access=await valid.json();
    bucket=await hash("mudex-v1:"+key);
  }else{
    const match=u.pathname.match(/^\/(out|build-agent)\/([a-f0-9]{64})\/([a-f0-9]{48})(\/.*)?$/);
    if(!match)return missing();
    if(match[1]==="out"?(u.origin!==host||req.method!=="GET"):(u.origin!==app||!["GET","POST"].includes(req.method)))return missing();
    bucket=match[2];
  }
  const headers=new Headers({"X-Bucket":bucket});
  if(access){
    const end=Math.min(...[access.cohort?.ends_at,access.expires_at].map(x=>Date.parse(x)).filter(Number.isFinite));
    if(end<=Date.now())return fail(403,"연수 기간이 종료됐습니다.");
    if(Number.isFinite(end))headers.set("X-Ends",String(end));
    if(access.models?.includes(DEFAULT_MODEL))headers.set("X-Model-Ready","1");
    headers.set("Authorization",req.headers.get("Authorization"));
  }
  if(u.pathname.startsWith("/build-agent/"))headers.set("Authorization",req.headers.get("Authorization")||"");
  const stub=env.VAULT.get(env.VAULT.idFromName(bucket));
  return stub.fetch(new Request(req,{headers}));
}

function validate(files,built=false){
  if(!Array.isArray(files)||!files.length||files.length>160)return false;
  const seen=new Set();
  for(const f of files){
    if(!f||!(built?siteType(f.path,true):sourcePath(f.path))||seen.has(f.path.toLowerCase())||
      typeof f.data!=="string"||f.data.length%4||/[^A-Za-z0-9+/=]/.test(f.data))return false;
    try{atob(f.data);}catch{return false;}
    seen.add(f.path.toLowerCase());
  }
  return true;
}

// A private key routes to one object. Neither that key nor the training code reaches storage.
export class WorkspaceVault {
  constructor(ctx,env){
    this.server=new ServerPreview(this);
    this.tasks=new PersonalTasks(ctx.storage,env);
    this.store=ctx.storage;
    this.sql=ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS meta (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS parts (project TEXT, kind TEXT, path TEXT, n INTEGER, data TEXT, PRIMARY KEY(project,kind,path,n))");
    this.trials=new Trials(this,validate,nonce);
  }
  rows(q,...args){return Array.from(this.sql.exec(q,...args));}
  get(id){return JSON.parse(this.rows("SELECT data FROM meta WHERE id=?",id)[0]?.data||"null");}
  set(p){this.sql.exec("INSERT OR REPLACE INTO meta VALUES (?,?)",p.id,JSON.stringify(p));}
  projects(){return this.rows("SELECT data FROM meta WHERE id!='owner'").map(r=>JSON.parse(r.data));}
  put(id,kind,files){
    this.sql.exec("DELETE FROM parts WHERE project=? AND kind=?",id,kind);
    for(const f of files)for(let n=0;n===0||n*900000<f.data.length;n++){
      this.sql.exec("INSERT INTO parts VALUES (?,?,?,?,?)",id,kind,f.path,n,f.data.slice(n*900000,(n+1)*900000));
    }
  }
  files(id,kind){
    const files=new Map();
    for(const row of this.rows("SELECT path,data FROM parts WHERE project=? AND kind=? ORDER BY rowid",id,kind))
      files.set(row.path,(files.get(row.path)||"")+row.data);
    return [...files].map(([path,data])=>({path,data}));
  }
  async alarm(){await this.tasks.purge();}
  async fetch(req){
    let input;
    if(req.method==="POST"){
      try{input=await payload(req);}catch{return fail(400,"요청 형식 또는 크기를 확인하세요. 인코딩 후 최대 8MB입니다.");}
      if(!input||typeof input!=="object")return fail(400,"요청 형식을 확인하세요.");
    }
    const url=new URL(req.url),bucket=req.headers.get("X-Bucket");
    const [ ,route,,token,...rest]=url.pathname.split("/");
    if(route==="space"&&typeof input?.action==="string"&&input.action.startsWith("check"))return this.trials.handle(input,req.headers);
    if(route==="space"&&typeof input?.action==="string"&&input.action.startsWith("task")){
      if(!this.get("owner"))return missing();
      return this.tasks.handle(input,req.headers);
    }
    if(route==="out")return this.serve(url,token,rest);
    const secret=route==="build-agent"?await hash(req.headers.get("authorization")||""):null;
    if(route==="space"&&["serverPage","serverCall","serverStatus"].includes(input?.action))return this.server.page(input);
    if(route==="build-agent"&&input&&this.get(token)?.run?.server&&!input.heartbeat)return this.server.agent(token,secret,input);
    return this.store.transactionSync(()=>route==="build-agent"?this.runner(token,secret,input):this.account(bucket,input,Number(req.headers.get("X-Ends"))));
  }
  serve(url,token,rest){
    const p=this.projects().find(p=>p.live===token || (p.temp===token&&Date.now()<p.until));
    if(!p)return missing();
    if(!rest.length)return Response.redirect(url.href.split("?")[0]+"/",302);
    let path;
    try{path=decodeURIComponent(rest.join("/"));}catch{return missing();}
    if(path.endsWith("/")||!path)path+="index.html";
    const kind=p.live===token?"live":"preview";
    const type=siteType(path,true);
    if(!type)return missing();
    const rows=this.rows("SELECT data FROM parts WHERE project=? AND kind=? AND path=? ORDER BY n",p.id,kind,path);
    if(!rows.length)return missing();
    const raw=atob(rows.map(r=>r.data).join(""));
    let bytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
    if(type.startsWith("text/")||type==="application/json"){
      const prefix=url.pathname.split("/").slice(0,4).join("/");
      let body=new TextDecoder().decode(bytes).replaceAll("/__mudex__",prefix);
      if(type==="text/html")body=body.replace(/(\s(?:src|href|poster)=["'])\/(?!\/|out\/)/gi,"$1"+prefix+"/");
      if(type==="text/html"){
        const head=body.match(/^(?:\\s*<!doctype[^>]*>)?(?:\\s*<html[^>]*>)?(?:\\s*<head[^>]*>)?/i)[0];
        body=head+memoryStore+body.slice(head.length);
      }
      bytes=new TextEncoder().encode(body);
    }
    return new Response(bytes,{headers:{"Content-Type":type+(type.startsWith("text/")?"; charset=utf-8":""),
      "Cache-Control":"no-store","Content-Security-Policy":"sandbox allow-scripts; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Access-Control-Allow-Origin":"*"}});
  }
  runner(id,secret,input){
    const p=this.get(id)||this.trials.get(id);
    const save=()=>p.task?this.trials.save(p):this.set(p);
    if(!p?.ticketHash||p.ticketHash!==secret||Date.now()>=p.deadline)return fail(403,"실행 권한이 만료됐습니다.");
    const owner=this.get("owner");
    if(!p.run)return fail(409,"기존 빌드입니다. 새 실행 환경으로 다시 시작하세요.");
    const stopping=p.run.state==="stopping";
    if(input?.heartbeat===true){
      if(p.run.stage==="install"&&p.run.cache==="pending"&&["hit","miss","off"].includes(input.cache)){
        p.run.cache=input.cache;save();
      }
      return json({stop:stopping});
    }
    if(input?.error===true){
      finish(owner,p,stopping?"cancelled":"failed");
    }else if(p.run.server&&input){return fail(409,"서버 실행 순서를 확인하세요.");
    }else if(stopping){
      return fail(409,"중지 요청이 접수되었습니다.");
    }else if(!input||input.stage){
      if(!advance(p.run,input))return fail(409,"실행 순서가 맞지 않습니다.");
      save();
      return json(input?{ok:true}:{server:p.run.server,files:this.files(p.id,"source"),install:p.run.install,
        cacheScope:p.run.cache==="pending"?p.cacheScope||p.id:undefined});
    }else{
      if(p.run.stage!=="build")return fail(409,"테스트 결과를 먼저 확인하세요.");
      if(!validate(input.files,true)||!input.files.some(f=>f.path==="index.html"))return fail(400,"빌드 출력 파일이 올바르지 않습니다.");
      this.put(id,"preview",input.files);
      delete p.temp;delete p.until;p.built=p.rev;
      finish(owner,p,"done");
    }
    if(p.task)this.put(id,"source",[]);
    this.set(owner);save();
    return json({ok:true});
  }
  account(bucket,a,end){
    const owner=this.get("owner");
    const link=t=>host+"/out/"+bucket+"/"+t+"/";
    const view=p=>({id:p.id,name:p.name,environment:p.environment,environmentVersion:p.environmentVersion||0,rev:p.rev,updated:p.updated,paths:p.paths,built:p.built===p.rev,
      run:runView(p),building:!!p.ticketHash&&p.deadline>Date.now(),error:p.ticketHash&&p.deadline<=Date.now()?"빌드 시간이 초과됐습니다.":p.error,
      preview:p.temp&&Date.now()<p.until?link(p.temp):null,until:p.until,url:p.live?link(p.live):null,published:p.published});
    const name=String(a.name||"").trim().slice(0,60);
    if(a.action==="create"){
      if(owner||!name)return fail(409,"새 개인 키와 계정 이름이 필요합니다.");
      this.set({id:"owner",name});return json({name,projects:[]});
    }
    if(!owner)return missing();
    if(a.action==="list")return json({name:owner.name,usage:usage(owner),projects:this.projects().map(view).sort((a,b)=>b.updated-a.updated)});
    if(a.id!=null&&!/^[a-f0-9]{48}$/.test(a.id))return missing();
    let p=a.id?this.get(a.id):null;
    if(a.action==="save"&&!a.id){
      if(this.projects().length>=10)return fail(409,"계정당 프로젝트 10개까지 보관합니다.");
      p={id:nonce(),rev:0};
    }
    if(!p)return missing();
    if(a.action==="load")return json({project:view(p),files:this.files(p.id,"source")});
    if(p.rev!==(a.rev??0))return fail(409,"다른 기기에서 수정했습니다. 목록을 새로 고친 뒤 사본으로 여세요.");
    if(a.action==="inspectStatus")return json({ok:true});
    if(a.action==="inspect"){
      const built=p.paths.includes("package.json");
      if(built&&p.built!==p.rev)return fail(409,"현재 버전을 먼저 빌드하세요.");
      const files=this.files(p.id,built?"preview":"source").filter(f=>siteType(f.path,built));
      if(!files.some(f=>f.path==="index.html"))return fail(400,"루트에 index.html이 필요합니다.");
      return json({files});
    }
    if(a.action==="delete"){
      if(p.run?.server)this.server.close(p.run.id);
      this.sql.exec("DELETE FROM parts WHERE project=?",p.id);
      this.sql.exec("DELETE FROM meta WHERE id=?",p.id);
      return json({ok:true});
    }
    if(a.action==="save"){
      if(p.ticketHash&&p.deadline>Date.now())return fail(409,"실행이 끝난 뒤 저장하거나 별도 프로젝트로 저장하세요.");
      if(!name||!validate(a.files))return fail(400,"지원하는 파일을 1~160개 선택하세요.");
      this.put(p.id,"source",a.files);
      this.put(p.id,"preview",[]);
      p={id:p.id,name,environment:p.environment,environmentVersion:p.environmentVersion,rev:p.rev+1,updated:Date.now(),paths:a.files.map(f=>f.path),live:p.live,published:p.published};
    }else if(a.action==="environment"){
      const problem=saveEnvironment(p,a,p.ticketHash&&p.deadline>Date.now());
      if(problem)return fail(...problem);
    }else if(["build","serverStart","serverCheck"].includes(a.action)){
      if(a.action!=="build"){
        const manifest=this.files(p.id,"source").find(f=>f.path==="package.json");
        let start;
        try{start=JSON.parse(atob(manifest.data)).scripts.start;}catch{}
        if(typeof start!=="string"||!start.trim())return fail(400,"package.json에 start 스크립트가 필요합니다.");
        if(a.action==="serverCheck")return json({ok:true});
      }
      if(this.projects().some(x=>x.ticketHash&&x.deadline>Date.now()))return fail(409,"이미 실행 중인 프로젝트가 있습니다.");
      const problem=reserve(owner,p,a.ticketHash,nonce(),end,a.environment??p.environment);
      if(problem)return fail(...problem);
      if(a.action==="serverStart"){p.run.server=true;p.run.cache="off";}
      this.set(owner);this.set(p);
      return json({project:view(p),endpoint:app+"/build-agent/"+bucket+"/"+p.id});
    }else if(a.action==="cancel"){
      if(!p.ticketHash||a.runId!==p.run?.id)return fail(409,"실행 상태가 변경됐습니다. 상태를 확인하세요.");
      if(!p.run||p.run.stage==="queued"||p.deadline<=Date.now())finish(owner,p,"cancelled");
      else p.run.state="stopping";
      if(p.run?.server)this.server.close(p.run.id);
      this.set(owner);
    }else if(a.action==="preview"||a.action==="deploy"){
      const built=p.paths.includes("package.json");
      if(built&&p.built!==p.rev)return fail(409,"현재 버전을 먼저 빌드하세요.");
      const kind=a.action==="preview"?"preview":"live";
      if(!built||kind==="live"){
        const files=this.files(p.id,built?"preview":"source").filter(f=>siteType(f.path,built));
        if(!files.some(f=>f.path==="index.html"))return fail(400,"루트에 index.html이 필요합니다.");
        this.put(p.id,kind,files);
      }
      if(kind==="live"){p.live??=nonce();p.published=p.rev;}
      else {p.temp=nonce();p.until=Date.now()+day;}
    }else if(a.action==="unpublish"){
      delete p.live;delete p.published;this.put(p.id,"live",[]);
    }else if(a.action==="revoke"){
      delete p.temp;delete p.until;
    }else return missing();
    this.set(p);
    return json({project:view(p)});
  }
}
