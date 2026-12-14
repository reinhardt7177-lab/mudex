export function draftTarget(meta,link){
  return !!meta&&!!link&&link.repo===meta.repo&&link.branch!==meta.branch&&
    /^codex\/mudex-[a-f0-9]{8}-[a-f0-9]$/.test(link.branch)&&
    Number.isSafeInteger(link.number)&&link.number>0&&/^[a-f0-9]{40}$/.test(link.sha);
}

// Pin a follow-up to its parent's commit, never to the current tip of another version.
export function inheritPull(child,parent){
  if(!parent||child.review||child.linked||child.pullTarget||parent.meta?.branch!==child.meta?.branch)return;
  const link=parent.linked||parent.pullTarget;
  if(draftTarget(child.meta,link))child.pullTarget={...link};
}
