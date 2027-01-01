import { e, ic } from "./common.js";
import { evidence, problem, problemName, tint } from "./project.js";

// The native reader has checked scope membership, query order and all links.
// Never interpret a formula or turn a path from a report into a navigation URL.
const kind = {
  domain: "입력 가능성",
  consistency: "전체 제약",
  feasibility: "적용 조건",
  counterexample: "반례 탐색",
};

function verdict(q) {
  if (q.result === "unknown") return ["미판정", "warn"];
  if (q.result === "error") return ["실행 오류", "warn"];
  if (q.result === "blocked") return ["검사 보류", "quiet"];
  if (q.kind === "domain")
    return q.result === "sat"
      ? ["입력 가능", "quiet"]
      : ["입력 조건 불가", "warn"];
  if (q.kind === "feasibility")
    return q.result === "sat"
      ? ["적용 가능", "quiet"]
      : ["전제 불충족", "warn"];
  if (q.reason) return ["근거 확인 불가", "warn"];
  if (q.kind === "consistency")
    return q.result === "sat" ? ["양립 가능", "ok"] : ["모순 확인", "bad"];
  return q.result === "sat"
    ? ["반례 발견", "bad"]
    : ["범위 내 반례 없음", "ok"];
}

function resultLine([id,q]) {
  const [label, tone] = verdict(q);
  return (
    '<div class="query-row" data-query="' + e(id) + '"><span>' +
    kind[q.kind] +
    '</span><b class="' +
    tone +
    '">' +
    label +
    "</b><small>" +
    e(q.result.toUpperCase()) +
    "</small></div>" +
    (q.reason ? '<p class="query-reason">' + e(q.reason) + "</p>" : "")
  );
}

function jump(id, docs, caption = "") {
  const doc = docs.get(id);
  if (!doc) return e(id);
  return (
    '<button class="jump" data-open="' +
    e(id) +
    '">' +
    ic("pop") +
    (caption ? e(caption) + " · " : "") +
    e(doc.name) +
    "</button>"
  );
}

function table(headers, rows) {
  return (
    '<div class="model-wrap"><table class="model"><thead><tr>' +
    headers.map((h) => "<th>" + e(h) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (row) =>
          "<tr>" + row.map((x) => "<td>" + e(x) + "</td>").join("") + "</tr>",
      )
      .join("") +
    "</tbody></table></div>"
  );
}

function valueText(field) {
  if (field.sort === "Bool" && /^(true|false)$/i.test(field.value))
    return field.value.toLowerCase() === "true" ? "예" : "아니요";
  const unit = field.unit || "";
  return (
    field.value + (unit && !/^(%|개|대|쌍|회)$/.test(unit) ? " " : "") + unit
  );
}

function modelTable(model) {
  const values = [],
    steps = new Map(),
    columns = new Set();
  let collisions = false;
  for (const field of Object.values(model)) {
    if (field.step === undefined) {
      values.push([field.label, valueText(field)]);
      continue;
    }
    if (!steps.has(field.step)) steps.set(field.step, new Map());
    const row = steps.get(field.step);
    if (row.has(field.label)) collisions = true;
    row.set(field.label, valueText(field));
    columns.add(field.label);
  }
  let result = values.length ? table(["반례 조건", "값"], values) : "";
  if (!steps.size) return result;
  // Avoid a huge sparse matrix when a model has many unique labels.
  if (collisions || columns.size > 4) {
    const entries = Object.values(model)
      .filter((v) => v.step !== undefined)
      .sort((a, b) => a.step - b.step);
    return (
      result +
      table(
        ["단계", "항목", "값"],
        entries.map((v) => [v.step, v.label, valueText(v)]),
      )
    );
  }
  const ordered = [...steps.keys()].sort((a, b) => a - b);
  const labels = [...columns].sort((a, b) => a.localeCompare(b, "ko"));
  const action = Object.values(model).find(
    (f) => f.step !== undefined && f.sort === "Action",
  );
  if (action) labels.unshift(...labels.splice(labels.indexOf(action.label), 1));
  return (
    result +
    table(
      ["단계", ...labels],
      ordered.map((step) => [
        step,
        ...labels.map((label) => steps.get(step).get(label) ?? "—"),
      ]),
    )
  );
}

