import {validPath} from "./paths.js";

const advice={
  install:"설치 실패 · 의존성 버전과 잠금 파일의 일치 여부를 확인하세요.",
  test:"테스트 실패 · 실패한 테스트가 기대하는 동작과 구현을 비교하세요.",
  build:"빌드 실패 · 모듈 경로와 빌드 설정을 확인하세요.",
  screen:"화면 검사 실패 · 표시 오류가 난 화면과 연결된 파일을 선택하세요."
};
export const testFile=path=>/(^|\/)(__tests__|tests?|spec|e2e)(\/|\.)|\.(test|spec)\./i.test(path);
function related(path,stage){
  if(!validPath(path)||/(^|[./_-])(env|token|password|private|secret|credentials?|keys?)([./_-]|$)/i.test(path))return false;
  if(stage==="install")return ["package.json","package-lock.json"].includes(path);
  if(stage==="build"&&/^(package|tsconfig)\.json$/.test(path))return true;
  if(stage!=="test"&&testFile(path))return false;
  return /\.(html?|css|s[ac]ss|[cm]?[jt]sx?|vue|svelte)$/i.test(path);
}

// Preview errors may contain arbitrary page text. Only derive fixed categories and numbers.
function issue(error){
  if(/^가로 넘침 [0-9]{1,7}px$/.test(error))return error;
  if(error.startsWith("이미지 확인"))return "이미지 표시 실패";
  if(error.startsWith("표시된 내용")||error.startsWith("화면에 표시"))return "빈 화면";
  if(error.startsWith("페이지가 응답"))return "응답 없음";
  if(error.includes("버튼")||error.includes("문구"))return "버튼 동작 또는 결과 문구 불일치";
  const kind=error.match(/^(?:Uncaught (?:\(in promise\) )?)?(TypeError|ReferenceError|RangeError|SyntaxError)\b/);
  if(kind)return kind[1];
  if(error.startsWith("불러오기 실패"))return "리소스 로드 실패";
  return "페이지 실행 오류";
}
export function repairPlan(trial,files){
  const {report,run}=trial||{};
  const lines=[];
  let stage;
  if(run?.state==="failed"&&["install","test","build"].includes(run.stage)){
    stage=run.stage;
  }else if(report&&(!run||run.state==="done")){
    stage="screen";
    for(const screen of report.screens){
      if(!screen.errors.length)continue;
      const issues=new Set(screen.errors.map(issue));
      const step=screen.steps.findIndex(s=>!s.passed);
      if(step>=0)issues.add("버튼 "+(step+1)+"단계 실패");
      lines.push(screen.width+"px · "+[...issues].join(", "));
    }
    if(!lines.length)return null;
  }else return null;
  const scenario=(report?.scenario||trial.scenario||[]).map(({button,expect})=>({button,expect}));
  const summary=[advice[stage],...lines].join("\n");
  const candidates=files.filter(f=>related(f.path,stage));
  const prompt="검사 실패 수정\n"+summary+"\n선택한 파일에서 원인만 고쳐 주세요. 기존 기능과 테스트, 검사 조건을 유지하세요. 근거가 부족하면 추측으로 변경하지 마세요.";
  return {stage,summary,prompt,candidates,scenario};
}

export function validRepairOutput(inputs,files){
  let changed=false;
  for(const {path,content} of files){
    const old=inputs.find(f=>f.path===path);
    if(!old)return false;
    if(old.content===content)continue;
    if(testFile(path)||!content.trim())return false;
    if(path==="package.json"){
      try{
        const before=JSON.parse(old.content),after=JSON.parse(content);
        if(JSON.stringify(before.scripts)!==JSON.stringify(after.scripts))return false;
      }catch{return false;}
    }
    changed=true;
  }
  return changed;
}
