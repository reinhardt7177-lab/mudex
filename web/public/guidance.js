// Discover Markdown only. Hidden directories are allowed solely for conventional skill definitions.
export function guidePath(path){
  if(typeof path!=="string"||path.length>240)return false;
  const parts=path.split("/");
  const file=parts.pop();
  if(!["AGENTS.md","SKILL.md"].includes(file))return false;
  return parts.every((p,i)=>(/^[\p{L}\p{N}_@()][\p{L}\p{N}\p{M}_. ()-]*$/u.test(p)&&
    !/^(node_modules|dist|secrets?|build|vendor)$/i.test(p))||
    (file==="SKILL.md"&&[".codex",".agents",".claude"].includes(p)&&parts[i+1]==="skills"));
}
export function guidePicker(root,files,load,choose){
  const guides=files.filter(f=>guidePath(f.path)&&f.size<=64000);
  root.replaceChildren();
  if(!guides.length)return;
  root.className="guideList";
  const title=document.createElement("b"),preview=document.createElement("div");
  title.textContent="프로젝트 지침과 스킬 · "+guides.length;
  root.append(title);
  let seq=0;
  for(const f of guides){
    const button=document.createElement("button");
    button.type="button";button.dataset.guide=f.path;button.textContent=f.path;
    button.onclick=async()=>{
      const request=++seq;
      preview.textContent="내용 읽는 중…";
      try{
        const text=await load(f);
        if(request!==seq)return;
        if(text.length>16000||!text.trim())throw Error("본문이 비어 있거나 16,000자를 넘습니다.");
        const pre=document.createElement("pre"),attach=document.createElement("button");
        pre.textContent=text;
        attach.type="button";attach.className="btn pri";attach.id="attachGuide";attach.textContent="이 요청에 적용";
        attach.onclick=async()=>{
          attach.disabled=true;
          try{await choose(f.path,"선택한 프로젝트 지침 · "+f.path+"\n"+text);attach.textContent="적용됨";}
          catch(e){if(request===seq)preview.textContent=e.message;}
        };
        preview.replaceChildren(pre,attach);
      }catch(e){if(request===seq)preview.textContent=e.message;}
    };
    root.append(button);
  }
  root.append(preview);
}

export const serverGuide="백엔드가 필요한 새 앱은 사용자가 다른 환경을 지정하지 않으면 Node.js 22에서 npm start로 실행하도록 package.json과 server.js를 작성하세요. process.env.PORT 또는 3000에서 수신하고 public/index.html에 화면을 넣어 fetch('/api/...')로 JSON을 주고받으세요. 서버 미리보기에서는 설치 후 외부 통신이 차단되므로 CDN과 외부 서비스에 의존하지 마세요. 동기화 · 배포에서 프로젝트를 저장하고 실행 환경에서 서버 실행을 누르도록 안내하세요.";
