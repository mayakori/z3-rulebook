(() => {
  "use strict";
  const { $, $$, e, ic, ids, items, name, art, rule, linked, relations, subjects, cap, panelContent, includePhoto } = example;
  const board = $("#rg-board"), query = $("#query"), list = $("#results"), dialog = $("#connectDialog");
  const clone = structuredClone;
  const unique = values => [...new Set(values)];
  const pct = z => `${Math.round(z * 100)}%`;
  const width = () => board.clientWidth, height = () => board.clientHeight;
  const home = () => ({ x: 0, y: 0, z: 1 });
  const near = a => a.map(n => Math.round(n * 10) / 10);
  const boxWidth = id => ["t","o"].includes(id) ? 136 : 122;
  let pages, tab, sheet, scene, palette, preview, drag, ask, preferred = "keep";
  let recent, visits, stars, removed, folded, caller, detailId, lastFocus, composing, revision = 0;
  const sceneText = {
    supply: "발전 설비 폴더에서 ‘공급망’을 찾았습니다. ↓로 후보를 바꾸거나 Enter로 현재 시트에 한 건만 추가하세요.",
    escape: "검색 전에는 증기터빈을 130%로 보고 있었습니다. Esc로 시점과 선택을 복원하세요.",
    detail: "탭 A에서 연 ‘출력 상한’입니다. Ctrl+P로 탭 B에서 검색한 뒤 Esc를 눌러 보세요.",
    empty: "빈 시트입니다. 첫 행을 확정한 뒤 ‘공급망’을 다시 찾아 둘째 행을 확정하세요.",
    hidden: "석유 발전기를 직접 숨겼습니다. ‘석유’로 바꾸면 반대편 자원은 찾을 수 있습니다.",
    group: "석유와 석유 발전기가 속한 그룹을 숨겼습니다. 두 카드와 연결된 명제가 빠집니다.",
    edge: "‘석유 공급 조건’만 숨겼습니다. 두 카드를 그대로 두고 다른 명제도 찾아보세요.",
    only: "‘선택만 보기’로 가린 두 카드를 찾아 추가한 뒤 ‘전체 보기’에서 위치를 확인하세요.",
    far: "두 설비가 멀리 떨어져 있습니다. 두 카드와 ‘출력 ≤’를 함께 보여 주고 Esc로 되돌립니다.",
    visible: "두 설비가 이미 보입니다. ‘출력 상한’을 미리 볼 때도 그래프 배율은 130%입니다.",
    connect: "‘증기 공급 조건’을 확정하면 이미 배치한 증기터빈에 연결할지 묻습니다.",
    remove: "제거 명령 시험입니다. 강조한 카드만 시트에서 빠집니다. 다른 시트와 원본은 유지됩니다.",
    unchanged: "탭 B에서 이미 선택한 증기터빈을 그대로 확정합니다. 호출한 상세 창으로 돌아가는지 보세요.",
    ime: "‘공급’ 조합 중에도 후보가 바뀝니다. 조합 중 Enter와 조합을 마친 뒤의 Enter를 비교하세요.",
    zero: "화면 밖 후보를 본 뒤 오타를 냈습니다. Enter로 검색어만 남기고 Esc로 복원하세요.",
    deleted: "팔레트를 연 채 명제 삭제를 모의합니다. 삭제된 행을 확정할 수 있는지 확인하세요.",
    stale: "‘공급망’ 검색 직후 ‘30%’로 고칩니다. 앞선 응답이 뒤늦게 도착하는 경우를 비교하세요.",
    switch: "탭 B에서 ‘공급망’을 미리 보고 있습니다. 아래에서 탭 A로 옮길 때의 동작을 시험합니다.",
  };
  function basePoints() {
    const distance = cap(width() * .19, 103, 155);
    const slope = cap((width() - 170) / 2 - distance, 0, 46);
    const y = cap(height() / 2 - 92, 110, 165);
    const compact = width() < 610;
    const row = compact ? 29 : 22;
    const top = compact ? Math.max(row - y, 139 - height()/2) : row - y;
    return { t: [distance, row], u: [distance + slope, y], o: [-distance, row],
      f: [-distance - slope, y], s: [distance + slope, top] };
  }
  function makeSheet(set, selected, hidden = []) {
    const base = basePoints();
    return {
      points: Object.fromEntries(set.map(id => [id, base[id]])),
      selected, direct: selected[0], mark: "", hidden, only: null, labels: {}, view: home(),
    };
  }
  function sheetTitle() { return `${tab} · ${pages[tab].sub ? "증기터빈" : "기본 시트"}`; }
  function active() { return palette?.rows[palette.index]; }
  function isPresent(id) { return sheet.points[id] && !sheet.hidden.includes(id); }
  function shown(id) { return isPresent(id) && (!sheet.only || sheet.only.includes(id)); }
  function related(r) { return !removed.has(r.id) && ![r.a, r.b, r.id].some(id => sheet.hidden.includes(id)); }
  function selectedRep() {
    return sheet.selected.includes(sheet.direct) ? sheet.direct : ids.find(id => sheet.selected.includes(id));
  }
  function select(nodes, direct = "") {
    sheet.selected = nodes;
    if (direct || !nodes.includes(sheet.direct)) sheet.direct = direct;
    if (sheet.mark && !linked(selectedRep()).some(r => r.id === sheet.mark)) sheet.mark = "";
  }
  function newPositions(nodes) {
    const defaults = basePoints(), result = { ...sheet.points };
    // 시연의 고정 슬롯은 연결된 쌍을 가깝게 놓는다. 직접 옮긴 카드와 겹치면 빈 칸을 찾는다.
    for (const id of nodes) {
      if (result[id]) continue;
      const neighbors = linked(id).map(r => r.a === id ? r.b : r.a).filter(k => sheet.points[k]);
      let [x,y] = defaults[id];
      if (neighbors.length) {
        const offsets = neighbors.map(k => sheet.points[k].map((n,i) => n - defaults[k][i]));
        x += offsets.reduce((v,p) => v + p[0], 0) / offsets.length;
        y += offsets.reduce((v,p) => v + p[1], 0) / offsets.length;
      }
      while (Object.values(result).some(p => Math.abs(p[0]-x) < 148 && Math.abs(p[1]-y) < 64)) y += 108;
      result[id] = near([x,y]);
    }
    return result;
  }
  function screen([x,y], v) { return [(x-v.x)*v.z + width()/2, (y-v.y)*v.z + height()/2]; }
  function framing(nodes, points, v, force = false, label = null) {
    if (!nodes.length) return v;
    const coords = nodes.map(id => points[id]);
    if (label) coords.push(label);
    const xs = coords.map(p => p[0]), ys = coords.map(p => p[1]);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const [x1,y1] = screen([left-69,top-26],v), [x2,y2] = screen([right+69,bottom+26],v);
    if (!force && x1 >= 0 && x2 <= width() && y1 >= 0 && y2 <= height()) return v;
    const z = Math.min(1, (width()-44)/(right-left+146), (height()-100)/(bottom-top+60));
    return { x: (left+right)/2, y: (top+bottom)/2, z: Math.max(.1,z) };
  }
  function note(message) {
    $("#status").textContent = message;
    evidence();
  }
  function evidence() {
    const reading = !$("#windows").hidden && $("#windows .front");
    const stage = reading ? "read" : palette ? "search" : shown("o") && shown("f") ? "apply" : "before";
    for (const btn of $$("[data-stage]")) btn.setAttribute("aria-pressed",scene==="supply" && btn.dataset.stage===stage);
    const focused = document.activeElement;
    const win = focused?.closest("[data-win]");
    const focus = win ? `상세 창 ${win.dataset.win} · ${win.dataset.place}` :
      focused === query ? "팔레트" : focused === board ? "노드 뷰" :
      focused === $("#find") ? "노드 리스트" : focused === $("#rg-input") ? "요청 초안" :
      dialog.open ? "연결 확인" : "시연 조작";
    $("#evidence").innerHTML = [
      ["포커스",focus], ["선택",sheet.selected.map(name).join(" · ") || "없음"],
      ["최근 검색",recent[0] || "없음"], ["최근 방문",visits[0] || "없음"],
    ].map(([key,value]) => `<span>${key}<b>${e(value)}</b></span>`).join("");
  }

  function renderSide() {
    const id = selectedRep(), side = $("#rg-inspect");
    if (!id) {
      side.innerHTML = '<p class="no-selection">노드를 선택하면 정의와 관련 명제가 표시됩니다.</p>';
      return;
    }
    const x = items[id], rows = linked(id).filter(r => !removed.has(r.id))
      .sort((a,b) => Number(related(b)) - Number(related(a)));
    const open = r => `<button class="rg-open-doc" data-doc="${r.id}" aria-label="${r.name} 상세 창 열기">${r.owner ? "정의" : ""}${ic("pop")}</button>`;
    const count = sheet.selected.length > 1 ? `<span class="count"> - 선택 ${sheet.selected.length}개</span>` : "";
    side.innerHTML = `<section class="rg-section rg-rule-pair rg-identity">
      <div class="rg-aside-heading"><span class="rg-avatar" style="--rg-hue:var(--${x.hue})">${ic(x.glyph)}</span>
      <div class="rg-grow"><h2>${name(id)}${count}</h2>${count ? "" : `<span class="rg-kicker">${x.kind}</span>`}</div></div>
      <div class="rg-rule rg-definition"><span class="rg-rule-caption">${x.definition}</span></div>${open(rule("def-"+id))}</section>
      <section class="rg-rule-section"><div class="rg-between rg-rule-heading"><h3>관련 명제 <span class="rg-tally">${rows.length}</span></h3></div>
      <div class="rg-rules">${rows.map(r => `<div class="rg-rule-pair ${related(r) ? "" : "dim"}">
        <button class="rg-rule ${r.id === "c" ? "rg-bad" : ""}" aria-pressed="${sheet.mark===r.id}" data-highlight="${r.id}" style="--rg-state:var(--${r.hue})">
        <span class="rg-rule-line">${ic(r.icon)}${r.name}${r.id==="c" ? '<span class="rg-pill rg-fail">위반</span>' : ""}</span>
        <span class="rg-rule-caption">${r.body}</span>
        ${r.id==="c" ? `<span class="rg-rule-readout" style="color:var(--hot)">${e(r.result)}　·　10 kW 초과</span>` : ""}
        </button>${open(r)}</div>`).join("")}</div></section>`;
  }
  function library() {
    const filter = demoSearch.normalize($("#find").value);
    $("#rg-lib").innerHTML = ["설비","자원","강화"].map(kind => {
      const rows = ids.filter(id => items[id].kind === kind && demoSearch.normalize(name(id)).includes(filter));
      if (!rows.length) return "";
      const expanded = filter || !folded.has(kind);
      return `<section class="rg-group"><h3><button class="rg-folder" aria-expanded="${!!expanded}" data-fold="${kind}">${ic("right")}${kind}<span class="rg-qty">${rows.length}</span></button></h3>
        ${expanded ? rows.map(id => `<div class="rg-lib-row ${sheet.selected.includes(id) ? "is-active" : ""}">
          <button class="rg-lib-item" data-lib="${id}" title="${name(id)}${sheet.hidden.includes(id) ? " · 직접 숨김" : ""}">${art(id)}
          <span>${name(id)}</span>${sheet.hidden.includes(id) ? ic("hideNode") : ""}${stars.has(id) ? "<em>★</em>" : ""}</button>
        </div>`).join("") : ""}</section>`;
    }).join("") || '<p class="no-selection">일치하는 노드 없음</p>';
  }
  function layout() {
    for (const b of $$("[data-tab]")) b.setAttribute("aria-pressed", b.dataset.tab===tab);
    $("#path").innerHTML = `${ic("layers")}${pages[tab].sub ? "증기터빈" : "기본 시트"}${ic("down")}`;
    $("#target").textContent = sheetTitle();
    $("#all").hidden = !sheet.only;
    library();
    renderSide();
    graph();
    evidence();
  }

  // 미리보기 좌표와 시점은 확정할 때만 시트로 넘긴다.
  function graph() {
    const view = palette?.view || sheet.view;
    const nodes = unique([...ids.filter(shown), ...(preview?.nodes || [])]);
    const points = { ...sheet.points, ...preview?.points };
    const labels = { ...sheet.labels };
    if (drag?.moving && drag.node) points[drag.node] = drag.pos;
    if (drag?.moving && drag.label) labels[drag.label] = drag.pos;
    const coords = Object.fromEntries(nodes.map(id => [id, screen(points[id],view)]));
    const z = view.z;
    $("#noCards").hidden = !!nodes.length || !!palette;
    $('[data-zoom="normal"]').textContent = pct(z);
    board.style.setProperty("--rg-spacing", `${Math.max(5,16*z)}px`);
    board.style.backgroundPosition = `${-view.x*z}px ${-view.y*z}px`;
    $("#rg-vertices").innerHTML = nodes.map(id => {
      const [x,y] = coords[id], item = items[id];
      const hit = preview?.nodes.includes(id), deleting = hit && palette.mode==="remove";
      const badge = deleting ? "제거 예정" : !sheet.points[id] ? "임시" : !shown(id) ? "다시 표시" : "";
      return `<div class="rg-vertex ${sheet.selected.includes(id) ? "rg-active" : ""} ${hit ? "pending" : ""} ${deleting ? "deleting" : ""}"
        style="left:${x}px;top:${y}px;--rg-z:${z};width:${boxWidth(id)}px">
        <button class="rg-node" data-node="${id}" aria-label="${name(id)} ${badge}" aria-pressed="${sheet.selected.includes(id)}">
          ${badge ? `<span class="badge">${badge}</span>` : ""}${art(id)}<span class="rg-nodecopy">
          <span class="rg-node-name">${name(id)}</span><span class="rg-node-data">${item.value} <small>${item.unit}</small></span></span>
        </button></div>`;
    }).join("");
    let paths = "", marks = "";
    for (const r of relations) {
      if (!coords[r.a] || !coords[r.b] || !related(r)) continue;
      const hit = preview?.id===r.id;
      if (!hit && !(shown(r.a) && shown(r.b))) continue;
      const [ax,ay] = coords[r.a], [bx,by] = coords[r.b];
      const horizontal = Math.abs(ax-bx) > 1.4*Math.abs(ay-by);
      const dx = horizontal ? Math.sign(bx-ax) : 0, dy = horizontal ? 0 : Math.sign(by-ay);
      const x1 = ax + dx * boxWidth(r.a)*z/2, y1 = ay + dy*25*z;
      const x2 = bx - dx * boxWidth(r.b)*z/2, y2 = by - dy*25*z;
      const [mx,my] = labels[r.id] ? screen(labels[r.id],view) : [(x1+x2)/2, (y1+y2)/2];
      const tone = r.id==="c" ? "hot" : hit ? "teal" : sheet.mark===r.id ? "main" : r.id==="b" ? "lilac" : "edge";
      const path = `M${x1} ${y1} Q${dx ? mx : x1} ${dy ? my : y1} ${mx} ${my} Q${dx ? mx : x2} ${dy ? my : y2} ${x2} ${y2}`;
      paths += `<g style="color:var(--${tone})"><path d="${path}" fill="none" stroke="currentColor"
        stroke-width="${hit ? 2.5 : 1.6}" stroke-linecap="round" ${r.id==="c" || r.id==="b" ? 'stroke-dasharray="5 4"' : ""}/>
        <path fill="currentColor" d="M0 0L-7 -3L-7 3Z" transform="translate(${x2},${y2}) rotate(${Math.atan2(dy,dx)*180/Math.PI})"/></g>`;
      marks += `<button class="rg-mark ${r.id==="c" ? "rg-err" : r.id==="b" ? "rg-fx" : ""} ${hit ? "pending" : ""}"
        data-label="${r.id}" style="left:${mx}px;top:${my}px" aria-label="${r.name}" aria-pressed="${sheet.mark===r.id}">
        ${r.id==="c" ? ic("warn") : ""}${r.short}</button>`;
    }
    $("#rg-wires").innerHTML = paths;
    $("#rg-marks").innerHTML = marks;
  }

  function showRows(reset = false) {
    $("#popup").hidden = $("#cancel").hidden = !palette;
    $("#hint").hidden = !!palette;
    query.setAttribute("aria-expanded", !!palette);
    query.removeAttribute("aria-activedescendant");
    if (!palette) {
      query.value = "";
      list.replaceChildren();
      return;
    }
    for (const b of $$("[data-mode]")) b.setAttribute("aria-pressed", palette.mode===b.dataset.mode);
    const offset = reset ? 0 : list.scrollTop;
    const rows = palette.rows.map((row,i) => {
      const attrs = `role="option" id="opt-${i}" data-row="${i}" aria-selected="${i===palette.index}"`;
      if (row.previous) return `<div ${attrs}>${e(row.name)}</div>`;
      const [first,...others] = row.hits;
      const expanded = palette.expanded.has(row.id);
      const icon = items[row.id] ? art(row.id) : ic(row.owner ? "plan" : "link");
      const disabled = removed.has(row.id);
      const desc = row.nodes.map(name).join(" · ");
      const more = others.length && !disabled
        ? `<button data-more="${row.id}" aria-expanded="${expanded}">${expanded ? "접기" : `외 ${others.length}곳`}${ic("down")}</button>` : "";
      return `<div ${attrs} aria-disabled="${disabled}">
        <div class="result-head">${icon}<small>${row.kind}</small><b>${first.title ? first.markup : row.name}</b>${disabled ? "삭제됨" : more}</div>
        ${!first.title || !items[row.id] ? `<div class="snippet ${first.title ? "related-names" : ""}">${first.title ? desc : first.markup}</div>` : ""}
        ${expanded ? others.map(hit=>`<div class="snippet">${hit.markup}</div>`).join("") : ""}
      </div>`;
    });
    const empty = !palette.text.trim();
    list.innerHTML = (empty && rows.length ? '<p class="recent">최근 검색</p>' : "") +
      (rows.join("") || `<p class="empty-result">${empty ? "최근 검색 없음" : "결과 없음"}</p>`);
    list.scrollTop = offset;
    if (active()) query.setAttribute("aria-activedescendant", `opt-${palette.index}`);
  }
  function inspect() {
    const row = active();
    preview = null;
    if (row && !row.previous && !removed.has(row.id)) {
      const points = newPositions(row.nodes);
      preview = { ...row, points };
      palette.view = framing(row.nodes,points,palette.view,false,sheet.labels[row.id]);
    }
    graph();
    const what = !palette.text.trim() ? "최근 검색을 고르거나 검색어를 입력하세요." :
      !row ? "결과 없음 · 직전 시점 유지" : removed.has(row.id) ? "삭제됨 · 확정할 수 없습니다." :
      `${row.name} · ${palette.mode==="remove" ? "제거 시험" : "미리보기"} · ${pct(palette.view.z)}`;
    note(`${sheetTitle()}　${what}`);
  }
  function refresh(text) {
    palette.text = text;
    palette.index = 0;
    palette.expanded.clear();
    palette.version = ++revision;
    palette.rows = text.trim() ? demoSearch.find(text,sheet,palette.mode,removed)
      : recent.map(name=>({ name, previous: true }));
    if (query.value!==text) query.value = text;
    showRows(true);
    inspect();
    actions();
  }
  function focus(el) {
    (el?.isConnected && !el.closest("[hidden]") ? el : board).focus({ preventScroll:true });
    evidence();
  }
  function openPalette(text, mode="add") {
    if (dialog.open) return;
    if (!palette) {
      const front = !$("#windows").hidden && $("#windows .front");
      $(".rg-main").classList.remove("rg-show");
      if (scene==="supply") $("#guide").textContent="발전 설비 폴더 전체에서 찾고, 현재 후보 한 건만 캔버스에 미리 봅니다.";
      caller = front ? { win: front, element: front.querySelector("[data-reading]") } : null;
      $("#windows").hidden = true;
      const previous = lastFocus?.isConnected && lastFocus!==query && !lastFocus.closest("#windows") ? lastFocus : board;
      palette = { mode, view: clone(sheet.view), expanded: new Set(), previous, sheet };
      refresh(text ?? "");
    } else if (text!==undefined) refresh(text);
    if (document.activeElement!==query) focus(query);
  }
  function pointAt(index, byKey=false) {
    if (!palette?.rows[index] || index===palette.index) return;
    palette.index = index;
    for (const row of list.querySelectorAll("[data-row]")) row.setAttribute("aria-selected", +row.dataset.row===index);
    query.setAttribute("aria-activedescendant", `opt-${index}`);
    if (byKey) {
      const option = $(`#opt-${index}`);
      if (option.offsetTop-list.scrollTop < list.offsetTop) list.scrollTop = option.offsetTop-list.offsetTop;
      if (option.offsetTop+option.offsetHeight > list.offsetTop+list.scrollTop+list.clientHeight)
        list.scrollTop = option.offsetTop+option.offsetHeight-list.offsetTop-list.clientHeight;
    }
    inspect();
  }
  function end() {
    palette = preview = caller = null;
    composing = false;
    revision++;
    $("#menu").hidden = true;
    showRows();
    actions();
  }
  function finish(changed, message) {
    const origin = caller, previous = palette?.previous;
    end();
    if (scene==="supply") {
      $("#guide").textContent = shown("o") && shown("f") && shown("t")
        ? "두 설비의 ‘출력 ≤’가 연결됐습니다. 설명 패널의 ‘출력 상한’ ↗에서 외부 AI가 보고한 위반 근거를 읽습니다."
        : "Ctrl+P나 상단 검색창으로 발전 설비 폴더 전체에서 노드와 명제를 찾습니다.";
    }
    if (changed) layout();
    else graph();
    if (!changed && origin?.win.isConnected) {
      bringFront(origin.win, origin.element);
      note(`${message} · 상세 창 ${origin.win.dataset.win}의 ${origin.win.dataset.place} 복귀`);
    } else {
      focus(changed ? board : previous);
      note(message);
    }
  }
  function cancel() {
    if (palette) finish(false, `검색 취소 · ${sheetTitle()} 시점 ${pct(sheet.view.z)} 복원`);
  }
  function record() {
    const text = palette.text.trim();
    if (!text) return;
    const key = demoSearch.normalize(text);
    recent = [text, ...recent.filter(t => demoSearch.normalize(t)!==key)].slice(0,100);
  }
  function confirmRow() {
    if (!palette || composing || dialog.open) return;
    const row = active();
    if (row?.previous) return openPalette(row.name);
    if (!row) {
      if (palette.text.trim()) {
        record();
        note("검색어만 기록했습니다. Esc로 검색 전 위치로 돌아갑니다.");
      }
      return;
    }
    if (!preview || removed.has(row.id)) return note("삭제된 명제는 확정할 수 없습니다.");
    commit(row.nodes, { relation: row.a && row.id });
  }
  function commit(nodes, opts={}) {
    if (!palette || palette.sheet!==sheet || palette.version!==revision) return;
    const { relation, node, pos, approved } = opts;
    if (relation && (!related(rule(relation)) || relation !== preview?.id)) return;
    const existing = nodes.filter(id=>sheet.points[id]);
    if (relation && existing.length===1 && !approved) {
      ask = { nodes, opts };
      $("#ask").textContent = `이미 배치한 ${name(existing[0])}에 ‘${rule(relation).name}’ 관계를 연결할까요?`;
      dialog.showModal();
      focus($("#no"));
      return;
    }
    const before = JSON.stringify(sheet);
    const matched = nodes.every(id => preview?.nodes.includes(id));
    if (matched) record();
    sheet.view = clone(palette.view);
    const deleting = palette.mode==="remove" && !node;
    if (deleting) {
      const id = nodes[0];
      delete sheet.points[id];
      for (const r of linked(id)) delete sheet.labels[r.id];
      if (sheet.only) sheet.only = sheet.only.filter(k=>k!==id);
      select(sheet.selected.filter(k=>k!==id));
    } else {
      for (const id of nodes) {
        if (node && pos) sheet.points[id] = pos;
        else if (!sheet.points[id]) sheet.points[id] = preview.points[id];
      }
      if (relation && pos) sheet.labels[relation] = pos;
      if (sheet.only) sheet.only = unique([...sheet.only,...nodes]);
      select(nodes, node || (nodes.length===1 ? nodes[0] : ""));
    }
    const changed = before!==JSON.stringify(sheet);
    const result = deleting ? "시트에서 제거" : "선택";
    finish(changed, !changed ? `${sheetTitle()} · 화면 변화 없음` :
      `${sheetTitle()}　${nodes.map(name).join(" · ")} ${result} · ${pct(sheet.view.z)}`);
  }
  function refuse() {
    dialog.close();
    ask = null;
    focus(query);
    note("연결하지 않았습니다. 배치와 기존 선택을 유지합니다.");
  }
  $("#yes").onclick = () => {
    const {nodes,opts} = ask;
    dialog.close();
    ask = null;
    commit(nodes,{ ...opts, approved:true });
  };
  $("#no").onclick = refuse;
  dialog.oncancel = ev => { ev.preventDefault(); refuse(); };

  function changeSheet(next, toggle=false) {
    if (tab===next && !toggle) return focus(palette ? query : board);
    const live = !!palette, text = palette?.text;
    const mode = palette?.mode;
    end();
    tab = next;
    if (toggle) pages[tab].sub = !pages[tab].sub;
    sheet = pages[tab][pages[tab].sub ? "child" : "root"];
    $("#guide").textContent = live && preferred==="keep"
      ? `${sheetTitle()}에서 같은 검색어로 후보를 다시 찾았습니다. Esc로 이 시트의 원래 상태를 확인하세요.`
      : `${sheetTitle()}로 이동했습니다. Ctrl+P로 이 시트에서 검색할 수 있습니다.`;
    $("#windows").hidden = true;
    focus(board);
    layout();
    if (live && preferred==="keep") {
      openPalette(text,mode);
      note(`시험 · ${sheetTitle()}에서 다시 검색 · ${active()?.name || "결과 없음"} · 이전 시트 유지`);
    } else note(`${live ? "시험 · 검색 종료 · " : ""}${sheetTitle()} · ${pct(sheet.view.z)} · 기존 배치 유지`);
  }
  function bringFront(win, reading) {
    $("#windows").hidden = false;
    for (const w of $$("[data-win]")) {
      w.classList.toggle("front", w===win);
      w.hidden = false;
    }
    focus(reading || win.querySelector("[data-reading]"));
    actions();
  }
  function openDetail(id, from=tab, intent=false) {
    if (palette) { end(); graph(); }
    if (removed.has(id)) return;
    const win = document.createElement("article");
    const number = ++detailId, r = rule(id);
    win.className = "sim-detail";
    win.dataset.win = number;
    win.dataset.place = intent ? "설계 의도" : "명제 설명";
    win.innerHTML = `<header class="detail-head"><h2>${r.name}</h2><small>탭 ${from}에서 연 상세 창 ${number}</small>
      <button data-call title="메인 윈도우에서 커맨드 팔레트 열기">${ic("search")} Ctrl+P</button>
      <button data-dismiss aria-label="상세 창 닫기">${ic("close")}</button></header>
      <div class="rg-panel">${panelContent({id})}</div>`;
    const reading = win.querySelector(intent ? ".rg-essay" : ".rg-doc-copy");
    reading.setAttribute("data-reading","");
    reading.tabIndex = 0;
    includePhoto(win);
    $("#windows").append(win);
    visits = unique([r.name,...visits]);
    if (scene==="supply" && id==="c") $("#guide").textContent="증기터빈 130 kW가 석유 발전기 120 kW를 10 kW 초과합니다. 오른쪽에서 설계 의도를 대조합니다.";
    bringFront(win);
    note(`탭 ${from}에서 연 상세 창 ${number} · 메인 윈도우는 ${sheetTitle()}`);
  }
  function closeDetail(win) {
    win.remove();
    const next = $("#windows").lastElementChild;
    if (next) bringFront(next);
    else {
      if (scene==="supply") $("#guide").textContent="세부 문서를 닫고 현재 시트에서 작업을 이어 갑니다.";
      focus(board);
      actions();
    }
    note("상세 창을 닫았습니다.");
  }
  function zoom(action) {
    const target = palette || sheet;
    const v = target.view;
    if (action==="fit") {
      const nodes = unique([...ids.filter(shown),...(preview?.nodes || [])]);
      target.view = framing(nodes, preview?.points || sheet.points, v,true);
    } else v.z = action==="normal" ? 1 : cap(Math.round(v.z*10 + (action==="in" ? 1 : -1))/10,.1,3);
    graph();
    focus(palette ? query : board);
    note(`그래프 배율 ${pct(target.view.z)}`);
  }
  function byKey(ev) {
    const key = ev.key;
    if (dialog.open || ev.defaultPrevented) return;
    if (composing || ev.isComposing || ev.keyCode===229) {
      if (ev.ctrlKey && key.toLowerCase()==="p") ev.preventDefault();
      if (key==="Enter") note("조합 중 · 배치와 기록은 그대로입니다.");
      return;
    }
    if (key==="Escape" && drag) {
      ev.preventDefault();
      stopDrag(true);
      return;
    }
    if (!$("#menu").hidden) {
      if (key==="Escape") {
        ev.preventDefault();
        $("#menu").hidden = true;
        focus(palette ? query : board);
      }
      return;
    }
    if (ev.ctrlKey && !ev.altKey && !ev.shiftKey && key.toLowerCase()==="p") {
      ev.preventDefault();
      if (!ev.repeat) openPalette();
      return;
    }
    if (key==="Escape" && !$("#windows").hidden && $("#windows .front")) {
      ev.preventDefault();
      closeDetail($("#windows .front"));
      return;
    }
    if (!palette) return;
    if (key==="Escape") {
      ev.preventDefault();
      if (!ev.repeat) cancel();
      return;
    }
    if (ev.target!==query) return;
    if (key==="Enter") {
      ev.preventDefault();
      if (ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey)
        return note("조합 키로는 확정하거나 요청을 실행하지 않습니다.");
      if (!ev.repeat) confirmRow();
    }
    if (["ArrowDown","ArrowUp"].includes(key)) {
      ev.preventDefault();
      pointAt(palette.index + (key==="ArrowDown" ? 1 : -1),true);
    }
  }
  document.addEventListener("keydown",byKey);
  document.addEventListener("focusin",event=>{
    if (!sheet) return;
    if (event.target.closest("#app") && !event.target.closest("#palette,dialog,#menu,#windows")) lastFocus=event.target;
    evidence();
  });
  query.onfocus = () => { if (!palette) openPalette(); };
  query.oninput = () => refresh(query.value);
  query.addEventListener("compositionstart", () => { composing = true; });
  query.addEventListener("compositionend", () => {
    composing = false;
    if (palette && query.value!==palette.text) refresh(query.value);
  });
  $("#cancel").onclick = cancel;
  $("#palette").onmousedown = ev => { if (ev.target!==query) ev.preventDefault(); };
  let mouse = "";
  document.addEventListener("pointermove", ev => {
    const position = `${ev.clientX},${ev.clientY}`;
    const row = ev.target.closest("[data-row]");
    if (row && palette && position!==mouse && !drag && !dialog.open) pointAt(+row.dataset.row);
    mouse=position;
  });
  list.onclick = ev => {
    const row = ev.target.closest("[data-row]");
    if (!row || !palette || composing) return;
    pointAt(+row.dataset.row);
    const extra = ev.target.closest("[data-more]");
    if (extra) {
      toggle(palette.expanded,extra.dataset.more);
      showRows();
      return focus(query);
    }
    confirmRow();
  };
  function toggle(set,key) { if (!set.delete(key)) set.add(key); }
  for (const b of $$("[data-mode]")) b.onclick = () => {
    palette.mode = b.dataset.mode;
    refresh(palette.text);
    focus(query);
  };
  for (const b of $$("[data-tab]")) b.onclick = () => changeSheet(b.dataset.tab);
  $("#path").onclick = () => changeSheet(tab,true);
  for (const b of $$("[data-zoom]")) b.onclick = () => zoom(b.dataset.zoom);
  $("#find").oninput = library;
  $("#all").onclick = () => {
    if (palette) end();
    sheet.only = null;
    layout(); focus(board); note("전체 보기 · 추가한 카드는 그대로 남습니다.");
  };
  $("#sideToggle").onclick = () => $(".rg-main").classList.toggle("rg-show");
  $("#closeInspector").onclick = () => {
    $(".rg-main").classList.remove("rg-show");
    focus(palette ? query : board);
  };
  $("#violation").onclick = () => openDetail("c");
  $("#rg-lib").onclick = ev => {
    const fold = ev.target.closest("[data-fold]");
    if (fold) {
      toggle(folded,fold.dataset.fold);
      library();
      return focus(palette ? query : board);
    }
    const row = ev.target.closest("[data-lib]");
    if (!row) return;
    if (palette) end();
    const id = row.dataset.lib;
    sheet.hidden = sheet.hidden.filter(k=>k!==id);
    const neighbors = linked(id).filter(related).flatMap(subjects);
    const nodes = unique([id,...neighbors]);
    sheet.points = newPositions(nodes);
    if (sheet.only) sheet.only = unique([...sheet.only,...nodes]);
    select([id],id);
    sheet.view = framing(nodes,sheet.points,sheet.view);
    layout(); focus(board); note(`노드 리스트에서 ${name(id)} 열기 · 직접 이웃 표시`);
  };
  $("#rg-inspect").onclick = ev => {
    const doc = ev.target.closest("[data-doc]"), row = ev.target.closest("[data-highlight]");
    if (doc) openDetail(doc.dataset.doc);
    else if (row) {
      sheet.mark = sheet.mark===row.dataset.highlight ? "" : row.dataset.highlight;
      renderSide(); graph(); focus(palette ? query : board);
    }
  };
  $("#windows").onclick = ev => {
    const win = ev.target.closest("[data-win]");
    if (!win) return;
    if (ev.target.closest("[data-dismiss]")) return closeDetail(win);
    const media = ev.target.closest("[data-act=media]");
    if (media) {
      media.closest(".rg-exhibit").classList.toggle("enlarged");
      return;
    }
    const reading = ev.target.closest(".rg-doc-copy,.rg-essay");
    if (reading) {
      win.querySelector("[data-reading]").removeAttribute("data-reading");
      reading.setAttribute("data-reading","");
      reading.tabIndex=0;
      win.dataset.place=reading.classList.contains("rg-essay") ? "설계 의도" : "명제 설명";
    }
    bringFront(win);
    if (ev.target.closest("[data-call]")) openPalette();
  };

  // 카드·라벨과 빈 곳을 누른 지점을 구분한다. 영역 판정은 원래 카메라에서만 한다.
  function localPoint(ev) {
    const rect=board.getBoundingClientRect();
    return [ev.clientX-rect.left,ev.clientY-rect.top];
  }
  function bounds(a,b) {
    return { left: Math.min(a[0],b[0]), top: Math.min(a[1],b[1]),
      width: Math.abs(a[0]-b[0]), height: Math.abs(a[1]-b[1]) };
  }
  const rect = $("#rectangle"), menu = $("#menu");
  board.onpointerdown = ev => {
    if (ev.button!==0 || drag || ev.target.closest(".rg-zoom,#all,#menu,#sideToggle")) return;
    menu.hidden=true;
    ev.preventDefault();
    focus(board);
    const node = ev.target.closest("[data-node]")?.dataset.node;
    const label = ev.target.closest("[data-label]")?.dataset.label;
    const initial = localPoint(ev);
    const el = node ? ev.target.closest(".rg-vertex") : ev.target.closest("[data-label]");
    const pos = el ? [parseFloat(el.style.left),parseFloat(el.style.top)] : initial;
    drag = { node, label, initial, pos, id:ev.pointerId, offset: pos.map((p,i)=>p-initial[i]) };
    board.setPointerCapture(ev.pointerId);
  };
  board.onpointermove = ev => {
    if (!drag || drag.id!==ev.pointerId) return;
    const p=localPoint(ev), [x,y]=drag.initial;
    if (!drag.moving && Math.hypot(p[0]-x,p[1]-y)<5) return;
    if (!drag.node && !drag.label) {
      if (!drag.moving && palette) {
        end();
        graph();
        note(`5px · ${pct(sheet.view.z)} 복원 후 기존 카드와 라벨에서 선택`);
      }
      drag.moving=true;
      drag.area=bounds(drag.initial,p);
      rect.hidden=false;
      for (const [k,n] of Object.entries(drag.area)) rect.style[k]=`${n}px`;
      return;
    }
    drag.moving=true;
    const v=palette?.view || sheet.view;
    drag.pos=near([(p[0]+drag.offset[0]-width()/2)/v.z+v.x,(p[1]+drag.offset[1]-height()/2)/v.z+v.y]);
    graph();
  };
  function stopDrag(abort) {
    if (!drag) return;
    const { node,label,pos,moving,area,id }=drag;
    drag=null;
    if (board.hasPointerCapture(id)) board.releasePointerCapture(id);
    rect.hidden=true;
    if (abort) {
      graph(); focus(palette ? query : board);
      return note(palette ? "드래그 취소 · 미리보기 유지" : "드래그 취소 · 배치 유지");
    }
    if (node) {
      if (palette) return commit([node],{ node, pos:moving ? pos : null });
      if (moving) sheet.points[node]=pos;
      select([node],node);
    } else if (label) {
      if (palette && preview?.id===label) return commit(preview.nodes, {relation:label,pos:moving ? pos : null});
      if (palette) end();
      if (moving) sheet.labels[label]=pos;
      sheet.mark=label;
    } else {
      if (palette) end();
      const inside = el => {
        if (!area) return false;
        const item=el.getBoundingClientRect(), origin=board.getBoundingClientRect();
        return item.left-origin.left < area.left+area.width && item.right-origin.left > area.left &&
          item.top-origin.top < area.top+area.height && item.bottom-origin.top > area.top;
      };
      select($$("[data-node]").filter(inside).map(el=>el.dataset.node));
      sheet.mark=$$("[data-label]").find(inside)?.dataset.label || "";
    }
    layout();
    focus(board);
    note(`${sheetTitle()} · ${node ? name(node) : label ? rule(label).name : moving ? "영역 선택" : "선택 해제"} · ${pct(sheet.view.z)}`);
  }
  board.onpointerup = ev => { if (drag?.id===ev.pointerId) stopDrag(false); };
  board.onlostpointercapture = board.onpointercancel = () => stopDrag(true);
  window.addEventListener("blur",()=>{ if (drag) stopDrag(true); });
  board.oncontextmenu = ev => {
    const node=ev.target.closest("[data-node]")?.dataset.node;
    if (!node) return;
    ev.preventDefault();
    const [x,y]=localPoint(ev);
    menu.innerHTML=`<button data-star="${node}">${stars.has(node) ? "즐겨찾기 해제" : "즐겨찾기에 추가"}</button><button>취소</button>`;
    menu.style.left=`${Math.min(x,width()-140)}px`;
    menu.style.top=`${Math.min(y,height()-80)}px`;
    menu.hidden=false;
    focus(menu.firstElementChild);
  };
  menu.onclick=ev=>{
    const node=ev.target.dataset.star;
    if (node) {
      toggle(stars,node);
      library();
      note(`${name(node)} 즐겨찾기 ${stars.has(node) ? "추가" : "해제"} · 배치 유지`);
    }
    menu.hidden=true;
    focus(palette ? query : board);
  };
  board.onclick = ev => {
    if (ev.detail!==0) return;
    const {node,label}=ev.target.closest("button")?.dataset || {};
    if (node || label) { drag={node,label}; stopDrag(false); }
  };

  const special = {
    deleted: ["delete","명제 삭제 모의"],
    stale: ["late","늦은 응답 재현"],
    ime: ["compose","조합 중 Enter"],
  };
  function actions() {
    const front = !$("#windows").hidden && $("#windows .front");
    let controls;
    if (front) {
      controls=[["call","Ctrl+P 호출"],["return","호출 → Esc"]];
      if (selectedRep()==="t" && sheet.selected.length===1) controls.push(["unchanged","변화 없이 확정"]);
      else controls.push(["back","노드 뷰로"]);
    } else if (palette) {
      controls=[["next","↓ 다음 후보"],["enter","Enter 확정"],["esc","Esc 취소"]];
      if (scene==="ime") controls=[special.ime,["complete","조합 완료"],["enter","Enter 확정"],["esc","Esc 취소"]];
      if (["deleted","stale"].includes(scene)) controls.unshift(special[scene]);
      if (caller || !palette.text) controls.unshift(["supply","공급망 입력"]);
      if (scene==="zero") controls.unshift(["recent","최근 검색 보기"]);
    } else {
      controls=[["supply","공급망 다시 검색"],["recent","최근 검색"],["power","130 kW"],["initial","ㅈㄱㅌㅂ"]];
      if ($("#windows .front")) controls.unshift(["front","상세 창 보기"]);
    }
    const html=controls.map(([id,text])=>`<button data-action="${id}" class="${["call","enter","supply"].includes(id) ? "primary" : ""}">${text}</button>`).join("");
    if ($("#actions").dataset.content===html) return;
    $("#actions").dataset.content=html;
    $("#actions").innerHTML=html;
  }
  function dispatch(action) {
    switch (action) {
      case "next":
        focus(query);
        pointAt((palette.index+1)%Math.max(1,palette.rows.length),true);
        break;
      case "enter":
        focus(query);
        byKey({key:"Enter",target:query,preventDefault(){}});
        break;
      case "esc": cancel(); break;
      case "call": openPalette(); break;
      case "back": closeDetail($("#windows .front")); break;
      case "return": openPalette("공급망"); cancel(); break;
      case "unchanged": openPalette("증기터빈"); confirmRow(); break;
      case "front": bringFront($("#windows .front")); note("열어 둔 상세 창으로 돌아왔습니다."); break;
      case "recent": openPalette(""); break;
      case "power": openPalette("130 kW"); break;
      case "initial": openPalette("ㅈㄱㅌㅂ"); break;
      case "supply": openPalette("공급망"); break;
      case "compose":
        composing=true;
        openPalette("공급");
        byKey({key:"Enter",isComposing:true,target:query,preventDefault(){}});
        break;
      case "complete":
        composing=false;
        openPalette("공급망");
        note("한글 조합 완료 · Enter로 확정할 수 있습니다.");
        break;
      case "delete":
        if (!active()?.a) return note("관계 명제 한 행을 가리켜 주세요.");
        removed.add(active().id);
        showRows(); renderSide(); inspect(); focus(query);
        break;
      case "late": {
        openPalette("공급망");
        const pending = palette.version;
        const old = clone(palette.rows);
        refresh("30%");
        const current = palette.version;
        setTimeout(()=>{
          if (current!==palette?.version) return;
          if (pending===revision) palette.rows=old;
          else note(`늦은 ‘공급망’ 응답 무시 · 현재 ‘30%’ 후보 ${active()?.name || "없음"}만 확정 가능`);
        },450);
        break;
      }
    }
  }
  $("#actions").onclick=ev=>{
    const action=ev.target.closest("button")?.dataset.action;
    if (action) dispatch(action);
  };
  function start(key, trial) {
    scene=Object.hasOwn(sceneText,key) ? key : "supply";
    preferred=trial || "keep";
    drag=ask=caller=palette=preview=null;
    composing=false;
    revision++;
    if (dialog.open) dialog.close();
    rect.hidden=menu.hidden=$("#windows").hidden=true;
    $("#windows").replaceChildren();
    $(".rg-main").classList.remove("rg-show");
    $("#find").value="";
    $("#rg-input").value=$("#rg-input").defaultValue;
    detailId=0;
    folded=new Set(scene==="empty" ? ["자원"] : []);
    recent=[]; visits=[]; stars=new Set(); removed=new Set();
    const alt=()=>makeSheet(["t","u","o"],["t"],["o"]);
    tab="B";
    sheet=makeSheet(["t","u"],["t"]);
    let text="공급망";
    switch (scene) {
      case "empty": sheet=makeSheet([],[]); break;
      case "escape":
      case "zero":
        sheet.points.o=[1350,20];
        sheet.view={x:sheet.points.t[0],y:20,z:1.3};
        sheet.mark="c";
        break;
      case "hidden": sheet=alt(); break;
      case "group": sheet=makeSheet(ids,["t"],["o","f"]); break;
      case "edge": sheet=makeSheet(ids,["t"],["d"]); break;
      case "only":
        sheet=makeSheet(ids,["t"]);
        sheet.only=["t","u"];
        break;
      case "visible":
      case "far":
        sheet=makeSheet(["t","o"],["t"]);
        sheet.points.t=[-94,26];
        sheet.points.o=[scene==="far" ? 1720 : 94,26];
        sheet.view.z=1.3;
        text="출력 상한";
        break;
      case "connect": text="증기 공급 조건"; break;
      case "ime": text="공급"; break;
      case "remove": sheet=makeSheet(ids,["t"]); text="석유 발전기"; break;
    }
    pages={
      A:{sub:false,root:alt(),child:makeSheet(["t","s"],["t"])},
      B:{sub:false,root:sheet,child:alt()},
    };
    for (const b of $$("[data-scene]")) b.setAttribute("aria-pressed",scene===b.dataset.scene);
    for (const b of $$("[data-trial]")) b.setAttribute("aria-pressed",b.dataset.trial===trial);
    $("#trials").hidden=scene!=="switch";
    $("#flow").hidden=scene==="switch";
    $("#scene").value=$(`[data-scene="${scene}"]`) ? "" : scene;
    $("#guide").textContent=sceneText[scene];
    showRows();
    layout();
    lastFocus=board;
    focus(board);
    if (["detail","unchanged"].includes(scene)) {
      openDetail("c","A");
      openDetail("c","A",true);
      if (scene==="unchanged") openPalette("증기터빈");
    } else {
      openPalette(text,scene==="remove" ? "remove" : "add");
      if (scene==="zero") refresh("공급망 없음");
      if (scene==="ime") {
        composing=true;
        note("‘공급’ 조합 중 · 후보 갱신 · 확정 대기");
      }
      query.select();
    }
    if (trial) changeSheet("A");
    if (scene==="supply") $("#guide").textContent=sceneText.supply;
    actions();
  }
  for (const b of $$("[data-scene]")) b.onclick=()=>start(b.dataset.scene);
  function walkthrough(stage) {
    start("supply");
    if (stage==="before") {
      cancel();
      note("탭 B · 증기터빈 선택 · 외부 검증 결과에서 출력 상한 위반 확인");
    }
    if (stage==="apply" || stage==="read") confirmRow();
    if (stage==="read") openDetail("c");
  }
  for (const b of $$("[data-stage]")) b.onclick=()=>walkthrough(b.dataset.stage);
  for (const b of $$("[data-trial]")) b.onclick=()=>start("switch",b.dataset.trial);
  $("#scene").onchange=ev=>start(ev.currentTarget.value);
  $("#reset").onclick=()=>start(scene);
  function theme(dark) {
    document.documentElement.dataset.theme=dark ? "dark" : "light";
    $("#theme").innerHTML=dark ? "밝게" : "어둡게";
    $("#theme").setAttribute("aria-label",dark ? "밝은 테마로 전환" : "어두운 테마로 전환");
  }
  $("#theme").onclick=()=>{
    theme(document.documentElement.dataset.theme!=="dark");
    if (palette) focus(query);
  };
  theme(true);
  function loadScene() {
    const key=location.hash.slice(1);
    if ($$("[data-stage]").some(b=>b.dataset.stage===key)) walkthrough(key);
    else start(key);
  }
  window.addEventListener("hashchange",loadScene);
  window.addEventListener("resize",()=>{
    if (preview) palette.view=framing(preview.nodes,preview.points,palette.view);
    graph();
  });
  loadScene();
})();
