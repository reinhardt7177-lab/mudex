// Sign out of Mudex across tabs, preserving project data and individual spending.
const signal="mudex.logout";
const opened=localStorage.getItem(signal);
let leaving=false;
export function clearIdentity(settings){
  for(const key of ["code","name","cohort","participant","approval"])delete settings[key];
}

export function clearTabSecrets(){
  sessionStorage.removeItem("mudex.teacher");
  for(const key of Object.keys(sessionStorage)){
    if(/^mudex\.mcp\..+\.token$/.test(key))sessionStorage.removeItem(key);
  }
}
const identity=()=>JSON.parse(localStorage.getItem("mudex.settings")||"{}");
export function bindLogout(stop=()=>{},admin=false){
  const initial=identity().code;
  function changed(){
    const now=identity();
    return localStorage.getItem(signal)!==opened || (initial!==now.code && (!admin||!!now.cohort));
  }
  function exit(){
    if(leaving)return;
    leaving=true;
    stop();
    clearTabSecrets();
    document.body.inert=true;
    document.body.replaceChildren();
    history.replaceState(null,"",location.pathname);
    location.reload();
  }
  window.addEventListener("storage",e=>{
    if(e.storageArea===localStorage&&changed())exit();
  });
  window.addEventListener("pageshow",e=>{
    if(e.persisted&&changed())exit();
  });
  return ()=>{
    if(!confirm("이 브라우저의 모든 무덱스 탭에서 로그아웃할까요?\n진행 중인 브라우저 작업은 중단됩니다. 같은 계정으로 이 브라우저에 다시 입장하면 내 작업을 볼 수 있습니다. 이미 시작한 클라우드 작업과 연수는 계속됩니다."))return;
    const settings=identity();
    clearIdentity(settings);
    localStorage.setItem("mudex.settings",JSON.stringify(settings));
    for(const key of ["mudex.job","mudex.last.code","mudex.last.video"])localStorage.removeItem(key);
    localStorage.setItem(signal,crypto.randomUUID());
    exit();
  };
}
