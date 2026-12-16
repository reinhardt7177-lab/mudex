import {guidePath,guidePicker} from "./guidance.js";
import {sizeOf} from "./references.js";

const folder=path=>path.slice(0,path.lastIndexOf("/")+1);
const stem=path=>path.split("/").pop().toLowerCase().replace(/\.[^.]+$/,"").replace(/[._-](test|spec)$/,"").replace(/^test[_-]/,"");
const isTest=path=>/(^|\/)(__tests__|tests?|spec)\/|[._-](test|spec)\.|(^|\/)test_/i.test(path);
const tokens=text=>text.replace(/([a-z])([A-Z])/g,"$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u)
  .filter(s=>s.length>1&&!/^(js|ts|html|css|src|test|tests|tsx|jsx|json|spec|md)$/.test(s));
const aliases={로그인:"login",결제:"payment",퀴즈:"quiz",검색:"search",이미지:"image",영상:"video",버튼:"button",게임:"game",회원가입:"signup",인증:"auth",장바구니:"cart",프로필:"profile",설정:"settings",모바일:"mobile",스타일:"style",홈:"home"};

// Score paths only. File contents stay on their originating device or GitHub until selected.
export function recommend(request,entries,chosen){
  const words=new Set(tokens(request));
  for(const [name,word] of Object.entries(aliases))if(request.includes(name))words.add(word);
  const matches=path=>tokens(path).some(t=>words.has(t));
  const paths=entries.map(f=>f.path);
  const sources=paths.filter(p=>!guidePath(p));
  const hits=sources.filter(p=>matches(p.split("/").pop()));
  const anchor=new Set([...chosen,...hits]),names=new Set(Array.from(anchor,stem));
  const result=new Map();
  for(const path of sources){
    if(names.has(stem(path)))result.set(path,isTest(path)?"관련 테스트":anchor.has(path)?(chosen.includes(path)?"직접 선택":"요청과 파일명 일치"):"같은 이름의 구현");
    else if(matches(folder(path)))result.set(path,"관련 폴더");
  }
  const folders=new Set();
  for(const path of [...anchor,...Array.from(result.keys()).slice(0,5)]){
    for(let i=path.indexOf("/");i>=0;i=path.indexOf("/",i+1))folders.add(path.slice(0,i+1));
  }
  if(!result.size)for(const p of sources)if(/^(index\.html|package\.json|(?:src\/)?(main|app|index)\.[jt]sx?)$/i.test(p))result.set(p,"프로젝트 시작 파일");
  for(const path of paths.filter(guidePath)){
    if(path.endsWith("AGENTS.md")){
      const dir=folder(path);
      if(!dir||folders.has(dir))result.set(path,dir?"관련 폴더 지침":"저장소 공통 지침");
    }else if(matches(folder(path))||tokens(folder(path)).some(t=>names.has(t)))result.set(path,"관련 스킬");
  }
  return result;
}

export function explore(root,{files,guides,read,checkHead,request,report,update,esc}){
  guides=guides.filter(g=>guidePath(g.path)&&g.size<=64000);
  const picks=new Set(),applied=new Map();
  const chosen=()=>Array.from(picks,i=>files[i]);
  const guidance=()=>Array.from(applied.values(),g=>g.text).join("\n\n");
  const size=()=>chosen().reduce((s,f)=>s+f.size,0)+sizeOf(guidance())-2;
  root.innerHTML='<div class="fileHead"><input type="search" placeholder="파일 찾기" aria-label="파일 찾기"><small id="selectedSize"></small></div><div class="fileOptions"></div>';
  const list=root.querySelector(".fileOptions"),search=root.querySelector("input");
  const section=root.nextElementSibling;
  const all=[...files,...guides];
  const stamp=()=>Array.from(picks).sort().join();
  let generation=0,applying=0;
  const contents=async selected=>Promise.all(selected.map(read));
  async function apply(path,text){
    const version=generation,selection=stamp();
    if(size()>120000||picks.size>16)throw Error("파일 선택을 줄인 뒤 지침을 적용하세요.");
    let filesAtApproval;
    applying++;
    try{filesAtApproval=checkHead?null:await contents(chosen());}finally{applying--;}
    if(version!==generation||selection!==stamp()||!list.isConnected)throw Error("대상이 바뀌었습니다. 지침을 다시 선택하세요.");
    applied.set(path,{text,filesAtApproval});
    paint();
  }
  function paint(){
    const rec=recommend(request(),all,chosen().map(f=>f.path));
    const filter=search.value.trim().toLowerCase();
    const ranked=files.map((f,i)=>({f,i,reason:rec.get(f.path)}))
      .filter(({f,i})=>picks.has(i)||f.path.toLowerCase().includes(filter))
      .sort((a,b)=>Number(picks.has(b.i))-Number(picks.has(a.i))||Number(!!b.reason)-Number(!!a.reason));
    list.innerHTML=ranked.slice(0,200).map(({f,i,reason})=>
      '<label><input type="checkbox" value="'+i+'" '+(picks.has(i)?"checked":"")+'><span>'+esc(f.path)+
      (reason?' <em>'+esc(reason)+'</em>':'')+'</span><small>'+(f.size<1024?f.size+' B':(f.size/1024).toFixed(1)+' KB')+'</small></label>').join("")||"<small>선택할 파일이 없습니다.</small>";
    root.querySelector("#selectedSize").textContent=picks.size+" / 16개 · "+(size()/1024).toFixed(1)+" KB";
    const sorted=guides.slice().sort((a,b)=>Number(rec.has(b.path))-Number(rec.has(a.path)));
    guidePicker(section,sorted,async f=>(await read(f)).content,apply);
    for(const button of section.querySelectorAll("[data-guide]")){
      const path=button.dataset.guide;
      if(rec.has(path))button.append(" · "+rec.get(path));
      if(applied.has(path)){
        button.textContent="적용됨 · "+path+" ×";
        button.onclick=()=>{applied.delete(path);paint();};
      }
    }
    update();
  }
  function invalidate(){
    generation++;
    if(applied.size){applied.clear();report("파일이 변경되어 적용한 지침을 해제했습니다. 내용을 다시 확인하세요.");}
    paint();
  }
  list.onchange=e=>{
    const i=+e.target.value;
    if(e.target.checked)picks.add(i);else picks.delete(i);
    invalidate();
  };
  search.oninput=paint;
  paint();
  return {paint,size,async collect(){
    if(applying)throw Error("지침을 적용하고 있습니다. 적용 후 다시 실행하세요.");
    const selected=chosen(),version=generation;
    if(selected.length>16||size()>120000)throw Error("파일은 16개, 지침 포함 120KB까지 선택하세요.");
    if(applied.size&&checkHead)await checkHead();
    const inputs=await contents(selected);
    for(const [path,g] of applied){
      // GitHub blobs are immutable and the branch tip was checked above.
      if(checkHead)continue;
      const latest=await read(guides.find(f=>f.path===path));
      if(g.text!=="선택한 프로젝트 지침 · "+path+"\n"+latest.content||
        g.filesAtApproval&&inputs.some((v,i)=>v.content!==g.filesAtApproval[i]?.content)){
        invalidate();throw Error("파일 또는 지침이 바뀌어 적용을 해제했습니다. 내용을 다시 확인하세요.");
      }
    }
    if(version!==generation)throw Error("파일 선택이 변경됐습니다. 다시 확인하세요.");
    return {inputs,guide:guidance()};
  }};
}
