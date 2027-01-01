import { $, e, ic } from "./common.js";
import { art, invoke } from "./project.js";

// Only the question and folder-relative locators cross this boundary.
// Never pass preview text or the window state.
export function createSender(send) {
  let busy=false;
  return async (question,items)=>{
    if (!question.trim() || busy) return;
    if (!send) return "Codex 대화가 연결되지 않아 전송하지 않았습니다.";
    busy=true;
    try {
      return await send({question,references:items.map(item=>item.ref)});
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

export function codexTray({input,current,open,ready,selection,shortcut}) {
  const tray=$("#codex-tray"), count=$("#codex-count");
  const items=new Map();
  let reviewing=false;
  const fresh=()=>({threadId:null,busy:false,auto:false,notice:"",answer:"",epoch:0});
  let session=fresh();
  const project=()=>current().data?.project;
  const destination=()=>session.threadId ? "현재 폴더 · Codex "+session.threadId : "현재 폴더 · 첫 전송 시 자동 연결";
  const stale=()=>[...items.values()].some(i=>i.stale);

  function status(){
    const box=$("#codex-status");
    if (!box || tray.hidden) return;
    const line=document.createElement("div");
    line.className="codex-session";
    box.replaceChildren(line);
    const id=session.threadId;
    if (!id && !session.busy) {
      const connect=document.createElement("button");
      connect.id="codex-connect";
      connect.textContent="Codex 연결";
      connect.title="현재 폴더 전용 앱 제어·데이터 편집 대화 만들기 · ChatGPT 한도 확인 후 전송 · 한도 도달 시 계정 크레딧이 사용될 수 있습니다";
      connect.onclick=()=>void connectSession();
      line.append(connect);
    } else if (id && !session.busy) {
      const link=document.createElement("button");
      link.id="codex-open";
      link.textContent="Codex에서 열기";
      link.title="현재 폴더의 대화 열기 · "+id;
      link.onclick=async()=>{
        const state=session,epoch=state.epoch;
        try {
          await invoke("codex_open",{project:project(),threadId:id});
        } catch (err) {
          if (session!==state || state.epoch!==epoch) return;
          state.notice=typeof err==="string"?err:"Codex 앱을 열지 못했습니다.";
          status();
        }
      };
      line.append(link);
    }
    if (id) {
      const code=document.createElement("span");
      code.className="codex-id";
      code.textContent=id.slice(0,8);
      code.title=id;
      line.append(code);
    }
    const notice=document.createElement("span");
    notice.className="codex-notice";
    const warning=stale()?"원본이 변경됐습니다. 해당 첨부를 해제하고 다시 선택하세요.":"";
    notice.textContent=[session.notice || (id?"앱 제어":"앱 제어 · 첫 전송 시 자동 연결"),warning].filter(Boolean).join(" · ");
    line.append(notice);
    if (session.answer) {
      const answer=document.createElement("div");
      answer.className="codex-answer";
      answer.tabIndex=0;
      answer.textContent=session.answer;
      box.append(answer);
    }
    const target=$("#codex-target");
    if (target) target.textContent=destination()+" · 앱 제어 및 데이터 편집 가능 · ChatGPT 한도 도달 시 크레딧 사용 가능";
  }
  // A sibling reader may already have established the connection. A status
  // query never starts a process, creates a conversation or sends a turn.
  async function sync(){
    const state=session;
    if (state.busy || !project() || tray.hidden) return;
    const epoch=++state.epoch;
    try {
      const live=await invoke("codex_status",{project:project()});
      if (state!==session || state.epoch!==epoch || live?.busy) return;
      const id=live?.threadId || null;
      if (id!==state.threadId) {
        state.threadId=id;
        state.answer="";
        if (id) state.notice="";
        status();
      }
    } catch { /* A failed read cannot authorize a send. The backend rechecks the ID. */ }
  }
  window.addEventListener("focus",sync);
  input.addEventListener("compositionstart",()=>{ session.auto=false; });
  async function connectSession(auto=false){
    if (!ready() || session.busy) return;
    const state=session;
    const {project:token,revision}=current().data;
    const draft=input.value;
    state.epoch++;
    state.busy=true;
    state.auto=auto;
    state.notice="Codex 연결 중 · ChatGPT 로그인과 포함 사용량 확인 중…";
    status();
    if (!auto) focus();
    try {
      const result=await invoke("codex_connect",{project:token});
      if (session!==state || project()!==token) return;
      if (!result?.threadId) throw Error();
      state.threadId=result.threadId;
      state.notice="앱 제어 연결됨 · Enter로 전송";
      // Recheck the original intent after the asynchronous login. Closing
      // or editing the draft invalidates it, even if later restored.
      if (auto && (!state.auto || input.value!==draft || !ready() || current().data.revision!==revision || stale())) {
        state.auto=false;
        state.notice="연결됨 · 질문을 전송하지 않았습니다. 확인 후 Enter를 누르세요.";
      }
    } catch (err) {
      state.notice=typeof err==="string"?err:"Codex에 연결하지 못했습니다.";
    } finally {
      state.busy=false;
      if (state===session) status();
    }
    if (state===session && state.threadId && state.auto) {
      state.auto=false;
      return send();
    }
  }

  function sender(){
    return createSender(async payload=>{
      const state=session;
      const {threadId,epoch}=state;
      const data=current().data;
      const versions=Object.fromEntries([...items.values()].filter(i=>i.contentVersion)
        .map(i=>[i.ref.id,i.contentVersion]));
      const Channel=window.__TAURI__.core.Channel;
      const receipt=Channel ? new Channel() : {};
      receipt.onmessage=()=>{
        if (state===session && state.busy && state.epoch===epoch) {
          state.notice="요청 접수 · 작업 중…";
          status();
        }
      };
      try {
        const result=await invoke("codex_send",{...payload,threadId,versions,
          project:data.project,revision:data.revision,receipt});
        if (result?.threadId!==threadId || !result.answer) throw Error();
        state.answer=[result.answer,result.changes].filter(Boolean).join("\n\n");
        return "답변 완료";
      } catch (err) {
        return typeof err==="string"?err:"전송 결과를 확인하지 못했습니다. 대화 내역을 확인하세요.";
      }
    });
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
    if (!active) { session.auto=false; reviewing=false; count.replaceChildren(); return; }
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
          session.auto=false;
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
    session.auto=false;
    if (reviewing) { reviewing=false; render(); }
    else {
      tray.querySelector(".codex-toggle").disabled=!input.value.trim();
      if (!session.busy && !session.answer && session.notice) {
        session.notice="";
        status();
      }
    }
  }
  function attach(batch=selection()){
    if (!ready()) return;
    for (const item of batch) if (!items.has(key(item))) {
      session.auto=false;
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
  async function send(){
    if (!ready() || session.busy || !input.value.trim() || stale()) return;
    const state=session;
    if (!state.threadId) return connectSession(true);
    state.epoch++;
    state.busy=true;
    state.answer="";
    state.notice="전송 확인 중…";
    status();
    state.submit??=sender();
    state.notice=await state.submit(input.value,[...items.values()]);
    state.busy=false;
    if (state!==session) return;
    status();
    if (!state.answer) void sync();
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
  return {action,attach,render,edit,send,toggleReview,escape,refresh,reset:()=>{items.clear();session=fresh();},
    first:()=>tray.querySelector("button:enabled")};
}
