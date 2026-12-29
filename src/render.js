import { $, ic } from "./common.js";
import { documents, name, value, rule, art, subjects } from "./model.js";
function outputDrawing() {
  return (
    '<span class="rg-sketch-legend"><span><i></i>증기터빈</span><span><i></i>석유 발전기</span></span>' +
    '<span class="rg-plotbox">' +
    '<svg viewBox="0 0 300 120" preserveAspectRatio="none" role="img" aria-label="증기터빈은 강화율 0%에서 100 kW, 20%에서 120 kW, 30%에서 130 kW다. 석유 발전기는 120 kW로 일정하다.">' +
    '<path d="M0 3V116H308" stroke="var(--edge)" stroke-width="1.1"/>' +
    '<path d="M1 104H300M1 8H300M200 40V116M300 8V116" stroke="var(--edge)" opacity=".6" stroke-dasharray="3 4"/>' +
    '<path d="M200 40 300 8V40Z" fill="var(--hotline)" opacity=".15"/>' +
    '<path d="M0 40 C87 39 185 41 300 40" stroke="var(--amber)" stroke-width="2.4"/>' +
    '<path d="M0 104Q100 73 200 40T300 8" stroke="var(--main)" stroke-width="2.5"/>' +
    '<path d="M213 40C214 25 186 24 186 41S218 55 212 36" stroke="var(--main)" stroke-width="1.5"/>' +
    '<path d="M198 41l4-2" stroke="var(--main)" stroke-width="6"/>' +
    '<path d="M300 8h.1" stroke="var(--hot)" stroke-width="7"/>' +
    '<path d="M0 104h.1" stroke="var(--main)" stroke-width="6"/></svg>' +
    '<span class="rg-scale-label rg-sy" style="top:6.67%;color:var(--hot)">130</span>' +
    '<span class="rg-scale-label rg-sy" style="top:33.33%;color:var(--amber)">120</span>' +
    '<span class="rg-scale-label rg-sy" style="top:86.67%">100</span>' +
    '<span class="rg-scale-label" style="left:0;top:97%">0%</span>' +
    '<span class="rg-scale-label" style="left:66.67%;top:97%;color:var(--main)">20%</span>' +
    '<span class="rg-scale-label" style="left:100%;top:97%">30%</span>' +
    '<span class="rg-cross">같은 출력</span></span>'
  );
}
function flowDrawing(doc) {
  const [from, to, flow, caption] = doc.flow;
  const pair = from === to;
  return (
    '<span class="rg-pair-figure"><span class="rg-pair-object">' +
    art(from) +
    (pair ? "기본 100 kW" : name(from)) +
    "</span>" +
    '<span class="rg-flow"><b>' +
    flow +
    '</b><svg viewBox="0 0 130 22" preserveAspectRatio="none" aria-hidden="true"><path d="M2 12Q60 9 126 11M113 3l14 8-14 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>' +
    caption +
    "</span>" +
    '<span class="rg-pair-object">' +
    art(to) +
    (pair ? "강화 후 130 kW" : name(to)) +
    "</span></span>"
  );
}
function figure(kind, id, transient = false, enlarged = false) {
  const doc = documents[id],
    photo = kind === "photo";

  const label = photo ? "증기터빈 사진" : doc.sketch;
  const source =
    '<a href="https://commons.wikimedia.org/wiki/File:SteamTurbine.jpg" target="_blank" rel="noopener noreferrer">사진 · MAN SE</a> · <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener noreferrer">CC BY 3.0</a>';
  const drawing = photo
    ? ""
    : '<span class="rg-sheet"><span class="rg-sketch-head">' +
      ic("pencil") +
      doc.sketch +
      (id === "c" ? " (kW)" : "") +
      "</span>" +
      (id === "c" ? outputDrawing() : flowDrawing(doc)) +
      "</span>";
  if (transient)
    return (
      '<figure><div class="rg-display' +
      (photo ? " rg-photo" : "") +
      '">' +
      drawing +
      "</div><figcaption>" +
      (photo
        ? '<span class="rg-compact-credit">MAN SE · CC BY 3.0</span>'
        : doc.caption) +
      "</figcaption></figure>"
    );
  return (
    '<figure><button class="rg-display' +
    (photo ? " rg-photo" : "") +
    '" type="button" data-act="media" data-id="' +
    kind +
    '" aria-label="' +
    label +
    (enlarged ? " 축소" : " 확대") +
    '">' +
    drawing +
    '<span class="rg-expand-icon">' +
    ic(enlarged ? "shrink" : "expand") +
    "</span></button><figcaption>" +
    (photo ? source : doc.caption) +
    "</figcaption></figure>"
  );
}
function intentArticle(r, transient = false) {
  const doc = documents[r.id];
  const cases = doc.cases
    .map(
      ([label, v, ok]) =>
        "<div><span>" +
        label +
        "</span><strong" +
        (typeof ok === "boolean" ? ' data-ok="' + ok + '"' : "") +
        ">" +
        v +
        "</strong></div>",
    )
    .join("");
  const heading = transient
    ? '<span class="rg-current">' +
      ic("right") +
      r.name +
      "</span><small><kbd>Alt</kbd> + 클릭으로 새 창 열기</small>"
    : "<small>예시 문서</small>";
  return (
    '<article class="rg-intent"><div class="rg-docbar">' +
    ic("plan") +
    "<h2>설계 의도</h2>" +
    heading +
    "</div>" +
    '<div class="rg-essay"><h3>' +
    doc.title +
    "</h3><p>" +
    doc.intent +
    "</p>" +
    '<div class="rg-exhibit' +
    (doc.photo ? " rg-has-photo" : "") +
    '">' +
    figure("drawing", r.id, transient) +
    (doc.photo ? figure("photo", r.id, transient) : "") +
    "</div>" +
    '<div class="rg-example" aria-label="조건별 비교">' +
    cases +
    '</div><p class="rg-footnote">' +
    doc.note +
    "</p></div></article>"
  );
}
function includePhoto(container) {
  const frame = container.querySelector(".rg-photo");
  if (frame) frame.prepend($("#rg-photo-template").content.cloneNode(true));
}
function panelContent(p) {
  const r = rule(p.id),
    doc = documents[p.id];
  if (p.media)
    return (
      '<div class="rg-reader rg-expanded"><div class="rg-large">' +
      figure(p.media, p.id, false, true) +
      "</div></div>"
    );
  const summary = r.owner
    ? '<div class="rg-doc-copy rg-definition-copy"><p class="rg-def-body">' +
      r.body +
      "</p><p>" +
      doc.meaning +
      '</p><div class="rg-def-portrait">' +
      art(r.owner) +
      "</div></div>"
    : '<div class="rg-doc-copy"><p>' +
      r.body +
      '</p><div class="rg-doc-math">' +
      subjects(r)
        .map(
          (id) =>
            "<div>" + art(id) + name(id) + "<b>" + value(id) + "</b></div>",
        )
        .join("") +
      "<strong>" +
      r.result +
      "</strong></div><p>" +
      doc.meaning +
      "</p></div>";
  return (
    '<div class="rg-reader"><section class="rg-explanation" style="--tone:var(--' +
    r.hue +
    ')">' +
    '<div class="rg-docbar">' +
    ic("focus") +
    '<h2>명제 설명</h2><span class="rg-pill">' +
    ic(r.icon) +
    r.status +
    "</span></div>" +
    summary +
    "</section>" +
    intentArticle(r) +
    "</div>"
  );
}
export { intentArticle, includePhoto, panelContent };
