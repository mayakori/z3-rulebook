import { $, e, ic } from "./common.js";
import { art } from "./project.js";

// Only the question and folder-relative locators cross this boundary.
// Production has no transport. Never pass preview text or the window state.
export function createSender(send) {
  let busy=false;
  return async (question,items)=>{
    if (!question.trim() || busy) return;
    if (!send) return "Codex 대화가 연결되지 않아 전송하지 않았습니다.";
    busy=true;
    try {
      await send({question,references:items.map(item=>item.ref)});
    } catch {
      return "Codex 전송을 확인할 수 없습니다.";
    } finally { busy=false; }
  };
}

const labels={node:"노드",definition:"정의 명제",relation:"관계 명제",note:"문서",
  excerpt:"구절",row:"표 행",cell:"표 셀",check:"검사 결과"};
export function documents(ids,index) {
  return ids.flatMap(id=>{
    const doc=index.get(id);
    if (!doc || doc.conflict || !labels[doc.kind]) return [];
    const {kind,name,file}=doc;
    const text=[doc.category,doc.value,doc.intro?.definition,doc.text].filter(Boolean).join(" · ");
    const context=doc.nodes?.map(key=>index.get(key)).filter(Boolean)
      .map(n=>[n.name,kind==="relation" && n.value].filter(Boolean).join(" ")).join(" ↔ ");
    return [{ref:{kind,id,name,file},text,context}];
  });
}
function describe({ref:r,text,context,stale},full=false) {
  const at=p=>p.line+"행 "+p.column+"열";
  return [stale && "원본 변경 · 해제 후 다시 첨부하세요",labels[r.kind],r.name,r.id,r.file,
    r.from && at(r.from)+" ~ "+at(r.to)+" 직전",r.column,r.queryId,r.field,r.runId,
    r.mock && "모의 자료",text,full && context].filter(Boolean).join(" · ");
}

export function codexTray({input,open,ready,selection,shortcut,submit=createSender()}) {
  const tray=$("#codex-tray"), count=$("#codex-count");
  const items=new Map();
  let reviewing=false;
  const key=item=>JSON.stringify(item.ref);
  const focus=()=>input.focus({preventScroll:true});
  function hidePreview(){
    const preview=$("#codex-preview");
    if (!preview || preview.hidden) return false;
    preview.hidden=true;
    preview.textContent="";
    return true;
  }
  function render(active=true) {
    tray.hidden=count.hidden=!active;
    tray.replaceChildren();
    if (!active) { reviewing=false; count.replaceChildren(); return; }
    count.innerHTML=ic("clip")+items.size;
    const toggle='<button class="codex-toggle" aria-keyshortcuts="Control+Enter">'+
      (reviewing?"접기":"내용 확인")+'<span>Ctrl + Enter</span>'+ic(reviewing?"up":"down")+'</button>';
    if (reviewing) {
      tray.innerHTML='<div id="codex-review" tabindex="0"></div>'+toggle;
      $("#codex-review").textContent=["대상 대화 · 미연결",input.value,
        ...Array.from(items.values(),item=>describe(item,true))].join("\n\n");
    } else {
      tray.innerHTML='<div class="codex-row"><div class="codex-items"></div>'+toggle+
        '</div><div id="codex-preview" hidden></div>';
      const entries=tray.querySelector(".codex-items");
      if (!items.size) entries.textContent="대상 선택 후 "+(shortcut("codex.attach") || "우클릭")+"로 첨부";
      for (const [id,item] of items) {
        const row=document.createElement("div");
        row.className="codex-item";
        const {kind,name}=item.ref;
        const icon=kind==="node" ? art(item.ref) : ["relation","definition"].includes(kind) ? "⊢" :
          ic(kind==="check"?"check":"page");
        row.innerHTML='<button aria-controls="codex-preview">'+icon+'<span>'+e(name)+'</span></button>'+
          '<button aria-label="'+e(name)+' 첨부 해제">'+ic("close")+'</button>';
        const preview=()=>{
          const box=$("#codex-preview");
          box.textContent=describe(item);
          box.hidden=false;
        };
        row.onpointerenter=row.firstChild.onclick=preview;
        row.onpointerleave=hidePreview;
        row.addEventListener("focusin",preview);
        row.addEventListener("focusout",hidePreview);
        row.lastChild.onclick=()=>{
          items.delete(id);
          render();
          focus();
        };
        entries.append(row);
      }
    }
    const button=tray.querySelector(".codex-toggle");
    button.disabled=!reviewing && !input.value.trim();
    button.onclick=toggleReview;
    const status=document.createElement("div");
    status.id="codex-status";
    status.setAttribute("role","status");
    tray.append(status);
    if ([...items.values()].some(i=>i.stale)) status.textContent="원본이 변경됐습니다. 해당 첨부를 해제하고 다시 선택하세요.";
  }
  function toggleReview(){
    if (!reviewing && !input.value.trim()) return;
    reviewing=!reviewing;
    render();
    focus();
  }
  function edit(){
    if (reviewing) { reviewing=false; render(); }
    else {
      tray.querySelector(".codex-toggle").disabled=!input.value.trim();
      if (![...items.values()].some(i=>i.stale)) $("#codex-status").textContent="";
    }
  }
  function attach(batch=selection()){
    if (!ready()) return;
    for (const item of batch) if (!items.has(key(item))) items.set(key(item),item);
    reviewing=false;
    open();
    if (!batch.length && items.size) $("#codex-status").textContent="첨부할 대상이나 한 구절을 선택하세요.";
  }
  function action(batch){
    const n=new Set(batch.map(key).filter(k=>!items.has(k))).size;
    return ["codex","Codex에 첨부 "+n+"개",()=>attach(batch),!n,shortcut("codex.attach")];
  }
  async function send(){
    if (!ready() || !input.value.trim() || [...items.values()].some(i=>i.stale)) return;
    const status=$("#codex-status"), question=input.value;
    const message=await submit(question,[...items.values()]);
    if (message && status.isConnected && input.value===question) status.textContent=message;
  }
  function escape(){
    if (hidePreview()) { focus(); return true; }
    if (!reviewing) return false;
    toggleReview();
    return true;
  }
  function refresh(changed){
    let dirty=false;
    for (const item of items.values()) {
      if (!item.stale && changed(item)) dirty=item.stale=true;
    }
    if (dirty && !tray.hidden) { reviewing=false; render(); }
  }
  return {action,attach,render,edit,send,toggleReview,escape,refresh,reset:()=>items.clear(),
    first:()=>tray.querySelector("button:enabled")};
}
