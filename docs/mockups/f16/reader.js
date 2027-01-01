const root = $("#rg-workbench"), stage = $("#stage");
const scene = $("#scene"), sourceBox = $("#source");
const windows = new Map(), folded = new Set();
let source = "base", pins, recent, order, active, serial, node, rule, tab;
let focusHome = "", mainScroll = [0,0], composing = false;
const frameOf = num => $(`[data-win="${num}"]`);
const current = () => windows.get(active);
window.addEventListener("blur",()=>root.classList.add("window-blurred"));
window.addEventListener("focus",()=>root.classList.remove("window-blurred"));
const tell = message => { $("#event").textContent = message; };
const fresh = (id, parent = null) => ({
  id, host:id, origin: docs[id].nodes ? id : (parent?.origin || null),
  point: null, scroll: {}, expanded: [], focus: "", jump: "",
});
// "host" supplies the claim and report. "id" identifies the actual Markdown
// being read, including a shared note opened in the right-hand tab strip.
const hostOf = page => problem(page.host) ? page.id : page.host;
const narrow = matchMedia("(max-width: 785px)");

function addRecent(id) {
  recent = recent.filter(item => item.id !== id);
  recent.unshift({id, time: new Date().toLocaleTimeString("ko-KR", {hour12:false,hour:"2-digit",minute:"2-digit"})});
}
function foreground(num) {
  active = num;
  if (!num) return;
  const w = windows.get(num);
  w.minimized = false;
  order = order.filter(k => k !== num).concat(num);
}
function openDoc(id, owner = null, trigger = "") {
  if (problem(id)) { tell(why(id)); return; }
  const num = ++serial;
  const w = {num, ...paneWidth.initial(), owners: owner ? [owner.num, ...owner.owners] : [], trigger,
    original: owner?.page, page: fresh(id, owner?.page), past: [], future: []};
  windows.set(num, w);
  foreground(num);
  addRecent(id);
  return w;
}
function follow(w, id, asTab = false) {
  if (problem(id)) { tell(why(id)); return false; }
  if (w.page.id === id) return false;
  const prior = w.page, next = fresh(id, prior);
  if (asTab) {
    next.host = prior.host;
    const sameTab = p => p.host === next.host && p.id === id;
    const last = w.past.findLast(sameTab) || w.future.findLast(sameTab);
    if (last) {
      next.point = last.point && {...last.point};
      next.jump = last.jump;
      next.selection = last.selection;
      if (last.scroll.reading) next.scroll.reading = {...last.scroll.reading};
    }
    next.expanded = prior.expanded;
    if (prior.scroll.facts) next.scroll.facts = {...prior.scroll.facts};
  }
  w.past.push(prior);
  w.future = [];
  w.page = next;
  w.repair = null;
  addRecent(id);
  return true;
}
function travel(w, dir) {
  const [from, to] = dir === "back" ? [w.past, w.future] : [w.future, w.past];
  if (!from.length) return;
  const next = from.at(-1);
  if (problem(next.id)) { tell(why(next.id)); return; }
  to.push(w.page);
  w.page = from.pop();
  w.repair = null;
  draw();
  focusReader(w, w.page.focus);
  tell(`#${w.num} · ${docs[w.page.id].name} · 이전 ${w.past.length} · 다음 ${w.future.length}`);
}
function closeReader(w) {
  const target = w.owners.find(num => windows.has(num));
  windows.delete(w.num);
  foreground(target || 0);
  draw();
  if (!target) {
    const selector = w.owners.length ? focusHome : w.trigger;
    if (selector) $(selector, stage)?.focus({preventScroll:true});
  } else {
    const owner = windows.get(target);
    focusReader(owner, w.original === owner.page ? w.trigger : "");
  }
  tell(`닫기 · ${target ? "#" + target : "메인 윈도우"}`);
}

