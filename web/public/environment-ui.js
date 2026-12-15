import {parseSteps,stepText,validEnvironment,installMode} from "./environment.js";
import {repoName} from "./github.js";

export function environmentEditor({root,repo,credential,field,connected,paths,record,action,persist}){
  const prefix=root.id;
  const $=selector=>root.querySelector(selector);
  root.className="envEditor";
  root.innerHTML='<div class="envInstall"><label>설치 방식<select><option value="auto">자동 · 잠금 파일 기준</option><option value="ci">npm ci</option><option value="install">npm install</option></select></label>'+
    '<label class="envCache"><input type="checkbox"> npm 다운로드 캐시 사용</label><small class="envHint"></small></div>'+
    '<div class="envBar"><span role="status"></span><button id="'+prefix+'Reset">초기화</button><button id="'+prefix+'Save">환경 저장</button></div>'+
    '<small>개인 보관함에 저장소·설치 방식·검사 동작을 저장합니다. 토큰은 현재 탭에서만 사용합니다.</small>';
  const mode=$("select"),cache=$("input"),note=$("[role=status]");
  const read=()=>{
    const value={repo:repo.value.trim()?repoName(repo.value):"",install:mode.value,cache:cache.checked,scenario:parseSteps(field.value)};
    if(!validEnvironment(value))throw Error("저장소와 검사 동작을 확인하세요.");
    return value;
  };
  function show(){
    const files=paths(),built=files.includes("package.json");
    $(".envInstall").hidden=!built;
    repo.parentElement.hidden=credential.parentElement.hidden=!built;
    credential.placeholder=connected(repo.value.trim())?"이 저장소에 연결됨":"github_pat_…";
    const enabled=built&&files.includes("package-lock.json")&&mode.value!=="install";
    cache.disabled=!enabled;
    let label;
    try{label="npm "+installMode(mode.value,files)+" 실행 예정";}
    catch(e){label=e.message;}
    $(".envHint").textContent=label+(enabled?" · 선택 시 GitHub에 npm 패키지를 캐시합니다.":" · 캐시는 잠금 파일이 있는 npm ci에서만 사용합니다.");
    $("#"+prefix+"Reset").hidden=!record.environment;
  }
  function restore(){
    const env=record.environment;
    repo.value=env?.repo||"";
    mode.value=env?.install||"auto";
    cache.checked=!!env?.cache;
    field.value=stepText(env?.scenario);
    note.textContent=env?"저장된 환경":"기본 환경";
    show();
  }
  restore();
  for(const element of [repo,mode,cache,field])element.addEventListener("input",()=>{
    if(element===repo)credential.value="";
    note.textContent="저장 전";
    show();
  });
  async function save(value){
    const version=record.environmentVersion||0;
    const next=await persist({version,environment:value});
    record.environmentVersion=next;record.environment=value;
    if(!value){
      credential.value="";
      restore();field.dispatchEvent(new Event("input"));
    }
    note.textContent=value?"환경 저장됨":"초기화됨";
    show();
  }
  action("#"+prefix+"Save",()=>save(read()));
  action("#"+prefix+"Reset",()=>{
    if(confirm("저장한 실행 환경과 검사 동작을 초기화할까요? 기존 실행 기록은 남습니다."))return save(null);
  });
  return {show,read,forBuild(){
    const value=read();
    if(!value.repo)throw Error("비공개 실행 저장소를 지정하세요.");
    installMode(value.install,paths());
    return value;
  }};
}
