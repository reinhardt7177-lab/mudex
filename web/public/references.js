export const maxBody=1540000;
export const sizeOf=value=>new TextEncoder().encode(JSON.stringify(value)).length;

export function publicLink(value){
  if(typeof value!=="string"||value.length>2048)return "";
  try{
    const u=new URL(value);
    if(!["http:","https:"].includes(u.protocol)||u.username||u.password||u.port||
      !u.hostname.includes(".")||/(\.local|\.internal|\.localhost|\.lan|\.\d+)\.?$/i.test(u.hostname))return "";
    for(const key of u.searchParams.keys())if(/token|secret|pass|auth|key|signature|credential|^sig$|^code$/i.test(key))return "";
    u.hash="";
    return u.href;
  }catch{return "";}
}

export function validReferences(input){
  if(!input||typeof input!=="object")return false;
  const {images=[],urls=[],...rest}=input;
  if(!Array.isArray(images)||!Array.isArray(urls)||images.length>6||urls.length>5||
     (images.length+urls.length>0&&(input.review||input.repair)))return false;
  return urls.every(u=>u&&publicLink(u)===u)&&images.every(u=>typeof u==="string"&&
    /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(u))&&
    sizeOf(rest)<=128000&&sizeOf(input)<=maxBody;
}

// Resize reference copies only. The original project image never changes.
async function jpeg(file){
  const bitmap=await createImageBitmap(file);
  try{
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
    for(const limit of [1600,1280,1024,800,600,420]){
      const scale=Math.min(1,limit/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));
      canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const url=canvas.toDataURL("image/jpeg",0.85);
      if(url.length<=230000)return url;
    }
    throw Error("이미지를 줄일 수 없습니다.");
  }finally{bitmap.close();}
}

export function referencePicker(root,prompt,refs,update,report){
  root.innerHTML='<div class="refItems"></div><div class="refTools"><button id="addPhoto">＋ 이미지</button><input hidden type="file" multiple accept="image/*"><button id="addLink">＋ URL</button><small></small></div><div class="refEntry" hidden><input type="url" aria-label="참고 URL" placeholder="https://example.org"><button id="keepLink">추가</button></div><small class="refNote"></small>';
  const $=s=>root.querySelector(s),picker=$('[type="file"]'),entry=$(".refEntry"),field=$('[type="url"]');
  const suggested=document.createElement("button");
  suggested.id="usePromptLinks";
  $(".refTools").after(suggested);
  function suggest(){
    const links=[...new Set((prompt.value.match(/https?:\/\/[^\s<>"\x27]+/gi)||[])
      .map(s=>publicLink(s.replace(/[.,;!?)\]]+$/,""))).filter(u=>u&&!refs.some(r=>r.url===u)))];
    suggested.hidden=!links.length;
    suggested.textContent="본문 URL "+links.length+"개 검색에 추가";
    suggested.onclick=()=>{
      if(links.length+refs.filter(i=>i.url).length>5)return report("URL은 최대 5개입니다. + URL에서 개별 추가하세요.");
      for(const url of links)refs.push({url});
      report("");paint();
    };
  }
  prompt.addEventListener("input",suggest);
  function paint(){
    suggest();
    $(".refItems").replaceChildren(...refs.map(item=>{
      const b=document.createElement("button");
      b.title=item.url||item.name;
      b.setAttribute("aria-label",b.title+" 빼기");
      if(item.image){
        const img=new Image();img.src=item.image;img.alt=item.name;b.append(img);
      }else b.append(new URL(item.url).hostname);
      b.append(" ×");
      b.onclick=()=>{refs.splice(refs.indexOf(item),1);paint();};
      return b;
    }));
    const count=refs.filter(i=>i.image).length;
    $(".refTools small").textContent=count+"/6장 · "+(refs.length-count)+"/5개";
    $(".refNote").textContent=refs.some(i=>i.url)?"공개 URL은 웹 검색을 요청합니다. 접근이 제한될 수 있고 검색료가 추가됩니다.":"이미지를 붙여넣거나 끌어 놓으세요. 첨부 자료는 이번 요청에만 사용합니다.";
    update();
  }
  async function attach(files){
    if(refs.loading)return;
    refs.loading=true;
    try{
      report("");
      for(const file of files){
        if(refs.filter(r=>r.image).length>=6)throw Error("이미지는 최대 6장까지 첨부할 수 있습니다.");
        if(!file.type.startsWith("image/"))throw Error("이미지 파일을 선택하세요.");
        const image=await jpeg(file);
        refs.push({image,name:file.name});
      }
    }catch(e){report(e.message);}
    finally{refs.loading=false;paint();}
  }
  $("#addPhoto").onclick=()=>picker.click();
  picker.onchange=()=>{attach(Array.from(picker.files));picker.value="";};
  prompt.onpaste=e=>{
    const images=Array.from(e.clipboardData.files).filter(f=>f.type.startsWith("image/"));
    if(images.length){e.preventDefault();attach(images);}
  };
  for(const el of [prompt,root]){
    el.ondragover=e=>e.preventDefault();
    el.ondrop=e=>{e.preventDefault();e.stopPropagation();attach(Array.from(e.dataTransfer.files));};
  }
  $("#addLink").onclick=()=>{entry.hidden=!entry.hidden;if(!entry.hidden)field.focus();};
  field.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();$("#keepLink").click();}};
  $("#keepLink").onclick=()=>{
    const url=publicLink(field.value);
    if(!url)return report("로그인 정보나 키가 없는 공개 HTTP 또는 HTTPS URL을 입력하세요.");
    if(refs.filter(r=>r.url).length>=5)return report("URL은 최대 5개입니다.");
    if(!refs.some(r=>r.url===url))refs.push({url});
    field.value="";entry.hidden=true;report("");paint();
  };
  paint();
}

export async function initialReferences(items){
  const refs=[];
  for(const item of items){
    if(item.image){
      if(!item.image.startsWith("data:image/jpeg;base64,"))throw Error("이미지를 다시 첨부하세요.");
      const image=item.image.length<=230000?item.image:await jpeg(await (await fetch(item.image)).blob());
      refs.push({image,name:item.name});
    }else if(item.text.startsWith("참고 URL: ")){
      const url=publicLink(item.text.slice(8));
      if(!url||refs.filter(r=>r.url).length>=5)throw Error("클라우드에는 인증 정보 없는 공개 URL 5개까지 첨부하세요.");
      refs.push({url});
    }
  }
  return refs;
}
