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
  function report(){
    const d=document;
    notify({info:{title:d.title,text_chars:(d.body?.innerText??"").trim().length,
      buttons:d.querySelectorAll("button,[role=button],input[type=button]").length,
      images:d.images.length, visual:!!d.querySelector("canvas,svg,img,video,iframe,input,textarea,[style*='background']"),
      broken_images:[...d.images].filter(i=>i.complete&&!i.naturalWidth).slice(0,5).map(i=>(i.dataset.file||i.src).slice(0,120))}});
  }
  addEventListener("load",()=>setTimeout(report,300));
  addEventListener("message",e=>{if(e.source===parent&&e.data==="mudex-report") report();});
}

export async function pageDocument(job,path) {
  const w=new Workspace(job);
  const html=await w.readText(path);
  if (!html.trim()) throw Error("HTML 파일이 비어 있어요.");
  const root=new URL("/f/"+encodeURIComponent(job)+"/", location.origin);
  const page=new URL(path.split("/").map(encodeURIComponent).join("/"),root);
  const doc=new DOMParser().parseFromString(html,"text/html");
  const base=doc.createElement("base");
  base.href=new URL(doc.querySelector("base[href]")?.getAttribute("href")||".",page).href;
  const probe=doc.createElement("script");
  probe.textContent="("+observePage.toString()+")();";
  doc.head.prepend(base,probe);
  // Sandboxed subresources may bypass the OPFS service worker.
  const cache=new Map();
  async function resource(url){
    const rel=decodeURIComponent(url.href.slice(root.href.length).split(/[?#]/)[0]);
    if(rel.split("/").some(p=>!p||p.startsWith(".")||p.includes("\\")))return null;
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
    try { url=new URL(original,base.href); } catch {continue;}
    if(!url.href.startsWith(root.href))continue;
    const data=await resource(url);
    el.dataset.file=original;
    if(data)el.setAttribute(attr,data);
  }
  return "<!doctype html>"+doc.documentElement.outerHTML;
}

export async function mountPreview(frame,job,path,onError){
  frame.setAttribute("sandbox","allow-scripts allow-forms allow-modals allow-downloads");
  const issues=[];
  let info=null,blankTimer;
  const listener=e=>{
    if(e.source!==frame.contentWindow || !e.data?.mudexPreview)return;
    if(e.data.issue && issues.length<20){
      issues.push(String(e.data.issue).slice(0,350));
      onError?.(issues[0]);
    }
    if(e.data.info)info=e.data.info;
  };
  const cleanup=()=>{clearTimeout(blankTimer);window.removeEventListener("message",listener);observer.disconnect();};
  const observer=new MutationObserver(()=>{if(!frame.isConnected)cleanup();});
  observer.observe(document.body,{childList:true,subtree:true});
  window.addEventListener("message",listener);
  try {
    const doc=await pageDocument(job,path);
    if(frame.isConnected)frame.srcdoc=doc;
  } catch(e){ cleanup(); throw e; }
  const result=()=>{
    const errors=[...issues];
    if(!info)errors.push("페이지가 응답하지 않습니다.");
    else if(!info.text_chars && !info.visual && !info.buttons)errors.push("표시된 내용이 없습니다. 실행 오류나 로딩 상태를 확인하세요.");
    return {path,...info,errors,ok:!errors.length};
  };
  if(onError)blankTimer=setTimeout(()=>{const report=result();if(!report.ok)onError(report.errors[0]);},5500);
  return {cleanup,result};
}

export async function checkPage(job,path,seconds=2.5){
  const frame=document.createElement("iframe");
  frame.style.cssText="position:fixed;left:-10000px;top:0;width:1280px;height:800px;opacity:0;pointer-events:none";
  document.body.append(frame);
  let view;
  try {
    view=await mountPreview(frame,job,path);
    await new Promise(r=>setTimeout(r,seconds*1000));
    frame.contentWindow.postMessage("mudex-report","*");
    await new Promise(r=>setTimeout(r,120));
    return view.result();
  } finally {view?.cleanup();frame.remove();}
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
