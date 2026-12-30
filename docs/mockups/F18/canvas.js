(() => {
  "use strict";
  const {ic, nodes, rules, issue} = example;
  const $ = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const board = $("#rg-board");
  const trail = $("#sheet-path");
  const narrow = () => $("#rg-workbench").clientWidth <= 715;
  const escape = value => value.replaceAll("&","&amp;").replaceAll("<","&lt;")
    .replaceAll(">","&gt;").replaceAll('"',"&quot;");
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
  const related = id => rules.filter(r => r.a === id || r.b === id);
  const art = id => `<svg class="rg-art" aria-hidden="true"><use href="#rg-${nodes[id].art}"/></svg>`;
  const point = {o:[.20,.54], t:[.67,.45], s:[.77,.14], u:[.78,.79], f:[.18,.84]};
  const compareName = "출력 비교";
  const folderName = "밸런스";
  const choices = {1:"A", 2:"A"};
  let tabs, tab, sequence, folders, library, recent, folded, selectedFolder, selectedCanvas;
  let panel, anchor, follow, timer, drag;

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
  const included = () => choices[1] === "A" ? [tab.page] : path();

  // Only visual state and document IDs enter the named snapshot. Working layouts
  // may be linked for trial 2B, but neither trial mutates the saved snapshot.
  function saveCanvas(folder, name) {
    const pages = included();
    const saved = pages.map(({center, layout, selected, mark, zoom, dx, dy}, i) => ({
      center:i === 0 ? null : center, layout:structuredClone(layout), selected, mark, zoom, dx, dy,
    }));
    const record = {name, saved};
    folder.items.push(record);
    // A fresh name starts its own layout, even if the source came from a linked pair.
    if (tab.canvas && choices[2] === "B") {
      for (const page of pages) page.layout = structuredClone(page.layout);
    }
    tab.canvas = record;
    tab.source = true;
    tab.savedPages = pages;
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
    if (narrow()) explorer(false);
  }
  function openSaved(folder, record) {
    selectedFolder = folder;
    openCanvas(record);
    stage(5);
    render();
    showRange(record);
  }
  function showRange(record, label = "다시 열기") {
    const count = record.saved.length;
    if (count > 1) {
      cue(label, `${pathText()} · 시트 ${count}장을 복원했습니다. ‘노드 뷰’를 누르면 상위 배치가 보입니다.`,
        "상위 배치 보기", () => travel(path()[0]));
    } else {
      const origin = tabs.find(t => t.canvas === record && t.source);
      cue(label, "저장한 시트 한 장이 새 탭의 기본 시트가 됩니다. 이전 탭의 방문 기록은 가져오지 않습니다.",
        origin ? "처음 작업한 탭 보기" : "", () => selectTab(origin));
    }
  }
  function selectTab(target) {
    if (!target) return;
    tab = target;
    render();
    cue("탭 " + tab.number, `${pathText()} · 표시 ${visible(tab.page).length}개 · 그래프 배율 ${tab.page.zoom}% · 뒤로 ${tab.back.length}단계`);
  }
  function explorer(open) {
    $("#explorer").hidden = !open;
    $("#explore").setAttribute("aria-expanded",open);
  }
  function cue(label, summary, action, run) {
    $("#focus-label").textContent = label;
    $("#outcome").textContent = summary;
    $("#follow").hidden = !action;
    $("#follow").textContent = action || "";
    follow = run;
  }
  function dismiss(restore = true) {
    $("#editor").hidden = $("#detail").hidden = true;
    panel = null;
    if (restore && anchor?.isConnected) anchor.focus({preventScroll:true});
    anchor = null;
  }
  function edit(kind, focus = true) {
    panel = kind;
    const folder = kind === "folder";
    anchor = document.activeElement;
    const input = $("#name");
    $("#editor-title").textContent = folder ? "새 캔버스 폴더" : "캔버스 저장";
    $("#name-label").textContent = folder ? "폴더 이름" : "캔버스 이름";
    $("#choose-folder").hidden = folder;
    $("#folder").replaceChildren(...folders.map((f,i) => new Option(f.name, i, false, f === selectedFolder)));
    input.value = folder || selectedFolder.items.some(r => r.name === compareName) ? "" : compareName;
    input.placeholder = folder ? "예시  효율 검토" : "예시  출력 비교";
    const pages = included();
    $("#inclusion").textContent = folder ? "현재 데이터 폴더에서 개인 캔버스를 정리합니다."
      : `시험 1${choices[1]} · ${choices[1]==="A" ? "현재 시트만" : "기본 시트부터 현재까지"} · 시트 ${pages.length}장\n${pages.map(title).join(" › ")}\n원본과 검증 결과는 포함하지 않습니다.`;
    $("#confirm").textContent = folder ? "만들기" : "저장";
    $("#validation").textContent = "";
    $("#editor").hidden = false;
    if (focus) input.select();
  }
  $("#save-form").onsubmit = event => {
    event.preventDefault();
    const name = $("#name").value.trim();
    const folder = folders[Number($("#folder").value)];
    const list = panel === "folder" ? folders : folder.items;
    if (!name || list.some(entry => entry.name === name)) {
      $("#validation").textContent = name ? "시연에서는 새 이름을 입력해 주세요." : "이름을 입력해 주세요.";
      $("#name").focus();
      return;
    }
    if (panel === "folder") {
      selectedFolder = {name, open:true, items:[]};
      folders.push(selectedFolder);
      selectedCanvas = null;
      cue("폴더 만들기", `‘${name}’에 캔버스를 저장할 수 있습니다. 즐겨찾기와 게임 데이터는 그대로입니다.`);
    } else {
      saveCanvas(folder, name);
      stage(4);
      findCue();
    }
    dismiss(false);
    explorer(true);
    render();
    $("#tree .is-active button, #tree [aria-current=true]")?.focus({preventScroll:true});
  };
  function findCue() {
    const folder = selectedFolder, record = selectedCanvas;
    cue("폴더에서 찾기", `왼쪽 캔버스 탐색기에서 ‘${folder.name} › ${record.name}’를 누르면 저장한 배치가 새 탭에 열립니다.`,
      "새 탭에서 열기", () => openSaved(folder, record));
  }
  function documentView(id) {
    const r = rules.find(rule => rule.id === id);
    const item = r || nodes[id];
    recent = [id, ...recent.filter(key => key !== id)];
    anchor = document.activeElement;
    panel = "detail";
    $("#document-title").textContent = item.name + " · 세부 문서 예시";
    $("#paper").innerHTML = `<p>${r ? r.body : item.definition}</p>` +
      (id === "c" ? `<strong>${issue.message}</strong><p>${issue.evidence}</p>
        <p>석유 공급망에 투자할 이유를 남기기 위해 두 발전 방식의 출력 차이를 제한합니다.</p>` : "");
    $("#detail").hidden = false;
    $("#detail button").focus();
    renderLibrary();
  }

  function renderTabs() {
    $("#sheet-tabs").innerHTML = tabs.map(t => {
      const name = escape(t.canvas?.name || "새 캔버스");
      return `<div class="canvas-tab" role="presentation">
        <button role="tab" data-tab="${t.number}" aria-selected="${tab === t}" title="탭 ${t.number} · ${name}">
          <b>${t.number}</b><span>${name}</span></button>
        <button data-close-tab="${t.number}" aria-label="탭 ${t.number} · ${name} 닫기"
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
    $("#tree").innerHTML = folders.map((folder,i) => {
      const rows = folder.items.map((item,j) => `
        <div class="rg-lib-row ${item===selectedCanvas ? "is-active" : ""}">
          <button class="rg-lib-item" data-folder="${i}" data-open="${j}" title="${escape(item.name)} · 시트 ${item.saved.length}개 · 새 탭에서 열기">
            ${ic("graph")}<span>${escape(item.name)}</span><b class="rg-tally">${item.saved.length}장</b></button>
        </div>`).join("");
      return section(folder.name, folder.items.length, folder.open,
        `data-branch="${i}" aria-current="${folder===selectedFolder}"`, rows, ic("folderOpen"));
    }).join("");
    const current = $("#tree .is-active") || $("#tree [aria-current=true]");
    const tree = $("#tree");
    if (current?.offsetHeight) {
      const row = current.getBoundingClientRect(), area = tree.getBoundingClientRect();
      if (row.bottom > area.bottom) tree.scrollTop += row.bottom - area.bottom;
      if (row.top < area.top) tree.scrollTop -= area.top - row.top;
    }
  }
  function renderLibrary() {
    for (const b of all("[data-list]")) b.setAttribute("aria-selected", b.dataset.list === library);
    const row = id => `<div class="rg-lib-row ${tab.page.selected === id ? "is-active" : ""}">
      <button class="rg-lib-item" data-add="${id}" aria-label="${nodes[id].name}" title="${nodes[id].name}">
        ${art(id)}<span class="rg-railword">${nodes[id].name}</span></button></div>`;
    const link = id => {
      const label = (rules.find(r => r.id===id) || nodes[id]).name;
      return `<div class="rg-lib-row"><button class="rg-lib-item" data-doc="${id}" title="${label}">${ic("link")}<span class="rg-railword">${label}</span></button></div>`;
    };
    const group = (name, ids) => section(name,ids.length,!folded.has(name),`data-group="${name}"`,
      ids.map(id => nodes[id] ? row(id) : link(id)).join(""));
    if (library === "elements") $("#rg-lib").innerHTML = group("설비",["t","o"]) + group("자원",["s","f"]) + group("강화",["u"]);
    if (library === "favorites") $("#rg-lib").innerHTML = group("고정",["t","c"]);
    if (library === "recent") $("#rg-lib").innerHTML = recent.map(link).join("") ||
      '<p class="quiet">직접 연 세부 문서가 여기에 표시됩니다.</p>';
  }
  function renderSide() {
    const {selected,mark} = tab.page, n = nodes[selected];
    if (!n) {
      $("#rg-inspect").innerHTML = '<p class="quiet">노드를 선택하면 정의와 관련 명제가 보입니다.</p>';
      return;
    }
    const list = related(selected);
    $("#rg-inspect").innerHTML = `
      <section class="rg-section rg-rule-pair rg-identity">
        <div class="rg-aside-heading">
          <span class="rg-avatar" style="--rg-hue:var(--${n.hue})">${ic(n.glyph)}</span>
          <div class="rg-grow"><div class="rg-kicker">${n.kind}</div><h2>${n.name}</h2></div>
        </div>
        <div class="rg-rule rg-definition"><span class="rg-rule-caption">${n.definition}</span></div>
        <button class="rg-open-doc" data-doc="${selected}">정의${ic("pop")}</button>
      </section>
      <section class="rg-rule-section">
        <div class="rg-between rg-rule-heading"><h3>관련 명제 <span class="rg-tally">${list.length}</span></h3></div>
        <div class="rg-rules">${list.map(r => {
          const bad = r.id === "c", boost = r.id === "b";
          const color = bad ? "hot" : boost ? "lilac" : "teal";
          return `<div class="rg-rule-pair">
            <button class="rg-rule ${bad ? "rg-bad" : ""}" data-rule="${r.id}" aria-pressed="${r.id===mark}" style="--rg-state:var(--${color})">
              <span class="rg-rule-line">${ic(bad ? "warn" : boost ? "bolt" : "check")}${r.name}
              ${bad ? '<span class="rg-pill rg-fail">위반</span>' : ""}</span>
              <span class="rg-rule-caption">${r.body}</span>
              ${bad ? '<span class="rg-rule-readout">130 kW &gt; 125 kW　·　5 kW 초과</span>' : ""}</button>
            <button class="rg-open-doc" data-doc="${r.id}" aria-label="${r.name} 근거 보기">${ic("pop")}</button>
          </div>`;
        }).join("")}</div>
      </section>`;
  }

  // Fractional coordinates belong to the example, independent of browser size.
  function view() {
    const p = tab.page, w = board.clientWidth, h = board.clientHeight - 25;
    const scale = p.zoom/100;
    const z = scale * Math.min(1, w/382, h/305);
    return {w,h,z,scale};
  }
  function renderBoard() {
    const p = tab.page, ids = visible(p);
    $("#rg-empty").hidden = !!ids.length;
    $(".rg-ratio").textContent = p.zoom+"%";
    $("#rg-vertices").innerHTML = ids.map(id => {
      const n = nodes[id], active = p.selected === id;
      return `<div data-node="${id}" class="rg-vertex ${active ? "rg-active" : ""} ${id==="u" ? "rg-boost" : ""}">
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
      element.querySelectorAll(".rg-port").forEach(port => port.remove());
      vertices[id] = {x,y,element,rx:element.offsetWidth*z/2,ry:element.offsetHeight*z/2};
    }
    function port(node, dx, dy, color) {
      node.element.insertAdjacentHTML("beforeend",`<span class="rg-port"
        style="--rg-port:var(--${color});left:${50+dx*50}%;top:${50+dy*50}%"></span>`);
      return [node.x + node.rx*dx, node.y + node.ry*dy];
    }
    for (const r of rules) {
      const a = vertices[r.a], b = vertices[r.b];
      if (!a || !b) continue;
      const bad = r.id === "c", boost = r.id === "b", color = bad ? "hot" : boost ? "lilac" : "edge";
      const along = Math.abs(a.x-b.x) > Math.abs(a.y-b.y)*1.35;
      const dx = along ? Math.sign(b.x-a.x) : 0, dy = along ? 0 : Math.sign(b.y-a.y);
      const [x,y] = port(a,dx,dy,color), [u,v] = port(b,-dx,-dy,color);
      const midX = (x+u)/2, midY = (y+v)/2;
      const width = p.mark === r.id ? 3 : 1.6;
      const route = along ? `${midX} ${y} ${midX} ${v}` : `${x} ${midY} ${u} ${midY}`;
      arrows.push(`<path d="M${x} ${y}C${route} ${u} ${v}" stroke="var(--${color})" fill="none" stroke-width="${width}"
        stroke-dasharray="${bad||boost ? "5 4" : "none"}" stroke-linecap="round"/>
        <path d="M0 0L-7 -3V3Z" fill="var(--${color})" transform="translate(${u-dx*4} ${v-dy*4}) rotate(${Math.atan2(dy,dx)*180/Math.PI})"/>`);
      const small = w < 490 && bad;
      labels.push(`<button class="rg-mark ${bad ? "rg-err" : boost ? "rg-fx" : ""}" data-rule="${r.id}" title="${r.name} · ${r.label}"
        aria-pressed="${r.id===p.mark}" style="left:${midX}px;top:${midY}px;transform:translate(-50%,-50%) scale(${Math.min(1,z)})">
        ${bad ? ic("warn") : ""}${small ? "+5 kW" : r.label}</button>`);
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
    dismiss(false);
    $(".rg-main").classList.remove("rg-show");
    tabs = [];
    sequence = 0;
    library = "elements";
    recent = [];
    folded = new Set();
    folders = [folderName,"공급 조건"].map(name => ({name, items:[], open:true}));
    addTab();
    place(tab.page,"o",true);
    place(tab.page,"f",true);
    tab.page.layout.points = {o:[.58,.36], f:[.36,.67]};
    saveCanvas(folders[1], "연료 공급");
    selectedFolder = folders[0];
    selectedCanvas = null;
    addTab();
    explorer(!narrow());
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
        "캔버스 저장", () => {stage(3); edit("canvas");});
    } else if (number === 3) {
      cue("저장 범위 시험", "‘출력 비교’라는 이름으로 밸런스 폴더에 저장합니다. 원본과 검증 결과는 데이터 폴더에서 읽습니다.");
      edit("canvas",false);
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
      showRange(record, choice + " 시험 · " + record.saved.length + "장");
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
      cue(`${choice} 시험 · 탭 ${tab.number}`,
        `탭 2에서 석유 발전기를 위로 옮겼습니다. 탭 1은 왼쪽 ${where} · 100%, 탭 2는 왼쪽 위 · 90%입니다.`,
        `탭 ${other.number} 보기`, () => check(other));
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
    if (!button || button.disabled) return;
    if (button.id === "play") {
      if (timer) stop();
      else play();
      return;
    }
    stop();
    const d = button.dataset;
    const p = tab.page;
    if (button.id === "theme") {
      const html = document.documentElement;
      const dark = html.style.colorScheme ? html.style.colorScheme==="dark" : matchMedia("(prefers-color-scheme: dark)").matches;
      html.style.colorScheme = dark ? "light" : "dark";
    } else if (button.id === "reset") {
      choices[1] = choices[2] = "A";
      $("#rg-input").value = "";
      scene(4);
    } else if (d.step) scene(+d.step);
    else if (d.choice) compare(d.choice);
    else if ("dismiss" in d) {
      dismiss();
      cue("작업 탭", `${pathText()} · 저장한 캔버스 ${folders.reduce((n,f) => n+f.items.length,0)}개`);
    } else if (panel) {
      if (!button.closest(".floating")) dismiss();
    } else if (button.id === "follow") follow?.();
    else if (button.id === "save") {
      stage(3);
      edit("canvas");
      cue("저장 범위 시험", "이름과 폴더를 정하면 왼쪽 캔버스 탐색기에 한 건이 생깁니다.");
    } else if (button.id === "add-folder") edit("folder");
    else if (button.id === "explore" || button.id === "hide-explorer") {
      explorer($("#explorer").hidden);
      renderTree();
    } else if (d.branch !== undefined) {
      selectedFolder = folders[+d.branch];
      selectedFolder.open = !selectedFolder.open;
      renderTree();
    } else if (d.open !== undefined) {
      const folder = folders[+d.folder];
      openSaved(folder, folder.items[+d.open]);
    } else if (d.tab) selectTab(tabs.find(t => t.number === +d.tab));
    else if (button.id === "sheet-new") {
      addTab();
      stage(1);
      library = "elements";
      if (narrow()) explorer(false);
      render();
      cue("새 작업 탭", "왼쪽에서 증기터빈을 눌러 배치한 뒤, 카드를 더블클릭해 하위 시트로 들어가 보세요.");
    } else if (d.closeTab && tabs.length > 1) {
      const index = tabs.findIndex(t => t.number === +d.closeTab);
      if (index < 0) return;
      const [closed] = tabs.splice(index,1);
      selectTab(closed === tab ? tabs[Math.min(index,tabs.length-1)] : tab);
      if (event.detail === 0) $("#sheet-tabs [aria-selected=true]").focus({preventScroll:true});
    } else if (button.id.startsWith("visit-")) {
      const dir = button.id.slice(6);
      travel(tab[dir].at(-1),dir);
    } else if (d.depth !== undefined) travel(path()[+d.depth]);
    else if (d.list) {
      library = d.list;
      renderLibrary();
    } else if (d.group) {
      if (folded.has(d.group)) folded.delete(d.group);
      else folded.add(d.group);
      renderLibrary();
    } else if (d.add) {
      place(p,d.add,event.altKey);
      if (narrow()) explorer(false);
      stage(2);
      render();
      cue("배치", `${nodes[d.add].name} 선택 · ${visible(p).length}개 표시. 카드를 끌어 옮기거나 더블클릭해 하위 시트로 들어가세요.`);
    } else if (button.closest("[data-node]")) {
      pick(button.closest("[data-node]").dataset.node);
    } else if (d.zoom) zoom(d.zoom);
    else if (button.id === "arrange") {
      for (const id of visible(p)) p.layout.points[id] = [...point[id]];
      zoom("fit");
    } else if (button.id === "unhide") {
      p.layout.hidden = [];
      render();
      cue("다시 표시", "숨긴 노드를 기존 위치에 표시합니다.");
    } else if (d.doc) documentView(d.doc);
    else if (d.rule) {
      const r = rules.find(r => r.id===d.rule);
      if (![r.a,r.b].includes(p.selected)) p.selected = r.a;
      p.mark = p.mark === r.id ? null : r.id;
      render();
    } else if (button.id === "inspect-toggle") $(".rg-main").classList.toggle("rg-show");
  });

  $(".rg-backdrop").onclick = () => $(".rg-main").classList.remove("rg-show");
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
    if (event.isComposing) return;
    if (event.key === "Escape") {
      stop();
      if (panel) dismiss();
      else if ($(".rg-main").classList.contains("rg-show")) $(".rg-main").classList.remove("rg-show");
      else explorer(false);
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
