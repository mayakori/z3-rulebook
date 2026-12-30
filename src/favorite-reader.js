import { $, $$, ic, shortcuts } from "./common.js";
import { pinKey, pointAt, relocate, shortcut } from "./favorite-model.js";

// Connect parser-provided literal text runs to the real text nodes. Skipping
// markup here preserves the structure used by selection, copying and F14.
function mapText(article, runs) {
  const walker=document.createTreeWalker(article,NodeFilter.SHOW_TEXT);
  const parts=[];
  let node;
  while ((node=walker.nextNode())) {
    if (!node.parentElement.closest(".node-description")) parts.push(node);
  }
  const mapped=[];
  let i=0,start=0;
  for(const run of runs||[]){
    while(i<parts.length && !parts[i].data.slice(start).trim() &&
          !parts[i].data.slice(start).includes(run.text)){ i++;start=0; }
    if(i===parts.length)break;
    const at=parts[i].data.indexOf(run.text,start);
    if(at<0)continue;
    if(!run.unmapped) mapped.push({node:parts[i],start:at,run});
    start=at+run.text.length;
    if(start===parts[i].length){i++;start=0;}
  }
  return mapped;
}

export function installFavoriteReader() {
  const title=$("#article-star"),tools=$("#pin-tools"),button=$("#position-star"),status=$("#position-state");
  const caret=document.createElement("i"),margin=document.createElement("button");
  caret.className="favorite-caret";caret.hidden=true;
  margin.className="pin-star margin-star";margin.innerHTML=ic("star");margin.hidden=true;
  const label=window.__TAURI__.window.getCurrentWindow().label;
  let data,channel,active,repair,range,reading,documents=[],stars=new Set();
  const speak=text=>{status.textContent=text;};
  const send=message=>channel?.postMessage({...message,label,revision:data.revision});
  const selected=()=>!document.getSelection()?.isCollapsed;
  function paint(){
    if(!data)return;
    title.setAttribute("aria-pressed",String(stars.has(pinKey(data.doc))));
    title.title=title.ariaPressed==="true"?"문서 전체 고정 해제":"문서 전체 고정";
    const pinned=!!active&&stars.has(pinKey(active));
    button.disabled=!active||(repair&&pinned);
    button.setAttribute("aria-pressed",String(pinned));
    margin.setAttribute("aria-pressed",String(pinned));
    margin.disabled=button.disabled;
    const text=repair?"여기로 지정":pinned?"위치 해제":"위치 고정";
    button.querySelector("span").textContent=margin.title=text;
    margin.setAttribute("aria-label",text);
    speak(active?active.point.line+"행 "+active.point.column+"열 · "+(repair?"체크할 위치를 확인하세요.":"Ctrl+D"):
      repair?"위치 유실 · 본문에서 새 위치를 클릭하세요.":"본문을 클릭하고 별 또는 Ctrl+D로 고정하세요.");
  }
  function layout(){
    caret.hidden=margin.hidden=true;
    if(!range||!range.startContainer.isConnected||!range.getBoundingClientRect)return;
    const rect=range.getBoundingClientRect(),box=reading.getBoundingClientRect();
    if(!rect.height)return;
    const y=rect.top-box.top+reading.scrollTop;
    caret.style.cssText="left:"+(rect.left-box.left+reading.scrollLeft)+"px;top:"+y+"px;height:"+rect.height+"px";
    margin.style.top=(y+rect.height/2)+"px";
    caret.hidden=margin.hidden=false;
  }
  function choose(doc,entry,offset,reveal=false) {
    const {node,start,run}=entry;
    const prefix=run.text.slice(0,offset);
    active={...shortcut(doc.info),kind:"position",origin:data.doc.id,point:pointAt(run,Array.from(prefix).length)};
    range=document.createRange();
    range.setStart(node,start+prefix.length);range.collapse(true);
    paint();layout();
    if(reveal)caret.scrollIntoView?.({block:"center",inline:"nearest"});
  }
  function locate(item) {
    const doc=documents.find(d=>d.info.id===item.id);
    if(!doc)return false;
    const target=relocate(item.point,doc.parts.map(p=>p.run));
    if(!target)return false;
    const entry=doc.parts.find(({run})=>run.line===target.line&&run.column<=target.column&&
      run.column+Array.from(run.text).length>=target.column);
    if(!entry)return false;
    const offset=Array.from(entry.run.text).slice(0,target.column-entry.run.column).join("").length;
    choose(doc,entry,offset,true);
    return true;
  }
  function pick(ev) {
    if(!data||!ev.target.closest(".markdown")||selected())return;
    const selection=document.getSelection();
    const pos=ev.detail&&document.caretPositionFromPoint?.(ev.clientX,ev.clientY);
    const cursor=!pos&&ev.detail&&document.caretRangeFromPoint?.(ev.clientX,ev.clientY);
    const node=pos?.offsetNode||cursor?.startContainer||selection?.anchorNode;
    const offset=pos?.offset??cursor?.startOffset??selection?.anchorOffset;
    for(const doc of documents) {
      const entry=doc.parts.find(p=>p.node===node&&p.start<=offset&&offset<=p.start+p.run.text.length);
      if(entry){choose(doc,entry,offset-entry.start);return;}
    }
    active=range=null;paint();layout();speak("원본 위치를 확인할 수 없습니다.");
  }
  $("#body").addEventListener("click",pick);
  $("#body").addEventListener("keydown",ev=>{
    if(!active||!range||selected()||ev.altKey||ev.ctrlKey||ev.shiftKey||ev.metaKey||
        !["ArrowLeft","ArrowRight","Home","End"].includes(ev.key))return;
    const doc=documents.find(d=>d.info.id===active.id);
    const entry=doc?.parts.find(p=>p.node===range.startContainer&&p.start<=range.startOffset&&
      range.startOffset<=p.start+p.run.text.length);
    if(!entry)return;
    ev.preventDefault();
    const chars=Array.from(entry.run.text);
    const i=ev.key==="Home"?0:ev.key==="End"?chars.length:
      Math.max(0,active.point.column-entry.run.column+(ev.key==="ArrowRight"?1:-1));
    choose(doc,entry,chars.slice(0,i).join("").length,true);
  });
  function request(item){
    if(!data||!item)return;
    if(repair){
      if(item.id!==repair.id||item.kind!=="position"){speak("같은 문서의 새 위치를 지정하세요.");return;}
      send({type:"repair",item,key:pinKey(repair)});
    }else send({type:"toggle",item});
  }
  title.onclick=()=>{if(!repair&&data)request(shortcut(data.doc));};
  button.onclick=margin.onclick=()=>request(active);
  shortcuts.commands.register({id:"favorites.toggle",title:"즐겨찾기 추가·해제",
    enabled:ctx=>ctx.detailView&&!!data&&!repair&&!selected(),
    run:()=>request(active||shortcut(data.doc))});
  for(const type of ["undo","redo"])shortcuts.commands.register({id:"graph."+type,
    title:type==="undo"?"고정 실행 취소":"고정 다시 실행",enabled:ctx=>ctx.detailView&&!!data,
    run:()=>send({type})});
  function receive({data:msg}){
    if(!data||msg.label&&msg.label!==label)return;
    if(msg.type==="state"){stars=new Set(msg.keys);paint();}
    if(msg.type==="error")speak(msg.message);
    if(msg.type==="repaired"){repair=null;title.disabled=false;paint();speak("위치를 다시 지정했습니다.");}
    if(msg.type==="locate"){
      send({type:"located"});
      if(msg.item.lost||!locate(msg.item)){
        active=range=null;repair=msg.item;title.disabled=true;paint();layout();
      }
    }
  }
  const observer=new ResizeObserver(layout);
  function bind(next){
    const old=active;
    if(!next||data?.project!==next.project){
      channel?.close();channel=null;stars.clear();repair=null;
    }
    data=next;active=range=null;observer.disconnect();
    tools.hidden=!next;title.disabled=!next||!!repair;
    if(!next)return;
    reading=$("#body .reading");
    const info=[next.doc,...next.extras.map(a=>({id:a.id,name:a.title,file:a.file}))];
    documents=$$("#body .markdown").map((el,i)=>{
      observer.observe(el);
      el.tabIndex=0;
      return {info:info[i],parts:mapText(el,i?next.extras[i-1].runs:next.runs)};
    });
    reading.append(caret,margin);
    if(!channel && typeof BroadcastChannel!=="undefined"){
      channel=new BroadcastChannel("rulegraph.favorites."+data.project);
      channel.onmessage=receive;
    }
    if(!old||!locate(old)){paint();layout();}
    send({type:"ready"});
  }
  window.addEventListener("pagehide",()=>{observer.disconnect();channel?.close();},{once:true});
  return bind;
}
