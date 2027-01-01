import { $, e, ic } from "./common.js";
import { art, invoke } from "./project.js";

// Match the previous question format. Only direct locators go on the
// clipboard, never preview text, session IDs or internal source versions.
function clipboardMessage(question,items) {
  const refs=Array.from(items,item=>item.ref);
  return refs.length ? question+"\n\nRulegraph 참조\n"+JSON.stringify(refs) : question;
}

// Web Locks serialize turns across the main and reader WebViews. On a
// failed turn, mark only the jobs already waiting. Remove the opaque marker
// behind those jobs. No question, attachment or reply enters storage.
const localTurns=new Map();
export function turnQueue(project) {
  const name="rulegraph.codex."+project;
  function lock(fn){
    if (navigator.locks) return navigator.locks.request(name,fn);
    const prior=localTurns.get(name);
    const next=prior ? prior.then(fn,fn) : Promise.resolve(fn());
    localTurns.set(name,next);
    const done=()=>{ if (localTurns.get(name)===next) localTurns.delete(name); };
    return next.then(value=>{done();return value;},err=>{done();throw err;});
  }
  return async run=>{
    const before=localStorage.getItem(name);
    return lock(async()=>{
      const failed=localStorage.getItem(name);
      const result=await run(!!failed && failed!==before);
      if (result===false) {
        const marker=crypto.randomUUID();
        localStorage.setItem(name,marker);
        void lock(()=>{
          if (localStorage.getItem(name)===marker) localStorage.removeItem(name);
        }).catch(()=>{});
      }
      return result;
    });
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

export function codexTray({input,current,open,ready,selection,shortcut}) {
  const tray=$("#codex-tray"), count=$("#codex-count");
  const items=new Map();
  let reviewing=false;
  const fresh=()=>({threadId:null,busy:false,notice:"",epoch:0});
  let session=fresh();
  const project=()=>current().data?.project;
  const destination=()=>session.threadId ? "현재 폴더 · Codex "+session.threadId : "현재 폴더 · 첫 복사 시 자동 연결";
  const stale=()=>[...items.values()].some(i=>i.stale);

  function status(){
    const box=$("#codex-status");
    if (!box || tray.hidden) return;
    const line=document.createElement("div");
    line.className="codex-session";
    box.replaceChildren(line);
    const id=session.threadId;
    if (!session.busy) {
      const button=document.createElement("button");
      button.id=id?"codex-open":"codex-connect";
      button.textContent=id?"Codex에서 열기":"Codex 연결";
      button.onclick=()=>void handoff(id?"open":"connect");
      line.append(button);
    }
    const warning=stale()?"원본이 변경됐습니다. 해당 첨부를 해제하고 다시 선택하세요.":"";
    const hint=id?"Enter로 복사 후 열기":"전체 액세스 · 첫 복사 시 자동 연결";
    const notice=document.createElement("span");
    notice.className="codex-notice";
    notice.textContent=[session.notice || hint,warning].filter(Boolean).join(" · ");
    line.append(notice);
    const target=$("#codex-target");
    if (target) target.textContent=destination()+" · 전체 액세스 · Enter로 복사 후 열기";
  }

  async function sync(){
    const state=session;
    if (state.busy || !project() || tray.hidden) return;
    const epoch=++state.epoch;
    try {
      const live=await invoke("codex_status",{project:project()});
      if (state!==session || state.epoch!==epoch || live?.busy) return;
      state.threadId=live?.threadId || null;
      status();
    } catch { /* The native open command also checks folder and thread. */ }
  }
  window.addEventListener("focus",sync);
  function invalidate(){
    session.epoch++;
    session.notice="";
  }
  input.addEventListener("compositionstart",invalidate);

  // Enter never resumes a writer. The desktop client owns paste and send.
  async function handoff(action="copy"){
    if (!ready() || session.busy) return;
    const copying=action==="copy";
    if (copying && (!input.value.trim() || stale())) return;
    const state=session,epoch=++state.epoch;
    const {project:token,revision}=current().data;
    const message=copying ? clipboardMessage(input.value,items.values()) : "";
    const currentRequest=()=>session===state && project()===token && state.epoch===epoch && !tray.hidden;
    const valid=()=>currentRequest() && ready() && (!copying ||
      (!stale() && (!items.size || current().data.revision===revision) &&
       clipboardMessage(input.value,items.values())===message));
    state.busy=true;
    state.notice=state.threadId?"Codex 열기 준비 중…":"Codex 연결 중…";
    status();
    let copied=false;
    try {
      await turnQueue(token)(async blocked=>{
        if (!currentRequest()) return;
        if (blocked) {
          state.notice="다른 창에서 복사에 실패했습니다. 다시 시도하세요.";
          return;
        }
        if (!state.threadId) {
          const live=await invoke("codex_connect",{project:token});
          if (state!==session || project()!==token) return;
          if (!live?.threadId) throw "Codex에 연결하지 못했습니다.";
          state.threadId=live.threadId;
        }
        if (!currentRequest()) return;
        if (action==="connect") {
          state.notice="연결됨 · Enter로 복사 후 열기";
          return;
        }
        if (!valid()) {
          state.notice="작업 화면과 첨부를 확인하고 다시 시도하세요.";
          return;
        }
        if (copying) {
          try {
            await navigator.clipboard.writeText(message);
            copied=true;
          } catch {
            if (currentRequest()) state.notice="클립보드에 복사하지 못했습니다. 권한을 확인하세요.";
            return false;
          }
          if (!valid()) {
            if (currentRequest()) state.notice="복사 후 상태가 변경되어 화면을 전환하지 않았습니다.";
            return;
          }
        }
        await invoke("codex_open",{project:token,threadId:state.threadId});
        if (currentRequest()) state.notice=copied?"복사됨 · Codex에서 Ctrl+V":"";
      });
    } catch(err) {
      if (currentRequest()) state.notice=copied?"메시지를 복사했지만 Codex를 열지 못했습니다.":
        typeof err==="string"?err:"Codex를 열지 못했습니다.";
    } finally {
      state.busy=false;
      if (state===session) status();
    }
  }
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
    const entering=active && tray.hidden;
    tray.hidden=count.hidden=!active;
    tray.replaceChildren();
    if (!active) {
      invalidate();
      reviewing=false;
      count.replaceChildren();
      return;
    }
    count.innerHTML=ic("clip")+items.size;
    const toggle='<button class="codex-toggle" aria-keyshortcuts="Control+Enter">'+
      (reviewing?"접기":"내용 확인")+'<span>Ctrl + Enter</span>'+ic(reviewing?"up":"down")+'</button>';
    if (reviewing) {
      tray.innerHTML='<div id="codex-review" tabindex="0"></div>'+toggle;
      const target=document.createElement("div");
      target.id="codex-target";
      $("#codex-review").append(target,[input.value,
        ...Array.from(items.values(),item=>describe(item,true))].join("\n\n"));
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
          invalidate();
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
    const feedback=document.createElement("div");
    feedback.id="codex-status";
    feedback.setAttribute("role","status");
    tray.append(feedback);
    status();
    if (entering) void sync();
  }
  function toggleReview(){
    if (!reviewing && !input.value.trim()) return;
    reviewing=!reviewing;
    render();
    focus();
  }
  function edit(){
    invalidate();
    if (reviewing) { reviewing=false; render(); }
    else {
      tray.querySelector(".codex-toggle").disabled=!input.value.trim();
      status();
    }
  }
  function attach(batch=selection()){
    if (!ready()) return;
    for (const item of batch) if (!items.has(key(item))) {
      invalidate();
      items.set(key(item),item);
    }
    reviewing=false;
    open();
    if (!batch.length && items.size && !session.busy) {
      session.notice="첨부할 대상이나 한 구절을 선택하세요.";
      status();
    }
  }
  function action(batch){
    const n=new Set(batch.map(key).filter(k=>!items.has(k))).size;
    return ["codex","Codex에 첨부 "+n+"개",()=>attach(batch),!n,shortcut("codex.attach")];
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
  return {action,attach,render,edit,handoff,toggleReview,escape,refresh,reset:()=>{items.clear();session=fresh();},
    first:()=>tray.querySelector("button:enabled")};
}
