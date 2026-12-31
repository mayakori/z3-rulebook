import { $, $$, shortcuts } from "./common.js";
import { invoke } from "./project.js";

// An attached first tab keeps the owner's logical ID for visits and saves.
export const noteTitle=part=>part.primaryNote?.name || (part.kind==="note" ? part.name : "기본 설명");

function suggestedName(data,parts){
  const used=new Set([...parts.map(noteTitle),...(data.documents || []).map(d=>d.name)]);
  let name="새 문서";
  for(let i=2;used.has(name);i++)name="새 문서 "+i;
  return name;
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
      part?.id===request.id && !part.error && noteTitle(part)===request.title &&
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
      if(!saved)throw "자동 저장 상태를 확인한 뒤 다시 시도하세요.";
      if(!sameTarget(request))throw "문서가 변경되었습니다. 취소한 뒤 다시 확인하세요.";
      const {project,rootId,create}=request;
      const id=create?rootId:request.id;
      const version=create?(current().rootVersion ?? current().contentVersion):selected().contentVersion;
      cancel.disabled=true;
      const result=await invoke("edit_article_note",{project,rootId,id,version,name,create});
      // A successful write can lack a refreshed snapshot. Retry only the read.
      const detail=result?.detail || await invoke("read_article",{revision:0}).catch(()=>null);
      const valid=sameTarget(request) && detail?.project===project && detail.doc?.id===rootId &&
        detail.revision>=current().revision && (create ? detail.extras.some(x=>x.id===result?.id && !x.error) : result?.id===id);
      close();
      if(!valid)return notify("문서 변경 결과를 확인하려면 최신 원본을 다시 열어 주세요.");
      display(detail);
      if(create && navigation.tab(result.id) && !editor.editing())await shortcuts.commands.run("reader.edit");
    }catch(reason){
      if(request!==prompt)return notify(String(reason));
      error.textContent=String(reason);
      submit.disabled=cancel.disabled=input.readOnly=false;
      input.focus();
    }
  }
  input.oncompositionstart=()=>{composing=true;};
  input.oncompositionend=()=>{composing=false;};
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
