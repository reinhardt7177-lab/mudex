// File snapshots are isolated from project folders and are never included in project ZIPs.
const cache=async()=> (await navigator.storage.getDirectory()).getDirectoryHandle("mudex-cloud-inputs",{create:true});
export async function saveSource(id,value){
  const file=await (await cache()).getFileHandle(id,{create:true});
  const writer=await file.createWritable();
  await writer.write(JSON.stringify(value)); await writer.close();
}
export async function readSource(id){
  try{
    const file=await (await cache()).getFileHandle(id);
    return JSON.parse(await (await file.getFile()).text());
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
