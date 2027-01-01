import { $, ic, shortcuts } from "./common.js";
import { invoke } from "./project.js";
import { workHistory } from "./work-history.js";

export function articleParts(data){
  const {doc,project,documents,body,bodyStart,contentVersion,runs}=data;
  const parts=data.extras.map(item=>({...item,kind:"note",name:item.title,project,documents}));
  // A standalone note is a document even when empty. A definition only
  // contributes a tab while it still contains legacy inline Markdown.
  if(doc.kind==="note" || body?.trim())
    parts.unshift({...doc,project,documents,body,bodyStart,contentVersion,runs});
  return parts;
}

// Draft identity is independent of the claim hosting a tab. Files and
// versions always come from a successful native read, never from a label.
export function installReaderHistory({current,selected,display,redisplay,redraw,paintTabs,navigating,composing,unavailable,notify,forget,confirmBody,migrate,noteActive,noteWriting,finishNote}){
  const drafts=new Map();
  const edit=$("#body-edit"),message=$("#body-message"),retry=$("#body-retry"),compare=$("#reader-conflict");
  let project,editing=false,epoch=0,registered,registration=Promise.resolve(true);
  let timer,writer,closing=false,refreshPending=false,arming=false;
  const history=workHistory({
    controls:true,commands:shortcuts.commands,
    allowed:ctx=>ctx.detailView && !ctx.searchPreview && !!current() && !writer && !closing && !noteActive() && !navigating() && !refreshPending,
  });
  const blocked=()=>history.busy() || closing || arming || noteActive();
  const dirty=id=>drafts.has(id);
  const hasChanges=()=>!!drafts.size;
  const visible=part=>{
    const draft=drafts.get(part.id);
    return draft?{...draft.base,body:draft.text,documents:part.documents}:part;
  };
  function register(next,reset=false){
    registered=next;
    registration=registration.then(()=>invoke("set_article_editing",{editing:next,...(reset && {reset})})).then(()=>true,error=>{
      if(registered===next)registered=undefined;
      notify("편집 상태 등록 실패 · "+error);
      return false;
    });
    return registration;
  }
  function protect(next=hasChanges() || editing || noteActive()){
    return next===registered ? registration : register(next);
  }
  // Reloading replaces the JS editor, but the native window survives with
  // its prior guard and possibly an unanswered close request.
  register(false,true);
  function state(d){
    if(!d)return "";
    if(d.missing)return "원본 확인 불가";
    if(d.latest)return "원본 변경";
    if(d.pending)return "갱신 대기";
    if(d.error)return "자동 저장 실패";
    return "자동 저장 중";
  }
  const problem=d=>d && (d.missing || d.latest || d.pending || d.error);
  function tools(){
    const part=selected();
    const local=drafts.get(part?.id);
    const label=editing?"열람":"편집";
    edit.innerHTML=ic(editing?"bookOpen":"pencil");
    edit.setAttribute("aria-pressed",String(editing));
    edit.setAttribute("aria-label",label);
    edit.title=label+" 모드로 전환 · "+(shortcuts.localKeys("reader.edit")[0] || "본문 편집");
    edit.disabled=!part || unavailable() || !!part.error || !!part.conflict || typeof visible(part).body!=="string";
    // A failed document can belong to a previously visited root. Keep its
    // recovery actions reachable even when that root is no longer available.
    const d=problem(local)?local:[...drafts.values()].find(problem);
    $("#copy-draft").hidden=$("#body-compare").hidden=!d;
    $("#body-compare").disabled=!!d?.saving || closing;
    retry.hidden=!d || !!(d.latest || d.missing);
    retry.disabled=!!d?.saving || closing;
    retry.textContent=d?.pending?"다시 읽기":"다시 시도";
    $("#copy-draft").onclick=()=>copy(d);
    $("#body-compare").onclick=()=>compareDraft(d);
    retry.onclick=()=>flush(d);
    const cause=d?.missing || d?.error || (d?.latest && d.base.file);
    message.title=message.textContent=d ? [d!==local && d.base.name,state(d),cause].filter(Boolean).join(" · ")
      : local ? state(local) : refreshPending ? "저장됨 · 원본 갱신 대기" : "";
    paintTabs();
    history.refresh();
  }
  function input(part,text,host=current().doc.id){
    let draft=drafts.get(part.id);
    if(!draft){
      draft={base:part,host};
      drafts.set(part.id,draft);
    }
    draft.text=text;
    draft.error=null;
    // Reverting to the old text while a save is in flight is a new edit.
    if(text===draft.base.body && !draft.pending && !draft.saving && !draft.latest && !draft.missing)
      drafts.delete(part.id);
    protect();
    tools();
    schedule();
  }
  function reconcile(d,part){
    d.missing=d.latest=null;
    if(d.pending?.migratedId){
      // The owner, even if its text later reappears, is no longer the
      // destination of this write. Only the exact new file can confirm it.
      d.missing=d.base.file+" · 분리한 문서를 확인할 수 없습니다.";
      return;
    }
    if(!part?.contentVersion || part.error || part.kind!==d.base.kind){
      d.missing=d.base.file+" · "+(part?.error || "삭제 또는 ID 충돌");
      return;
    }
    if(d.pending){
      // A different note can have identical prose. Only the complete bytes
      // of the published file, including its identity, confirm this write.
      if(part.body===d.pending.text && part.contentVersion===d.pending.expectedVersion){
        d.base=part;
        d.error=null;
        if(d.text===part.body)drafts.delete(part.id);
      }else{
        // A second writer can revert the file to the original bytes while
        // publication is awaiting a read. Never treat that as permission to
        // write again without showing the two versions first.
        d.replaced=true;
      }
      d.pending=null;
    }
    // Once a conflict was observed even a return to the original bytes
    // requires the user's explicit review of this draft.
    if(part.contentVersion!==d.base.contentVersion)d.replaced=true;
    if(d.replaced)d.latest=part;
    else d.base=part;
  }
  function transfer(d,next){
    const from=d.base.id;
    drafts.delete(from);
    d.base=next;
    d.pending=d.error=d.missing=null;
    if(d.text!==next.body)drafts.set(next.id,d);
    migrate(from,next);
  }
  // A new ID comes from the write receipt. A matching name, order or
  // paragraph in a different file is not enough to rebind a live draft.
  function acceptMigration(d,next){
    const receipt=d.pending;
    if(!next || next.id!==receipt.migratedId || drafts.has(next.id) ||
       next.error || next.conflict || next.kind!=="note" || !next.contentVersion ||
       next.contentVersion!==receipt.expectedVersion || next.body!==receipt.text)return;
    transfer(d,next);
    return next;
  }
  function confirmMigration(data){
    const d=drafts.get(data.doc.id),moved=d?.pending?.migratedId;
    if(!moved || data.project!==project || data.body?.trim() ||
       data.doc.legacyNoteId && data.doc.legacyNoteId!==moved)return;
    return acceptMigration(d,articleParts(data).find(p=>p.id===moved));
  }
  async function confirmAway(d,data){
    // A queued save can run after a link rebound the window. Its detail
    // describes the destination, not the file published for the old owner.
    const id=d.pending.migratedId;
    const note=await invoke("article_embed",{project,id});
    const verified=acceptMigration(d,{...note,project,documents:data.documents});
    if(!verified)d.missing=d.base.file+" · 분리한 문서를 확인할 수 없습니다.";
  }
  function bind(data,editingId){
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
    // A refresh may select another tab to read. Never transfer a typing
    // session to that fallback, even if both notes have the same title.
    if(!parts.length || editingId && !parts.some(p=>p.id===editingId &&
       (p.recovery || !p.error && !p.conflict)))editing=false;
    protect();
    schedule();
    return parts;
  }
  function missing(error){
    for(const d of drafts.values()){
      if(d.host===current()?.doc.id || d.base.id===selected()?.id)
        d.missing=d.base.file+" · "+String(error);
    }
    tools();
  }
  function record(ticket,id){
    history.record({
      command:"본문 수정",articleId:id,
      async apply(redo){
        if(dirty(id) || [...drafts.values()].some(d=>d.pending?.migratedId===id))
          throw Error("자동 저장이 끝난 뒤 다시 시도하세요.");
        epoch++;
        const result=await invoke("travel_article_body",{project,ticket,redo});
        if(!result?.ticket || result.id && result.id!==id)throw Error("저장 결과 확인 필요");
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
  function refresh(data,saved){
    if(!composing() && data?.project===project && data.doc.id===current().doc.id && data.revision>=current().revision)
      display(data);
    else {
      // Acknowledged writes may lack a full snapshot. Subsequent edits and
      // undo must use the new base even before the reader can poll again.
      if(saved)confirmBody(saved);
      refreshPending=true;
    }
  }
  async function reread(d){
    const data=await invoke("read_article",{revision:0});
    if(!data || data.project!==project)throw Error("원본 확인 불가");
    const id=d.base.id;
    if(d.pending?.migratedId){
      if(data.doc.id!==id)await confirmAway(d,data);
    }else if(!articleParts(data).some(p=>p.id===id)){
      const part=await invoke("article_embed",{project,id});
      reconcile(d,part);
    }
    refresh(data);
  }
  async function save(d){
    const id=d.base.id;
    epoch++;
    d.saving=true;
    d.retry=false;
    tools();
    try{
      if(!await protect())throw Error("폴더와 문서 연결을 확인하세요.");
      if(d.pending)return await reread(d);
      const text=d.text;
      const result=await invoke("save_article_body",{project,id,version:d.base.contentVersion,body:text});
      if(!result?.ticket || result.id && result.id!==id)throw Error("저장 결과 확인 필요");
      if(result.migratedId){
        const moved=result.migratedId;
        if(typeof moved!=="string" || moved===id || id!==d.host || d.base.kind==="note" || result.id!==id)
          throw Error("분리한 문서 ID를 확인할 수 없습니다.");
        record(result.ticket,moved);
        d.pending={text,migratedId:moved,expectedVersion:result.contentVersion ?? result.expectedVersion};
        let data=result.detail;
        if(!data && result.contentVersion)data=await invoke("read_article",{revision:0}).catch(()=>null);
        if(data?.project===project && data.doc?.id===current().doc.id && data.revision>=current().revision){
          if(data.doc.id===id)refresh(data,confirmMigration(data));
          else{
            await confirmAway(d,data);
            refresh(data);
          }
        }else refreshPending=true;
        return;
      }
      record(result.ticket,id);
      const part=result.detail && articleParts(result.detail).find(p=>p.id===id);
      const version=result.contentVersion ?? part?.contentVersion;
      if(version){
        d.base={...d.base,body:text,contentVersion:version};
        if(d.text===text)drafts.delete(id);
      }else d.pending={text,expectedVersion:result.expectedVersion};
      refresh(result.detail,version && d.base);
    }catch(error){
      d.error=String(error);
      if(!d.pending && /원본|변경|삭제|충돌|다른 창/.test(d.error)){
        try{await reread(d);}catch(failure){d.missing=d.base.file+" · "+failure;}
      }
    }finally{
      d.saving=false;
      protect();
      tools();
    }
  }

  // Coalesce a short burst, without postponing publication indefinitely
  // while typing. Each next write uses the previous confirmed version.
  const ready=d=>!noteWriting() && !d.missing && !d.latest && !d.error && (!d.pending || d.retry);
  function schedule(){
    if(timer || closing || writer || ![...drafts.values()].some(ready))return;
    timer=setTimeout(()=>flush(),150);
  }
  async function drain(){
    while(!history.busy() && !navigating() && !composing()){
      const next=[...drafts.values()].find(ready);
      if(!next)return;
      await save(next);
    }
  }
  function flush(retryDraft){
    clearTimeout(timer);
    timer=null;
    if(retryDraft && !retryDraft.saving && !retryDraft.latest && !retryDraft.missing){
      retryDraft.error=null;
      retryDraft.retry=true;
    }
    // A no-op Ctrl+S on a conflict must leave same-turn focus reads enabled.
    if(writer || ![...drafts.values()].some(ready))return writer;
    writer=drain().finally(()=>{
      writer=null;
      schedule();
    });
    return writer;
  }
  async function copy(d){
    if(!d)return;
    try{await navigator.clipboard.writeText(d.text);notify("초안을 복사했습니다.");}
    catch{notify("클립보드에 복사할 수 없습니다.");}
  }
  function compareDraft(d){
    if(!d || d.saving || closing)return;
    const {latest,base}=d;
    const versions=compare.querySelectorAll("pre");
    versions[0].textContent=d.text;
    versions[1].textContent=latest?.body ?? d.missing ?? base.body;
    $("#compare-title").textContent=state(d);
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
      if(apply)input(latest,merged.value,d.host);
      protect();
      redisplay();
    };
    $("#compare-apply").onclick=()=>resolve(true);
    $("#compare-discard").onclick=()=>resolve(false);
    $("#compare-cancel").onclick=()=>compare.close();
    compare.showModal();
  }
  window.addEventListener("finish-body-edit",async ev=>{
    if(closing)return;
    closing=true;
    const action=ev.detail || "reader";
    let proceed=false;
    try{
      // A caption click may arrive before blur or while that same rename
      // is waiting for the final body save. Join it before releasing the guard.
      const noteSaved=!noteActive() || await finishNote();
      // A navigation can be waiting for this writer. Only the close path
      // waits for navigation, never the writer itself.
      const deadline=Date.now()+5500;
      while(hasChanges() && (navigating() || history.busy()) && Date.now()<deadline)
        await new Promise(resolve=>setTimeout(resolve,30));
      await flush();
      if(composing())notify("입력을 마친 뒤 다시 닫으세요.");
      else if(hasChanges() && (navigating() || history.busy()))notify("문서 작업이 끝난 뒤 다시 닫으세요.");
      if(noteSaved && !noteActive() && !hasChanges() && !composing() && !compare.open){
        if(editing){
          editing=false;
          redraw();
        }
        // A native prompt is evidence that the guard may still be armed,
        // even if a previous registration already reported a clean editor.
        if(!hasChanges())proceed=await register(false) && !hasChanges();
      }
    }catch(error){notify(String(error));}
    try{
      await invoke("finish_article_edit",{action,proceed});
    }catch(error){
      // A failed reply can leave the native request pending and block every
      // later close. Only cancel it, never retry an unconfirmed approval.
      try{await invoke("finish_article_edit",{action,proceed:false});}
      catch{/* The first reply may already have consumed this request. */}
      notify(String(error));
    }
    finally{
      closing=false;
      tools();
      schedule();
    }
  });
  // Arm the native close guard before exposing a writable view or applying
  // a task checkbox from reading mode, including the first edit of a tab.
  async function begin(action){
    if(blocked())return;
    arming=true;
    try{
      if(await protect(true) && !closing)action();
    }finally{
      arming=false;
      protect();
    }
  }
  const enabled=ctx=>!!selected() && !ctx.searchPreview && !ctx.menuOpen && !ctx.dialogOpen && !blocked() && !navigating();
  const allowInInput=key=>key.includes("+") && !!document.activeElement?.closest(".cm-content");
  shortcuts.commands.register({id:"reader.edit",title:"열람·편집 전환",allowInInput,
    enabled:ctx=>enabled(ctx) && !edit.disabled,
    run(){
      if(!editing)return begin(()=>{editing=true;redraw();});
      editing=false;
      redraw();
      protect();
    },
  });
  edit.onclick=()=>shortcuts.commands.run("reader.edit");
  shortcuts.commands.register({id:"reader.save",title:"자동 저장 바로 실행",allowInInput,enabled,
    run:()=>flush(drafts.get(selected().id)),
  });
  window.addEventListener("pagehide",()=>clearTimeout(timer),{once:true});
  return {history,bind,blocked,hasChanges,dirty,input,tools,visible,missing,begin,confirmMigration,
    hasProblem:()=>[...drafts.values()].some(problem),
    updateNoteState(){const guard=protect();schedule();return guard;},
    removed(id){
      editing=false;
      forget(id);
      history.discard(step=>step.articleId===id);
    },
    confirmRename({id,version},detail,confirmed){
      // Typing can resume in the body while the name is being published.
      // Only the receipt for our own rename can advance that draft's base.
      const d=drafts.get(id);
      if(d && (problem(d) || d.saving || d.base.contentVersion!==version))return;
      const next=articleParts(detail).find(p=>p.id===confirmed);
      if(!next?.contentVersion || next.error || next.conflict || d && next.body!==d.base.body)return;
      if(id!==confirmed && !drafts.has(confirmed)){
        if(d)transfer(d,next);
        else migrate(id,next);
      }else if(d && id===confirmed && next.kind===d.base.kind)d.base=next;
    },
    async savePending(){
      // A note command owns the guard, including when closing waits on it.
      const canSave=()=>noteActive() && !history.busy() && !arming && !navigating() && !composing();
      if(!canSave() || !await protect())return false;
      await flush();
      if(hasChanges() || !canSave())return false;
      if(refreshPending){
        // A body receipt can identify the new bytes without a complete
        // catalog. Read once and verify those bytes before renaming.
        const before=current(),target=selected(),stamp=epoch;
        const data=await invoke("read_article",{revision:0});
        if(!canSave() || current()!==before || selected()!==target || epoch!==stamp || hasChanges() ||
           data?.project!==before.project || data.doc?.id!==before.doc.id || data.revision<before.revision)return false;
        const next=target && articleParts(data).find(p=>p.id===target.id);
        if(target && (!next || next.error || next.conflict || next.kind!==target.kind ||
           next.contentVersion!==target.contentVersion || next.body!==target.body))
          throw Error("문서가 변경되었습니다. Esc로 취소하고 최신 문서를 확인하세요.");
        display(data);
      }
      return canSave() && !refreshPending && !hasChanges();
    },
    status:id=>state(drafts.get(id)),editing:()=>editing,epoch:()=>epoch,
    writing:()=>!!writer,beforeNavigate:()=>writer,refreshing:()=>refreshPending};
}
