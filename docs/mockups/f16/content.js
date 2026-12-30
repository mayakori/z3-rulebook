// The fixtures are local. A trial only changes how the current snapshot is read.
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const art = id => `<svg class="rg-art" aria-hidden="true"><use href="#rg-${docs[id].art}"/></svg>`;
const kind = id => docs[id].kind.replace("명제", " 명제").replace("세부문서", "세부 문서");
const file = id => id === "c" && source === "moved" ? "조정안/발전 한도.md" : docs[id].file;
const claim = id => id === "c" && source === "rule" ? docs.c.text.replace("5 kW", "8 kW") : docs[id].text;
const attached = node => ["def-" + node, "c", "b", "m", "d"].filter(id => docs[id].nodes.includes(node));
const label = (icon, text) => `<h2>${ic(icon)}${text}</h2>`;
const press = (act, icon, name, attrs = "") =>
  `<button data-act="${act}" title="${name}" aria-label="${name}" ${attrs}>${ic(icon)}</button>`;

function problem(id) {
  if (id === "c" && source === "gone") return "삭제됨";
  if (id !== "simulation") return "";
  return { missing: "삭제됨", duplicate: "ID 중복", offline: "읽기 실패" }[source] || "";
}
function why(id) {
  const detail = {
    "삭제됨": "다시 열려면 같은 ID의 원본이 필요합니다.",
    "ID 중복": "자료와 사본 폴더에 같은 ID가 있습니다. 연결을 보류했습니다.",
    "읽기 실패": "일시적으로 읽을 수 없습니다. 잠시 후 다시 시도하세요.",
  };
  return `${file(id)} · ${id} · ${problem(id)}　${detail[problem(id)]}`;
}
function resultState() {
  return ({
    rule: "원본 변경 · 재검증 필요", gone: "원본 변경 · 재검증 필요",
    none: "결과 없음", pending: "결과 갱신 대기", unknown: "미판정",
  })[source] || "";
}
function badge(id, inTitle = false) {
  if (!docs[id].nodes || problem(id)) return "";
  const state = resultState();
  if (state && (source !== "unknown" || id === "c")) return `<span class="badge warn" title="${state}">${state}</span>`;
  if (id === "c") return inTitle
    ? `<span class="badge bad" role="img" aria-label="위반" title="위반">${ic("warn")}</span>`
    : '<span class="badge bad">위반</span>';
  if (id === "b" && !state) return '<span class="badge quiet">관련 근거</span>';
  return '<span class="badge ok">양립 확인</span>';
}
const linkHint = "클릭은 현재 창에서, Ctrl+클릭은 새 창에서 열기";
function linkAttrs(id) {
  const hint = docs[id].value ? `${docs[id].value} · ${linkHint}` : linkHint;
  return `data-go="${id}" title="${file(id)} · ${hint}" aria-description="${hint}" aria-haspopup="menu"`;
}
function docLink(id, text = docs[id].name, offset, row) {
  const failed = problem(id);
  const position = (offset === undefined ? "" : ` data-link-at="${offset}"`) +
    (row ? ` data-destination="row-${row}"` : "");
  const status = failed ? `<small class="warn">${failed}</small>` : "";
  return `<button class="jump doc-link internal-link" ${linkAttrs(id)}${position}><span>${esc(text)}</span>${status}</button>`;
}
function notesFor(host) {
  // The shared link from "강화 효과" is the Q14 / Q15 example.
  const notes = host === "b" ? ["simulation"] : docs[host].notes || [];
  return host === "c" && scene.value === "many" ? [...notes,...Object.keys(trialNotes)] : notes;
}
function tabBar(num, host, id) {
  const entries = [host,...notesFor(host)];
  const items = entries.map(key => {
    const selected = key === id, base = key === host, warning = problem(key);
    const title = base ? "기본 설명" : docs[key].name;
    return `<button class="doc-tab" role="tab" ${linkAttrs(key)} id="tab-${num}-${key}" aria-selected="${selected}"
      aria-controls="reading-${num}" tabindex="${selected ? 0 : -1}">
      <span>${title}</span>${warning ? `<small class="warn">${warning}</small>` : ""}
    </button>`;
  });
  return `<div class="tab-bar">
    ${press("prev-tabs","left","이전 탭 보기","hidden")}
    <div class="doc-tabs" role="tablist" aria-label="세부 문서" aria-keyshortcuts="Control+Tab Control+Shift+Tab">${items.join("")}</div>
    ${press("next-tabs","right","다음 탭 보기","hidden")}
  </div>`;
}
// Match the longest complete node name first, so 증기 never steals 증기터빈.
// Only a unique participant of this claim can become a link.
function claimText(id) {
  const text = claim(id), participants = docs[id].nodes;
  const names = [...new Set(Object.values(docs).filter(d => d.art).map(d => d.name))]
    .sort((a,b) => b.length - a.length);
  let html = "", start = 0;
  for (let i = 0; i < text.length;) {
    const name = names.find(n => text.startsWith(n,i));
    if (!name) { i++; continue; }
    const keys = participants.filter(key => docs[key]?.name === name);
    const at = i;
    i += name.length;
    if (keys.length !== 1) continue;
    // Keep the Korean particle on the same line, outside the click target.
    const suffix = text.slice(i).match(/^[가-힣]+/)?.[0] || "";
    html += esc(text.slice(start,at)) + `<span class="mention">${docLink(keys[0],name,at)}${suffix}</span>`;
    i += suffix.length;
    start = i;
  }
  return html + esc(text.slice(start));
}
function original(id) {
  const d = docs[id];
  if (d.nodes) return `<section class="statement"><strong>명제 원문</strong><p class="original">${claimText(id)}</p></section>`;
  if (d.art) {
    const [def, ...other] = attached(id);
    const row = key => `<div class="related" data-find-id="${key}">${docLink(key)}${badge(key)}<p>${esc(claim(key))}</p></div>`;
    return `${label("layers", "노드 정보")}
      <section class="line"><div class="value">${art(id)}${d.category}<b>${d.value}</b></div></section>
      ${label("page", "정의 명제")}${row(def)}
      ${label("link", "관련 명제 " + other.length)}${other.map(row).join("")}`;
  }
  const companion = {simulation:"supply",supply:"simulation"}[id];
  return `${label("link", "참조하는 명제")}<section class="line related-links">
    ${(id === "simulation" ? ["c", "b"] : ["c"]).map(key => docLink(key)).join("")}
  </section>
  ${companion ? label("page","연결 문서") + `<div class="line">${docLink(companion)}</div>` : ""}`;
}

