// File snapshots are isolated from project folders and are never included in project ZIPs.
import {accountDir,seal,unseal} from "./account.js";
const cache=()=>accountDir("cloud-inputs");
export async function saveSource(id,value){
  const file=await (await cache()).getFileHandle(id,{create:true});
  const bytes=await seal(JSON.stringify(value),["source",id]);
  const writer=await file.createWritable();
  await writer.write(bytes); await writer.close();
}
export async function readSource(id){
  try{
    const file=await (await cache()).getFileHandle(id);
    return JSON.parse(await (await unseal(await file.getFile(),["source",id])).text());
  }catch(e){if(e.name==="NotFoundError")return null;throw e;}
}
export async function forgetSource(id){
  try{await (await cache()).removeEntry(id);}catch(e){if(e.name!=="NotFoundError")throw e;}
}
export async function pruneSources(){
  const folder=await cache();
  for await(const [id,handle] of folder.entries()){
    if(handle.kind==="file" && Date.now()-(await handle.getFile()).lastModified>25*3600000)await forgetSource(id);
  }
}

// Serialize check writes and one-time claims between tabs sharing browser history.
export function saveTrial(id,trial){
  return navigator.locks.request("trial:"+id,async()=>{
    const source=await readSource(id);
    if(!source)throw Error("브라우저 원본이 없습니다.");
    await saveSource(id,{...source,trial});
  });
}
export function claimRepair(id,target,child){
  return navigator.locks.request("trial:"+id,async()=>{
    const source=await readSource(id);
    if(source?.trial?.key!==target.key||source.trial.report.at!==target.at)throw Error("검사 기록이 바뀌었습니다. 다시 열어 주세요.");
    if(source.repairedBy||source.repair)throw Error("이미 1회 수정을 사용했습니다. 작업 기록을 확인하세요.");
    await saveSource(id,{...source,repairedBy:child});
  });
}
