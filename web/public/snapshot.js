import {mergeFiles} from "./versions.js";
export async function snapshot(id,version,base,current,selected){
  const picks=new Set(selected);
  const files=mergeFiles(base,current.filter(f=>picks.has(f.path))).map(({path,content})=>({path,content}));
  const canonical=[id,version,[...picks].sort(),files.map(f=>[f.path,f.content]).sort(([a],[b])=>a<b?-1:a>b?1:0)];
  const bytes=new TextEncoder().encode(JSON.stringify(canonical));
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  const key=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  return {key,files,selected:[...picks]};
}
export function asAssets(files){
  return files.map(({path,content})=>{
    let s="";
    for(const b of new TextEncoder().encode(content))s+=String.fromCharCode(b);
    return {path,data:btoa(s)};
  });
}
