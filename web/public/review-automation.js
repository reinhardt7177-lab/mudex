import {reviewScope} from "./inbox.js";

const interval=180000;
const eligible=(repo,pr)=>pr.state==="open"&&!pr.draft&&pr.head?.repo?.full_name?.toLowerCase()===repo.toLowerCase()&&/^[0-9a-f]{40}$/i.test(pr.head.sha);
export function autoReviews(space,valid,changed){
  let current=null,timer,version=0;
  const active=watch=>current===watch&&valid();
  function clear(){
    clearTimeout(timer);current=null;version++;changed();
  }
  async function stop(){
    const session=current?.session;
    clear();
    if(session&&valid())await space.request("taskPause",{session});
  }
  function schedule(watch){
    clearTimeout(timer);
    if(active(watch))timer=setTimeout(()=>scan(watch),interval);
  }
  async function start(client,repo,cap){
    if(!valid())throw Error("개인 키로 로그인한 뒤 다시 연결하세요.");
    if(!Number.isInteger(cap)||cap<1||cap>10)throw Error("최근 24시간 한도를 1~10회로 정하세요.");
    if(!confirm(repo+" 자동 리뷰를 시작할까요?\n이 탭에서 3분마다 새 PR과 커밋을 확인합니다. 포크와 초안은 제외합니다.\n지원하는 변경 패치를 최대 16개까지 AI에 보내며 최근 24시간 전체 한도는 "+cap+"회입니다. 민감한 내용이 포함될 수 있으니 허용한 저장소만 사용하세요. 사용료가 차감되며 댓글은 자동 게시하지 않습니다.\n기존 자동 리뷰 연결은 중지됩니다."))return;
    const generation=++version;
    const pulls=await client.openHeads(repo);
    if(version!==generation||!valid())return;
    const rule=await space.request("taskWatch",{repo,cap});
    if(version!==generation||!valid())return;
    const seen=new Set(pulls.filter(p=>eligible(repo,p)).map(p=>p.head.sha));
    current={...rule,repo,client,seen,note:"기존 커밋 "+seen.size+"개 제외 · 새 변경 대기"};
    schedule(current);changed();
  }
  async function scan(watch=current){
    if(!watch||watch.busy)return;
    if(!active(watch)){if(current===watch)clear();return;}
    clearTimeout(timer);
    watch.busy=true;watch.note="변경 확인 중…";changed();
    const {repo,session,client,seen}=watch;
    try{
      const rule=await space.request("taskWatchStatus",{session});
      if(!active(watch))return;
      if(!rule.active){clear();return;}
      watch.used=rule.used;
      if(rule.used>=rule.cap){watch.note="한도 도달 · 추가 요청 중지";return;}
      const pulls=await client.openHeads(repo);
      let submitted=0,skipped=0,deferred=0;
      for(const pr of pulls){
        if(!active(watch))return;
        if(!eligible(repo,pr)||seen.has(pr.head.sha))continue;
        const {sha,ref:branch}=pr.head;
        let patch;
        try{patch=await client.reviewFiles(repo,pr.number,sha,true);}
        catch(e){
          // One closed, changed or missing PR must not starve the remaining queue.
          if(e.code==="PR_CHANGED"||e.status===404){deferred++;continue;}
          throw e;
        }
        if(!active(watch))return;
        const files=reviewScope(patch.files);
        if(!files.length){skipped++;seen.add(sha);continue;}
        try{
          const result=await space.request("taskAuto",{id:crypto.randomUUID(),session,number:pr.number,meta:{repo,sha,branch},files});
          if(!active(watch))return;
          watch.used++;submitted++;seen.add(sha);
          changed(result.task);
          if(watch.used>=watch.cap)break;
        }catch(e){
          if(e.status===409&&e.message.includes("이미 자동 리뷰")){seen.add(sha);continue;}
          throw e;
        }
      }
      watch.note=submitted?"리뷰 "+submitted+"건 접수":skipped?"검토할 패치 없음 · "+skipped+"건 제외":"새 변경 없음";
      if(deferred)watch.note+=" · 변경 또는 접근 불가 "+deferred+"건 보류";
      if(watch.used>=watch.cap)watch.note+=" · 한도 도달";
    }catch(e){
      watch.note=e.message;
      if(e.status===403&&e.message.includes("중지")&&current===watch)clear();
    }finally{
      watch.busy=false;
      if(active(watch)){watch.last=Date.now();changed();schedule(watch);}
    }
  }
  return {get current(){return current;},start,stop,clear,scan};
}

export function watchPanel({root,watcher,repo,client,personal,action,esc}){
  if(!personal){
    root.innerHTML="<small>개인 보관함으로 전환하면 자동 리뷰를 설정할 수 있습니다.</small>";
    return;
  }
  root.innerHTML='<details class="watchSetup"><summary>PR 자동 리뷰 · 선택</summary>'+
    '<p>이 탭이 열린 동안 한 저장소의 새 PR과 커밋을 3분마다 확인합니다. 초안·포크는 제외하며 GitHub 토큰을 저장하지 않습니다.</p>'+
    '<label>최근 24시간 한도 · 개인 키 기준<select id="watchCap">'+[1,2,3,5,10].map(n=>'<option value="'+n+'" '+(n===3?"selected":"")+'>'+n+'회</option>').join("")+'</select></label>'+
    '<small>최대 16개 파일 · 패치 96KB · 모델 사용료 추가 · 댓글은 직접 승인</small>'+
    '<button id="watchStart">'+esc(repo)+' 자동 리뷰 켜기</button></details>';
  action("#watchStart",async()=>{
    await watcher.start(client,repo,Number(root.querySelector("#watchCap").value));
    if(watcher.current)root.querySelector("details").open=false;
  });
}

export function watchStatus(root,watcher,report){
  if(!root)return;
  const watch=watcher.current;
  root.hidden=!watch;
  if(!watch){root.replaceChildren();return;}
  root.innerHTML='<div><b></b><small role="status"></small></div><button id="watchScan">지금 확인</button><button id="watchPause">일시 중지</button>';
  root.querySelector("b").textContent="자동 리뷰 · "+watch.repo;
  const stamp=watch.last?new Date(watch.last).toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit"})+" · ":"";
  root.querySelector("small").textContent=stamp+watch.note+" · "+watch.used+"/"+watch.cap+"회";
  root.querySelector("#watchScan").disabled=!!watch.busy;
  root.querySelector("#watchScan").onclick=()=>watcher.scan();
  root.querySelector("#watchPause").onclick=()=>watcher.stop().catch(e=>report(e.message));
}
