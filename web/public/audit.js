import {checkPage} from "./preview.js";

const drafts=new Map(), runs=new Map();
export function showAudit(panel,job,page,esc){
  if(!page){panel.innerHTML='<div class="blankPreview">검사할 HTML 파일을 먼저 만들어 주세요.</div>';return;}
  const key=JSON.stringify([job.id,page.file]);
  const event=job.events.findLast(e=>e.type==="screen_test" && e.report?.path===page.file);
  const local=runs.get(key);
  const last=local && (!event||local.at>event.at)?local:event;
  const modified=job.files.some(f=>f.lastModified>last?.at);
  panel.innerHTML=`<div class="testPanel"><header><h3>화면과 동작 검사</h3><span>${esc(page.file)}</span></header>
    <p>PC와 모바일에서 실행 오류와 가로 넘침을 확인합니다. AI 사용료가 들지 않습니다.</p>
    <label for="flowSteps">버튼 동작 <small>선택 · 최대 6단계</small></label>
    <textarea id="flowSteps" rows="3" placeholder="시작하기 -> 첫 번째 문제&#10;채점하기 -> 내 점수"></textarea>
    <p>버튼 이름과 클릭 후 새로 나올 문구를 → 또는 -> 로 구분해 한 줄씩 입력하세요. 동작 검사는 외부 스크립트와 통신을 제한합니다.</p>
    <button id="testFlow" class="btn pri">두 화면 검사</button><div role="status"></div></div>`;
  const input=panel.querySelector("#flowSteps"),button=panel.querySelector("#testFlow"),output=panel.querySelector("[role=status]");
  input.value=drafts.get(key)??last?.report?.scenario?.map(s=>s.button+" → "+s.expect).join("\n")??"";
  input.oninput=()=>drafts.set(key,input.value);
  function paint({report,at}){
    output.innerHTML=`<h4>검사 기록 <small>${new Date(at).toLocaleString("ko-KR")}</small></h4>`+report.screens.map(s=>`
      <section class="screenResult" data-ok="${s.ok}"><header><b>${s.width===390?"모바일":"PC"} <small>${s.width} × ${s.height}</small></b><strong>${s.ok?"✓ 통과":"확인 필요"}</strong></header>
      <p>${s.steps.length?"버튼 동작 "+s.steps.length+"단계":"초기 화면"} · 버튼 ${s.buttons??0}개 · 이미지 ${s.images??0}개</p>
      ${s.steps.map(a=>`<div>${a.passed?"✓":"×"} &nbsp;${esc(a.button)} → ${esc(a.expect)}</div>`).join("")}
      ${s.errors.slice(0,4).map(e=>`<div class="issue">${esc(e)}</div>`).join("")}
      ${s.labels?.length?`<small>버튼 이름 · ${esc(s.labels.filter(Boolean).join(", "))}</small>`:""}</section>`).join("");
  }
  if(last){
    paint(last);
    if(modified)output.prepend("검사 후 변경된 파일이 있습니다. 다시 검사해 주세요.");
  }
  button.onclick=async()=>{
    const started=Date.now();
    button.disabled=true;output.textContent="두 화면에서 실행 중…";
    try {
      const steps=input.value.split("\n").filter(s=>s.trim()).map(line=>{
        const [button,expect]=line.split(/→|->/).map(s=>s.trim());
        return {button,expect};
      });
      const report=await checkPage(job.id,page.file,1.6,steps);
      const entry={report,at:started};
      runs.set(key,entry);paint(entry);
    }catch(e){output.textContent=e.message;}
    finally{button.disabled=false;}
  };
}
