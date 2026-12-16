// Only this explicit click may publish. Background reviews never receive a posting callback.
export function reviewComment({root,item,summary,client,esc,action,save}){
  const {repo,sha}=item.meta,n=item.number;
  const link="https://github.com/"+repo+"/pull/"+n;
  root.innerHTML='<div class="reviewTarget"><a target="_blank" rel="noreferrer">PR #'+n+' ↗</a><span></span></div>'+
    '<details><summary>검토한 파일 '+item.reviewPaths.length+'개</summary><pre>'+item.reviewPaths.map(esc).join("\n")+'</pre></details><div class="reviewPost"></div>';
  root.querySelector("a").href=link+(item.published?"#pullrequestreview-"+item.published:"");
  root.querySelector("span").textContent=sha.slice(0,7)+" · "+(item.automatic?"자동 리뷰":"직접 요청");
  const post=root.querySelector(".reviewPost");
  if(item.published){post.textContent="GitHub에 댓글을 게시했습니다.";return;}
  if(item.publishing){post.textContent="이미 게시를 요청했습니다. 중복 방지를 위해 GitHub에서 결과를 확인하세요.";return;}
  post.innerHTML='<details><summary>GitHub 댓글 편집 및 게시</summary>'+
    '<textarea id="reviewBody" aria-label="게시할 리뷰 댓글" rows="7" maxlength="60000"></textarea>'+
    '<small>저장소에 접근할 수 있는 사람이 읽을 수 있습니다. 민감한 정보와 멘션을 확인하세요.</small>'+
    '<div class="cloudActions"><button id="postReview">댓글 게시 승인</button></div></details>';
  const field=root.querySelector("textarea");
  field.value=summary;
  action("#postReview",async()=>{
    const body=field.value.trim();
    if(!body)throw Error("게시할 댓글을 입력하세요.");
    if(!client)throw Error("GitHub 탭에서 "+repo+" 저장소를 쓰기 권한이 있는 토큰으로 연결하세요.");
    if(!confirm(repo+" PR #"+n+" · "+sha.slice(0,7)+"에 위 내용 "+body.length+"자를 댓글로 게시할까요?\nGitHub 사용자에게 알림이 갈 수 있습니다."))return;
    field.disabled=true;
    let claimed=false,reviewId;
    try{
      reviewId=await client.publishReview(repo,n,sha,body,async()=>{
        await save("taskPublishStart",{});
        claimed=true;
      });
      await save("taskPublishEnd",{reviewId});
      root.querySelector("a").href=link+"#pullrequestreview-"+reviewId;
      post.textContent="GitHub에 댓글을 게시했습니다.";
    }catch(e){
      if(claimed){
        if(!reviewId&&[400,401,403,404,409,422].includes(e.status))await save("taskPublishEnd",{rejected:true});
        else post.textContent="게시 상태를 확인하지 못했습니다. GitHub에서 댓글을 확인하세요.";
      }
      throw e;
    }finally{field.disabled=false;}
  });
}
