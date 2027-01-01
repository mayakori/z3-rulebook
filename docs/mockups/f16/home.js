// A small, selectable projection of the existing workspace, restricted to opening documents.
function home() {
  const selected = docs[node], [def, ...rest] = attached(node);
  const warn = !resultState();
  const row = id => {
    const bad = warn && id === "c";
    return `<div class="rg-rule-pair">
      <button class="rg-rule ${bad ? "rg-bad" : ""}" data-rule="${id}" aria-pressed="${rule === id}" style="--rg-state:var(--${bad ? "hot" : "soft"})">
        <span class="rg-rule-line">${ic(bad ? "warn" : "page")}${docs[id].name}${badge(id)}</span>
        <span class="rg-rule-caption">${problem(id) || claim(id)}</span>
        ${bad ? `<span class="rg-rule-readout bad">${issue.message}</span>` : ""}
      </button>
      <button data-new="${id}" class="rg-open-doc" title="새 상세 창에서 열기" aria-label="${docs[id].name} 상세 창 열기">${ic("pop")}</button>
    </div>`;
  };
  return `<section class="rg-window home">
    <header class="main-head">${ic("graph")}<b>발전 설비</b>
      ${warn ? `<button class="bad" data-new="c">${ic("warn")}제약 위반 1 · 출력 상한 ${ic("pop")}</button>` : `<span class="warn">${resultState()}</span>`}
    </header>
    <section class="rg-main">
      <nav class="rg-library" aria-label="노드 리스트">
        <div class="tabs">${["요소","즐겨찾기","최근 방문"].map((name,i) =>
          `<button data-tab="${i}" aria-pressed="${tab === i}">${name}</button>`).join("")}</div>
        <div id="rg-lib">${library()}</div>
      </nav>
      <section class="rg-scene"><div class="rg-board" aria-label="노드 뷰"></div></section>
      <aside class="rg-side" aria-label="설명 패널">
        <section class="rg-section rg-identity">
          <div class="rg-aside-heading">${art(node)}<div class="rg-grow"><h2>${selected.name}</h2>
            <div class="rg-kicker">${selected.category} · ${selected.value}</div></div>
            <button data-new="${node}" class="rg-open-doc node-open">설명 ${ic("pop")}</button></div>
          <div class="node-intro"><p class="rg-rule-caption">${selected.blocks[11]}</p></div>
          ${row(def)}
        </section>
        <div class="rg-rule-heading"><h3>관련 명제 <span class="rg-tally">${rest.length}</span></h3><small>↗ 상세 창</small></div>
        <div class="rg-rules">${rest.map(row).join("")}</div>
      </aside>
    </section>
  </section>`;
}
function library() {
  if (tab === 0) return `<h2>${ic("layers")}요소 <span class="rg-tally">5</span></h2>` +
    [["설비","t","o"],["자원","s","f"],["강화","u"]].map(([name,...ids]) => {
      const expanded = !folded.has(name);
      return `<section class="rg-group"><h3><button class="rg-folder" data-folder="${name}" aria-expanded="${expanded}">${ic("right")}${name}<span class="rg-qty">${ids.length}</span></button></h3>
        ${expanded ? ids.map(id => `<div class="rg-lib-row ${id === node ? "is-active" : ""}">
          <button class="rg-lib-item" data-node="${id}">${art(id)}${docs[id].name}
          ${!resultState() && docs.c.nodes.includes(id) ? `<span class="flag bad">${ic("warn")}</span>` : ""}</button></div>`).join("") : ""}</section>`;
    }).join("");
  const rows = tab === 1 ? pins : recent;
  return `<h2>${tab === 1 ? "즐겨찾기" : "최근 방문"} <span class="rg-tally">${rows.length}</span></h2>` +
    (rows.map(({id, point, time}, index) => {
      const status = problem(id) || (lost(point) ? "위치 유실" : "");
      const note = status || (point ? positionText(id, point) : "");
      return `<div class="rg-lib-row memory">
        <button class="rg-lib-item" ${tab === 1 ? `data-pin="${index}"` : `data-new="${id}"`} title="${docs[id].name} · ${note || time || file(id)}">
          ${docs[id].art ? art(id) : ic("page")}<span>${docs[id].name}${note ? `<small class="${status ? "warn" : ""}">${esc(note)}</small>` : ""}</span>
        </button>
        ${time ? `<time>${time}</time><button data-forget="${index}" aria-label="${docs[id].name} 방문 기록 삭제">${ic("close")}</button>` : ""}
      </div>`;
    }).join("") || '<p class="hint">아직 기록이 없습니다.</p>');
}

function graph(board) {
  const w = board.clientWidth, h = board.clientHeight;
  if (!w || !h) return;
  const z = Math.min(1, w / 612, h / 410);
  const spots = { t:[-92,0], o:[201,0], s:[-210,-154], u:[-210,154], f:[201,-154] };
  const point = id => [w/2 + spots[id][0]*z, h/2 + spots[id][1]*z];
  let lines = "", marks = "";
  for (const id of ["c","b","m","d"]) {
    const horizontal = id === "c", bad = horizontal && !resultState();
    const [a,b] = docs[id].nodes;
    let [x,y] = point(a), [r,s] = point(b);
    if (horizontal) { x += 77*z; r -= 77*z; }
    else { const sign = Math.sign(s-y); y += sign*29*z; s -= sign*29*z; }
    const mid = (y+s)/2, paint = bad ? "hot" : rule === id ? "main" : "edge";
    lines += `<path stroke="var(--${paint})" stroke-width="${rule === id ? 2.6 : 1.6}" d="M${x} ${y}C${x} ${mid} ${r} ${mid} ${r} ${s}" marker-end="url(#end-${paint})"/>`;
    marks += `<button class="rg-mark ${bad ? "rg-err" : ""}" data-rule="${id}" aria-pressed="${rule === id}"
      style="left:${(x+r)/2}px;top:${mid}px;transform:translate(-50%,-50%) scale(${z})">${bad ? ic("warn") : ""}${problem(id) || (source === "rule" && id === "c" ? "대당 +8 kW 이내" : docs[id].label)}</button>`;
  }
  const arrows = ["main","hot","edge"].map(tone =>
    `<marker id="end-${tone}" viewBox="0 0 8 8" markerWidth="5" markerHeight="5" refX="8" refY="4" orient="auto"><path fill="var(--${tone})" d="M0 0L8 4 0 8Z"/></marker>`).join("");
  board.innerHTML = `<svg id="rg-wires" fill="none"><defs>${arrows}</defs>${lines}</svg>${marks}` +
    Object.keys(spots).map(id => {
      const [x,y] = point(id);
      return `<div class="rg-vertex ${node === id ? "rg-active" : ""}" style="left:${x}px;top:${y}px;--rg-z:${z}">
        <button class="rg-node" data-node="${id}">${art(id)}<span class="rg-nodecopy">
          <span class="rg-node-name">${docs[id].name}</span><span class="rg-node-data">${docs[id].value}</span></span></button></div>`;
    }).join("");
}