// Only the latest visible pair is tiled. Other readers stay in the mock taskbar.
function visible() {
  if (!current()) return [];
  const ids = order.filter(num => windows.has(num) && !windows.get(num).minimized);
  return ids.slice(current().max || narrow.matches ? -1 : -2)
    .sort((a,b) => a-b).map(num => windows.get(num));
}
function frame(w) {
  const id = hostOf(w.page), d = docs[id], error = problem(id);
  const controls = `<div class="journey">
    ${press("back","arrowBack","뒤로 가기 · Alt+←",w.past.length ? "" : "disabled")}
    ${press("next","arrowNext","앞으로 가기 · Alt+→",w.future.length ? "" : "disabled")}</div>`;
  return `<section class="rg-window reader" data-win="${w.num}" aria-label="상세 창 #${w.num} · ${d.name}">
    <div class="titlebar" role="group" aria-label="창 제목 표시줄">
      <header class="strip">
        <div class="reader-id">
          ${controls}
          <h2 title="${d.name} · ${file(id)}">${d.name}</h2>
          ${press("whole","star","문서 전체 고정 해제","hidden")}
          ${!error ? badge(id,true) : ""}
        </div>
        <button class="mode" data-act="mode" aria-keyshortcuts="Control+e"
          aria-label="${w.editing ? "열람" : "편집"}"
          title="${w.editing ? "열람" : "편집"} 모드로 전환 · Ctrl+E"
          ${problem(w.page.id) || w.repair ? "disabled" : ""}>${ic(w.editing ? "bookOpen" : "pencil")}</button>
      </header>
      ${titleFind.field(w.num)}
      ${press("min","minimal","최소화")}
      ${press("max",w.max ? "stacked" : "maximum",w.max ? "복원" : "최대화")}
      ${press("close","close","닫기")}
    </div>
    ${error ? `<section class="unavailable"><strong class="warn">${error}</strong><p>${why(id)}</p>
      <button class="jump" data-act="retry">다시 확인</button></section>` :
      `${d.nodes ? original(id) : ""}
      ${paper(w,id)}
      <footer><span class="point-status"></span>
        ${w.repair ? '<button data-act="cancel">취소</button><button data-act="repair" disabled>여기로 지정</button>' : ""}
        <rg-number-slider class="width-control" unit="px" wheel-step="10">
          <label for="width-${w.num}">문서 폭</label>
          <input class="width-slider" id="width-${w.num}" type="range" aria-label="문서 폭">
          <button type="button" class="width-value" title="기본 문서 폭으로 복원" aria-label="기본 문서 폭으로 복원"></button>
        </rg-number-slider>
      </footer>`}
  </section>`;
}
function boundaryRow() {
  const i = rawText("c").split("\n").findIndex(line => /^#+\s+경계 사례/.test(line));
  return i < 0 ? -1 : i + firstLine.c;
}
function taskbar() {
  $("#tasks").innerHTML = `<button data-task="0" aria-pressed="${!active}">${ic("graph")}발전 설비 · 메인</button>` +
    [...windows.values()].map(w =>
      `<button data-task="${w.num}" aria-pressed="${w.num === active}">#${w.num}　${docs[w.page.id].name}${w.minimized ? " · 최소화" : ""}</button>`).join("");
  for (const f of $$(".reader")) f.classList.toggle("active", Number(f.dataset.win) === active);
  $("#cycles").hidden = !$(".reader.active .doc-tabs");
  const bar = $("#tasks"), selected = $("[aria-pressed=true]",bar);
  if (selected) {
    const x = selected.getBoundingClientRect().left - bar.getBoundingClientRect().left;
    bar.scrollLeft += Math.min(0,x) + Math.max(0,x + selected.offsetWidth - bar.clientWidth);
  }
}
function focusReader(w, trigger = "") {
  const f = frameOf(w.num);
  if (!f) return;
  const target = (trigger && $(trigger, f)) || $(".paper", f) || $("[data-act=retry]", f);
  target.focus({preventScroll:true});
}
function scrollParts(f) {
  return [$(".facts",f), $(".reading",f)];
}
// Route keys and the mock controls through the same activation as a plain
// tab click. This keeps navigation history, focus and reading positions in sync.
function cycleDocument(step) {
  const tabs = $$(".reader.active .doc-tab");
  const index = tabs.findIndex(btn => btn.ariaSelected === "true");
  if (index < 0 || tabs.length < 2) return false;
  for (let distance = 1; distance < tabs.length; distance++) {
    const target = tabs[(index + step * distance + tabs.length) % tabs.length];
    if (!problem(target.dataset.go)) {
      target.click();
      break;
    }
  }
  return true;
}
function panTabs(rail, dx) {
  rail.scrollLeft += dx;
  const end = rail.scrollWidth - rail.clientWidth;
  rail.previousElementSibling.disabled = rail.scrollLeft < 1;
  rail.nextElementSibling.disabled = rail.scrollLeft >= end - 1;
}
function fitTabs() {
  for (const rail of $$(".doc-tabs")) {
    const prev = rail.previousElementSibling, next = rail.nextElementSibling;
    prev.hidden = next.hidden = true;
    if (rail.scrollWidth <= rail.clientWidth + 1) continue;
    prev.hidden = next.hidden = false;
    const tab = $('[aria-selected=true]',rail).getBoundingClientRect();
    const box = rail.getBoundingClientRect();
    panTabs(rail, Math.min(0,tab.left-box.left) + Math.max(0,tab.right-box.right));
  }
}
stage.addEventListener("scroll", ev => {
  if (ev.target.matches(".doc-tabs")) panTabs(ev.target,0);
},true);
function capture() {
  if ($(".home")) mainScroll = [$("#rg-lib").scrollTop, $(".rg-side").scrollTop];
  for (const f of $$(".reader")) {
    const w = windows.get(+f.dataset.win);
    if (!w || !$(".paper",f)) continue;
    const p = w.page;
    const editor = editors.get($(".md",f));
    if (editor) {
      const range = editor.state.selection.main;
      p.selection = [range.anchor,range.head];
    }
    p.expanded = $$("details", f).map(el => el.open);
    for (const pane of scrollParts(f)) {
      const top = pane.getBoundingClientRect().top;
      const at = $$("[data-k]",pane).filter(el => el.getBoundingClientRect().top <= top+1)
        .sort((a,b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).at(-1);
      p.scroll[pane.className] = {y:pane.scrollTop, key:at?.dataset.k,
        dy:at ? top - at.getBoundingClientRect().top : 0};
    }
  }
}
function jump(w, key) {
  const f = frameOf(w.num);
  const el = $(`[data-k="${key === "boundary" ? "row-" + boundaryRow() : key}"]`, f);
  if (!el) return;
  const pane = el.closest(".facts,.reading");
  pane.scrollTop += el.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8;
  $$(".target",f).forEach(item => item.classList.remove("target"));
  el.classList.add("target");
  w.page.jump = key;
}
function restore(w) {
  const f = frameOf(w.num), p = w.page;
  if (!$(".paper", f)) return;
  $$("details", f).forEach((el,i) => {
    if (i < p.expanded.length && !el.closest(".markdown")) el.open = !!p.expanded[i];
  });
  for (const pane of scrollParts(f)) {
    const pos = p.scroll[pane.className];
    if (!pos) continue;
    const el = pos.key && $(`[data-k="${pos.key}"]`, pane);
    pane.scrollTop = el && pos.y ? el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pos.dy : pos.y;
  }
  if (p.jump) {
    if (!Object.keys(p.scroll).length) jump(w, p.jump);
    else $(`[data-k="${p.jump === "boundary" ? "row-" + boundaryRow() : p.jump}"]`,f)?.classList.add("target");
  }
}
function draw() {
  paneWidth.finish(true);
  bodySearch.reset();
  for (const host of $$(".md",stage)) editors.get(host)?.destroy();
  const list = visible();
  root.classList.toggle("workspace", !active);
  stage.classList.toggle("pair",list.length > 1);
  stage.innerHTML = active ? list.map(frame).join("") : home();
  appearance.sync();
  taskbar();
  if (!active) {
    $("#rg-lib").scrollTop = mainScroll[0];
    $(".rg-side").scrollTop = mainScroll[1];
    graph($(".rg-board"));
  }
  for (const w of list) {
    paneWidth.documentSize(frameOf(w.num));
    const editor = $(".md",frameOf(w.num));
    if (editor) bindEditor(w,editor);
    titleFind.restore(w);
    restore(w);
  }
  paneWidth.sync();
  fitTabs();
  paint();
}

function samePoint(a,b) {
  if (!a || !b) return !a && !b;
  return !a.missing && !b.missing && a.row === b.row && a.col === b.col;
}
function saved(page, point) {
  return pins.find(item => item.id === page.id && samePoint(item.point, point));
}
function rangeAt(f, point) {
  if (!point || point.missing) return;
  const editor = editors.get($(".md",f));
  if (editor) return liveRange(editor,windows.get(+f.dataset.win).page.id,point);
  const span = $$(`[data-row="${point.row}"]`,f).find(el =>
    +el.dataset.col <= point.col && +el.dataset.col + characters(el.textContent) >= point.col);
  if (!span?.firstChild) return;
  const r = document.createRange();
  r.setStart(span.firstChild, Array.from(span.textContent).slice(0, point.col - span.dataset.col).join("").length);
  r.collapse(true);
  return r;
}
function pointAtText(target, x, y) {
  const editor = editors.get(target.closest(".md"));
  if (editor) {
    const w = windows.get(+target.closest(".reader").dataset.win);
    return livePoint(editor,w.page.id,editor.posAtCoords({x,y}));
  }
  const span = target.closest("[data-row]");
  if (!span) return;
  const caret = document.caretPositionFromPoint?.(x,y);
  const fallback = !caret && document.caretRangeFromPoint?.(x,y);
  const textNode = caret?.offsetNode || fallback?.startContainer;
  if (textNode !== span.firstChild) return;
  const offset = caret?.offset ?? fallback.startOffset;
  return {row:+span.dataset.row,col:+span.dataset.col + characters(textNode.data.slice(0, offset))};
}
function place(f, target, x, y) {
  if (!getSelection().isCollapsed) return;
  const point = pointAtText(target,x,y);
  if (!point) return;
  const w = windows.get(+f.dataset.win);
  w.page.point = point;
  w.page.selection = null;
  w.page.jump = "";
  $$(".target",f).forEach(el => el.classList.remove("target"));
  $(".paper",f).focus({preventScroll:true});
  paint();
}
function paint() {
  for (const w of visible()) {
    const f = frameOf(w.num), p = w.page, point = p.point;
    if (!f) continue;
    const box = $(".markdown",f);
    const host = hostOf(p);
    const title = $("[data-act=whole]",f), pinned = !!saved({id:host},null);
    title.hidden = !pinned;
    title.setAttribute("aria-pressed",String(pinned));
    title.title = title.ariaLabel = docs[host].name + " 전체 고정 해제";
    title.disabled = !!w.repair || !!problem(host);
    if (!box) continue;
    const exact = !!rangeAt(f,point), has = exact && !!saved(p,point);
    if (w.repair) $("[data-act=repair]",f).disabled = !exact || has;
    const status = $(".point-status",f);
    const live = !!$(".md",f);
    const note = w.repair ? "위치 유실 · 새 위치를 선택하세요." :
      point && !exact ? "위치 유실 · 즐겨찾기에서 새 위치를 지정하세요." :
      "";
    const origin = p.origin && p.origin !== host ? `출발 명제 · ${docs[p.origin].name}${problem(p.origin) ? " 삭제됨" : ""}　` : "";
    status.title = status.textContent = origin + (exact ? positionText(p.id,point) : note);
    status.hidden = !status.textContent || (live && !origin && !note);
    const marks = $(".marks",f);
    marks.replaceChildren();
    const area = box.getBoundingClientRect(), occupied = new Set();
    for (const pos of [point, ...pins.filter(item => item.id === p.id && item.point && !samePoint(point,item.point)).map(pin => pin.point)]) {
      const rect = rangeAt(f,pos)?.getBoundingClientRect();
      if (!rect?.height) continue;
      const mark = document.createElement("i"), selected = pos === point;
      mark.className = selected ? "cursor" : "saved";
      mark.style.cssText = `left:${rect.left-area.left}px;top:${rect.top-area.top}px;height:${rect.height}px`;
      if (!live || !selected) marks.append(mark);
      if (selected && !has) continue;
      if (occupied.has(Math.round(rect.top))) continue;
      occupied.add(Math.round(rect.top));
      const star = document.createElement("button");
      star.innerHTML = ic("star");
      star.dataset.point = pos.row + "," + pos.col;
      star.setAttribute("aria-pressed","true");
      star.title = star.ariaLabel = positionText(p.id,pos) + " · 위치 해제";
      star.style.top = rect.top - area.top + rect.height/2 + "px";
      star.disabled = !!w.repair;
      marks.append(star);
    }
  }
}
function togglePin(w, point) {
  const p = point ? w.page : {id:hostOf(w.page),origin:w.page.origin};
  if (problem(p.id) || (point && !rangeAt(frameOf(w.num),point))) return;
  const item = saved(p,point);
  if (w.repair) {
    if (!point || item) return;
    w.repair.point = {...point};
    w.repair = null;
    draw();
  } else if (item) {
    pins.splice(pins.indexOf(item),1);
  } else {
    pins.push({id:p.id,origin:p.origin,point:point ? {...point} : null});
  }
  paint();
  tell(`즐겨찾기 ${pins.length}개 · ${docs[p.id].name} ${point ? positionText(p.id,point) : "전체"} ${item ? "해제" : "고정"}`);
}
function openPin(index) {
  const pin = pins[index];
  if (docs[pin.id].art && !pin.point) {
    node = pin.id;
    rule = "";
    draw();
    return;
  }
  const w = openDoc(pin.id, null, `[data-pin="${index}"]`);
  if (!w) return;
  w.page.origin = pin.origin;
  if (pin.point?.missing) w.repair = pin;
  else if (pin.point) w.page.point = {...pin.point};
  draw();
  focusReader(w);
  $(".cursor",frameOf(w.num))?.scrollIntoView({block:"center"});
  tell(w.repair ? "위치 유실 · 문장을 다시 선택한 뒤 ‘여기로 지정’을 누르세요." : "즐겨찾기에서 열었습니다.");
}

function sourceOffset(id, point) {
  const lines = rawText(id).split("\n"), row = point.row - firstLine[id];
  if (point.missing || lines[row] === undefined) return;
  const start = row === 0 ? 0 : lines.slice(0,row).join("\n").length + 1;
  return start + Array.from(lines[row]).slice(0,point.col-1).join("").length;
}
function toggleEditor(w) {
  if (w.repair || problem(w.page.id)) return;
  capture();
  w.editing = !w.editing;
  draw();
  const f = frameOf(w.num);
  if (w.editing) {
    editors.get($(".md",f))?.focus();
  } else focusReader(w,".reading");
  tell(w.editing ? "편집 모드 · Markdown 본문만 바뀝니다. 파일에는 저장하지 않습니다." : "열람 모드 · Ctrl+E로 다시 편집");
}
function refresh(changes, editedId, editChanges) {
  capture();
  const before = Object.fromEntries(Object.keys(docs).map(id => [id,rawText(id)]));
  changes();
  parsed.clear();
  const points = [...pins];
  for (const w of windows.values()) points.push(...w.past, w.page, ...w.future);
  for (const p of points) {
    const id = p.id;
    if (before[id] === rawText(id)) continue;
    const a = before[id].split("\n"), b = rawText(id).split("\n");
    relocate(p.point,a,b,firstLine[id]);
    if (p.point && !runAt(id,p.point)) p.point.missing = true;
    for (const pos of Object.values(p.scroll || {})) {
      if (!pos.key?.startsWith("row-")) continue;
      const anchor = {row:+pos.key.slice(4),col:1};
      relocate(anchor,a,b,firstLine[id]);
      if (anchor.missing) {
        pos.y = 0;
        pos.key = "";
        p.displaced = true;
      } else pos.key = "row-" + anchor.row;
    }
  }
  if (editedId) {
    for (const w of visible()) {
      if (w.page.id !== editedId && !rawText(w.page.id).includes("![[")) continue;
      const f = frameOf(w.num), body = $(".markdown",f);
      if (!body) continue;
      const editor = editors.get($(".md",f));
      if (editor) {
        if (w.page.id !== editedId) {
          editor.dispatch({selection:editor.state.selection});
          continue;
        }
        const text = rawText(editedId);
        if (editor.state.doc.toString() !== text) {
          editor.dispatch({changes:editChanges || {from:0,to:editor.state.doc.length,insert:text},
            annotations:CM.Transaction.addToHistory.of(false)});
        }
        continue;
      }
      body.innerHTML = readMarkup(w.page.id).html + '<div class="marks"></div>';
      restore(w);
    }
    titleFind.refreshText(editedId);
    requestAnimationFrame(paint);
  } else draw();
  const displaced = current()?.page.displaced;
  tell(displaced ? "읽던 위치를 확인할 수 없어 해당 영역의 처음을 표시합니다." :
    pins.some(p => p.point?.missing) ? "위치 유실 · 즐겨찾기에서 위치를 다시 지정할 수 있습니다." :
    (editedId ? "본문 편집" : sourceBox.selectedOptions[0].textContent) + " · 열린 문서 갱신");
  if (current()) current().page.displaced = false;
}
$("#undo-text").onclick = () => {
  const w = current();
  if (w) refresh(() => { delete drafts[w.page.id]; });
};
sourceBox.onchange = () => refresh(() => { source = sourceBox.value; drafts = {}; });
$("#more").onclick = () => {
  $("#tools").hidden = !$("#tools").hidden;
  $("#more").setAttribute("aria-expanded", String(!$("#tools").hidden));
};
$("#theme").onclick = () => appearance.flip();

function start(showTheme = false) {
  titleFind.reset();
  windows.clear();
  folded.clear();
  pins = []; recent = []; order = []; active = serial = tab = 0;
  node = "t"; rule = "c"; focusHome = '[data-new="c"].rg-open-doc'; mainScroll = [0,0];
  drafts = {};
  const demo = scene.value;
  source = sourceBox.value = "base";
  const w = demo === "main" ? null : openDoc("c", null, focusHome);
  $("#palette-demo").hidden = demo !== "palette";
  $("#width-demo").hidden = demo !== "widths";
  $("#hint").hidden = demo === "palette" || demo === "widths";
  if (demo === "palette") {
    appearance.selectPalette();
    drafts.c = paletteExample;
  }
  if (demo === "syntax") {
    w.editing = !showTheme;
    drafts.c = syntaxExample;
  }
  if (demo === "inline") {
    w.editing = true;
    drafts.c = [
      "## 강화한 터빈의 출력은 왜 문제가 될까?",
      "[[증기터빈]]에 [[강화 효과|30% 강화]]를 적용하면 출력이 100 kW에서 130 kW로 늘어난다.",
      "같은 수의 [[석유 발전기]]를 가동할 때 허용 상한은 125 kW다.",
      "강화율에 따라 달라지는 값은 [[강화율별 시뮬레이션|비교표]]에서 확인한다.",
      "### 설계 의도",
      "기존 설비를 강화하더라도 [[석유 공급망 설계|새 공급망]]에 투자할 이유가 남아야 한다.",
    ].join("\n\n");
  }
  if (demo === "pair") {
    const two = openDoc("c", null, focusHome);
    two.page.jump = "boundary";
    two.page.point = {row:19,col:1};
  }
  if (demo === "shared") {
    follow(w,"simulation",true);
    w.page.point = {row:13,col:1};
    pins.push({id:"simulation",point:{...w.page.point},origin:"c"});
    const other = openDoc("b",null,'[data-new="b"]');
    follow(other,"simulation",true);
    other.page.point = {row:13,col:1};
  }
  if (demo === "edit") {
    w.page.jump = "boundary";
    w.page.point = {row:19,col:1};
    pins.push({id:"c",point:{...w.page.point},origin:"c"});
  }
  if (demo === "broken") {
    w.page.jump = "boundary";
    w.future.push(fresh("b"));
    addRecent("b");
    source = sourceBox.value = "missing";
  }
  $("#hint").textContent = ({
    read: "연필 또는 Ctrl+E로 본문을 직접 편집하세요. 펼친 책을 누르면 열람 모드로 돌아갑니다.",
    find: "현재 창의 모든 탭에서 찾습니다. ‘석유 공급망 설계’를 선택하면 해당 문단으로 이동합니다.",
    syntax: "제목과 굵은 구절에 커서를 옮겨 보세요. Ctrl+E로 주석, 수식, 표가 열람과 편집에서 어떻게 보이는지 비교할 수 있습니다.",
    inline: "문장에 [[를 입력해 문서를 고르세요. 펼친 책 또는 Ctrl+E로 열람 모드로 돌아갑니다.",
    many: "탭이 많을 때는 양끝의 화살표로 목록을 넘기세요. 탭에 포커스를 두고 Home과 End로 처음과 끝을 확인할 수 있습니다.",
    main: "증기터빈을 선택하고 설명 패널에서 ‘출력 상한’ 옆 ↗를 누르세요. ‘설명 ↗’는 노드 문서입니다.",
    pair: "같은 문서 두 창입니다. #1에서만 링크를 열고 ←를 누른 뒤 #2의 경계 사례와 대조하세요.",
    shared: "출력 상한과 강화 효과에서 연 같은 문서입니다. 한쪽의 별을 해제하면 양쪽에 반영됩니다.",
    edit: "19행에 고정했습니다. ‘원본 시험’에서 5행 추가와 문단 삭제를 각각 확인해 보세요.",
    broken: "시뮬레이션을 열어 보세요. 실패해도 →와 읽던 자리는 유지됩니다. ‘변경 없음’으로 복구할 수 있습니다.",
  })[demo] || "";
  draw();
  tell(demo==="widths" ? "패널 경계를 끌고 문서 폭 슬라이더 위에서 휠을 굴려 보세요." :
    "클릭은 현재 창에서, Ctrl+클릭은 새 창에서 엽니다.");
  if (demo === "find") titleFind.open(w,"공급망");
}
scene.onchange = () => start();
$("#width-new").onclick = () => {
  capture();
  const owner=current();
  const w=openDoc(owner?.page.id || "c",owner,".reading");
  if (!w) return;
  // Keep the viewport the same for the comparison, even on a narrow screen.
  w.max=true;
  draw();
  focusReader(w,".reading");
  tell(`#${w.num} · 새 창에 적용했습니다. 창을 닫으면 이전 창으로 돌아갑니다.`);
};
$("#width-clear").onclick = () => {
  paneWidth.reset(current());
  tell("현재 창과 다음 창의 두 폭을 기본값으로 복원했습니다.");
};
$("#reset").onclick = () => {
  if (location.hash) history.replaceState(null,"",location.href.split("#")[0]);
  scene.value = "read";
  $("#tools").hidden = true;
  $("#more").setAttribute("aria-expanded","false");
  appearance.reset();
  start();
};
function selectFrame(f) {
  const num = +f.dataset.win;
  if (num === active) return;
  foreground(num);
  taskbar();
}
stage.addEventListener("change",ev=>{
  const input = ev.target.closest("input[data-check]");
  if (!input || input.disabled) return;
  const f = input.closest(".reader"), w=windows.get(+f.dataset.win);
  const id=w.page.id, at=+input.dataset.check, raw=rawText(id);
  if (raw[at-1]!=="[" || raw[at+1]!=="]") return;
  const status=input.checked ? "x" : " ";
  const view=editors.get($(".md",f));
  if (view) view.dispatch({changes:{from:at,to:at+1,insert:status},userEvent:"input.task"});
  else refresh(()=>{drafts[id]=raw.slice(0,at)+status+raw.slice(at+1);},id);
});
function activateLink(w,btn,asNew) {
  const d = btn.dataset;
  const section = btn.closest(".original") ? ".original" : ".markdown";
  const link = d.go && (d.linkAt !== undefined ?
    `${section} [data-go="${d.go}"][data-link-at="${d.linkAt}"]` : `[data-go="${d.go}"]`);
  if (d.new || (link && asNew)) {
    let trigger = link || `[data-new="${d.new}"]`;
    if (btn.classList.contains("rg-open-doc")) trigger += ".rg-open-doc";
    if (!w) focusHome = trigger;
    const added = openDoc(d.new || d.go,w,trigger);
    if (!added) return;
    if (d.destination) added.page.jump = d.destination;
    draw();
    focusReader(added);
    tell(`새 창 #${added.num} · 이전 0 · 다음 0`);
    return;
  }
  if (!w) return;
  if (d.go) {
    const asTab = btn.matches('[role="tab"]');
    if (d.go === w.page.id && d.destination) {
      jump(w,d.destination);
      return;
    }
    if (!follow(w,d.go,asTab)) return;
    if (d.destination) w.page.jump=d.destination;
    w.past.at(-1).focus = asTab ? '[role="tab"][aria-selected=true]' : link;
    draw();
    focusReader(w,asTab ? '[role="tab"][aria-selected=true]' : "");
    tell(`#${w.num} · ${docs[d.go].name} · 이전 ${w.past.length} · 다음 0`);
  }
}
stage.addEventListener("focusin", ev => {
  const f = ev.target.closest(".reader");
  if (f) selectFrame(f);
});
root.addEventListener("click", ev => {
  if (ev.target.closest(".title-field")) return;
  const f = ev.target.closest(".reader"), btn = ev.target.closest("button");
  if (f) selectFrame(f);
  if (!btn) {
    if (f && !ev.target.closest(".live")) place(f,ev.target,ev.clientX,ev.clientY);
    return;
  }
  const d = btn.dataset, w = current();
  if (!Object.keys(d).length) return;
  if (d.cycle) { cycleDocument(Number(d.cycle)); return; }
  capture();
  if (d.task || d.list || d.tab) {
    if (d.list || d.tab) { tab = +(d.list || d.tab); mainScroll[0] = 0; }
    foreground(+(d.task || 0));
    draw();
    if (current()) focusReader(current());
    tell(active ? `#${active} · 이전 ${current().past.length} · 다음 ${current().future.length}` : "메인 윈도우 · " + docs[node].name);
    return;
  }
  if (d.node || d.rule || d.folder || d.forget !== undefined) {
    if (d.node) { node = d.node; rule = ""; mainScroll[1] = 0; }
    if (d.rule) {
      rule = d.rule;
      if (!docs[rule].nodes.includes(node)) node = docs[rule].nodes[0];
    }
    if (d.folder) folded.has(d.folder) ? folded.delete(d.folder) : folded.add(d.folder);
    if (d.forget !== undefined) recent.splice(+d.forget,1);
    draw();
    if (d.rule) $(`.rg-rule[data-rule="${rule}"]`)?.scrollIntoView({block:"nearest"});
    return;
  }
  if (d.pin !== undefined) { openPin(+d.pin); return; }
  if (d.new || d.go) return activateLink(w,btn,ev.ctrlKey);
  if (d.point) {
    const [row,col] = d.point.split(",").map(Number);
    if (!saved(w.page,{row,col})) return;
    w.page.point = {row,col};
    togglePin(w,w.page.point);
  }
  switch (d.act) {
    case "prev-tabs": case "next-tabs": {
      const rail = $(".doc-tabs",f);
      panTabs(rail, (d.act === "prev-tabs" ? -1 : 1) * Math.max(100,rail.clientWidth-80));
      break;
    }
    case "back": case "next": travel(w,d.act); break;
    case "mode": toggleEditor(w); break;
    case "whole": if (saved({id:hostOf(w.page)},null)) togglePin(w,null); break;
    case "repair": if (w.repair) togglePin(w,w.page.point); break;
    case "cancel": w.repair = null; draw(); tell("위치를 바꾸지 않았습니다."); break;
    case "retry": tell(why(w.page.id)); break;
    case "close": closeReader(w); break;
    case "max": w.max = !w.max; draw(); break;
    case "min":
      w.minimized = true;
      foreground(order.findLast(k => windows.has(k) && !windows.get(k).minimized) || 0);
      draw();
      break;
  }
});
stage.addEventListener("dblclick", ev => {
  const bar = ev.target.closest(".titlebar");
  if (bar && !ev.target.closest("button,.title-field")) $("[data-act=max]",bar).click();
});
document.addEventListener("compositionstart", () => composing = true);
document.addEventListener("compositionend", () => composing = false);
document.addEventListener("keydown", ev => {
  const w = current();
  if (!w || ev.defaultPrevented || ev.isComposing || composing || ev.target.closest("#settings-sheet,.title-field") ||
      $("#reader-menu").matches(":popover-open")) return;
  if (ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey &&
      (ev.code === "KeyE" || ev.key.toLowerCase() === "e")) {
    ev.preventDefault();
    toggleEditor(w);
    return;
  }
  if (ev.target.closest("input,select")) return;
  if (ev.ctrlKey && ev.key === "Tab" && !ev.altKey && !ev.metaKey) {
    if (cycleDocument(ev.shiftKey ? -1 : 1)) {
      ev.preventDefault();
      if (ev.target.closest(".md")) editors.get($(".md",frameOf(w.num)))?.focus();
    }
    return;
  }
  if (ev.altKey && ["ArrowLeft","ArrowRight"].includes(ev.key)) {
    ev.preventDefault();
    capture();
    travel(w,ev.key === "ArrowLeft" ? "back" : "next");
    return;
  }
  if (ev.target.matches('[role="tab"]') && !ev.altKey && !ev.ctrlKey &&
      ["Home","End","ArrowLeft","ArrowRight"].includes(ev.key)) {
    ev.preventDefault();
    const tabs = $$('[role="tab"]',ev.target.closest(".doc-tabs"));
    const index = tabs.indexOf(ev.target);
    const offset = ev.key === "ArrowLeft" ? -1 : 1;
    const target = ev.key === "Home" ? tabs[0] : ev.key === "End" ? tabs.at(-1) :
      tabs[(index + offset + tabs.length) % tabs.length];
    target.click();
    return;
  }
  if (ev.ctrlKey && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "d") {
    ev.preventDefault();
    if (!ev.repeat && getSelection().isCollapsed && !w.repair) togglePin(w,w.page.point);
  }
  if (ev.key === "Escape" && w.repair) { capture(); w.repair = null; draw(); return; }
  if (ev.key === "Escape" && !w.editing && w.page.point) {
    w.page.point=null;
    w.page.selection=null;
    paint();
    return;
  }
  if (ev.target.matches(".paper") && w.page.point && !ev.altKey && !ev.shiftKey && !ev.ctrlKey &&
      ["ArrowLeft","ArrowRight"].includes(ev.key)) {
    const next = {...w.page.point, col:w.page.point.col + (ev.key === "ArrowLeft" ? -1 : 1)};
    if (rangeAt(frameOf(w.num),next)) { ev.preventDefault(); w.page.point = next; paint(); }
  }
});
stage.addEventListener("auxclick", ev => {
  const f = ev.target.closest(".reader");
  if (!f || ![3,4].includes(ev.button)) return;
  ev.preventDefault();
  capture();
  travel(windows.get(+f.dataset.win),ev.button === 3 ? "back" : "next");
});
narrow.onchange = () => { capture(); draw(); };
new ResizeObserver(() => {
  titleFind.resize();
  paneWidth.sync();
  if ($(".rg-board")) graph($(".rg-board"));
  fitTabs();
  paint();
}).observe(stage);
function openScene() {
  scene.value = ({"#inline":"inline","#syntax":"syntax","#appearance":"syntax","#topaz":"syntax","#rulegraph":"palette","#search":"find","#widths":"widths"})[location.hash] || "read";
  if (location.hash !== "#appearance" && $("#settings-sheet").open) $("#settings-sheet").close();
  if (location.hash === "#topaz") appearance.selectTopaz();
  start(location.hash === "#topaz");
  if (location.hash === "#live") toggleEditor(current());
  if (location.hash === "#topaz") {
    $("#hint").textContent = "Ctrl+E로 본문을 편집하거나, 설정 → 외형에서 다른 Obsidian 테마 CSS를 불러오세요.";
  }
  if (location.hash === "#appearance") appearance.open();
}
openScene();
window.addEventListener("hashchange",openScene);
document.fonts.ready.then(() => { fitTabs(); paint(); });
