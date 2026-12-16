import {scoped} from "./account.js";
import {monitorServer,serverURL,serverScreen,serverControls,serverTarget,serving} from "./server-ui.js";
import {environmentEditor} from "./environment-ui.js";
import {runSettings,parseSteps} from "./environment.js";
import {privateDocument,mountPreview,checkDocument} from "./preview.js";
import {sourcePath,siteType} from "./site-paths.js";
import {buildClient} from "./build-client.js";
import {activeRuns,fileBlob,settings} from "./backend.js";

const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
const secret=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const digest=async text=>hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))));
async function encode(job,f){
  const file=await fileBlob(job.id,f.file);
  if(file.size!==f.size||file.lastModified!==f.lastModified)throw Error("파일이 변경됐습니다. 프로젝트를 다시 여세요.");
  const bytes=new Uint8Array(await file.arrayBuffer());
  let raw="";
  for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return {path:f.file,data:btoa(raw)};
}
export function setupSpace({state,saveProject,esc,icon}){
  const dialog=document.createElement("dialog");
  dialog.className="cloudPanel spacePanel";
  dialog.setAttribute("aria-label","프로젝트 동기화와 배포");
  dialog.innerHTML=`<header><b>동기화 · 배포</b><button id="closeSpace" aria-label="닫기">${icon("x",18)}</button></header><div class="cloudBody"></div><p class="spaceStatus" role="status"></p>`;
  document.body.append(dialog);
  const $=s=>dialog.querySelector(s),panel=$(".cloudBody"),status=$(".spaceStatus");
  let key="",identity="",account=null,busy=false,timer,scope="";
  const credentials=new Map(),connected=name=>credentials.has(name.toLowerCase());
  let detachServer,detachRun;
  function leavePreview(){
    detachRun?.();detachRun=null;
    detachServer?.();detachServer=null;
    if(serverTarget())history.replaceState(null,"",location.pathname+location.search);
    clearTimeout(timer);
    dialog.classList.remove("inspecting");
    $("#privateFrame")?.remove();
  }
  const notify=()=>document.dispatchEvent(new Event("mudex-account"));
  const clear=()=>{key=identity=scope="";credentials.clear();account=null;clearTimeout(timer);notify();};
  const busyUI=value=>{busy=value;dialog.toggleAttribute("aria-busy",value);panel.inert=value;};
  const action=(selector,fn)=>{
    const b=$(selector);
    if(!b)return;
    b.onclick=async()=>{
      if(busy)return;
      busyUI(true);status.textContent="처리 중…";
      try{await fn();if(status.textContent==="처리 중…")status.textContent="";}
      catch(e){status.textContent=e.message;}
      finally{busyUI(false);}
    };
  };
  async function request(action,body={},credential=key){
    if(!settings.code||identity!==settings.code)throw Error("연수 코드로 입장한 뒤 다시 열어 주세요.");
    if(!/^[a-f0-9]{64}$/.test(credential))throw Error("64자리 개인 키를 확인하세요.");
    const data=JSON.stringify({action,...body});
    if(new Blob([data]).size>8388608)throw Error("인코딩 후 8MB를 넘습니다. 파일 선택을 줄여 주세요.");
    const r=await fetch("/space/account",{method:"POST",signal:action==="serverStatus"?AbortSignal.timeout(6000):undefined,redirect:"error",cache:"no-store",headers:{"Content-Type":"application/json",Authorization:"Bearer "+identity,"X-Mudex-Key":credential},body:data});
    const result=await r.json().catch(()=>null);
    if(!r.ok||!result)throw Object.assign(Error(result?.error||"저장소에 연결하지 못했습니다."),{status:r.status});
    return result;
  }
  $("#closeSpace").onclick=()=>{if(!busy)dialog.close();};
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  dialog.onclose=()=>{leavePreview();panel.replaceChildren();status.textContent="";};
  document.querySelector("#openSpace").onclick=async()=>{
    document.body.classList.remove("drawer");
    if(identity!==settings.code)clear();
    identity=settings.code;
    dialog.showModal();
    if(!key)return login();
    panel.textContent="보관함을 확인하고 있습니다…";
    busyUI(true);
    try{await refresh();}catch(e){clear();identity=settings.code;login();status.textContent=e.message;}
    finally{busyUI(false);}
  };
  function followLink(){
    if(!serverTarget()||!settings.code||busy)return;
    if(!dialog.open)document.querySelector("#openSpace").click();
    else if(key)refresh().catch(e=>status.textContent=e.message);
  }
  window.addEventListener("hashchange",followLink);
  if(serverTarget())setTimeout(followLink,0);
  async function connect(k,name){
    const result=await request(name?"create":"list",{name},k);
    key=k;account=result;scope=(await digest(k)).slice(0,20);notify();
    if(!name)return serverTarget()?showProjects():home();
    panel.innerHTML=`<h2>개인 키를 보관하세요</h2><p>다른 기기에서도 같은 키로 로그인합니다. 키를 잃어버리면 복구할 수 없습니다. 다른 사람에게 공유하지 마세요.</p>
    <label>내 개인 키<input id="issuedKey" readonly value="${k}" spellcheck="false"></label>
    <div class="cloudActions"><button id="copyKey">키 복사</button><button id="keySaved" class="solid">보관했어요</button></div>`;
    action("#copyKey",async()=>{await navigator.clipboard.writeText(key);status.textContent="키를 복사했습니다. 비밀번호 관리자에 보관하세요.";});
    action("#keySaved",home);
  }
  function login(){
    panel.innerHTML=`<h2>내 프로젝트 보관함</h2>
      <p>연수 코드로 입장한 뒤 개인 키로 로그인하세요. 이 탭을 새로 고치거나 닫으면 개인 키가 지워집니다.</p>
      <label>개인 키<input type="password" autocomplete="off" id="accountKey" placeholder="발급받은 64자리 키"></label>
      <button class="solid" id="loginAccount">로그인</button>
      <hr><h3>처음 사용하시나요?</h3>
      <label>계정 이름<input id="accountName" maxlength="60" placeholder="예) 나의 작업실"></label>
      <button id="createAccount">개인 키 발급</button>`;
    action("#loginAccount",()=>connect($("#accountKey").value.trim()));
    action("#createAccount",()=>{
      const name=$("#accountName").value.trim();
      if(!name)throw Error("이름을 입력하세요.");
      return connect(secret(),name);
    });
  }
  const binding=id=>scoped("sync."+scope+"."+id);
  const bind=(id,p)=>localStorage.setItem(binding(id),JSON.stringify({id:p.id,rev:p.rev}));
  async function refresh(id){
    account=await request("list");
    return showProjects(id);
  }
  async function showProjects(id){
    const link=serverTarget();
    if(link&&!id){
      const found=account.projects.find(p=>p.id===link[1]&&p.run?.id===link[2]&&serving(p));
      if(found){
        try{return await inspectServer(found);}catch(e){detail(found);status.textContent=e.message;return;}
      }
      home();status.textContent="이 계정에서 열 수 없거나 종료된 서버입니다.";return;
    }
    const p=account.projects.find(p=>p.id===id);
    if(p)detail(p);else home();
  }
  function home(){
    leavePreview();
    const job=state.job;
    const files=(job?.files||[]).filter(f=>sourcePath(f.file));
    const ref=job&&JSON.parse(localStorage.getItem(binding(job.id))||"null");
    const linked=account.projects.find(p=>p.id===ref?.id);
    const stale=linked&&linked.rev!==ref.rev;
    const skipped=(job?.files.length||0)-files.length;
    panel.innerHTML=`<div class="spaceBar"><b>${esc(account.name)}</b><button id="refreshSpaces">새로 고침</button><button id="spaceLogout">로그아웃</button></div>
    <button id="accountTasks" class="taskDoor"><span><b>내 클라우드 작업</b><small>다른 기기에서 이어서 수정</small></span>›</button>
    ${job?`<h2>${esc(job.id)}</h2>
    <p>선택한 파일을 비공개로 저장합니다. 대화·설정·숨김 파일은 제외합니다. 새 버전은 선택한 파일만 포함하며 기존 배포는 유지됩니다.</p>
    ${stale?'<p class="attention">다른 기기에서 저장한 버전이 있습니다. 아래에서 새 버전을 열거나 별도 프로젝트로 저장하세요.</p>':""}
    <details><summary id="spaceCount"></summary><div class="fileOptions">${files.map((f,i)=>`<label><input data-src="${i}" type="checkbox" checked>${esc(f.file)}<small>${Math.ceil(f.size/1024)} KB</small></label>`).join("")}</div></details>
    <p>최대 160개 · 인코딩 후 8MB · 인증 정보와 개인정보는 선택하지 마세요.</p>
    <div class="cloudActions">${linked?'<button id="saveAsSpace">별도 저장</button>':""}<button id="pushSpace" class="solid" ${!files.length||stale?"disabled":""}>${linked?"새 버전 저장":"보관함에 저장"}</button></div>`:'<p>코딩 프로젝트를 열면 이곳에서 저장할 수 있습니다.</p>'}
    <hr><h3>내 프로젝트 <small>${account.projects.length} / 10</small></h3>
    ${account.projects.map(p=>`<button class="remoteJob" data-space-id="${p.id}"><span>${esc(p.name)}<small>v${p.rev} · ${p.paths.length}개 · ${new Date(p.updated).toLocaleDateString("ko-KR")}</small></span><b>${p.building?"실행 중":p.url?"배포 중":p.preview?"미리보기":"비공개"} ›</b></button>`).join("")||"<p>아직 저장한 프로젝트가 없습니다.</p>"}`;
    panel.scrollTop=0;
    action("#accountTasks",()=>{dialog.close();document.querySelector("#openCloud").click();});
    action("#refreshSpaces",()=>refresh());
    action("#spaceLogout",()=>{clear();identity=settings.code;login();});
    for(const p of account.projects)action('[data-space-id="'+p.id+'"]',()=>detail(p));
    if(!job)return;
    const chosen=()=>Array.from(panel.querySelectorAll("[data-src]:checked"),b=>files[Number(b.dataset.src)]);
    const update=()=>{$("#spaceCount").textContent="파일 선택 · "+chosen().length+"개 · 제외 "+(skipped+files.length-chosen().length)+"개";};
    panel.querySelector("details").onchange=update;update();
    async function push(link){
      if(activeRuns().some(r=>r.id===job.id)||state.uploading||state.sending)throw Error("작업이 끝난 후 저장하세요.");
      const list=chosen();
      if(!list.length||list.length>160||list.reduce((n,f)=>n+f.size,0)>6291456)throw Error("1~160개, 원본 합계 6MB 이내로 선택하세요.");
      if(link&&!confirm("보관함의 v"+link.rev+" 소스를 선택한 파일로 교체할까요? 이전 소스와 미리보기 링크는 사라집니다."))return;
      const files=await Promise.all(list.map(f=>encode(job,f)));
      const {project}=await request("save",{id:link?.id,rev:link?.rev,files,name:link?.name||job.id});
      bind(job.id,project);await refresh(project.id);
    }
    action("#pushSpace",()=>push(linked));action("#saveAsSpace",()=>push(null));
  }
  async function inspect(p){
    const {id,rev}=p;
    const result=await request("inspect",{id,rev});
    const html=await privateDocument(result.files);
    dialog.classList.add("inspecting");
    panel.innerHTML=`<div class="spaceBar"><button id="endPrivate">‹ 돌아가기</button><b>${esc(p.name)} · v${rev}</b><small>나만 보기</small></div>
      <iframe sandbox="allow-scripts" title="비공개 실행 화면" id="privateFrame"></iframe>`;
    const frame=$("#privateFrame");
    action("#endPrivate",()=>{leavePreview();return refresh(id);});
    const verify=async()=>{
      if(!frame.isConnected)return;
      try{
        await request("inspectStatus",{id,rev});
        if(frame.isConnected)timer=setTimeout(verify,30000);
      }catch(e){
        if(!frame.isConnected)return;
        leavePreview();status.textContent=e.message;
      }
    };
    timer=setTimeout(verify,30000);
    await mountPreview(frame,null,"index.html",message=>{if(frame.isConnected)status.textContent="실행 확인 필요 · "+message;},{document:html,test:true});
  }
  async function stopRun(p){
    if(!confirm("실행을 중지할까요? 이미 사용한 실행 횟수와 Actions 시간은 복구되지 않습니다."))return;
    await request("cancel",{id:p.id,rev:p.rev,runId:p.run.id});
    await refresh(p.id);
  }
  async function inspectServer(p){
    leavePreview();
    detachServer=await serverScreen({p,request,panel,action,esc,status,back:()=>refresh(p.id),stop:()=>stopRun(p)});
    history.replaceState(null,"",serverURL(p));
  }
  function runPanel(p){
    const {run}=p, usage=account.usage;
    const steps=run?.server?["queued","install","serve"]:["queued","install","test","build"];
    const names=run?.server?["대기","설치","서버"]:["대기","설치","테스트","빌드"];
    const current=steps.indexOf(run?.stage);
    const state=run?.state;
    const elapsed=run?Math.max(0,Math.round(((run.ended||Date.now())-run.started)/1000)):0;
    const label={running:serving(p)?"서버 실행 중":current===0?"실행 대기":names[current]+" 중",stopping:"중지 중",done:"실행 완료",
      failed:names[current]+" 실패",cancelled:"중지됨",expired:run?.server?"서버 만료":"시간 초과"}[state]||"실행 전";
    const line=names.map((name,i)=>{
      const skipped=i===2&&run?.tests==="skipped";
      const done=i<current||state==="done";
      const result=skipped?"skip":done?"ok":i!==current?"wait":state;
      const mark=({ok:"✓",skip:"–",failed:"!",cancelled:"×",expired:"!"})[result]||i+1;
      return `<li class="${result}"><b>${mark}</b>${name}${skipped?" 생략":""}</li>`;
    }).join("");
    const note={
      install:run?.server?"npm 설치, start 스크립트와 포트 3000을 확인하세요.":"package.json과 잠금 파일, npm 의존성을 확인하세요.",
      serve:"서버 응답과 Actions 기록을 확인하세요.",
      test:"npm test가 실패했습니다. 테스트를 수정하고 다시 실행하세요.",
      build:"로컬 빌드와 정적 출력 경로, 파일 크기를 확인하세요."
    };
    return `<section class="runBox" aria-label="격리 실행">
      <div class="runTop"><strong id="runState" role="status" class="${state==="failed"?"attention":""}">${label}</strong>
        <small>${run?elapsed+"초 · ":""}GitHub Actions</small></div>
      <ol class="pipeline">${line}</ol><small>${esc(runSettings(run))}</small>
      ${state==="failed"?'<p class="attention">'+note[run.stage]+'</p>':""}
      ${run?.tests==="skipped"?"<p>test 스크립트가 없어 테스트를 건너뛰었습니다.</p>":""}
      ${p.built&&state&&state!=="done"?"<p>마지막으로 성공한 정적 빌드는 그대로 유지됩니다.</p>":""}
      <div id="runUsage">최근 24시간 · ${usage.remaining} / ${usage.limit}회 남음</div>
      ${usage.resetAt?"<p>"+new Date(usage.resetAt).toLocaleString("ko-KR")+"부터 다시 실행할 수 있습니다.</p>":""}
      ${usage.activeUntil&&!p.building?"<p>다른 실행이 끝나면 상태 확인을 눌러 주세요.</p>":""}
      ${serving(p)?serverControls(p):""}
      </section>`;
  }
  function detail(p){
    leavePreview();
    const {id,rev}=p;
    const built=p.paths.includes("package.json");
    const locked=built&&!p.built?"disabled":"";
    const link=(name,url)=>`<a id="${name}" target="_blank" rel="noreferrer" href="${esc(url)}">${name==="liveLink"?"배포 사이트 열기":"미리보기 열기"} ↗</a><button id="copy${name}">주소 복사</button>`;
    panel.innerHTML=`<div class="spaceBar"><button id="spaceBack">‹ 보관함</button><button id="reloadSpace">상태 확인</button></div>
      <h2>${esc(p.name)}</h2><p>v${rev} · ${new Date(p.updated).toLocaleString("ko-KR")} · ${built?"Node.js / 프런트엔드":"정적 웹앱"}</p>
      <details><summary>저장된 파일 · ${p.paths.length}개</summary><pre>${p.paths.map(esc).join("\n")}</pre></details>
      ${built?runPanel(p):""}
      ${serving(p)?"":`<div class="cloudActions"><button class="solid" id="privateSpace" ${locked}>나만 미리보기</button><button id="pullSpace">이 기기에 사본 열기</button></div>
      <p>외부 링크를 만들지 않고 저장한 파일로 실행합니다. 외부 스크립트와 통신은 제한됩니다.</p>`}
      ${p.building?serving(p)?"":`<button id="cancelBuild" ${p.run?.state==="stopping"?"disabled":""}>실행 중지</button>`:`
      <details class="projectEnv" ${built&&!p.built?"open":""}><summary>실행 환경 · ${esc(p.environment?.repo||"검사 설정")}</summary>
      ${built?`<p>전용 비공개 저장소를 사용하세요. 첫 설치에는 Contents·Workflows 쓰기, 실행에는 Contents 읽기와 Actions 쓰기가 필요합니다. 설치 후 네트워크를 끄고 테스트와 빌드를 진행합니다.</p>`:""}
      <label>전용 저장소<input id="buildRepo" placeholder="소유자/저장소"></label>
      <label>GitHub 토큰<input type="password" autocomplete="off" id="buildToken"></label>
      <label>버튼 동작 검사 · 최대 6단계<textarea id="buildSteps" rows="2" placeholder="시작 → 첫 문제"></textarea></label>
      <div id="buildEnv"></div>
      <div class="cloudActions">${built?`<a href="/mudex-build.yml" target="_blank" rel="noreferrer">워크플로 보기</a>
      <button id="buildSpace" class="solid" ${account.usage.activeUntil||!account.usage.remaining?"disabled":""}>격리 실행</button>`:""}
      <button id="checkSpace" ${locked}>두 화면 검사</button></div>
      ${built?`<div class="serverSetup"><strong>서버 앱 미리보기</strong>
      <p>npm start · 포트 3000 · 최대 5분<br>개인 키로만 열 수 있습니다. 실행 중 외부 통신은 차단됩니다.</p>
      <div class="cloudActions"><button id="startServer" ${account.usage.activeUntil||!account.usage.remaining?"disabled":""}>서버 실행</button>
      <a href="/mudex-server.yml" target="_blank" rel="noreferrer">서버 워크플로 보기 ↗</a></div></div>`:""}
      <div id="checkSpaceResult" role="status"></div></details>`}
      <a id="runnerHistory" ${built&&p.environment?.repo?`href="https://github.com/${esc(p.environment.repo)}/actions"`:"hidden"} target="_blank" rel="noreferrer">Actions 기록 ↗</a>
      ${p.error?`<p class="attention">${esc(p.error)}</p>`:""}
      ${serving(p)?"":`<hr><h3>24시간 링크 공유</h3>
      <p>${p.preview?new Date(p.until).toLocaleString("ko-KR")+"까지 · ":""}주소를 아는 사람은 누구나 볼 수 있습니다.</p>
      <div class="cloudActions">${p.preview?link("previewLink",p.preview)+'<button id="revokePreview">링크 닫기</button>':'<button id="makePreview" '+locked+'>공유 링크 만들기</button>'}</div>
      <hr><h3>공개 배포 ${p.url?"· v"+p.published:""}</h3>
      <p>배포를 중단할 때까지 같은 주소를 사용합니다. ${built?"빌드한 정적 결과만 공개합니다.":"공개할 파일을 먼저 확인하세요."}</p>
      ${!built?`<details><summary>공개 대상 파일</summary><pre>${p.paths.filter(path=>siteType(path)).map(esc).join("\n")}</pre></details>`:""}
      <div class="cloudActions">${p.url?link("liveLink",p.url)+'<button id="stopSpace">배포 중단</button>':""}
      <button class="solid" id="releaseSpace" ${locked}>v${rev} 배포</button></div>
      <hr><button class="danger" id="deleteSpace">보관함에서 삭제</button>`}`;
    panel.scrollTop=0;
    const run=async name=>{await request(name,{id,rev});await refresh(id);};
    action("#spaceBack",()=>refresh());
    action("#reloadSpace",()=>refresh(id));
    action("#pullSpace",async()=>{
      const result=await request("load",{id});
      const files=result.files.map(f=>({path:f.path,content:Uint8Array.from(atob(f.data),c=>c.charCodeAt(0))}));
      const local=await saveProject(result.project.name,files);
      bind(local,result.project);dialog.close();
    });
    action("#privateSpace",()=>inspect(p));
    action("#makePreview",()=>{if(confirm("이 링크를 아는 누구나 24시간 동안 앱을 열 수 있습니다. 공유 링크를 만들까요?"))return run("preview");});
    action("#revokePreview",()=>run("revoke"));
    action("#releaseSpace",()=>{if(confirm(p.name+" v"+rev+"을 외부에 공개할까요? 링크로 누구나 접근할 수 있습니다."))return run("deploy");});
    action("#stopSpace",()=>{if(confirm("기존 배포 주소를 닫을까요?"))return run("unpublish");});
    action("#deleteSpace",async()=>{if(confirm("클라우드 소스와 링크를 모두 삭제할까요? 이 기기의 파일은 유지됩니다.")){await request("delete",{id,rev});await refresh();}});
    action("#copypreviewLink",async()=>{await navigator.clipboard.writeText(p.preview);status.textContent="주소를 복사했습니다.";});
    action("#copyliveLink",async()=>{await navigator.clipboard.writeText(p.url);status.textContent="주소를 복사했습니다.";});
    action("#cancelBuild",()=>stopRun(p));
    if(serving(p)){
      $("#openServer").addEventListener("click",event=>event.preventDefault());
      action("#openServer",async()=>{
        try{await inspectServer(p);}catch(e){detail(p);throw e;}
      });
      action("#copyServer",async()=>{await navigator.clipboard.writeText(serverURL(p));status.textContent="본인 전용 주소를 복사했습니다.";});
    }
    const editor=!p.building&&environmentEditor({
      root:$("#buildEnv"),repo:$("#buildRepo"),credential:$("#buildToken"),field:$("#buildSteps"),
      connected,paths:()=>p.paths,record:p,action,
      persist:async config=>{
        const {project}=await request("environment",{id,rev,...config});
        $(".projectEnv summary").textContent="실행 환경 · "+(project.environment?.repo||"검사 설정");
        const link=$("#runnerHistory");
        link.hidden=!project.environment?.repo;
        if(!link.hidden)link.href="https://github.com/"+project.environment.repo+"/actions";
        else link.removeAttribute("href");
        return project.environmentVersion;
      }
    });
    action("#checkSpace",async()=>{
      const steps=parseSteps($("#buildSteps").value);
      const result=$("#checkSpaceResult");
      result.textContent="PC와 모바일 검사 중…";
      try{
        const {files}=await request("inspect",{id,rev});
        const report=await checkDocument(await privateDocument(files),steps,{strict:true});
        result.textContent=report.screens.map(s=>s.width+"px · "+(s.ok?"통과":s.errors.slice(0,2).join(" · "))).join("\n");
      }catch(e){result.textContent="검사 중단";throw e;}
    });
    action("#startServer",async()=>{
      const environment=editor.forBuild();
      await request("serverCheck",{id,rev});
      const started=await launch({id,rev,server:true,environment},$("#buildToken").value);
      if(started)await refresh(id);
    });
    action("#buildSpace",async()=>{
      const started=await launch({id,rev,environment:editor.forBuild()},$("#buildToken").value);
      if(started)await refresh(id);
    });
    if(serving(p)){
      const label=$(".serverLive small"),clock=label.querySelector("time");
      const button=$("#copyServer");
      detachRun=monitorServer({p,request,clock,
        recover(waiting){
          label.firstChild.textContent=waiting?"연결을 다시 확인 중 · ":"개인 키 로그인 필요 · ";
          button.disabled=waiting;
        },
        disconnect(message){
          label.textContent=message;
          $(".serverLive .cloudActions").hidden=true;
          $("#runState").textContent="연결 종료";
          scheduleRefresh(0);
        }
      });
    }else if(p.building)scheduleRefresh(8000);
    function scheduleRefresh(delay){
      const reload=$("#reloadSpace");
      timer=setTimeout(async()=>{
        if(!dialog.open||!reload.isConnected)return;
        if(busy)return scheduleRefresh(1000);
        try{
          const result=await request("list");
          if(!dialog.open||!reload.isConnected)return;
          if(busy)return scheduleRefresh(1000);
          account=result;
          await showProjects(id);
        }catch(e){
          if(!reload.isConnected)return;
          status.textContent=e.message;
          if(!e.status||e.status>=500)scheduleRefresh(8000);
        }
      },delay);
    }
  }
  async function launch(target,credential){
    const check=!!target.key;
    const env=target.environment,repo=env.repo;
    const token=credential.trim()||credentials.get(repo.toLowerCase());
    const server=!!target.server;
    const client=await buildClient(repo,token,fetch,server);
    if(!client.exists){
      if(!confirm(client.repo+"의 "+client.branch+" 브랜치에 .github/workflows/"+client.workflow+" 파일을 새 커밋으로 추가할까요? 기존 워크플로가 실행될 수 있습니다."))return;
      await client.install();
    }
    credentials.set(repo.toLowerCase(),token);
    if(server&&!confirm(repo+" Actions에 v"+target.rev+" 소스를 전달해 npm start를 실행할까요?\n최대 5분 동안 본인만 테스트할 수 있습니다. 설치 후 외부 통신과 캐시는 사용하지 않습니다. 실행 한도 1회를 사용하며 GitHub 비용이 발생할 수 있습니다."))return;
    if(!server&&!confirm((env.cache?"잠금 파일로 npm ci를 실행할 때 패키지 다운로드를 GitHub에 캐시합니다.\n":"")+repo+" Actions에 v"+target.rev+" 소스를 전달해 격리 실행할까요? test 스크립트가 있으면 실행 후 빌드합니다. 실행 한도 1회를 사용하며 GitHub 비용이 발생할 수 있습니다."))return;
    const ticket=secret();
    const result=await request(server?"serverStart":check?"checkBuild":"build",{...target,ticketHash:await digest("Bearer "+ticket)});
    try{await client.dispatch(result.endpoint,ticket);}
    catch(e){
      const runId=(result.trial||result.project).run.id;
      await request(check?"checkCancel":"cancel",{...target,runId});
      if(!check)await refresh(target.id);
      throw Error(e.message+" 워크플로 등록 직후라면 잠시 후 다시 시작하세요.");
    }
    return result;
  }
  return {
    get name(){return key&&identity===settings.code?account?.name:null;},
    request,launch,
    connected,
    open(){document.querySelector("#openSpace").click();}
  };
}
