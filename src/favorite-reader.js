import { $, ic, root, shortcuts } from "./common.js";
import { waitForZoom } from "./app-zoom.js";
import { pinKey, pointAt, relocate, shortcut } from "./favorite-model.js";
import { parseMarkdown, readOffset, readRange, sourcePoint, sourceOffset } from "./reader-markdown.js";

export function installFavoriteReader(history, editing, {view,dirty,selectTab,revealPoint}) {
  const title = $("#article-star"),
    tools = $("#pin-tools"),
    button = $("#position-star"),
    status = $("#position-state");
  const caret = document.createElement("i"),
    margin = document.createElement("button");
  caret.className = "favorite-caret";
  caret.hidden = true;
  margin.className = "pin-star margin-star";
  margin.innerHTML = ic("star");
  margin.hidden = true;
  const label = window.__TAURI__.window.getCurrentWindow().label;
  let data,
    channel,
    waiting = false,
    deadline,
    pinRevision,
    synced = false,
    readOnly = false,
    retry,
    active,
    repair,
    range,
    reading,
    part,
    runs=[],
    stars = new Set();
  const markers = document.createElement("div");
  markers.className = "saved-positions";
  const speak = (text) => {
    status.textContent = text;
  };
  function send(message) {
    const payload = { ...message, label, revision: data.revision };
    if (message.item) {
      const id = message.item.id;
      const source = id === data.doc.id ? data : data.extras.find(extra => extra.id === id);
      payload.sourceVersion = source?.contentVersion;
      payload.originVersion = message.item.point ? data.contentVersion : payload.sourceVersion;
    }
    channel?.postMessage(payload);
  }
  const writable = () => synced && !readOnly && !waiting;
  // A new WebView can render before the main window has supplied its
  // current pins. Retry only the read request, never a toggle or undo.
  function connect(attempt = 0) {
    clearTimeout(retry);
    if (!data || synced) return;
    if (!channel || attempt === 4) {
      speak("메인 윈도우에서 즐겨찾기를 확인한 뒤 상세 창으로 돌아오세요.");
      return;
    }
    send({ type: "ready" });
    retry = setTimeout(() => connect(attempt + 1), 500 * (attempt + 1));
  }
  const selected = () => !document.getSelection()?.isCollapsed;
  function paint() {
    if (!data) return;
    tools.dataset.ready=String(writable());
    $("#repair-cancel").hidden=!repair;
    const whole = stars.has(pinKey(data.doc));
    title.hidden = !whole;
    title.disabled = !writable() || !!repair || !whole;
    title.setAttribute("aria-pressed", String(whole));
    title.title = "문서 전체 고정 해제";
    const pinned = !!active && stars.has(pinKey(active));
    button.hidden = !pinned && !repair;
    button.disabled = !writable() || !active || (repair ? pinned : !pinned);
    button.setAttribute("aria-pressed", String(pinned));
    margin.setAttribute("aria-pressed", String(pinned));
    margin.disabled = button.disabled;
    const text = repair ? "여기로 지정" : "위치 해제";
    button.querySelector("span").textContent = margin.title = text;
    margin.setAttribute("aria-label", text);
    if (!synced) return speak("즐겨찾기 확인 중…");
    if (readOnly) return speak("저장 파일 복구 필요 · 읽기 전용");
    const key = shortcuts.keymap().effective.find((b) => b.command === "favorites.toggle")?.key;
    if (!key && !repair) return speak("설정에서 즐겨찾기 단축키를 지정하세요.");
    speak(
      active
        ? active.point.line +
            "행 " +
            active.point.column +
            "열 · " +
            (repair ? "새 위치를 확인하세요." : key + (pinned ? "로 위치 고정 해제" : "로 이 위치 고정"))
        : repair
          ? "위치 유실 · 본문에서 새 위치를 클릭하세요."
          : key +
            (whole ? "로 문서 전체 고정 해제" : "로 문서 전체 고정") +
            " · 본문을 클릭해 위치 선택",
    );
  }
  function layout() {
    caret.hidden = margin.hidden = true;
    markers.replaceChildren();
    if (!part || !reading?.isConnected || view()) return;
    const box = reading.getBoundingClientRect();
    const rect = range?.startContainer.isConnected && range.getBoundingClientRect?.();
    const occupied = new Set(rect ? [Math.round(rect.top)] : []);
    for (const key of stars) {
      const [kind, id, line, column] = JSON.parse(key);
      if (dirty(part.id) || kind !== "position" || part.id!==id || (active && pinKey(active) === key)) continue;
      const r=rangeAt({line,column});
      if(!r)continue;
      const mark = document.createElement("i");
      mark.className = "saved-position";
      markers.append(mark);
      const loc = r.getBoundingClientRect?.();
      if (!loc?.height) continue;
      const top = loc.top - box.top + reading.scrollTop;
      mark.style.cssText =
        "left:" +
        (loc.left - box.left + reading.scrollLeft) +
        "px;top:" +
        top +
        "px;height:" +
        loc.height +
        "px";
      if (occupied.has(Math.round(loc.top))) continue;
      occupied.add(Math.round(loc.top));
      const star = document.createElement("button");
      star.className = "pin-star margin-star";
      star.disabled = !writable();
      star.setAttribute("aria-pressed", "true");
      star.innerHTML = ic("star");
      star.title = line + "행 " + column + "열 · 고정 해제";
      star.setAttribute("aria-label", star.title);
      star.style.top = top + loc.height / 2 + "px";
      star.onclick = () => {
        choose({line,column});
        if (!repair) request(active, true);
      };
      markers.append(star);
    }
    if (!rect) return;
    if (!rect.height) return;
    const y = rect.top - box.top + reading.scrollTop;
    caret.style.cssText =
      "left:" +
      (rect.left - box.left + reading.scrollLeft) +
      "px;top:" +
      y +
      "px;height:" +
      rect.height +
      "px";
    margin.style.top = y + rect.height / 2 + "px";
    caret.hidden = false;
    margin.hidden = !!repair || !stars.has(pinKey(active));
  }
  function rangeAt(point){
    const offset=sourceOffset(part,point);
    return readRange($(".markdown-host"),offset);
  }
  function choose(point,reveal=false){
    if(!point)return false;
    const run=runs.find(r=>!r.unmapped && r.line===point.line && r.column<=point.column &&
      point.column<=r.column+Array.from(r.text).length);
    if(!run)return false;
    const r=rangeAt(point);
    if(!r && !view())return false;
    range=r;
    active={...shortcut(part),kind:"position",origin:data.doc.id,
      point:pointAt(run,point.column-run.column,runs)};
    paint();
    layout();
    if(reveal && r){
      const center=()=>caret.scrollIntoView?.({block:"center",inline:"nearest"});
      center();
      Promise.all([waitForZoom(),document.fonts?.ready]).then(()=>requestAnimationFrame(()=>{
        if(range===r && caret.isConnected){layout();center();}
      }));
    }
    return true;
  }
  function locate(item,reveal=true){
    return item.id===part.id && choose(relocate(item.point,runs),reveal);
  }
  function clear(){
    active=range=null;
    paint();
    layout();
  }
  function pick(ev){
    if(!data || !part || editing() || view() || selected())return;
    // Escape closes the window. The reading margin clears the text target
    // so the next Ctrl+D can still refer to the whole document.
    if(ev.target===reading && active && !repair)return clear();
    if(!ev.target.closest(".markdown-host") || ev.target.closest("button,summary,input"))return;
    const sel=document.getSelection();
    const pos=ev.detail && document.caretPositionFromPoint?.(ev.clientX,ev.clientY);
    const r=!pos && ev.detail && document.caretRangeFromPoint?.(ev.clientX,ev.clientY);
    const node=pos?.offsetNode || r?.startContainer || sel?.anchorNode;
    const offset=pos?.offset ?? r?.startOffset ?? sel?.anchorOffset;
    $(".markdown-host").focus({preventScroll:true});
    if(!choose(sourcePoint(part,readOffset(node,offset)))){
      clear();
      speak("원본 위치를 확인할 수 없습니다.");
    }
  }
  $("#repair-cancel").onclick=()=>{repair=null;clear();};
  $("#body").addEventListener("click",pick);
  window.addEventListener("keydown",ev=>{
    if(ev.key!=="Escape" || ev.defaultPrevented || ev.isComposing || selected() || $("dialog[open]"))return;
    if(!active && !repair)return;
    ev.preventDefault();
    repair=null;
    clear();
  });
  $("#body").addEventListener("keydown",ev=>{
    if(editing() || view() || !active || selected() || !ev.target.closest(".reading") ||
       ev.altKey || ev.ctrlKey || ev.shiftKey || ev.metaKey ||
       !["ArrowLeft","ArrowRight","Home","End"].includes(ev.key))return;
    const {line,column}=active.point;
    const run=runs.find(r=>r.line===line && r.column<=column && column<=r.column+Array.from(r.text).length);
    if(!run)return;
    const last=run.column+Array.from(run.text).length;
    const to=ev.key==="Home"?run.column:ev.key==="End"?last:column+(ev.key==="ArrowRight"?1:-1);
    ev.preventDefault();
    choose({line,column:Math.max(run.column,Math.min(to,last))},true);
  });
  function request(item, removeOnly = false) {
    if (!data || !item || !writable() || editing()) return;
    if (item.point && dirty(item.id))return speak("저장한 뒤 이 위치를 고정하세요.");
    if (repair && (item.id !== repair.id || item.kind !== "position")) {
      speak("같은 문서의 새 위치를 지정하세요.");
      return;
    }
    const expected = stars.has(pinKey(item));
    if (!repair && removeOnly && !expected) return;
    waiting=true;
    paint();
    deadline=setTimeout(()=>{
      if (!waiting) return;
      waiting=false;
      synced=false;
      paint();
      speak("고정 결과를 확인할 수 없습니다. 목록을 다시 불러옵니다.");
      connect();
    },5000);
    send(repair ? {type:"repair",item,key:pinKey(repair)} :
      expected ? {type:"unpin",item,pinRevision} : {type:"toggle",item,expected:false});
  }
  title.onclick = () => {
    if (!repair && data) request(shortcut(data.doc), true);
  };
  button.onclick = margin.onclick = () => request(active, true);
  shortcuts.commands.register({
    id: "favorites.toggle",
    title: "즐겨찾기 추가·해제",
    allowInInput: key=>!!view()?.hasFocus && key.includes("+"),
    enabled: (ctx) => ctx.detailView && !ctx.searchPreview && !ctx.menuOpen && writable() && !editing() && !repair && !selected(),
    run(){
      if(view()?.hasFocus){
        if(dirty(part.id))return speak("저장한 뒤 이 위치를 고정하세요.");
        if(!choose(sourcePoint(part,view().state.selection.main.head)))return speak("원본 위치를 확인할 수 없습니다.");
      }
      request(active || shortcut(data.doc));
    },
  });
  let pending;
  function replay(token, redo) {
    if (!writable() || !channel) throw Error("즐겨찾기 연결 확인");
    return new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>finish("응답 확인 필요"), 5000);
      function finish(error) {
        clearTimeout(timer);
        pending = null;
        if (error) reject(Error(error));
        else resolve();
      }
      pending = {token,redo,finish};
      send({type:redo ? "redo" : "undo", token});
    });
  }
  function receive({ data: msg }) {
    if (!data || (msg.label && msg.label !== label)) return;
    if (waiting && msg.label===label && (msg.type==="record" || msg.type==="error")) {
      clearTimeout(deadline);
      waiting=false;
      paint();
    }
    if (msg.type === "record" && msg.label === label) {
      const {token,command}=msg;
      history.record({command,apply:redo=>replay(token,redo),
        release:()=>{ if (data) send({type:"release",token}); }});
    }
    if (pending && msg.type==="applied" && msg.token===pending.token && msg.redo===pending.redo)
      pending.finish();
    if (pending && msg.type==="error" && (!msg.token || pending.token===msg.token))
      pending.finish(msg.message);
    if (msg.type === "state") {
      if (msg.revision !== data.revision) {
        if (synced) {
          synced = false;
          paint();
          layout();
          connect();
        }
        return;
      }
      clearTimeout(retry);
      synced = true;
      readOnly = msg.readOnly;
      pinRevision = msg.pinRevision;
      stars = new Set(msg.keys);
      paint();
      layout();
    }
    if (msg.type === "error") speak(msg.message);
    if (msg.type === "repaired") {
      repair = null;
      paint();
      speak("위치를 다시 지정했습니다.");
    }
    if (msg.type === "locate") {
      if(msg.item.id!==part?.id && !selectTab(msg.item.id))return;
      $(".markdown-host").focus({preventScroll:true});
      if(document.hasFocus())root.classList.remove("window-blurred");
      if (msg.item.lost || !locate(msg.item)) {
        active = range = null;
        repair = msg.item;
        title.disabled = true;
        paint();
        layout();
      }else revealPoint(sourceOffset(part,active.point));
      send({ type: "located", point: active?.point, lost: !active });
    }
  }
  const observer = new ResizeObserver(layout);
  window.addEventListener("focus", () => connect());
  function bind(next,shown,old,savedRepair) {
    clearTimeout(retry);
    if(!next || data?.project!==next.project || data.revision!==next.revision || data.doc.id!==next.doc.id)
      synced=false;
    if(!next || data?.project!==next.project){
      pending?.finish("문서 연결 종료");
      channel?.close();
      channel=null;
      stars.clear();
    }
    if(!next || part?.id!==shown?.id)
      repair=next && savedRepair?.id===shown?.id ? savedRepair : null;
    data=next;
    part=shown;
    active=range=null;
    observer.disconnect();
    tools.hidden=!next;
    title.hidden=title.disabled=true;
    if(!next)return;
    reading=$(".reading");
    observer.observe($(".markdown-host"));
    if(typeof part?.body==="string"){
      const mapped=parseMarkdown(part).runs;
      // Prefer the same run boundaries as the native pin reconciler.
      runs=!dirty(part.id) && part.runs?.length ? part.runs : mapped;
    }else runs=[];
    reading.append(caret, margin, markers);
    if (!channel && typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("rulegraph.favorites." + data.project);
      channel.onmessage = receive;
    }
    if (!old || !part || !locate(old,false)) {
      paint();
      layout();
    } else if (!dirty(part.id) && stars.has(pinKey(old)) && pinKey(old)!==pinKey(active)) {
      send({ type: "relocated", from: pinKey(old), id: old.id, point: active.point });
    }
    connect();
  }
  window.addEventListener(
    "pagehide",
    () => {
      clearTimeout(retry);
      clearTimeout(deadline);
      if (data) send({type:"release-all"});
      observer.disconnect();
      channel?.close();
    },
    { once: true },
  );
  bind.requesting=()=>waiting;
  bind.active=()=>active;
  bind.layout=layout;
  bind.pendingRepair=()=>repair;
  bind.invalidate=()=>{synced=false;paint();};
  bind.clear=clear;
  return bind;
}
