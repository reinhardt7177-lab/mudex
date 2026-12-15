import {filters,groups,failedCheck} from "./inbox.js";
import {autoReviews,watchPanel,watchStatus} from "./review-automation.js";
import {reviewComment} from "./review-comment.js";
import {inheritPull} from "./pull-target.js";
import {setupVerification} from "./verification.js";
import {showChecks,showReviews} from "./checks.js";
import {guidePath} from "./guidance.js";
import {explore} from "./explore.js";
import {referencePicker,initialReferences,sizeOf,validReferences} from "./references.js";
import { claimRepair,saveSource,readSource,forgetSource,pruneSources } from "./task-sources.js";
import { mergeFiles,changesOf,diffView } from "./versions.js";
import { DEFAULT_MODEL, DEFAULT_EFFORT, MODEL_LABEL, terraAvailable } from "./models.js";
import { github, repoName } from "./github.js";
import { validPath } from "./paths.js";
import { settings, fileBlob } from "./backend.js";

const running=t=>["queued","running"].includes(t.state);
const backoff=failures=>Math.min(60000,4000*2**Math.min(failures-1,4));
const statuses={queued:"대기 중",running:"실행 중",done:"완료",error:"실패",expired:"만료"};
const $=s=>document.querySelector(s);
const encode=encodeURIComponent;
const textFile=async(id,file)=>({path:file.path,content:await (await fileBlob(id,file.path)).text()});
const pretty=n=>Math.ceil(n/1024)+" KB";

