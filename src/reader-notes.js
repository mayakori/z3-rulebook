import { $, $$, shortcuts } from "./common.js";
import { invoke } from "./project.js";

// An attached first tab keeps the owner's logical ID for visits and saves.
export const noteTitle=part=>part.primaryNote?.name || (part.kind==="note" ? part.name : "기본 설명");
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
  if(create){
    // The title alone may belong to a concurrent creator in another window.
    if(!receipt || before.extras.some(x=>x.id===receipt))return;
    return detail.extras.find(x=>x.id===receipt && !x.error && x.title===name)?.id;
  }
  if(receipt && receipt!==id)return;
  if(id!==rootId)return detail.extras.find(x=>x.id===id && !x.error && x.title===name)?.id;
  const note=detail.doc.kind==="note" ? detail.doc : detail.primaryNote;
  if(note?.name===name && (!before.primaryNote || before.primaryNote.id===note.id))return id;
}

export function installReaderNotes({current,parts,selected,editor,navigation,display,focus,notify,blocked}){
  const dialog=$("#reader-note-dialog"),input=$("#reader-note-name"),error=$("#reader-note-error");
  const cancel=$("#reader-note-cancel"),submit=$("#reader-note-submit");
  let prompt,composing=false;

  function open(create){
    const data=current(),part=selected(),title=noteTitle(part);
    // Like the workspace dialogs, leave the native caption controls usable.
    const siblings=$$(".rg-window > :not(.titlebar,dialog),.titlebar > header,.titlebar > #command-palette")
      .filter(el=>!el.inert);
    prompt={create,project:data.project,rootId:data.doc.id,id:part.id,title,
      version:sourceVersion(create,data,part),saving:editor.dirty(create?data.doc.id:part.id),
      primary:part.primaryNote?.id,origin:document.activeElement,siblings};
    $("#reader-note-title").textContent=create?"새 세부 문서":"세부 문서 이름 변경";
    submit.textContent=create?"만들기":"변경";
    input.value=create?suggestedName(data,parts()):title;
    error.textContent="";
    composing=submit.disabled=cancel.disabled=input.readOnly=false;
    for(const el of siblings)el.inert=true;
    if(window.__RULEGRAPH_CAPTION__)dialog.show();
    else dialog.showModal();
    input.focus();
    input.select();
  }
  function close(){
    const {origin,siblings}=prompt;
    prompt=null;
    dialog.close();
    for(const el of siblings)el.inert=false;
    if(origin?.isConnected)origin.focus({preventScroll:true});
    else focus();
  }
  function dismiss(){
    if(prompt && !cancel.disabled && !composing)close();
  }
  function sameTarget(request){
    const data=current(),part=selected();
    return request===prompt && data?.project===request.project && data.doc.id===request.rootId &&
      part?.id===request.id && !part.error && !part.conflict && noteTitle(part)===request.title &&
      (request.saving || sourceVersion(request.create,data,part)===request.version) &&
      (!request.primary || request.primary===part.primaryNote?.id);
  }
  async function apply(){
    if(!prompt || composing || submit.disabled)return;
    const request=prompt,name=input.value.trim();
    if(!name || [...name].length>120){
      error.textContent="문서 이름을 1~120자로 입력하세요.";
      input.focus();
      return;
    }
    error.textContent="";
    submit.disabled=input.readOnly=true;
    try{
      // A flush may replace the selected part or detach its body. Resolve the
      // version afterwards, but never transfer this prompt to another tab.
      const saved=await editor.savePending();
      if(prompt!==request)return;
      if(!saved)throw Error("자동 저장 상태를 확인한 뒤 다시 시도하세요.");
      if(!sameTarget(request))throw Error("문서가 변경되었습니다. 취소한 뒤 다시 확인하세요.");
      const {project,rootId,create}=request,before=current();
      const id=create?rootId:request.id;
      const version=sourceVersion(create,before,selected());
      const args={project,rootId,id,version,name,create};
      cancel.disabled=true;
      const result=await invoke("edit_article_note",args).catch(e=>({error:e?.message || String(e)}));
      const detail=result?.detail || await invoke("read_article",{revision:0}).catch(()=>null);
      const fresh=sameTarget(request) && detail?.project===project && detail.doc?.id===rootId &&
        detail.revision>=current().revision;
      const confirmed=fresh && confirmedId(before,detail,args,result?.id);
      if(!confirmed){
        if(fresh)display(detail);
        cancel.disabled=false;
        error.textContent=[result?.error,"변경 여부를 확인하지 못했습니다. 취소한 뒤 문서 목록을 확인하세요."].filter(Boolean).join(" ");
        return;
      }
      close();
      display(detail);
      if(create && navigation.tab(confirmed) && !editor.editing())await shortcuts.commands.run("reader.edit");
      if(result?.error)notify("최신 문서에서 변경을 확인했습니다.");
    }catch(reason){
      if(request!==prompt)return notify(String(reason));
      error.textContent=reason?.message || String(reason);
      if(!cancel.disabled)submit.disabled=input.readOnly=false;
      cancel.disabled=false;
      input.focus();
    }
  }
  input.addEventListener("compositionstart",()=>{composing=true;});
  input.addEventListener("compositionend",()=>{composing=false;});
  input.oninput=()=>{error.textContent="";};
  cancel.onclick=dismiss;
  submit.onclick=apply;
  dialog.oncancel=event=>{event.preventDefault();dismiss();};
  window.addEventListener("keydown",event=>{
    if(!prompt || composing || shortcuts.widgetBlocked(event))return;
    if(event.key==="Escape"){event.preventDefault();dismiss();}
    else if(event.key==="Enter" && event.target===input){
      event.preventDefault();
      if(!event.repeat)void apply();
    }
  });
  for(const [id,title,create] of [["reader.newNote","새 세부 문서",true],["reader.renameNote","세부 문서 이름 변경",false]]){
    shortcuts.commands.register({id,title,
      enabled:ctx=>ctx.detailView && !ctx.searchOpen && !ctx.menuOpen && !ctx.dialogOpen && !blocked() &&
        !!selected()?.contentVersion && !selected().error && !selected().conflict,
      allowInInput:key=>(key==="f2" || key.includes("+")) && !!document.activeElement?.closest(".cm-content"),
      run:()=>open(create),
    });
  }
}
