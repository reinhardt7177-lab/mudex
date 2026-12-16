import {repoName} from "./github.js";
export async function buildClient(name,token,request=fetch,server=false){
  const repo=repoName(name);
  if(!token)throw Error("전용 비공개 저장소와 GitHub 토큰이 필요합니다.");
  const base="https://api.github.com/repos/"+repo;
  async function api(path,method="GET",body){
    const r=await request(base+path,{method,headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json","Content-Type":"application/json"},body:body?JSON.stringify(body):undefined,redirect:"error",cache:"no-store",referrerPolicy:"no-referrer"});
    if(path.startsWith("/contents/")&&method==="GET"&&r.status===404)return null;
    if(!r.ok)throw Error("GitHub "+r.status+" · 저장소 권한과 Actions 활성화 여부를 확인하세요.");
    return r.json().catch(()=>({}));
  }
  const info=await api("");
  if(!info.private||info.archived||info.fork||!info.default_branch)throw Error("초기 커밋이 있는 독립 비공개 저장소를 지정하세요.");
  const workflow=server?"mudex-server-v1.yml":"mudex-run-v3.yml";
  const branch=info.default_branch,path="/contents/.github/workflows/"+workflow;
  const template=await request(server?"/mudex-server.yml":"/mudex-build.yml",{cache:"no-store"});
  if(!template.ok)throw Error("빌드 설정을 불러오지 못했습니다.");
  const code=(await template.text()).replaceAll("\r\n","\n");
  if(!code.startsWith(server?"name: Mudex private server test":"name: Mudex isolated build"))throw Error("빌드 설정을 확인하세요.");
  const existing=await api(path+"?ref="+encodeURIComponent(branch));
  if(existing && atob(existing.content).replaceAll("\r\n","\n")!==code)throw Error("같은 이름의 워크플로가 다릅니다. 덮어쓰지 않았습니다.");
  return {repo,branch,workflow,exists:!!existing,
    install:()=>api(path,"PUT",{branch,message:"Configure isolated Mudex builds",content:btoa(code)}),
    dispatch:(endpoint,ticket)=>api("/actions/workflows/"+workflow+"/dispatches","POST",{ref:branch,inputs:{endpoint,ticket}})};
}
