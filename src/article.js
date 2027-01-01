import { $, $$, root, ic, e, shortcuts } from "./common.js";
import { invoke, registerArticleCommand } from "./project.js";
import { bindFolderZoom, waitForZoom } from "./app-zoom.js";
import { readerAppearance } from "./appearance.js";
import { installControl } from "./control.js";
import { installFavoriteReader } from "./favorite-reader.js";
import { installReaderNavigation } from "./reader-navigation.js";
import { installReaderHistory } from "./reader-history.js";
import { installPalette } from "./palette.js";
import { renderFacts } from "./reader-facts.js";
import { installReaderWidths } from "./reader-width.js";
import { installReaderMenu } from "./reader-menu.js";
import { readerPosition } from "./reader-position.js";
import { installReaderSearch } from "./reader-search.js";
import { installReaderNotes, noteTitle } from "./reader-notes.js";
import { mountEditor, refreshEditorSource, renderMarkdown, resolveAnchor, sourceOffset } from "./reader-markdown.js";
import { watchReaderTheme } from "./reader-theme.js";

const body=$("#body"),status=$("#article-state");
const bindAppearance=readerAppearance(shortcuts);
const states=new Map(),carets=new Map();
let current,project="",revision=0,parts=[],part,view,stopTheme,widths,busy=false,unavailable=false;
const selected=()=>part;
const visible=()=>part && editor.visible(part);
function notify(message){
  status.title=status.textContent=message;
  status.classList.add("notice");
}
function focus(){
  if(view)view.focus();
  else $(".reading")?.focus({preventScroll:true});
}
const position=readerPosition({part:visible,view:()=>view,active:()=>favorites.active()});
const editor=installReaderHistory({
  current:()=>current,selected,display,paintTabs,notify,
  noteActive:()=>notes.active(),noteWriting:()=>notes.writing(),finishNote:()=>notes.commit(),
  composing:()=>!!view?.compositionStarted,
  unavailable:()=>unavailable,
  confirmBody({id,body,contentVersion}){
    const target=parts.find(p=>p.id===id);
    if(!target)return;
    const patch={body,contentVersion,runs:[]};
    // Search indexes are keyed by the immutable source snapshot.
    const confirmed={...target,...patch};
    parts=parts.map(p=>p===target?confirmed:p);
    if(part===target)part=confirmed;
    if(mountedId===id)mountedVersion=contentVersion;
    if(current.doc.id===id)current={...current,...patch};
    else current={...current,extras:current.extras.map(x=>x.id===id?{...x,...patch}:x)};
  },
  redisplay:()=>display(current,undefined,unavailable),
  forget(id){states.delete(id);carets.delete(id);},
  redraw(){
    const page=position.capture();
    palette.close();
    mount(page);
    focus();
  },
  navigating:()=>navigation.pending() || favorites.requesting(),
});
const blocked=()=>editor.blocked() || favorites.requesting() || !!$("dialog[open]");
window.addEventListener("blur",()=>root.classList.add("window-blurred"));
window.addEventListener("focus",()=>root.classList.remove("window-blurred"));
const navigation=installReaderNavigation({
  current:()=>current,parts:()=>parts,selected,capture:position.capture,display,notify,blocked,focus,jump,
  beforeNavigate:editor.beforeNavigate,
  tabClick:(tab,event)=>notes.tabClick(tab,event),
  closeSearch:()=>palette.close({restore:true}),pendingRepair:()=>favorites.pendingRepair(),
  select(next,page){
    menu.close();
    part=next;
    mount(page);
  },
});
const favorites=installFavoriteReader(editor.history,()=>editor.blocked() || editor.writing() || navigation.pending() || unavailable,{
  view:()=>view,dirty:editor.dirty,selectTab:id=>navigation.tab(id,{locate:true}),revealPoint:position.reveal,
});
const menu=installReaderMenu({view:()=>view,activate:navigation.activate,notify});
const search=installReaderSearch({
  parts:()=>parts,selected,visible:editor.visible,navigation,position,
  focusBody(anchor){
    // Use the Markdown offset, including markup and UTF-16 characters
    // before the match. Reading mode only needs a caret for the next edit.
    if(view)view.dispatch({selection:{anchor},scrollIntoView:true});
    else{
      favorites.clear();
      carets.set(part.id,{anchor,version:visible().contentVersion});
    }
    focus();
    if(!view)position.clearSelection();
  },
});
const palette=installPalette({
  readerSearch:search,current:()=>({data:current}),menu,notify,
  blocked:()=>!revision || blocked() || navigation.pending(),
});
const notes=installReaderNotes({
  current:()=>current,parts:()=>parts,selected,editor,navigation,display,paintTabs,focus,notify,
  revealTab:()=>fitTabs(true),
  blocked:()=>blocked() || navigation.pending() || unavailable || !!view?.compositionStarted || palette.isOpen() || menu.visible(),
});

