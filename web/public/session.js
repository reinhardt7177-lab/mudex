// Sign out of Mudex across tabs, preserving project data and the device's training quota.
const signal="mudex.logout";
const opened=localStorage.getItem(signal);
let leaving=false;
export function clearIdentity(settings){
  for(const key of ["code","name","cohort","approval"])delete settings[key];
}

export function bindLogout(stop=()=>{}){
  function exit(){
    if(leaving)return;
    leaving=true;
    stop();
    sessionStorage.removeItem("mudex.teacher");
    for(const key of Object.keys(sessionStorage)){
      if(/^mudex\.mcp\..+\.token$/.test(key))sessionStorage.removeItem(key);
    }
    document.body.inert=true;
    document.body.replaceChildren();
    history.replaceState(null,"",location.pathname);
    location.reload();
  }
  window.addEventListener("storage",e=>{
    if(e.storageArea===localStorage&&e.key===signal&&e.newValue!==opened)exit();
  });
  window.addEventListener("pageshow",e=>{
    if(e.persisted&&localStorage.getItem(signal)!==opened)exit();
  });
  return ()=>{
    if(!confirm("이 브라우저의 모든 무덱스 탭에서 로그아웃할까요?\n진행 중인 브라우저 작업은 중단됩니다. 저장된 프로젝트와 대화는 이 기기에 남습니다. 이미 시작한 클라우드 작업과 연수는 계속됩니다."))return;
    const settings=JSON.parse(localStorage.getItem("mudex.settings")||"{}");
    clearIdentity(settings);
    localStorage.setItem("mudex.settings",JSON.stringify(settings));
    for(const key of ["mudex.job","mudex.last.code","mudex.last.video"])localStorage.removeItem(key);
    localStorage.setItem(signal,crypto.randomUUID());
    exit();
  };
}
