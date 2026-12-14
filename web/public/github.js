import {guidePath} from "./guidance.js";
import { validPath } from "./paths.js";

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
    if(!res.ok) throw Error("GitHub "+res.status+" · "+(data.message || "저장소 이름과 토큰 권한을 확인하세요."));
    return data;
  }
  const head=(repo,branch)=>api(repo,"/commits/"+enc(branch));
  const number=n=>{
    if(!Number.isSafeInteger(n)||n<=0)throw Error("GitHub 번호를 확인하세요.");
    return n;
  };
  const prInfo=(repo,n)=>api(repo,"/pulls/"+number(n));
  return {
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
    async reviewFiles(repo,n,sha){
      const list=await api(repo,"/pulls/"+number(n)+"/files?per_page=100");
      const pr=await prInfo(repo,n);
      if(pr.state!=="open"||pr.head.sha!==sha)throw Error("PR이 변경됐습니다. 목록을 다시 열어 주세요.");
      const files=list.filter(f=>validPath(f.filename)&&typeof f.patch==="string"&&f.patch.length>0)
        .map(f=>({path:f.filename,content:f.patch}));
      return {files,omitted:Math.max(0,pr.changed_files-files.length)};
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
