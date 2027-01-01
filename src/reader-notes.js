import { $, $$, shortcuts } from "./common.js";
import { invoke } from "./project.js";

export const noteTitle=part=>part?.name;
const sourceVersion=(create,data,part)=>create ? data.rootVersion ?? data.contentVersion : part.contentVersion;

function suggestedName(data,parts){
  const used=new Set([...parts.map(noteTitle),...(data.documents || []).map(d=>d.name)]);
  let name="새 문서";
  for(let i=2;used.has(name);i++)name="새 문서 "+i;
  return name;
}

// A rejected IPC can mean the reply was lost after publication. The owner
// version may be unchanged, so never retry a create to find out.
function confirmedId(before,detail,{create,id,rootId,name},receipt){
  const inline=id===rootId && before.doc.kind!=="note";
  if(create || inline){
    // A title is never proof of creation. Only a verified former inline
    // source has a second way to identify its file after a lost reply.
    const next=receipt || (!create && detail.doc.legacyNoteId);
    if(!next || next===rootId || before.extras.some(x=>x.id===next))return;
    const note=detail.extras.find(x=>x.id===next && !x.error && !x.conflict && x.title===name);
    if(!create && (detail.body?.trim() || note?.body!==before.body ||
      detail.doc.legacyNoteId && detail.doc.legacyNoteId!==next))return;
    return note?.id;
  }
  if(receipt && receipt!==id)return;
  if(id!==rootId)return detail.extras.find(x=>x.id===id && !x.error && !x.conflict && x.title===name)?.id;
  if(detail.doc.kind==="note" && detail.doc.name===name)return id;
}