function rawTrace(entries) {
  const lines = [];
  for (const [id, q] of entries) {
    lines.push(
      id +
        " · " +
        q.kind +
        (q.target ? " · " + q.target : "") +
        " · " +
        q.result +
        (q.reason ? " · " + q.reason : ""),
    );
    for (const [key, v] of Object.entries(q.model || {})) {
      lines.push(
        key +
          " = " +
          v.value +
          (v.unit ? " " + v.unit : "") +
          " (" +
          v.sort +
          ")" +
          (v.nodeId ? " · 노드 " + v.nodeId : ""),
      );
    }
    for (const entry of q.core || [])
      lines.push(entry.label + " → " + entry.claimId);
  }
  return (
    '<details class="query-trace"><summary>질의와 근거 보기</summary><p>' +
    e(lines.join("\n")) +
    "</p></details>"
  );
}

// The same toolbar list handles legacy issues and Z3 issues. A conflict has
// one cause and one list, with a separate link for each participating claim.
function issueEntry(issue, docs) {
  const entry = (id, related) => {
    const doc = docs.get(id);
    const badge = related
      ? '<span class="rg-pill">근거</span>'
      : issue.targets.length === 1
        ? '<span class="rg-pill rg-fail">대상</span>'
        : "";
    return (
      '<li><button class="rg-issue" data-open="' +
      e(id) +
      '"' +
      (related ? ' data-related="true"' : "") +
      ">" +
      ic(related ? "link" : "warn") +
      "<strong>" +
      e(doc?.name || id) +
      "</strong>" +
      badge +
      '<span class="rg-comparison">' +
      e(doc?.text) +
      "</span>" +
      ic("pop") +
      "</button></li>"
    );
  };
  return (
    '<div class="incident"><div class="issue-brief"><strong class="bad">' +
    problemName(issue) +
    (issue.targets.length > 1 ? " · 명제 " + issue.targets.length + "개" : "") +
    "</strong><p>" +
    e(issue.message) +
    "</p></div><ul>" +
    issue.targets.map((id) => entry(id, false)).join("") +
    issue.related.map((id) => entry(id, true)).join("") +
    "</ul></div>"
  );
}

// Keep the dropdown compact. Detailed evidence belongs to the claim reader.
export function reportMenu(report, docs) {
  const rows = report.issues.map((issue) => issueEntry(issue, docs));
  for (const [id, check] of Object.entries(report.checks)) {
    if (
      ["verified", "consistent", "satisfied", "blocked"].includes(check.status)
    )
      continue;
    const proof = evidence(report, id);
    if (check.status === "failed" && proof.target.length) continue;
    rows.push(
      '<section class="line">' +
        jump(id, docs) +
        '<span class="badge warn">' +
        proof.label +
        "</span></section>",
    );
  }
  const status = report.issues.length
    ? ""
    : '<p class="line ' + tint(report) + '">' + e(report.message) + "</p>";
  return status + rows.join("");
}

function incident(issue, q, docs, focus, { relatedHeading = "관련 근거로 연결됨", sourceLabel = "근거" }) {
  if (issue.related.includes(focus)) {
    return (
      '<div class="incident"><b>' + e(relatedHeading) + '</b><p>' +
      e(issue.message) +
      "</p>" +
      issue.targets.map((id) => jump(id, docs, "대상")).join("") +
      "</div>"
    );
  }
  const ids = issue.targets.filter((id) => id !== focus);
  const title = q.core ? "함께 충돌하는 명제" : "대상";
  const model = q.model ? modelTable(q.model) : "";
  const links = ids.map((id) => jump(id, docs, q.core ? "" : title)).join("");
  return (
    '<div class="incident">' +
    problem(issue) +
    model +
    (q.core && ids.length
      ? '<details class="query-trace conflict-links"><summary>' +
        title +
        " · " +
        ids.length +
        "개</summary>" +
        links +
        "</details>"
      : links) +
    issue.related.map((id) => jump(id, docs, sourceLabel)).join("") +
    "</div>"
  );
}