function setup(){
  body.innerHTML=`<aside class="facts" id="reader-facts" aria-label="문서 정보"></aside>
    <div id="reader-divider" role="separator" tabindex="0" aria-orientation="vertical"
      aria-controls="reader-facts" aria-label="검증 패널 폭"></div>
    <section class="documents">
      <div class="tab-bar">
        <button id="prev-tabs" aria-label="이전 탭 보기" hidden>${ic("left")}</button>
        <div id="document-tabs" role="tablist" aria-label="세부 문서" aria-keyshortcuts="Control+Tab Control+Shift+Tab"></div>
        <button id="next-tabs" aria-label="다음 탭 보기" hidden>${ic("right")}</button>
      </div>
      <div class="reading" id="reader-pane" tabindex="-1" role="tabpanel">
        <div class="reader-column"><p class="node-description" hidden></p><article class="markdown-host"></article></div>
      </div>
    </section>`;
  const rail=$("#document-tabs");
  // Live settings apply the new keymap after the appearance event.
  window.addEventListener("reader-appearance",()=>queueMicrotask(paintTabs));
  for(const [id,sign] of [["prev-tabs",-1],["next-tabs",1]])
    $("#"+id).onclick=()=>{rail.scrollLeft+=sign*rail.clientWidth*.8;fitTabs();};
  rail.onscroll=()=>fitTabs();
  // Keep the label mounted through click, even if a blur could finish
  // saving before the pointer is released on a different tab.
  rail.onmousedown=ev=>{
    if(notes.renaming() && ev.button===0 && ev.target.closest(".doc-tab"))ev.preventDefault();
  };
  rail.onkeydown=ev=>{
    if(ev.target.matches("input") || ev.ctrlKey || ev.altKey || ev.metaKey)return;
    const tabs=parts.filter(p=>!p.error || p.recovery);
    const i=tabs.indexOf(part);
    const targets={ArrowRight:(i+1)%tabs.length,ArrowLeft:(i+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1};
    if(!Object.hasOwn(targets,ev.key))return;
    ev.preventDefault();
    navigation.tab(tabs[targets[ev.key]].id);
    $("#document-tabs [aria-selected=true]")?.focus({preventScroll:true});
  };
  $(".reading").addEventListener("reader-theme-change",()=>{
    view?.requestMeasure();
    favorites.layout();
  });
  widths=installReaderWidths({preserve:position.preserve,notify,fitTabs});
}
function fitTabs(reveal=false){
  const rail=$("#document-tabs"),prev=$("#prev-tabs"),next=$("#next-tabs");
  const many=rail.scrollWidth>rail.parentElement.clientWidth+1;
  prev.hidden=next.hidden=!many;
  const active=rail.querySelector("[aria-selected=true]");
  if(reveal && many && active){
    const dx=active.getBoundingClientRect().left-rail.getBoundingClientRect().left;
    rail.scrollLeft+=Math.min(0,dx)+Math.max(0,dx+active.offsetWidth-rail.clientWidth);
  }
  prev.disabled=rail.scrollLeft<=0;
  next.disabled=rail.scrollLeft+rail.clientWidth>=rail.scrollWidth-1;
}
function paintTabs(){
  // Replacing this rail on a body autosave would blur the name input and
  // commit half a Korean syllable. Repaint once the label edit finishes.
  if(!part || notes.renaming())return;
  const rail=$("#document-tabs");
  const prior=rail.scrollLeft;
  const content=parts.map((p,i)=>{
    const name=noteTitle(p);
    const selected=p===part;
    const state=editor.status(p.id);
    const note=state || p.error;
    const key=navigation.tabShortcut(i);
    const hint=[p.file || p.name,key,"Ctrl+클릭으로 새 창에서 열기"].filter(Boolean).join(" · ");
    return `<div class="tab-slot" role="presentation"><button class="doc-tab" role="tab" data-id="${e(p.id)}" id="reader-tab-${i}"
      aria-selected="${selected}" aria-controls="reader-pane" tabindex="${selected?0:-1}"
      aria-label="${e([name,note].filter(Boolean).join(" · "))}" aria-haspopup="menu"
      ${key?`aria-keyshortcuts="${e(key.replace(/\bCtrl\b/i,"Control"))}"`:""} title="${e(hint)}">
      <span>${e(name)}</span>${state?'<i class="draft-dot"></i>':""}
      ${note && note!=="자동 저장 중"?`<small class="warn">${e(note)}</small>`:""}</button></div>`;
  }).join("");
  if(rail.dataset.content!==content){
    rail.innerHTML=content;
    rail.dataset.content=content;
    rail.scrollLeft=prior;
    $(".reading").setAttribute("aria-labelledby","reader-tab-"+parts.indexOf(part));
    fitTabs(true);
  }
}
let mountedId,mountedVersion;
function mount(page={}){
  position.cancel();
  if(view){
    if(states.has(mountedId))states.set(mountedId,view.state);
    if(view.state.selection.main.empty)
      carets.set(mountedId,{version:mountedVersion,anchor:view.state.selection.main.head});
    view.destroy();
    view=null;
  }
  if(!notes.renaming())position.clearSelection();
  const source=visible();
  mountedId=part.id;
  mountedVersion=source.contentVersion;
  const text=part.kind==="node" && part.intro?.description;
  $(".node-description").hidden=!text;
  $(".node-description").textContent=text || "";
  const host=$(".markdown-host");
  host.dataset.documentId=part.id;
  const editing=editor.editing() && !unavailable && !part.error && typeof source.body==="string";
  host.tabIndex=editing?-1:0;
  if(editing){
    const caret=page.active && sourceOffset(source,page.active.point);
    const selection=page.version===source.contentVersion ? page.selection : null;
    const saved=carets.get(part.id);
    const previous=saved?.version===source.contentVersion ? saved : undefined;
    view=mountEditor(source,host,{
      selection:selection || (caret!=null?{anchor:caret}:previous),state:states.get(part.id),
      onChange(text){
        states.set(part.id,view.state);
        editor.input(part,text);
        palette.suspend();
        favorites.clear();
      },
      onViewport:()=>requestAnimationFrame(()=>search.refresh()),
    });
  }else if(typeof source.body==="string")renderMarkdown(source,host);
  else host.textContent="원본을 확인할 수 없습니다.";
  for(const link of host.querySelectorAll("[data-doc-link]")){
    link.setAttribute("aria-haspopup","menu");
    link.title="클릭은 현재 창에서, Ctrl+클릭은 새 창에서 열기";
    if(current.documents?.some(doc=>doc.kind==="node" && doc.id===link.dataset.docLink))link.dataset.node="true";
  }
  editor.tools();
  favorites(current,source,page.active,page.repair);
  if(unavailable || part.error){
    $("#body-edit").disabled=true;
    for(const task of host.querySelectorAll("input[data-task]"))task.disabled=true;
    if(unavailable)favorites.invalidate();
  }
  widths(current);
  position.reset(page);
}
function jump(anchor){
  const offset=resolveAnchor(visible(),anchor);
  if(offset==null)return notify("연결된 구절을 확인할 수 없습니다.");
  position.reveal(offset);
}
function lockSource(error){
  const page=position.capture();
  unavailable=true;
  menu.close();
  palette.close();
  editor.missing(error);
  mount(page);
  $("#reader-verdict").hidden=true;
  notify("원본 확인 불가 · "+current.doc.file+" · "+String(error));
}
function display(data,page,locked=false){
  const sameProject=project===data.project;
  const same=sameProject && current?.doc.id===data.doc.id;
  if(!sameProject && editor.hasChanges()){
    return lockSource("폴더 변경 · 기존 창의 초안을 복사하거나 버리세요.");
  }
  const refresh=!page && same;
  const restoreFocus=refresh && !!document.activeElement?.closest(".reading");
  const previous=part;
  const editingText=view?.state.doc.toString();
  if(refresh)page={...position.capture(),id:part.id};
  if(!same || page?.root)palette.close();
  else palette.suspend();
  if(!refresh || !view)menu.close();
  if(!widths)setup();
  if(!sameProject){
    stopTheme?.();
    states.clear();
    carets.clear();
    stopTheme=watchReaderTheme($(".reading"),data.documentTheme);
  }
  current=data;
  unavailable=locked;
  bindFolderZoom(data.project,data.appZoom);
  if(!bindAppearance(data) && (!sameProject || Object.hasOwn(data,"keybindings")))shortcuts.applyKeybindings(data.keybindings);
  project=data.project;
  revision=data.revision;
  const {doc}=data;
  $("#document-title").textContent=$("#document-title").title=doc.name;
  document.title=doc.name+" — Rulegraph"+(window.__RULEGRAPH_DEV_SUFFIX__ || "");
  status.textContent=status.title=data.primaryNote?.file || doc.file;
  status.classList.remove("notice");
  renderFacts(data);
  parts=editor.bind(data);
  part=parts.find(x=>x.id===page?.id && (!x.error || x.recovery)) || parts[0];
  notes.refresh();
  if(locked){
    editor.missing("원본 확인 불가");
    $("#reader-verdict").hidden=true;
    notify("원본 확인 불가 · "+doc.file);
  }
  // A new source version for the text already in CodeMirror must not
  // replace its DOM, undo stack, IME session, caret or link completion.
  const keepEditor=refresh && view && !locked && !part.error && page.id===part.id &&
    previous.kind===part.kind && (part.kind==="note" || previous.name===part.name) &&
    previous.intro?.description===part.intro?.description &&
    editingText===visible().body;
  navigation.bind(data);
  palette.bind();
  if(keepEditor){
    const source=visible();
    refreshEditorSource(view,source);
    mountedVersion=page.version=source.contentVersion;
    editor.tools();
    favorites(current,source,page.active,page.repair);
    widths(current);
    position.reset(page);
  }else mount(part.id===page?.id?page:{});
  palette.refresh();
  if(restoreFocus && !keepEditor)focus();
  if(!page && data.fragment)jump(data.fragment);
}
body.addEventListener("change",ev=>{
  const box=ev.target;
  if(view || !part || unavailable || part.error || !box.matches("input[data-task]") || box.closest(".note-embed"))return;
  const text=visible().body,at=+box.dataset.task;
  if(!Number.isInteger(at) || at<=0 || at>=text.length)return;
  const length=String.fromCodePoint(text.codePointAt(at)).length;
  if(text[at-1]!=="[" || text[at+length]!=="]")return;
  const checked=box.checked;
  box.checked=!checked;
  void editor.begin(()=>{
    if(!box.isConnected || unavailable || part.error || text!==visible().body)return;
    const page=position.capture();
    editor.input(part,text.slice(0,at)+(checked?"x":" ")+text.slice(at+length));
    mount(page);
    palette.refresh();
  });
});
async function reload(){
  if(busy || navigation.pending() || blocked() || editor.writing() || view?.compositionStarted)return;
  const generation=navigation.generation(),epoch=editor.epoch(),snapshot=current;
  const changed=()=>current!==snapshot || generation!==navigation.generation() || epoch!==editor.epoch() || blocked() || editor.writing();
  busy=true;
  try{
    const data=await invoke("read_article",{revision:unavailable || editor.refreshing()?0:revision});
    if(data && !current){
      bindFolderZoom(data.project,data.appZoom);
      await waitForZoom();
    }
    if(data && !changed() && !view?.compositionStarted)display(data);
  }catch(err){
    if(changed())return;
    palette.close();
    if(current)lockSource(err);
    else body.textContent="원본 확인 불가 · "+String(err);
  }finally{busy=false;}
}
shortcuts.setContext(()=>({
  detailView:true,rulesView:false,dataFolderOpen:!!project,busy:busy || navigation.pending(),
  hasSelection:false,menuOpen:menu.visible(),searchOpen:palette.isOpen(),searchPreview:search.previewing(),
}));
registerArticleCommand({project:()=>project,opener:navigation.opener,onError:notify});
export async function readerControl({command,args,project:target}){
  if(editor.blocked() || editor.writing() || view || editor.dirty(part?.id))throw Error("BUSY");
  if(!current || unavailable || target!==project || part.id!==args.documentId || revision!==args.revision)
    throw Error("TARGET_CHANGED");
  if(command==="selection"){
    const sel=document.getSelection();
    if(!sel || sel.isCollapsed || sel.rangeCount!==1 || !$(".markdown-host").contains(sel.getRangeAt(0).commonAncestorContainer))
      throw Error("TARGET_CHANGED");
    return {documentId:part.id,content:sel.toString()};
  }
  if(command!=="locate")throw Error("UNSUPPORTED_COMMAND");
  if(args.line){
    const line=part.primaryNote && Number.isInteger(args.bodyLine)
      ? part.bodyStart+args.bodyLine-1 : args.line;
    const block=$$(".markdown-host [data-row],.markdown-host [data-k]").find(el=>
      !el.closest(".note-embed") && (+el.dataset.row===line || el.dataset.k==="row-"+line));
    if(!block)throw Error("APPLY_UNCONFIRMED:source block mismatch");
    for(let el=block;el;el=el.parentElement)if(el.tagName==="DETAILS")el.open=true;
    block.classList.add("cli-location");
    block.scrollIntoView({block:"center"});
    body.addEventListener("click",()=>block.classList.remove("cli-location"),{once:true});
    await new Promise(resolve=>requestAnimationFrame(resolve));
    if(!block.isConnected || !block.classList.contains("cli-location"))throw Error("APPLY_UNCONFIRMED:highlight lost");
  }
  return {documentId:part.id,line:args.line ?? null,highlighted:!!args.line};
}
reload().then(()=>installControl(readerControl));
const interval=setInterval(reload,1250);
window.addEventListener("focus",reload);
window.addEventListener("pagehide",()=>{
  clearInterval(interval);
  stopTheme?.();
  view?.destroy();
},{once:true});
