import { e, ic, shortcuts } from "./common.js";

export const invoke = (name, args = {}) =>
  window.__TAURI__.core.invoke(name, args);

export function articleTarget(button) {
  const data = button?.dataset;
  if (data?.docLink) return {id:data.docLink, ...(data.node && {node:true}), ...(data.anchor && {fragment:data.anchor})};
  if (data?.nodeOpen) return { id: data.nodeOpen, node: true };
  if (data?.open) return { id: data.open };
}

// Resolve a keyboard request from the focused link or the current selection.
// The project always comes from the view, never from keybindings or arguments.
export function registerArticleCommand({ project, selection, beforeOpen, onError, opener }) {
  const target = () => articleTarget(document.activeElement) || selection?.();
  shortcuts.commands.register({
    id: "document.open",
    title: "상세 창 열기",
    accepts: (args) => args === undefined ||
      (typeof args?.id === "string" && !!args.id && (args.node === undefined || typeof args.node === "boolean")),
    enabled: (ctx, args) => !!project() && !!(args || target()),
    async run({ id, node, receipt, fragment } = target()) {
      const request = { project: project(), id };
      if (node) request.node = true;
      if (fragment) request.fragment = fragment;
      const remember = opener?.();
      beforeOpen?.();
      try {
        const windowId = await invoke("open_article", request);
        remember?.(windowId);
        receipt?.(windowId);
      } catch (err) {
        onError(String(err));
      }
    },
  });
}

export function art(node) {
  const symbols = {
    증기터빈: "turbine",
    "석유 발전기": "refinery",
    증기: "vapor",
    석유: "barrel",
    "출력 강화": "up",
    "증기 에너지": "vapor",
    "축 에너지": "turbine",
    "전기 에너지": "refinery",
  };
  const key = Object.hasOwn(symbols, node.name) ? symbols[node.name] : "box";
  return (
    '<svg class="rg-art" aria-hidden="true"><use href="#rg-' + key + '"/></svg>'
  );
}

const states = {
  consistent: ["양립 확인", "ok"],
  satisfied: ["범위 내 반례 없음", "ok"],
  unknown: ["미판정", "warn"],
  blocked: ["검사 보류", "quiet"],
  inactive: ["전제 불충족", "warn"],
  impossible: ["입력 조건 불가", "warn"],
  verified: ["증명 확인", "ok"],
  unlinked: ["미연결", "warn"],
  incomplete: ["증명 미완성", "warn"],
  failed: ["검증 실패", "warn"],
  error: ["실행 오류", "warn"],
  unverified: ["미확인", "warn"],
};
const unavailable = {
  none: "결과 없음",
  pending: "갱신 대기",
  invalid: "확인 불가",
  stale: "재검증 필요",
};

export function evidence(report, id) {
  const target = report.issues.filter((item) => item.targets.includes(id));
  const related = report.issues.filter((item) => item.related.includes(id));
  const check = Object.hasOwn(report.checks, id) ? report.checks[id] : null;
  const [label, tone] = check
    ? states[check.status]
    : [
        unavailable[report.state] || "미확인",
        report.state === "none" ? "quiet" : "warn",
      ];
  return { target, related, check, label, tone };
}

export const problemName = (issue) =>
  issue.kind === "violation"
    ? "제약 위반"
    : issue.kind === "self_conflict"
      ? "명제 자체 모순"
      : "명제 간 모순";

// Rebuild only from the live verdicts. A related source is not a target.
export function problemLabels(issues, byId) {
  const labels = new Map();
  function add(id, text) {
    if (!labels.has(id)) labels.set(id, new Set());
    labels.get(id).add(text);
  }
  for (const issue of issues) {
    const name = problemName(issue);
    for (const id of issue.targets) {
      const doc = byId.get(id);
      if (doc?.kind !== "definition" && doc?.kind !== "relation") continue;
      add(id, name);
      for (const node of doc.nodes)
        if (byId.get(node)?.kind === "node") add(node, "연결된 명제의 " + name);
    }
  }
  return new Map([...labels].map(([id, names]) => [id, [...names].join(" · ")]));
}

