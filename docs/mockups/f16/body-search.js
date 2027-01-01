// Build one searchable version of the visible text per parsed document. The
// template stays inert and includes rows outside CodeMirror's current viewport.
const bodySearch = (() => {
  const index=new WeakMap(), requests=new WeakMap();
  function lines(id) {
    const parsed=readMarkup(id);
    if (index.has(parsed)) return index.get(parsed);
    const template=document.createElement("template");
    template.innerHTML=parsed.html;
    const starts=[0], rows=[];
    for (const m of parsed.text.matchAll(/\n/g)) starts.push(m.index+1);
    let cell, current;
    for (const el of template.content.querySelectorAll("[data-md-from],[data-link-at]")) {
      if (el.closest(".note-embed")) continue;
      const linked=el.hasAttribute("data-link-at");
      const at=Number(linked ? el.dataset.linkAt : el.dataset.mdFrom);
      const text=linked ? ($("span",el) || el).textContent : el.textContent;
      const row=linked ? firstLine[id]+starts.findLastIndex(pos=>pos<=at) : +el.dataset.row;
      const parent=el.closest("td,th");
      if (current?.row!==row || cell!==parent) {
        cell=parent;
        current={row,text:"",parts:[]};
        rows.push(current);
      }
      current.parts.push({at,linked,from:current.text.length,text});
      current.text+=text;
    }
    index.set(parsed,rows);
    return rows;
  }
  function query(w,key) {
    if (!key) return [];
    const host=hostOf(w.page), tabs=notesFor(host), rows=[];
    for (const id of [host,...tabs]) {
      if (problem(id)) continue;
      const hits=[];
      for (const line of lines(id)) {
        for (const h of findInWindow.matches("content",line.text,key)) hits.push({...h,line});
      }
      if (!hits.length) continue;
      hits.sort(findInWindow.order);
      const name=id===host && tabs.length ? "기본 설명" : docs[id].name;
      rows.push({object:{id:"text-"+id,docId:id,name},hits});
    }
    return rows;
  }
  function snippet(hit) {
    const a=Math.max(0,hit.positions[0]-18), b=Math.min(hit.original.length,hit.positions.at(-1)+28);
    const positions=hit.positions.map(i=>i-a);
    return (a ? "…" : "")+findInWindow.marked(hit.original.slice(a,b),[{positions}])+(b<hit.original.length ? "…" : "");
  }
  function pieces(hit) {
    const list=[];
    for (const part of hit.line.parts) {
      const selected=hit.positions.filter(i=>i>=part.from && i<part.from+part.text.length);
      for (const i of selected) {
        const offset=i-part.from, last=list.at(-1);
        if (last?.part===part && last.end===offset) last.end++;
        else list.push({part,start:offset,end:offset+1});
      }
    }
    return list;
  }
  // Highlight ranges never split the source spans used for bookmarks, or edit
  // CodeMirror's managed DOM. Each visible window owns its own ranges.
  function range(nodes,view,{part,start,end}) {
    const el=nodes.get(part.at);
    const node=(part.linked && el ? $("span",el)||el : el)?.firstChild;
    const r=document.createRange();
    if (node?.nodeType===Node.TEXT_NODE && node.length>=end) {
      r.setStart(node,start); r.setEnd(node,end);
      return r;
    }
    if (!view) return;
    const at=part.linked ? view.state.doc.toString().indexOf(part.text,part.at) : part.at;
    if (at<0 || at+start<view.viewport.from || at+end>view.viewport.to) return;
    const a=view.domAtPos(at+start,1), b=view.domAtPos(at+end,-1);
    r.setStart(a.node,a.offset); r.setEnd(b.node,b.offset);
    return r;
  }
  function flush() {
    const all=new Highlight(), active=new Highlight();
    for (const frame of $$(".reader")) {
      const req=requests.get(frame);
      if (!req) continue;
      for (const r of req.others) all.add(r);
      for (const r of req.current) active.add(r);
    }
    CSS.highlights.set("f16-body-match",all);
    CSS.highlights.set("f16-body-current",active);
  }
  function clear(frame) {
    if (requests.delete(frame)) flush();
  }
  function show(w,row,spot,jump=false) {
    const frame=frameOf(w.num), hit=row.hits[spot];
    if (!frame || w.page.id!==row.object.docId || (jump && !hit)) return;
    const pane=$(".reading",frame), view=editors.get($(".md",frame));
    const req={current:[],others:[]};
    requests.set(frame,req);
    function paintRanges() {
      if (!frame.isConnected || requests.get(frame)!==req) return;
      req.current=[];req.others=[];
      const nodes=new Map();
      for (const el of $$(".markdown [data-md-from],.markdown [data-link-at]",frame)) {
        if (!el.closest(".note-embed")) nodes.set(+(el.dataset.mdFrom ?? el.dataset.linkAt),el);
      }
      row.hits.forEach((h,i)=>{
        for (const piece of pieces(h)) {
          const r=range(nodes,view,piece);
          if (r) (i===spot ? req.current : req.others).push(r);
        }
      });
      flush();
      if (!jump || !req.current.length) return;
      const first=req.current[0];
      const container=first.startContainer.parentElement;
      for (let n=container;n && n!==pane;n=n.parentElement) if (n.matches("details")) n.open=true;
      const rect=first.getBoundingClientRect(), box=pane.getBoundingClientRect();
      if (rect.height) {
        if (rect.top<box.top+8 || rect.bottom>box.bottom-8)
          pane.scrollTop+=rect.top-box.top-box.height*.35;
        jump=false;
      }
    }
    req.update=paintRanges;
    if (jump && view) {
      const at=pieces(hit)[0].part.at;
      pane.scrollTop+=view.documentTop+view.lineBlockAt(at).top-pane.getBoundingClientRect().top-pane.clientHeight*.35;
      view.requestMeasure();
    }
    paintRanges();
    if (jump && view) requestAnimationFrame(()=>requestAnimationFrame(paintRanges));
  }
  function viewport(frame) {
    const req=requests.get(frame);
    if (req) requestAnimationFrame(req.update);
  }
  function reset() {
    CSS.highlights.delete("f16-body-match");
    CSS.highlights.delete("f16-body-current");
  }
  return {query,snippet,show,viewport,clear,reset};
})();
