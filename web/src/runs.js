import {installMode,validEnvironment} from "../public/environment.js";
// All calls run inside the vault transaction. Reservations survive a project deletion.
const windowMs=86400000, maxRuns=10;
const recent=owner=>(owner.runs||[]).filter(r=>r.at>Date.now()-windowMs);
export function usage(owner){
  const runs=recent(owner);
  const active=owner.slot?.until>Date.now()?owner.slot:null;
  return {limit:maxRuns,remaining:maxRuns-runs.length,activeUntil:active?.until,
    resetAt:runs.length>=maxRuns?runs[0].at+windowMs:null};
}
export function runView(p){
  if(p.ticketHash&&p.deadline<=Date.now()&&p.run)return {...p.run,state:"expired",ended:p.deadline};
  if(p.ticketHash&&p.run?.server&&p.run.stage==="serve")return {...p.run,remaining:Math.max(0,p.deadline-Date.now())};
  return p.run;
}
export function saveEnvironment(record,request,active){
  if(active)return [409,"실행이 끝난 후 환경을 변경하세요."];
  if(request.version!==(record.environmentVersion||0))return [409,"다른 기기에서 환경을 변경했습니다. 다시 열어 주세요."];
  if(request.environment!==null&&!validEnvironment(request.environment))return [400,"저장소, 설치 방식, 검사 동작을 확인하세요."];
  record.environment=request.environment;
  record.environmentVersion=request.version+1;
}
export function reserve(owner,p,hash,runId,end,environment){
  const now=Date.now();
  if(owner.slot?.until>now)return [409,"이미 실행 중인 프로젝트가 있습니다."];
  if(!p.paths.includes("package.json")||typeof hash!=="string"||!/^[a-f0-9]{64}$/.test(hash))return [400,"실행 설정을 확인하세요."];
  if(environment!=null&&!validEnvironment(environment))return [400,"실행 환경을 확인하세요."];
  let install;
  try{install=installMode(environment?.install||"auto",p.paths);}catch(e){return [400,e.message];}
  const cache=install==="ci"&&environment?.cache?"pending":"off";
  const runs=recent(owner);
  if(runs.length>=maxRuns)return [429,"최근 24시간의 실행 한도를 모두 사용했습니다."];
  if(runs.some(r=>r.hash===hash))return [409,"이미 사용한 실행 권한입니다."];
  const until=Math.min(now+900000,end||Infinity);
  if(until<=now)return [403,"연수가 종료되었습니다."];
  owner.runs=[...runs,{at:now,hash}];
  owner.slot={id:runId,until};
  p.ticketHash=hash;p.deadline=until;
  p.run={install,cache,id:runId,started:now,stage:"queued",state:"running",rev:p.rev};
  delete p.error;
}
export function finish(owner,p,state){
  if(owner.slot?.id===p.run?.id)delete owner.slot;
  if(p.run)Object.assign(p.run,{state,ended:Date.now()});
  delete p.ticketHash;delete p.deadline;
}
export function advance(run,input){
  if(!input&&run.stage==="queued"){
    run.stage="install";
  }else if(input?.stage==="test"&&run.stage==="install"){
    run.stage="test";
  }else if(input?.stage==="build"&&(
    run.stage==="test"&&input.tests==="passed"||
    run.stage==="install"&&input.tests==="skipped")){
    run.stage="build";run.tests=input.tests;
  }else return false;
  return true;
}
