// F09-A ab0b85c, docs/mockups/f09-a/search.js. Use the F16 HTML escaper.
// Q05·06의 발전 설비 예시용. 검색할 객체와 필드는 창에서 넘겨 준다.
const findInWindow = (() => {
  const e = esc;
  const initials = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
  const collate = new Intl.Collator("ko");

  function fold(original) {
    const offsets = [];
    let text = "";
    for (let i = 0; i < original.length; i++) {
      if (/\s/.test(original[i])) {
        if (!text || /\s/.test(original[i-1])) continue;
        const next = original.slice(i).trimStart()[0];
        if (!next || /[가-힣ㄱ-ㅎ]/.test(text.at(-1) + next) ||
            (/\d/.test(text.at(-1)) && /[a-z%]/i.test(next))) continue;
        text += " ";
      } else {
        text += original[i].toLowerCase();
      }
      offsets.push(i);
    }
    return { text, offsets };
  }

  // 실제로 일치한 원문 위치를 보존한다. 수치나 연산자는 계산하지 않는다.
  function matches(field, original, q) {
    const { text, offsets } = fold(original);
    const consonants = /^[ㄱ-ㅎ]{2,}$/.test(q);
    if (consonants && field !== "name") return [];
    const source = consonants ? text.replace(/[가-힣]/g, c =>
      initials[Math.floor((c.charCodeAt(0) - 0xac00) / 588)]) : text;
    const found = [];
    function hit(indices, rank, quality = 0) {
      const positions = indices.map(i => offsets[i]);
      return {field, original, positions, rank, quality};
    }
    function sequence(part, loose) {
      for (let at = source.indexOf(part); at !== -1; at = source.indexOf(part, at + part.length)) {
        const rank = field !== "name" ? 3 : at ? 2 : source === part ? 0 : 1;
        found.push(hit(Array.from(part, (_, i) => at + i), loose ? 4 : rank, loose ? part.length ** 2 - at / 100 : 0));
      }
    }
    sequence(q, false);
    if (found.length || consonants) return found;
    if (/^[가-힣]{3,}$/.test(q)) sequence(q.slice(0, -1), true);
    if (found.length) return found;

    // 분산 일치는 한 필드 안에서 연속 구간이 길고 앞에 있는 구절을 우선한다.
    let best;
    for (let start = source.indexOf(q[0]); start !== -1; start = source.indexOf(q[0], start + 1)) {
      const indices = [start];
      let streak = 1, score = 1 - start / 100;
      for (let i = 1; i < q.length; i++) {
        const prev = indices.at(-1);
        const pos = source.indexOf(q[i], prev + 1);
        if (pos < 0) break;
        indices.push(pos);
        streak = pos === prev + 1 ? streak + 1 : 1;
        score += streak - (pos - prev - 1) / 10;
      }
      if (indices.length === q.length && (!best || score > best.quality))
        best = hit(indices, 4, score);
    }
    return best ? [best] : [];
  }

  const order = (a, b) => a.rank - b.rank || b.quality - a.quality;
  function query(objects, raw) {
    const q = fold(raw).text;
    if (!q) return [];
    const rows = [];
    for (const object of objects) {
      const hits = ["name", "definition", "body", "result"].flatMap(field =>
        object[field] ? matches(field, object[field], q) : []).sort(order);
      if (hits.length) rows.push({ object, hits });
    }
    return rows.sort((a, b) => order(a.hits[0], b.hits[0]) ||
      collate.compare(a.object.name, b.object.name) || a.object.id.localeCompare(b.object.id));
  }

  function marked(original, hits) {
    const positions = new Set(hits.flatMap(h => h.positions));
    let html = "";
    for (let i = 0; i < original.length; i++) {
      const on = positions.has(i);
      if (on && !positions.has(i - 1)) html += '<mark data-start="' + i + '">';
      html += e(original[i]);
      if (on && !positions.has(i + 1)) html += "</mark>";
    }
    return html;
  }
  return {query, marked, matches, order, key: value => fold(value).text};
})();