function groupByScope(report, focus) {
  const z = report.z3;
  const scopes = new Map();
  for (const name of z.bindings[focus].scopes) {
    scopes.set(name, { global: [], local: [], related: [] });
  }
  for (const [id, q] of Object.entries(z.queries)) {
    const group = scopes.get(q.scope);
    if (!group) continue;
    if (!q.target) group.global.push([id, q]);
    else if (q.target === focus) group.local.push([id, q]);
  }
  for (const issue of report.issues) {
    const q = z.queries[issue.queryId];
    if (!q.core && issue.related.includes(focus))
      scopes.get(q.scope).related.push(issue);
  }
  return scopes;
}

// Separate scopes for the same claim may have different outcomes.
export function solverReport(report, docs, focus, labels = {}) {
  const z = report.z3;
  const binding = z.bindings[focus];
  const issues = new Map(report.issues.map((i) => [i.queryId, i]));
  const groups = groupByScope(report, focus);
  const heading =
    '<div class="line z3-heading"><details class="query-trace"><summary>Z3 ' +
    e(z.engine.version) +
    " · 검증 정보</summary><p>모델 · " +
    e(z.engine.modelRef) +
    "\n회차 · " +
    e(z.runId) +
    "</p></details></div>";
  const panels = [];
  for (const [key, group] of groups) {
    const scope = z.scopes[key];
    const global = group.global;
    if (global[0][1].kind !== "domain") global.reverse();
    const [allId, all] = global[1];
    const conflict = issues.get(allId);
    const inConflict =
      conflict &&
      (conflict.targets.includes(focus) || conflict.related.includes(focus));
    let html = '<section class="line z3-scope">';
    const scopeTitle =
      "<strong>" +
      e(scope.context) +
      "</strong>" +
      '<p class="bounds">' +
      e(scope.bounds) +
      "</p>";
    const highlighted = group.local.find(([id]) => issues.has(id));
    if (highlighted)
      html += incident(issues.get(highlighted[0]), highlighted[1], docs, focus, labels);
    if (inConflict) html += incident(conflict, all, docs, focus, labels);
    else if (conflict)
      html +=
        '<p class="query-reason">다른 명제의 모순으로 이 범위의 후속 검사를 보류했습니다.</p>';
    html += scopeTitle;
    if (global[0][1].result !== "sat") html += resultLine(global[0]);
    if (all.result !== "blocked" || global[0][1].result === "sat")
      html += resultLine(global[1]);
    if (binding.role === "unlinked")
      html +=
        '<div class="query-reason"><b>미연결</b><p>' +
        e(binding.reason) +
        "</p></div>";
    if (binding.role === "constraint" && all.result === "sat")
      html += '<p class="bounds">전체 검사에 제약으로 참여한 명제입니다.</p>';
    for (const issue of group.related)
      html += incident(issue, z.queries[issue.queryId], docs, focus, labels);
    const trace = [...global];
    if (group.local.length) {
      const entries = group.local;
      if (entries[0][1].kind !== "feasibility") entries.reverse();
      trace.push(...entries);
      const [, q] = entries[1];
      html += '<div class="query-target">';
      if (binding.when !== "항상")
        html += '<p class="bounds">적용 조건 · ' + e(binding.when) + "</p>";
      if (all.result === "sat") {
        html += resultLine(entries[0]);
        html += resultLine(entries[1]);
      } else
        html += '<p class="query-reason">검사 보류 · ' + e(q.reason) + "</p>";
      html += "</div>";
    }
    html += rawTrace(trace);
    panels.push(html + "</section>");
  }
  return heading + panels.join("");
}
