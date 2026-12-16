export function validSteps(steps){
  return Array.isArray(steps)&&steps.length<=6&&steps.every(s=>
    [s?.button,s?.expect].every(v=>typeof v==="string"&&v.trim()&&v.length<=90&&!/[\r\n]|→|->/.test(v)));
}
export function validEnvironment(env){
  return !!env&&Object.keys(env).every(k=>["repo","install","cache","scenario"].includes(k))&&
    typeof env.repo==="string"&&env.repo.length<=160&&(!env.repo||/^[\w-]+\/[\w-][\w.-]*$/.test(env.repo))&&
    ["auto","ci","install"].includes(env.install)&&typeof env.cache==="boolean"&&
    validSteps(env.scenario)&&env.scenario.every(s=>Object.keys(s).length===2);
}
export function installMode(mode,paths){
  const locked=paths.includes("package-lock.json");
  if(mode==="ci"&&!locked)throw Error("npm ci를 사용하려면 package-lock.json을 포함하세요.");
  return mode==="auto"?(locked?"ci":"install"):mode;
}
export function parseSteps(text){
  const steps=text.split("\n").filter(s=>s.trim()).map(line=>{
    const [button,expect,rest]=line.split(/→|->/).map(v=>v.trim());
    if(rest!==undefined||!button||!expect||button.length>90||expect.length>90)throw Error("버튼과 결과 문구를 90자 이내로 입력하세요. 예) 시작 → 첫 문제");
    return {button,expect};
  });
  if(steps.length>6)throw Error("버튼 검사는 최대 6단계입니다.");
  return steps;
}
export const stepText=steps=>(steps||[]).map(s=>s.button+" → "+s.expect).join("\n");
export function runSettings(run){
  if(!run?.install)return "";
  const labels={pending:"캐시 확인 중",hit:"캐시 복원",miss:"기존 캐시 없음",off:"캐시 미사용"};
  return "npm "+run.install+" · "+(labels[run.cache]||"캐시 미확인");
}
