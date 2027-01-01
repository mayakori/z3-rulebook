import { $, root, shortcuts } from "./common.js";
import { codexTray, documents } from "./codex.js";
import { invoke } from "./project.js";
import { findTargets, commandRows, emptySearch, recordSearch, singleInitial } from "./palette-model.js";
import { mountPalette, clearMatches, highlightResult } from "./palette-view.js";

// The reader may finish loading either before or after open_article resolves.
// Send once immediately and again on readiness, addressed to that window only.
function exchangeLocation(project, label, location, receive) {
  if (typeof BroadcastChannel==="undefined") return;
  const port=new BroadcastChannel("rulegraph.find."+project+"."+label);
  const timeout=setTimeout(dispose, 15000);
  function dispose() {
    clearTimeout(timeout);
    window.removeEventListener("pagehide",dispose);
    port.close();
  }
  window.addEventListener("pagehide",dispose,{once:true});
  port.onmessage=({data})=>{
    if (location) {
      if (data==="ready") port.postMessage(location);
      else if (data==="received") dispose();
    } else {
      port.postMessage("received");
      dispose();
      receive(data);
    }
  };
  port.postMessage(location || "ready");
  return dispose;
}

export function installPalette({readerSearch, codexSelection, sourceChanged, current, blocked, graph, apply, menu, favorite, notify, checkSource}) {
  const reader=!!readerSearch;
  const ui = mountPalette(reader);
  const {host,input,tool,popup,list}=ui;
  const board=$("#rg-board");
  const {commands}=shortcuts;
  let session, history=emptySearch(), project, channel, composing=null, draft="";
  let grabbing, pending, callerFocus;
  let stopOpening, sections;
  const mode = ()=>session?.mode;
  const active = ()=>session?.rows[session.index];
  const focus = el=>el?.isConnected && el.focus({preventScroll:true});
  function origin(el) {
    const card=el?.closest?.("[data-el]")?.dataset.el;
    const mark=el?.closest?.("[data-mark]")?.dataset.mark;
    return ()=>{
      if (el?.isConnected) return el;
      if (card) return [...board.querySelectorAll("[data-el]")].find(b=>b.dataset.el===card)?.querySelector("button");
      if (mark) return [...board.querySelectorAll("[data-mark]")].find(b=>b.dataset.mark===mark);
    };
  }
  const say = text=>{ $("#palette-feedback").textContent=text; };
  const ready = ()=>!!current().data?.project && !blocked();
  const shortcut = id=>shortcuts.localKeys(id)[0] || "";
  const codex=codexTray({input,current,ready,shortcut,open:()=>open("codex"),selection:codexSelection});
  const defaultMode=reader ? "find" : "command";
  const next = reader ? {find:"codex", codex:"find"} :
    {command:"find", add:"find", remove:"find", find:"codex", codex:"command"};
  // In the main window the search icon returns to commands, while Tab visits Codex.
  const toolMode=()=>!reader && mode()==="find" ? "command" : next[mode() || defaultMode];
  const dialog=document.createElement("dialog");
  dialog.id="palette-confirm";
  dialog.setAttribute("aria-labelledby","palette-prompt");
  dialog.innerHTML='<p id="palette-prompt"></p><div><button data-yes>예</button><button autofocus data-no>아니오</button></div>';
  root.querySelector(".rg-window").append(dialog);

  // Only the main window writes profile history. Readers forward confirmed
  // searches, never draft text or selection changes.
  function saveHistory(value) {
    if (reader || value===history || current().data?.personal?.searchReadOnly) return;
    history=value;
    current().writer?.edit("search",value);
    channel?.postMessage({type:"snapshot",history});
  }
  function remember(text="",command) {
    if (reader) {
      if (text.trim()) channel?.postMessage({type:"record",text});
    } else saveHistory(recordSearch(history,text,command));
  }
  function bind(replace=false) {
    const {data}=current();
    const token=data?.project;
    const changed=token!==project;
    if (changed) {
      close();
      stopOpening?.();
      draft="";
      codex.reset();
      callerFocus=null;
      channel?.close();
      channel=null;
      project=token;
      if (token && typeof BroadcastChannel!=="undefined") {
        const bus=channel=new BroadcastChannel("rulegraph.search."+token);
        bus.onmessage=({data:message})=>{
          if (bus!==channel || token!==current().data?.project) return;
          if (!reader) {
            if (message?.type==="forget" && typeof message.text==="string")
              saveHistory({...history,items:history.items.filter(r=>r.text!==message.text)});
            if (message?.type==="request") bus.postMessage({type:"snapshot",history});
            if (message?.type==="record" && typeof message.text==="string") remember(message.text);
          } else if (message?.type==="snapshot" && Array.isArray(message.history?.items)) {
            history=message.history;
            if (mode()==="find" && !session.text) update("");
          }
        };
        if (reader) {
          bus.postMessage({type:"request"});
          const label=window.__TAURI__.window.getCurrentWindow().label;
          stopOpening=exchangeLocation(token,label,null,location=>{
            const view=current().data;
            if (session || !location || view?.project!==token || view.doc.id!==location.id ||
                view.contentVersion!==location.version || typeof location.query!=="string" ||
                !location.query.trim() || location.query.length>1024) return;
            const [row]=findTargets({docs:[view.doc], report:view.report, mode:"find"},location.query);
            const hit=row?.hits[location.spot];
            if (hit && hit.field===location.field && hit.indices[0]===location.start)
              readerSearch.paint([row],hit,true);
          });
        }
      }
    }
    if (!changed) codex.refresh(item=>sourceChanged ? sourceChanged(item) :
      JSON.stringify(documents([item.ref.id],current().index.byId)[0])!==JSON.stringify(item));
    if (changed || replace) history=data?.personal?.search || emptySearch();
    if (replace && !reader) channel?.postMessage({type:"snapshot",history});
    host.hidden=!token;
    if (session) ui.layout();
    else show();
  }
  window.addEventListener("pagehide",()=>channel?.close(),{once:true});

  function forReader(id) {
    const item=active();
    if (reader || !id || mode()!=="find" || !session.collapsed || item?.id!==id || item.disabled) return;
    const spot=session.spot;
    const hit=item.hits[spot];
    const token=project, query=session.text;
    const location={id, query, spot, field:hit.field, start:hit.indices[0],
      version:current().data.documentVersions?.[id]};
    const ticket=session.ticket ??= {};
    return label=>{
      if (project!==token) return;
      exchangeLocation(token,label,location);
      // A later search, sheet change or a replaced source takes precedence.
      return ()=>{
        if (session?.ticket!==ticket || mode()!=="find" || active()?.id!==id ||
            active()?.disabled || session.text!==query || session.spot!==spot) return;
        session.collapsed=false;
        show();
        focus(input);
      };
    };
  }

  function options() {
    const {state, data}=current();
    const op=(command,group,name,id)=>({command,group,name,key:id && shortcut(id)});
    const items=[op("add","노드 뷰","노드 추가…","node.add")];
    if (state.placed.size) items.push(op("remove","노드 뷰","시트에서 제거…"),
      op("fit","노드 뷰","화면에 맞추기","graph.fit"));
    items.push(op("normal","노드 뷰","배율 100%로 복원","graph.zoomReset"),
      op("find","검색","고급 검색","rule.find"),
      op("codex.open","Codex","Codex 입력","codex.open"),
      op("codex.attach","Codex","Codex에 첨부","codex.attach"),
      op("report","검증 결과","검증 결과 열기","verification.toggle"),
      op("settings","설정","설정 열기","settings.open"),
      op("help","도움말","조작과 단축키"));
    if (!data.personal?.searchReadOnly) {
      items.push(op("pause","최근 검색",history.paused ? "검색 기록 저장 재개" : "검색 기록 저장 중지"));
      if (history.items.length) items.push(op("clear","최근 검색","검색 기록 전체 삭제…"));
    }
    return items;
  }

  function matches(text) {
    const {data,state,index}=current();
    const action=mode();
    if (action==="find" && !text.trim()) return history.items.map(r=>({...r,previous:true}));
    // Warning-only scans reuse the previous index, but return new JSON objects.
    // Keep the identity used for commit validation tied to the live index.
    if (reader) sections=readerSearch.sections();
    const docs=reader ? [...sections.values()].map(s=>s.doc) : [...index.byId.values()];
    const targets=findTargets({docs,sections,nodes:reader ? data.nodes : undefined,report:data.report,
      hidden:state?.hidden,placed:state?.placed,mode:action,composing:!!composing},text);
    return action==="command" ? [...commandRows(history,options(),text),...targets] : targets;
  }
  function show() {
    const expanded=!!session && !session.collapsed && mode()!=="codex";
    ui.describe(mode(),shortcut(reader ? "rule.find" : "commandPalette.open"),expanded,toolMode());
    codex.render(mode()==="codex");
    if (expanded) {
      ui.show(session.rows,mode(),session.text,session.expanded);
      ui.select(session.index,true);
    }
  }
  function preview(scroll=!session?.collapsed) {
    readerSearch?.clear();
    clearMatches();
    if (!session || mode()==="codex") return;
    const item=active();
    if (!item?.doc || item.disabled) {
      readerSearch?.reset();
      if (graph && !session.rows.length && session.text.trim()) {
        const {state,index}=current();
        graph.preview(state,index,[],null,()=>close());
      } else graph?.clearPreview();
      return;
    }
    const {state,index}=current();
    if (!reader) {
      const boardTop=board.getBoundingClientRect().top;
      const covered=popup.hidden ? 0 : Math.max(0,popup.getBoundingClientRect().bottom-boardTop);
      const relation=item.doc.kind==="relation" ? item.id : null;
      const locate=mode()==="find";
      const ids=locate && item.ids.some(id=>!state.placed.has(id)) ? [] : item.ids;
      graph.preview(state,index,ids,relation,()=>close(),covered,locate);
      if (mode()==="remove") {
        for (const el of board.querySelectorAll(".palette-preview[data-el]")) el.classList.add("palette-remove");
      }
    }
    if (mode()==="find") {
      if (reader) {
        if (!readerSearch.paint(session.rows,item.hits[session.spot],scroll)) return false;
      }
      else highlightResult(item,scroll,session.spot);
    }
    say(item.doc.name);
  }
  function update(text) {
    if (!session) return;
    session.ticket=null;
    if (mode()==="codex") {
      draft=text;
      codex.edit();
      return;
    }
    session.text=text;
    session.rows=matches(text);
    session.index=0;
    session.spot=0;
    session.reselect=false;
    session.collapsed=false;
    session.expanded.clear();
    list.scrollTop=0;
    if (!composing && input.value!==text) input.value=text;
    show();preview();
  }
  function choose(index,scrollList=false,spot=0) {
    if (!session?.rows[index] || pending || grabbing ||
        (index===session.index && spot===session.spot)) return;
    session.index=index;
    session.ticket=null;
    // A different excerpt of the same row also supersedes a pending Enter.
    session.check=null;
    session.spot=spot;
    session.reselect=false;
    ui.select(index,scrollList);
    preview();
  }
  function restoreVisual() {
    readerSearch?.clear();
    clearMatches();
    graph?.clearPreview();
  }
  function leaveFind(old) {
    if (!reader || old.mode!=="find") return;
    readerSearch.reset();
    sections=null;
  }
  function close({restore=false,changed=false}={}) {
    if (!session) return;
    const old=session;
    session=null;
    grabbing=null;
    composing=null;
    pending=null;
    if (dialog.open) dialog.close();
    restoreVisual();
    leaveFind(old);
    const {target,restoreSelection}=readerSearch?.cancel() || {};
    if (target) old.previous=origin(target);
    say("");
    input.value="";
    show();
    if (!changed && restore) {
      if (old.mode==="find") old.restoreScroll?.();
      focus(old.previous() || board || $(".cm-content") || $(".reading"));
      restoreSelection?.();
      if (old.caller && project===current().data?.project) {
        void invoke("palette_window",{project,reader:old.caller}).catch(()=>focus(board));
      }
    } else if (changed) focus(board);
    return old.previous();
  }
  function open(action,caller=null,previous=document.activeElement) {
    if (!ready()) return;
    stopOpening?.();
    if (!session) {
      session={text:"",rows:[],index:0,expanded:new Set(),caller,previous:origin(!previous || host.contains(previous) || previous===document.body ?
        board || $(".reading") : previous)};
    } else if (caller) session.caller=caller;
    if (mode()!==action) {
      restoreVisual();
      leaveFind(session);
      if (action==="find" && reader) {
        readerSearch.begin(session.previous());
      } else if (action==="find") {
        const positions=["#rg-inspect-body","#rg-lib"]
          .map(s=>[s,$(s)?.scrollTop || 0,$(s)?.scrollLeft || 0]);
        session.restoreScroll=()=>{
          for (const [s,top,left] of positions) {
            const pane=$(s);
            if (pane) { pane.scrollTop=top; pane.scrollLeft=left; }
          }
        };
      }
      session.mode=action;
      session.rows=[];
      session.index=0;
      session.collapsed=false;
      if (action==="codex") {
        input.value=draft;
        show();
        say("Codex 입력 · Enter로 복사 후 Codex 창으로 전환");
      } else update(session.text);
    } else {
      if(reader && session.collapsed){
        if(previous && !host.contains(previous))session.previous=origin(previous);
        readerSearch.begin(session.previous());
      }
      session.collapsed=false;
      show();
    }
    focus(input);
    if (action!=="codex") input.select();
  }
  function requestCommand() {
    if (!reader) return open("command");
    callerFocus=close() || document.activeElement;
    void invoke("palette_window",{project}).catch(err=>{
      focus(callerFocus);notify(String(err));
    });
  }
  for (const [id,title,run] of [
    ["commandPalette.open","커맨드 팔레트",requestCommand],
    ["codex.open","Codex 입력",()=>open("codex")],
    ["codex.attach","Codex에 첨부",()=>codex.attach()],
    ["rule.find","고급 검색",()=>open("find")],
  ]) commands.register({id,title,run,enabled:ready,allowInInput:key=>key.includes("+")});
  if (!reader) commands.register({
    id:"node.add",title:"노드 추가",
    enabled:ctx=>ctx.rulesView && !ctx.menuOpen && ready(),
    run:()=>open("add"),
  });
  window.addEventListener(reader?"rulegraph-palette-return":"rulegraph-palette",({detail})=>{
    if (!project || detail?.project!==project || !detail.reader) return;
    if (reader) {
      focus(callerFocus?.isConnected ? callerFocus : $(".cm-content") || $(".reading"));
      callerFocus=null;
    } else if (ready()) open("command",detail.reader);
    else void invoke("palette_window",{project,reader:detail.reader}).catch(()=>{});
  });

  function prompt(text,execute) {
    pending=execute;
    dialog.querySelector("p").textContent=text;
    dialog.showModal();
    focus(dialog.querySelector("[data-no]"));
  }
  dialog.onclose=()=>{ if (session && pending) { pending=null;focus(input); } };
  dialog.onclick=ev=>{
    const yes=ev.target.closest("[data-yes]");
    if (!yes && !ev.target.closest("[data-no]")) return;
    const fn=pending;
    pending=null;
    dialog.close();
    if (yes && session) fn?.();
    else focus(input);
  };
  function run(item) {
    const id=item.command;
    if (id==="add" || id==="remove") {
      restoreVisual();session.mode=id;update("");focus(input);return;
    }
    if (id==="pause" || id==="clear") {
      const action=()=>{
        saveHistory(id==="pause" ? {...history,paused:!history.paused} : {...history,items:[]});
        update("");focus(input);
      };
      if (id==="clear") prompt("최근 검색어를 모두 지울까요? 최근 방문은 유지됩니다.",action);
      else action();
      return;
    }
    if (id==="codex.open" || id==="codex.attach") return commands.run(id);
    remember("",id);
    if (id==="find") { session.text="";return open("find"); }
    if (id==="normal" || id==="fit") {
      const before=graph.snapshot().camera;
      void commands.run(id==="fit" ? "graph.fit" : "graph.zoomReset");
      const after=graph.snapshot().camera;
      const changed=["x","y","z"].some(k=>before[k]!==after[k]);
      close({changed,restore:true});
      return;
    }
    close({changed:true});
    if (id==="help") $("#help").click();
    else void commands.run(id==="settings" ? "settings.open" : "verification.toggle");
  }
  function confirm(pick={},verified=false) {
    if (!session || pending || composing || mode()==="codex" || !ready()) return;
    const item=active();
    if (item?.previous) {update(item.text); focus(input);return;}
    if (item?.command) return run(item);
    if (!item) {
      if (!session.reselect && !session.rows.length && session.text.trim()) remember(session.text);
      return;
    }
    if (item.disabled) return;
    if (!verified && checkSource) {
      const bound=session, text=bound.text, action=bound.mode;
      const waiting=checkSource();
      if (waiting===false) return;
      if (waiting) {
        const token=bound.check={};
        waiting.then(verifiedSource=>{
          if (verifiedSource!==false && session===bound && token===bound.check && active()===item &&
              bound.mode===action && bound.text===text) confirm(pick,true);
        });
        return;
      }
    }
    if (mode()==="find") {
      session.collapsed=true;
      show();
      if (preview(true)===false) {
        session.collapsed=false;
        refresh();
        return;
      }
      remember(session.text);
      if(reader){
        const body=readerSearch.commit();
        if(body)session.previous=origin(body);
      }else focus(input);
      return;
    }
    const {index,state}=current();
    const ids=pick.node ? [pick.node] : item.ids;
    if (index.byId.get(item.id)!==item.doc || ids.some(id=>
        state.hidden.has(id) || index.byId.get(id)?.kind!=="node")) return;
    const existing=ids.filter(id=>state.placed.has(id));
    if (!pick.approved && !pick.node && item.doc.kind==="relation" && existing.length && existing.length<ids.length) {
      const names=existing.map(id=>index.byId.get(id).name).join(", ");
      prompt(`이미 배치한 ${names}에 ‘${item.doc.name}’ 관계를 연결할까요?`,
        ()=>confirm({...pick,approved:true}));
      return;
    }
    const operation=mode()==="remove" && !pick.node ? "remove" : "add";
    const layout=graph.previewSnapshot();
    restoreVisual();
    const changed=apply({ids,operation,layout,direct:pick.node,manual:pick.manual});
    remember(session.text,operation);
    close({changed,restore:true});
  }

  function refresh() {
    if (!session || mode()==="codex") return;
    if (pending) { pending=null;dialog.close(); }
    grabbing=null;
    const old=session.rows;
    const previous=active();
    const fresh=matches(session.text);
    const {index}=current();
    const missing = row=>row?.doc && (reader ? !sections?.has(row.id) : !index.byId.has(row.id));
    for (const [i,row] of old.entries()) {
      if (missing(row)) fresh.splice(Math.min(i,fresh.length),0,{...row,disabled:true});
    }
    session.rows=fresh;
    const indexNow=previous ? fresh.findIndex(r=>r.id ? r.id===previous.id && r.occurrence===previous.occurrence :
      r.command ? r.command===previous.command : r.text===previous.text) : -1;
    // The report can replace an equation while the document stays identical.
    // Compare the chosen field, not a serialization of every repeated excerpt.
    const next=fresh[indexNow];
    const oldHit=previous?.hits?.[session.spot], newHit=next?.hits?.[session.spot];
    // A reader autosave can advance the version of the exact draft already
    // being previewed. Only that field may differ for identical source text.
    const sameBody=reader && typeof previous?.section?.part?.body==="string" &&
      previous.section.part.body===next?.section?.part?.body;
    const oldDoc=sameBody ? {...previous.doc,contentVersion:next.doc.contentVersion} : previous?.doc;
    const changed=previous?.doc && (indexNow<0 || JSON.stringify(oldDoc)!==JSON.stringify(next.doc) ||
      (mode()==="find" && (oldHit?.field!==newHit?.field || oldHit?.text!==newHit?.text ||
        oldHit?.block!==newHit?.block || oldHit?.line!==newHit?.line || oldHit?.indices[0]!==newHit?.indices[0])));
    session.index=changed && !missing(previous) ? -1 : indexNow;
    if (changed && mode()==="find") {
      session.reselect=true;
      session.ticket=null;
    }
    if (changed || !previous?.doc || missing(previous)) session.spot=0;
    if (changed || missing(previous) || mode()!=="find") session.collapsed=false;
    show();preview();
    if (changed) say("원본이 바뀌었습니다. 결과를 다시 선택하세요.");
  }
  // Delay pointer focus until a click. While the prompt is closed, its whole
  // line can start the same native move as the surrounding title bar.
  const line=host.querySelector(".palette-line");
  let press, suppressClick=false;
  function endPress() {
    const old=press;
    press=null;
    if (old?.target.hasPointerCapture?.(old.id)) old.target.releasePointerCapture(old.id);
  }
  const moved=ev=>Math.hypot(ev.clientX-press.x,ev.clientY-press.y)>=5;
  line.onpointerdown=ev=>{
    if (ev.button!==0 || ev.isPrimary===false) return;
    suppressClick=!session;
    if (session) return;
    ev.preventDefault();
    const target=tool.contains(ev.target) ? tool : ev.target;
    press={id:ev.pointerId,x:ev.clientX,y:ev.clientY,target};
    target.setPointerCapture?.(ev.pointerId);
  };
  line.onpointermove=ev=>{
    if (!press || ev.pointerId!==press.id || !moved(ev)) return;
    endPress();
    if (!session && (ev.buttons&1)) void invoke("caption_action",{action:"drag"});
  };
  line.onpointerup=ev=>{
    if (!press || ev.pointerId!==press.id) return;
    suppressClick=moved(ev);
    endPress();
  };
  line.onlostpointercapture=line.onpointercancel=ev=>{
    if (ev.pointerId===press?.id) endPress();
  };
  line.addEventListener("click",ev=>{
    // A native move can still produce a trailing click, even on the mode icon.
    if (ev.detail && suppressClick) {
      ev.preventDefault();
      ev.stopPropagation();
    } else if (!session && !tool.contains(ev.target)) open(defaultMode);
  },true);
  input.onfocus=ev=>{if (!session || reader && session.collapsed) open(defaultMode,null,ev.relatedTarget);};
  // WebView2 can expose the next consonant before it updates input.value.
  // Project it onto the original selection without writing into the IME range.
  input.addEventListener("compositionstart",()=>{
    composing = {
      left:input.value.slice(0,input.selectionStart),
      right:input.value.slice(input.selectionEnd),
    };
  });
  input.addEventListener("compositionupdate",ev=>{
    if (!composing || !session || mode()==="codex" || ev.data==null) return;
    const text=composing.left+ev.data+composing.right;
    if (text!==session.text) update(text);
  });
  input.oninput=()=>{
    if(reader && session?.collapsed)open("find");
    if (mode()==="codex" || input.value!==session?.text) update(input.value);
  };
  function endComposition() {
    if (!composing) return;
    composing=null;
    if (session && (mode()==="codex" || input.value!==session.text || singleInitial(input.value)))
      update(input.value);
  }
  input.addEventListener("compositionend",endComposition);
  input.onkeydown=ev=>{
    if (!session || pending) return;
    const modified=ev.metaKey || ev.altKey || ev.ctrlKey;
    const plain=!modified && !ev.shiftKey;
    if (mode()==="codex" && (plain && ev.key==="ArrowDown" ||
        !reader && !modified && ev.shiftKey && ev.key==="Tab") && codex.first()) {
      if (!shortcuts.widgetBlocked(ev) && !composing && !ev.repeat) focus(codex.first());
      ev.preventDefault();
      return;
    }
    if (ev.key==="Tab" && !modified && (reader || !ev.shiftKey)) {
      const ignore=shortcuts.widgetBlocked(ev) || ev.repeat || composing;
      ev.preventDefault();
      if (!ignore) open(next[mode()]);
      return;
    }
    if (shortcuts.widgetBlocked(ev) || composing) return;
    if (ev.key==="Enter") {
      ev.preventDefault();
      if (mode()==="codex") {
        if (!ev.repeat && plain) void codex.handoff();
        else if (!ev.repeat && ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.metaKey) codex.toggleReview();
      } else if (plain && !ev.repeat) confirm();
    } else if (mode()!=="codex" && plain && ["ArrowDown","ArrowUp"].includes(ev.key)) {
      ev.preventDefault();
      if (session.collapsed) {session.collapsed=false;show();}
      const length=session.rows.length;
      if (length) choose((session.index+(ev.key==="ArrowDown"?1:-1)+length)%length,true);
    }
  };
  document.addEventListener("keydown",ev=>{
    if (!session || ev.key!=="Escape" || composing || pending || menu?.visible() || shortcuts.widgetBlocked(ev)) return;
    ev.preventDefault();
    if (grabbing) return cancelDrag();
    if (!ev.repeat && mode()==="codex" && codex.escape()) return;
    if (!ev.repeat) close({restore:true});
  });
  $("#codex-tray").onkeydown=ev=>{
    if (shortcuts.widgetBlocked(ev) || composing || ev.altKey || ev.metaKey) return;
    if (ev.key==="Enter" && ev.ctrlKey && !ev.shiftKey) {
      ev.preventDefault();
      if (!ev.repeat) codex.toggleReview();
    } else if (ev.key==="Tab" && !ev.ctrlKey) {
      const controls=[...ev.currentTarget.querySelectorAll("button:enabled,[tabindex]")];
      const i=controls.indexOf(ev.target);
      ev.preventDefault();
      focus(controls[i+(ev.shiftKey?-1:1)] || input);
    }
  };
  tool.onclick=()=>{
    if (!composing) open(toolMode());
  };
  host.onmousedown=ev=>{if(ev.target!==input && !ev.target.closest(".codex-answer,#codex-review"))ev.preventDefault();};
  const pointedHit=target=>mode()==="find" ? Number(target.closest("[data-hit]")?.dataset.hit || 0) : 0;
  document.addEventListener("pointermove",ev=>{
    if (!session || popup.hidden) return;
    const coords=ev.clientX+","+ev.clientY;
    // Keep a stationary pointer from undoing keyboard navigation, but
    // only for the lifetime of this search.
    if (session.lastPointer===coords) return;
    session.lastPointer=coords;
    const row=ev.target.closest?.("[data-option]");
    if (row && list.contains(row)) choose(+row.dataset.option,false,pointedHit(ev.target));
  });
  list.onclick=ev=>{
    const el=ev.target.closest("[data-option]");
    if (!el || composing || !session) return;
    choose(+el.dataset.option,false,pointedHit(ev.target));
    const row=active();
    if (!row || row.disabled) return;
    if (ev.target.closest("[data-more]")) {
      if (!session.expanded.delete(row.id)) session.expanded.add(row.id);
      show();
    } else if (ev.target.closest("[data-forget]")) {
      if (reader) channel?.postMessage({type:"forget",text:row.text});
      else saveHistory({...history,items:history.items.filter(r=>r.text!==row.text)});
      update("");
    } else confirm();
  };
  function windowFocus() { host.classList.toggle("inactive",document.hidden || !document.hasFocus()); }
  window.addEventListener("focus",windowFocus);
  document.addEventListener("visibilitychange",windowFocus);
  window.addEventListener("blur",()=>{
    host.classList.add("inactive");
    endPress();
    endComposition();
    cancelDrag();
  });
  windowFocus();

  function cancelDrag() {
    if (!grabbing) return;
    const {pointer}=grabbing;
    grabbing=null;
    if (board.hasPointerCapture?.(pointer)) board.releasePointerCapture(pointer);
    preview();focus(input);
  }
  function canvasTarget(ev) {
    const node=ev.target.closest("[data-el]")?.dataset.el;
    const label=ev.target.closest("[data-mark]")?.dataset.mark;
    return {node,label};
  }
  // The reader reuses these buttons across tabs. A press that dismisses a
  // preview must not apply its follow-up click to the restored document.
  const readerActions="#body-edit, .pin-star, #pin-tools > button, #pin-tools .work-tools button";
  let dismissedAction;
  if (reader) {
    document.addEventListener("pointercancel",()=>{ dismissedAction=null; },true);
    document.addEventListener("click",ev=>{
      const pressed=dismissedAction;
      dismissedAction=null;
      const previewing=readerSearch.previewing();
      if (!pressed && !previewing) return;
      const action=ev.target.closest?.(readerActions);
      if (!action || (!previewing && action!==pressed)) return;
      ev.preventDefault();
      ev.stopPropagation();
      // Keyboard and accessibility activation can skip pointerdown.
      if (previewing) close({restore:true});
    },true);
  }
  function dismissCaption() {
    if (!session || pending) return;
    // A caption gesture belongs to this window, even for a palette called
    // from another reader. The native drag suppresses the usual input blur.
    session.caller=null;
    close({restore:true});
    if (host.contains(document.activeElement)) focus(board || $(".cm-content") || $(".reading"));
  }
  window.addEventListener("rulegraph-caption-press",dismissCaption);
  function pointerDown(ev) {
    dismissedAction=null;
    // The graph menu consumes an outside press before this capture listener.
    if (ev.defaultPrevented || !session || pending || host.contains(ev.target) || dialog.contains(ev.target) ||
        ev.target.closest(".rg-graph-menu")) return;
    if (ev.target.closest(".titlebar") && !ev.target.closest("button, input, a, select, textarea, [role=tablist]")) {
      dismissCaption();
      return;
    }
    if (readerSearch?.previewing() && ev.button===0) {
      // Navigation owns the explicit destination. Restoring on pointerdown
      // would replace the clicked tab or link before it receives its click.
      if (ev.target.closest("[role=tab][data-id], [data-doc-link]")) return;
      dismissedAction=ev.target.closest(readerActions);
      if (dismissedAction) {
        ev.preventDefault();
        ev.stopPropagation();
        close({restore:true});
        return;
      }
    }
    if (!board?.contains(ev.target) || ev.target.closest(".rg-zoom") || mode()==="codex" ||
        mode()==="find" || !active()?.doc || active()?.disabled) {
      const link=ev.target.closest("[data-open],[data-node-open]");
      if (ev.target.closest("#palette-evidence") || (link && mode()==="find" && session.collapsed &&
          (link.dataset.open || link.dataset.nodeOpen)===active()?.id)) return;
      close();
      return;
    }
    const {node,label}=canvasTarget(ev);
    if (ev.button===0 && (ev.ctrlKey || ev.shiftKey)) return;
    if (!node && !label && ev.button===0 && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) return;
    if (ev.button===2 && node && !current().state.placed.has(node)) {
      ev.preventDefault();ev.stopPropagation();
      favorite(node,ev,()=>focus(input));
      return;
    }
    if (ev.button!==0 || (!node && label!==active().id)) {
      close();
      return;
    }
    const advance=graph.previewMove(node||label,!!label);
    if (!advance) return;
    ev.preventDefault();ev.stopPropagation();
    grabbing={node,advance,x:ev.clientX,y:ev.clientY,pointer:ev.pointerId};
    board.setPointerCapture?.(ev.pointerId);
  }
  function move(ev) {
    if (!grabbing || grabbing.pointer!==ev.pointerId) return;
    ev.stopPropagation();
    const {x,y,advance}=grabbing;
    const dx=ev.clientX-x, dy=ev.clientY-y;
    if (!grabbing.moved && Math.hypot(dx,dy)<5) return;
    grabbing.moved=true;
    advance(dx,dy,ev.ctrlKey,ev.type==="pointerup");
  }
  document.addEventListener("pointerdown",pointerDown,true);
  if (board) {
    board.addEventListener("pointermove",move,true);
    board.addEventListener("pointerup",ev=>{
      if (!grabbing || grabbing.pointer!==ev.pointerId) return;
      move(ev);
      const {node,moved}=grabbing;
      grabbing=null;
      if (board.hasPointerCapture?.(ev.pointerId)) board.releasePointerCapture(ev.pointerId);
      confirm({node,manual:moved});
    },true);
    for (const type of ["pointercancel","lostpointercapture"]) board.addEventListener(type,cancelDrag,true);
    board.addEventListener("click",ev=>{
      if (!session || ev.detail || mode()==="codex" || mode()==="find") return;
      const {node,label}=canvasTarget(ev);
      if (!active()?.doc || (!node && label!==active().id)) return;
      ev.stopImmediatePropagation();
      confirm({node});
    },true);
    board.addEventListener("wheel",()=>close(),true);
  }
  // A keyboard action or CLI edit can change context without a pointerdown.
  function suspend() {
    // A search handed off by the main window paints a reader match even
    // when this window never opened its own palette.
    if (!session && !reader) return;
    // A body edit or refreshed document supersedes the confirmed result.
    // Never let an autosave reopen the list or navigate back to the match.
    if (reader && session?.collapsed) return close();
    restoreVisual();
  }
  // Keep the existing CLI command on the same read-only search as Ctrl+F.
  function find(text) {
    if (!ready()) return false;
    open("find");
    update(text);
    return true;
  }
  return {codexAction:codex.action,bind,close,refresh,suspend,forReader,isOpen:()=>!!session,isCodex:()=>mode()==="codex",find,
    findQuery:()=>mode()==="find" ? session.text : ""};
}
