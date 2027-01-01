import { documents } from "./codex.js";
import { readOffset, sourcePoint } from "./reader-markdown.js";

const element=node=>node?.nodeType===Node.TEXT_NODE ? node.parentElement : node;
const block="td,th,p,li,h1,h2,h3,h4,h5,h6,pre,blockquote";
const fact=".verdict,.query-row,#document-title,#reader-verdict,#statement";
function boundary(node,offset,end) {
  const direct=readOffset(node,offset);
  if (direct!=null) return direct;
  const child=node.childNodes[offset-(end?1:0)];
  if (!child) return null;
  const spans=child.querySelectorAll?.("[data-md-from]");
  const span=element(child)?.closest("[data-md-from]") || spans?.[end?spans.length-1:0];
  return span ? readOffset(span,end?1:0) : null;
}

function passage(part,from,to,kind="excerpt",column) {
  if (!part || from==null || to==null || from>=to || !part.body?.slice(from,to).trim()) return [];
  if (part.conflict || part.error) return [];
  const {id,name,file,contentVersion}=part;
  const ref={kind,id,name,file,from:sourcePoint(part,from),to:sourcePoint(part,to),column};
  return [{ref,text:part.body.slice(from,to),contentVersion}];
}
function markdown(part,target,range) {
  const cell=target.closest("td,th");
  const row=cell?.closest("tr");
  const headers=row?.closest("table").tHead?.rows[0]?.cells;
  if (range) {
    const {startContainer:a,startOffset:i,endContainer:b,endOffset:j}=range;
    const first=element(a).closest(block);
    if (!first || first!==element(b).closest(block) || first.closest(".note-embed")) return [];
    return passage(part,boundary(a,i,false),boundary(b,j,true),cell?"cell":"excerpt",
      cell ? headers?.[cell.cellIndex]?.textContent || "열 "+(cell.cellIndex+1) : undefined);
  }
  const item=row || target.closest(block);
  if (!item || item.closest(".note-embed")) return [];
  const spans=item.querySelectorAll("[data-md-from]");
  if (!spans.length) return [];
  const batch=passage(part,readOffset(spans[0],0),readOffset(spans[spans.length-1],1),row?"row":"excerpt");
  if (row && batch.length) {
    batch[0].text=Array.from(row.cells,(c,i)=>(headers?.[i]?.textContent || "열 "+(i+1))+" "+c.textContent).join(" · ");
  }
  return batch;
}

function check(data,target) {
  const {report,doc}=data;
  const z=report.z3;
  const section=target.closest(".verdict,.query-row");
  const queryId=section?.dataset.query || undefined;
  const issue=report.issues.find(i=>i.queryId===queryId && i.targets.includes(doc.id));
  const q=z?.queries?.[queryId];
  const calculation=!!target.closest(".comparison");
  const field=calculation?"계산 근거":"판정";
  const name=section?.classList.contains("query-row") ? section.firstElementChild.textContent : doc.name;
  const text=calculation ? issue?.evidence : [issue?.message,q?.result,q?.reason].filter(Boolean).join(" · ");
  if (!text) return [];
  // Some example reports declare their provenance only in an accompanying note.
  const mock=z?.mock ?? report.mock ?? data.extras?.some(p=>/이 폴더의 (?:판정|검사)[^\n.]*모의 자료/.test(p.body));
  return [{ref:{kind:"check",id:doc.id,name:name+" · "+field,file:".gamerules/verification.json",
    queryId,field,runId:z?.runId || report.runId,mock},text}];
}

export function readerAttachments({current,visible,view,parts}) {
  let clicked;
  document.addEventListener("pointerdown",ev=>{
    if (!ev.target.closest("#command-palette,#reader-menu"))
      clicked=ev.target.closest(".comparison,"+fact+",td,th");
  },true);
  function selection(target) {
    const data=current();
    if (!data) return [];
    const cm=view();
    const sel=document.getSelection();
    const range=sel?.rangeCount && !sel.isCollapsed && sel.getRangeAt(0);
    const start=range && element(range.startContainer);
    const pointed=target || start || (clicked?.isConnected && clicked) || document.activeElement;
    if (pointed.closest("#command-palette")) return [];
    if (pointed.closest(".markdown-host")) {
      const part=visible();
      if (cm) {
        const {from,to}=cm.state.selection.main;
        if (cm.state.doc.lineAt(from).number!==cm.state.doc.lineAt(to).number) return [];
        return passage(part,from,to);
      }
      const selected=range && (!target || range.intersectsNode(target));
      return markdown(part,selected?start:pointed,selected?range:null);
    }
    if (pointed.closest(".query-row,.verdict")) return check(data,pointed);
    if (pointed.closest("#document-title,#statement,#reader-verdict")) {
      return documents([data.doc.id],new Map([...data.nodes,data.doc].map(d=>[d.id,d])));
    }
    return [];
  }
  function changed(item) {
    const {ref,contentVersion}=item;
    const data=current();
    if (ref.kind==="check") return data.report.state!=="complete" ||
      ref.runId!==(data.report.z3?.runId || data.report.runId);
    if (contentVersion) {
      const part=parts().find(p=>p.id===ref.id);
      return part ? part.error || part.conflict || part.contentVersion!==contentVersion :
        !data.documents?.some(d=>d.id===ref.id);
    }
    if (ref.id!==data.doc.id) return !data.documents?.some(d=>d.id===ref.id);
    const [live]=documents([ref.id],new Map([...data.nodes,data.doc].map(d=>[d.id,d])));
    return JSON.stringify(item)!==JSON.stringify(live);
  }
  return {selection,changed};
}
