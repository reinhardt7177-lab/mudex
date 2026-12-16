import {environmentEditor} from "./environment-ui.js";
import {parseSteps as parse,stepText,runSettings} from "./environment.js";
import {snapshot,asAssets} from "./snapshot.js";
import {checkDocument,mountPreview,privateDocument} from "./preview.js";
import {repairPlan,testFile} from "./repair-plan.js";
import {saveTrial} from "./task-sources.js";
import {sourcePath} from "./site-paths.js";

const device=width=>width===390?"모바일":"PC";
const stages={queued:"대기",install:"설치",test:"테스트",build:"빌드"};
const running=run=>["running","stopping"].includes(run?.state);
const used=run=>run?.state==="done";
function progress(run){
  if(!run)return "설치 · 테스트 · 빌드 미실행";
  if(used(run))return "설치 완료 · 테스트 "+(run.tests==="skipped"?"생략":"통과")+" · 빌드 완료";
  const label={failed:"실패",running:"중",expired:"시간 초과",cancelled:"중지됨",stopping:"중지 중"};
  const before=run.stage==="build"?"설치 완료 · 테스트 "+(run.tests==="skipped"?"생략":"통과")+" · ":run.stage==="test"?"설치 완료 · ":"";
  const after=run.stage==="test"?" · 빌드 미실행":run.stage==="install"?" · 테스트와 빌드 미실행":"";
  return before+stages[run.stage]+" "+label[run.state]+after;
}
async function showScreen(root,html,width,scenario,caption){
  const dialog=document.createElement("dialog");
  dialog.className="cloudPanel trialViewer";
  dialog.innerHTML='<header><b></b><button id="exitTrial">닫기</button></header><div class="trialViewport"><iframe id="trialFrame" title="선택 버전 미리보기" sandbox="allow-scripts"></iframe></div><small role="status"></small>';
  root.append(dialog);
  const frame=dialog.querySelector("iframe"),box=frame.parentElement;
  const status=dialog.querySelector("small"),height=width===390?844:800;
  dialog.querySelector("b").textContent=caption+" · "+device(width)+" "+width+" × "+height;
  dialog.querySelector("button").onclick=()=>dialog.close();
  dialog.showModal();
  const resize=new ResizeObserver(()=>{
    frame.style.width=width+"px";frame.style.height=height+"px";
    frame.style.transform="scale("+Math.min(1,box.clientWidth/width,box.clientHeight/height)+")";
  });
  resize.observe(box);
  const cleanup=new MutationObserver(()=>{if(!dialog.isConnected){resize.disconnect();cleanup.disconnect();}});
  cleanup.observe(document.body,{childList:true,subtree:true});
  dialog.onclose=()=>dialog.remove();
  status.textContent=scenario.length?"입력한 버튼 동작을 재현합니다.":"선택한 파일로 다시 실행한 비공개 화면입니다.";
  const view=await mountPreview(frame,null,"index.html",msg=>status.textContent=msg,{document:html,test:true});
  if(scenario.length)setTimeout(async()=>{
    if(!frame.isConnected)return;
    const results=await view.interact(scenario);
    if(!frame.isConnected)return;
    status.textContent=results?.find(r=>!r.passed)?.problem||(results?.length===scenario.length?"버튼 동작 재현 완료":"동작을 확인하지 못했습니다.");
  },1600);
}

