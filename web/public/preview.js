import {mediaRoot} from "./account.js";
import {siteType} from "./site-paths.js";
import {Workspace, mimeOf} from "./opfs.js";

// Runs inside the opaque sandbox. Storage is private to this document.
function observePage() {
  for (const key of ["localStorage","sessionStorage"]) {
    const values = new Map();
    const store = {
      getItem: k=>values.get(String(k)) ?? null,
      setItem: (k,v)=>values.set(String(k),String(v)),
      removeItem:k=>values.delete(String(k)), clear:()=>values.clear(),
      key:i=>Array.from(values.keys())[i]??null, get length(){return values.size}
    };
    try { Object.defineProperty(window,key,{value:store}); } catch {}
  }
  const notify = (message)=>parent.postMessage({mudexPreview:true,...message},"*");
  const error = msg=>notify({issue:String(msg).slice(0,350)});
  addEventListener("error",e=>error(e.message || "불러오기 실패 · "+(e.target?.getAttribute?.("data-file")|| e.target?.src||e.target?.href||"리소스")),true);
  addEventListener("unhandledrejection",e=>error(e.reason?.message || e.reason));
  const log=console.error;
  console.error=(...args)=>{ error(args.join(" ")); log.apply(console,args); };
  const visible=el=>{
    const box=el.getBoundingClientRect(),style=getComputedStyle(el);
    return box.width>0&&box.height>0&&style.visibility==="visible"&&style.opacity!=="0";
  };
  const buttons=()=>[...document.querySelectorAll('button,[role="button"],input[type="button"]')].filter(visible);
  const caption=el=>(el.getAttribute("aria-label")||el.innerText||el.value||"").trim().replace(/\s+/g," ").slice(0,90);
  const text=()=>document.body?.innerText?.trim()||"";
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let pending=false;
  addEventListener("message",async e=>{
    if(e.source!==parent||!e.data?.flow||pending)return;
    pending=true;
    const results=[];
    for(const {button,expect} of e.data.flow){
      const matches=buttons().filter(b=>caption(b)===button);
      const el=matches[0];
      let problem="";
      if(matches.length!==1)problem=matches.length?"같은 이름의 버튼이 여러 개예요.":"보이는 버튼이 없습니다.";
      else if(el.matches(":disabled,[aria-disabled=true]")||el.form||el.closest("a,form")||el.closest("[inert]"))problem="비활성 버튼, 링크 또는 양식은 누르지 않습니다.";
      else if(!expect)problem="기대하는 문구를 지정하세요.";
      else if(text().includes(expect))problem="클릭 전부터 결과 문구가 표시됩니다.";
      else {
        el.scrollIntoView({block:"center"});
        const b=el.getBoundingClientRect();
        if(!el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)))problem="다른 요소에 가려진 버튼입니다.";
        else{
          el.click();
          for(let i=0;i<20&&!text().includes(expect);i++)await sleep(75);
          if(!text().includes(expect))problem="기대 문구가 나타나지 않았습니다.";
        }
      }
      results.push({button,expect,passed:!problem,problem});
      if(problem)break;
    }
    report();
    notify({results});
  });
  function report(){
    const d=document;
    const canvases=[...d.querySelectorAll("canvas")].filter(visible);
    const painted=canvases.some(canvas=>{
      try{
        const sample=d.createElement("canvas");
        sample.width=sample.height=48;
        const ctx=sample.getContext("2d");
        ctx.drawImage(canvas,0,0,48,48);
        const pixels=new Uint32Array(ctx.getImageData(0,0,48,48).data.buffer);
        return pixels.some(value=>value!==pixels[0]);
      }catch{return false;}
    });
    notify({info:{title:d.title.slice(0,180),labels:buttons().slice(0,20).map(caption),overflow:Math.max(0,d.documentElement.scrollWidth-innerWidth),text_chars:(d.body?.innerText??"").trim().length,
      canvas:!!canvases.length,painted,content:[...d.querySelectorAll("svg,img,video,input,textarea,button")].some(visible)||!!(d.body&&visible(d.body)&&text()),
      buttons:d.querySelectorAll("button,[role=button],input[type=button]").length,
      images:d.images.length, visual:!!d.querySelector("canvas,svg,img,video,iframe,input,textarea,[style*='background']"),
      broken_images:[...d.images].filter(i=>i.complete&&!i.naturalWidth).slice(0,5).map(i=>(i.dataset.file||i.src).slice(0,120))}});
  }
  addEventListener("load",()=>setTimeout(report,300));
  addEventListener("message",e=>{if(e.source===parent&&e.data==="mudex-report") report();});
}

