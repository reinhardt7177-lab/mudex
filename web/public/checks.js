// Bind every run and review to the commit currently shown in the panel.
export function showChecks(root,client,meta,esc,watch=false){
  const labels={success:"통과",failure:"실패",cancelled:"취소",skipped:"건너뜀",timed_out:"시간 초과",neutral:"중립",action_required:"승인 필요",stale:"만료",startup_failure:"시작 실패"};
  let timer,round=0;
  async function update(){
    clearTimeout(timer);
    if(!root.isConnected)return;
    const refresh=root.querySelector("[data-refresh]");
    if(refresh)refresh.disabled=true;
    try{
      const runs=await client.checks(meta);
      if(!root.isConnected)return;
      const running=runs.some(r=>r.status!=="completed");
      const title=!runs.length?"미실행":runs.some(r=>r.conclusion==="failure")?"실패":
        running?"진행 중":runs.every(r=>r.conclusion==="success")?"통과":"결과 확인";
      root.innerHTML=`<div class="checkHead"><b>자동 검사 · ${title}</b><small>${esc(meta.sha.slice(0,7))}</small><button data-refresh>새로 고침</button></div>`+
        (runs.map(r=>`<div class="checkRun"><a href="https://github.com/${esc(meta.repo)}/actions/runs/${Number(r.id)}" target="_blank" rel="noreferrer">${esc(r.name)} ↗</a>
        <small>${esc(r.event)}</small><b data-result="${esc(r.conclusion)}">${r.status!=="completed"?(r.status==="in_progress"?"진행 중":"대기 중"):labels[r.conclusion]||"결과 확인"}</b>
        ${r.conclusion==="failure"?`<button data-retry="${Number(r.id)}">실패한 작업 재실행</button>`:""}</div>`).join("")||"<p>이 커밋의 실행 기록이 없습니다. 저장소의 자동 실행 조건을 확인하거나 Actions에서 직접 실행하세요.</p>")+
        '<div role="alert"></div>';
      root.querySelector("[data-refresh]").onclick=()=>{round=0;update();};
      for(const b of root.querySelectorAll("[data-retry]"))b.onclick=async()=>{
        if(!confirm(meta.repo+" · "+meta.sha.slice(0,7)+"의 실패한 작업을 다시 실행할까요? Actions 비용이 발생할 수 있습니다."))return;
        clearTimeout(timer);
        b.disabled=true;
        try{
          await client.retry(meta,Number(b.dataset.retry));
          b.textContent="재실행 요청됨";round=0;timer=setTimeout(update,6000);
        }catch(e){root.querySelector("[role=alert]").textContent=e.message;b.disabled=false;}
      };
      if((running||(!runs.length&&watch))&&++round<24)timer=setTimeout(update,8000);
    }catch(e){
      root.textContent="검사 조회 실패 · "+e.message;
      const retry=document.createElement("button");
      retry.textContent="다시 확인";retry.onclick=update;root.append(retry);
    }
  }
  root.textContent="커밋 검사 결과를 확인하고 있습니다…";
  update();
}

export function showReviews({root,client,repo,esc,action,submit,baseSha}){
  return client.prs(repo).then(prs=>{
    root.innerHTML='<hr><h3>PR 코드 리뷰</h3>'+ (prs.length?
      `<label>열린 PR<select id="pullChoice">${prs.map((p,k)=>`<option value="${k}">#${Number(p.number)} · ${esc(p.title)}</option>`).join("")}</select></label>
      <button id="readPatch">변경 내역 보기</button><div id="patchScope"></div>`:"<p>열린 PR이 없습니다.</p>");
    if(!prs.length)return;
    const select=root.querySelector("select"),scope=root.querySelector("#patchScope");
    select.onchange=()=>scope.replaceChildren();
    action("#readPatch",async()=>{
      const pr=prs[Number(select.value)],sha=pr.head.sha;
      const {files,omitted}=await client.reviewFiles(repo,pr.number,sha);
      if(pr!==prs[Number(select.value)])return;
      scope.innerHTML=`<div class="commitChecks"></div><p>지원하는 변경 파일 ${files.length}개 · 제외 ${omitted}개<br>선택한 변경 줄과 주변 코드만 Terra에 보냅니다. 민감한 내용은 제외하세요. 리뷰 초안은 무덱스에만 남습니다.</p>
      ${files.map((f,i)=>`<div class="pickChange"><input type="checkbox" data-review="${i}" aria-label="${esc(f.path)} 검토"><details class="change"><summary>${esc(f.path)}</summary><pre>${esc(f.content)}</pre></details></div>`).join("")}
      ${files.length?'<button class="solid" id="requestReview">선택한 변경 리뷰 · AI 비용</button>':""}`;
      if(sha===baseSha)scope.querySelector(".commitChecks").remove();
      else showChecks(scope.querySelector(".commitChecks"),client,{repo,sha},esc,true);
      action("#requestReview",async()=>{
        const chosen=[...scope.querySelectorAll("[data-review]:checked")].map(c=>files[+c.dataset.review]);
        if(!chosen.length||chosen.length>16)throw Error("검토할 파일을 1~16개 선택하세요.");
        if(!confirm(repo+" #"+pr.number+" · "+sha.slice(0,7)+"에서 선택한 "+chosen.length+"개 파일의 변경을 AI로 검토할까요? 모델 사용료가 차감됩니다."))return;
        await submit("PR #"+pr.number+" 코드 리뷰 · "+sha.slice(0,7),chosen,{review:true,number:pr.number,meta:{repo,branch:pr.head.ref,sha},base:[]});
      });
    });
  });
}