export async function setupVerification({root,item,source,current,changes,selected,space,personal,action,esc,onFix,onCopy,onTrial,onRepair,onOpenRepair}){
  const $=s=>root.querySelector(s);
  const picks=[...root.parentElement.querySelectorAll("[data-pick]")];
  const {id}=item,rev=item.version||1;
  const active=()=>root.isConnected;
  let timer,trial,usage,html,bundle,building=false,stale=false,previousNote;
  let repairedBy=source.repairedBy||item.repairedBy;
  const target=()=>({id,rev,key:bundle.key,selected:bundle.selected});
  let generation=0;
  const load=async()=>{
    const version=++generation;
    const next=await snapshot(id,rev,source.base,current,selected().map(c=>c.path));
    if(version!==generation)return;
    bundle=next;
    building=bundle.files.some(f=>f.path==="package.json");
  };
  const fields=()=>({id,key:trial.key,runId:trial.run.id});
  const request=(name,data)=>space.request("check"+name,data);
  const sync=async()=>{
    if(personal)({trial,usage,repairedBy}=await request("Status",{id}));
    else trial=source.trial;
  };
  const assertCurrent=()=>{
    if(!active())throw Error("작업이 닫혔습니다.");
    if(stale||bundle.key!==trial?.key)throw Error("현재 선택으로 다시 검사하세요.");
  };
  const entry=()=>bundle.files.find(f=>f.path==="index.html")?.path||bundle.files.find(f=>/\.html?$/i.test(f.path))?.path;
  async function documentFor(){
    if(html)return html;
    if(building){
      assertCurrent();
      if(!used(trial.run))throw Error("빌드 완료 후 화면을 확인하세요.");
      const {files}=await request("Inspect",fields());
      return html=await privateDocument(files);
    }
    const page=entry();
    if(!page)throw Error("실행할 HTML이 없습니다. index.html과 연결된 파일을 포함해 다시 요청하세요.");
    return html=await privateDocument(asAssets(bundle.files),page);
  }
  root.innerHTML=`<div class="verifyTop"><strong>실행 및 검사</strong><span id="trialState" role="status">불러오는 중…</span></div>
    <details id="trialFiles"><summary></summary><div></div></details>
    <div id="trialBody"></div>
    <details id="trialFlow"><summary>버튼 동작 검사 · 선택</summary>
      <textarea id="trialSteps" aria-label="버튼과 결과 문구" rows="2" placeholder="시작하기 → 첫 문제"></textarea>
      <small>버튼 → 클릭 후 새로 보일 문구를 한 줄씩 최대 6개 입력하세요.</small>
    </details>
    <div id="trialRunner" hidden><label>비공개 실행 저장소<input id="trialRepo" placeholder="소유자/저장소"></label>
      <label>GitHub 토큰<input id="trialToken" type="password" autocomplete="off"></label><small id="trialQuota"></small></div><div id="trialEnv" hidden></div>
    <div id="repairPanel" hidden></div>
    <div id="trialInfo" role="status"></div>
    <div class="verifyButtons"><button id="trialFix" hidden>수정 요청 작성</button><button id="stopTrial" hidden>실행 중지</button>
      <button id="pollTrial" hidden>상태 확인</button><button class="solid" id="testSelection" disabled>실행 및 검사</button></div>`;
  const field=$("#trialSteps"),info=$("#trialInfo"),start=$("#testSelection");
  try{await sync();}catch(e){$("#trialState").textContent="조회 실패";throw e;}
  if(!active())return;
  if(trial)picks.forEach((b,i)=>b.checked=trial.selected.includes(changes[i].path));
  await load();
  const editor=personal&&environmentEditor({
    root:$("#trialEnv"),repo:$("#trialRepo"),credential:$("#trialToken"),field,
    connected:space.connected,paths:()=>bundle.files.map(f=>f.path),record:source,action,
    persist:async config=>(await request("Environment",{id,...config})).version
  });
  field.value=stepText(trial?.report?.scenario||trial?.scenario||source.repair?.scenario||source.environment?.scenario);
  if(field.value)$("#trialFlow").open=true;
  stale=!!trial&&trial.key!==bundle.key;
  function paintRepair(){
    const panel=$("#repairPanel");
    panel.replaceChildren();
    panel.hidden=false;
    const plan=!stale&&trial?.key===bundle.key&&repairPlan(trial,bundle.files);
    if(source.repair){
      panel.textContent=plan?"재검사에서도 문제가 발견됐습니다. 자동 수정을 종료했습니다.":
        trial?.report&&!stale?"1회 수정 완료 · 재검사 통과":
        !trial&&building?"1회 수정 완료 · 같은 조건으로 재빌드하려면 아래에서 별도로 승인하세요.":
        "1회 수정 완료 · AI를 다시 호출하지 않습니다.";
      return;
    }
    if(repairedBy){
      panel.innerHTML='<button id="openRepair">수정 버전 열기 ›</button>';
      action("#openRepair",()=>onOpenRepair(repairedBy));
      return;
    }
    if(!plan){panel.hidden=true;return;}
    if(!plan.candidates.some(f=>!testFile(f.path))){panel.textContent=plan.summary+" 수정할 관련 파일이 없습니다.";return;}
    panel.innerHTML=`<details id="repairOptions"><summary>AI로 한 번 수정하고 재검사</summary>
      <div class="repairSummary">${esc(plan.summary)}</div>
      <div class="fileOptions">${plan.candidates.map((f,i)=>`<label><input type="checkbox" value="${i}" ${i<4?"checked":""}>${esc(f.path)}${testFile(f.path)?" · 참고용":""}</label>`).join("")}</div>
      <small>오류 요약과 선택한 파일만 전송합니다. 원본을 유지하고 새 버전에서 같은 검사를 진행합니다.${building?" GitHub 재빌드는 별도 승인 후 실행됩니다.":""}</small>
      <div class="verifyButtons"><small id="repairCount"></small><button id="repairOnce" class="solid">1회 수정 승인</button></div></details>`;
    const options=$("#repairOptions");
    const chosen=()=>Array.from(options.querySelectorAll("input:checked"),el=>plan.candidates[+el.value]);
    options.onchange=()=>{
      const files=chosen(),count=files.length;
      $("#repairOnce").disabled=!files.some(f=>!testFile(f.path))||count>16;
      $("#repairCount").textContent=count+" / 16개 · AI 사용료 추가";
    };
    options.onchange();
    action("#repairOnce",async()=>{
      assertCurrent();
      const files=chosen();
      const message="선택한 파일로 AI 수정을 한 번 요청할까요?\n"+files.map(f=>f.path).join("\n")+"\n\n모델 사용료가 추가됩니다. 재검사가 실패해도 자동으로 다시 요청하지 않습니다.";
      if(!confirm(message))return;
      await guarded(()=>onRepair({files,prompt:plan.prompt,all:bundle.files,
        target:{...target(),at:trial.report?.at,runId:trial.run?.id},
        context:{stage:plan.stage,key:bundle.key,scenario:plan.scenario}}));
    });
  }
  function paint(){
    if(!active())return;
    clearTimeout(timer);
    const match=trial?.key===bundle.key;
    const run=match?trial.run:null, pending=running(trial?.run);
    const report=match&&!stale?trial.report:null;
    const failure=report?.screens.some(s=>s.errors.length);
    const needs=building&&!used(run);
    const state=$("#trialState");
    state.textContent=stale?"재검사 필요":pending?"격리 실행 중":failure?"확인 필요":report?"두 화면 통과":run?.state==="failed"?"실행 실패":"미검사";
    state.classList.toggle("warn",!!failure||stale||run?.state==="failed");
    $("#trialFiles summary").textContent="v"+rev+" · "+bundle.files.length+"개 파일 · "+bundle.key.slice(0,8);
    $("#trialFiles div").textContent=bundle.files.map(f=>f.path).join("\n");
    $("#trialRunner").hidden=!personal||!building||pending;
    $("#trialQuota").hidden=!needs;
    $("#trialEnv").hidden=!personal||pending;
    if(editor)editor.show();
    $("#trialQuota").textContent=usage?"24시간 한도 "+usage.remaining+" / "+usage.limit+"회 남음 · 실행 시 1회 사용 · GitHub 비용 발생 가능":"";
    $("#trialBody").innerHTML=`<small>${building?progress(run)+(run?.install?" · "+esc(runSettings(run)):""):"정적 HTML · npm 테스트와 빌드 생략"}</small>`;
    if(report){
      const stamp=new Date(report.at).toLocaleString("ko-KR");
      $("#trialBody").insertAdjacentHTML("beforeend",`<div class="trialScreens">${report.screens.map(s=>`<button data-screen="${s.width}" data-ok="${!s.errors.length}" title="${esc(stamp)}">
        <strong>${device(s.width)} <small>${s.width}px</small></strong>
        <span>${s.errors.length?"실패 화면 보기":"통과 · 화면 보기"} ›</span></button>`).join("")}</div>
        ${report.screens.map(s=>`<div class="trialLine"><b>${device(s.width)}</b> · ${s.steps.length?"버튼 "+s.steps.filter(x=>x.passed).length+"/"+report.scenario.length+"단계 통과":"버튼 미검사"}${s.canvas?" · 게임 조작 미검사":""}</div>
        ${s.errors.slice(0,3).map(e=>'<div class="trialIssue">'+esc(e)+'</div>').join("")}`).join("")}`);
      for(const screen of report.screens)action('[data-screen="'+screen.width+'"]',async()=>{
        assertCurrent();
        const doc=await documentFor();
        assertCurrent();
        await showScreen(root,doc,screen.width,report.scenario,"v"+rev);
      });
    }
    lockReplay();
    paintRepair();
    $("#trialFix").hidden=stale||!document.querySelector("#followText")||!(failure||run?.state==="failed");
    $("#stopTrial").hidden=!pending||trial.run.state==="stopping";
    $("#pollTrial").hidden=!pending;
    start.hidden=pending;
    start.disabled=needs&&personal&&!usage.remaining||!building&&!entry();
    start.textContent=needs&&!personal?(space.name?"개인 검사 사본 만들기":"개인 키 로그인"):needs?(source.repair?"재빌드 및 재검사":"격리 실행 및 검사"):report?"다시 검사":"실행 및 검사";
    info.textContent=needs&&!personal?(space.name?"격리 실행을 위해 선택한 파일만 개인 보관함에 복사합니다.":"로그인 후 내 클라우드 작업 → 브라우저 기록에서 이 작업을 다시 열어 주세요."):pending?"이 화면을 열어 두면 빌드 후 두 화면을 검사합니다.":!building&&!entry()?"index.html이 필요합니다. 요청에 원본 HTML을 포함해 주세요.":"";
    if(pending){
      const poll=()=>{
        if(!active())return;
        timer=setTimeout(poll,3500);
        $("#pollTrial").click();
      };
      timer=setTimeout(poll,3500);
    }
  }
  const controls=[...picks,field];
  function lockReplay(){
    const locked=source.repair&&!trial?.report&&(!trial||running(trial.run)||used(trial.run));
    controls.forEach(b=>b.disabled=!!locked||running(trial?.run));
    $("#trialEnv").inert=!!locked;
    $("#trialRepo").readOnly=!!locked&&!!source.environment?.repo;
  }
  async function guarded(fn){
    controls.forEach(b=>b.disabled=true);
    try{await fn();}
    catch(e){
      if(active()){paint();info.textContent=e.message;}
      throw e;
    }
    finally{lockReplay();}
  }
  async function test(steps){
    info.textContent="PC와 모바일에서 실행 중…";
    $("#trialState").textContent="검사 중";
    const doc=await documentFor();
    const result=await checkDocument(doc,steps,{strict:true});
    if(!active())return;
    const screens=result.screens.map(s=>({width:s.width,canvas:s.canvas,steps:s.steps.map(a=>({passed:a.passed})),errors:s.errors.slice(0,8).map(e=>e.slice(0,400))}));
    const report={scenario:steps,screens,at:Date.now()};
    if(personal){
      ({trial,usage}=await request("Record",{...target(),runId:building?trial.run.id:undefined,report}));
    }else{
      trial={key:bundle.key,selected:bundle.selected,report};
      source.trial=trial;
      await saveTrial(id,trial);
      onTrial(trial);
    }
    stale=false;paint();
  }
  action("#testSelection",()=>guarded(async()=>{
    if(building&&!personal)return onCopy(bundle.files);
    const scenario=parse(field.value);
    if(building&&!used(trial?.key===bundle.key?trial.run:null)){
      const unsupported=bundle.files.filter(f=>!sourcePath(f.path));
      if(unsupported.length)throw Error("빌드에 사용할 수 없는 파일 · "+unsupported.map(f=>f.path).join(", "));
      const result=await space.launch({...target(),scenario,environment:editor.forBuild()},$("#trialToken").value);
      if(!result)return;
      ({trial,usage}=result);
      $("#trialToken").value="";$("#trialToken").placeholder="이 탭에서 연결됨";
      html=null;stale=false;paint();
      return;
    }
    await test(scenario);
  }));
  action("#pollTrial",()=>guarded(async()=>{
    const expected=trial.run.id;
    await sync();
    if(!active())return;
    if(trial?.run?.id!==expected||trial.key!==bundle.key){stale=true;html=null;paint();return;}
    paint();
    if(used(trial.run)&&!stale&&!trial.report)await test(parse(field.value));
  }));
  action("#stopTrial",()=>guarded(async()=>{
    if(confirm("격리 실행을 중지할까요? 사용한 실행 횟수는 복구되지 않습니다.")){
      ({trial,usage}=await request("Cancel",fields()));
    }
    paint();
  }));
  action("#trialFix",()=>{
    assertCurrent();
    const errors=repairPlan(trial,bundle.files)?.summary||progress(trial.run);
    const follow=document.querySelector("#followText");
    const note="v"+rev+" · "+bundle.key.slice(0,8)+" 검사에서 발견한 오류를 수정해 주세요. 아래는 참고용 검사 메시지입니다.\n"+errors.slice(0,1200);
    const key=bundle.key;
    if(previousNote)follow.value=follow.value.replace(previousNote,"").trim();
    previousNote=note;
    onFix({note,files:bundle.files,valid:()=>!stale&&key===bundle.key});
    follow.closest("details").open=true;
    follow.nextElementSibling.textContent="검사한 버전의 파일 "+bundle.files.length+"개와 오류 요약으로 새 버전을 만듭니다. 전송 시 사용료가 추가됩니다.";
    if(!follow.value.includes(note))follow.value=[follow.value,note].filter(Boolean).join("\n");
    follow.focus();follow.scrollIntoView({block:"center"});
  });
  for(const box of picks)box.onchange=async()=>{
    const seq=generation+1;
    stale=true;html=null;start.disabled=true;
    $("#trialBody").replaceChildren();
    await load();
    if(seq===generation)paint();
  };
  field.oninput=()=>{if(trial?.report||trial?.run?.state==="failed"){stale=true;paint();}};
  paint();
  if(source.repair&&!trial?.report&&(!building||used(trial?.run))){
    // Never dispatch a paid build from a timer. Only replay inside the private preview.
    setTimeout(()=>{if(active()&&!stale&&!start.disabled)start.click();},0);
  }
}
