// Q05·Q06을 발전 설비 예시에 적용한다. 공통 검색기나 순위 계약을 정의하지 않는다.
const demoSearch = (() => {
  const { ids, name, statements, subjects, e } = example;
  const terms = [
    ...ids.map(id => ({ id, name: name(id), kind: "노드", nodes: [id] })),
    ...statements.map(r => ({
      ...r, kind: r.owner ? "정의 명제" : "관계 명제", nodes: subjects(r),
    })),
  ];
  const initial = ch => /[가-힣]/.test(ch)
    ? "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"[Math.floor((ch.charCodeAt(0) - 44032) / 588)]
    : ch;
  const normalize = text => text.trim().toLowerCase().replace(/\s+/g, "");
  function fieldHits(text, needle, title) {
    if (!text) return [];
    const positions = Array.from(text, (_, i) => i).filter(i => !/\s/.test(text[i]));
    const initials = /^[ㄱ-ㅎ]{2,}$/.test(needle);
    if (initials && !title) return [];
    const str = positions.map(i => initials ? initial(text[i]) : text[i].toLowerCase()).join("");
    const matches = [];
    function hit(indices, score) {
      const selected = new Set(indices.map(i => positions[i]));
      const markup = [...text].map((c, i) => selected.has(i) ? `<mark>${e(c)}</mark>` : e(c))
        .join("").replaceAll("</mark><mark>", "");
      matches.push({ markup, score, title, text, indices: [...selected] });
    }
    function continuous(q, near) {
      for (let i = str.indexOf(q); i >= 0; i = str.indexOf(q, i + q.length)) {
        const rank = !title ? 3 : str === needle ? 0 : i === 0 ? 1 : 2;
        hit(Array.from({ length: q.length }, (_, k) => i + k), near ? 5 : rank);
      }
    }
    continuous(needle, false);
    if (!matches.length && /^[가-힣]{3,}$/.test(needle)) continuous(needle.slice(0, -1), true);
    if (!matches.length && !initials && needle.length > 1) {
      let best;
      for (let start = str.indexOf(needle[0]); start >= 0; start = str.indexOf(needle[0], start + 1)) {
        const indices = [start];
        for (const c of needle.slice(1)) {
          const next = str.indexOf(c, indices.at(-1) + 1);
          if (next < 0) break;
          indices.push(next);
        }
        if (indices.length !== needle.length) continue;
        const score = 6 + (indices.at(-1) - start - needle.length + 1) + start / str.length;
        if (!best || score < best.score) best = { indices, score };
      }
      if (best) hit(best.indices, best.score);
    }
    return matches;
  }
  function find(text, sheet, mode, deleted) {
    const needle = normalize(text);
    if (!needle && mode !== "add" && mode !== "remove") return [];
    const rows = [];
    for (const term of terms) {
      if (deleted.has(term.id) || sheet.hidden.includes(term.id) ||
          term.nodes.some(id => sheet.hidden.includes(id))) continue;
      if (mode === "remove" && (term.kind !== "노드" || !sheet.points[term.id])) continue;
      if (!needle) {
        rows.push({ ...term, hits: [{ title: true, markup: e(term.name), score: 0 }] });
        continue;
      }
      const hits = [
        ...fieldHits(term.name, needle, true),
        ...fieldHits(term.body ?? (mode==="find" ? example.items[term.id]?.definition : ""), needle, false),
        ...fieldHits(term.result, needle, false),
      ].sort((a,b) => a.score - b.score);
      if (hits.length) rows.push({ ...term, hits });
    }
    return rows.sort((a, b) => a.hits[0].score - b.hits[0].score ||
      a.name.localeCompare(b.name, "ko") || a.id.localeCompare(b.id));
  }
  return { normalize, find };
})();
