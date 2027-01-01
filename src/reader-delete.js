import { $, shortcuts } from "./common.js";
import { invoke } from "./project.js";
import { articleParts } from "./reader-history.js";

// A confirmation applies only to the version and file shown in the dialog.
// The native token also binds every affected owner to the same operation.
export function installReaderDelete({current,parts,selected,editor,navigation,display,focus,blocked,lockSource}){
  const dialog=$("#reader-delete-dialog"),cancel=$("#reader-delete-cancel"),confirm=$("#reader-delete-confirm");
  const error=$("#reader-note-error");
  const changed="문서가 변경되었습니다. 삭제할 문서를 다시 확인하세요.";
  let request;

  function available(ctx){
    const part=selected(),el=document.activeElement;
    if(!ctx.detailView || ctx.inputFocused || ctx.dialogOpen || ctx.searchOpen || ctx.menuOpen ||
      blocked() || !part?.contentVersion || part.error || part.conflict || part.recovery ||
      editor.hasProblem() || document.getSelection()?.isCollapsed===false)return false;
    return el?.matches(".doc-tab[aria-selected=true]") ||
      !editor.editing() && (el===document.body || el?.matches(".reading,.markdown-host"));
  }
  function matches(task,part,allowSave=false){
    return part?.id===task.args.id && part.kind===task.kind && !part.error && !part.conflict &&
      part.name===task.title && part.file===task.file && part.body===task.body &&
      (allowSave || part.contentVersion===task.args.version);
  }
  function fresh(task,data){
    return request===task && data?.project===task.args.project && data.doc?.id===task.args.rootId &&
      data.doc.kind===task.ownerKind && data.revision>=current().revision;
  }
  function release(task,restore=true){
    if(request!==task)return;
    request=null;
    if(dialog.open)dialog.close();
    dialog.removeAttribute("aria-busy");
    const guard=editor.updateNoteState();
    if(restore){
      const tab=task.tab && $(".doc-tab[aria-selected=true]");
      if(tab)tab.focus({preventScroll:true});
      else if(!selected())$("#reader-note-add").focus({preventScroll:true});
      else focus();
    }
    return guard;
  }
  function dismiss(restore=true){
    if(request && !request.sent)release(request,restore);
  }
  function show(task,plan){
    const inline=task.kind!=="note";
    if(!plan?.token || plan.id!==task.args.id || plan.file!==task.file || plan.title!==task.title ||
       plan.kind!==(inline?"inline":"note") || !Array.isArray(plan.owners))throw Error(changed);
    if(!plan.canDelete)throw Error("연결된 세부 문서를 확인하세요. 이 문서를 삭제할 수 없습니다.");
    const others=plan.owners.filter(owner=>owner.id!==task.args.rootId);
    $("#reader-delete-heading").textContent=inline?"본문을 삭제할까요?":"세부 문서를 삭제할까요?";
    $("#reader-delete-title").textContent=plan.title;
    $("#reader-delete-file").textContent=plan.file;
    $("#reader-delete-owners").textContent=others.length ?
      "연결된 곳 · "+plan.owners.map(owner=>owner.name).join(", "):"";
    $("#reader-delete-message").textContent=[
      inline?"본문만 삭제합니다. 노드와 명제의 원문은 유지됩니다.":"이 문서의 Markdown 파일을 삭제합니다.",
      others.length && "다른 곳에는 삭제됨으로 표시됩니다.",
      plan.verify && "연결 정보가 바뀌므로 다시 검증해야 합니다.",
    ].filter(Boolean).join(" ");
    confirm.textContent=inline?"본문 삭제":"삭제";
    cancel.disabled=confirm.disabled=false;
    task.token=plan.token;
    dialog.showModal();
    cancel.focus({preventScroll:true});
  }
  async function prepare(){
    const data=current(),part=selected();
    const task=request={
      args:{project:data.project,rootId:data.doc.id,id:part.id,version:part.contentVersion},
      kind:part.kind,ownerKind:data.doc.kind,title:part.name,file:part.file,body:editor.visible(part).body,
      tab:document.activeElement?.matches(".doc-tab"),dirty:editor.dirty(part.id),
    };
    error.textContent="";
    try{
      const saved=await editor.savePending();
      if(request!==task)return;
      if(!saved)throw Error("자동 저장 상태를 확인한 뒤 다시 시도하세요.");
      if(!fresh(task,current()) || !matches(task,selected(),task.dirty))throw Error(changed);
      task.args.version=selected().contentVersion;
      const plan=await invoke("preview_article_delete",task.args);
      if(request!==task)return;
      if(editor.hasChanges() || !fresh(task,current()) || !matches(task,selected()))throw Error(changed);
      show(task,plan);
    }catch(reason){
      if(request!==task)return;
      error.textContent=reason?.message || String(reason);
      release(task);
    }
  }
  function missing(task,data){
    if(!fresh(task,data))return false;
    if(task.kind!=="note")return typeof data.body==="string" && !data.body.trim();
    return task.args.id!==task.args.rootId &&
      !data.extras.some(p=>p.id===task.args.id && p.error!=="삭제됨");
  }
  function removed(task,data){
    const {id}=task.args;
    const list=parts(),index=list.findIndex(p=>p.id===id);
    const remaining=new Set(articleParts(data).filter(p=>!p.error && !p.conflict).map(p=>p.id));
    const next=[...list.slice(index+1),...list.slice(0,index).reverse()].find(p=>remaining.has(p.id));
    editor.removed(id);
    navigation.removed(id,task.kind!=="note",next?.id);
    display(data,{id:next?.id});
  }
  async function apply(task){
    try{
      const before=await invoke("read_article",{revision:0});
      if(!fresh(task,before) || !matches(task,selected()) || editor.hasChanges() ||
         !matches(task,articleParts(before).find(p=>p.id===task.args.id)))throw Error(changed);
      const result=await invoke("delete_article_note",{...task.args,token:task.token,action:"delete"});
      const standalone=task.kind==="note" && task.args.id===task.args.rootId;
      if(request!==task || !matches(task,selected()) || !result?.changeId || result.id!==task.args.id ||
         result.closed!==standalone)throw Error(changed);
      if(standalone){
        editor.removed(task.args.id);
        await release(task,false);
        if(!task.closing)await invoke("caption_action",{action:"close"}).catch(reason=>lockSource("삭제됨 · "+reason));
      }else{
        const after=result.detail || await invoke("read_article",{revision:0});
        if(!missing(task,after))throw Error(changed);
        removed(task,after);
        release(task);
      }
      return true;
    }catch(reason){
      if(request!==task)return false;
      // A rejected reply may follow a successful publication. Read back
      // once and never replay a destructive request to discover its result.
      const latest=await invoke("read_article",{revision:0}).catch(()=>null);
      if(fresh(task,latest))display(latest);
      error.textContent=reason?.message || String(reason);
      release(task);
      return false;
    }
  }
  cancel.onclick=()=>dismiss();
  dialog.oncancel=ev=>{ev.preventDefault();dismiss();};
  confirm.onclick=()=>{
    const task=request;
    if(!dialog.open || !task?.token || task.sent)return;
    task.sent=true;
    cancel.disabled=confirm.disabled=true;
    dialog.setAttribute("aria-busy","true");
    confirm.textContent="삭제 중…";
    task.pending=apply(task);
  };
  document.addEventListener("keydown",ev=>{
    if(!request || ev.key!=="Escape" || shortcuts.widgetBlocked(ev))return;
    ev.preventDefault();
    if(!ev.repeat)dismiss();
  },true);
  function interrupt(){
    if(request && !dialog.open)dismiss(false);
  }
  // A click elsewhere during the preview request supersedes it.
  document.addEventListener("pointerdown",interrupt,true);
  shortcuts.commands.register({id:"reader.deleteNote",title:"현재 세부 문서 삭제",enabled:available,run:prepare});
  return {
    active:()=>!!request,writing:()=>!!request?.sent,interrupt,
    finish(){
      if(!request?.sent){dismiss(false);return true;}
      request.closing=true;
      return request.pending;
    },
  };
}