export function installReaderNotes({current,parts,selected,editor,navigation,display,paintTabs,revealTab,focus,notify,blocked}){
  const error=$("#reader-note-error");
  const activeTab=()=>$("#document-tabs .doc-tab[aria-selected=true]");
  let request;

  function sameTarget(task){
    const data=current(),part=selected();
    return request===task && data?.project===task.project && data.doc.id===task.rootId &&
      part?.id===task.id && noteTitle(part)===task.title &&
      (task.create || !part?.error && !part?.conflict) &&
      (task.saving || sourceVersion(task.create,data,part)===task.version);
  }
  function end(task,restore,detail){
    request=null;
    if(task.create)$(".reading").inert=false;
    if(task.input){
      task.input.onblur=null;
      task.input.remove();
    }
    if(detail)display(detail);
    else paintTabs();
    editor.updateNoteState();
    if(!restore)return;
    const origin=task.origin;
    if(origin?.matches(".doc-tab"))activeTab()?.focus({preventScroll:true});
    else if(origin?.isConnected && !origin.matches("body,.cm-content"))origin.focus({preventScroll:true});
    else focus();
  }
  function refresh(){
    if(!request)return;
    // A body write can detach legacy Markdown or remove this tab from
    // the latest snapshot. Never attach the name input to the fallback tab.
    if(!sameTarget(request)){
      error.textContent="문서가 변경되었습니다. 최신 문서를 확인하세요.";
      end(request,false);
    }else if(request.saving && !editor.dirty(request.create?request.rootId:request.id)){
      request.saving=false;
      request.version=sourceVersion(request.create,current(),selected());
    }
  }
  function showError(task,message){
    error.textContent=message;
    task.next=null;
    task.pending=null;
    if(task.input){
      task.input.readOnly=false;
      task.input.focus({preventScroll:true});
    }else end(task,true);
    return false;
  }
  function complete(task,restore,detail){
    end(task,restore && !task.next && !task.create,detail);
    if(task.next){
      const {id,newWindow}=task.next;
      const target=$$("#document-tabs .doc-tab").find(tab=>tab.dataset.id===id);
      if(target)navigation.activate(target,newWindow);
      else notify("이동할 문서를 확인할 수 없습니다.");
    }
    return true;
  }
  async function save(task,name,restore){
    try{
      const saved=await editor.savePending();
      if(task!==request)return false;
      if(!saved)return showError(task,"자동 저장 상태를 확인한 뒤 다시 시도하세요.");
      if(!sameTarget(task)){
        refresh();
        return false;
      }
      const {project,rootId,create}=task,before=current();
      if(!create && name===task.title)return complete(task,restore);
      const id=create?rootId:task.id;
      const version=sourceVersion(create,before,selected());
      const args={project,rootId,id,version,name,create};
      task.sent=true;
      const result=await invoke("edit_article_note",args).catch(e=>({error:e?.message || String(e)}));
      const detail=result?.detail || await invoke("read_article",{revision:0}).catch(()=>null);
      if(task!==request)return false;
      const fresh=sameTarget(task) && detail?.project===project && detail.doc?.id===rootId &&
        detail.revision>=current().revision;
      const confirmed=fresh && confirmedId(before,detail,args,result?.id);
      if(!confirmed){
        end(task,restore,fresh?detail:null);
        error.textContent=[result?.error,"변경 여부를 확인하지 못했습니다. 문서 목록을 확인하세요."].filter(Boolean).join(" ");
        return false;
      }
      if(!create && result?.id===confirmed && result.detail)editor.confirmRename(args,detail,confirmed);
      complete(task,restore,detail);
      if(create && navigation.tab(confirmed,{locate:task.id==null})){
        if(editor.editing())focus();
        else await shortcuts.commands.run("reader.edit");
      }
      if(result?.error)notify("최신 문서에서 변경을 확인했습니다.");
      return true;
    }catch(reason){
      const message=reason?.message || String(reason);
      if(task===request && !task.sent)return showError(task,message);
      if(task===request)end(task,restore);
      error.textContent=message;
      return false;
    }
  }
  function commit(restore=false){
    const task=request;
    if(!task || task.composing)return false;
    if(task.pending)return task.pending;
    const name=task.create?suggestedName(current(),parts()):task.input.value.trim();
    if(!name || [...name].length>120)return showError(task,"문서 이름을 1~120자로 입력하세요.");
    error.textContent="";
    // Even a no-op rename would detach legacy inline Markdown on disk.
    if(!task.create && (name===task.title || name===task.originalTitle))return complete(task,restore);
    if(task.input)task.input.readOnly=true;
    return task.pending=save(task,name,restore);
  }
  function open(create,origin=document.activeElement){
    const data=current(),part=selected();
    error.textContent="";
    const task=request={create,project:data.project,rootId:data.doc.id,id:part?.id,title:noteTitle(part),
      version:sourceVersion(create,data,part),saving:editor.dirty(create?data.doc.id:part.id),origin};
    revealTab();
    if(create){
      // The old editor must not receive text intended for the new note.
      (activeTab() || $("#reader-note-add")).focus({preventScroll:true});
      $(".reading").inert=true;
      return commit(true);
    }
    editor.updateNoteState();
    const input=task.input=document.createElement("input");
    input.id="reader-note-name";
    input.setAttribute("aria-label","문서 이름");
    input.setAttribute("aria-describedby","reader-note-error");
    input.autocomplete="off";
    input.spellcheck=false;
    input.value=task.title;
    input.oninput=()=>{error.textContent="";};
    input.addEventListener("compositionstart",()=>{task.composing=true;});
    input.addEventListener("compositionend",()=>{
      task.composing=false;
      if(task.blurred)queueMicrotask(()=>{if(request===task && task.blurred)void commit();});
    });
    input.onfocus=()=>{task.blurred=false;};
    input.onblur=()=>{
      task.blurred=true;
      if(!task.composing)void commit();
    };
    input.onkeydown=event=>{
      if(!["Escape","Enter"].includes(event.key))return;
      event.stopPropagation();
      if(task.composing || shortcuts.widgetBlocked(event))return;
      event.preventDefault();
      if(event.repeat || task.sent)return;
      if(event.key==="Enter")void commit(true);
      else{
        error.textContent="";
        end(task,true);
      }
    };
    activeTab().after(input);
    input.focus({preventScroll:true});
    input.select();
  }

  const available=(create=false)=>!blocked() && !!current() && (create
    ? !!sourceVersion(true,current())
    : !!selected()?.contentVersion && !selected().error && !selected().conflict);
  function tabClick(tab,event){
    const id=tab.dataset.id;
    if(request){
      if(request.input && (id!==request.id || event.ctrlKey)){
        request.next={id,newWindow:event.ctrlKey};
        if(request.composing)request.input.blur();
        else void commit();
      }
      return true;
    }
    if(event.button || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
       !event.target.closest(".doc-tab span") || id!==selected()?.id || !available())return false;
    open(false,tab);
    return true;
  }
  for(const [id,title,create] of [["reader.newNote","새 세부 문서",true],["reader.renameNote","세부 문서 이름 변경",false]]){
    shortcuts.commands.register({id,title,
      enabled:ctx=>ctx.detailView && !ctx.dialogOpen && available(create),
      allowInInput:key=>(key==="f2" || key.includes("+")) && !!document.activeElement?.closest(".cm-content"),
      run:()=>open(create),
    });
  }
  function migrate(from,next){
    if(!request?.saving || request.id!==from)return;
    request.id=next.id;
    request.originalTitle=request.title;
    request.title=next.name;
  }
  return {active:()=>!!request,writing:()=>!!request?.sent,renaming:()=>!!request?.input,commit,refresh,tabClick,migrate};
}
