// Index the displayed Markdown, including inline formatting and link labels.
// Do not split or replace its text nodes: favorites and selections use them.
const blockSelector = "p,h1,h2,h3,h4,h5,h6,li,pre,td,th,dt,dd,blockquote,figcaption";
const name = "rulegraph-reader-find";
let restoreInset;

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
  restoreInset?.();
  restoreInset=undefined;
}

// At narrow widths both columns scroll in #body. At desktop widths the
// original and the Markdown each have their own scroll position.
export function revealReaderMatch(element, location=element) {
  const pane=element?.closest(".reading,.facts");
  if (!pane) return;
  const body=pane.closest("#body");
  const viewport=getComputedStyle(pane).overflowY==="visible" ? body : pane;
  const popup=document.getElementById("palette-popup");
  element.scrollIntoView?.({block:"center",inline:"nearest",behavior:"instant"});

  // The chosen line can be far from the center of its paragraph.
  const line=()=>location.getClientRects?.()[0] || location.getBoundingClientRect?.();
  if (!line()?.height) return;
  for (const el of [element,viewport]) {
    const box=el.getBoundingClientRect(), point=line();
    if (point.left<box.left || point.right>box.right)
      el.scrollLeft+=point.left-box.left-box.width/2;
  }
  const point=line(), box=viewport.getBoundingClientRect();
  const menu=popup && !popup.hidden && popup.getBoundingClientRect();
  const covered=menu && point.left<menu.right && point.right>menu.left;
  const top=covered ? Math.max(box.top,menu.bottom+4) : box.top;
  viewport.scrollTop+=(point.top+point.bottom-top-box.bottom)/2;

  // At scrollTop zero an early match may still be behind the dropdown.
  // Make just enough room for that line until the preview changes or closes.
  const gap=top-line().top;
  if (covered && gap>0 && viewport.scrollTop===0) {
    const saved=viewport.style.paddingTop;
    viewport.style.paddingTop=(parseFloat(getComputedStyle(viewport).paddingTop) || 0)+Math.ceil(gap)+"px";
    viewport.scrollTop=0;
    restoreInset=()=>{viewport.style.paddingTop=saved;};
  }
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
  if (scroll && destination) revealReaderMatch(destination,location);
  return !!destination;
}
