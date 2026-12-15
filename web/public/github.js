import {guidePath} from "./guidance.js";
import { validPath } from "./paths.js";
import {draftTarget} from "./pull-target.js";

function encodeText(text){
  const bytes=new TextEncoder().encode(text);
  let binary="";
  for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(binary);
}
// Git's blob ID lets us skip downloads for unchanged files.
async function blobId(text){
  const encoder=new TextEncoder(),bytes=encoder.encode(text);
  const header=encoder.encode("blob "+bytes.length+"\0");
  const data=new Uint8Array(header.length+bytes.length);
  data.set(header);data.set(bytes,header.length);
  const hash=await crypto.subtle.digest("SHA-1",data);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
}

export function repoName(value){
  const repo=value.trim().replace(/^https:\/\/github\.com\//i,"").replace(/\/$/,"").replace(/\.git$/,"");
  if (!/^[\w-]+\/[\w-][\w.-]*$/.test(repo)) throw Error("소유자/저장소 또는 GitHub 주소를 입력하세요.");
  return repo;
}

export function github(token="", request=fetch) {
  const enc=encodeURIComponent;
  async function api(name,path="",body) {
    const headers={Accept:"application/vnd.github+json"};
    if (token) headers.Authorization="Bearer "+token;
    if (body) headers["Content-Type"]="application/json";
    const res=await request("https://api.github.com/repos/"+repoName(name)+path,{
      method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined,redirect:"error",cache:"no-store",referrerPolicy:"no-referrer"
    });
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw Object.assign(Error("GitHub "+res.status+" · "+(data.message||"저장소 이름과 토큰 권한을 확인하세요.")),{status:res.status});
    return data;
  }
  const head=(repo,branch)=>api(repo,"/commits/"+enc(branch));
  const number=n=>{
    if(!Number.isSafeInteger(n)||n<=0)throw Error("GitHub 번호를 확인하세요.");
    return n;
  };
  const prInfo=(repo,n)=>api(repo,"/pulls/"+number(n));
  async function checkDraft(meta,target){
    if(!token)throw Error("GitHub 탭에서 저장소 쓰기 권한이 있는 토큰을 연결하세요.");
    if(!draftTarget(meta,target))throw Error("무덱스가 만든 초안 PR만 갱신할 수 있습니다.");
    const pr=await prInfo(target.repo,target.number);
    if(pr.state!=="open"||pr.merged||pr.draft!==true)throw Error("열려 있는 초안 PR만 갱신할 수 있습니다.");
    if([pr.head,pr.base].some(ref=>ref?.repo?.full_name?.toLowerCase()!==target.repo.toLowerCase())||
       pr.head.ref!==target.branch||pr.head.repo.default_branch===target.branch||pr.base.ref!==meta.branch)throw Error("PR의 저장소 또는 브랜치가 변경됐습니다. GitHub에서 확인하세요.");
    if(pr.head.sha!==target.sha)throw Error("PR에 다른 커밋이 있습니다. 최신 버전에서 이어서 수정하세요.");
  }
  async function pullDiff(meta,target,files){
    if(!files.length||files.length>32||files.some(f=>!validPath(f.path)||typeof f.content!=="string")||
       new Set(files.map(f=>f.path.toLowerCase())).size!==files.length)throw Error("선택 파일과 경로를 확인하세요.");
    await checkDraft(meta,target);
    const {repo,sha}=target;
    const commit=await api(repo,"/git/commits/"+sha);
    const tree=await api(repo,"/git/trees/"+commit.tree.sha+"?recursive=1");
    if(tree.truncated)throw Error("전체 파일을 확인할 수 없어 PR 갱신을 중단했습니다.");
    const byPath=new Map(tree.tree.map(f=>[f.path,f]));
    const changes=[];
    for(const {path,content} of files){
      const node=byPath.get(path);
      let before=null;
      if(node){
        if(node.type!=="blob"||node.mode!=="100644"||node.size>1000000)throw Error(path+" 파일 형식 또는 크기를 확인하세요.");
        if(node.sha===await blobId(content))continue;
        const blob=await api(repo,"/git/blobs/"+enc(node.sha));
        before=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(Uint8Array.from(atob(blob.content),c=>c.charCodeAt(0)));
      }
      if(before!==content)changes.push({path,before,after:content});
    }
    return changes;
  }
  return {
    pullDiff,
    async appendPull(meta,target,title,files){
      const changes=await pullDiff(meta,target,files);
      if(!changes.length)throw Error("이미 PR에 반영된 내용입니다.");
      await checkDraft(meta,target);
      // GitHub checks expectedHeadOid atomically with the branch update.
      const input={
        branch:{repositoryNameWithOwner:target.repo,branchName:target.branch},
        expectedHeadOid:target.sha,
        message:{headline:title.split(/\r?\n/)[0].trim().slice(0,100)||"무덱스 후속 수정"},
        fileChanges:{additions:changes.map(f=>({path:f.path,contents:encodeText(f.after)}))}
      };
      const query="mutation AppendMudex($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}";
      const r=await request("https://api.github.com/graphql",{
        method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
        body:JSON.stringify({query,variables:{input}}),redirect:"error",cache:"no-store",referrerPolicy:"no-referrer"
      });
      const result=await r.json().catch(()=>null);
      const sha=result?.data?.createCommitOnBranch?.commit?.oid;
      if(!r.ok||!sha||sha===target.sha||!/^[a-f0-9]{40}$/.test(sha))
        throw Error("추가 커밋을 확인하지 못했습니다. GitHub에서 최신 커밋과 쓰기 권한을 확인하세요.");
      return {...target,sha};
    },
    async checks(meta){
      const res=await api(meta.repo,"/actions/runs?head_sha="+enc(meta.sha)+"&per_page=100");
      return res.workflow_runs.filter(r=>r.head_sha===meta.sha);
    },
    async retry(meta,id){
      if(!token)throw Error("Actions 쓰기 권한이 필요합니다.");
      const path="/actions/runs/"+number(id);
      const run=await api(meta.repo,path);
      if(run.head_sha!==meta.sha||run.status!=="completed"||run.conclusion!=="failure")throw Error("이 커밋에서 실패한 실행만 재시도할 수 있습니다.");
      return api(meta.repo,path+"/rerun-failed-jobs",{});
    },
    async prs(repo){return api(repo,"/pulls?state=open&per_page=50");},
    async openHeads(repo){
      const pulls=[];
      for(let page=1;page<=3;page++){
        const batch=await api(repo,"/pulls?state=open&per_page=100&page="+page);
        pulls.push(...batch);
        if(batch.length<100)return pulls;
      }
      throw Error("열린 PR이 300개 이상인 저장소는 수동 리뷰를 이용하세요.");
    },
    async publishReview(repo,n,sha,body,beforePost){
      if(!token)throw Error("GitHub 탭에서 리뷰 쓰기 권한이 있는 토큰으로 연결하세요.");
      if(!body.trim()||body.length>60000)throw Error("댓글은 1~60,000자로 작성하세요.");
      const latest=await prInfo(repo,n);
      if(latest.state!=="open"||latest.head.sha!==sha)throw Error("PR이 닫혔거나 커밋이 변경됐습니다. 댓글을 게시하지 않았습니다.");
      await beforePost?.();
      const review=await api(repo,"/pulls/"+number(n)+"/reviews",{event:"COMMENT",commit_id:sha,body});
      if(!Number.isSafeInteger(review.id)||review.id<1)throw Error("GitHub 게시 결과를 확인하세요.");
      return review.id;
    },
    async reviewFiles(repo,n,sha,automatic=false){
      const list=await api(repo,"/pulls/"+number(n)+"/files?per_page=100");
      const pr=await prInfo(repo,n);
      if(pr.state!=="open"||pr.head?.sha!==sha)throw Object.assign(Error("PR이 변경됐습니다. 목록을 다시 열어 주세요."),{code:"PR_CHANGED"});
      if(automatic&&(pr.draft||pr.head.repo?.full_name?.toLowerCase()!==repo.toLowerCase()))throw Object.assign(Error("자동 리뷰 대상에서 제외된 PR입니다."),{code:"PR_CHANGED"});
      const files=list.filter(f=>validPath(f.filename)&&typeof f.patch==="string"&&f.patch.length>0)
        .map(f=>({path:f.filename,content:f.patch}));
      return {files,omitted:Math.max(0,pr.changed_files-files.length)};
    },
    async assertHead(meta){
      if((await head(meta.repo,meta.branch)).sha!==meta.sha)throw Error("저장소가 변경됐습니다. GitHub에서 저장소를 다시 열고 지침을 확인하세요.");
    },
    async tree(name,ref){
      const repo=repoName(name);
      const branch=ref.trim() || (await api(repo)).default_branch;
      const tip=await head(repo,branch);
      const tree=tip.commit.tree.sha;
      const list=await api(repo,"/git/trees/"+tree+"?recursive=1");
      if(list.truncated) throw Error("저장소가 너무 커서 전체 파일 목록을 확인할 수 없습니다.");
      const files=list.tree.filter(f=>f.type==="blob" && f.mode==="100644" && validPath(f.path) && f.size<120000);
      const guides=list.tree.filter(f=>f.type==="blob"&&f.mode==="100644"&&guidePath(f.path)&&f.size<=64000);
      return {meta:{repo,branch,sha:tip.sha,tree},files,guides};
    },
    async read(meta,file){
      const blob=await api(meta.repo,"/git/blobs/"+enc(file.sha));
      const content=new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(atob(blob.content),c=>c.charCodeAt(0)));
      return {path:file.path,content};
    },
    async pull(meta,title,files,withDetails=false){
      if (!token) throw Error("GitHub에서 쓰기 권한이 있는 토큰을 연결하세요.");
      if (!files.length || files.some(f=>!validPath(f.path))) throw Error("파일 경로를 확인하세요.");
      const {repo,branch,sha,tree}=meta;
      if ((await head(repo,branch)).sha!==sha) throw Error("기준 브랜치가 변경됐습니다. 최신 파일로 다시 작업하세요.");
      const changes=files.map(f=>({path:f.path,mode:"100644",type:"blob",content:f.content}));
      const next=await api(repo,"/git/trees",{base_tree:tree,tree:changes});
      if(next.sha===tree) throw Error("기준 브랜치와 변경 사항이 없습니다.");
      const commit=await api(repo,"/git/commits",{message:title,tree:next.sha,parents:[sha]});
      const ref="codex/mudex-"+crypto.randomUUID().slice(0,10);
      await api(repo,"/git/refs",{ref:"refs/heads/"+ref,sha:commit.sha});
      try {
        const pr=await api(repo,"/pulls",{head:ref,base:branch,title,draft:true,body:"무덱스 클라우드에서 작성한 초안입니다. 변경 파일과 테스트 결과를 확인해 주세요."});
        if(withDetails)return {url:pr.html_url,number:pr.number,repo,branch:ref,sha:commit.sha};
        return pr.html_url;
      } catch(e) { throw Error(ref+" 브랜치는 생성됐습니다. "+e.message); }
    },
    workflows:repo=>api(repo,"/actions/workflows?per_page=100"),
    runs:repo=>api(repo,"/actions/runs?per_page=8"),
    dispatch(meta,id,inputs){
      if (!token || !Number.isSafeInteger(id)) throw Error("Actions 쓰기 권한이 필요합니다.");
      return head(meta.repo,meta.branch).then(tip=>{
        if(tip.sha!==meta.sha)throw Error("브랜치가 변경됐습니다. 저장소를 다시 여세요.");
        return api(meta.repo,"/actions/workflows/"+id+"/dispatches",{ref:meta.branch,inputs});
      });
    }
  };
}
