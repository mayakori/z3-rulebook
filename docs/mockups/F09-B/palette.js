(() => {
  "use strict";
  const { $, $$, e, ic, ids, items, name, art, rule, linked, relations, subjects, cap, panelContent, includePhoto } = example;
  const board = $("#rg-board"), query = $("#query"), list = $("#results"), dialog = $("#connectDialog");
  const dock = $("#palette"), header = $(".rg-header");
  const finding = () => palette?.mode==="find";
  const drafting = () => palette?.mode==="codex";
  const inputMode = () => drafting() ? "codex" : finding() ? "find" : "command";
  const nextMode = { command:"find", find:"codex", codex:"command" };
  let codexDraft = "";
  const frontWindow = () => $("#windows").hidden ? null : $("#windows .front");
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
    commands: "입력란에서 Tab을 누르면 명령 → 고급 검색 → Codex 입력 순으로 전환합니다.",
    codex: "Codex 입력은 초안만 작성합니다. 전송은 지원하지 않습니다. Tab을 누르면 명령으로 돌아갑니다.",
    fresh: "사용 기록이 없어도 현재 실행할 수 있는 명령이 표시됩니다.",
    supply: "‘공급망’의 첫 후보를 미리 봅니다. ↓로 바꾸거나 Enter로 한 건만 추가하세요.",
    advanced: "현재 창에서만 찾습니다. 돋보기나 Ctrl+P로 명령 모드에 돌아갑니다.",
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
    switch: "탭 B에서 ‘공급망’을 미리 보고 있습니다. 아래에서 탭 A나 하위 시트로 옮기는 동작을 시험합니다.",
  };
  function basePoints() {
    const distance = Math.min(cap(width() * .19, 103, 155), Math.max(72, width()/2 - 77));
    const slope = cap((width() - 170) / 2 - distance, 0, 46);
    const y = cap(height() / 2 - 74, 110, 165);
    const row = 26;
    const clearance = width() >= 600 && innerHeight > 750 ? 153 : 115;
    const top = Math.max(row - y, clearance - height()/2);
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
    let demo = scene;
    if (drafting()) demo = "codex";
    else if (palette && !reading && ["advanced","supply","commands","codex"].includes(scene)) {
      demo = finding() ? "advanced" : ["advanced","supply"].includes(scene) ? "supply" : "commands";
    }
    for (const btn of $$("[data-scene]")) btn.setAttribute("aria-pressed",btn.dataset.scene===demo);
    for (const btn of $$("[data-stage]")) btn.setAttribute("aria-pressed",demo==="supply" && btn.dataset.stage===stage);
    const focused = document.activeElement;
    const win = focused?.closest("[data-win]");
    const focus = focused === query ? (drafting() ? "Codex 입력" : finding() ? "고급 검색" : "팔레트") :
      win ? `상세 창 ${win.dataset.win} · ${win.dataset.place}` : focused === board ? "노드 뷰" :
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
        <span class="rg-rule-line">${ic(r.icon)}<span class="rule-name">${r.name}</span>${r.id==="c" ? '<span class="rg-pill rg-fail">위반</span>' : ""}</span>
        <span class="rg-rule-caption">${r.body}</span>
        ${r.id==="c" ? `<span class="rg-rule-readout" style="color:var(--hot)">${e(r.result)}　·　10 kW 초과</span>` : ""}
        </button>${open(r)}</div>`).join("")}</div></section>`;
  }
  function library() {
    const filter = demoSearch.normalize($("#find").value);
    $("#rg-lib").innerHTML = ["설비","자원","강화"].map(kind => {
      const rows = ids.filter(id => items[id].kind === kind && demoSearch.normalize(name(id)).includes(filter));
      if (!rows.length) return "";
      const expanded = filter || !folded.has(kind) || (finding() && rows.includes(active()?.id));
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
      paths += `<g data-wire="${r.id}" style="color:var(--${tone})"><path d="${path}" fill="none" stroke="currentColor"
        stroke-width="${hit ? 2.5 : 1.6}" stroke-linecap="round" ${r.id==="c" || r.id==="b" ? 'stroke-dasharray="5 4"' : ""}/>
        <path fill="currentColor" d="M0 0L-7 -3L-7 3Z" transform="translate(${x2},${y2}) rotate(${Math.atan2(dy,dx)*180/Math.PI})"/></g>`;
      marks += `<button class="rg-mark ${r.id==="c" ? "rg-err" : r.id==="b" ? "rg-fx" : ""} ${hit ? "pending" : ""}"
        data-label="${r.id}" style="left:${mx}px;top:${my}px" aria-label="${r.name}" aria-pressed="${sheet.mark===r.id}">
        ${r.id==="c" ? ic("warn") : ""}${r.short}</button>`;
    }
    $("#rg-wires").innerHTML = paths;
    $("#rg-marks").innerHTML = marks;
  }

  // 두 모드는 같은 입력 요소를 쓴다. 고급 검색은 현재 창에 이미 있는 대상만 읽는다.
  function windowResults(text) {
    const rows = demoSearch.find(text, {hidden:[]}, "find", removed);
    if (palette.win) return rows.filter(r => r.id===palette.win.dataset.docId);
    return rows.filter(r => items[r.id] || r.nodes.includes(selectedRep()) ||
      (r.nodes.every(shown) && !sheet.hidden.includes(r.id)));
  }
  function clearMatches() {
    for (const el of $$(".found")) el.classList.remove("found");
    for (const el of $$(".found-text")) el.replaceWith(el.textContent);
    $(".find-extra")?.remove();
    for (const wire of $$("[data-wire] .find-wire")) wire.remove();
  }
  function resetFind() {
    if (dock.parentElement!==header) {
      header.append(dock);
      header.querySelector(".idle-copy")?.remove();
      for (const idle of $$(".detail-head .title-field")) idle.hidden=false;
    }
    if (finding()) {
      clearMatches();
      if (!palette.win) { library(); renderSide(); }
    }
  }
  function markText(el, row, text) {
    if (!el || !text) return;
    const hits = row.hits.filter(hit=>hit.text===text);
    if (!hits.length) return;
    const indices = new Set(hits.flatMap(h=>h.indices));
    el.innerHTML = [...text].map((ch,i)=>indices.has(i) ? `<mark class="found-text">${e(ch)}</mark>` : e(ch))
      .join("").replaceAll("</mark><mark class=\"found-text\">","");
  }
  function showMatch(row) {
    clearMatches();
    const win = palette.win;
    if (!win) {
      palette.view = clone(sheet.view);
      if (row?.nodes?.every(shown)) {
        palette.view=framing(row.nodes,sheet.points,palette.view,false,sheet.labels[row.id]);
      }
      graph();
      library();
      renderSide();
    }
    $("#guide").textContent=win
      ? "이 상세 창에서만 찾습니다. Tab은 Codex 입력, Ctrl+P는 메인 윈도우의 명령으로 전환합니다."
      : "고급 검색은 현재 창에서만 찾습니다. Tab은 Codex 입력, Ctrl+P는 명령으로 전환합니다.";
    if (!row || row.previous || removed.has(row.id)) {
      note(!palette.text.trim() ? "고급 검색 · 현재 창에서 찾기" : "현재 창에서 일치하는 결과 없음 · 배치 유지");
      return;
    }
    const id=row.id;
    if (win) {
      markText(win.querySelector(".detail-head h2"),row,row.name);
      markText(win.querySelector(".rg-doc-copy p"),row,row.body);
      markText(win.querySelector(".rg-doc-math strong"),row,row.result);
      if (palette.collapsed) win.querySelector(".rg-doc-copy .found-text")?.scrollIntoView({block:"nearest"});
    } else if (items[id]) {
      const card=$(`[data-node="${id}"]`), entry=$(`[data-lib="${id}"]`);
      const el=card || entry;
      el?.parentElement.classList.add("found");
      markText(card?.querySelector(".rg-node-name") || entry?.querySelector("span"),row,row.name);
    } else {
      const label=$(`[data-label="${id}"]`);
      label?.classList.add("found");
      const line=$(`[data-wire="${id}"] path`);
      if (line) {
        const glow=line.cloneNode();
        glow.classList.add("find-wire");
        glow.setAttribute("stroke","var(--teal)");
        glow.setAttribute("stroke-width","6");
        glow.setAttribute("opacity",".45");
        line.before(glow);
      }
      const entry = row.owner && selectedRep()===row.owner ? $(".rg-identity") : $(`[data-highlight="${id}"]`)?.parentElement;
      if (entry) {
        entry.classList.add("found");
        markText(entry.querySelector(".rule-name"),row,row.name);
        markText(entry.querySelector(".rg-rule-caption"),row,row.body);
      }
      if (!entry || row.hits.some(hit=>hit.text===row.result || row.owner && hit.title)) {
        const box=document.createElement("div");
        box.className="find-extra";
        box.innerHTML=`<b>${e(row.name)}</b><button data-doc="${id}" aria-label="${e(row.name)} 상세">${ic("pop")}</button><p>${e(row.result || row.body)}</p>`;
        markText(box.querySelector("b"),row,row.name);
        markText(box.querySelector("p"),row,row.result || row.body);
        $("#rg-inspect").prepend(box);
      }
      const owner = row.owner && $(`[data-node="${row.owner}"]`);
      if (owner) owner.parentElement.classList.add("found");
    }
    note(`${win ? `상세 창 ${win.dataset.win}` : "메인 윈도우"} · ${row.name} · 위치 강조 · 배치 유지`);
  }
  function chooseTool(tool) {
    if (composing || dialog.open) return;
    if (palette && inputMode()===tool) {
      palette.collapsed=false;
      showRows();
      return focus(query);
    }
    // 명령과 검색의 입력만 공유한다. Codex 초안은 검색기로 넘기지 않는다.
    const text=palette?.text || "";
    const origin=caller;
    const previous=palette?.previous;
    if (palette) end();
    openPalette(text,tool);
    if (tool==="command") $("#guide").textContent=sceneText.commands;
    if (previous) palette.previous=previous;
    if (origin && !caller) caller=origin;
    if (!drafting()) query.select();
  }
  function cycleMode() { chooseTool(nextMode[inputMode()]); }

  // 최근 검색은 Q08의 문자열을 다시 찾는다. 명령 순서는 이 시연의 메모리에만 둔다.
  const commands = [
    { command:"add", group:"노드 뷰", name:"노드 추가…", hint:"노드 또는 명제 선택" },
    { command:"remove", group:"노드 뷰", name:"시트에서 제거…", hint:"배치한 노드 선택" },
    { command:"fit", group:"노드 뷰", name:"화면에 맞추기", keys:["F"] },
    { command:"normal", group:"노드 뷰", name:"배율 100%로 복원" },
    { command:"find", group:"검색", name:"고급 검색", keys:["Ctrl","F"] },
    { command:"report", group:"검증 결과", name:"위반 근거 보기" },
  ];
  let usage;
  function remember(token) {
    usage = [token, ...usage.filter(t=>t!==token)].slice(0,100+commands.length);
  }
  function available(command) {
    if (command==="remove" || command==="fit") return ids.some(isPresent);
    if (command==="report") return !removed.has("c");
    return true;
  }
  function commandRows(text) {
    const key=demoSearch.normalize(text);
    const eligible=commands.filter(r=>available(r.command) &&
      demoSearch.normalize(r.group + r.name).includes(key));
    const searches=recent.map(name=>({name, previous:true, token:"q:"+demoSearch.normalize(name)}));
    const ranked=[
      ...(key ? [] : searches),
      ...eligible.map(r=>({...r,token:r.command})),
    ];
    const used=usage.map(token=>ranked.find(r=>r.token===token)).filter(Boolean);
    const other=ranked.filter(r=>!usage.includes(r.token));
    return [
      ...used.map((r,i)=>({...r, section:!key && i===0 ? "최근에 사용한 항목" : ""})),
      ...other.map((r,i)=>({...r, section:!key && used.length && i===0 ? "기타 명령" : "", divider:!key && used.length && i===0})),
    ];
  }
  function commandItem(row, attrs) {
    const label=row.previous ? "다시 찾기" : row.group;
    const shortcut=(row.keys || []).map(k=>`<kbd>${k}</kbd>`).join(" + ");
    const tag=row.section ? `<small class="group-label">${row.section}</small>` : "";
    return `<div ${attrs} class="command-item${row.divider ? " split" : ""}">
      <span class="cmd-name"><span>${label}</span>${e(row.name)}</span>
      ${shortcut ? `<span class="key-chord">${shortcut}</span>` : ""}${tag}</div>`;
  }
  function runCommand(row) {
    const id=row.command;
    if (!available(id)) return refresh(palette.text);
    if (id==="add" || id==="remove") {
      palette.mode=id;
      palette.view=clone(sheet.view);
      refresh("");
      focus(query);
      return;
    }
    remember(id);
    if (id==="find") {
      refresh("");
      return chooseTool("find");
    }
    if (id==="report") return openDetail("c");
    const before=sheet.view;
    const after=id==="normal" ? {...before,z:1} : framing(ids.filter(shown),sheet.points,before,true);
    const changed=["x","y","z"].some(k=>after[k]!==before[k]);
    sheet.view=after;
    finish(changed,`${row.name} · ${pct(after.z)}`);
  }

  function showRows(reset = false) {
    const find = finding(), draft = drafting();
    dock.dataset.toolActive = inputMode();
    const tool=$("#tool");
    tool.innerHTML=ic(draft ? "terminal" : find ? "search" : "right");
    tool.title=find || draft ? "커맨드 팔레트로 전환 · Ctrl+P" : "고급 검색으로 전환 · Ctrl+F";
    tool.setAttribute("aria-label",tool.title);
    $("#findScope").hidden = !find;
    if (find) {
      $("#findScope span").textContent = palette.win ? `고급 검색 · ${rule(palette.win.dataset.docId).name}` : "고급 검색 · 메인 윈도우";
      $("#findScope b").textContent = palette.text.trim() ? `${palette.rows.filter(r=>!removed.has(r.id)).length}건` : "";
    }
    query.setAttribute("aria-label",draft ? "Codex 입력 · 전송 미지원" : find ? "고급 검색" : "커맨드 팔레트 입력");
    query.placeholder = !palette ? "명령 또는 노드 찾기" : draft ? "요청 초안 입력" : find ? "현재 창에서 찾기" :
      palette.mode==="remove" ? "시트에서 제거할 노드 선택" : palette.mode==="add" ? "추가할 노드 또는 명제 선택" : "";
    $("#enterHint").textContent = find ? "위치 확인" : "확정";
    $("#keyhelp").hidden = !find;
    list.setAttribute("aria-label",find ? "현재 창의 결과" : "최근 검색과 실행할 명령");
    $("#popup").hidden = !palette || draft || !!palette.collapsed;
    $("#sheet-nav").inert = !$("#popup").hidden && !palette?.win;
    $("#hint").hidden = !!palette;
    query.setAttribute("role",draft ? "textbox" : "combobox");
    if (draft) {
      query.removeAttribute("aria-expanded");
      query.removeAttribute("aria-controls");
      query.removeAttribute("aria-autocomplete");
    } else {
      query.setAttribute("aria-expanded", !$("#popup").hidden);
      query.setAttribute("aria-controls","results");
      query.setAttribute("aria-autocomplete","list");
    }
    query.removeAttribute("aria-activedescendant");
    if (!palette || draft) {
      query.value = draft ? codexDraft : "";
      list.replaceChildren();
      return;
    }
    const offset = reset ? 0 : list.scrollTop;
    const rows = palette.rows.map((row,i) => {
      const attrs = `role="option" id="opt-${i}" data-row="${i}" aria-selected="${i===palette.index}"`;
      if (row.command || row.previous) return commandItem(row,attrs);
      const [first,...others] = row.hits;
      const expanded = palette.expanded.has(row.id);
      const icon = items[row.id] ? art(row.id) : ic(row.owner ? "plan" : "link");
      const disabled = removed.has(row.id);
      const desc = row.nodes.map(name).join(" · ");
      const more = others.length && !disabled
        ? `<button data-more="${row.id}" aria-expanded="${expanded}">${expanded ? "접기" : `외 ${others.length}곳`}${ic("down")}</button>` : "";
      return `<div ${attrs} aria-disabled="${disabled}">
        <div class="result-head">${icon}<small>${palette.mode==="remove" ? "시트에서 제거" : row.kind}</small><b>${first.title ? first.markup : row.name}</b>
        ${first.title && !items[row.id] ? `<small class="related-names">${desc}</small>` : ""}${disabled ? "삭제됨" : more}</div>
        ${!first.title ? `<div class="snippet">${first.markup}</div>` : ""}
        ${expanded ? others.map(hit=>`<div class="snippet">${hit.markup}</div>`).join("") : ""}
      </div>`;
    });
    const empty = !palette.text.trim();
    list.innerHTML = rows.join("") || `<p class="empty-result">${empty && find ? "현재 창에서 찾을 내용을 입력하세요." : "결과 없음"}</p>`;
    list.scrollTop = offset;
    if (active() && !palette.collapsed) query.setAttribute("aria-activedescendant", `opt-${palette.index}`);
  }
  function inspect() {
    const row = active();
    preview = null;
    if (finding()) return showMatch(row);
    if (row && !row.previous && !row.command && !removed.has(row.id)) {
      const points = newPositions(row.nodes);
      preview = { ...row, points };
      palette.view = framing(row.nodes,points,palette.view,false,sheet.labels[row.id]);
    }
    graph();
    const what = row?.previous ? `‘${row.name}’ 다시 찾기 · 배치 유지` :
      row?.command ? `${row.name}${row.hint ? " · "+row.hint : ""}` :
      !row ? "결과 없음 · 직전 시점 유지" : removed.has(row.id) ? "삭제됨 · 확정할 수 없습니다." :
      `${row.name} · ${palette.mode==="remove" ? "제거 시험" : "미리보기"} · ${pct(palette.view.z)}`;
    note(`${sheetTitle()}　${what}`);
  }
  function refresh(text) {
    palette.collapsed = false;
    palette.text = text;
    palette.index = 0;
    palette.expanded.clear();
    palette.version = ++revision;
    if (drafting()) {
      preview = null;
      palette.rows = [];
      showRows();
      graph();
      $("#guide").textContent=sceneText.codex;
      actions();
      return note("Codex 입력 · 목업 전용 초안 · 전송 안 함");
    }
    if (finding()) {
      palette.rows = text.trim() ? windowResults(text) : recent.map(name=>({ name, previous: true }));
    } else if (palette.mode==="command") {
      palette.rows = [...commandRows(text), ...demoSearch.find(text,sheet,"command",removed)];
    } else {
      palette.rows = demoSearch.find(text,sheet,palette.mode,removed);
    }
    if (query.value!==text) query.value = text;
    showRows(true);
    inspect();
    actions();
  }
  function focus(el) {
    (el?.isConnected && !el.closest("[hidden]") ? el : board).focus({ preventScroll:true });
    evidence();
  }
  function openPalette(text, mode="command") {
    if (dialog.open) return;
    if (!palette) {
      const front = frontWindow();
      $(".rg-main").classList.remove("rg-show");
      if (scene==="supply") $("#guide").textContent="발전 설비 폴더 전체에서 찾고, 현재 후보 한 건만 캔버스에 미리 봅니다.";
      caller = front ? { win: front, element: front.querySelector("[data-reading]") } : null;
      const win = mode==="find" || mode==="codex" ? front : null;
      if (win) {
        header.insertAdjacentHTML("beforeend",`<div class="title-field idle-copy" aria-hidden="true">
          <div class="bar">${ic("right")}명령 또는 노드 찾기</div></div>`);
        win.querySelector(".title-field").hidden = true;
        win.querySelector(".detail-head").append(dock);
      } else $("#windows").hidden = true;
      const previous = lastFocus?.isConnected && lastFocus!==query && !lastFocus.closest("#windows") ? lastFocus : board;
      palette = { mode, view: clone(sheet.view), expanded: new Set(), previous, sheet, win };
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
    resetFind();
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
      $("#guide").textContent = "상세 창에서 Ctrl+F로 명제를 찾고, Ctrl+P로 메인 윈도우의 팔레트를 엽니다.";
      note(`${message} · 상세 창 ${origin.win.dataset.win}의 ${origin.win.dataset.place} 복귀`);
    } else {
      focus(changed ? board : previous);
      note(message);
    }
  }
  function cancel() {
    if (drafting()) {
      $("#guide").textContent="Codex 입력을 닫았습니다. 이 장면에서 다시 전환하면 초안이 남아 있습니다.";
      return finish(false,"Codex 입력 종료 · 전송 안 함");
    }
    if (finding()) {
      $("#guide").textContent = "고급 검색을 닫았습니다. Ctrl+P로 명령을 열고 Ctrl+F로 현재 창에서 찾습니다.";
      return finish(false,"고급 검색 종료 · 배치 유지");
    }
    if (palette) finish(false, `검색 취소 · ${sheetTitle()} 시점 ${pct(sheet.view.z)} 복원`);
  }
  function record() {
    const text = palette.text.trim();
    if (!text) return;
    const key = demoSearch.normalize(text);
    recent = [text, ...recent.filter(t => demoSearch.normalize(t)!==key)].slice(0,100);
    remember("q:"+key);
  }
  function confirmRow() {
    if (!palette || drafting() || composing || dialog.open) return;
    const row = active();
    if (row?.command) return runCommand(row);
    if (row?.previous) return openPalette(row.name);
    if (!row) {
      if (palette.text.trim()) {
        record();
        note("검색어만 기록했습니다. Esc로 검색 전 위치로 돌아갑니다.");
      }
      return;
    }
    if (finding() && !removed.has(row.id)) {
      record();
      palette.collapsed = true;
      showRows();
      showMatch(row);
      focus(query);
      return;
    }
    if (!preview || removed.has(row.id)) return note("삭제된 명제는 확정할 수 없습니다.");
    commit(row.nodes, { relation: row.a && row.id });
  }
  function commit(nodes, opts={}) {
    if (!palette || finding() || drafting() || palette.sheet!==sheet || palette.version!==revision) return;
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
    if (matched) {
      remember(palette.mode==="remove" && !node ? "remove" : "add");
      record();
    }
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
    win.dataset.docId = id;
    win.dataset.place = intent ? "설계 의도" : "명제 설명";
    win.innerHTML = `<header class="detail-head"><h2>${r.name}</h2>
      <div class="title-field"><div class="bar"><div class="switcher">
        <button data-call aria-label="메인 윈도우에서 커맨드 팔레트 열기" title="커맨드 팔레트 · Ctrl+P">${ic("terminal")}</button>
        <button data-local-find title="고급 검색 · Ctrl+F" aria-label="상세 창 고급 검색">${ic("search")}</button>
      </div><button class="launch-find" data-local-find>이 창에서 찾기</button><small>Ctrl F</small></div></div>
      <small>탭 ${from} · 상세 창 ${number}</small>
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
    focus(board);
    note(`그래프 배율 ${pct(target.view.z)}`);
  }
  function byKey(ev) {
    const key = ev.key;
    if (dialog.open || ev.defaultPrevented) return;
    if (palette && ev.target===query && key==="Tab" && !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      ev.preventDefault();
      if (!ev.repeat && !composing && !ev.isComposing && ev.keyCode!==229) cycleMode();
      return;
    }
    if (composing || ev.isComposing || ev.keyCode===229) {
      if (ev.ctrlKey && ["f","p"].includes(key.toLowerCase())) ev.preventDefault();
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
    if (ev.ctrlKey && !ev.altKey && !ev.shiftKey && ["f","p"].includes(key.toLowerCase())) {
      ev.preventDefault();
      if (!ev.repeat) chooseTool(key.toLowerCase()==="f" ? "find" : "command");
      return;
    }
    if (key==="Escape" && !palette && frontWindow()) {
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
    if (drafting()) {
      if (key==="Enter") {
        ev.preventDefault();
        note("요청을 보내지 않고 초안만 유지합니다.");
      }
      return;
    }
    if (key==="Enter") {
      ev.preventDefault();
      if (ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey)
        return note("조합 키로는 확정하거나 요청을 실행하지 않습니다.");
      if (!ev.repeat) confirmRow();
    }
    if (["ArrowDown","ArrowUp"].includes(key)) {
      ev.preventDefault();
      if (palette.collapsed) { palette.collapsed=false; showRows(); }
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
  $("#tool").onclick=()=>chooseTool(finding() || drafting() ? "command" : "find");
  query.oninput = () => {
    if (drafting()) codexDraft=query.value;
    else if (palette) refresh(query.value);
  };
  query.addEventListener("compositionstart", () => { composing = true; });
  query.addEventListener("compositionend", () => {
    composing = false;
    if (drafting()) codexDraft=query.value;
    else if (palette && query.value!==palette.text) refresh(query.value);
  });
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
    focus(board);
  };
  $("#violation").onclick = () => openDetail("c");
  $("#rg-lib").onclick = ev => {
    const fold = ev.target.closest("[data-fold]");
    if (fold) {
      toggle(folded,fold.dataset.fold);
      library();
      return focus($(`[data-fold="${fold.dataset.fold}"]`));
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
      renderSide(); graph(); focus($(`[data-highlight="${row.dataset.highlight}"]`));
    }
  };
  $("#windows").onclick = ev => {
    if (ev.target.closest("#palette")) return;
    const win = ev.target.closest("[data-win]");
    if (!win) return;
    if (palette?.win) end();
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
    if (ev.target.closest("[data-call]")) chooseTool("command");
    if (ev.target.closest("[data-local-find]")) chooseTool("find");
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
    if (finding() || drafting()) { ev.preventDefault(); return focus(board); }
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
  // A background window can retain the input as document.activeElement.
  function syncWindowFocus() {
    dock.toggleAttribute("data-inactive", document.hidden || !document.hasFocus());
  }
  window.addEventListener("blur",()=>{
    dock.toggleAttribute("data-inactive",true);
    if (drag) stopDrag(true);
  });
  window.addEventListener("focus",syncWindowFocus);
  document.addEventListener("visibilitychange",syncWindowFocus);
  syncWindowFocus();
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
    if (!finding() && !drafting() && (node || label)) { drag={node,label}; stopDrag(false); }
  };

  const special = {
    deleted: ["delete","명제 삭제 모의"],
    stale: ["late","늦은 응답 재현"],
    ime: ["compose","조합 중 Enter"],
  };
  function actions() {
    const front = !$("#windows").hidden && $("#windows .front");
    let controls;
    if (drafting()) {
      controls=[["cycle","Tab · 명령"],["esc","Esc 닫기"]];
    } else if (finding()) {
      controls=[["power","130 kW"],["supply","공급망"],["enter","위치 확인"],["esc","Esc 취소"]];
    } else if (front) {
      controls=[["call","Ctrl+P 호출"],["return","호출 → Esc"]];
      controls.push(["find-detail","Ctrl+F 검색"]);
      if (selectedRep()==="t" && sheet.selected.length===1) controls.push(["unchanged","변화 없이 확정"]);
      else controls.push(["back","노드 뷰로"]);
    } else if (palette) {
      controls=[["next","↓ 다음 후보"],["enter","Enter 확정"],["esc","Esc 취소"]];
      if (palette.mode==="command") controls[1][1]="Enter 실행";
      if (scene==="ime") controls=[special.ime,["complete","조합 완료"],["enter","Enter 확정"],["esc","Esc 취소"]];
      if (["deleted","stale"].includes(scene)) controls.unshift(special[scene]);
      if (caller || (!palette.text && scene!=="commands")) controls.unshift(["supply","공급망 입력"]);
      if (scene==="zero") controls.unshift(["recent","최근 검색 보기"]);
      if (scene==="switch") controls.unshift(["sheet","하위 시트 전환"]);
      if (scene==="commands" && !palette.text && palette.mode==="command") controls.unshift(["fresh","기록 없는 예시"]);
    } else {
      controls=[["call","Ctrl+P 명령"],["supply","공급망 다시 검색"],["power","130 kW"],["initial","ㅈㄱㅌㅂ"]];
      if ($("#windows .front")) controls.unshift(["front","상세 창 보기"]);
    }
    if (palette && !drafting()) controls.unshift(["cycle",finding() ? "Tab · Codex" : "Tab · 고급 검색"]);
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
      case "cycle": cycleMode(); break;
      case "call": chooseTool("command"); break;
      case "fresh": start("fresh"); break;
      case "sheet": changeSheet(tab,true); break;
      case "find-detail": chooseTool("find"); openPalette("130kW"); break;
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
    resetFind();
    scene=Object.hasOwn(sceneText,key) ? key : "commands";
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
    recent=[]; usage=[]; visits=[]; stars=new Set(); removed=new Set();
    codexDraft="";
    const alt=()=>makeSheet(["t","u","o"],["t"],["o"]);
    tab="B";
    sheet=makeSheet(["t","u"],["t"]);
    let text="공급망";
    switch (scene) {
      case "commands":
        recent=["공급망"];
        usage=["q:공급망","fit"];
        text="";
        break;
      case "codex":
      case "fresh": text=""; break;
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
      const mode = { advanced:"find", remove:"remove", codex:"codex" }[scene] || "command";
      openPalette(text,mode);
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
  $("#theme").onclick=()=>theme(document.documentElement.dataset.theme!=="dark");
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
