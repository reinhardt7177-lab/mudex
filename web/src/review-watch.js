import {reviewScope} from "../public/inbox.js";
import {DEFAULT_MODEL} from "../public/models.js";

const day=86400000;
const refuse=(status,error)=>Response.json({error},{status,headers:{"Cache-Control":"no-store"}});
const repoName=repo=>typeof repo==="string"&&repo.length<=160&&/^[\w-]+\/[\w-][\w.-]*$/.test(repo);

// Stored in the private vault. No GitHub credentials, patches or review text are stored here.
export class ReviewWatch {
  constructor(sql){
    this.sql=sql;
    sql.exec("CREATE TABLE IF NOT EXISTS watch (id INTEGER PRIMARY KEY, session TEXT, repo TEXT, cap INTEGER, until INTEGER)");
    sql.exec("CREATE TABLE IF NOT EXISTS reviewed (fingerprint TEXT PRIMARY KEY, at INTEGER)");
    sql.exec("CREATE INDEX IF NOT EXISTS review_usage ON reviewed(at)");
  }
  state(session){
    const rule=Array.from(this.sql.exec("SELECT repo,cap,until FROM watch WHERE id=1 AND session=? AND until>?",String(session||""),Date.now()))[0];
    const used=Array.from(this.sql.exec("SELECT count(*) AS n FROM reviewed WHERE at>?",Date.now()-day))[0].n;
    return {active:!!rule,used,...rule};
  }
  control(a,headers){
    let session=a.session;
    if(a.action==="taskWatch"){
      if(!repoName(a.repo)||!Number.isSafeInteger(a.cap)||a.cap<1||a.cap>10)return refuse(400,"저장소와 1~10회 사이의 한도를 확인하세요.");
      if(!headers.has("X-Model-Ready"))return refuse(403,"리뷰 모델을 사용할 수 없습니다.");
      session=crypto.randomUUID();
      this.sql.exec("INSERT OR REPLACE INTO watch VALUES (1,?,?,?,?)",session,a.repo.toLowerCase(),a.cap,Math.min(Date.now()+day,Number(headers.get("X-Ends"))||Infinity));
    }else if(a.action==="taskPause"){
      this.sql.exec("DELETE FROM watch WHERE session=?",String(session||""));
    }
    return Response.json({...this.state(session),session:a.action==="taskWatch"?session:undefined},{headers:{"Cache-Control":"no-store"}});
  }
  async submit(a,headers,tasks){
    const {repo,sha,branch}=a.meta||{};
    if(!repoName(repo)||typeof sha!=="string"||!/^[a-f0-9]{40}$/i.test(sha)||!Number.isSafeInteger(a.number)||a.number<1||
       !Array.isArray(a.files)||!a.files.length||a.files.length>16)return refuse(400,"자동 리뷰 대상과 커밋을 확인하세요.");
    const files=reviewScope(a.files);
    if(files.length!==a.files.length)return refuse(400,"자동 리뷰 범위에 포함할 수 없는 파일입니다.");
    const bytes=new TextEncoder().encode(repo.toLowerCase()+"@"+sha.toLowerCase());
    const digest=await crypto.subtle.digest("SHA-256",bytes);
    const fingerprint=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
    // No yield between checking the active rule and claiming this SHA inside taskSubmit.
    const rule=this.state(a.session);
    if(!rule.active||rule.repo!==repo.toLowerCase())return refuse(403,"이 저장소의 자동 리뷰가 중지됐습니다.");
    if(Array.from(this.sql.exec("SELECT 1 FROM reviewed WHERE fingerprint=?",fingerprint)).length)return refuse(409,"이미 자동 리뷰를 요청한 커밋입니다.");
    if(rule.used>=rule.cap)return refuse(429,"최근 24시간의 자동 리뷰 한도에 도달했습니다.");
    const prompt="자동 리뷰 · PR #"+a.number+" · "+sha.slice(0,7);
    return tasks.handle({action:"taskSubmit",id:a.id,number:a.number,meta:{repo,branch,sha},title:prompt,
      input:{model:DEFAULT_MODEL,prompt,files,review:true}},headers,null,fingerprint);
  }
}
