// One document belongs to one account. Switching always starts a new document.
export const readSettings=()=>JSON.parse(localStorage.getItem("mudex.settings")||"{}");
const initial=typeof window==="undefined"?{}:readSettings();
const owner=initial.code||"";
const utf8=new TextEncoder();
const derive=label=>crypto.subtle.digest("SHA-256",utf8.encode(label+"\0"+owner));
export const scope=owner?Array.from(new Uint8Array(await derive("mudex/storage/v1")),b=>b.toString(16).padStart(2,"0")).join(""):"";
export const current=()=>!!owner&&owner===readSettings().code;
export const scoped=key=>"mudex.user."+(scope||"guest")+"."+key;
export const mediaRoot=scope?"/media/"+crypto.randomUUID():"";
export function requireOwner(){
  if(!current())throw Error("다시 로그인해 주세요.");
}
export async function accountDir(name){
  requireOwner();
  const root=await navigator.storage.getDirectory();
  const users=await root.getDirectoryHandle("accounts",{create:true});
  const home=await users.getDirectoryHandle(scope,{create:true});
  return home.getDirectoryHandle(name,{create:true});
}

// Browser-only files are encrypted with a key separate from the directory identifier.
// Chunk large media to bound transient buffers. Bind each block to its path and position.
const key=owner?await crypto.subtle.importKey("raw",await derive("mudex/content/v1"),"AES-GCM",false,["encrypt","decrypt"]):null;
const chunk=4*1024*1024;
export const plainSize=n=>Math.max(0,n-28*Math.ceil(n/(chunk+28)));
async function transform(input,path,encrypt){
  requireOwner();
  const source=input instanceof Blob?input:new Blob([input]);
  const stride=encrypt?chunk:chunk+28;
  const blocks=Math.max(1,Math.ceil(source.size/stride)),out=[];
  for(let i=0;i<blocks;i++){
    const data=new Uint8Array(await source.slice(i*stride,(i+1)*stride).arrayBuffer());
    const iv=encrypt?crypto.getRandomValues(new Uint8Array(12)):data.slice(0,12);
    const params={name:"AES-GCM",iv,additionalData:utf8.encode(JSON.stringify([path,i,blocks]))};
    if(encrypt)out.push(iv,await crypto.subtle.encrypt(params,key,data));
    else out.push(await crypto.subtle.decrypt(params,key,data.subarray(12)));
  }
  return new Blob(out);
}
export const seal=(data,path)=>transform(data,path,true);
export const unseal=(file,path)=>transform(file,path,false);
