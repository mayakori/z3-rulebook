(() => {
  "use strict";
  const {ic, nodes, rules, issue} = example;
  const $ = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const board = $("#rg-board");
  const trail = $("#sheet-path");
  const filter = $("#find");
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
  const choices = {1:"A", 2:"A"};
  let tabs, tab, sequence, folders, library, recent, folded, selectedFolder, selectedCanvas;
  let panel, anchor, follow, timer, drag, picks, pinned, sort;
  const resetSizes = installMockPanes($("#work"), () => !!panel);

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

  // Only visual state and document IDs enter the named snapshot. Working layouts
  // may be linked for trial 2B, but neither trial mutates the saved snapshot.
  function saveCanvas(folder, name, target = tab) {
    const pages = included(target);
    const record = {name, saved:structuredClone(snapshot(pages))};
    folder.items.push(record);
    // A fresh name starts its own layout, even if the source came from a linked pair.
    if (target.canvas && choices[2] === "B") {
      for (const page of pages) page.layout = structuredClone(page.layout);
    }
    target.canvas = record;
    target.source = true;
    target.savedPages = pages;
    folder.open = true;
    selectedFolder = folder;
    selectedCanvas = record;
    return record;
  }
  function openCanvas(record) {
    const live = choices[2] === "B" && tabs.find(t => t.canvas === record);
    let parent = null;
    for (const [index, saved] of record.saved.entries()) {
      const page = {...structuredClone(saved), parent};
      if (live) {
        page.layout = live.savedPages[index].layout;
        if (!visible(page).includes(page.selected)) page.selected = page.mark = null;
      }
      parent = page;
    }
    addTab(parent, record);
    tab.savedPages = path();
    selectedCanvas = record;
    explorer(false);
  }
  function openSaved(folder, record) {
    selectedFolder = folder;
    openCanvas(record);
    stage(5);
    render();
    showRange(record);
  }
  function showRange(record, label = "다시 열기") {
    if (record.saved.length > 1) {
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
    if (saved && JSON.stringify(snapshot(included(target))) === JSON.stringify(saved.saved)) {
      removeTab(target,keyboard);
      return;
    }
    const folder = [rootFolder,...folders].find(f => f.items.includes(saved)) || selectedFolder;
    const name = availableName(folder,saved?.name || "새 캔버스");
    pendingClose = {target,keyboard,folder,name};
    $("#unsaved-title").textContent = saved
      ? `‘${saved.name}’의 변경 사항을 저장할까요?` : "새 캔버스를 저장할까요?";
    $("#unsaved-message").textContent = `저장하면 탐색기에 ‘${savedPath(folder,{name})}’${saved ? " 사본을" : " 항목을"} 추가하고 탭을 닫습니다.`;
    confirmClose.showModal();
  }
  confirmClose.addEventListener("cancel", () => { pendingClose = null; });
  confirmClose.addEventListener("click", event => {
    event.stopPropagation();
    const answer = event.target.closest("[data-answer]")?.dataset.answer;
    if (!answer || !pendingClose) return;
    const {target,keyboard,folder,name} = pendingClose;
    pendingClose = null;
    confirmClose.close();
    if (answer === "cancel" || !tabs.includes(target)) return;
    const record = answer === "save" ? saveCanvas(folder,name,target) : null;
    removeTab(target,keyboard);
    if (record) nameSaved(folder,record);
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
    $(".rg-actions").hidden = open;
    $("#explorer").hidden = !open;
    $("#rg-inspect").hidden = open;
    $("#explore").setAttribute("aria-expanded",open);
    if (returnFocus && !open) $("#explore").focus({preventScroll:true});
    if (open) renderTree();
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
  const editing = installExplorerEditing(stop, treeAction);
  let rootFolder;
  const folderAt = index => +index === -1 ? rootFolder : folders[+index];
  const children = folder => folders.filter(f => f.parent === folder);
  const contents = folder => [...children(folder), ...folder.items];
  function availableName(folder, base) {
    const names = new Set(contents(folder).map(item => item.name));
    let name = base;
    for (let i = 2; names.has(name); i++) name = base+" ("+i+")";
    return name;
  }
  function reveal(folder) {
    for (let branch = folder; branch; branch = branch.parent) branch.open = true;
    explorer(true);
  }
  function savedPath(folder, record) {
    const parts = [record.name];
    for (let f = folder; f !== rootFolder; f = f.parent) parts.unshift(f.name);
    return parts.join(" › ");
  }
  function findCue() {
    const folder = selectedFolder, record = selectedCanvas;
    cue("폴더에서 찾기", `캔버스 탐색기에서 ‘${savedPath(folder,record)}’를 누르면 저장한 배치가 새 탭에 열립니다.`,
      "새 탭에서 열기", () => openSaved(folder, record));
  }
  function renameEntry(parent, entry) {
    const index = folders.indexOf(parent);
    const button = entry.saved
      ? $(`#tree [data-folder="${index}"][data-open="${parent.items.indexOf(entry)}"]`)
      : $(`#tree [data-branch="${folders.indexOf(entry)}"]`);
    editing.rename(button, entry, contents(parent), error => {
      // Keep the row under the pointer stable when blur confirms the name.
      for (const t of tabs.filter(t => t.canvas === entry)) {
        const label = $(`[data-tab="${t.number}"]`);
        label.title = entry.name;
        label.querySelector("span").textContent = entry.name;
        label.nextElementSibling.setAttribute("aria-label",entry.name+" 탭 닫기");
      }
      $("#status").textContent = error ? error+" 원래 이름을 유지합니다." : "";
      if (entry.saved) {
        stage(4);
        findCue();
      } else {
        cue("캔버스 폴더", `‘${entry.name}’에서 우클릭하면 새 캔버스와 하위 폴더를 만들 수 있습니다.`);
      }
    });
  }
  function saveCurrent(suggestion = tab.canvas?.name || "새 캔버스") {
    const folder = selectedFolder;
    const record = saveCanvas(folder,availableName(folder,suggestion));
    renderTabs();
    nameSaved(folder,record);
  }
  function nameSaved(folder, record) {
    stage(3);
    reveal(folder);
    cue("캔버스 저장", "탐색기에 추가했습니다. 이름을 입력하고 Enter를 누르세요.");
    renameEntry(folder,record);
  }
  function treeAction(action, row) {
    const data = row?.dataset;
    const folder = data?.branch !== undefined ? folderAt(data.branch)
      : data?.folder !== undefined ? folderAt(data.folder) : rootFolder;
    if (action === "folder") {
      const entry = {name:availableName(folder,"새 폴더"), items:[], parent:folder, open:true};
      folders.push(entry);
      selectedFolder = entry;
      selectedCanvas = null;
      reveal(entry);
      cue("새 폴더","탐색기에서 폴더 이름을 입력하세요.");
      renameEntry(folder,entry);
    } else if (action === "new") {
      addTab();
      selectedFolder = folder;
      picks = null;
      render();
      saveCurrent();
      cue("새 캔버스","빈 캔버스를 새 탭에 열었습니다. 탐색기에서 이름을 입력하세요.");
    } else if (action === "rename") {
      const record = data.open !== undefined ? folder.items[+data.open] : null;
      selectedCanvas = record;
      selectedFolder = folder;
      renderTree();
      cue("이름 바꾸기","Enter로 이름을 적용하거나 Esc로 기존 이름을 유지하세요.");
      renameEntry(record ? folder : folder.parent, record || folder);
    }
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
    $("#sheet-tabs").innerHTML = tabs.map(t => {
      const name = escape(t.canvas?.name || "새 캔버스");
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
  function section(name, size, open, data, rows, icon = "") {
    return `<section class="rg-group">
      <h3><button class="rg-folder" ${data} aria-expanded="${open}" title="${escape(name)}">
        ${ic("right")}${icon}<span>${escape(name)}</span><b class="rg-qty">${size}</b></button></h3>
      <div class="rg-entries" ${open ? "" : "hidden"}>${rows || '<span class="rg-folder-empty">저장한 캔버스 없음</span>'}</div>
    </section>`;
  }
  function renderTree() {
    function rowsIn(folder) {
      const i = folders.indexOf(folder);
      const groups = children(folder).map(child => section(
        child.name,contents(child).length,child.open,
        `data-branch="${folders.indexOf(child)}" aria-current="${child===selectedFolder && !selectedCanvas}"`,
        rowsIn(child),ic("folderOpen"))).join("");
      const rows = folder.items.map((item,j) => `
        <div class="rg-lib-row ${item===selectedCanvas ? "is-active" : ""}">
          <button class="rg-lib-item" data-folder="${i}" data-open="${j}" title="${escape(item.name)} · 새 탭에서 열기">
            ${ic("graph")}<span>${escape(item.name)}</span></button>
        </div>`).join("");
      return groups + rows;
    }
    $("#tree").innerHTML = rowsIn(rootFolder);
    const current = $("#tree .is-active") || $("#tree [aria-current=true]");
    const tree = $("#tree");
    if (current?.offsetHeight) {
      const row = current.getBoundingClientRect(), area = tree.getBoundingClientRect();
      if (row.bottom > area.bottom) tree.scrollTop += row.bottom - area.bottom;
      if (row.top < area.top) tree.scrollTop -= area.top - row.top;
    }
  }
  function star(id) {
    const action = pinned.has(id) ? "즐겨찾기 해제" : "즐겨찾기에 추가";
    return `<button class="pin-star" data-pin="${id}" aria-pressed="${pinned.has(id)}"
      aria-label="${documentById(id).name} ${action}" title="${action}">${ic("star")}</button>`;
  }
  function renderLibrary() {
    for (const b of all("[data-list]")) b.setAttribute("aria-selected", b.dataset.list === library);
    const selectMode = library === "elements" && !!picks;
    $(".filter").hidden = library !== "elements";
    $("#list-select").setAttribute("aria-pressed",selectMode);
    $("#list-select").textContent = selectMode ? "취소" : "선택";
    $("#list-place").hidden = !selectMode;
    $("#list-place").disabled = !picks?.size;
    $("#list-place").textContent = (picks?.size || 0) + "개 배치";
    $("#rg-lib").classList.toggle("is-picking",selectMode);
    const row = id => {
      const doc = documentById(id), node = !!nodes[id] && library !== "recent";
      const selected = selectMode ? picks.has(id) : tab.page.selected === id;
      const warn = ["t","o"].includes(id) && library === "elements";
      return `<div class="rg-lib-row ${selected ? "is-active" : ""} ${selectMode && selected ? "is-picked" : ""}">
        <button class="rg-lib-item" ${node ? "data-add" : "data-doc"}="${id}" aria-label="${doc.name}" title="${doc.name}">
          ${node ? art(id) : ic("page")}<span class="entry-name">${doc.name}</span>
          ${warn ? '<span class="flag bad" aria-label="문제 명제와 연결">'+ic("warn")+"</span>" : ""}
        </button>${library === "recent" ? "" : star(id)}</div>`;
    };
    const group = (name, ids) => section(name,ids.length,!folded.has(name),`data-group="${name}"`,ids.map(row).join(""));
    const items = $("#rg-lib");
    if (library === "elements") {
      const query = filter.value.trim().replaceAll(" ","");
      const groups = new Map();
      for (const [id,n] of Object.entries(nodes)) {
        if (!n.name.replaceAll(" ","").includes(query)) continue;
        if (!groups.has(n.kind)) groups.set(n.kind,[]);
        groups.get(n.kind).push(id);
      }
      items.innerHTML = [...groups.keys()].sort((a,b) => a.localeCompare(b,"ko"))
        .map(name => group(name,groups.get(name).sort((a,b) => nodes[a].name.localeCompare(nodes[b].name,"ko"))))
        .join("") || '<p class="hint">일치하는 노드가 없습니다.</p>';
    }
    if (library === "favorites") items.innerHTML = pinned.size ? group("고정",[...pinned]) :
      '<p class="hint">노드나 명제 옆의 별로 즐겨찾기에 추가하세요.</p>';
    if (library === "recent") items.innerHTML = recent.map(row).join("") ||
      '<p class="hint">직접 연 세부 문서가 여기에 표시됩니다.</p>';
  }
  filter.oninput = () => { stop(); renderLibrary(); };
  filter.onkeydown = event => {
    if (event.key === "Enter" && !event.isComposing) $("#rg-lib [data-add]")?.click();
  };
  function renderSide() {
    const {selected,mark} = tab.page, n = nodes[selected], side = $("#rg-inspect");
    if (side.dataset.selected !== (selected || "")) side.scrollTop = 0;
    side.dataset.selected = selected || "";
    if (!n) {
      side.innerHTML = '<div class="rg-aside-heading"><h2>설명 패널</h2></div><p class="hint">노드를 선택하면 정의와 관련 명제가 표시됩니다.</p>';
      return;
    }
    const placed = visible(tab.page);
    const obscured = r => r.b && (!placed.includes(r.a) || !placed.includes(r.b));
    const list = related(selected).sort((a,b) =>
      Number(obscured(a))-Number(obscured(b)) ||
      (sort==="status" && Number(b.id==="c")-Number(a.id==="c")) ||
      a.name.localeCompare(b.name,"ko"));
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
        ${star(r.id)}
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
          <select id="claim-sort" aria-label="관련 명제 정렬">
            <option value="status">상태순</option><option value="name">이름순</option>
            <option value="modified">최근 수정순</option><option value="created">추가순</option>
          </select>
        </div>
        <div class="rg-rules">${list.map(row).join("")}</div>
      </section>`;
    $("#claim-sort").value = sort;
    $("#claim-sort").onchange = event => {
      sort = event.target.value;
      renderSide();
      $("#claim-sort").focus();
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
    renderTree();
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
    pendingClose = null;
    if (confirmClose.open) confirmClose.close();
    editing.reset();
    dismiss(false);
    review(false);
    filter.value = "";
    picks = null;
    pinned = new Set(["t","c"]);
    sort = "status";
    $("#status").textContent = "";
    tabs = [];
    sequence = 0;
    library = "elements";
    recent = [];
    folded = new Set();
    rootFolder = {items:[], open:true};
    folders = [folderName,"공급 조건"].map(name => ({name, items:[], parent:rootFolder, open:true}));
    addTab();
    place(tab.page,"o",true);
    place(tab.page,"f",true);
    tab.page.layout.points = {o:[.58,.36], f:[.36,.67]};
    saveCanvas(folders[1], "연료 공급");
    selectedFolder = folders[0];
    selectedCanvas = null;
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
  function scene(number) {
    start();
    stage(number);
    if (number >= 2) prepare();
    if (number === 1) {
      cue("새 작업 탭", "＋로 빈 탭을 열었습니다. 왼쪽에서 증기터빈을 누르면 석유 발전기와 직접 이웃이 함께 놓입니다.",
        "예시 배치 보기", () => scene(2));
    } else if (number === 2) {
      cue("배치", "기본 시트에 두 설비를 놓고 증기터빈을 더블클릭했습니다. 하위 시트에는 증기터빈과 직접 이웃만 보입니다.",
        "캔버스 저장", () => saveCurrent(compareName));
    } else if (number === 3) {
      render();
      saveCurrent(compareName);
      return;
    } else {
      const record = saveCanvas(folders[0],compareName);
      if (number === 4) {
        explorer(true);
        findCue();
      } else {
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
    const record = selectedCanvas;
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
  function stop() {
    clearTimeout(timer);
    timer = null;
    $("#play").innerHTML = ic("play")+"전체 재생";
  }
  function play(index = 1) {
    scene(index);
    if (index === 5) return stop();
    $("#play").innerHTML = ic("stop")+"정지";
    timer = setTimeout(() => play(index+1), index === 1 ? 1700 : 2450);
  }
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
    if (button.id === "play") {
      if (timer) stop();
      else play();
      return;
    }
    stop();
    const d = button.dataset;
    const p = tab.page;
    if (button.id === "theme" || button.id === "theme-demo") {
      const html = document.documentElement;
      const dark = html.style.colorScheme ? html.style.colorScheme==="dark" : matchMedia("(prefers-color-scheme: dark)").matches;
      html.style.colorScheme = dark ? "light" : "dark";
    } else if (button.id === "reset") {
      choices[1] = choices[2] = "A";
      resetSizes();
      scene(4);
    } else if (button.id === "reset-sizes") {
      resetSizes();
      dismiss();
    } else if (d.step) scene(+d.step);
    else if (d.choice) compare(d.choice);
    else if ("dismiss" in d) {
      dismiss();
      cue("작업 탭", `${pathText()} · 저장한 캔버스 ${folders.reduce((n,f) => n+f.items.length,rootFolder.items.length)}개`);
    } else if (panel) {
      if (!button.closest(".floating")) dismiss();
    } else if (button.id === "follow") follow?.();
    else if (button.id === "issues") review($("#review").hidden);
    else if (button.id === "choose") showPanel("데이터 폴더", "<p>이 목업은 발전 설비 예시로 동작합니다. 실제 폴더나 원본 파일은 변경하지 않습니다.</p>");
    else if (button.id === "help") showPanel("캔버스 도움말", `<p>＋로 탭을 열고 노드를 배치하세요. 노드 카드를 더블클릭하면 하위 시트가 열립니다.</p>
      <p>탭의 ×를 누르거나 탭을 휠 클릭하면 닫힙니다. 저장하지 않은 작업은 닫기 전에 저장할 수 있습니다.</p>
      <p>${ic("save")} 저장을 누르면 탐색기에서 이름을 바로 바꿀 수 있습니다. 폴더나 빈 곳을 우클릭하면 새 캔버스와 새 폴더를 만듭니다.</p>
      <p>${ic("canvases")} 캔버스 탐색기를 열어 저장본을 찾습니다. 같은 아이콘을 다시 누르거나 Esc를 누르면 관련 명제로 돌아옵니다.</p>`);
    else if (button.id === "settings") showPanel("목업 설정", '<button id="theme-demo">밝은 화면과 어두운 화면 전환</button><button id="reset-sizes">패널 크기 초기화</button>');
    else if (button.id === "save") saveCurrent();
    else if (button.id === "add-folder") treeAction("folder");
    else if (button.id === "explore" || button.id === "hide-explorer") {
      explorer($("#explorer").hidden);
    } else if (d.branch !== undefined) {
      selectedFolder = folderAt(d.branch);
      selectedCanvas = null;
      selectedFolder.open = !selectedFolder.open;
      renderTree();
      $(`#tree [data-branch="${d.branch}"]`).focus({preventScroll:true});
    } else if (d.open !== undefined) {
      const folder = folderAt(d.folder);
      openSaved(folder, folder.items[+d.open]);
    } else if (d.tab) selectTab(tabs.find(t => t.number === +d.tab));
    else if (button.id === "sheet-new") {
      addTab();
      stage(1);
      library = "elements";
      explorer(false);
      picks = null;
      filter.value = "";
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
    } else if (d.pin) {
      if (pinned.has(d.pin)) pinned.delete(d.pin);
      else pinned.add(d.pin);
      $("#status").textContent = pinned.has(d.pin) ? "즐겨찾기 추가 1개" : "즐겨찾기 해제 1개";
      renderLibrary();
      renderSide();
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
  document.onkeydown = event => {
    if (event.isComposing || confirmClose.open) return;
    if (event.key === "Escape") {
      stop();
      if (panel) dismiss();
      else if (!$("#review").hidden) review(false);
      else if (!$("#explorer").hidden) $("#hide-explorer").click();
      else if (picks) { picks = null; renderLibrary(); }
      return;
    }
    if (panel || event.target.closest("input,textarea,select")) return;
    if (event.altKey && ["ArrowLeft","ArrowRight"].includes(event.key)) {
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
    if (/^[12][AB]$/.test(code)) compare(code);
    else scene(/^[1-5]$/.test(code) ? Number(code) : 4);
  }
  window.addEventListener("hashchange",loadScene);
  loadScene();
  new ResizeObserver(() => { geometry(); }).observe(board);
  document.fonts.ready.then(geometry);
})();
