import { $, $$, ic, shortcuts } from "./common.js";
import { waitForZoom } from "./app-zoom.js";
import { pinKey, pointAt, relocate, shortcut } from "./favorite-model.js";

// Connect parser-provided literal text runs to the real text nodes. Skipping
// markup here preserves the structure used by selection, copying and F14.
function mapText(article, runs) {
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const parts = [];
  let node;
  while ((node = walker.nextNode())) {
    if (!node.parentElement.closest(".node-description")) parts.push(node);
  }
  const mapped = [];
  let i = 0,
    start = 0;
  for (const run of runs || []) {
    // A rejected image inserts a literal warning into the DOM. Search
    // forwards without consuming the rest of the article on a mismatch.
    let j = i,
      at = -1;
    while (j < parts.length && (at = parts[j].data.indexOf(run.text, j === i ? start : 0)) < 0) j++;
    if (j === parts.length) continue;
    i = j;
    if (!run.unmapped) mapped.push({ node: parts[i], start: at, run });
    start = at + run.text.length;
    if (start === parts[i].length) {
      i++;
      start = 0;
    }
  }
  return mapped;
}

export function installFavoriteReader(history, editing) {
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
    documents = [],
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
      payload.originVersion = data.contentVersion;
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
            (repair ? "새 위치를 확인하세요." : key + " · Esc로 커서 해제")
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
    if (!reading?.isConnected) return;
    const box = reading.getBoundingClientRect();
    const rect = range?.startContainer.isConnected && range.getBoundingClientRect?.();
    const occupied = new Set(rect ? [Math.round(rect.top)] : []);
    for (const key of stars) {
      const [kind, id, line, column] = JSON.parse(key);
      if (kind !== "position" || (active && pinKey(active) === key)) continue;
      const doc = documents.find((d) => d.info.id === id);
      const entry = doc?.parts.find(
        (p) =>
          p.run.line === line &&
          p.run.column <= column &&
          column <= p.run.column + Array.from(p.run.text).length,
      );
      if (!entry) continue;
      const at = Array.from(entry.run.text)
        .slice(0, column - entry.run.column)
        .join("").length;
      const r = document.createRange();
      r.setStart(entry.node, entry.start + at);
      r.collapse(true);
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
        choose(doc, entry, at);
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
  function choose(doc, entry, offset, reveal = false) {
    const { node, start, run } = entry;
    const prefix = run.text.slice(0, offset);
    active = {
      ...shortcut(doc.info),
      kind: "position",
      origin: data.doc.id,
      point: pointAt(run, Array.from(prefix).length, doc.runs),
    };
    range = document.createRange();
    range.setStart(node, start + prefix.length);
    range.collapse(true);
    paint();
    layout();
    if (reveal) {
      const target = range;
      const center = () => caret.scrollIntoView?.({ block: "center", inline: "nearest" });
      center();
      // The native reader can finish zooming after its first paint. Wait
      // for the final text metrics without stealing a later cursor choice.
      Promise.all([waitForZoom(), document.fonts?.ready]).then(() =>
        requestAnimationFrame(() => {
          if (range !== target || !caret.isConnected) return;
          layout();
          center();
        }),
      );
    }
  }
  function locate(item) {
    const doc = documents.find((d) => d.info.id === item.id);
    if (!doc) return false;
    const target = relocate(item.point, doc.runs);
    if (!target) return false;
    const entry = doc.parts.find(
      ({ run }) =>
        run.line === target.line &&
        run.column <= target.column &&
        run.column + Array.from(run.text).length >= target.column,
    );
    if (!entry) return false;
    const offset = Array.from(entry.run.text)
      .slice(0, target.column - entry.run.column)
      .join("").length;
    choose(doc, entry, offset, true);
    return true;
  }
  function pick(ev) {
    if (!data || editing() || !ev.target.closest(".markdown") || selected()) return;
    const selection = document.getSelection();
    const pos = ev.detail && document.caretPositionFromPoint?.(ev.clientX, ev.clientY);
    const cursor = !pos && ev.detail && document.caretRangeFromPoint?.(ev.clientX, ev.clientY);
    const node = pos?.offsetNode || cursor?.startContainer || selection?.anchorNode;
    const offset = pos?.offset ?? cursor?.startOffset ?? selection?.anchorOffset;
    for (const doc of documents) {
      const entry = doc.parts.find(
        (p) => p.node === node && p.start <= offset && offset <= p.start + p.run.text.length,
      );
      if (entry) {
        choose(doc, entry, offset - entry.start);
        return;
      }
    }
    active = range = null;
    paint();
    layout();
    speak("원본 위치를 확인할 수 없습니다.");
  }
  $("#body").addEventListener("click", pick);
  window.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape" || ev.defaultPrevented || ev.isComposing || !active || repair || selected())
      return;
    ev.preventDefault();
    active = range = null;
    paint();
    layout();
  });
  $("#body").addEventListener("keydown", (ev) => {
    if (
      editing() || !active ||
      !range ||
      selected() ||
      ev.altKey ||
      ev.ctrlKey ||
      ev.shiftKey ||
      ev.metaKey ||
      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)
    )
      return;
    const doc = documents.find((d) => d.info.id === active.id);
    const entry = doc?.parts.find(
      (p) =>
        p.node === range.startContainer &&
        p.start <= range.startOffset &&
        range.startOffset <= p.start + p.run.text.length,
    );
    if (!entry) return;
    ev.preventDefault();
    const chars = Array.from(entry.run.text);
    const i =
      ev.key === "Home"
        ? 0
        : ev.key === "End"
          ? chars.length
          : Math.max(0, active.point.column - entry.run.column + (ev.key === "ArrowRight" ? 1 : -1));
    choose(doc, entry, chars.slice(0, i).join("").length, true);
  });
  function request(item, removeOnly = false) {
    if (!data || !item || !writable() || editing()) return;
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
    enabled: (ctx) => ctx.detailView && writable() && !editing() && !repair && !selected(),
    run: () => request(active || shortcut(data.doc)),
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
      if (msg.item.lost || !locate(msg.item)) {
        active = range = null;
        repair = msg.item;
        title.disabled = true;
        paint();
        layout();
      }
      send({ type: "located", point: active?.point, lost: !active });
    }
  }
  const observer = new ResizeObserver(layout);
  window.addEventListener("focus", () => connect());
  function bind(next) {
    clearTimeout(retry);
    synced = false;
    const old = data?.project === next?.project ? active : null;
    if (!next || data?.project !== next.project) {
      pending?.finish("문서 연결 종료");
      channel?.close();
      channel = null;
      stars.clear();
      repair = null;
    }
    data = next;
    active = range = null;
    observer.disconnect();
    tools.hidden = !next;
    title.hidden = true;
    title.disabled = true;
    if (!next) return;
    reading = $("#body .reading");
    const info = [next.doc, ...next.extras.map((a) => ({ id: a.id, name: a.title, file: a.file }))];
    documents = $$("#body .markdown").map((el, i) => {
      observer.observe(el);
      el.tabIndex = 0;
      const runs = (i ? next.extras[i - 1].runs : next.runs) || [];
      return { info: info[i], runs, parts: mapText(el, runs) };
    });
    reading.append(caret, margin, markers);
    if (!channel && typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("rulegraph.favorites." + data.project);
      channel.onmessage = receive;
    }
    if (!old || !locate(old)) {
      paint();
      layout();
    } else if (stars.has(pinKey(old))) {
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
  return bind;
}
