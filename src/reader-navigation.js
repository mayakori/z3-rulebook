import { $, $$, root, shortcuts } from "./common.js";
import { READER_TAB_COMMANDS } from "./keymap.js";
import { invoke } from "./project.js";
import { bindTravel } from "./navigation.js";

export function readerScrollHost() {
  return document.documentElement.classList.contains("rg-framed") ? root : document.scrollingElement;
}

// The native window owns the root ID. A tab visit changes only the right
// pane. Both sorts of visit belong to the same pair of history stacks.
export function installReaderNavigation({current, selected, parts, capture, display, select, jump, focus, notify, blocked, closeSearch, pendingRepair, beforeNavigate, tabClick}) {
  const back=[], forward=[], tabs=new Map(), children=new Map();
  let changing=false,channel,project,generation=0;
  const pending=()=>changing;
  const canMove=()=>current() && !changing && !blocked();
  const selectable=part=>part && (!part.error || part.recovery);
  const stack=dir=>dir==="back"?back:forward;
  const visit=id=>channel?.postMessage({type:"visit",id});
  const tabKey=(root,id)=>JSON.stringify([root,id]);
  function controls(){
    for (const [name,list,label] of [["back",back,"이전 문서"],["forward",forward,"다음 문서"]]){
      const button=$("#article-"+name);
      button.disabled=changing || !list.length;
      button.title=label+(list.length?" · "+list.at(-1).name:"");
    }
  }
  function bind(data){
    if(project===data.project)return;
    channel?.close();
    project=data.project;
    tabs.clear();
    children.clear();
    back.length=forward.length=0;
    if(typeof BroadcastChannel!=="undefined") channel=new BroadcastChannel("rulegraph.visits."+project);
    controls();
    const key="rulegraph.reader."+project+"."+window.__TAURI__.window.getCurrentWindow().label;
    if(!sessionStorage.getItem(key)){
      visit(data.doc.id);
      sessionStorage.setItem(key,"1");
    }
  }
  function remember(element=document.activeElement){
    const part=selected();
    return {...capture(),root:current().doc.id,id:part.id,name:part.name,link:identify(element)};
  }
  function record(previous,dir){
    generation++;
    tabs.set(tabKey(previous.root,previous.id),previous);
    if(dir)stack(dir).pop();
    else forward.length=0;
    stack(dir==="back"?"forward":"back").push(previous);
    controls();
  }
  function tab(id,{dir,locate=false}={}){
    if(!canMove())return false;
    closeSearch();
    const part=parts().find(x=>x.id===id);
    if(!selectable(part)){
      notify(part?.error || "문서를 확인할 수 없습니다.");
      return false;
    }
    if(!dir && selected().id===id)return true;
    const previous=remember();
    const last=dir ? stack(dir).at(-1) : tabs.get(tabKey(previous.root,id));
    const position=dir ? last : {...last,link:null,expanded:previous.expanded,facts:previous.facts};
    if(!locate)record(previous,dir);
    select(part,position);
    if(!dir && !locate)visit(id);
    if(!locate)restoreFocus(position?.link);
    return true;
  }
  // Preview mounts the real tab, but never updates its saved visit, the
  // forward stack or the recent list. A confirmed switch records just once.
  function search(previous){
    let origin=remember(previous);
    // A lost bookmark belongs to this temporary context only. It must
    // never be stored in a visit or applied to another document.
    let repair=pendingRepair();
    function show(id){
      if(current().doc.id!==origin.root)return false;
      const list=parts();
      // A refresh can keep the preview mounted after its origin disappears.
      // Restore the root's own reading position, never the preview or a
      // deleted tab's bookmark. A recoverable draft is still a valid origin.
      if(!selectable(list.find(p=>p.id===origin.id))){
        const root=list[0];
        if(!selectable(root) || root.id!==origin.root)return false;
        origin={...tabs.get(tabKey(root.id,root.id)),root:root.id,id:root.id,name:root.name,
          expanded:origin.expanded,facts:origin.facts,link:null};
        repair=null;
      }
      id??=origin.id;
      const target=list.find(p=>p.id===id);
      if(!selectable(target))return false;
      if(selected().id===id)return true;
      select(target,id===origin.id ? {...origin,repair} : {...tabs.get(tabKey(origin.root,id)),
        expanded:origin.expanded,facts:origin.facts});
      return true;
    }
    function commit(body){
      if(current().doc.id!==origin.root)return;
      if(selected().id!==origin.id){
        record(origin);
        visit(selected().id);
      }else if(!body)return;
      // A confirmed paragraph is now the reading position, even on the
      // same tab. Looking up a statement or a formula leaves it untouched.
      origin=remember();
      repair=pendingRepair();
    }
    return {show,commit,origin:()=>origin,focus:()=>linkTarget(origin.link)};
  }
  async function navigate(id,{dir,anchor}={}){
    if(!id || !canMove())return;
    closeSearch();
    const position=dir ? stack(dir).at(-1) : null;
    if(id===current().doc.id || (!dir && id===selected().id)){
      if(tab(position?.id || id,{dir}) && anchor)jump(anchor);
      return;
    }
    const previous=remember();
    changing=true;
    generation++;
    controls();
    try{
      // Finish a write already using this reader's root before rebinding
      // the native window. An ordinary tab switch stays synchronous.
      const saving=beforeNavigate?.();
      if(saving)await saving;
      const tabId=position?.id;
      const data=await invoke("navigate_article",{project,from:previous.root,id,...(tabId && tabId!==id && {tabId})});
      if(data?.project!==project || data?.doc?.id!==id)throw Error("문서가 변경되었습니다.");
      record(previous,dir);
      display(data,position || {});
      if(!dir)visit(id);
      if(anchor)jump(anchor);
      restoreFocus(position?.link);
    }catch(error){
      notify("이동할 수 없습니다. "+String(error));
    }finally{
      changing=false;
      controls();
    }
  }
  bindTravel("article",dir=>canMove() && stack(dir).length>0,
    dir=>navigate(stack(dir).at(-1)?.root,{dir}));

  // Resolve repeated links within their own surface, including two links
  // with the same ID in a verification summary and in a Markdown paragraph.
  const zoneOf=el=>el?.closest?.("#statement,.facts,.markdown-host,#document-tabs");
  const selector="[data-doc-link], [role=tab][data-id]";
  function identify(el){
    const zone=zoneOf(el);
    if(!zone || !el.matches(selector))return;
    const kind=zone.id || (zone.matches(".facts")?"facts":"body");
    const id=el.dataset.docLink || el.dataset.id;
    const matches=[...zone.querySelectorAll(selector)].filter(b=>same(b,id,el.dataset.anchor));
    return {kind,id,anchor:el.dataset.anchor,index:matches.indexOf(el)};
  }
  function same(el,id,anchor){return (el.dataset.docLink || el.dataset.id)===id && el.dataset.anchor===anchor;}
  function linkTarget(link){
    if(link){
      const parent=link.kind==="facts"?".facts":link.kind==="body"?".markdown-host":"#"+link.kind;
      return $$(parent+" :is("+selector+")").filter(b=>same(b,link.id,link.anchor))[link.index];
    }
  }
  function restoreFocus(link){
    const button=linkTarget(link);
    if(button)button.focus({preventScroll:true});
    else focus();
  }
  function opener(){
    const link=identify(document.activeElement);
    const origin={root:current()?.doc.id,id:selected()?.id,link};
    return label=>{if(label)children.set(label,origin);};
  }
  window.addEventListener("rulegraph-return",ev=>{
    const origin=children.get(ev.detail);
    if(origin && !changing && current()?.doc.id===origin.root && selected()?.id===origin.id)
      restoreFocus(origin.link);
  });
  window.addEventListener("rulegraph-released",ev=>children.delete(ev.detail));
  window.addEventListener("pagehide",()=>channel?.close(),{once:true});

  function activate(el,asNew=false){
    if(!canMove())return;
    const {docLink,anchor}=el.dataset;
    const id=docLink || el.dataset.id || selected().id;
    const part=parts().find(p=>p.id===id);
    if(part?.error){notify(part.error);return;}
    if(!asNew){
      if(el.matches("[role=tab]"))return tab(id);
      return navigate(id,{anchor});
    }
    el.focus({preventScroll:true});
    const node=el.dataset.node==="true" || part?.kind==="node" ||
      current().documents?.some(d=>d.id===id && d.kind==="node" && !d.conflict);
    void shortcuts.commands.run("document.open",{id,...(node && {node:true}),...(anchor && {fragment:anchor})});
  }
  root.addEventListener("click",ev=>{
    const link=ev.target.closest("[data-doc-link],[role=tab][data-id]");
    if(!link)return;
    ev.preventDefault();
    ev.stopPropagation();
    if(link.matches("[role=tab]") && tabClick?.(link,ev))return;
    if(!ev.ctrlKey && link.matches("[role=tab]"))tab(link.dataset.id);
    else activate(link,ev.ctrlKey);
  },true);
  root.addEventListener("auxclick",ev=>{
    if(ev.target.closest("[data-doc-link]"))ev.preventDefault();
  });
  const canSwitch=ctx=>ctx.detailView && !ctx.menuOpen && canMove();
  const allowInInput=key=>key.includes("+");
  // Use the title bar's close request so the native guard drains any edits.
  // Search, link completion, menus and active drags consume Escape first.
  shortcuts.commands.register({
    id:"reader.close",title:"세부 문서 창 닫기",
    enabled:ctx=>ctx.detailView && !ctx.searchOpen && !ctx.menuOpen && !pendingRepair(),
    allowInInput:key=>key==="escape" || allowInInput(key),
    run:()=>invoke("caption_action",{action:"close"}).catch(error=>notify("창 닫기 실패 · "+error)),
  });
  for(const [command,title,step] of [["reader.next","다음 탭",1],["reader.previous","이전 탭",-1]]){
    shortcuts.commands.register({id:command,title,enabled:canSwitch,allowInInput,repeat:true,
      run(){
        closeSearch();
        const list=parts().filter(selectable);
        if(!list.length)return;
        const index=list.findIndex(x=>x.id===selected().id);
        tab(list[(index+step+list.length)%list.length].id);
      }});
  }
  // An unavailable tab keeps its visible number. Only cycling skips it.
  for(const [index,id] of READER_TAB_COMMANDS.entries()){
    shortcuts.commands.register({id,title:(index+1)+"번째 탭으로 이동",allowInInput,
      enabled(ctx){
        const target=parts()[index];
        // A previewed tab is visible but has not been visited yet.
        return canSwitch(ctx) && selectable(target) && (target!==selected() || ctx.searchOpen);
      },
      run:()=>tab(parts()[index].id),
    });
  }
  function tabShortcut(index){
    const command=READER_TAB_COMMANDS[index];
    if(command && selectable(parts()[index]))return shortcuts.localKeys(command)[0];
  }
  return {bind,pending,opener,tab,tabShortcut,activate,search,generation:()=>generation};
}