function proof(id) {
  const state = resultState();
  const missing = {
    gone: "검사에 포함된 명제가 사라졌습니다.",
    rule: "대당 허용량이 5 kW에서 8 kW로 바뀌었습니다. 이전 회차를 현재 판정에서 제외했습니다.",
    none: "아직 전달된 보고서가 없습니다. 원문과 설명은 읽을 수 있습니다.",
    pending: "외부 AI가 새 결과를 준비하고 있습니다. 이전 판정은 표시하지 않습니다.",
  };
  if (missing[source]) return `<section class="line"><strong class="warn">${state}</strong><p>${missing[source]}</p></section>`;
  const unknown = source === "unknown";
  const model = queries[issue.queryId].model;
  const violation = id === "c" && !unknown;
  const inputs = violation ? `<strong>반례 입력과 계산값</strong>
    <div class="model-wrap"><table class="model"><tbody>
    ${["count","upgraded","boost","steam","oil"].map(key => {
      const field = model[key];
      const value = field.value === "True" ? "예" : field.value + (field.unit === "kW" ? " " : "") + field.unit;
      return `<tr><th>${field.label}</th><td>${value}</td></tr>`;
    }).join("")}
    </tbody></table></div><p class="bounds">${esc(issue.evidence)}</p>` : "";
  const details = `<details class="proof-details">
    <summary>${ic("right")}검증 상세</summary>
    <section class="line z3-scope" data-k="scope">
      ${inputs}
      <strong>검사 범위 · ${scope.context}</strong><p class="bounds">${scope.bounds}</p>
      <div class="query-row"><span>입력 가능성</span><b>입력 가능</b><small>SAT</small></div>
      <div class="query-row"><span>전체 제약</span><b class="ok">양립 가능</b><small>SAT</small></div>
      ${id === "c" ? `<div class="query-row"><span>적용 조건</span><b>적용 가능</b><small>SAT</small></div>
        <div class="query-row"><span>반례 탐색</span>${unknown ? '<b class="warn">미판정</b><small>UNKNOWN</small>' : '<b class="bad">반례 발견</b><small>SAT</small>'}</div>` : ""}
      <details class="query-trace"><summary>질의와 회차 보기</summary>
        <p>Z3 · 4.15.4<br>회차 ${unknown ? "시연용 미판정" : run}<br>all/consistency · SAT${id === "c" ? `<br>all/feasibility/c · SAT<br>${issue.queryId} · ${unknown ? "UNKNOWN" : "SAT"}` : ""}</p>
      </details>
      <div class="source">${kind(id)} ID · ${id}<br>${file(id)}</div>
    </section>
  </details>`;
  if (id !== "c") return `<section class="line"><strong class="ok">전체 제약과 양립 가능</strong>
    ${id === "b" && !unknown ? `<p>30% 강화가 이 위반 사례의 계산에 쓰였습니다.</p><div class="basis">${docLink("c")}</div>` : ""}
    </section>${details}`;
  if (unknown) return `<section class="line"><strong class="warn">미판정 · 반례 탐색</strong>
    <p>시간 제한에 도달해 반례 유무를 확인하지 못했습니다.</p></section>${details}`;
  return `<section class="line verdict">
    <strong class="bad">${ic("warn")}상한 5 kW 초과</strong>
    <div class="comparison" aria-label="증기터빈 130 kW, 허용 상한 125 kW">
      <span><small>증기터빈</small>130 <em>kW</em></span>
      <b aria-hidden="true">&gt;</b>
      <span><small>허용 상한</small>125 <em>kW</em></span>
    </div>
    <p>각 1대 · 기본 100 kW에 30% 강화</p>
    <div class="basis">계산 근거 ${docLink("b")}</div>
  </section>${details}`;
}

