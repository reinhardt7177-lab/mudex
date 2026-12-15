import {validPath} from "./paths.js";

export const filters={all:"전체",failed:"실패",pending:"검토 대기",soon:"만료 예정"};
export function groups(task,now=Date.now()){
  if(task.state==="expired"||task.expires<=now)return [];
  const flags=[];
  if(task.state==="error"||task.failedCheck)flags.push("failed");
  else if(task.state==="done"&&!task.resolved&&!task.published&&!task.copy&&!task.linked&&!task.pr)flags.push("pending");
  if(task.expires<=now+7200000)flags.push("soon");
  return flags;
}

export function failedCheck(trial){
  return ["failed","expired"].includes(trial?.run?.state)||!!trial?.report?.screens?.some(s=>s.errors.length);
}

// Automatic reviews operate on small text patches only. Manual review can select a different subset.
export function reviewScope(files){
  const selected=[];
  let bytes=0;
  for(const f of files){
    if(!validPath(f?.path)||typeof f.content!=="string"||!f.content.trim())continue;
    if(/(^|[./_-])(env|credentials?|secrets?|keys?|tokens?|private|auth|password|config)([./_-]|$)|package-lock\.json$/i.test(f.path))continue;
    if(/-----BEGIN [\w ]*PRIVATE KEY|github_pat_|gh[pousr]_|sk-[a-z\d_-]{12,}|bearer\s+\S+|(?:password|secret|token|api[_-]?key)["']?\s*[:=]/i.test(f.content))continue;
    const item={path:f.path,content:f.content};
    const size=new TextEncoder().encode(JSON.stringify(item)).length;
    if(size+bytes>96000)continue;
    bytes+=size;
    selected.push(item);
    if(selected.length===16)break;
  }
  return selected;
}