export async function pageDocument(job,path,isolated=false,snapshot=null) {
  const w=snapshot||new Workspace(job);
  const raw=await w.readText(path);
  const html=snapshot&&!raw.trim()?"<body></body>":raw;
  if (!html.trim()) throw Error("HTML 파일이 비어 있어요.");
  const root=snapshot?new URL("https://preview.invalid/"):new URL(mediaRoot+"/f/"+encodeURIComponent(job)+"/", location.origin);
  const page=new URL(path.split("/").map(encodeURIComponent).join("/"),root);
  const doc=new DOMParser().parseFromString(html,"text/html");
  if(snapshot){
    for(const el of doc.querySelectorAll("base,meta[http-equiv],link[rel=preload],link[rel=modulepreload]"))el.remove();
    for(const el of doc.querySelectorAll("[srcset]"))el.removeAttribute("srcset");
  }
  const base=doc.createElement("base");
  base.href=new URL(doc.querySelector("base[href]")?.getAttribute("href")||".",page).href;
  const probe=doc.createElement("script");
  probe.textContent=(snapshot?.initialize?"("+snapshot.initialize.toString()+")();":"")+"("+observePage.toString()+")();";
  doc.head.prepend(base,probe);
  if(isolated){
    const policy=doc.createElement("meta");
    policy.httpEquiv="Content-Security-Policy";
    policy.content="default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline' data:; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; connect-src 'none'";
    doc.head.prepend(policy);
  }
  // Sandboxed subresources may bypass the OPFS service worker.
  const cache=new Map();
  async function resource(url){
    const rel=decodeURIComponent(url.href.slice(root.href.length).split(/[?#]/)[0]);
    if(rel.split("/").some(p=>!p||p.startsWith(".")||p.includes("\\")))return null;
    if(snapshot)return snapshot.resource(rel);
    if(!cache.has(rel))cache.set(rel,(async()=>{
      const blob=await w.file(rel);
      if(blob.size>12000000)return null;
      return new Promise((resolve,reject)=>{
        const r=new FileReader();
        r.onload=()=>resolve(r.result); r.onerror=()=>reject(r.error);
        r.readAsDataURL(blob.slice(0,blob.size,mimeOf(rel).split(";")[0]));
      });
    })().catch(()=>null));
    return cache.get(rel);
  }
  for(const el of doc.querySelectorAll("script[src],img[src],audio[src],video[src],source[src],link[rel=stylesheet][href]")){
    const attr=el.tagName==="LINK"?"href":"src";
    const original=el.getAttribute(attr);
    let url;
    try { url=new URL(snapshot?original.replace(/^\/__mudex__\//,"/"):original,base.href); } catch {continue;}
    if(!url.href.startsWith(root.href))continue;
    const data=await resource(url);
    el.dataset.file=original;
    if(data)el.setAttribute(attr,data);
  }
  return "<!doctype html>"+doc.documentElement.outerHTML;
}

export async function mountPreview(frame,job,path,onError,options={}){
  frame.setAttribute("sandbox",options.test?"allow-scripts":"allow-scripts allow-forms allow-modals allow-downloads");
  const issues=[];
  let info=null,blankTimer,finish;
  const listener=e=>{
    if(e.source!==frame.contentWindow || !e.data?.mudexPreview)return;
    if(e.data.issue && issues.length<20){
      issues.push(String(e.data.issue).slice(0,350));
      onError?.(issues[0]);
    }
    if(e.data.info){
      const raw=e.data.info;
      const num=n=>Number.isSafeInteger(n)&&n>=0?n:0;
      const names=a=>Array.isArray(a)?a.slice(0,20).filter(v=>typeof v==="string").map(v=>v.slice(0,120)):[];
      info={title:typeof raw.title==="string"?raw.title.slice(0,180):"",text_chars:num(raw.text_chars),
        images:num(raw.images),buttons:num(raw.buttons),overflow:num(raw.overflow),visual:raw.visual===true,
        canvas:raw.canvas===true,painted:raw.painted===true,content:raw.content===true,
        labels:names(raw.labels),broken_images:names(raw.broken_images)};
    }
    if(Array.isArray(e.data.results))finish?.(e.data.results.slice(0,6));
  };
  const cleanup=()=>{clearTimeout(blankTimer);window.removeEventListener("message",listener);observer.disconnect();};
  const observer=new MutationObserver(()=>{if(!frame.isConnected)cleanup();});
  observer.observe(document.body,{childList:true,subtree:true});
  window.addEventListener("message",listener);
  try {
    const doc=await (options.document||pageDocument(job,path));
    if(frame.isConnected)frame.srcdoc=doc;
  } catch(e){ cleanup(); throw e; }
  const result=()=>{
    const errors=[...issues];
    if(!info)errors.push("페이지가 응답하지 않습니다.");
    else if(!info.text_chars && !info.visual && !info.buttons)errors.push("표시된 내용이 없습니다. 실행 오류나 로딩 상태를 확인하세요.");
    return {path,...info,errors,ok:!errors.length};
  };
  if(onError)blankTimer=setTimeout(()=>{const report=result();if(!report.ok)onError(report.errors[0]);},5500);
  const interact=steps=>new Promise(resolve=>{
    const timeout=setTimeout(()=>resolve(null),steps.length*1700+1000);
    finish=data=>{
      clearTimeout(timeout);
      resolve(data.slice(0,steps.length).map((a,i)=>({button:steps[i].button,expect:steps[i].expect,
        passed:a?.passed===true,problem:typeof a?.problem==="string"?a.problem.slice(0,150):""})));
    };
    frame.contentWindow.postMessage({flow:steps},"*");
  });
  return {cleanup,result,interact};
}

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function checkPage(job,path,seconds=2.5,steps=[]){
  return checkDocument(await pageDocument(job,path,!!steps.length),steps,{job,path,seconds});
}
export async function checkDocument(html,steps=[],{job=null,path="index.html",seconds=1.6,strict=false}={}){
  if(!Array.isArray(steps)||steps.length>6||steps.some(s=>![s?.button,s?.expect].every(v=>typeof v==="string"&&v.trim()&&v.length<=90)))throw Error("버튼과 결과 문구를 90자 이내로 최대 6단계까지 입력하세요.");
  const scenario=steps.map(({button,expect})=>({button,expect}));
  async function inspect(width,height){
    const frame=document.createElement("iframe");
    frame.style.cssText="position:fixed;left:-10000px;top:0;border:0;opacity:0;pointer-events:none";
    frame.style.width=width+"px";frame.style.height=height+"px";
    document.body.append(frame);
    let view;
    try {
      view=await mountPreview(frame,job,path,null,{test:true,document:html});
      await delay(seconds*1000);
      const refresh=async()=>{
        frame.contentWindow.postMessage("mudex-report","*");
        await delay(120);
        return view.result();
      };
      const start=await refresh();
      const actions=steps.length && start.ok?await view.interact(scenario):[];
      const end=steps.length?await refresh():start;
      const errors=[...new Set([...start.errors,...end.errors])];
      if(strict){
        if([start,end].some(s=>!s.content&&!s.painted)&&!errors.length)errors.push("화면에 표시된 내용을 확인할 수 없습니다.");
        for(const file of new Set([...(start.broken_images||[]),...(end.broken_images||[])]))errors.push("이미지 확인 · "+file);
      }
      const overflow=Math.max(Number(start.overflow)||0,Number(end.overflow)||0);
      if(overflow>2)errors.push("가로 넘침 "+overflow+"px");
      if(steps.length && actions?.length!==steps.length && !errors.length)errors.push("버튼 검사를 완료하지 못했습니다.");
      for(const a of actions||[])if(!a.passed)errors.push(a.button+" · "+a.problem);
      return {...start,width,height,overflow,steps:actions||[],errors,ok:!errors.length};
    }finally{view?.cleanup();frame.remove();}
  }
  const screens=await Promise.all([inspect(1280,800),inspect(390,844)]);
  const errors=screens.flatMap(s=>s.errors.map(e=>s.width+"px · "+e));
  return {...screens[0],screens,scenario,errors,ok:errors.length===0};
}

// Only offer a migration for the exact failing group expression, never rewrite the engine bundle.
export function phaserIterationFix(html,issue){
  const match=String(issue).match(/\b(this\.[a-zA-Z_$][\w$]*)\.children\.iterate is not a function\b/);
  if(!match||!/\bPhaser\./.test(html))return null;
  const find=match[1]+".children.iterate(";
  const replace=match[1]+".getChildren().slice().forEach(";
  const pos=html.indexOf(find);
  if(pos<0||pos!==html.lastIndexOf(find))return null;
  const head=html.slice(0,pos);
  if(head.lastIndexOf("<script")<=head.lastIndexOf("</script"))return null;
  return {find,replace,after:html.slice(0,pos)+replace+html.slice(pos+find.length)};
}

// Only load the authenticated response in an opaque iframe. Never put source or credentials on a public URL.
export async function privateDocument(files,entry="index.html",initialize=null){
  const asset=new Map(files.map(f=>[f.path,f.data]));
  const raw=path=>{
    const data=atob(asset.get(path));
    const bytes=new Uint8Array(data.length);
    for(let i=0;i<data.length;i++)bytes[i]=data.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  };
  function resource(path){
    const type=siteType(path,true);
    if(!type||!asset.has(path))return null;
    if(type==="text/css"){
      const css=raw(path).replace(/url\(\s*["']?([^"')\s]+)["']?\s*\)/gi,(whole,v)=>{
        try{
          const url=new URL(v.replace(/^\/__mudex__\//,"/"),"https://preview.invalid/"+path);
          const key=decodeURIComponent(url.pathname.slice(1));
          const mime=siteType(key,true);
          if(url.hostname==="preview.invalid"&&mime&&asset.has(key))return "url(data:"+mime+";base64,"+asset.get(key)+")";
        }catch{}
        return whole;
      });
      return "data:text/css;charset=utf-8,"+encodeURIComponent(css);
    }
    return "data:"+type+";base64,"+asset.get(path);
  }
  return pageDocument(null,entry,true,{readText:raw,resource,initialize});
}
