import {validPath} from "./paths.js";

const journal=".mudex/versions.json";
async function current(w,path){
  try { return await w.readText(path); }
  catch(e){ if(e.name==="NotFoundError")return null; throw e; }
}
export async function versions(w){
  const list=JSON.parse(await current(w,journal) ?? "[]");
  if(!Array.isArray(list)) throw Error("버전 기록을 읽을 수 없습니다.");
  return list;
}
export function mergeFiles(base,updates){
  const all=new Map(base.map(f=>[f.path,f]));
  for(const f of updates)all.set(f.path,f);
  return [...all.values()];
}
export function changesOf(base,updates){
  const byPath=new Map(base.map(f=>[f.path,f.content]));
  return updates.map(f=>({path:f.path,before:byPath.get(f.path)??null,after:f.content})).filter(c=>c.before!==c.after);
}
export function totalCost(events){
  return events.reduce((sum,e)=>sum+(e.type==="cost"?Number(e.cost_usd)||0:0),0);
}
async function commit(w,changes,title){
  const set=(p,text)=>text===null?w.removeFile(p):w.write(p,text);
  const rows=changes.filter(c=>c.before!==c.after);
  if(!rows.length)return;
  const seen=new Set();
  for(const {path,before,after} of rows){
    if(!validPath(path)||seen.has(path.toLowerCase())||![before,after].every(v=>v===null||typeof v==="string"))throw Error("버전 파일 경로와 형식을 확인하세요.");
    seen.add(path.toLowerCase());
    if(await current(w,path)!==before)throw Error(path+" 파일이 변경됐습니다. 덮어쓰지 않았어요. 최신 파일로 다시 시작하세요.");
  }
  const history=await versions(w);
  const applied=[];
  try {
    for(const row of rows){
      if(await current(w,row.path)!==row.before)throw Error(row.path+" 파일이 변경됐습니다.");
      await set(row.path,row.after);
      applied.push(row);
    }
    history.unshift({id:crypto.randomUUID(),at:Date.now(),title,changes:rows});
    await w.write(journal,JSON.stringify(history.slice(0,30)));
  }catch(e){
    const incomplete=[];
    for(const row of applied.reverse()){
      try{
        if(await current(w,row.path)!==row.after)throw Error();
        await set(row.path,row.before);
      }catch{incomplete.push(row.path);}
    }
    if(incomplete.length)throw Error("일부 파일을 되돌리지 못했어요. "+incomplete.join(", "));
    throw e;
  }
}
export function applyChanges(w,changes,title){
  const run=()=>commit(w.originalWorkspace??w,changes,title);
  return globalThis.navigator?.locks?navigator.locks.request("mudex-write:"+w.id,run):run();
}
export async function restore(w,id,path){
  const entry=(await versions(w)).find(v=>v.id===id);
  const row=entry?.changes.find(c=>c.path===path);
  if(!row)throw Error("복원할 기록을 찾지 못했습니다.");
  await applyChanges(w,[{path,before:row.after,after:row.before}],"복원 · "+path);
}
// Capture tool writes without including internal event logs or binary assets.
export function trackedWorkspace(w){
  const view=Object.create(w);
  view.originalWorkspace=w;
  view.touched=new Set();
  view.write=async(path,data)=>{
    if(typeof data!=="string" || !validPath(path))return w.write(path,data);
    const before=await current(w,path);
    if(before===data)return;
    await applyChanges(w,[{path,before,after:data}],"코드 수정");
    view.touched.add(path);
  };
  return view;
}

// Trim matching edges before computing a line-based LCS. Bound memory for minified/generated files.
export function lineDiff(before,after){
  const a=before===null?[]:before.split("\n"),b=after===null?[]:after.split("\n");
  let i=0,j=0,endA=a.length,endB=b.length;
  const rows=[];
  function push(kind){
    const row={kind,left:kind==="add"?"":i+1,right:kind==="del"?"":j+1,text:kind==="add"?b[j]:a[i]};
    rows.push(row);
    if(kind!=="add")i++;
    if(kind!=="del")j++;
  }
  while(i<endA&&j<endB&&a[i]===b[j])push("same");
  while(endA>i&&endB>j&&a[endA-1]===b[endB-1]){endA--;endB--;}
  const x=i,y=j,width=endB-y+1;
  const table=(endA-x+1)*width<=1500000?new Uint32Array((endA-x+1)*width):null;
  const at=(r,c)=>(r-x)*width+c-y;
  if(table)for(let r=endA-1;r>=x;r--)for(let c=endB-1;c>=y;c--){
    table[at(r,c)]=a[r]===b[c]?1+table[at(r+1,c+1)]:Math.max(table[at(r+1,c)],table[at(r,c+1)]);
  }
  while(i<endA||j<endB){
    if(i<endA&&j<endB&&a[i]===b[j])push("same");
    else if(i<endA&&(j===endB||!table||table[at(i+1,j)]>=table[at(i,j+1)]))push("del");
    else push("add");
  }
  while(i<a.length)push("same");
  return rows;
}
export function diffView(row,esc,button=""){
  const rows=lineDiff(row.before,row.after);
  let added=0,deleted=0;
  const lines=rows.map((r,k)=>{
    if(r.kind==="add")added++;
    if(r.kind==="del")deleted++;
    if(r.kind==="same"&&rows.slice(Math.max(0,k-2),k+3).every(s=>s.kind==="same"))return "";
    return `<div class="diffLine ${r.kind}"><i>${r.left}</i><i>${r.right}</i><code>${r.kind==="del"?"− ":r.kind==="add"?"+ ":"  "}${esc(r.text)}</code></div>`;
  }).join("");
  return `<details class="change"><summary>${esc(row.path)} <span class="plus">+${added}</span> <span class="minus">−${deleted}</span></summary><div class="diffLines">${lines}</div>${button}</details>`;
}