export function setupCloud({state,space,esc,context,saveProject,applyProject,icon}) {
  pruneSources().catch(()=>{});
  const price=n=>"$"+Number(n).toFixed(4);
  const costText=t=>t.cost==null?"":("이번 "+price(t.cost)+" · 누적 "+price((t.priorCost||0)+t.cost));
  function updateTask(item,result){
    item.state=result.state;
    if(!personal&&result.expires)item.expires=result.expires;
    if(!personal&&["done","error"].includes(item.state)&&!item.expires)item.expires=item.at+86400000;
    if(result.cost!=null)item.cost=Number(result.cost);
    if(item.state==="expired")forgetSource(item.id).catch(()=>{});
  }
  const d=document.createElement("dialog");
  d.className="cloudPanel";
  d.setAttribute("aria-label","클라우드 작업");
  d.innerHTML=`<header><nav><button data-page="new">새 작업</button><button data-page="github">GitHub</button><button data-page="tasks">작업 기록</button></nav><button id="closeCloud" aria-label="닫기">${icon("x",19)}</button></header><div class="cloudBody"></div><p role="alert" id="cloudError"></p>`;
  document.body.append(d);
  const body=d.querySelector(".cloudBody");
  let token="",repo="",ref="",connected=null,key="",tasks=[],timer,epoch=0,draft="",owner="",busy=false;
  let refs=[],filter="all",historyRefresh=null;
  const watcher=autoReviews(space,()=>!!space.name&&owner===settings.code,task=>{
    watchStatus($("#watchStrip"),watcher,err);
    if(task&&personal){
      $("#cloudCount").textContent=tasks.filter(running).length+1;
      historyRefresh?.();
    }
  });
  let personal=false,ready=false;
  // A project name only identifies its source in the tab where it was submitted.
  const origins=new Map(),unsynced=new Map();
  document.addEventListener("mudex-account",()=>{
    epoch++;clearTimeout(timer);
    watcher.clear();filter="all";historyRefresh=null;
    personal=ready=false;tasks=[];origins.clear();unsynced.clear();
    refs=[];token=repo=ref=draft="";connected=null;
    $("#cloudCount").textContent="";
  });
  const err=msg=>$("#cloudError").textContent=msg;
  const store=()=>{
    if(!personal)localStorage.setItem(key,JSON.stringify(tasks));
    const count=tasks.filter(running).length;
    $("#cloudCount").textContent=count || "";
  };
  async function init(usePersonal=!!space.name){
    if(!settings.code) throw Error("먼저 연수 코드로 입장하세요.");
    if(owner!==settings.code){ watcher.clear();owner=settings.code; token=""; connected=null; repo=ref=""; }
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(owner));
    key="mudex.tasks."+Array.from(new Uint8Array(digest).slice(0,12)).join("-");
    const fromVault=usePersonal&&!!space.name;
    const list=fromVault?(await space.request("taskList")).tasks:JSON.parse(localStorage.getItem(key)||"[]");
    personal=fromVault;
    tasks=list;
    store();
  }
  async function request(id,method="GET",input){
    if(personal){
      if(method==="DELETE")return space.request("taskDelete",{id});
      return space.request("taskRead",{id,summary:!!input?.summary});
    }
    const r=await fetch("/cloud/"+id,{method,headers:{Authorization:"Bearer "+owner,"Content-Type":"application/json"},body:method==="POST"?JSON.stringify(input):undefined});
    const data=await r.json().catch(()=>({error:"클라우드 서버 응답을 확인하세요."}));
    if (r.status===404 && method==="GET") return {state:"expired"};
    if (!r.ok || data.error) throw Object.assign(Error(data.error || "클라우드 요청 실패"),{status:r.status});
    return data;
  }
  const action=(selector,fn)=>{
    const button=d.querySelector(selector);
    if(!button) return;
    button.onclick=async()=>{
      if(busy) return;
      busy=true; button.disabled=true; err("");
      try{await fn();} catch(e){err(e.message);}
      finally{busy=false;button.disabled=false;}
    };
  };
  function navigate(page){
    epoch++; clearTimeout(timer); err("");historyRefresh=null;
    d.querySelectorAll("[data-page]").forEach(b=>b.setAttribute("aria-pressed",page===b.dataset.page));
    if(page==="github") gitPage();
    if(page==="new") compose();
    if(page==="tasks") historyPage();
    body.scrollTop=0;
  }
  async function open(page){
    document.body.classList.remove("drawer");
    const opening=!d.open;
    if(opening)d.showModal();
    epoch++;clearTimeout(timer);
    body.textContent="작업 기록을 불러오고 있습니다…";
    err("");busy=true;
    ready=false;
    try{await init();ready=true;}
    catch(e){tasks=[];$("#cloudCount").textContent="";body.replaceChildren();err(e.message);return;}
    finally{busy=false;}
    if(opening){
      filter="all";
      draft=[$("#input").value.trim(),...context.items.filter(i=>!i.image&&i.text.startsWith("적용 스킬")).map(i=>i.text)].filter(Boolean).join("\n\n");
      refs=[];
      busy=true;
      try{refs=await initialReferences(context.items);}
      catch(e){err(e.message);body.textContent="첨부 자료를 확인하고 다시 열어 주세요.";ready=false;return;}
      finally{busy=false;}
    }
    navigate(page);
  }
  for(const b of d.querySelectorAll("[data-page]")) b.onclick=()=>{
    if(busy)return;
    const page=b.dataset.page;
    if(!ready||personal&&page==="tasks")return open(page);
    navigate(page);
  };
  $("#closeCloud").onclick=()=>{if(!busy)d.close();};
  d.oncancel=e=>{if(busy)e.preventDefault();};
  d.onclose=()=>{epoch++;clearTimeout(timer);historyRefresh=null;body.replaceChildren();};
  $("#openCloud").onclick=()=>open("tasks");
  $("#openGit").onclick=()=>open("github");
  $("#cloudNew").onclick=()=>open("new");
  $("#quickCloud").onclick=()=>open("new");
  $("#quickGit").onclick=()=>open("github");
  if(settings.code) init().catch(()=>{});

  function gitPage(){
    const meta=connected?.meta;
    body.innerHTML=`<h2>GitHub 저장소</h2>
      <p>공개 저장소는 주소만으로 열 수 있습니다. 비공개 파일, PR, Actions에는 해당 권한이 필요합니다.</p>
      <div class="sourceRow"><label>저장소<input id="repository" value="${esc(repo)}" placeholder="소유자/저장소" spellcheck="false"></label>
      <label>브랜치<input id="branchName" value="${esc(ref)}" placeholder="기본 브랜치"></label></div>
      <label>개인 액세스 토큰 · 선택<input id="githubToken" type="password" autocomplete="off" placeholder="${token?"이 탭에서 연결됨":"github_pat_…"}"></label>
      <p>토큰은 탭 메모리에서 GitHub API로만 전송됩니다. <a target="_blank" rel="noreferrer" href="https://github.com/settings/personal-access-tokens/new">저장소별 토큰 만들기 ↗</a></p>
      <div class="cloudActions">${token || meta?'<button id="unlink">연결 해제</button>':""}<button class="solid" id="connectGit">저장소 열기</button></div>
      <div id="watchStrip" hidden></div><div id="watchControl"></div>
      ${meta?`<hr><h3>${esc(meta.repo)} <small>${esc(meta.branch)} · ${esc(meta.sha.slice(0,7))}</small></h3>
        <div class="cloudActions"><button id="actions">Actions 실행</button><button id="reviews">PR 코드 리뷰</button><button id="chooseSource" class="solid">파일 선택 · ${connected.files.length}개</button></div><div class="commitChecks"></div><div id="runs"></div>`:""}`;
    watchStatus($("#watchStrip"),watcher,err);
    if(meta)watchPanel({root:$("#watchControl"),watcher,repo:meta.repo,client:github(token),personal,action,esc});
    action("#unlink",async()=>{await watcher.stop();token="";connected=null;repo=ref="";gitPage();});
    action("#connectGit",async()=>{
      const next=repoName($("#repository").value), branch=$("#branchName").value.trim();
      const secret=$("#githubToken").value.trim() || token;
      const result=await github(secret).tree(next,branch);
      if(watcher.current)await watcher.stop();
      token=secret; repo=next; ref=result.meta.branch; connected=result;
      gitPage();
    });
    action("#chooseSource",()=>navigate("new"));
    if(meta)showChecks(body.querySelector(".commitChecks"),github(token),meta,esc);
    action("#reviews",()=>showReviews({root:$("#runs"),client:github(token),repo:meta.repo,esc,action,submit,baseSha:meta.sha}));
    action("#actions",async()=>{
      const client=github(token);
      const defs=await client.workflows(meta.repo);
      const workflows=defs.workflows.filter(w=>w.state==="active");
      $("#runs").innerHTML=`<hr><h3>GitHub Actions</h3>${workflows.length?`<label>워크플로<select id="workflow">${workflows.map(w=>`<option value="${Number(w.id)}">${esc(w.name)}</option>`).join("")}</select></label><label>입력값 · JSON<input id="inputs" value="{}"></label><p>수동 실행을 허용한 워크플로만 실행할 수 있습니다. 브랜치와 입력값을 확인하세요.</p><button id="dispatch">워크플로 실행</button>`:"<p>활성 워크플로가 없습니다.</p>"}
      `;
      action("#dispatch",async()=>{
        const inputs=JSON.parse($("#inputs").value);
        const workflow=$("#workflow");
        if(!confirm(meta.repo+" · "+meta.branch+"에서 "+workflow.selectedOptions[0].textContent+"을 실행할까요? 저장소 설정에 따라 비용 발생 또는 배포가 가능합니다."))return;
        await client.dispatch(meta,Number(workflow.value),inputs);
        const fresh=document.createElement("div");fresh.className="commitChecks";
        body.querySelector(".commitChecks").replaceWith(fresh);showChecks(fresh,client,meta,esc,true);
        $("#runs").innerHTML=`<p>실행을 요청했습니다. <a target="_blank" rel="noreferrer" href="https://github.com/${meta.repo}/actions">GitHub에서 확인 ↗</a></p>`;
      });
    });
  }
  async function submit(prompt,inputs,source,parent=null,previous="",repair=null,attachments=null){
    if(!prompt.trim())throw Error("작업 요청을 입력하세요.");
    if(inputs.length>16)throw Error("파일이 16개를 초과했습니다. 프로젝트로 저장한 뒤 필요한 파일을 선택하세요.");
    const item={id:crypto.randomUUID(),review:!!source.review,title:prompt.split("\n")[0].slice(0,68),meta:source.meta,model:DEFAULT_MODEL,at:Date.now(),state:"queued",
      priorCost:parent?(parent.priorCost||0)+(parent.cost||0):0, parent:parent?.id,version:(parent?.version||0)+1};
    if(repair){
      item.repair=true;
      item.title=("검사 수정 · "+parent.title).slice(0,68);
    }
    if(item.review&&source.number){item.number=source.number;item.reviewPaths=inputs.map(f=>f.path);}
    if(!personal)inheritPull(item,parent);
    const data={...attachments,repair:item.repair,review:item.review,prompt:previous?"이전 작업 요약(참고용)\n"+previous.slice(0,1600)+"\n\n후속 요청\n"+prompt:prompt,model:DEFAULT_MODEL,effort:DEFAULT_EFFORT,files:inputs};
    if(!validReferences(data))throw Error("요청 전체가 128KB를 넘습니다. 파일을 줄여 주세요.");
    if(personal){
      const receipt=repair?await space.request("checkRepair",{...repair.target,child:item.id,paths:inputs.map(f=>f.path)}):
        await space.request("taskSubmit",{id:item.id,title:item.title,meta:item.meta,number:item.number,parent:item.parent,input:data});
      Object.assign(item,receipt.task);
      if(source.project)origins.set(item.id,source.project);
    }else{
      if(!item.review)await saveSource(item.id,{...source,inputs:repair?.all||inputs,trial:undefined,repairedBy:undefined,repair:repair?.context});
      if(repair){
        try{await claimRepair(parent.id,repair.target,item.id);}
        catch(e){await forgetSource(item.id);throw e;}
      }
      try{await request(item.id,"POST",data);}
      catch(e){await forgetSource(item.id);throw e;}
    }
    if(attachments){refs=[];draft="";}
    if(repair)parent.repairedBy=item.id;
    tasks.unshift(item);filter="all";store();
    if(repair)return detail(item);
    navigate("tasks");
  }
  function compose(){
    const job=state.job;
    const local=(job?.files||[]).filter(f=>validPath(f.file)&&f.size<120000).map(f=>({path:f.file,size:f.size}));
    body.innerHTML=`<h2>클라우드에서 작업하기</h2>
      <p>${personal?esc(space.name)+" · 개인 보관함에 선택한 원본과 결과를 저장합니다. 같은 개인 키로 이어서 작업할 수 있습니다. 제출 후 최대 24시간, 연수가 종료되면 그 전에 만료됩니다.":"선택한 파일과 요청을 서버로 보냅니다. 원본과 작업 목록은 이 브라우저에 남습니다. 결과는 완료 후 24시간 보관합니다."}</p>
      <label>작업 요청<textarea id="taskPrompt" rows="4" placeholder="구현할 기능이나 검토할 내용을 적어 주세요."></textarea></label>
      <div id="taskRefs"></div>
      <div class="sourceRow"><label>소스<select id="source">${connected?`<option value="git">${esc(connected.meta.repo)} · ${esc(connected.meta.branch)}</option>`:""}${job?`<option value="local">${esc(job.id)}</option>`:""}<option value="none">빈 프로젝트</option></select></label>
      <div>모델<span id="remoteModel" class="fixedModel">${terraAvailable(state.st?.relay?.models)?MODEL_LABEL:"Terra 사용 불가"}</span></div></div>
      <div id="pickFiles"></div><div id="gitGuides"></div>
      <div id="sendScope" role="status"></div>
      <p>비밀번호나 인증 키는 제외하세요. 연수 한도에서 모델 사용료가 차감됩니다.</p>
      <div class="cloudActions"><button id="editRepo">GitHub 연결</button><button id="submitTask" class="solid">클라우드 실행 ↑</button></div>`;
    const prompt=$("#taskPrompt"),source=$("#source");
    let explorer;
    const update=()=>{
      if(!prompt.isConnected)return;
      const bytes=(explorer?.size()||0)+sizeOf(draft)+refs.reduce((sum,r)=>sum+(r.image?.length||sizeOf(r.url)),0);
      $("#sendScope").textContent="예상 전송량 "+pretty(bytes)+" · 요청과 첨부 자료 포함";
    };
    if(context.items.some(i=>i.text.startsWith("선택한 프로젝트 지침"))){
      $("#gitGuides").after(Object.assign(document.createElement("p"),{textContent:"대화에서 고른 프로젝트 지침은 이 작업의 소스를 확인한 뒤 다시 적용하세요."}));
    }
    prompt.value=draft;
    prompt.oninput=()=>{draft=prompt.value;explorer?.paint();update();};
    referencePicker($("#taskRefs"),prompt,refs,update,err);
    source.onchange=()=>{
      const fromGit=source.value==="git";
      explorer=null;
      $("#pickFiles").replaceChildren();$("#gitGuides").replaceChildren();
      if(source.value!=="none"){
        const client=fromGit?github(token):null;
        const meta=connected?.meta;
        explorer=explore($("#pickFiles"),{
          files:(fromGit?connected.files:local).filter(f=>!guidePath(f.path)),
          guides:fromGit?connected.guides:job.files.map(f=>({path:f.file,size:f.size})),
          read:f=>fromGit?client.read(meta,f):textFile(job.id,f),
          checkHead:fromGit?()=>client.assertHead(meta):null,
          request:()=>draft,report:err,update,esc
        });
      }
      update();
    };
    source.onchange();
    action("#editRepo",()=>navigate("github"));
    action("#submitTask",async()=>{
      if(refs.loading)throw Error("이미지 준비가 끝나면 다시 실행하세요.");
      const images=refs.filter(i=>i.image).map(i=>i.image),urls=refs.filter(i=>i.url).map(i=>i.url);
      const text=draft.trim()||(images.length||urls.length?"첨부한 자료를 살펴봐 주세요.":"");
      if(!text)throw Error("작업 요청을 적어 주세요.");
      if(!terraAvailable(state.st?.relay?.models))throw Error("사용 가능한 대화 모델이 없습니다. 강사님께 알려 주세요.");
      const meta=source.value==="git"?connected.meta:null;
      body.inert=true;
      try{
        const {inputs,guide}=explorer?await explorer.collect():{inputs:[],guide:""};
        await submit([text,guide].filter(Boolean).join("\n\n"),inputs,{meta,project:source.value==="local"?job.id:null,base:inputs},
          null,"",null,{images:images.length?images:undefined,urls:urls.length?urls:undefined});
      }finally{body.inert=false;}
    });
  }
  function historyPage(){
    body.innerHTML=`<div class="inboxHeading"><h2>작업함</h2><small id="syncInbox" role="status"></small>
      <button id="refreshInbox">새로 고침</button></div>
      <div class="taskScope"><div><b>${personal?esc(space.name)+" · 개인 보관함":"이 브라우저"}</b>
      <small>${personal?"다른 기기에서도 같은 개인 키로 열 수 있습니다.":"개인 키로 로그인하면 새 작업을 다른 기기에서 이어갈 수 있습니다."}</small></div>
      <button id="changeScope">${personal?"브라우저 기록":space.name?"개인 보관함":"개인 키 로그인"}</button></div>
      <div id="watchStrip" hidden></div>
      <div class="inboxFilters" role="group" aria-label="작업 필터"></div><small id="filterHint"></small><div id="remoteJobs"></div><div class="cloudActions"><button class="solid" id="another">새 작업</button></div>`;
    action("#changeScope",async()=>{
      if(!space.name){d.close();space.open();return;}
      filter="all";await init(!personal);navigate("tasks");
    });
    action("#another",()=>navigate("new"));
    const generation=epoch;
    watchStatus($("#watchStrip"),watcher,err);
    const expiry=t=>t.expires?(t.cost==null?"":" · ")+new Date(t.expires).toLocaleString("ko-KR",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})+" 만료":"";
    const controls=$(".inboxFilters");
    controls.innerHTML=Object.entries(filters).map(([k,label])=>
      `<button data-inbox="${k}">${label} <span></span></button>`).join("");
    const buttons=Array.from(controls.querySelectorAll("button"));
    for(const button of buttons)button.onclick=()=>{if(!busy){filter=button.dataset.inbox;draw();}};
    const draw=()=>{
      const now=Date.now();
      const rows=tasks.map((t,i)=>({t,i,flags:groups(t,now)}));
      const matches=(r,k)=>k==="all"||r.flags.includes(k);
      for(const button of buttons){
        const k=button.dataset.inbox;
        button.setAttribute("aria-pressed",String(k===filter));
        button.querySelector("span").textContent=rows.filter(r=>matches(r,k)).length;
      }
      $("#filterHint").textContent=({all:"",failed:"AI 작업이나 실행 및 검사가 실패한 작업입니다.",pending:"완료된 작업과 리뷰 초안을 확인하고 검토 완료로 표시하세요.",soon:"2시간 이내에 만료되는 작업입니다. 필요한 결과를 미리 저장하세요."})[filter];
      const list=rows.filter(r=>matches(r,filter));
      if(filter==="soon")list.sort((a,b)=>a.t.expires-b.t.expires);
      $("#remoteJobs").innerHTML=list.map(({t,i,flags})=>{
        const label=t.expires<=now||t.state==="expired"?"만료":t.failedCheck?"검사 실패":t.published?"댓글 게시됨":t.resolved?"검토 완료":flags.includes("pending")?"검토 대기":statuses[t.state]||"확인 중";
        return `<button class="remoteJob" data-task="${i}"><span>${t.version>1?"v"+Number(t.version)+" · ":""}${esc(t.title)}<small>${esc(t.meta?.repo||t.model)} · ${new Date(t.at).toLocaleString("ko-KR")}</small><small>${costText(t)}${expiry(t)}</small></span><b class="${flags.includes("failed")?"attention":""}">${label}</b></button>`;
      }).join("")||"<p>"+(tasks.length?"해당하는 작업이 없습니다.":"보관 중인 작업이 없습니다.")+"</p>";
      for(const b of body.querySelectorAll("[data-task]")) action('[data-task="'+b.dataset.task+'"]',()=>detail(tasks[+b.dataset.task]));
    };
    draw();
    let updating=false,queued=false,failures=0;
    const sync=$("#syncInbox"),button=$("#refreshInbox");
    const stamped=()=>{sync.textContent=new Date().toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit"})+" 업데이트";};
    const schedule=delay=>{
      if(generation!==epoch)return;
      clearTimeout(timer);
      timer=setTimeout(update,delay);
    };
    historyRefresh=()=>{queued=true;if(!updating)schedule(200);};
    button.onclick=()=>{if(!busy&&!updating)update(true);};
    async function update(manual=false){
      if(generation!==epoch||updating)return;
      if(busy)return schedule(1000);
      clearTimeout(timer);
      updating=true;
      button.setAttribute("aria-disabled","true");
      if(manual)sync.textContent="확인 중…";
      let delay=personal?30000:60000;
      try{
        let list=tasks;
        if(manual||failures||!tasks.some(running)||queued){
          queued=false;
          list=personal?(await space.request("taskList")).tasks:JSON.parse(localStorage.getItem(key)||"[]");
        }
        if(generation!==epoch)return;
        if(busy){delay=1000;return;}
        const pending=list.filter(running);
        // Apply a complete response to the current view only. Don't rewrite a task opened mid-fetch.
        const results=await Promise.all(pending.map(t=>request(t.id,"GET",{summary:true})));
        if(generation!==epoch)return;
        if(busy){delay=1000;return;}
        const focused=document.activeElement?.dataset.task;
        const activeId=focused!=null?tasks[Number(focused)]?.id:null;
        pending.forEach((t,i)=>updateTask(t,results[i]));
        tasks=list;
        if(personal||pending.length)store();
        else $("#cloudCount").textContent="";
        draw();
        if(activeId){
          const index=tasks.findIndex(t=>t.id===activeId);
          (body.querySelector('[data-task="'+index+'"]')||button).focus({preventScroll:true});
        }
        failures=0;stamped();
        if(tasks.some(running))delay=4000;
      }catch(e){
        if(generation!==epoch)return;
        if(personal&&[401,403,404].includes(e.status))return open("tasks");
        failures++;
        delay=backoff(failures);
        sync.textContent="연결 지연 · "+delay/1000+"초 후 다시 시도";
      }finally{
        updating=false;button.removeAttribute("aria-disabled");
        schedule(queued?200:delay);
      }
    }
    stamped();
    schedule(tasks.some(running)?0:30000);
  }
  function watchDetail(item){
    const generation=epoch;
    let failures=0,notice="";
    const schedule=delay=>{
      if(generation===epoch)timer=setTimeout(check,delay);
    };
    async function check(){
      if(generation!==epoch)return;
      if(busy)return schedule(1000);
      try{
        const next=await request(item.id,"GET",{summary:true});
        if(generation!==epoch)return;
        if(busy)return schedule(1000);
        if(notice&&$("#cloudError").textContent===notice)err("");
        failures=0;
        if(next.state!==item.state&&!running(next)){
          busy=true;
          try{await detail(item);}finally{busy=false;}
          return;
        }
        schedule(running(next)?2400:30000);
      }catch(e){
        if(generation!==epoch)return;
        if(busy)return schedule(1000);
        if(personal&&([401,403,404,410].includes(e.status)||Date.now()>=item.expires)){
          body.replaceChildren();tasks=[];store();err(e.message);
          return;
        }
        const delay=backoff(++failures);
        notice="연결 지연 · "+delay/1000+"초 후 작업 상태를 다시 확인합니다.";
        err(notice);schedule(delay);
      }
    }
    schedule(running(item)?1800:Math.max(0,Math.min(item.expires-Date.now(),30000)));
  }
  async function detail(item){
    let result;
    try{result=await request(item.id);}
    catch(e){
      if(personal&&[403,404].includes(e.status))await open("tasks");
      throw e;
    }
    epoch++;clearTimeout(timer);
    if(personal){
      if(result.state==="done"&&!item.copy)Object.assign(item,{published:result.published,publishing:result.publishing,resolved:result.resolved});
      if(result.pullTarget)item.pullTarget=result.pullTarget;
      if(result.linked){item.linked=result.linked;item.pr=result.linked.url;unsynced.delete(item.id);}
    }else if(item.parent)inheritPull(item,tasks.find(t=>t.id===item.parent));
    updateTask(item,result);store();
    const source=item.state!=="done"?null:personal?result.source:await readSource(item.id);
    if(personal&&source&&origins.has(item.id))source.project=origins.get(item.id);
    const files=result.files||[],meta=item.meta;
    const current=item.review?[]:mergeFiles(source?.inputs||[],files);
    const changes=changesOf(source?.base||[],current);
    const canContinue=!!source && current.length<=16;
    const waiting=unsynced.get(item.id);
    const linked=item.linked||waiting;
    const target=!linked&&source&&item.state==="done"?item.pullTarget:null;
    const link=linked||target;
    body.innerHTML=`<h2>${esc(item.title)}</h2><p>v${Number(item.version||1)} · ${statuses[item.state]} · ${esc(item.model)} ${costText(item)}</p>
      <p class="summary">${esc(result.summary||(item.repair?"AI가 수정 중입니다. 이 창에서 완료 후 재검사할 수 있습니다.":"작업 기록에서 진행 상황을 확인하세요."))}</p>
      ${result.searches!=null?`<p>${result.searches?"웹 검색 "+Number(result.searches)+"회 완료 · 각 URL의 접근 여부는 요약을 확인하세요.":"참고 URL의 웹 검색이 완료되지 않았습니다."}</p>`:""}
      ${item.parent && tasks.some(t=>t.id===item.parent)?'<button id="parentTask">이전 버전 열기</button>':""}
      ${item.state==="done"&&!source&&!item.review?"<p>이 브라우저에 비교 원본이 없습니다. 결과 파일만 저장할 수 있습니다.</p>":""}
      ${changes.length?`<h3>원본 대비 변경 · ${changes.length}개</h3>`:""}
      ${changes.map((c,k)=>`<div class="pickChange"><input type="checkbox" data-pick="${k}" aria-label="${esc(c.path)} 선택" checked>${diffView(c,esc)}</div>`).join("")}
      ${meta?`<p>${esc(meta.repo)} · ${esc(meta.branch)} · ${esc(meta.sha.slice(0,7))}</p>`:""}
      ${link?`<section class="prSummary"><div><strong>초안 PR #${Number(link.number)}</strong> · ${target?"비교 기준":"반영된 커밋"} <code>${esc(link.sha.slice(0,7))}</code>
        <small>${esc(link.branch)} → ${esc(meta.branch)}</small></div>
        <a href="https://github.com/${esc(link.repo)}/pull/${Number(link.number)}" target="_blank" rel="noreferrer">PR 열기 ↗</a></section>`:""}
      ${waiting?'<div class="prPending">GitHub 반영 완료 · 보관함에 연결 기록을 저장하지 못했습니다.<button id="retryLink">연결 기록 다시 저장</button></div>':""}
      ${item.review&&item.number&&item.reviewPaths&&item.state==="done"?'<section id="reviewDraft"></section>':""}
      ${linked||item.review?'<div class="commitChecks"></div>':""}
      ${source?.project?`<p>원본 프로젝트 · ${esc(source.project)}</p>`:""}
      ${source&&current.length&&!item.review?'<section id="verifyTask" aria-label="실행 및 검사"></section>':""}
      ${canContinue?`<details class="follow"><summary id="continueTask">이어서 수정</summary><textarea id="followText" rows="3" placeholder="이번 결과에서 바꿀 부분을 적어 주세요"></textarea><p>현재 버전 전체 파일 ${current.length}개와 요약을 보냅니다. 새 버전이 생기며 사용료가 추가됩니다.</p><button id="sendFollow" class="solid">다음 버전 만들기</button></details>`:""}
      ${target?`<section id="pullReview"><div class="pullTools"><strong>PR #${Number(target.number)} 이어서 수정</strong>
        <button id="comparePull">PR과 비교</button></div><div id="pullDelta" aria-live="polite">초안과 비교한 뒤 추가할 파일을 선택하세요.</div></section>`:""}
      <div class="cloudActions"><button id="backInbox">작업함</button>
      ${item.state==="done"&&!item.copy&&!item.published&&!item.linked&&!item.pr?`<button id="resolveTask">${item.resolved?"검토 대기로":"검토 완료"}</button>`:""}
      <button id="deleteTask">삭제</button>${current.length?'<button id="saveFiles">새 프로젝트로 저장</button>':""}
      ${changes.length && source?.project?'<button id="applyFiles" class="solid">원본에 선택 적용</button>':""}
      ${changes.length && meta && !item.pr && !link?'<button class="solid" id="createPull">초안 PR 만들기</button>':""}
      ${!link&&item.pr?.startsWith("https://github.com/")?`<a href="${esc(item.pr)}" target="_blank" rel="noreferrer">PR 열기 ↗</a>`:""}</div>`;
    body.scrollTop=0;
    if(personal||running(item))watchDetail(item);
    action("#backInbox",()=>personal?open("tasks"):navigate("tasks"));
    const saveReview=async(action,data)=>{
      if(personal)Object.assign(item,(await space.request(action,{id:item.id,...data})).task);
      else{
        if(action==="taskResolve")item.resolved=data.resolved;
        if(action==="taskPublishStart"){
          return navigator.locks.request("review:"+item.id,()=>{
            const records=JSON.parse(localStorage.getItem(key)||"[]");
            const current=records.find(t=>t.id===item.id);
            if(!current||current.published||current.publishing)throw Error("작업을 다시 열어 게시 상태를 확인하세요.");
            item.publishing=current.publishing=true;
            localStorage.setItem(key,JSON.stringify(records));
          });
        }
        if(action==="taskPublishEnd"){
          delete item.publishing;
          if(data.reviewId){item.published=data.reviewId;item.resolved=true;}
        }
        store();
      }
      if(item.published)$("#resolveTask")?.remove();
    };
    action("#resolveTask",async()=>{
      await saveReview("taskResolve",{resolved:!item.resolved});
      return personal?open("tasks"):navigate("tasks");
    });
    if($("#reviewDraft"))reviewComment({root:$("#reviewDraft"),item,summary:result.summary,esc,action,save:saveReview,
      client:connected?.meta.repo.toLowerCase()===meta.repo.toLowerCase()&&token?github(token):null});
    if(linked||item.review)showChecks(body.querySelector(".commitChecks"),github(token),linked||meta,esc,true);
    const selected=()=>Array.from(body.querySelectorAll("[data-pick]:checked"),b=>changes[Number(b.dataset.pick)]);
    const checkedFiles=()=>selected().map(c=>({path:c.path,content:c.after}));
    action("#parentTask",()=>detail(tasks.find(t=>t.id===item.parent)));
    let fix;
    action("#sendFollow",()=>{
      const prompt=$("#followText").value.trim();
      const fromCheck=fix&&prompt.includes(fix.note);
      if(fromCheck&&!fix.valid())throw Error("수정 요청을 작성한 뒤 검사 대상이 바뀌었습니다. 다시 검사하고 요청을 작성하세요.");
      return submit(prompt,fromCheck?fix.files:current,source,item,result.summary);
    });
    action("#applyFiles",async()=>{
      const chosen=selected();
      if(!chosen.length)throw Error("변경 파일을 선택하세요.");
      if(!confirm(source.project+"에 선택한 파일을 적용할까요? 변경 기록에서 복원할 수 있습니다.\n"+chosen.map(c=>c.path).join("\n")))return;
      await applyProject(source.project,chosen);d.close();
    });
    action("#deleteTask",async()=>{
      if(!confirm("클라우드 기록과 결과를 삭제할까요? 이미 시작한 AI 요청에는 비용이 발생할 수 있습니다."))return;
      await request(item.id,"DELETE");origins.delete(item.id);if(!personal)await forgetSource(item.id);tasks=tasks.filter(t=>t!==item);store();navigate("tasks");
    });
    action("#saveFiles",async()=>{
      const snapshot=mergeFiles(source?.base||[],checkedFiles());
      if(!snapshot.length)throw Error("저장할 파일을 선택하세요.");
      await saveProject(item.title,snapshot,source?.project);d.close();
    });
    async function recordPull(receipt){
      if(personal){
        unsynced.set(item.id,receipt);
        try{
          await space.request("taskLink",{id:item.id,linked:receipt,expectedHead:item.pullTarget?.sha});
        }catch(e){
          await detail(item);
          if(unsynced.has(item.id))throw e;
          return;
        }
        unsynced.delete(item.id);
      }
      item.linked=receipt;item.pr=receipt.url;
      store();await detail(item);
    }
    action("#retryLink",()=>recordPull(waiting));
    if(target)for(const box of body.querySelectorAll("[data-pick]")){
      box.addEventListener("change",()=>{
        $("#pullDelta").textContent="선택이 바뀌었습니다. PR과 다시 비교하세요.";
      });
    }
    action("#comparePull",async()=>{
      const delta=$("#pullDelta");
      delta.textContent="PR의 변경 사항을 확인하고 있습니다…";
      let rows;
      try{rows=await github(token).pullDiff(meta,target,current);}
      catch(e){delta.textContent=e.message;return;}
      if(!rows.length){delta.textContent="이 버전의 파일은 이미 PR과 일치합니다.";return;}
      const updated=new Set(changesOf(source.inputs,current).map(c=>c.path));
      const picked=new Set(selected().map(c=>c.path));
      delta.innerHTML=`<p>이 목록에서 체크한 파일만 커밋합니다. 기준 커밋 <code>${esc(target.sha.slice(0,7))}</code></p>
        ${rows.map((c,i)=>`<div class="pickChange"><input type="checkbox" data-pr-pick="${i}" aria-label="PR에 ${esc(c.path)} 추가" ${updated.has(c.path)&&picked.has(c.path)?"checked":""}>${diffView(c,esc)}</div>`).join("")}
        <div class="pullTools"><small id="prCount"></small><button id="appendPull" class="solid">선택한 파일 커밋</button></div>`;
      const chosen=()=>Array.from(delta.querySelectorAll("[data-pr-pick]:checked"),box=>rows[Number(box.dataset.prPick)]);
      const count=()=>{
        const n=chosen().length;
        $("#prCount").textContent=n+" / "+rows.length+"개 선택";
        $("#appendPull").disabled=!n;
      };
      delta.onchange=count;count();
      action("#appendPull",async()=>{
        const files=chosen().map(c=>({path:c.path,content:c.after}));
        if(!files.length)throw Error("PR에 추가할 파일을 선택하세요.");
        if(!confirm(target.repo+" · 초안 PR #"+target.number+"에 다음 파일을 커밋할까요?\n"+target.branch+" · "+target.sha.slice(0,7)+" 기준\n"+files.map(f=>f.path).join("\n")+"\n선택한 파일은 전체 내용으로 교체되며 Actions 비용이 발생할 수 있습니다."))return;
        const boxes=body.querySelectorAll("[data-pick],[data-pr-pick]");
        boxes.forEach(b=>b.disabled=true);
        try{
          const receipt=await github(token).appendPull(meta,target,item.title,files);
          await recordPull(receipt);
        }finally{boxes.forEach(b=>b.disabled=false);}
      });
    });
    action("#createPull",async()=>{
      const chosen=checkedFiles();
      if(!chosen.length)throw Error("파일을 선택하세요.");
      if(!token)throw Error("GitHub 탭에서 쓰기 권한이 있는 토큰으로 연결한 뒤 작업 기록을 다시 열어 주세요.");
      if(!confirm(meta.repo+" → "+meta.branch+"에 대한 새 브랜치와 초안 PR을 만들까요? 같은 경로의 파일은 브랜치에서 전체 교체됩니다.\n"+chosen.map(f=>f.path).join("\n")))return;
      await recordPull(await github(token).pull(meta,item.title,chosen,true));
    });
    const root=body.querySelector("#verifyTask");
    if(!root)return;
    // Restore the exact file selection before allowing any action on this version.
    body.inert=true;
    body.setAttribute("aria-busy","true");
    try{
      await setupVerification({root,item,source,current,changes,selected,space,personal,action,esc,
        onTrial:trial=>{if(!personal){item.failedCheck=failedCheck(trial);store();}},
        onRepair:repair=>submit(repair.prompt,repair.files,source,item,"",repair),
        onOpenRepair:async id=>{
          await init(personal);
          const child=tasks.find(t=>t.id===id);
          if(!child)throw Error("수정 버전이 만료되었거나 삭제됐습니다.");
          await detail(child);
        },
        onCopy:async files=>{
          if(!space.name){d.close();space.open();return;}
          if(!confirm(space.name+"에 선택한 파일 "+files.length+"개를 비공개 검사 사본으로 최대 24시간 보관할까요? 브라우저 기록은 유지되며 별도로 삭제할 수 있습니다. AI 호출과 빌드는 시작하지 않습니다."))return;
          const id=crypto.randomUUID();
          await space.request("taskCopy",{id,title:item.title,version:item.version,files});
          await init(true);
          await detail(tasks.find(t=>t.id===id));
        },
        onFix:value=>{fix=value;}
      });
    }finally{
      body.inert=false;
      body.removeAttribute("aria-busy");
    }
  }
}