function paper(w, host) {
  const {id} = w.page, d = docs[host];
  const tabs = notesFor(host).length > 0;
  const head = d.art ? "노드 설명" : d.nodes ? "세부 설명" : d.name;
  const error = problem(id);
  const body = error ? `<section class="unavailable"><strong class="warn">${error}</strong><p>${why(id)}</p>
    <button class="jump" data-act="retry">다시 확인</button></section>` : w.editing ?
    `<article class="markdown live markdown-source-view mod-cm6 is-live-preview">
      <div class="md cm-s-obsidian"></div><div class="marks"></div>
      <ul class="matches" id="matches-${w.num}" role="listbox" aria-label="연결할 문서" hidden></ul>
    </article>` :
    `<article class="markdown markdown-preview-view markdown-rendered">${readMarkup(id).html}<div class="marks"></div></article>`;
  return `<div class="paper" tabindex="-1" ${w.factsWidth ? `style="--facts-width:${w.factsWidth}px"` : ""}>
    <aside class="facts" id="facts-${w.num}" aria-label="${d.nodes ? "검증 근거" : "연결 정보"}">
      ${d.nodes ? `<div class="proof" data-k="proof">${label("list", "검증 결과")}${proof(host)}</div>` :
          original(host) + `<div class="line source">${kind(host)} ID · ${host}<br>${file(host)}</div>`}
    </aside>
    <div class="facts-divider" role="separator" tabindex="0" aria-orientation="vertical"
      aria-label="${d.nodes ? "검증 결과" : "연결 정보"} 패널 너비" aria-controls="facts-${w.num}"
      title="드래그 또는 ← →로 너비 조절 · 더블클릭으로 기본 너비 복원"></div>
    <div class="documents">
      ${tabs ? tabBar(w.num,host,id) : label("plan",head)}
      <div class="document-body" id="reading-${w.num}"
        ${tabs ? `role="tabpanel" aria-labelledby="tab-${w.num}-${id}"` : `aria-label="${head}"`}>
        <div class="reading" tabindex="${w.editing ? -1 : 0}" aria-label="본문">
          <div class="document-theme view-content mod-windows is-desktop${w.editing ? "" : " markdown-reading-view"}">${body}</div>
        </div>
      </div>
    </div>
  </div>`;
}
