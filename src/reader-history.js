import { $, e, ic, shortcuts } from "./common.js";
import { invoke } from "./project.js";
import { workHistory } from "./work-history.js";

export function articleParts(data){
  const {doc,project,documents,body,bodyStart,contentVersion,runs}=data;
  return [{...doc,project,documents,body,bodyStart,contentVersion,runs},
    ...data.extras.map(item=>({...item,kind:"note",name:item.title,project,documents}))];
}

// Draft identity is independent of the claim hosting a tab. Files and
// versions always come from a successful native read, never from a label.
export function installReaderHistory({current,selected,display,redisplay,redraw,paintTabs,navigating,notify,forget}){
  const drafts=new Map();
  const edit=$("#body-edit"),message=$("#body-message"),close=$("#reader-close"),compare=$("#reader-conflict");
  let project,editing=false,writing=false,epoch=0,registered=false,registration=Promise.resolve(true);
  let closing,finishing=false,refreshPending=false,arming=false;
  const history=workHistory({
    controls:true,commands:shortcuts.commands,
    allowed:ctx=>ctx.detailView && !ctx.searchPreview && !!current() && !writing && !navigating() && !refreshPending,
  });
  const blocked=()=>writing || history.busy() || finishing || arming;
  const dirty=id=>drafts.has(id);
  const hasChanges=()=>!!drafts.size;
  const visible=part=>{
    const draft=drafts.get(part.id);
    return draft?{...draft.base,body:draft.text,documents:part.documents}:part;
  };
  function protect(next=hasChanges() || editing){
    if(next===registered)return registration;
    registered=next;
    registration=registration.then(()=>invoke("set_article_editing",{editing:next})).then(()=>true,error=>{
      registered=!next;
      notify("편집 상태 등록 실패 · "+error);
      return false;
    });
    return registration;
  }
  function state(d){
    if(!d)return "";
    if(d.pending)return "갱신 대기";
    if(d.missing)return "원본 확인 불가";
    if(d.latest)return "원본 변경";
    return "저장 안 됨";
  }
  function tools(){
    const part=selected();
    if(!part)return;
    const d=drafts.get(part.id);
    const label=editing?"열람":"편집";
    edit.innerHTML=ic(editing?"bookOpen":"pencil");
    edit.setAttribute("aria-pressed",String(editing));
    edit.setAttribute("aria-label",label);
    edit.title=label+" 모드로 전환 · "+(shortcuts.localKeys("reader.edit")[0] || "본문 편집");
    edit.disabled=typeof visible(part).body!=="string" || !!part.error && !d;
    $("#body-save").hidden=!d;
    $("#body-save").disabled=writing || !!(d?.missing || d?.latest) && !d?.pending;
    $("#body-save").textContent=d?.pending?"다시 읽기":"저장";
    $("#copy-draft").hidden=!d;
    $("#body-compare").hidden=!(d?.latest || d?.missing);
    $("#body-compare").disabled=writing;
    const cause=d?.error || d?.missing || (d?.latest && d.base.file);
    message.title=message.textContent=d ? [state(d),cause].filter(Boolean).join(" · ")
      : refreshPending ? "저장됨 · 원본 갱신 대기" : "";
    paintTabs();
    history.refresh();
  }
  function input(part,text){
    let draft=drafts.get(part.id);
    if(!draft){
      draft={base:part,host:current().doc.id};
      drafts.set(part.id,draft);
    }
    draft.text=text;
    draft.error=null;
    // Reverting to the old text while a save is in flight is a new edit.
    if(text===draft.base.body && !draft.pending && !draft.saving && !draft.latest && !draft.missing)
      drafts.delete(part.id);
    protect();
    tools();
  }
  function reconcile(d,part){
    d.missing=d.latest=null;
    if(!part?.contentVersion || part.error || part.kind!==d.base.kind){
      d.missing=d.base.file+" · "+(part?.error || "삭제 또는 ID 충돌");
      return;
    }
    if(d.pending){
      if(part.body===d.pending.text && part.contentVersion!==d.base.contentVersion){
        d.base=part;
        if(d.text===part.body)drafts.delete(part.id);
      }else{
        // A second writer can revert the file to the original bytes while
        // publication is awaiting a read. Never treat that as permission to
        // write again without showing the two versions first.
        d.replaced=true;
      }
      d.pending=null;
    }
    if(d.replaced || part.contentVersion!==d.base.contentVersion)d.latest=part;
    else d.base=part;
  }
  function bind(data){
    if(data.project!==project){
      history.clear();
      editing=false;
      project=data.project;
    }
    refreshPending=false;
    const parts=articleParts(data);
    for(const [id,d] of drafts){
      const part=parts.find(x=>x.id===id);
      if(part || d.host===data.doc.id)reconcile(d,part);
      else if(data.documents && !data.documents.some(x=>x.id===id && x.kind===d.base.kind && !x.conflict))
        d.missing=d.base.file+" · 삭제 또는 ID 충돌";
      if(d.missing && d.host===data.doc.id){
        if(part)part.recovery=true;
        else parts.push({...d.base,recovery:true,error:d.missing});
      }
    }
    protect();
    return parts;
  }
  function missing(error){
    for(const d of drafts.values()){
      if(d.host===current()?.doc.id || d.base.id===selected()?.id)
        d.missing=d.base.file+" · "+String(error);
    }
    if(selected())tools();
  }
  function record(ticket,id){
    history.record({
      command:"본문 수정",
      async apply(redo){
        if(dirty(id))throw Error("미저장 문서 · 먼저 저장하거나 초안을 버리세요.");
        epoch++;
        const result=await invoke("travel_article_body",{project,ticket,redo});
        if(!result?.ticket)throw Error("저장 결과 확인 필요");
        forget(id);
        if(result.detail)display(result.detail);
        else {refreshPending=true;tools();}
      },
      release(){
        registration=registration.then(async ok=>{
          try{await invoke("release_article_edit",{ticket});}
          catch{notify("편집 이력 정리 실패");}
          return ok;
        });
      },
    });
  }
  async function reread(d){
    const data=await invoke("read_article",{revision:0});
    if(!data || data.project!==project)throw Error("원본 확인 불가");
    const id=d.base.id;
    if(!articleParts(data).some(p=>p.id===id)){
      const part=await invoke("article_embed",{project,id});
      reconcile(d,part);
    }
    display(data);
    return !dirty(id);
  }
  async function save(id){
    const d=drafts.get(id);
    if(!d || writing || navigating() || history.busy())return false;
    if(!d.pending && (d.latest || d.missing))return false;
    epoch++;
    writing=d.saving=true;
    d.error=null;
    tools();
    try{
      if(!await protect())throw Error("폴더와 문서 연결을 확인하세요.");
      if(d.pending)return await reread(d);
      const text=d.text;
      const result=await invoke("save_article_body",{project,id,version:d.base.contentVersion,body:text});
      if(!result?.ticket || result.id && result.id!==id)throw Error("저장 결과 확인 필요");
      record(result.ticket,id);
      forget(id);
      const part=result.detail && articleParts(result.detail).find(p=>p.id===id);
      const version=result.contentVersion ?? part?.contentVersion;
      if(version){
        d.base={...d.base,body:text,contentVersion:version};
        if(d.text===text)drafts.delete(id);
      }else d.pending={text};
      if(result.detail)display(result.detail);
      else refreshPending=true;
      return !dirty(id);
    }catch(error){
      d.error=String(error);
      if(!d.pending && /원본|변경|삭제|충돌|다른 창/.test(d.error)){
        try{await reread(d);}catch(failure){d.missing=d.base.file+" · "+failure;}
      }
      return false;
    }finally{
      writing=d.saving=false;
      protect();
      tools();
      if(close.open)closeButtons(false);
    }
  }
  async function copy(d){
    try{await navigator.clipboard.writeText(d.text);notify("초안을 복사했습니다.");}
    catch{notify("클립보드에 복사할 수 없습니다.");}
  }
  function compareDraft(d){
    if(!d || writing)return;
    const {latest,base}=d;
    const versions=compare.querySelectorAll("pre");
    versions[0].textContent=d.text;
    versions[1].textContent=latest?.body ?? d.missing ?? base.body;
    compare.querySelector("p").textContent=base.name+" · "+base.file;
    const merged=$("#merged-body");
    merged.value=latest?.body || "";
    merged.hidden=$("#compare-apply").hidden=compare.querySelector("label").hidden=!latest;
    const resolve=apply=>{
      if(drafts.get(base.id)!==d || d.latest?.contentVersion!==latest?.contentVersion){
        compare.querySelector("p").textContent="원본이 다시 바뀌었습니다. 취소한 뒤 다시 확인하세요.";
        return;
      }
      compare.close();
      drafts.delete(base.id);
      forget(base.id);
      if(apply)input(latest,merged.value);
      protect();
      redisplay();
    };
    $("#compare-apply").onclick=()=>resolve(true);
    $("#compare-discard").onclick=()=>resolve(false);
    $("#compare-cancel").onclick=()=>compare.close();
    compare.showModal();
  }
  $("#copy-draft").onclick=()=>copy(drafts.get(selected().id));
  $("#body-compare").onclick=()=>compareDraft(drafts.get(selected().id));
  function closeButtons(value){
    for(const b of close.querySelectorAll("button"))b.disabled=value || finishing;
  }
  async function finish(proceed){
    if(finishing || !closing || writing)return;
    finishing=true;
    closeButtons(true);
    try{
      if(proceed){
        if(editing){
          editing=false;
          redraw();
        }
        if(!await protect() || hasChanges())throw Error("편집 상태 확인 필요");
      }
      await invoke("finish_article_edit",{action:closing,proceed});
      closing=null;
      close.close();
    }catch(error){
      close.querySelector("p").textContent=String(error);
      if(!close.open)close.showModal();
    }
    finally{finishing=false;closeButtons(false);}
  }
  function closeList(){
    close.querySelector("ul").innerHTML=[...drafts.values()].map(d=>
      `<li>${e(d.base.name)} · ${e(d.base.file)} · ${state(d)}
        <button data-copy="${e(d.base.id)}">초안 복사</button>
        <button data-discard="${e(d.base.id)}">이 초안 버리기</button></li>`).join("");
    closeButtons(writing);
  }
  close.querySelector("ul").onclick=ev=>{
    const d=drafts.get(ev.target.dataset.copy);
    if(d)void copy(d);
    const id=ev.target.dataset.discard;
    if(!writing && !finishing && drafts.delete(id)){
      forget(id);
      protect();
      redisplay();
      closeList();
    }
  };
  window.addEventListener("finish-body-edit",ev=>{
    if(closing)return;
    closing=ev.detail || "reader";
    if(!hasChanges() && !writing)return void finish(true);
    closeList();
    close.querySelector("p").textContent="";
    close.showModal();
  });
  close.oncancel=ev=>{ev.preventDefault();void finish(false);};
  $("#keep-editing").onclick=()=>finish(false);
  $("#discard-close").onclick=()=>{
    if(writing || finishing)return;
    for(const id of drafts.keys())forget(id);
    drafts.clear();
    redisplay();
    void finish(true);
  };
  $("#save-close").onclick=async()=>{
    closeButtons(true);
    for(const id of [...drafts.keys()]){
      if(!await save(id)){
        const d=drafts.get(id);
        close.querySelector("p").textContent=[state(d),d?.error || d?.missing || "계속 편집에서 문서를 확인하세요."].join(" · ");
        closeList();
        return;
      }
    }
    await finish(true);
  };
  // Arm the native close guard before exposing a writable view or applying
  // a task checkbox from reading mode, including the first edit of a tab.
  async function begin(action){
    if(blocked() || closing)return;
    arming=true;
    try{
      if(await protect(true) && !closing)action();
    }finally{
      arming=false;
      protect();
    }
  }
  const commands=[
    ["reader.edit",edit,"열람·편집 전환",()=>{
      if(!editing)return begin(()=>{editing=true;redraw();});
      editing=false;
      redraw();
      protect();
    }],
    ["reader.save",$("#body-save"),"본문 저장",()=>save(selected().id)],
  ];
  for(const [id,button,title,run] of commands){
    shortcuts.commands.register({id,title,run,allowInInput:key=>key.includes("+") && !!document.activeElement?.closest(".cm-content"),
      enabled:ctx=>!!selected() && !ctx.searchPreview && !ctx.menuOpen && !ctx.dialogOpen && !blocked() && !navigating() && !button.disabled});
    button.onclick=()=>shortcuts.commands.run(id);
  }
  return {history,bind,blocked,hasChanges,dirty,input,tools,visible,missing,begin,
    status:id=>state(drafts.get(id)),editing:()=>editing,epoch:()=>epoch,
    refreshing:()=>refreshPending};
}
