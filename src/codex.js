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
    } catch (err) {
      return typeof err==="string"?err:"Codex 전송을 확인할 수 없습니다.";
    } finally { busy=false; }
  };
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
  const fresh=()=>({threadId:null,busy:false,cold:null,notice:"",answer:"",epoch:0,jobs:[],active:null,held:[]});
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
      connect.title="전체 액세스 · 현재 폴더 전용 앱 제어·데이터 편집 대화 만들기 · ChatGPT 한도 확인 후 전송 · 한도 도달 시 계정 크레딧이 사용될 수 있습니다";
      connect.onclick=()=>void connectSession();
      line.append(connect);
    } else if (id && !session.busy) {
      const link=document.createElement("button");
      link.id="codex-open";
      link.textContent="Codex에서 열기";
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
    const warning=stale()?"원본이 변경됐습니다. 해당 첨부를 해제하고 다시 선택하세요.":"";
    const hint=session.answer ? "" : id ? "전체 액세스" : "앱 제어 · 전체 액세스 · 첫 전송 시 자동 연결";
    const waiting=session.jobs.filter(job=>job!==session.active && !job.closed);
    const queue=waiting.length ? "대기 "+waiting.length+"건" : "";
    const heldCount=session.held.length ? "미전송 "+session.held.length+"건" : "";
    const message=[session.notice || hint,queue,heldCount,warning].filter(Boolean).join(" · ");
    if (message) {
      const notice=document.createElement("span");
      notice.className="codex-notice";
      notice.textContent=message;
      line.append(notice);
    }
    if (session.answer) {
      const answer=document.createElement("div");
      answer.className="codex-answer";
      answer.tabIndex=0;
      answer.textContent=session.answer;
      box.prepend(answer);
    }
    const list=$("#codex-pending");
    list.replaceChildren();
    for (const job of [...waiting,...session.held]) {
      const held=session.held.includes(job);
      const row=document.createElement("div");
      row.className="codex-waiting";
      const label=document.createElement("span");
      label.textContent=(held?"미전송 · ":"")+job.question;
      label.title=job.question;
      const remove=document.createElement("button");
      remove.textContent=held?"닫기":"취소";
      remove.setAttribute("aria-label",job.question+" "+remove.textContent);
      remove.onclick=()=>{
        const jobs=held?session.held:session.jobs;
        const index=jobs.indexOf(job);
        if (index<0 || session.active===job) return;
        jobs.splice(index,1);
        session.busy=session.jobs.length>0;
        if (!held && !session.busy) session.notice="";
        status();
        focus();
      };
      row.append(label,remove);
      list.append(row);
    }
    const target=$("#codex-target");
    if (target) target.textContent=destination()+" · 전체 액세스 · 앱 제어 및 데이터 편집 가능 · ChatGPT 한도 도달 시 크레딧 사용 가능";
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
        if (id) { state.answer=""; state.notice=""; }
        status();
      }
    } catch { /* A failed read cannot authorize a send. The backend rechecks the ID. */ }
  }
  window.addEventListener("focus",sync);
  input.addEventListener("compositionstart",()=>{ if (session.cold) session.cold.edited=true; });
  async function connectSession(){
    if (!ready() || session.busy) return;
    focus();
    enqueue({manual:true,project:project(),question:"Codex 연결"});
  }

  async function submit(state,job){
    const {threadId}=state;
    const Channel=window.__TAURI__.core.Channel;
    const receipt=Channel ? new Channel() : {};
    receipt.onmessage=()=>{
      if (state===session && state.active===job) {
        state.notice="요청 접수 · 작업 중…";
        status();
      }
    };
    const sender=createSender(async payload=>{
      const result=await invoke("codex_send",{...payload,threadId,receipt,
        project:job.project,revision:job.revision,
        versions:job.versions});
      if (result?.threadId!==threadId || !result.answer) throw Error();
      const text=[result.answer,result.changes].filter(Boolean).join("\n\n");
      state.answer=[state.answer,text].filter(Boolean).join("\n\n");
      return "";
    });
    const failure=await sender(job.question,job.items);
    if (failure) throw failure;
  }

  function enqueue(job){
    const state=session;
    if (!state.busy) {
      state.answer="";
      state.epoch++;
      state.cold=!state.threadId && !job.manual ? job : null;
      state.notice="전송 대기 중…";
    } else if (state.cold && !state.cold.closed) {
      // An explicit second submission commits the first snapshot too.
      state.cold.confirmed=true;
    }
    state.jobs.push(job);
    state.busy=true;
    status();
    const live=()=>session===state && project()===job.project && state.jobs.includes(job);
    const hold=(notice,includeCurrent)=>{
      const removed=state.jobs.splice(0);
      state.held.push(...removed.filter(item=>!item.manual && !item.closed && (includeCurrent || item!==job)));
      state.notice=notice;
    };
    const run=turnQueue(job.project);
    void run(async blocked=>{
      if (!live()) return;
      state.active=job;
      let failed=false;
      try {
        if (blocked) {
          hold("다른 창의 요청이 실패해 전송을 멈췄습니다.",true);
          return;
        }
        if (job.closed) return;
        if (!state.threadId) {
          state.notice="Codex 연결 중 · 전체 액세스 · ChatGPT 사용량 확인 중…";
          status();
          const result=await invoke("codex_connect",{project:job.project});
          if (!live()) return;
          if (!result?.threadId) throw "Codex에 연결하지 못했습니다.";
          state.threadId=result.threadId;
          if (job.manual) {
            state.notice="전체 액세스 연결됨 · Enter로 전송";
            return;
          }
        }
        if (job.closed || job.edited && !job.confirmed) {
          state.notice="연결됨 · 질문을 전송하지 않았습니다. 확인 후 Enter를 누르세요.";
          return;
        }
        if (job.items.some(item=>item.stale) || job.revision!==current().data.revision)
          throw "원본이 변경됐습니다. 다시 확인하세요.";
        if (!ready()) throw "작업 화면을 확인한 뒤 다시 요청하세요.";
        if (state.cold===job) state.cold=null;
        state.notice="전송 확인 중…";
        status();
        await submit(state,job);
        state.notice="";
      } catch (err) {
        failed=true;
        hold(typeof err==="string"?err:"Codex 연결을 확인하세요.",false);
        return false;
      } finally {
        if (state.jobs[0]===job) state.jobs.shift();
        state.active=null;
        if (state.cold===job) state.cold=null;
        state.busy=state.jobs.length>0;
        if (state===session) {
          status();
          if (failed && state.threadId) void sync();
        }
      }
    }).catch(()=>{
      if (!live()) return;
      const index=state.jobs.indexOf(job);
      state.held.push(...state.jobs.splice(index).filter(item=>!item.manual));
      if (state.cold===job) state.cold=null;
      state.busy=state.jobs.length>0;
      state.notice="대기열을 사용할 수 없어 전송을 중단했습니다.";
      status();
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
    if (!active) {
      if (session.cold) session.cold.closed=true;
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
          if (session.cold) session.cold.edited=true;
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
    const list=document.createElement("div");
    list.id="codex-pending";
    tray.append(feedback,list);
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
    if (session.cold) session.cold.edited=true;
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
      if (session.cold) session.cold.edited=true;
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
  function send(){
    if (!ready() || !input.value.trim() || stale()) return;
    const question=input.value, batch=[...items.values()];
    const signature=JSON.stringify([question,batch.map(key)]);
    if (session.jobs.some(job=>!job.closed && job.signature===signature)) return;
    session.held=session.held.filter(job=>job.signature!==signature);
    const {project,revision}=current().data;
    const versions=Object.fromEntries(batch.filter(i=>i.contentVersion).map(i=>[i.ref.id,i.contentVersion]));
    enqueue({project,revision,question,signature,items:batch,versions});
    // Preserve the draft, but let typing immediately replace the submitted text.
    input.select();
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