export function problemFlag(label) {
  if (!label) return "";
  const text = e(label);
  return '<span class="flag bad" role="img" aria-label="' + text + '" title="' + text + '">' + ic("warn") + "</span>";
}

export function badge(ev) {
  if (ev.target.length)
    return (
      '<span class="badge bad">' +
      problemName(ev.target[0]) +
      (ev.target.length > 1 ? " 외 " + (ev.target.length - 1) + "건" : "") +
      "</span>" +
      (ev.tone === "warn" && ev.check?.status !== "failed"
        ? '<span class="badge warn">' + ev.label + "</span>"
        : "")
    );
  if (ev.related.length && ev.tone !== "warn")
    return '<span class="badge quiet">관련 근거</span>';
  return '<span class="badge ' + ev.tone + '">' + ev.label + "</span>";
}
export function problem(issue) {
  return (
    '<strong class="bad">' +
    ic("warn") +
    problemName(issue) +
    "</strong><b>" +
    e(issue.message) +
    "</b><p>" +
    e(issue.evidence) +
    "</p>"
  );
}

export function tint(report) {
  if (report.issues.length) return "bad";
  if (report.state === "none") return "quiet";
  if (
    report.state !== "complete" ||
    Object.values(report.checks).some((c) => states[c.status]?.[1] !== "ok")
  )
    return "warn";
  return "ok";
}

export function indexDocs(docs) {
  const byId = new Map(),
    links = new Map(),
    names = new Map();
  const nodes = docs.filter((d) => d.kind === "node");
  for (const n of nodes) names.set(n.name, (names.get(n.name) || 0) + 1);
  for (const d of docs) {
    if (d.conflict) continue;
    byId.set(d.id, d);
    if (d.kind !== "definition" && d.kind !== "relation") continue;
    for (const node of d.nodes) {
      if (!links.has(node)) links.set(node, []);
      links.get(node).push(d);
    }
  }
  return { byId, links, names, nodes };
}

export function neighbours(state, index, id) {
  const linked = new Set();
  for (const claim of index.links.get(id) || [])
    for (const key of claim.nodes)
      if (key !== id && !state.hidden.has(key) && index.byId.get(key)?.kind === "node")
        linked.add(key);
  return linked;
}

export function pickNode(state, index, id, { fromList, single, place } = {}) {
  const doc = index.byId.get(id);
  if (doc?.kind !== "node") return;
  const expand = place || (fromList && !single && (!state.placed.has(id) || state.selected === id));
  state.placed.add(id);
  state.hidden.delete(id);
  if (expand) {
    state.companions.delete(id);
    state.expanded.add(id);
    for (const key of neighbours(state, index, id)) {
      if (!state.placed.has(key)) state.companions.add(key);
      state.placed.add(key);
    }
  }
  state.selected = id;
  state.mark = null;
}

// Shift removes a centre, not every card it ever brought into the sheet.
// Keep standalone placements and the neighbours of other expanded centres.
export function togglePlacement(state, index, id) {
  if (!state.placed.has(id) || state.companions.has(id))
    return pickNode(state, index, id, { place: true });
  const remove = state.expanded.delete(id) ? neighbours(state, index, id) : new Set();
  state.companions.add(id);
  remove.add(id);
  for (const centre of state.expanded) {
    if (!state.placed.has(centre)) continue;
    for (const linked of neighbours(state, index, centre)) remove.delete(linked);
  }
  for (const key of remove)
    if (state.companions.delete(key)) state.placed.delete(key);
  if (!state.placed.has(state.selected) || state.companions.has(state.selected))
    state.selected = [...state.placed].find((key) => !state.companions.has(key)) ?? null;
  state.mark = null;
}
