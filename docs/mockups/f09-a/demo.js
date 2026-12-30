// 한 HTML 안에서 메인과 상세 창을 전환한다. 모든 상태는 페이지 수명 동안에만 유지한다.
(() => {
  "use strict";
  const {root, $, $$, ic, e, cap, items, ids, statements, relations, subjects,
    rule, art, name, panelContent, includePhoto} = preview;
  const {query, marked, key} = findInWindow;
  const main = $("#main-window"), detail = $("#detail-window"), board = $("#rg-board");
  const side = $("#rg-inspect"), paper = $("#paper"), finder = $("#finder"), input = $("#query");
  const scene = $("#scene"), log = $("#history"), message = $("#message"), dock = $("#dock");
  const label = w => w.doc ? rule(w.doc).name + " #" + w.id : "메인 윈도우";
  // 프리뷰에서 한 문장을 노드 정의와 별도 정의 명제 원문 양쪽에 쓴다.
  const nodes = ids.map(id => ({id, name:name(id), node:true, definition:items[id].definition}));
  let windows, active, serial, sheet, recent, visits, saving, source, command;
  let composing = false, held = false;

  function createWindow(doc, origin = null) {
    const win = {id: serial++, doc, origin, find:null, hit:null, scroll:0,
      focus:doc ? "#paper" : "#rg-board", note:"Ctrl+F로 이 창에서 찾으세요."};
    windows.push(win);
    return win;
  }

  function status(note = active.note) {
    active.note = note;
    message.textContent = note;
    const step = currentStep();
    for (const button of $$("[data-step]"))
      button.setAttribute("aria-current", +button.dataset.step === step ? "step" : "false");
    $("#step-note").textContent = [
      "단계를 누르면 130kW 예시를 재현합니다.",
      "130kW · 메인에서는 명제 2건",
      "연결선과 설명 패널에서 같은 명제 확인",
      "130kW · 이 상세 창에서는 명제 1건",
      "130 kW > 120 kW · 10 kW 초과",
      "‘출력 상한’ 결과와 검색어 복원"
    ][step];
    $("#sheet").textContent = `배치 ${sheet.placed.length} · 숨김 ${sheet.hidden.length}` +
      (sheet.limited ? " · 선택만 보기" : "") + " · 선택 " + name(sheet.selected);
    $("#history-toggle").innerHTML = `최근 검색 ${recent.length} · 최근 방문 ${visits.length} ${ic("down")}`;
    if (!log.hidden) renderHistory();
  }

  function remember(raw) {
    if (!saving || !key(raw)) return;
    const when = new Date().toLocaleTimeString("ko-KR", {hour12:false});
    recent = [{raw, when}, ...recent.filter(r => key(r.raw) !== key(raw))].slice(0,100);
  }
  function recentRows() {
    return recent.map(({raw, when}, i) => `<div class="recent">
      <button data-recall="${i}">${e(raw)}</button><time>${when}</time>
      <button data-remove="${i}" aria-label="${e(raw)} 기록 삭제">${ic("close")}</button></div>`).join("");
  }
  function renderHistory() {
    log.innerHTML = `<div class="history-top"><h2>최근 검색</h2>
      <label><input type="checkbox" id="save" ${saving ? "checked" : ""}>검색어 저장</label>
      <button id="clear-log" ${recent.length ? "" : "disabled"}>전체 삭제</button></div>
      ${recentRows() || "<p>확정한 검색어가 없습니다.</p>"}
      <h2>최근 방문</h2><p>${visits.map(id => rule(id).name).join(" · ") || "직접 연 문서가 없습니다."}</p>
      <p>현재 시연에서만 유지됩니다.</p>`;
  }
  function toggleHistory(show) {
    log.hidden = !show;
    $("#history-toggle").setAttribute("aria-expanded", String(show));
    if (show) renderHistory();
  }

  // 배치 가능 여부와 화면에 그릴 수 있는지는 다르다. 검색 중에는 배치를 변경하지 않는다.
  function visible(id) {
    return sheet.placed.includes(id) && !sheet.hidden.includes(id) &&
      (!sheet.limited || sheet.selected === id);
  }
  const onBoard = r => subjects(r).every(visible);
  const placeable = r => !sheet.hidden.includes(r.id) &&
    (r.node || subjects(r).every(id => !sheet.hidden.includes(id)));
  function objects(w) {
    const available = w.doc ? [rule(w.doc)] :
      nodes.concat(statements.filter(r => onBoard(r) || placeable(r) || subjects(r).includes(sheet.selected)));
    return available.filter(r => r.id !== "c" || source !== "deleted")
      .map(r => r.id === "c" && source === "changed" ? {...r, body:r.body.replaceAll("총출력","출력")} : r);
  }
  function locationLabel(r) {
    if (active.doc) return "";
    if (!placeable(r)) return r.node ? "목록" : "설명 패널";
    if (r.node ? visible(r.id) : onBoard(r)) return "배치됨";
    return (r.node ? [r.id] : subjects(r)).every(id => sheet.placed.includes(id)) ?
      "선택만 보기로 가림" : "배치 가능";
  }
  function displayedHit() {
    const {find, hit} = active;
    return hit && (!find || !key(find.raw) || key(hit.raw) === key(find.raw)) ? hit : null;
  }
  function hitText(id, field, text) {
    const row = displayedHit()?.row;
    if (!row || row.object.id !== id) return e(text);
    return marked(text, row.hits.filter(h => h.field === field));
  }

  function renderLibrary() {
    $("#rg-lib").innerHTML = ["설비", "자원", "강화"].map(kind => {
      const list = ids.filter(id => items[id].kind === kind);
      const open = !sheet.folded.has(kind);
      return `<section class="rg-group"><h3>
        <button data-group="${kind}" class="rg-folder" aria-expanded="${open}">${ic("right")}${kind}<span class="rg-qty">${list.length}</span></button>
        </h3><div class="rg-entries" ${open ? "" : "hidden"}>` +
        list.map(id => {
          const picked = id === sheet.selected;
          const match = !visible(id) && displayedHit()?.row.object.id === id;
          const state = sheet.hidden.includes(id) ? "직접 숨김" :
            !sheet.placed.includes(id) ? "미배치" : !visible(id) ? "선택만 보기로 가림" : "";
          return `<div class="rg-lib-row ${picked ? "is-active" : ""}">
            <button class="rg-lib-item ${match ? "match" : ""}" data-list="${id}" aria-pressed="${picked}"
              title="${name(id)} ${state}" aria-label="${name(id)} ${state}" ${state ? "data-inactive" : ""}>
              ${art(id)}<span class="rg-railword">${match ? hitText(id,"name",name(id)) : name(id)}</span>
              ${!state && ["t","o"].includes(id) && source !== "deleted" ? ic("warn") : ""}
            </button></div>`;
        }).join("") + "</div></section>";
    }).join("");
  }

  function renderGraph() {
    if (main.hidden) return;
    const {selected, direct, zoom, x, y} = sheet;
    const match = displayedHit()?.row.object.id;
    const W = board.clientWidth, H = board.clientHeight;
    const dx = Math.min(160, Math.max(112, W * .21)), dy = Math.min(147, Math.max(98, H * .22));
    const p = {
      t:[dx,-.26*dy], o:[-dx,.34*dy], s:[dx+40,-1.39*dy],
      u:[dx+44,1.12*dy], f:[-dx-48,1.46*dy]
    };
    // 촬영한 시트의 좌표는 고정하고, 화면 밖 장면에서만 시작 시점을 옮긴다.
    const scale = Math.min(1, W/(2*dx+244), H/(3*dy+92));
    const world = $("#rg-world");
    world.style.transform = `translate(${x*W}px,${y*H}px) scale(${scale*zoom})`;
    $(".rg-ratio").textContent = Math.round(zoom*100) + "%";
    const pos = (a,b) => `left:calc(50% + ${a}px);top:calc(50% + ${b}px)`;
    $("#rg-vertices").innerHTML = ids.filter(visible).map(id =>
      `<div class="rg-vertex rg-placed ${id === selected ? "rg-active" : ""} ${id === "u" ? "rg-boost" : ""} ${match === id ? "match" : ""}"
       style="${pos(...p[id])};width:${["t","o"].includes(id) ? 136 : 122}px" data-el="${id}">
        <button class="rg-node" data-pick="${id}" aria-pressed="${id === selected}">${art(id)}
          <span class="rg-nodecopy"><span class="rg-node-name">${hitText(id,"name",name(id))}</span>
          <span class="rg-node-data">${items[id].value}${id==="u"?"":" "}<small>${items[id].unit}</small></span></span>
        </button></div>`
    ).join("");
    const svg = $("#rg-wires");
    svg.setAttribute("viewBox", `${-W/2} ${-H/2} ${W} ${H}`);
    let wires = "", labels = "";
    for (const r of relations.filter(onBoard)) {
      if (source === "deleted" && r.id === "c") continue;
      let [x1,y1] = p[r.a], [x2,y2] = p[r.b];
      const capRule = r.id === "c", boost = r.id === "b", found = r.id === match;
      const color = capRule ? "var(--hotline)" : boost ? "var(--lilac)" : "var(--edge)";
      const dir = Math.sign(y2-y1);
      if (capRule) { x1 -= 68; x2 += 68; }
      else { y1 += dir * 25; y2 -= dir * 25; }
      const mx = (x1+x2)/2, my = (y1+y2)/2;
      const segment = capRule ? `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}` :
        `M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}`;
      wires += `<g data-edge="${r.id}" fill="none" stroke="${color}" stroke-width="1.6">
        ${found ? `<path class="wire-halo" d="${segment}"/>` : ""}
        <path d="${segment}" ${capRule || boost ? 'stroke-dasharray="5 4"' : ""}/>
        <path fill="${color}" stroke="none" d="M${x2} ${y2}l${capRule?"8 -4v8":"-4 "+(-dir*8)+"h8"}Z"/>
        <circle cx="${x1}" cy="${y1}" r="2.9" fill="var(--paper)"/>
        <circle cx="${x2}" cy="${y2}" r="2.9" fill="var(--paper)"/></g>`;
      labels += `<button class="rg-mark ${capRule ? "rg-err" : boost ? "rg-fx" : ""} ${found ? "match" : ""}"
        data-rule="${r.id}" aria-pressed="${direct === r.id}" style="${pos(mx,my)}">${capRule ? ic("warn") : ""}${r.short}</button>`;
    }
    svg.innerHTML = wires;
    $("#rg-marks").innerHTML = labels;
  }

  function renderPanel() {
    const id = sheet.selected, node = items[id], def = rule("def-"+id);
    const hit = displayedHit();
    const match = hit?.row.object.id;
    const definition = hit?.row.hits[hit.index].field === "definition" ? hit.row.object : null;
    const all = objects(active);
    const rows = all.filter(r => r.a && subjects(r).includes(id))
      .sort((a,b) => (b.id==="c") - (a.id==="c") || a.name.localeCompare(b.name,"ko"));
    const extra = all.find(r => !r.node && r.id === match && !subjects(r).includes(id));
    const open = r => `<button class="rg-open-doc" data-document="${r.id}" aria-label="${r.name} 세부 설명 새 창에서 열기"
       title="${r.name} 세부 설명 새 창에서 열기">${r.id===def.id ? "정의" : ""}${ic("pop")}</button>`;
    function row(r, separate=false) {
      const bad = r.id === "c";
      return `<div class="rg-rule-pair ${r.id === match ? "match" : ""}">
        <button class="rg-rule ${bad ? "rg-bad" : ""} ${separate ? "is-extra" : ""}" data-rule="${r.id}"
          aria-pressed="${sheet.direct===r.id}" style="--rg-state:var(--${r.hue})">
          <span class="rg-rule-line">${ic(r.icon)}<span>${hitText(r.id,"name",r.name)}</span>
            ${bad ? '<span class="rg-pill rg-fail">위반</span>' : ""}</span>
          <span class="rg-rule-caption">${hitText(r.id,"body",r.body)}</span>
          ${r.result && (r.id===match || bad || sheet.direct===r.id) ?
            `<span class="rg-rule-readout">${hitText(r.id,"result",r.result)}${bad ? "　·　10 kW 초과" : ""}</span>` : ""}
        </button>${open(r)}</div>`;
    }
    side.innerHTML = `<section class="rg-section rg-rule-pair rg-identity ${match===def.id ? "match" : ""}">
      <div class="rg-aside-heading"><span class="rg-avatar" style="--rg-hue:var(--${node.hue})">${ic(node.glyph)}</span>
        <div class="rg-grow"><span class="rg-kicker">${node.kind}</span><h2>${node.name}</h2></div></div>
      <button class="rg-rule rg-definition" data-rule="${def.id}" aria-pressed="${sheet.direct===def.id}">
        ${match===def.id ? `<span class="rg-rule-line">${hitText(def.id,"name",def.name)}</span>` : ""}
        <span class="rg-rule-caption">${hitText(def.id,"body",def.body)}</span>
      </button>${open(def)}</section>
      ${definition ? `<section class="definition-hit" tabindex="-1"><strong>${e(definition.name)} · 노드 정의</strong>
        <p>${hitText(definition.id,"definition",definition.definition)}</p></section>` : ""}
      ${extra ? `<div class="rg-rule-heading">검색으로 찾은 명제 · ${locationLabel(extra)}</div>${row(extra,true)}` : ""}
      <div class="rg-between rg-rule-heading"><h3>관련 명제 <span class="rg-tally">${rows.length}</span></h3></div>
      <div class="rg-rules">${rows.map(r => row(r)).join("")}</div>`;
    $("#issue").disabled = source === "deleted";
    $("#issue span").textContent = source === "deleted" ? "원본 누락" : "전체 위반 1건";
  }

  function renderDetail() {
    const id = active.doc, r = rule(id);
    $("#document-title").innerHTML = "<span>" + hitText(id,"name",r.name) + "</span>" +
      (id === "c" ? '<span class="rg-pill rg-fail">위반</span>' : "");
    paper.innerHTML = panelContent({id});
    includePhoto(paper);
    const obj = objects(active)[0];
    if (obj) {
      $(".rg-doc-copy p").innerHTML = hitText(id,"body",obj.body);
      if (r.result) $(".rg-doc-math strong").innerHTML = hitText(id,"result",r.result);
    }
    $$("#paper button.rg-display").forEach(b => b.disabled = true);
    const hit = displayedHit();
    if (hit) $(active.focus)?.setAttribute("tabindex","-1");
    $("#feedback").textContent = hit ?
      `${hit.index+1} / ${hit.row.hits.length}곳 · ${hit.row.hits[hit.index].field === "result" ? "식" : "명제"}에서 찾음` :
      "설계 의도와 사례 표는 검색에서 제외됩니다.";
  }

  function renderWindow() {
    main.hidden = !!active.doc;
    detail.hidden = !active.doc;
    $("#windows").innerHTML = windows.map(w =>
      `<button data-window="${w.id}" aria-pressed="${w===active}">${label(w)}</button>`).join("");
    if (active.doc) renderDetail();
    else { renderLibrary(); renderGraph(); renderPanel(); }
    (active.doc ? paper : side).scrollTop = active.scroll;
  }


  function matchButton(row, rowIndex, index) {
    const {object:r, hits} = row, hit = hits[index], f = active.find;
    const here = f.current === rowIndex && f.spot === index;
    const kind = r.node ? (hit.field === "definition" ? "노드 정의" : "노드") : r.owner ? "정의 명제" : "관계 명제";
    const nameHtml = hit.field === "name" ? marked(r.name,[hit]) : e(r.name);
    const title = index ? "" : `<strong>${nameHtml}</strong>${hit.rank === 4 ? "<small>유사</small>" : ""}` +
      (active.doc || row.deleted ? "" : `<small class="place">${locationLabel(r)}</small>`);
    const snippet = hit.field !== "name" || index ?
      `<span class="snippet">${marked(hit.original,[hit])}</span>` : "";
    const isDeleted = row.deleted;
    const expanded = f.expanded.has(r.id);
    return `<div class="hit ${here ? "active" : ""} ${index ? "sub" : ""}">
      <button class="pick" data-row="${rowIndex}" data-spot="${index}" aria-current="${here}" ${isDeleted ? "disabled" : ""}>
        <span class="kind">${index ? (hit.field==="definition" ? kind : (index+1) + "번째") : ic(r.node ? "cube" : r.owner ? "plan" : "graph") + kind}</span>
        <span>${title}${snippet}</span>
      </button>
      ${isDeleted ? '<span class="rg-pill rg-fail">삭제됨</span>' :
        hits.length > 1 && index === 0 ?
        `<button class="more" data-more="${rowIndex}" aria-expanded="${expanded}">${expanded ? "접기" : "외 "+(hits.length-1)+"곳"}${ic(expanded ? "left" : "down")}</button>` :
        ""}
      </div>`;
  }

  // F09-B와 입력 위치를 비교하는 장면이다. 명령 실행과 임시 배치는 F09-B에서 다룬다.
  function renderCommands() {
    const terms = objects(windows[0]).filter(placeable).map(r =>
      r.node ? {id:r.id, name:r.name, node:true} : r);
    const rows = query(terms, command.raw);
    $("#scope").innerHTML = "<b>커맨드 팔레트</b>　·　노드 추가 후보";
    $("#count").textContent = "";
    $("#results").innerHTML = rows.map(({object:r,hits}) => {
      const h = hits[0];
      const kind = r.node ? "노드" : r.owner ? "정의 명제" : "관계 명제";
      const body = h.field === "name" ? "" : " · " + marked(h.original,[h]);
      return `<div class="command-example"><small>${kind}</small>${h.field==="name" ? marked(r.name,[h]) : e(r.name)}${body}</div>`;
    }).join("") || `<p class="blank">${key(command.raw) ? "일치하는 후보가 없습니다." : "이름이나 명제를 입력하세요."}</p>`;
    $("#keys").textContent = "입력 위치 시연 · 미리보기와 배치는 F09-B에서 다룹니다.";
  }
  function renderFind() {
    const f = active.find;
    const mode = command ? "command" : f ? "find" : "idle";
    const raw = command?.raw ?? f?.raw ?? "";
    dock.dataset.mode = mode;
    for (const b of $$("[data-tool]")) b.setAttribute("aria-pressed", String(b.dataset.tool === mode));
    $("#tool-state").textContent = command ? "명령" : f ? "검색 중" : "";
    $("#hint").hidden = mode !== "idle";
    $("#hint").textContent = active.doc ? "Ctrl F" : "Ctrl P";
    $("#erase").hidden = !raw;
    $("#expand").hidden = !!command || !f?.compact;
    $("#cancel").hidden = mode === "idle";
    $("#confirm").hidden = !!command;
    finder.hidden = !command && (!f || f.compact);
    input.setAttribute("aria-expanded", String(!finder.hidden));
    input.setAttribute("aria-label", command ? "커맨드 팔레트" : f ? "고급 검색" : "커맨드 팔레트와 고급 검색");
    input.placeholder = command ? "배치할 노드 또는 명제" : active.doc ? "이 명제에서 찾기" :
      f ? "노드·명제·정의 검색" : "노드 또는 명제 찾기";
    if (input.value !== raw) input.value = raw;
    if (command) return renderCommands();
    if (!f) {
      $("#results").replaceChildren();
      return;
    }
    const empty = !key(f.raw), count = f.rows.filter(r => !r.deleted).length;
    $("#count").textContent = f.pending ? "검색 중" : empty ? "최근 검색" : count+"건";
    $("#scope").innerHTML = `<b>${label(active)}</b>　·　` +
      (active.doc ? "명제 제목·원문·식" : "배치된 대상과 배치 가능한 대상 · 정의 포함");
    $("#results").innerHTML = f.pending ? '<p class="blank">현재 입력을 확인하고 있습니다.</p>' :
      empty ? recentRows() || '<p class="blank">최근 검색어가 없습니다.</p>' :
      !f.rows.length ? `<div class="blank"><strong>일치하는 결과가 없습니다.</strong>${
        active.doc ? "설계 의도와 사례 표는 검색하지 않습니다." : "노드 이름, 정의, 명제 원문과 식에서 찾습니다."}</div>` :
      f.rows.map((row,i) => matchButton(row,i,0) + (f.expanded.has(row.object.id) && !row.deleted ?
        row.hits.slice(1).map((_,j) => matchButton(row,i,j+1)).join("") : "")).join("");
    $("#keys").textContent = f.notice || (empty ? "최근 검색을 누르면 이 창에서 다시 찾습니다." :
      f.pending ? "검색이 끝난 뒤 확정할 수 있습니다." :
      !count ? "Esc 취소" : "↑ ↓ 이동　·　Esc 취소");
    $("#confirm").innerHTML = (f.rows.length || empty ? "찾기" : "검색어만 확정") + " <kbd>Enter</kbd>";
    $("#confirm").disabled = empty || composing || f.pending || f.reselect ||
      (!!f.rows.length && (!f.rows[f.current] || f.rows[f.current].deleted));
    if (!f.compact) $(".hit.active")?.scrollIntoView({block:"nearest"});
  }
  function focusQuery(select = false) {
    input.focus({preventScroll:true});
    if (select) input.select();
  }
  function fill(f, w) {
    f.pending = false;
    f.rows = query(objects(w), f.raw);
    f.current = f.rows.length ? 0 : -1;
    f.spot = 0;
    f.expanded.clear();
    f.reselect = false;
    if (w === active) renderFind();
  }
  function change(raw, delay = 0) {
    const w = active, f = w.find;
    const before = displayedHit();
    f.raw = raw;
    if (before !== displayedHit()) {
      w.scroll = (w.doc ? paper : side).scrollTop;
      renderWindow();
    }
    f.notice = "";
    f.compact = false;
    f.version++;
    if (w === active) status();
    if (!delay) return fill(f,w);
    f.pending = true;
    f.rows = [];
    const version = f.version;
    renderFind();
    setTimeout(() => {
      if (!windows.includes(w) || w.find !== f) return;
      if (f.version !== version) {
        if (w === active) status("늦게 온 이전 응답을 버렸습니다. 현재 입력만 확정할 수 있습니다.");
        return;
      }
      fill(f,w);
    }, delay);
  }
  // 창 전환으로 목록과 패널이 새로 렌더돼도 검색을 호출한 컨트롤을 찾는다.
  function callerSelector(el) {
    if (el.id) return "#" + el.id;
    for (const key of ["list", "pick", "group", "document", "rule", "zoom"]) {
      if (!el.dataset[key]) continue;
      const area = side.contains(el) ? "#rg-inspect" : "#main-window";
      return area + ' [data-' + key + '="' + el.dataset[key] + '"]';
    }
    return active.focus;
  }
  function openCommand(raw = null) {
    toggleHistory(false);
    if (command) return focusQuery(true);
    const origin = active;
    const caller = document.activeElement;
    const returnTo = (origin.doc ? detail : main).contains(caller) ? callerSelector(caller) : origin.focus;
    if (origin.doc) activate(windows[0]);
    command = {origin, returnTo, raw:raw ?? origin.find?.raw ?? ""};
    renderFind();
    focusQuery(true);
    status("명령 모드 · 같은 입력란의 돋보기나 Ctrl+F로 고급 검색을 엽니다.");
  }
  function closeCommand() {
    const {origin, returnTo} = command;
    command = null;
    if (origin !== active) activate(origin);
    else renderFind();
    if (origin.find) focusQuery();
    else ($(returnTo) || board).focus({preventScroll:true});
    status("명령을 실행하지 않고 원래 창으로 돌아왔습니다.");
  }
  function openFind(raw = null) {
    toggleHistory(false);
    const fromCommand = !!command;
    if (command) {
      raw ??= command.raw;
      command = null;
    }
    const w = active;
    if (!w.find) {
      const caller = document.activeElement;
      const valid = (w.doc ? detail : main).contains(caller);
      w.find = {raw:"", rows:[], version:0, expanded:new Set(), pending:false, compact:false,
        returnTo:valid ? callerSelector(caller) : w.focus, current:-1, spot:0, notice:""};
      change(raw ?? "");
      status("입력과 후보 이동은 기록하지 않습니다. Enter 또는 행 클릭으로 위치를 확인하세요.");
    } else {
      w.find.compact = false;
      if (raw !== null) change(raw);
      else renderFind();
    }
    if (fromCommand) status("고급 검색 · 현재 창에서 일치 위치만 확인합니다. 배치와 숨김은 유지합니다.");
    focusQuery(true);
  }
  function cancelFind() {
    const f = active.find;
    if (!f) return;
    const before = displayedHit();
    active.find = null;
    if (before !== active.hit) renderWindow();
    renderFind();
    const target = $(f.returnTo) || $(active.focus);
    (target || (active.doc ? paper : board)).focus({preventScroll:true});
    status(f.done ? "검색을 닫았습니다. 이미 확정한 결과와 기록은 유지합니다." :
      "검색 전 위치와 포커스로 돌아왔습니다. 새로 기록한 검색어가 없습니다.");
  }
  function move(delta) {
    const f = active.find;
    if (!f || f.pending) return;
    const options = f.rows.flatMap((r,i) => r.deleted ? [] :
      r.hits.map((_,j) => [i,j]).filter(([,j]) => !j || f.expanded.has(r.object.id)));
    if (!options.length) return;
    const at = options.findIndex(([i,j]) => f.current === i && f.spot === j);
    [f.current,f.spot] = options[at < 0 ? 0 : (at + delta + options.length) % options.length];
    f.compact = false;
    f.reselect = false;
    f.notice = "";
    renderFind();
    focusQuery();
  }

  function locate(hit, focus = true) {
    const {row,index} = hit, obj = row.object, target = row.hits[index];
    const w = active;
    w.hit = hit;
    let where;
    if (!w.doc) {
      if (obj.node && !visible(obj.id)) {
        sheet.folded.delete(items[obj.id].kind);
        w.focus = `[data-list="${obj.id}"]`;
        where = "노드 리스트에서 찾음 · 배치와 숨김 유지";
      } else if (obj.node) {
        if (sheet.x) sheet.x = 0;
        w.focus = `[data-pick="${obj.id}"]`;
        where = "노드 뷰에서 찾음 · 선택 유지";
      } else {
        if (onBoard(obj)) sheet.x = 0;
        w.focus = `[data-document="${obj.id}"]`;
        where = !obj.owner && onBoard(obj) ? "연결선과 라벨, 설명 패널을 함께 강조" :
          locationLabel(obj) === "배치 가능" ? "배치하지 않고 설명 패널에서 확인" : "설명 패널에서 찾음";
        if (root.clientWidth <= 605) $(".rg-main").classList.add("rg-show");
      }
      if (target.field === "definition") {
        w.focus = ".definition-hit";
        where = "노드 정의 · 설명 패널의 일치 구절 확인 · 선택과 배치 유지";
        if (root.clientWidth <= 605) $(".rg-main").classList.add("rg-show");
      }
    } else {
      const field = {name:"#document-title",body:".rg-doc-copy p",result:".rg-doc-math strong"}[target.field];
      w.focus = field + ` mark[data-start="${target.positions[0]}"]`;
      where = `이 창의 ${index+1}번째 일치 위치 · 전체 ${row.hits.length}곳`;
    }
    renderWindow();
    const el = $(w.focus);
    if (!obj.node || !visible(obj.id) || target.field === "definition") el?.scrollIntoView({block:"nearest",inline:"nearest"});
    if (focus) el?.focus({preventScroll:true});
    status(obj.name + " · " + where + (focus && !obj.node && !w.doc ? " · ↗로 새 상세 창 열기" : ""));
  }

  function confirm(rowIndex, spot) {
    const w = active, f = w.find;
    if (command || !f || composing || f.pending || !key(f.raw) || input.value !== f.raw) return;
    if (rowIndex !== undefined) {
      f.current = rowIndex;
      f.spot = spot;
      f.reselect = false;
    }
    if (f.reselect) return;
    if (!f.rows.length) {
      remember(f.raw);
      f.done = true;
      f.notice = saving ? "검색어만 기록했습니다. Esc로 닫기" : "검색어 저장이 꺼져 있습니다.";
      renderFind();
      focusQuery();
      status("0건 확정 · 위치와 최근 방문은 그대로입니다.");
      return;
    }
    const row = f.rows[f.current];
    if (!row || row.deleted) return;
    const now = objects(w).find(r => r.id === row.object.id);
    if (!now) {
      row.deleted = true;
      f.notice = "삭제된 명제입니다. 다음 검색부터 제외합니다.";
      renderFind();
      return;
    }
    const h = row.hits[f.spot];
    if (now[h.field] !== h.original) {
      fill(f,w);
      f.current = -1;
      f.reselect = true;
      f.notice = "구절이 바뀌어 이동을 멈췄습니다. 다시 선택하세요.";
      renderFind();
      focusQuery();
      status("원문 변경 · 이동과 기록을 중단하고 결과를 갱신했습니다.");
      return;
    }
    remember(f.raw);
    const hit = {row, index:f.spot, raw:f.raw};
    f.done = true;
    f.notice = "";
    if (!scene.value.endsWith("-keep")) w.find = null;
    else f.compact = true;
    locate(hit, !w.find);
    renderFind();
    if (w.find) {
      w.find.returnTo = w.focus;
      focusQuery();
      status(w.note + (f.rows.length > 1 ? " · ↓로 다음 결과 보기" : " · 이어서 입력 가능"));
    }
  }


  function activate(w) {
    if (!w || active === w) return;
    command = null;
    if (active) active.scroll = (active.doc ? paper : side).scrollTop;
    active = w;
    toggleHistory(false);
    composing = false;
    renderWindow();
    renderFind();
    if (w.find) focusQuery();
    else ($(w.focus) || (w.doc ? paper : board)).focus({preventScroll:true});
    status();
  }

  function openDetail(id) {
    const origin = active;
    const hit = displayedHit()?.row.object.id === id ? origin.hit : null;
    const w = createWindow(id, {win:origin, hit});
    visits = [id, ...visits.filter(i => i !== id)];
    activate(w);
    if (hit) locate(hit);
    else status("새 상세 창입니다. 이 창에서 Ctrl+F로 찾으세요.");
  }

  function closeDetail() {
    const w = active;
    windows = windows.filter(x => x !== w);
    const {win, hit} = w.origin ?? {win:windows[0]};
    activate(win);
    if (hit && win.hit === hit && (!win.find || win.find.raw === hit.raw)) {
      openFind(hit.raw);
      const f = win.find;
      const index = f.rows.findIndex(r => r.object.id === hit.row.object.id);
      const old = hit.row.hits[hit.index];
      if (index === -1 || f.rows[index].hits[hit.index]?.original !== old.original) {
        f.reselect = true;
        f.current = -1;
        f.notice = "원문이 바뀌었습니다. 다시 선택하세요.";
      } else {
        f.current = index;
        f.spot = hit.index;
        f.returned = true;
        if (f.spot) f.expanded.add(hit.row.object.id);
      }
      renderFind();
      status("출발한 검색어와 결과로 복귀 · 검색과 방문 기록은 그대로입니다.");
    } else if (w.origin && !win.hit && !win.find) {
      $(`[data-document="${w.doc}"]`)?.focus({preventScroll:true});
    }
  }

  function selectNode(id) {
    if (!visible(id)) {
      status("가려졌거나 미배치인 노드입니다. 이 시연에서는 배치와 숨김을 바꾸지 않습니다.");
      return;
    }
    if (active.find) cancelFind();
    sheet.selected = id;
    sheet.direct = "";
    active.hit = null;
    active.focus = `[data-pick="${id}"]`;
    active.scroll = 0;
    renderWindow();
    $(active.focus).focus({preventScroll:true});
    status(name(id) + " 선택 · Ctrl+F로 이 창에서 찾으세요.");
  }
  function selectRule(id) {
    if (active.find) cancelFind();
    sheet.direct = id;
    active.hit = null;
    renderWindow();
    active.focus = `[data-document="${id}"]`;
    const target = $(active.focus);
    target?.focus({preventScroll:true});
    status(rule(id).name + " 직접 강조 · 검색어와 첨부는 그대로입니다.");
  }

  function currentStep() {
    if (command || !["main","detail","start"].includes(scene.value)) return 0;
    const f = active.find;
    if (f && key(f.raw) !== "130kw") return 0;
    if (active.doc === "c") return f ? 3 : active.hit && key(active.hit.raw)==="130kw" ? 4 : 0;
    if (active.doc) return 0;
    if (f) return f.returned ? 5 : 1;
    return active.hit?.row.object.id === "c" && key(active.hit.raw)==="130kw" ? 2 : 0;
  }

  // 시연 단계도 실제로 누르는 것과 같은 검색·선택·열기·복귀 경로를 거친다.
  function showStep(step) {
    prepare("main");
    if (step >= 2) confirm();
    if (step >= 3) {
      openDetail("c");
      openFind("130kW");
      status("같은 검색어로 이 창의 비교식 한 건만 찾습니다. Enter로 원문을 확인하세요.");
    }
    if (step >= 4) {
      confirm();
      status("증기터빈이 석유 발전기보다 10 kW 높습니다. 오른쪽 위 ×로 원래 결과에 돌아갑니다.");
    }
    if (step >= 5) closeDetail();
  }

  function prepare(which) {
    scene.value = which;
    which = which.replace(/-keep$/, "");
    windows = []; serial = 0; active = null;
    recent = []; visits = []; saving = true; source = "";
    composing = false; held = false;
    toggleHistory(false);
    sheet = {selected:"t", direct:"", folded:new Set(), x:0, y:0, zoom:1,
      placed:ids.filter(id => id !== "o" || which !== "unplaced"),
      hidden:which === "hidden" ? ["o"] : [], limited:which === "limited"};
    if (["mode","available","definitions","unplaced-initials"].includes(which)) sheet.placed = ["t","u"];
    if (which === "outside") sheet.x = -.58;
    $("#rg-input").value = "";
    $(".rg-main").classList.remove("rg-show");
    activate(createWindow(null));
    if (which === "mode") {
      openCommand("공급망");
      return;
    }
    if (which === "start") {
      status("설비에서 증기터빈을 선택하고 Ctrl+F를 누르세요. ‘130kW’를 찾은 뒤 ‘출력 상한’의 ↗를 여세요.");
      return;
    }
    if (["twins","detail","zero","repeat"].includes(which)) {
      const first = createWindow("c");
      visits.push("c");
      if (which === "twins") {
        const second = createWindow("c");
        second.note = "두 번째 창 · 검색 전 위치와 강조를 유지합니다.";
        second.scroll = 140;
      }
      activate(first);
    }
    const examples = {
      main:["130kW","위 1~5단계를 누르거나 Enter로 ‘출력 상한’을 찾고 오른쪽 ↗를 여세요."],
      available:["공급망","증기터빈과 출력 강화만 놓여 있습니다. ‘석유 공급 조건’을 확인해도 배치는 2개입니다."],
      definitions:["석유를 태워","같은 구절이 노드 정의와 독립된 정의 명제에 있습니다. 행을 골라 오른쪽에서 읽으세요."],
      partial:["13kW","‘130 kW’에서 실제로 맞은 13과 kW만 강조합니다."],
      "unplaced-initials":["ㅅㅇㄱㄱㅈㄱ","배치 가능한 ‘석유 공급 조건’의 제목을 초성으로 찾습니다. 확정해도 시트는 그대로입니다."],
      detail:["130kW","Enter로 왼쪽 비교식만 찾습니다. 같은 숫자가 있는 카드와 오른쪽 표는 제외됩니다."],
      twins:["130kW","Enter로 찾은 뒤 상단에서 #2로 전환하세요. 같은 문서도 창마다 검색 표시가 다릅니다."],
      repeat:["총출력","‘외 1곳’을 펼쳐 두 번째 구절을 누르세요. 원문 두 곳이 같은 강도로 표시됩니다."],
      zero:["공급망","오른쪽 설계 의도에만 있는 표현입니다. Enter로 검색어만 기록하거나 Esc로 취소하세요."],
      initials:["ㅈㄱㅌㅂ","같은 시작선에 놓인 노드와 정의 명제 중 하나를 고르세요."],
      extra:["석유 공급 조건","증기터빈 선택을 유지하면서 연결선, 라벨과 패널에 같은 명제를 표시합니다."],
      outside:["석유 발전기","배치된 카드가 화면 밖에 있습니다. Enter로 노드 뷰에서 찾으세요."],
      hidden:["석유 발전기","직접 숨긴 석유 발전기입니다. Enter 후 왼쪽 목록과 아래 숨김 수를 확인하세요."],
      unplaced:["석유 발전기","석유 발전기를 아직 놓지 않았습니다. Enter 후 목록과 배치 수를 확인하세요."],
      limited:["석유 발전기","증기터빈만 보는 중입니다. 표시 범위를 넓히지 않고 목록에서 찾습니다."],
      changed:["총출력","‘총출력’이 ‘출력’으로 바뀌었습니다. 기존 결과를 눌러 이동이 멈추는지 확인하세요."],
      deleted:["출력 상한","원본이 사라졌습니다. 검색어를 다시 입력하면 삭제된 행이 빠집니다."],
      slow:["강화 효과","이전 검색보다 ‘130kW’의 응답이 먼저 도착합니다. 대기 중 Enter는 처리하지 않습니다."]
    };
    const [raw,note] = examples[which];
    openFind(raw);
    const f = active.find;
    if (which === "main") f.current = f.rows.findIndex(r => r.object.id==="c");
    if (which === "changed") source = "changed";
    if (which === "deleted") {
      source = "deleted";
      f.rows.forEach(row => { if (row.object.id === "c") row.deleted = true; });
      f.notice = "삭제된 결과는 열 수 없습니다.";
      renderWindow();
    }
    if (which === "slow") {
      change("강화 효과",1700);
      change("130kW",850);
    }
    renderFind();
    focusQuery(true);
    status(note);
  }

  scene.onchange = () => prepare(scene.value);
  $("#restart").onclick = () => prepare(scene.value);
  $("#invoke").onclick = () => { if (!composing) openFind(); };
  $("#command").onclick = () => { if (!composing) openCommand(); };
  $("#cancel").onclick = () => command ? closeCommand() : cancelFind();
  $("#erase").onclick = () => { updateQuery(""); focusQuery(); };
  $("#expand").onclick = () => openFind();
  $("#confirm").onclick = () => confirm();
  $("#history-toggle").onclick = () => toggleHistory(log.hidden);
  $("#close-detail").onclick = closeDetail;
  $("#drawer").onclick = () => $(".rg-main").classList.toggle("rg-show");
  $(".rg-backdrop").onclick = () => $(".rg-main").classList.remove("rg-show");
  $("#issue").onclick = () => selectRule("c");
  log.onchange = event => {
    if (event.target.id === "save") {
      saving = event.target.checked;
      status(saving ? "검색어 저장을 재개했습니다." : "기존 검색어를 유지하고 새 기록을 중지했습니다.");
    }
  };
  function updateQuery(raw) {
    if (command) {
      command.raw = raw;
      renderFind();
    } else if (active.find) change(raw);
  }
  input.addEventListener("focus", () => {
    if (!command && !active.find) active.doc ? openFind() : openCommand();
  });
  input.addEventListener("compositionstart", () => { composing = true; renderFind(); });
  input.addEventListener("compositionend", () => {
    composing = false;
    updateQuery(input.value);
  });
  // 브라우저의 텍스트 실행 취소가 이전 입력을 대기 상태에 되살리지 않게 한다.
  input.oninput = () => {
    if (!command && !active.find) input.value = "";
    else updateQuery(input.value);
  };
  input.onclick = () => {
    if (!command && active.find?.compact) { active.find.compact = false; renderFind(); }
  };

  root.addEventListener("click", event => {
    const b = event.target.closest("button");
    if (!log.hidden && !event.target.closest("#history, #history-toggle")) toggleHistory(false);
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.step) showStep(+d.step);
    else if (d.window) activate(windows.find(w => w.id === +d.window));
    else if (d.recall) openFind(recent[+d.recall].raw);
    else if (d.remove || b.id === "clear-log") {
      if (b.id === "clear-log") recent = [];
      else recent.splice(+d.remove,1);
      renderFind();
      status("검색 기록만 삭제했습니다. 최근 방문은 유지합니다.");
    } else if (d.more) {
      const f = active.find, r = f.rows[+d.more].object;
      if (f.expanded.has(r.id)) f.expanded.delete(r.id);
      else f.expanded.add(r.id);
      f.current = +d.more;
      f.spot = 0;
      renderFind();
      focusQuery();
    } else if (d.row) confirm(+d.row,+d.spot);
    else if (d.document) openDetail(d.document);
    else if (d.pick || d.list) selectNode(d.pick || d.list);
    else if (d.rule) selectRule(d.rule);
    else if (d.group) {
      if (sheet.folded.has(d.group)) sheet.folded.delete(d.group);
      else sheet.folded.add(d.group);
      renderLibrary();
    } else if (d.zoom) {
      sheet.zoom = d.zoom==="fit" || d.zoom==="0" ? 1 : cap(sheet.zoom + Number(d.zoom)*.1,.7,1.4);
      if (d.zoom === "fit") sheet.x = sheet.y = 0;
      renderGraph();
    }
  });

  document.addEventListener("keydown", ev => {
    if (composing || ev.isComposing || ev.keyCode === 229) return;
    if (ev.key === "Enter" && held && ev.repeat) { ev.preventDefault(); return; }
    if (ev.ctrlKey && !ev.shiftKey && !ev.altKey && ["p","f"].includes(ev.key.toLowerCase())) {
      ev.preventDefault();
      if (ev.target === $("#rg-input")) {
        status("요청 입력 중 호출은 Q23 검토 대상입니다. 상단 입력란의 아이콘을 사용하세요.");
        return;
      }
      if (!ev.repeat) ev.key.toLowerCase() === "f" ? openFind() : openCommand();
      return;
    }
    if (ev.key === "Escape" && !log.hidden) {
      ev.preventDefault(); toggleHistory(false);
      if (command || active.find) focusQuery();
      return;
    }
    if (command) {
      if (ev.key === "Escape") {
        ev.preventDefault();
        if (!ev.repeat) closeCommand();
      } else if (ev.key === "Enter" && ev.target === input) {
        ev.preventDefault();
        status("F09-A에서는 입력 모드만 전환합니다. 배치 시연은 F09-B에 있습니다.");
      }
      return;
    }
    if (!active.find) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      if (!ev.repeat) cancelFind();
    } else if (dock.contains(ev.target) && ev.key === "Enter") {
      if (ev.target !== input && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.metaKey) return;
      ev.preventDefault();
      if (ev.ctrlKey || ev.shiftKey || ev.altKey || ev.metaKey || ev.repeat) return;
      held = true;
      confirm();
    } else if (ev.target === input && ["ArrowDown","ArrowUp"].includes(ev.key)) {
      ev.preventDefault(); move(ev.key === "ArrowDown" ? 1 : -1);
    }
  });
  document.addEventListener("keyup", ev => { if (ev.key === "Enter") held = false; });
  new ResizeObserver(renderGraph).observe(board);
  function openScene() {
    const entry = location.hash.slice(1);
    if (/^step[1-5]$/.test(entry)) showStep(+entry.at(-1));
    else prepare([...scene.options].some(o => o.value === entry) ? entry : "main");
  }
  window.addEventListener("hashchange", openScene);
  openScene();
})();
