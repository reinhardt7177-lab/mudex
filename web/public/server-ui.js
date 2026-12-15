import {privateDocument} from "./preview.js";

export const serverURL=p=>location.origin+"/#server/"+p.id+"/"+p.run.id;
export const serverTarget=()=>location.hash.match(/^#server\/([a-f0-9]{48})\/([a-f0-9]{48})$/);
export const serving=p=>p.building&&p.run?.server&&p.run.stage==="serve"&&p.run.state==="running";
const remaining=until=>{
  const secs=Math.max(0,Math.ceil((until-Date.now())/1000));
  return Math.floor(secs/60)+"분 "+String(secs%60).padStart(2,"0")+"초 남음";
};
export function serverControls(p){
  return '<div class="serverLive"><div><strong>내 서버 미리보기</strong><small>개인 키 로그인 필요 · '+remaining(p.run.until)+'</small></div>'+
    '<div class="cloudActions"><a id="openServer" href="'+serverURL(p)+'">화면 열기</a><button id="copyServer">주소 복사</button><button id="cancelBuild">서버 중지</button></div></div>';
}

// Runs inside the opaque iframe. Only a per-request port crosses the sandbox.
function client(){
  window.fetch=async(input,options)=>{
    const url=new URL(input instanceof Request?input.url:input,"https://preview.invalid/");
    if(url.origin!=="https://preview.invalid"||!/^\/api(\/|$)/.test(url.pathname))throw TypeError("미리보기에서는 /api만 호출할 수 있습니다.");
    const request=new Request(input instanceof Request?input:url,options);
    request.signal.throwIfAborted();
    const {port1,port2}=new MessageChannel();
    const body=await request.text();
    const type=(request.headers.get("content-type")||"text/plain").split(";")[0];
    return new Promise((resolve,reject)=>{
      const finish=()=>{clearTimeout(timer);port1.close();request.signal.removeEventListener("abort",abort);};
      const abort=()=>{finish();reject(new DOMException("요청 중단","AbortError"));};
      const timer=setTimeout(abort,20000);
      request.signal.addEventListener("abort",abort,{once:true});
      port1.onmessage=({data})=>{
        finish();
        if(data.error)return reject(TypeError(data.error));
        try{
          resolve(new Response([204,205,304].includes(data.status)?null:data.body,{status:data.status,headers:{"content-type":data.type}}));
        }catch(e){reject(e);}
      };
      parent.postMessage({serverAPI:true,path:url.pathname+url.search,method:request.method,body,type},"*",[port2]);
    });
  };
}

export async function serverScreen({p,request,panel,action,esc,back,stop,status}){
  const session={id:p.id,rev:p.rev,runId:p.run.id};
  const {files,until}=await request("serverPage",session);
  if(!files.some(f=>f.path==="index.html")){
    const res=await request("serverCall",{...session,path:"/",method:"GET",body:"",type:"text/plain"});
    if(res.status!==200||res.type!=="text/html")throw Error("서버의 GET /에서 HTML을 반환하거나 public/index.html을 추가하세요.");
    const bytes=new TextEncoder().encode(res.body);
    let raw="";
    for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
    files.push({path:"index.html",data:btoa(raw)});
  }
  const html=await privateDocument(files,"index.html",client);
  const dialog=panel.closest("dialog");
  dialog.classList.add("inspecting");
  panel.innerHTML='<div class="spaceBar serverBar"><button id="backServer">‹ 보관함</button><b>'+esc(p.name)+'</b><small></small><button id="stopServer">서버 중지</button></div>'+
    '<iframe id="privateFrame" sandbox="allow-scripts" referrerpolicy="no-referrer" title="내 서버 미리보기"></iframe>';
  const frame=panel.querySelector("iframe"),clock=panel.querySelector("small");
  action("#backServer",back);
  action("#stopServer",stop);
  const relay=async e=>{
    const port=e.ports[0];
    if(!frame.isConnected||!port||e.source!==frame.contentWindow||e.origin!=="null"||e.data?.serverAPI!==true)return;
    const {path,method,body,type}=e.data;
    try{
      if(typeof path!=="string"||!/^\/api(\/|\?|$)/.test(path))throw Error("API 경로를 확인하세요.");
      const response=await request("serverCall",{...session,path,method,body,type});
      if(frame.isConnected)port.postMessage(response);
    }catch(error){
      port.postMessage({error:error.message});
      if(frame.isConnected)status.textContent=error.message;
    }finally{port.close();}
  };
  let nextCheck=0,checking=false;
  const tick=async()=>{
    if(!frame.isConnected||checking)return;
    clock.textContent=remaining(until);
    if(Date.now()<nextCheck&&Date.now()<until)return;
    checking=true;
    try{
      if(Date.now()>=until)throw Error("서버 미리보기 시간이 끝났습니다.");
      await request("serverStatus",session);
      nextCheck=Date.now()+5000;
    }catch(error){
      if(frame.isConnected){
        frame.remove();dispose();
        clock.textContent="연결 종료";
        panel.querySelector("#stopServer").hidden=true;
        status.textContent=error.message;
      }
    }finally{checking=false;}
  };
  const interval=setInterval(tick,1000);
  function dispose(){clearInterval(interval);window.removeEventListener("message",relay);}
  window.addEventListener("message",relay);
  clock.textContent=remaining(until);
  nextCheck=Date.now()+5000;
  frame.srcdoc=html;
  return dispose;
}
