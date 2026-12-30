// Index the displayed Markdown, including inline formatting and link labels.
// Do not split or replace its text nodes: favorites and selections use them.
const blockSelector = "p,h1,h2,h3,h4,h5,h6,li,pre,td,th,dt,dd,blockquote,figcaption";
const name = "rulegraph-reader-find";

function blocksOf(article) {
  const blocks = [];
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement.closest('[hidden],[aria-hidden=true],button,script,style,.muted')) continue;
    const el = node.parentElement.closest(blockSelector) || article;
    let block = blocks.at(-1);
    if (el !== block?.el) {
      block = {el, text:"", nodes:[], heading:/^H[1-6]$/.test(el.tagName)};
      blocks.push(block);
    }
    block.nodes.push({node, start:block.text.length});
    block.text += node.data;
  }
  return blocks.filter(block => block.text.trim());
}

export function readerSections(body, data) {
  const sections = new Map();
  body.querySelectorAll(".reading .markdown").forEach((article,i) => {
    const extra = i ? data.extras[i-1] : null;
    if (i && (!extra?.id || !extra.file)) return;
    const doc = extra ? {kind:"note",id:extra.id,name:extra.title,file:extra.file} : data.doc;
    const title = extra ? blocksOf(article.previousElementSibling)[0] : null;
    sections.set(doc.id, {doc, title, blocks:blocksOf(article)});
  });
  return sections;
}

export function clearReaderMatches() {
  globalThis.CSS?.highlights?.delete(name);
}

// Matcher offsets count Unicode code points. DOM Range boundaries count UTF-16.
function rangeFor(block, first, last) {
  if (!block.offsets) {
    const offsets = [0];
    for (const ch of block.text) offsets.push(offsets.at(-1) + ch.length);
    block.offsets = offsets;
  }
  const start = block.offsets[first], end = block.offsets[last+1];
  const a = block.nodes.findLast(part => part.start <= start);
  const b = block.nodes.findLast(part => part.start < end);
  const range = document.createRange();
  range.setStart(a.node,start-a.start);
  range.setEnd(b.node,end-b.start);
  return range;
}

export function paintReaderMatches(rows, chosen, scroll) {
  const paint = globalThis.CSS?.highlights && new Highlight();
  let destination, location;
  for (const row of rows) {
    if (!row.section || row.disabled) continue;
    const [hit] = row.hits;
    const block = hit.field==="name" ? row.section.title : row.section.blocks[hit.block];
    if (!block?.el.isConnected) continue;
    const indices = hit.indices;
    for (let start=0; start<indices.length;) {
      let end = start;
      while (indices[end+1]===indices[end]+1) end++;
      const range = rangeFor(block,indices[start],indices[end]);
      if (paint) paint.add(range);
      else block.el.classList.add("palette-found");
      if (chosen===hit && !start) {
        destination=block.el;
        location=range;
      }
      start=end+1;
    }
  }
  if (paint?.size) CSS.highlights.set(name,paint);
  if (scroll && destination) {
    destination.scrollIntoView?.({block:"center",inline:"nearest"});
    // A long paragraph or preformatted example can itself exceed the pane.
    const rect=location.getBoundingClientRect?.();
    if (rect) {
      for (const el of [destination, destination.closest(".reading"), destination.closest("#body")]) {
        if (!el) continue;
        const box=el.getBoundingClientRect();
        const point=location.getBoundingClientRect();
        if (point.top<box.top || point.bottom>box.bottom) el.scrollTop+=point.top-box.top-box.height/2;
        if (point.left<box.left || point.right>box.right) el.scrollLeft+=point.left-box.left-box.width/2;
      }
    }
  }
  return !!destination;
}
