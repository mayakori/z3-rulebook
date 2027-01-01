(() => {
  "use strict";
  const {ic, nodes, rules, issue} = example;
  const $ = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const board = $("#rg-board");
  const trail = $("#sheet-path");
  const definitions = Object.entries(nodes).map(([id,n]) =>
    ({id:"def-"+id, name:n.name+" 정의", body:n.definition, a:id}));
  const claims = [...rules, ...definitions];
  const documentById = id => nodes[id] || claims.find(r => r.id === id);
  const escape = value => value.replaceAll("&","&amp;").replaceAll("<","&lt;")
    .replaceAll(">","&gt;").replaceAll('"',"&quot;");
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
  const related = id => rules.filter(r => r.a === id || r.b === id);
  const art = id => `<svg class="rg-art" aria-hidden="true"><use href="#rg-${nodes[id].art}"/></svg>`;
  const point = {o:[.20,.54], t:[.75,.46], s:[.81,.16], u:[.78,.79], f:[.18,.84]};
  const compareName = "출력 비교";
  const folderName = "밸런스";
  const archiveName = "검토 완료";
  const choices = {1:"A", 2:"A"};
  let tabs, tab, sequence, library, recent, folded;
  let panel, anchor, follow, timer, drag, picks, pinned, sort;
  const {reset:resetSizes, toggleLibrary} = installMockPanes($("#work"), () => !!panel);

  // A tab keeps references to its actual visits. Equal node IDs can start distinct sheets.
  function sheet(center = null) {
    return {center, parent:null, layout:{points:{}, hidden:[]}, selected:null, mark:null, zoom:100, dx:0, dy:0};
  }
  function path(page = tab.page) {
    const result = [];
    for (; page; page = page.parent) result.push(page);
    return result.reverse();
  }
  function addTab(page = sheet(), canvas = null) {
    tab = {number:++sequence, canvas, page, back:[], forward:[]};
    tabs.push(tab);
    return tab;
  }
  function travel(target, direction) {
    if (!target || target === tab.page) return;
    if (direction) tab[direction].pop();
    else tab.forward = [];
    tab[direction === "back" ? "forward" : "back"].push(tab.page);
    tab.page = target;
    render();
    cue("시트 이동", `${pathText()} · 뒤로 ${tab.back.length}단계, 앞으로 ${tab.forward.length}단계`);
  }
  function place(page, id, alone = false) {
    const layout = page.layout;
    if (!alone && (!layout.points[id] || page.selected === id || layout.hidden.includes(id))) {
      for (const r of related(id)) {
        const neighbor = r.a === id ? r.b : r.a;
        layout.points[neighbor] ??= [...point[neighbor]];
      }
    }
    layout.points[id] ??= [...point[id]];
    layout.hidden = layout.hidden.filter(other => other !== id);
    page.selected = id;
    page.mark = null;
  }
  function child(id) {
    const page = sheet(id);
    place(page, id);
    page.parent = tab.page;
    return page;
  }
  const title = page => nodes[page.center]?.name || "노드 뷰";
  const pathText = () => path().map(title).join(" › ");
  const visible = page => Object.keys(page.layout.points).filter(id => !page.layout.hidden.includes(id));
  const included = target => choices[1] === "A" ? [target.page] : path(target.page);

  function snapshot(pages) {
    return pages.map(({center, layout, selected, mark, zoom, dx, dy}, i) => ({
      center:i === 0 ? null : center, layout, selected, mark, zoom, dx, dy,
    }));
  }

  // Only an explicit save writes the current sheet's snapshot. Working layouts
  // remain independent from it, even in the linked-layout comparison.
  function saveCanvas(folder, name, target = tab, existing = null) {
    const pages = included(target);
    const view = structuredClone(snapshot(pages));
    const record = existing || tree.add(view,name,folder,target.draftName);
    if (existing) {
      existing.view = view;
      tree.history.checkEdits(true);
    }
    // A fresh name starts its own layout, even if the source came from a linked pair.
    if (!existing && target.canvas && choices[2] === "B") {
      for (const page of pages) page.layout = structuredClone(page.layout);
    }
    target.canvas = record;
    pages.forEach((page,index) => { page.origin = {id:record.id,index}; });
    target.source = true;
    target.savedPages = pages;
    return record;
  }
  function restoreTab(record) {
    const live = choices[2] === "B" && tabs.find(t => t.canvas === record);
    let parent = null;
    for (const [index, saved] of record.view.entries()) {
      const page = {...structuredClone(saved), parent, origin:{id:record.id,index}};
      if (live) {
        page.layout = live.savedPages[index].layout;
        if (!visible(page).includes(page.selected)) page.selected = page.mark = null;
      }
      parent = page;
    }
    addTab(parent, record);
    tab.savedPages = path();
  }
  function openRecords(records) {
    for (const record of records) restoreTab(record);
    // Opening tabs does not change the selection, destination or scroll position
    // of the explorer. This also preserves a selected (possibly folded) folder.
    tree.dismissMenu();
  }
  function openCanvas(record) {
    openRecords([record]);
  }
  function openBatch(records,label="끌어서 열기") {
    if (!records.length) return;
    const previous=tab;
    openRecords(records);
    stage(5);
    render();
    board.focus({preventScroll:true});
    cue(label,records.length===1
      ? "‘"+tab.canvas.name+"’의 저장된 배치를 새 탭에서 열었습니다."
      : "목록 순서대로 새 탭을 열었습니다. 마지막 캔버스인 ‘"+tab.canvas.name+"’가 보입니다.",
      "원래 탭 보기",()=>selectTab(previous));
  }
  function openSaved(record) {
    openCanvas(record);
    stage(5);
    render();
    showRange(record);
  }
  function showRange(record, label = "다시 열기") {
    if (record.view.length > 1) {
      cue(label, `${pathText()} · ‘노드 뷰’를 누르면 상위 배치가 보입니다.`,
        "상위 배치 보기", () => travel(path()[0]));
    } else {
      const origin = tabs.find(t => t.canvas === record && t.source);
      cue(label, "저장한 시트가 새 탭의 기본 시트가 됩니다. 이전 탭의 방문 기록은 가져오지 않습니다.",
        origin ? "처음 작업한 탭 보기" : "", () => selectTab(origin));
    }
  }
  function selectTab(target) {
    if (!target) return;
    tab = target;
    render();
    cue("현재 시트", `${pathText()} · 표시 ${visible(tab.page).length}개 · 그래프 배율 ${tab.page.zoom}% · 뒤로 ${tab.back.length}단계`);
  }
  const confirmClose = $("#unsaved");
  const tabBar = $("#sheet-tabs");
  let pendingClose = null;
  function pendingSheets(target) {
    const visited = new Set(), changed = [];
    for (const start of [target.page,...target.back,...target.forward]) {
      for (let p=start; p && !visited.has(p); p=p.parent) {
        visited.add(p);
        const record = tree.find(p.origin?.id);
        const saved = record?.view[p.origin.index];
        if (saved ? JSON.stringify(snapshot([p]))!==JSON.stringify(snapshot([saved])) :
          p===target.page || Object.keys(p.layout.points).length || p.zoom!==100 || p.dx || p.dy)
          changed.push(p);
      }
    }
    return changed;
  }
  function removeTab(target, keyboard) {
    const index = tabs.indexOf(target);
    if (index < 0 || tabs.length === 1) return;
    tabs.splice(index,1);
    selectTab(target === tab ? tabs[Math.min(index,tabs.length-1)] : tab);
    if (keyboard) $("#sheet-tabs [aria-selected=true]").focus({preventScroll:true});
  }
  function requestClose(number, keyboard = false) {
    const target = tabs.find(t => t.number === number);
    if (!target || tabs.length === 1 || panel || confirmClose.open) return;
    stop();
    $("#tree-name")?.blur();
    review(false);
    // Compare the clicked tab's saveable state, even when it is in the background.
    const saved = target.canvas;
    const pending = pendingSheets(target);
    if (!pending.length) {
      removeTab(target,keyboard);
      return;
    }
    const folder = saved?.parent ?? tree.folder;
    const name = saved?.name || target.draftName;
    pendingClose = {target,keyboard,folder,name,pending};
    const record = tree.find(target.page.origin?.id);
    $("#unsaved-title").textContent = pending.length>1 || pending[0]!==target.page
      ? "이 탭에 남은 미저장 시트를 각각 저장할까요?"
      : record ? `‘${record.name}’의 변경 사항을 저장할까요?`
      : `‘${name}’ 탭을 닫기 전에 저장할까요?`;
    confirmClose.showModal();
  }
  confirmClose.addEventListener("cancel", () => { pendingClose = null; });
  confirmClose.addEventListener("click", event => {
    event.stopPropagation();
    const answer = event.target.closest("[data-answer]")?.dataset.answer;
    if (!answer || !pendingClose) return;
    const {target,keyboard,folder,name,pending} = pendingClose;
    pendingClose = null;
    confirmClose.close();
    if (answer === "cancel" || !tabs.includes(target)) return;
    const additions = answer !== "save" ? [] : choices[1]==="B" ? [saveCanvas(folder,name,target)] :
      pending.map(sheet => {
        const source = tree.find(sheet.origin?.id);
        const draft=sheet===target.page ? target.draftName : null;
        return tree.add(structuredClone(snapshot([sheet])),source?.name || draft || "새 캔버스",source?.parent ?? folder,draft);
      });
    removeTab(target,keyboard);
    if (additions.length) { tree.setCurrent(additions[0]); nameSaved(additions[0]); }
  });
  tabBar.addEventListener("mousedown", event => {
    if (event.button === 1 && event.target.closest(".canvas-tab")) event.preventDefault();
  });
  tabBar.addEventListener("auxclick", event => {
    if (event.button !== 1) return;
    const label = event.target.closest(".canvas-tab")?.querySelector("[data-tab]");
    if (!label) return;
    event.preventDefault();
    requestClose(+label.dataset.tab);
  });
  function explorer(open) {
    const returnFocus = $("#explorer").contains(document.activeElement);
    if (open) review(false);
    $(".rg-verification").hidden = open;
    $("#explorer").hidden = !open;
    $("#rg-inspect-body").hidden = open;
    $("#explore").setAttribute("aria-expanded",open);
    if (returnFocus && !open) $("#explore").focus({preventScroll:true});
    if (open) tree.render(tree.current);
    else {tree.dismissMenu(); tree.clear();}
  }
  function review(open) {
    $("#review").hidden = !open;
    $("#issues").setAttribute("aria-expanded",open);
    if (!open) return;
    $("#review").innerHTML = `<div class="incident"><div class="issue-brief"><strong class="bad">제약 위반</strong>
      <p>${issue.message}</p></div><ul>${[...issue.targets,...issue.related].map(id => {
        const r = documentById(id), target = issue.targets.includes(id);
        return `<li><button class="rg-issue" data-doc="${id}" ${target ? "" : 'data-related="true"'}>
          ${ic(target ? "warn" : "link")}<strong>${r.name}</strong>
          <span class="rg-pill ${target ? "rg-fail" : ""}">${target ? "대상" : "근거"}</span>
          <span class="rg-comparison">${r.body}</span>${ic("pop")}</button></li>`;
      }).join("")}</ul></div>`;
  }
  function cue(label, summary, action, run) {
    $("#focus-label").textContent = label;
    $("#outcome").textContent = summary;
    $("#follow").hidden = !action;
    $("#follow").textContent = action || "";
    follow = run;
  }
  function dismiss(restore = true) {
    $("#detail").hidden = true;
    panel = null;
    if (restore && anchor?.isConnected) anchor.focus({preventScroll:true});
    anchor = null;
  }
  // The mockup and product share the explorer, including selection, drag and dialogs.
  const tree = $("#explorer");
  const files = installFilePreview(tree, example, escape);
  function viewFiles(entry) {
    const folder = tree.isFolder(entry) ? entry : tree.find(entry?.parent);
    cue("파일 확인", `‘${folder ? tree.path(folder) : "캔버스"}’ 폴더의 현재 파일 목록입니다.`,
      "다시 확인", () => viewFiles(tree.find(entry?.id)));
    files.open(entry);
  }
  function inspectLocation() {
    const selected = [...tree.chosen].map(id=>tree.find(id));
    if (tree.hidden) return viewFiles(tab.canvas);
    if (selected.length===1) return viewFiles(selected[0]);
    if (selected.length) {
      const parents = tree.ancestors(selected[0].parent);
      return viewFiles(parents.reverse().find(dir =>
        selected.every(row=>tree.ancestors(row.parent).includes(dir))));
    }
    viewFiles(tree.find(tree.current) || tree.find(tree.folder));
  }
  tree.setup({
    icon:ic, escape, pause:stop, blocked:()=>!!panel || confirmClose.open,
    dialog:dialog=>dialog.showModal(), close:()=>explorer(false), open:openSaved,
    reveal:viewFiles, openBatch, thumbnail:pages=>files.thumbnail(pages.at(-1)),
    positioned(kind,hint,parent) {
      cue(kind,hint,"파일 확인",()=>viewFiles(tree.find(parent)));
    },
    create() {
      addTab();
      picks=null;
      render();
      saveCurrent();
    },
    changed(removed) {
      if (removed) {
        for (const t of tabs) if (removed.has(t.canvas?.id)) t.canvas=null;
        cue("삭제", "저장본을 지웠습니다. 열어 둔 탭은 그대로입니다.");
      } else if (tree.chosen.size) {
        const dest = tree.find(tree.folder);
        cue("폴더 이동", `선택한 항목을 ‘${dest ? tree.path(dest) : "캔버스"}’에 옮겼습니다. 열어 둔 탭은 그대로입니다.`,
          "파일 확인", () => viewFiles(tree.find(dest?.id)));
      }
      renderTabs();
    },
    named(item) {
      if (tree.isFolder(item)) cue("캔버스 폴더","폴더를 우클릭해 새 캔버스나 하위 폴더를 만드세요.");
      else { stage(4); findCue(); }
    },
  });
  tree.history=new CanvasHistory(tree,()=>tabs,(label,message,forward)=>{
    renderTabs();
    const {past,future}=tree.history;
    const redo=!past.length || (forward && future.length>0);
    cue(label,message,redo ? "다시 실행" : past.at(-1).kind+" 취소",()=>tree.history.apply(redo));
  });
  function findCue() {
    const record = tree.find(tree.current);
    if (!record || tree.isFolder(record)) return;
    cue("폴더에서 찾기", `캔버스 탐색기에서 ‘${tree.path(record)}’를 더블클릭하거나 Enter를 누르면 새 탭에 열립니다.`,
      "새 탭에서 열기", () => { if (tree.find(record.id)) openSaved(record); });
  }
  function saveCurrent({copy=false,suggestion}={}) {
    // A newly visited child can have no saved origin, even if its tab has one.
    // The selected explorer row is never an implicit overwrite target.
    const linked=tree.find(tab.page.origin?.id);
    const existing=copy ? null : linked;
    const folder=tree.hidden && linked ? linked.parent : tree.folder;
    const name=suggestion || linked?.name || tab.canvas?.name || tab.draftName;
    const record=saveCanvas(folder,name,tab,existing);
    renderTabs();
    if (!existing) return nameSaved(record,copy);
    stage(3);
    cue("캔버스 저장",`‘${tree.path(record)}’에 현재 시트를 저장했습니다.`,
      "다른 이름으로 저장",()=>saveCurrent({copy:true}));
  }
  function nameSaved(record,copy=false) {
    stage(3);
    explorer(true);
    cue(copy ? "다른 이름으로 저장" : "캔버스 저장", "탐색기에 추가했습니다. 이름을 입력하고 Enter를 누르세요.");
    tree.rename(record);
  }
  function showPanel(heading, body) {
    anchor = document.activeElement;
    panel = "detail";
    $("#document-title").textContent = heading;
    $("#paper").innerHTML = body;
    $("#detail").hidden = false;
    $("#detail button").focus();
  }
  function documentView(id) {
    const item = documentById(id);
    recent = [id, ...recent.filter(key => key !== id)];
    showPanel(item.name + " · 세부 문서 예시", `<p>${item.body || item.definition}</p>` +
      (id === "c" ? `<strong>${issue.message}</strong><p>${issue.evidence}</p>
        <p>석유 공급망에 투자할 이유를 남기기 위해 두 발전 방식의 출력 차이를 제한합니다.</p>` : ""));
    renderLibrary();
  }

  function renderTabs() {
    tree.history.checkEdits();
    tree.nameDrafts(tabs);
    $("#sheet-tabs").innerHTML = tabs.map(t => {
      const name = escape(t.canvas?.name || t.draftName);
      return `<div class="canvas-tab" role="presentation">
        <button role="tab" data-tab="${t.number}" aria-selected="${tab === t}" title="${name}">
          <span>${name}</span></button>
        <button data-close-tab="${t.number}" aria-label="${name} 탭 닫기"
          title="탭 닫기" ${tabs.length === 1 ? "disabled" : ""}>${ic("close")}</button>
      </div>`;
    }).join("");
    const active = $("#sheet-tabs [aria-selected=true]");
    $("#sheet-tabs").scrollLeft += active.getBoundingClientRect().left - $("#sheet-tabs").getBoundingClientRect().left
      - ($("#sheet-tabs").clientWidth - active.offsetWidth) / 2;
    trail.innerHTML = path().map((p,i) => `
      <button data-depth="${i}" ${p===tab.page?'aria-current="page"':""}>${ic(nodes[p.center]?.glyph || "graph")}${title(p)}</button>`).join(ic("right"));
    trail.scrollLeft = trail.scrollWidth;
    $("#visit-back").disabled = !tab.back.length;
    $("#visit-forward").disabled = !tab.forward.length;
    $("#unhide").hidden = !tab.page.layout.hidden.length;
    $("#unhide").textContent = "숨김 " + tab.page.layout.hidden.length + "개 복원";
  }
  function section(name, open, data, rows) {
    return `<section class="rg-group">
      <h3><button class="rg-folder" ${data} aria-expanded="${open}" title="${escape(name)}">
        ${ic("right")}<span>${escape(name)}</span></button></h3>
      <div class="rg-entries" ${open ? "" : "hidden"}>${rows || '<span class="rg-folder-empty">저장한 캔버스 없음</span>'}</div>
    </section>`;
  }
  function renderLibrary() {
    for (const b of all("[data-list]")) b.setAttribute("aria-selected", b.dataset.list === library);
    const selectMode = library === "elements" && !!picks;
    $("#list-select").hidden = library !== "elements";
    $("#list-select").setAttribute("aria-pressed",selectMode);
    $("#list-select").setAttribute("aria-label",selectMode ? "목록 선택 취소" : "여러 노드 선택");
    $("#list-place").hidden = !selectMode;
    $("#list-place").disabled = !picks?.size;
    $("#list-place").textContent = (picks?.size || 0) + "개 배치";
    $("#rg-lib").classList.toggle("is-picking",selectMode);
    const row = id => {
      const doc = documentById(id), node = !!nodes[id] && library !== "recent";
      const selected = selectMode ? picks.has(id) : tab.page.selected === id;
      const warn = ["t","o",...issue.targets].includes(id);
      return `<div class="rg-lib-row ${selected ? "is-active" : ""} ${selectMode && selected ? "is-picked" : ""}">
        <button class="rg-lib-item" ${node ? "data-add" : "data-doc"}="${id}" aria-label="${doc.name}" title="${doc.name}">
          ${node ? art(id) : ic("page")}<span class="entry-name"><span class="entry-title">${doc.name}</span></span>
          ${warn ? '<span class="flag bad" aria-label="문제 명제와 연결">'+ic("warn")+"</span>" : ""}
        </button></div>`;
    };
    const group = (name, ids) => section(name,!folded.has(name),`data-group="${name}"`,ids.map(row).join(""));
    const items = $("#rg-lib");
    if (library === "elements") {
      const groups = new Map();
      for (const [id,n] of Object.entries(nodes)) {
        if (!groups.has(n.kind)) groups.set(n.kind,[]);
        groups.get(n.kind).push(id);
      }
      items.innerHTML = [...groups.keys()].sort((a,b) => a.localeCompare(b,"ko"))
        .map(name => group(name,groups.get(name).sort((a,b) => nodes[a].name.localeCompare(nodes[b].name,"ko"))))
        .join("") || '<p class="hint">등록된 노드가 없습니다.</p>';
    }
    if (library === "favorites") items.innerHTML = pinned.size ? group("고정",[...pinned]) :
      '<p class="hint">노드나 명제를 선택하고 Ctrl+D로 추가하세요.</p>';
    if (library === "recent") items.innerHTML = recent.map(row).join("") ||
      '<p class="hint">직접 연 세부 문서가 여기에 표시됩니다.</p>';
  }
  function renderSide() {
    const {selected,mark} = tab.page, n = nodes[selected], side = $("#rg-inspect-body");
    if (side.dataset.selected !== (selected || "")) side.scrollTop = 0;
    side.dataset.selected = selected || "";
    if (!n) {
      side.innerHTML = '<div class="rg-aside-heading"><h2>설명 패널</h2></div><p class="hint">노드를 선택하면 정의와 관련 명제가 표시됩니다.</p>';
      return;
    }
    const placed = visible(tab.page);
    const obscured = r => r.b && (!placed.includes(r.a) || !placed.includes(r.b));
    const order = (a,b) =>
      Number(obscured(a))-Number(obscured(b)) ||
      (sort==="status" && Number(b.id==="c")-Number(a.id==="c")) ||
      (sort==="created" && rules.indexOf(a)-rules.indexOf(b)) ||
      (sort==="modified" && rules.indexOf(b)-rules.indexOf(a)) ||
      a.name.localeCompare(b.name,"ko");
    const list = related(selected).sort(order);
    function row(r) {
      const bad = issue.targets.includes(r.id), related = issue.related.includes(r.id);
      const badge = bad ? "제약 위반" : related ? "관련 근거" : "양립 확인";
      return `<div class="rg-rule-pair ${obscured(r) ? "obscured" : ""}">
        <button class="rg-rule ${bad ? "rg-bad" : ""}" data-rule="${r.id}" aria-pressed="${r.id===mark}" style="--rg-state:var(--${bad ? "hot" : "soft"})">
          <span class="rg-rule-line">${ic(bad ? "warn" : "page")}${r.name}
            <span class="badge ${bad ? "bad" : related ? "quiet" : "ok"}">${badge}</span>
          </span>
          <span class="rg-rule-caption">${r.body}</span>
          ${bad ? '<span class="rg-rule-readout bad">'+issue.message+"</span>" : ""}
        </button>
        <button class="rg-open-doc" data-doc="${r.id}" aria-label="${r.name} 근거 보기">${ic("pop")}</button>
      </div>`;
    }
    side.innerHTML = `
      <section class="rg-section rg-identity">
        <div class="rg-aside-heading">
          ${art(selected)}
          <div class="rg-grow"><h2>${n.name}</h2><div class="rg-kicker">${n.kind} · ${n.value}</div></div>
          <button class="rg-open-doc node-open" data-doc="${selected}">설명 ${ic("pop")}</button>
        </div>
        ${row(documentById("def-"+selected))}
      </section>
      <section class="rg-rule-section">
        <div class="rg-rule-heading"><h3>관련 명제 <span class="rg-tally">${list.length}</span></h3>
          <rg-claim-sort control-id="claim-sort"></rg-claim-sort>
        </div>
        <div class="rg-rules">${list.map(row).join("")}</div>
      </section>`;
    $("#claim-sort").value = sort;
    $("#claim-sort").onchange = event => {
      sort = event.target.value;
      side.querySelector(".rg-rules").innerHTML = list.sort(order).map(row).join("");
    };
  }
  // Fractional coordinates belong to the example, independent of browser size.
  function view() {
    const p = tab.page, w = board.clientWidth, h = board.clientHeight - 25;
    const scale = p.zoom/100;
    const z = scale * Math.min(1, w/510, h/350);
    return {w,h,z,scale};
  }
  function renderBoard() {
    const p = tab.page, ids = visible(p);
    $("#empty-graph").hidden = !!ids.length;
    $(".rg-ratio").textContent = p.zoom+"%";
    $("#rg-vertices").innerHTML = ids.map(id => {
      const n = nodes[id], active = p.selected === id;
      return `<div data-node="${id}" class="rg-vertex ${active ? "rg-active" : ""}">
        <button class="rg-node" aria-label="${n.name} ${n.value}" aria-pressed="${active}" title="끌어서 배치 · 더블클릭으로 하위 시트 열기 · Delete로 숨기기">
          ${art(id)}<span class="rg-nodecopy"><span class="rg-node-name">${n.name}</span>
          <span class="rg-node-data">${n.value}</span></span></button></div>`;
    }).join("");
    geometry();
  }
  function geometry() {
    const p = tab.page, {w,h,z,scale} = view();
    const vertices = {}, arrows = [], labels = [];
    if (!w || h <= 0) return;
    for (const element of all("[data-node]")) {
      const id = element.dataset.node;
      const [a,b] = p.layout.points[id];
      const x = w * (.5 + (a + p.dx - .5) * scale);
      const y = h * (.5 + (b + p.dy - .5) * scale);
      element.style.cssText = `left:${x}px;top:${y}px;--rg-z:${z}`;
      vertices[id] = {x,y,rx:element.offsetWidth*z/2,ry:element.offsetHeight*z/2};
    }
    for (const r of rules) {
      const a = vertices[r.a], b = vertices[r.b];
      if (!a || !b) continue;
      const bad = r.id === "c", color = bad ? "hotline" : p.mark === r.id ? "main" : "edge";
      const along = Math.abs(a.x-b.x) > Math.abs(a.y-b.y)*1.35;
      const dx = along ? Math.sign(b.x-a.x) : 0, dy = along ? 0 : Math.sign(b.y-a.y);
      const x = a.x + a.rx*dx, y = a.y + a.ry*dy, u = b.x - b.rx*dx, v = b.y - b.ry*dy;
      const midX = (x+u)/2, midY = (y+v)/2;
      const width = bad || p.mark === r.id ? 2.5 : 1.6;
      const route = along ? `${midX} ${y} ${midX} ${v}` : `${x} ${midY} ${u} ${midY}`;
      arrows.push(`<path d="M${x} ${y}C${route} ${u} ${v}" stroke="var(--${color})" fill="none" stroke-width="${width}"
        stroke-dasharray="${bad ? "6 4" : "none"}" stroke-linecap="round"/>`);
      labels.push(`<button class="rg-mark ${bad ? "rg-err" : ""}" data-rule="${r.id}" title="${r.name} · ${r.label}"
        aria-pressed="${r.id===p.mark}" style="left:${midX}px;top:${midY}px;transform:translate(-50%,-50%) scale(${Math.min(1, z)})">
        ${bad ? ic("warn") : ""}<span>${r.label}</span></button>`);
    }
    $("#rg-wires").innerHTML = arrows.join("");
    $("#rg-marks").innerHTML = labels.join("");
  }
  function render() {
    if (!visible(tab.page).includes(tab.page.selected)) tab.page.selected = tab.page.mark = null;
    renderTabs();
    renderLibrary();
    renderBoard();
    renderSide();
  }

  // Rebuild the same case for either answer. No decisions or files are written.
  function stage(number) {
    for (const b of all("[data-step]")) {
      if (+b.dataset.step === number) b.setAttribute("aria-current", "step");
      else b.removeAttribute("aria-current");
    }
    for (const b of all("[data-choice]")) {
      const [q,value] = b.dataset.choice;
      b.setAttribute("aria-pressed",choices[q] === value);
    }
  }
  function start() {
    tree.history.reset();
    pendingClose = null;
    files.close();
    if (confirmClose.open) confirmClose.close();
    tree.bind({version:1,items:[],folders:[folderName,'공급 조건'].map((name,i)=>({id:'group'+i,parent:'',name,collapsed:false}))});
    dismiss(false);
    review(false);
    picks = null;
    pinned = new Set(["t","c"]);
    sort = "status";
    $("#status").textContent = "";
    tabs = [];
    sequence = 0;
    library = "elements";
    recent = [];
    folded = new Set();
    addTab();
    place(tab.page,"o",true);
    place(tab.page,"f",true);
    tab.page.layout.points = {o:[.58,.36], f:[.36,.67]};
    saveCanvas("group1","연료 공급");
    tree.setCurrent(null);
    tree.folder="group0";
    addTab();
    explorer(false);
  }
  function prepare() {
    place(tab.page,"t");
    place(tab.page,"o");
    place(tab.page,"o"); // Re-select the already placed generator to reveal its fuel.
    tab.page.zoom = 90;
    const next = child("t");
    tab.back.push(tab.page);
    tab.page = next;
  }
  function organize(record, withDestination) {
    stage(6);
    // Each file has a different, recognizable layout in the preview.
    for (const [id, name, parent] of [["u","강화 효과","group0"],["s","증기 공급 조건","group1"]]) {
      const page=sheet();
      place(page,id);
      page.layout.points.t=[.27,.5];
      page.layout.points[id]=[.73,.5];
      page.zoom=90;
      tree.add(snapshot([page]),name,parent);
    }
    if (withDestination) {
      const dest={id:"archive",name:archiveName,parent:"",collapsed:false};
      tree.model.folders.push(dest);
      tree.index.set(dest.id,dest);
    }
    tree.setCurrent(record);
    if (withDestination) tree.chosen=new Set(tree.model.items.filter(i=>i.parent==="group0").map(i=>i.id));
    explorer(true);
    cue("묶음 이동", "선택한 두 캔버스를 ‘검토 완료’에 놓으면 이동하고, 노드 뷰에 놓으면 각각 새 탭에서 열립니다.",
      "선택 항목 옮기기", () => movePair(tree.find("archive")));
  }
  // Saved views use only the existing example documents. Each opens with
  // its own graph and selection, including the previews in the file list.
  const samples=[
    ["석유 공급 조건","fo"],["증기와 강화","stu"],["발전기 연료 경로","fot"],["두 설비의 공급망","fots"],
    ["터빈 기본 배치","ts"],["터빈 출력 비교","tos"],["터빈과 발전기","to"],["터빈 전체 연결","tosu"],
    ["강화 대상","ut"],["강화와 증기 공급","uts"],["강화 전후 출력 상한","uto"],["강화 영향 범위","utsof"],
    ["석유 발전기 기본 배치","of"],["발전기 출력 상한","ot"],["발전기와 석유","oft"],["발전기 전체 연결","oftsu"],
    ["설비 배치 초안","otfu"],["연료별 출력 비교","sotf"],["증기터빈 출력 강화 및 석유 발전기 공급 조건 비교","tsouf"],["전체 생산 흐름","fotsu"],
  ];
  function sampleCanvas(parent,index) {
    const [name,ids]=samples[index%samples.length];
    const page=sheet();
    page.selected=ids[0];
    page.zoom=80+(index%3)*10;
    for (const id of ids) {
      const [x,y]=point[id];
      page.layout.points[id]=[index%2 ? 1-x : x, y];
    }
    return tree.add(snapshot([page]),name,parent);
  }
  function testScene() {
    scene(6);
    const selected=new Set(tree.chosen), current=tree.find(tree.current);
    for (const [id,name,parent] of [
      ["machines","설비별 검토",""],["turbines","증기터빈","machines"],
      ["upgrades","강화 시안","turbines"],["generators","석유 발전기","machines"],
    ]) {
      const folder={id,name,parent,collapsed:false};
      tree.model.folders.push(folder);
      tree.index.set(id,folder);
    }
    const parents=["group1","turbines","upgrades","generators",""];
    samples.forEach((_,i)=>sampleCanvas(parents[Math.floor(i/4)],i));
    tree.find("upgrades").collapsed=true;
    tree.setCurrent(current);
    tree.chosen=selected;
    tree.render();
    tree.tree.scrollTop=0;
    cue("자유 테스트","캔버스 24개와 폴더 7개가 있습니다. 폴더를 선택하고 ‘예시 5개 추가’를 누르면 더 채울 수 있습니다.",
      "선택 항목 옮기기",()=>movePair(tree.find("archive")));
  }
  function addSamples() {
    dismiss(false);
    tree.edit?.blur();
    const parent=tree.folder;
    const start=tree.model.items.length;
    const added=Array.from({length:5},(_,i)=>sampleCanvas(parent,start+i));
    tree.chosen=new Set(added.map(item=>item.id));
    tree.anchor=added[0].id;
    explorer(true);
    renderTabs();
    tree.row(tree.current)?.focus({preventScroll:true});
    cue("예시 추가",`‘${tree.find(parent)?.name || "최상위"}’에 캔버스 5개를 추가했습니다. 지금 바로 함께 끌 수 있습니다.`);
  }
  function movePair(dest) {
    const items=tree.entries().filter(item=>tree.chosen.has(item.id));
    if (!dest || !items.length) return cue("묶음 이동", "옮길 항목과 목적지 폴더를 확인하세요.", "장면 초기화",()=>scene(6));
    const error=tree.move(items,dest.id);
    if (error) cue("이동 확인",error);
  }
  function arrangeExample(atEnd) {
    tree.add(snapshot([child("t")]),compareName,"group0");
    tree.find("group0").collapsed=true;
    tree.add(snapshot([sheet()]),"새 캔버스","group1");
    tree.add(snapshot([sheet()]),atEnd ? "새 캔버스 (3)" : "새 캔버스","group1");
    const item=saveCanvas("","새 캔버스");
    tree.chosen.add(item.id);
    explorer(true);
    render();
    if (atEnd) return cue("목록 강조","‘새 캔버스 (2)’를 ‘공급 조건’의 폴더 이름이나 하위 목록 위로 끌어 보세요.",
      "목록 강조 재생",()=>play("list"));
    cue("순서 변경","‘연료 공급’ 아래쪽과 ‘새 캔버스’ 위쪽은 같은 자리입니다. ‘새 캔버스 (3)’을 그 사이로 끌어 보세요.",
      "순서 변경 재생",()=>play("order"));
  }
  function scene(number,atEnd=false) {
    start();
    stage(number);
    if (number >= 2) prepare();
    if (number===9) return arrangeExample(atEnd);
    if (number === 1) {
      cue("새 작업 탭", "＋로 빈 탭을 열었습니다. 왼쪽에서 증기터빈을 누르면 석유 발전기와 직접 이웃이 함께 놓입니다.",
        "예시 배치 보기", () => scene(2));
    } else if (number === 2) {
      cue("배치", "기본 시트에 두 설비를 놓고 증기터빈을 더블클릭했습니다. 하위 시트에는 증기터빈과 직접 이웃만 보입니다.",
        "캔버스 저장", () => saveCurrent({suggestion:compareName}));
    } else if (number === 3) {
      render();
      saveCurrent({suggestion:compareName});
      return;
    } else {
      const record = saveCanvas('group0',compareName);
      if (number >= 6) {
        organize(record,true);
        if (number===7) {
          // Seed a collapsed subfolder without recording a user move.
          const folder=tree.find("group0");
          Object.assign(tree.find("group1"),{parent:folder.id,collapsed:true});
          tree.setCurrent(folder);
          tree.chosen.add(folder.id);
          tree.render(folder.id);
          stage(7);
          cue("폴더 열기","‘밸런스’를 노드 뷰에 놓으세요. 접힌 ‘공급 조건’ 안의 캔버스도 함께 열립니다.",
            "폴더 열기 재생",()=>play("folder"));
        } else if (number===8) {
          const dest=tree.find("archive");
          movePair(dest);
          tree.setCurrent(dest);
          tree.chosen.add(dest.id);
          tree.remove([dest]);
          stage(8);
          cue("되돌리기","두 캔버스를 ‘검토 완료’로 옮긴 뒤 폴더를 지웠습니다. Ctrl+Z로 삭제와 이동을 차례로 취소하세요.",
            "삭제 취소",()=>tree.history.apply(false));
        }
      } else if (number === 4) {
        explorer(true);
        findCue();
      } else {
        if ($("#questions").hidden) explorer(true);
        openCanvas(record);
        showRange(record);
      }
    }
    render();
  }
  function compare(choice) {
    const [q,letter] = choice;
    choices[q] = letter;
    scene(5);
    const record = tab.canvas;
    if (q === "1") {
      showRange(record, choice + " 시험");
      return;
    }
    // Two reopens, with the exact same drag in the second tab.
    tabs = [];
    sequence = 0;
    openCanvas(record);
    const first = tab;
    openCanvas(record);
    const second = tab;
    second.page.selected = "o";
    second.page.zoom = 90;
    second.page.layout.points.o = [.20,.20];
    function check(target) {
      tab = target;
      render();
      const other = tab === first ? second : first;
      const where = first.page.layout.points.o[1] === .20 ? "위" : "가운데";
      cue(`${choice} 시험 · ${tab === first ? "왼쪽" : "오른쪽"} 탭`,
        `오른쪽 탭에서 석유 발전기를 위로 옮겼습니다. 왼쪽 탭에서는 석유 발전기가 왼쪽 ${where}에 있습니다.`,
        other === first ? "왼쪽 탭 보기" : "오른쪽 탭 보기", () => check(other));
    }
    check(first);
  }
  function comparisons(open) {
    $("#questions").hidden = !open;
    $("#compare").setAttribute("aria-expanded",open);
    if (!open) choices[1] = choices[2] = "A";
  }

  // Timed actions use the same records, editor, drop and context menu as
  // direct manipulation. A user gesture hands the current scene back as-is.
  let tour, directing=false;
  function clearEffects() {
    tree.hidePreview();
    for (const el of all(".tour-focus")) el.classList.remove("tour-focus");
    for (const el of all(".tour-art")) el.remove();
  }
  function stop() {
    if (directing || !tour) return;
    clearTimeout(timer);
    timer = null;
    tour = null;
    clearEffects();
    $("#play").innerHTML = ic("play")+"전체 재생";
    $("#guide").removeAttribute("data-playing");
  }
  function mark(el) {
    el.scrollIntoView({block:"nearest",inline:"nearest"});
    el.classList.add("tour-focus");
  }
  function selectPair(items) {
    const [first,last] = items.map(item=>tree.row(item.id));
    last.scrollIntoView({block:"nearest"});
    const bounds=tree.viewport(), start=first.getBoundingClientRect(), end=last.getBoundingClientRect();
    const box=document.createElement("div");
    box.className="canvas-marquee tour-art";
    tree.tree.append(box);
    const rows=all("#tree [data-entry]").map(row=>{
      const r=row.getBoundingClientRect(), x=tree.tree.scrollLeft-bounds.left, y=tree.tree.scrollTop-bounds.top;
      return {id:row.dataset.entry,left:r.left+x,right:r.right+x,top:r.top+y,bottom:r.bottom+y};
    });
    tree.marquee({
      box, rows, x0:start.right-bounds.left+tree.tree.scrollLeft-8,
      y0:start.top-bounds.top+tree.tree.scrollTop+4, x:start.left+20,y:end.bottom-4
    },bounds);
    box.classList.add("tour-box");
  }
  function showDrop(items,target,source=tree.row(items[0].id),side) {
    if (side) target.scrollIntoView({block:"nearest"});
    else if (target!==board) mark(target);
    const point=el=>{
      const r=el.getBoundingClientRect();
      const ratio=el===board ? .2 : el!==target || !side ? .5 : side==="before" ? .15 : .85;
      return {x:r.left+r.width*(el===board ? .32 : .42),y:r.top+r.height*ratio};
    };
    const {x,y}=point(target);
    tree.preview(items,target,x,y,source && point(source),side);
  }
  function tick() {
    clearEffects();
    const frame=tour.frames[tour.index++];
    if (!frame) return stop();
    const [duration, run] = frame;
    directing=true;
    try { run(); } finally { directing=false; }
    if (duration) timer=setTimeout(tick,duration);
    else stop();
  }
  function togglePlay() {
    if (!tour) return play();
    if (timer) {
      clearTimeout(timer);
      timer=null;
      $("#guide").dataset.playing="paused";
      $("#play").innerHTML=ic("play")+"계속 재생";
    } else {
      $("#guide").dataset.playing="running";
      $("#play").innerHTML=ic("pause")+"일시정지";
      tick();
    }
  }
  function play(mode="demo") {
    stop();
    comparisons(false);
    let record, dest, pair;
    const opening = [
      [1400,()=>{ scene(1);mark($("#sheet-new")); }],
      [1500,()=>{
        stage(2);
        place(tab.page,"t");
        render();
        mark($('[data-add="t"]'));
        cue("노드 배치","증기터빈과 직접 연결된 석유 발전기, 증기, 출력 강화가 보입니다.");
      }],
      [1600,()=>{
        prepare();render();
        mark($("#sheet-path"));
        cue("하위 시트","증기터빈을 더블클릭해 같은 탭에서 하위 시트를 열었습니다.");
      }],
      [1100,()=>{
        saveCurrent();
        mark($("#save"));
        record=tab.canvas;
      }],
      [1100,()=>{ tree.edit.value=compareName;tree.edit.select(); }],
      [1000,()=>{ tree.edit.blur();stage(4);mark(tree.row(record.id)); }],
      [1700,()=>{
        showDrop([record],board);
        cue("노드 뷰 위","‘출력 비교’의 저장된 배치를 미리 보고 노드 뷰에 놓습니다.");
      }],
      [1600,()=>{
        openBatch([record]);
        mark($('#sheet-tabs [aria-selected="true"]'));
        cue("다시 열기","‘출력 비교’를 새 탭에서 열었습니다. 처음 작업하던 탭의 배치는 따로 유지됩니다.");
      }],
    ];
    const folders = [
      [1300,()=>{
        if (mode==="organize") { start();prepare();record=saveCanvas("group0",compareName); }
        organize(record,false);
        render();
        pair=tree.model.items.filter(item=>item.parent==="group0");
        mark($("#add-folder"));
        cue("폴더 만들기","‘출력 비교’와 ‘강화 효과’를 보관할 폴더를 만듭니다.");
      }],
      [1300,()=>{
        tree.action("folder");
        dest=tree.find(tree.current);
        tree.edit.value=archiveName;
        tree.edit.select();
        cue("이름 입력","목록에 추가된 새 폴더의 이름을 ‘검토 완료’로 정합니다.");
      }],
      [1800,()=>{
        tree.edit.blur();tree.clear();
        selectPair(pair);
        cue("영역 선택","두 캔버스를 사각형으로 선택합니다. Ctrl이나 Shift로도 선택할 수 있습니다.");
      }],
      [1500,()=>{
        showDrop(pair,tree.row(dest.id));
        cue("묶음 이동","선택한 두 항목을 함께 ‘검토 완료’ 폴더로 끌어 놓습니다.");
      }],
      [1600,()=>{ movePair(dest);mark(tree.row(dest.id)); }],
      [1600,()=>{
        const row=tree.row(dest.id);
        tree.context(row);
        mark($('[data-tree-action="reveal"]'));
        cue("우클릭 메뉴","‘검토 완료’에서 ‘파일 탐색기에서 열기’를 선택합니다.");
      }],
      [0,()=>{ tree.dismissMenu();viewFiles(dest); }],
    ];
    const dragging = [
      [1100,()=>{
        scene(6);
        pair=tree.selection();
        dest=tree.row("archive");
        cue("끌어서 열기","‘출력 비교’와 ‘강화 효과’를 함께 잡습니다.");
      }],
      [2100,()=>{
        showDrop(pair,dest);
        cue("폴더 위","여기서 놓으면 ‘검토 완료’로 이동합니다. 마우스를 누른 채 노드 뷰로 계속 끕니다.");
      }],
      [2600,()=>{
        showDrop(pair,board,dest);
        cue("노드 뷰 위","테두리가 켜지면 놓으세요. 저장 위치는 바뀌지 않습니다.");
      }],
      [0,()=>openBatch(pair)],
    ];
    const folder = [
      [1500,()=>{
        scene(7);
        pair=tree.selection();
        mark(tree.row(pair[0].id));
        cue("폴더 열기","‘밸런스’ 폴더를 잡습니다. 하위 폴더인 ‘공급 조건’은 접혀 있습니다.");
      }],
      [2600,()=>{
        showDrop(pair,board);
        cue("노드 뷰 위","‘밸런스’에 있는 두 캔버스와 ‘공급 조건’ 안의 두 캔버스를 함께 엽니다.");
      }],
      [0,()=>openBatch(tree.canvases(pair),"폴더 열기")],
    ];
    function positionFrames(name,neighbor,side,message) {
      let source,target;
      return [
        [2400,()=>{
          const byName=value=>tree.entries().find(item=>item.name===value);
          source=byName(name);
          target=tree.row(byName(neighbor).id);
          tree.setCurrent(source);
          tree.chosen.add(source.id);
          tree.sync();
          showDrop([source],target,tree.row(source.id),side);
          cue("놓을 위치",message);
        }],
        [1450,()=>{
          tree.insert(tree.insertion([source],tree.gap(target,side)));
          mark(tree.row(source.id));
        }],
      ];
    }
    const order=[
      [1200,()=>{scene(9);mark(tree.row(tree.current));}],
      ...positionFrames("새 캔버스 (3)","연료 공급","after","‘연료 공급’의 아래쪽에 놓으면 ‘공급 조건’ 폴더의 두 번째 위치로 이동합니다."),
      ...positionFrames("새 캔버스 (3)","연료 공급","before","이번에는 같은 폴더에서 ‘연료 공급’ 앞으로 옮깁니다."),
      ...positionFrames("공급 조건","밸런스","before","‘밸런스’의 위쪽 가장자리에 놓으면 ‘공급 조건’과 하위 항목이 함께 올라갑니다."),
      [0,()=>cue("순서 변경","Ctrl+Z로 폴더 순서, 캔버스 순서, 폴더 이동을 차례로 되돌릴 수 있습니다.",
        "다시 조작하기",()=>scene(9))],
    ];
    const end=[
      [1200,()=>{scene(9,true);mark(tree.row(tree.current));}],
      ...positionFrames("새 캔버스 (2)","새 캔버스 (3)","after","강조된 ‘공급 조건’ 목록 맨 아래에 들어갑니다."),
      [0,()=>cue("폴더 이동","‘새 캔버스 (2)’가 ‘공급 조건’의 마지막 항목이 되었습니다.",
        "직접 조작하기",()=>scene(9,true))],
    ];
    const list=[
      [1000,()=>{
        scene(9,true);
        record=tree.find(tree.current);
        dest=tree.find("group1");
        pair=tree.model.items.filter(item=>item.parent===dest.id);
        mark(tree.row(record.id));
      }],
      [1900,()=>{
        showDrop([record],tree.row(pair[0].id),tree.row(record.id),"before");
        cue("맨 위","‘공급 조건’ 목록이 강조되고 첫 항목 위에 선이 나타납니다.");
      }],
      [1500,()=>{
        showDrop([record],tree.row(pair[0].id),null,"after");
        cue("항목 사이","목록은 그대로 강조되고 선만 ‘연료 공급’과 ‘새 캔버스’ 사이로 옮겨갑니다.");
      }],
      [1500,()=>{
        showDrop([record],tree.row(pair.at(-1).id),null,"after");
        cue("맨 아래","마지막 항목 아래에 선이 표시됩니다.");
      }],
      [2000,()=>{
        showDrop([record],tree.row(dest.id),null);
        cue("폴더에 직접 놓기","폴더 행과 그 안의 목록이 함께 강조됩니다.");
      }],
      [0,()=>{
        tree.move([record],dest.id);
        cue("폴더 이동","‘새 캔버스 (2)’를 ‘공급 조건’으로 옮겼습니다.","직접 조작하기",()=>scene(9,true));
      }],
    ];
    const frames={list,end,order,drag:dragging,organize:folders,folder,demo:[...opening,...folders]}[mode];
    tour={frames,index:0};
    $("#guide").dataset.playing="running";
    $("#play").innerHTML=ic("pause")+"일시정지";
    tick();
  }
  document.addEventListener("pointerdown",event=>{
    if (!tour) return;
    if (event.target.closest("#play")) event.preventDefault();
    else stop();
  },true);
  document.addEventListener("keydown",event=>{
    if (tour && !event.target.closest("#play")) stop();
  },true);
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden && tour && timer) togglePlay();
  });
  function hide() {
    const p = tab.page;
    if (!p.selected) return;
    p.layout.hidden.push(p.selected);
    p.selected = p.mark = null;
    render();
    cue("숨김", "해당 노드는 노드 리스트에 남습니다. 캔버스 오른쪽 아래에서 다시 표시할 수 있습니다.");
  }
  function zoom(action) {
    const p = tab.page;
    if (action === "fit" || action === "reset") {
      p.zoom = 100;
      p.dx = p.dy = 0;
    } else p.zoom = clamp(p.zoom + (action === "in" ? 10 : -10),60,150);
    geometry();
    $(".rg-ratio").textContent = p.zoom+"%";
  }
  function pick(id) {
    tab.page.selected = id;
    tab.page.mark = null;
    for (const el of all("[data-node]")) {
      const current = el.dataset.node===id;
      el.classList.toggle("rg-active",current);
      el.firstElementChild.setAttribute("aria-pressed", current);
    }
    geometry();
    renderLibrary();
    renderSide();
  }

  $("#rg-workbench").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (button?.id !== "issues") review(false);
    if (!button || button.disabled) return;
    if (button.id === "play") return togglePlay();
    if (button.id === "organize") return play("organize");
    if (button.id === "drag-demo") return play("drag");
    stop();
    const d = button.dataset;
    const p = tab.page;
    if (button.id === "theme" || button.id === "theme-demo") {
      const html = document.documentElement;
      const dark = html.style.colorScheme ? html.style.colorScheme==="dark" : matchMedia("(prefers-color-scheme: dark)").matches;
      html.style.colorScheme = dark ? "light" : "dark";
    } else if (button.id === "compare") {
      const show=$("#questions").hidden;
      comparisons(show);
      if (!show) testScene();
    } else if (button.id === "more-samples") {
      addSamples();
    } else if (button.id === "files") {
      dismiss(false);
      inspectLocation();
    } else if (button.id === "reset") {
      comparisons(false);
      resetSizes();
      testScene();
    } else if (button.id === "reset-sizes") {
      resetSizes();
      dismiss();
    } else if (d.step) scene(+d.step);
    else if (d.choice) compare(d.choice);
    else if ("dismiss" in d) {
      dismiss();
      cue("작업 탭", `${pathText()} · 저장한 캔버스 ${tree.model.items.length}개`);
    } else if (panel) {
      if (!button.closest(".floating")) dismiss();
    } else if (button.id === "work-undo" || button.id === "work-redo") {
      tree.history.apply(button.id==="work-redo");
    } else if (button.id === "library-toggle") toggleLibrary();
    else if (button.id === "follow") follow?.();
    else if (button.id === "issues") review($("#review").hidden);
    else if (button.id === "choose") showPanel("데이터 폴더", "<p>이 목업은 발전 설비 예시로 동작합니다. 실제 폴더나 원본 파일은 변경하지 않습니다.</p>");
    else if (button.id === "help") showPanel("캔버스 도움말", `<p>＋ 또는 Ctrl+T로 탭을 열고 노드를 배치하세요. 노드 카드를 더블클릭하면 하위 시트가 열립니다.</p>
      <p>Ctrl+1~8로 왼쪽부터 해당 탭으로, Ctrl+9로 마지막 탭으로 이동합니다. Ctrl+W로 현재 탭을 닫습니다. 브라우저가 키를 먼저 처리하면 해당 탭을 클릭하고 ×나 휠 클릭으로 닫으세요.</p>
      <p>${ic("save")} Ctrl+S로 현재 시트를 저장합니다. 처음 저장할 때는 탐색기의 새 행에서 이름을 입력합니다. Ctrl+Shift+S 또는 Shift+디스켓 클릭으로 다른 이름으로 저장합니다.</p>
      <p>${ic("canvases")} Ctrl+Shift+E로 탐색기를 열고 닫습니다. 캔버스를 열어도 탐색기는 유지됩니다. 폴더나 빈 곳을 우클릭하면 새 캔버스와 폴더를 만듭니다.</p>
      <p>폴더에 놓으면 이동하고 노드 뷰에 놓으면 새 탭으로 열립니다. 폴더를 끌면 접힌 하위 폴더까지 엽니다. Esc로 끌기를 취소합니다.</p>
      <p>캔버스 행의 위쪽은 그 앞, 아래쪽은 그 뒤에 놓습니다. 폴더를 끌 때는 폴더 행의 위·아래 가장자리에서 순서를 바꾸고 가운데에서 하위 폴더로 넣습니다.</p>
      <p>Ctrl+Z로 탐색기에서 지우거나 옮긴 항목을 복원합니다. Ctrl+Shift+Z 또는 Ctrl+Y로 다시 실행합니다.</p>`);
    else if (button.id === "settings") showPanel("목업 설정", '<button id="theme-demo">밝은 화면과 어두운 화면 전환</button><button id="reset-sizes">패널 크기 초기화</button>');
    else if (button.id === "save") saveCurrent({copy:event.shiftKey});
    else if (button.id === "explore") explorer(tree.hidden);
    else if (d.tab) selectTab(tabs.find(t => t.number === +d.tab));
    else if (button.id === "sheet-new") {
      addTab();
      stage(1);
      library = "elements";
      picks = null;
      render();
      cue("새 작업 탭", "왼쪽에서 증기터빈을 눌러 배치한 뒤, 카드를 더블클릭해 하위 시트로 들어가 보세요.");
    } else if (d.closeTab) {
      requestClose(+d.closeTab,event.detail === 0);
    } else if (button.id.startsWith("visit-")) {
      const dir = button.id.slice(6);
      travel(tab[dir].at(-1),dir);
    } else if (d.depth !== undefined) travel(path()[+d.depth]);
    else if (d.list) {
      library = d.list;
      picks = null;
      renderLibrary();
    } else if (button.id === "list-select") {
      picks = picks ? null : new Set();
      renderLibrary();
    } else if (button.id === "list-place") {
      for (const id of picks) place(p,id,true);
      picks = null;
      stage(2);
      render();
      cue("배치","고른 노드를 현재 시트에 놓았습니다.");
    } else if (d.group) {
      if (folded.has(d.group)) folded.delete(d.group);
      else folded.add(d.group);
      renderLibrary();
    } else if (d.add) {
      if (library === "elements" && (picks || event.ctrlKey)) {
        picks ??= new Set();
        if (picks.has(d.add)) picks.delete(d.add);
        else picks.add(d.add);
        renderLibrary();
        return;
      }
      place(p,d.add,event.altKey);
      stage(2);
      render();
      cue("배치", `${nodes[d.add].name} 선택 · ${visible(p).length}개 표시. 카드를 끌어 옮기거나 더블클릭해 하위 시트로 들어가세요.`);
    } else if (button.closest("[data-node]")) {
      pick(button.closest("[data-node]").dataset.node);
    } else if (d.zoom) zoom(d.zoom);
    else if (button.id === "unhide") {
      p.layout.hidden = [];
      render();
      cue("다시 표시", "숨긴 노드를 기존 위치에 표시합니다.");
    } else if (d.doc) documentView(d.doc);
    else if (d.rule) {
      const r = documentById(d.rule);
      if (![r.a,r.b].includes(p.selected)) p.selected = r.a;
      p.mark = p.mark === r.id ? null : r.id;
      render();
    }
  });

  board.addEventListener("dblclick", event => {
    const id = event.target.closest("[data-node]")?.dataset.node;
    if (id && !panel) travel(child(id));
  });
  board.addEventListener("wheel", event => {
    if (panel) return;
    event.preventDefault();
    stop();
    if (trail.contains(event.target) && trail.scrollWidth > trail.clientWidth) {
      trail.scrollLeft += event.deltaX || event.deltaY;
      return;
    }
    zoom(event.deltaY > 0 ? "out" : "in");
  }, {passive:false});
  const world = $("#rg-world");
  world.onpointerdown = event => {
    if (event.button || panel || event.target.closest("[data-rule]")) return;
    stop();
    const id = event.target.closest("[data-node]")?.dataset.node;
    const p = tab.page;
    const [a,b] = id ? p.layout.points[id] : [p.dx,p.dy];
    drag = {id,a,b,x:event.clientX,y:event.clientY,active:false};
  };
  world.onpointermove = event => {
    if (!drag || !event.buttons) return;
    const {id,a,b,x,y} = drag;
    const dx = event.clientX-x, dy = event.clientY-y;
    if (!drag.active) {
      if (Math.hypot(dx,dy) < 5) return;
      drag.active = true;
      world.setPointerCapture(event.pointerId);
      if (id) pick(id);
    }
    const p = tab.page, {w,h,scale} = view();
    const u = a + dx/w/scale, v = b + dy/h/scale;
    if (id) p.layout.points[id] = [clamp(u,.12,.88),clamp(v,.1,.9)];
    else [p.dx,p.dy] = [u,v];
    geometry();
  };
  world.onpointerup = () => {
    if (drag?.active) cue("작업 중", drag.id ? `${nodes[drag.id].name}의 위치를 바꿨습니다. 탭을 바꿔 배치를 비교하세요.` : "현재 시트의 화면 중심을 옮겼습니다.");
    drag = null;
  };
  world.onpointercancel = world.onlostpointercapture = () => { drag = null; };
  // Match the physical key as well as the character reported by the Korean IME.
  const canvasKeys={
    S:()=>$("#save").click(),
    "Shift+S":()=>{ stop();saveCurrent({copy:true}); },
    T:()=>$("#sheet-new").click(),
    W:()=>requestClose(tab.number,true),
    ...Object.fromEntries(Array.from({length:8},(_,i)=>[i+1,()=>selectTab(tabs[i])])),
    9:()=>selectTab(tabs.at(-1)),
    "Shift+E":()=>$("#explore").click(),
  };
  document.addEventListener("keydown",event=>{
    if (!event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
    const letter=/^Key[A-Z]$/.test(event.code) ? event.code.slice(3) : event.key.toUpperCase();
    const run=canvasKeys[(event.shiftKey ? "Shift+" : "")+letter];
    if (!run) return;
    event.preventDefault();
    if (event.repeat || event.isComposing || event.keyCode===229 || panel || drag || tree.drag ||
        tree.edit || !tree.menu.hidden || !$("#review").hidden || $("dialog[open]") ||
        event.target.closest("input,textarea,select,[contenteditable=true]")) return;
    run();
  },true);
  document.onkeydown = event => {
    if (event.isComposing || event.keyCode===229 || $("dialog[open]")) return;
    if (event.key === "Escape") {
      stop();
      if (panel) dismiss();
      else if (!$("#review").hidden) review(false);
      else if (!$("#explorer").hidden) $("#hide-explorer").click();
      else if (picks) { picks = null; renderLibrary(); }
      return;
    }
    if (panel || event.target.closest("input,textarea,select")) return;
    if (event.ctrlKey && !event.altKey && !event.metaKey && !drag) {
      const key=event.key.toLowerCase();
      if (key==="z" || (key==="y" && !event.shiftKey)) {
        event.preventDefault();
        if (!event.repeat) tree.history.apply(key==="y" || event.shiftKey);
        return;
      }
    }
    if (event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey &&
        ["b","d"].includes(event.key.toLowerCase())) {
      event.preventDefault();
      if (event.repeat || drag || tree.drag || !tree.menu.hidden || !$("#review").hidden) return;
      if (event.key.toLowerCase()==="b") return toggleLibrary();
      const id = tab.page.mark || tab.page.selected;
      if (!id) return;
      if (pinned.has(id)) pinned.delete(id);
      else pinned.add(id);
      renderLibrary();
    } else if (event.altKey && ["ArrowLeft","ArrowRight"].includes(event.key)) {
      event.preventDefault();
      $("#visit-" + (event.key === "ArrowLeft" ? "back" : "forward")).click();
    } else if (event.ctrlKey && event.key === "Tab") {
      event.preventDefault();
      selectTab(tabs[(tabs.indexOf(tab)+(event.shiftKey ? -1 : 1)+tabs.length)%tabs.length]);
    } else if (["Backspace","Delete"].includes(event.key) && (event.target === board || world.contains(event.target))) {
      event.preventDefault();
      hide();
    }
  };
  function loadScene() {
    stop();
    const code = location.hash.slice(1);
    comparisons(/^[12][AB]$/.test(code));
    if (!$("#questions").hidden) compare(code);
    else if (!code || code==="test") testScene();
    else if (["demo","organize","drag","folder","order","end","list"].includes(code)) play(code);
    else if (code==="gap") scene(9,true);
    else {
      scene(code==="keys" ? 7 : /^[1-9]$/.test(code) ? Number(code) : 6);
      if (code==="keys") {
        cue("캔버스 단축키","Ctrl+S 저장 · Ctrl+Shift+S 다른 이름으로 저장 · Ctrl+T 새 탭 · Ctrl+W 닫기 · Ctrl+1~8 탭 이동 · Ctrl+9 마지막 탭 · Ctrl+Shift+E 탐색기",
          "다른 이름으로 저장",()=>saveCurrent({copy:true}));
      }
      if (code==="files") {
        const folder=tree.find("archive");
        movePair(folder);
        viewFiles(folder);
      }
    }
  }
  window.addEventListener("hashchange",loadScene);
  loadScene();
  new ResizeObserver(() => { geometry(); }).observe(board);
  document.fonts.ready.then(geometry);
})();
