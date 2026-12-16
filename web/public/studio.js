import {scoped} from "./account.js";
import {guidePicker} from "./guidance.js";
const builtins = {
  code: [
    ["웹앱 제작", "사용 흐름을 먼저 정리하고 반응형 웹앱을 만든 뒤 check_page로 실행 결과와 오류를 확인해 주세요."],
    ["버그 수정", "재현 조건과 원인을 찾고 최소한으로 수정한 후 같은 조건에서 다시 검사해 주세요."],
    ["코드 리뷰", "파일을 수정하지 말고 회귀 위험, 접근성, 예외 처리를 영향도 순으로 파일 경로와 함께 보고해 주세요."],
  ],
  video: [
    ["스토리보드", "장면별 시간, 구도, 동작, 대사와 연결 방식을 표로 기획해 주세요. 아직 생성은 하지 마세요."],
    ["컷 편집", "클립의 길이와 해상도를 확인하고 원본을 보존하며 편집한 뒤 결과 길이를 검증해 주세요."],
    ["음량 검수", "최종 영상 음량과 피크를 측정하고 문제가 있으면 원본을 보존해 보정본을 만들고 다시 측정해 주세요."],
  ],
};
export function setupContext(room, modal,project,blob) {
  const $ = s => document.querySelector(s);
  let items = [];
  function draw() {
    $("#context").replaceChildren(...items.map(item => {
      const button = document.createElement("button");
      button.textContent = item.name + " ×";
      if (item.image) {
        const img=document.createElement("img");
        img.src=item.image; img.alt="";
        button.prepend(img);
      }
      button.title = item.text;
      button.setAttribute("aria-label", item.name + " 빼기");
      button.onclick = () => { items = items.filter(i => i !== item); draw(); };
      return button;
    }));
  }
  function add(name, text) {
    if (!items.some(i => i.text === text)) items.push({name, text});
    draw();
    $("#input").focus();
  }
  $("#addUrl").onclick = () => modal({
    title:"참고 URL 추가", text:"공개 페이지 주소를 AI에 전달합니다. 검색으로 확인할 수 없는 페이지도 있습니다. 비공개 링크와 인증 정보는 제외해 주세요.",
    placeholder:"https://example.com", ok:"추가", onOk(value) {
      const url = URL.parse(value);
      if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) throw Error("공개 HTTP 또는 HTTPS 주소를 입력하세요.");
      add(url.host, "참고 URL: " + url.href);
    }
  });
  $("#skills").onclick = () => {
    const key = scoped("skills."+room());
    let custom = JSON.parse(localStorage.getItem(key) || "[]");
    const d = document.createElement("dialog");
    d.className = "skillPicker";
    d.innerHTML = '<form method="dialog"><button class="btn ghost">닫기</button><h2>스킬</h2></form><p>이번 요청에 적용할 작업 지침을 선택하세요.</p><section></section><details><summary>내 스킬 만들기</summary><input placeholder="스킬 이름" maxlength="60"><textarea rows="6" maxlength="16000" placeholder="작업 지침"></textarea><label>SKILL.md 불러오기<input type="file" accept=".md,.txt"></label><p>지침 본문만 전송합니다. 내용을 확인하고 저장하세요.</p><button class="btn pri">이 브라우저에 저장</button><p role="alert"></p></details>';
    document.body.append(d);
    d.onclose = () => d.remove();
    const list = d.querySelector("section");
    function render() {
      list.replaceChildren();
      const defaults = builtins[room()];
      [...defaults, ...custom].forEach(([name, text], index) => {
        const row = document.createElement("div");
        const button = document.createElement("button");
        button.dataset.skill = name;
        button.textContent = name;
        const detail = document.createElement("small");
        detail.textContent = text;
        button.append(detail);
        button.onclick = () => { d.close(); add(name, "적용 스킬 · " + name + "\n" + text); };
        row.append(button);
        if (index >= defaults.length) {
          const remove = document.createElement("button");
          remove.textContent = "삭제";
          remove.onclick = () => {
            if (!confirm(name + " 스킬을 지울까요?")) return;
            custom.splice(index-defaults.length,1);
            localStorage.setItem(key, JSON.stringify(custom));
            render();
          };
          row.append(remove);
        }
        list.append(row);
      });
    }
    const [name, file] = d.querySelectorAll("input"), body = d.querySelector("textarea"), error = d.querySelector("[role=alert]");
    file.onchange = async () => {
      const f = file.files[0];
      if (!f) return;
      if (f.size > 100000) { error.textContent = "100KB 이하 파일을 선택하세요."; return; }
      const raw = await f.text();
      const header = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\s*/);
      name.value = header?.[1].match(/^name:\s*(.+)$/m)?.[1] || f.name;
      body.value = raw.slice(header?.[0].length || 0);
    };
    d.querySelector(".pri").onclick = () => {
      if (!name.value.trim() || !body.value.trim() || body.value.length > 16000) { error.textContent = "이름과 16,000자 이내 지침을 입력하세요."; return; }
      custom.push([name.value.trim(),body.value.trim()]);
      localStorage.setItem(key,JSON.stringify(custom));
      render();
      d.querySelector("details").open = false;
      name.value = file.value = body.value = error.textContent = "";
    };
    render();
    const job=project();
    if(job){
      const root=document.createElement("div");
      list.after(root);
      guidePicker(root,job.files.map(f=>({path:f.file,size:f.size})),async f=>(await blob(job.id,f.path)).text(),(path,text)=>{
        d.close();if(project()?.id===job.id)add(path,text);
      });
    }
    d.showModal();
  };
  return {
    get images() { return items.filter(i=>i.image).map(i=>({name:i.name,url:i.image})); },
    attachImage(name,image) {
      items.push({name,image,text:"첨부 이미지 · "+name});
      draw(); $("#input").focus();
    },
    message: text => [text, ...items.map(i => i.text)].join("\n\n"),
    clear() { items = []; draw(); },
    get items() { return items; },
    restore(value) { items = value || []; draw(); }
  };
}
