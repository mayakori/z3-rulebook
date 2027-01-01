import { $, e, ic } from "./common.js";
import { art, badge, evidence, problemName } from "./project.js";
import { solverReport } from "./verification.js";
import { excessComparison } from "./reader-verdict.js";

const heading=(icon,text)=>`<h2${icon==="warn"?' class="has-issue"':""}>${ic(icon)}${e(text)}</h2>`;
const hasIssue=ev=>ev.target.length>0;
const proofLabels={relatedHeading:"이 명제를 참조한 검증",sourceLabel:""};
function link(doc) {
  const hint=[doc.file,doc.value,"클릭은 현재 창에서, Ctrl+클릭은 새 창에서 열기"].filter(Boolean).join(" · ");
  return `<button data-doc-link="${e(doc.id)}" class="jump doc-link" title="${e(hint)}"
    aria-haspopup="menu"${doc.kind==="node"?' data-node="true"':""}><span>${e(doc.name)}</span></button>`;
}

// Consume the entire longest known name even if that name is ambiguous or
// outside this claim. Its prefix cannot identify a different participant.
function original({doc,nodes,documents=[]}) {
  const text=doc.text || "";
  const names=new Set([...nodes,...documents.filter(d=>d.kind==="node")].map(n=>n.name).filter(Boolean));
  const ordered=[...names].sort((a,b)=>b.length-a.length);
  const participants=nodes.filter(n=>doc.nodes?.includes(n.id) && !n.conflict);
  let start=0,html="";
  for(let at=0;at<text.length;){
    const name=ordered.find(n=>text.startsWith(n,at));
    if(!name){at++;continue;}
    const candidates=participants.filter(n=>n.name===name);
    const end=at+name.length;
    if(candidates.length!==1){at=end;continue;}
    const suffix=text.slice(end).match(/^[가-힣]+/)?.[0] || "";
    html+=e(text.slice(start,at))+`<span class="mention">${link({...candidates[0],kind:"node"})}${e(suffix)}</span>`;
    start=at=end+suffix.length;
  }
  return html+e(text.slice(start));
}

function verdict(ev) {
  const el=$("#reader-verdict");
  el.hidden=!ev;
  el.replaceChildren();
  el.removeAttribute("aria-label");
  el.removeAttribute("role");
  el.removeAttribute("title");
  if(!ev)return;
  const violation=hasIssue(ev);
  const title=violation ? (ev.target[0].kind==="violation"?"위반":problemName(ev.target[0]))
    : ev.related.length && ev.tone!=="warn" ? "관련 근거" : ev.label;
  el.className="badge "+(violation?"bad":ev.tone);
  el.setAttribute("aria-label",title);
  el.title=title;
  if(violation){
    el.setAttribute("role","img");
    el.innerHTML=ic("warn");
  } else el.textContent=title;
}

function references(rows,report) {
  return rows.map(d=>`<section class="related claim-link">${link(d)}${badge(evidence(report,d.id))}
    <p>${e(d.text || "")}</p></section>`).join("");
}

function facts({doc,related,nodes},report,ev) {
  if(doc.kind==="node"){
    const claims=(kind,title)=>{
      const rows=related.filter(d=>d.kind===kind);
      return rows.length ? heading("page",title)+references(rows,report):"";
    };
    return heading("layers","노드 정보")+`<section class="line"><div class="value">${art(doc)}
      ${e(doc.category || "미분류")}<b>${e(doc.value || "")}</b></div>
      <p>${e(doc.intro?.definition || "")}</p></section>`+
      claims("definition","정의 명제")+claims("relation","관련 명제");
  }
  if(doc.kind==="note")return heading("link","참조하는 명제")+
    (references(related,report) || '<p class="line muted">참조하는 명제가 없습니다.</p>');
  const byId=new Map([doc,...related].map(d=>[d.id,d]));
  const basis=new Set();
  const binding=report.z3?.bindings?.[doc.id];
  const detailed=binding?.scopes?.length && binding.scopes.every(id=>report.z3.scopes?.[id]);
  const summary=ev.target.map(issue=>{
    const q=report.z3?.queries?.[issue.queryId];
    const sources=[...issue.targets,...issue.related].filter(id=>id!==doc.id).map(id=>byId.get(id)).filter(Boolean);
    for(const source of sources)basis.add(source.id);
    const comparison=detailed && excessComparison({doc,nodes,issue,query:q,sources,link});
    const scope=(!comparison || binding.scopes.length>1) && report.z3?.scopes?.[q?.scope]?.context;
    const result=comparison?.html || `<strong class="bad">${e(issue.message || problemName(issue))}</strong>
      ${issue.evidence?`<p class="comparison">${e(issue.evidence)}</p>`:""}`;
    const context=[scope,binding?.when!=="항상" && binding?.when].filter(Boolean);
    const links=sources.filter(d=>d!==comparison?.source);
    return `<section data-run="${e(report.z3?.runId || report.runId || "")}" data-query="${e(issue.queryId || "")}" class="line verdict${comparison?" excess":""}">${result}
      ${context.map(text=>`<p class="context">${e(text)}</p>`).join("")}
      ${links.length?`<div class="basis">${links.map(link).join(" ")}</div>`:""}</section>`;
  }).join("");
  // A completed report's message counts issues across the entire folder.
  // Only an unavailable report has a reason common to every claim.
  const reason=report.state==="complete" ? ev.check?.detail : report.message;
  const details=detailed ? solverReport(report,byId,doc.id,proofLabels)
    : `<section class="line">${e(reason || ev.label)}</section>`;
  const missing=(doc.nodes||[]).filter(id=>!nodes.some(n=>n.id===id))
    .map(id=>`<p class="line warn">참조 누락 · ${e(id)}</p>`).join("");
  const rest=related.filter(doc=>!basis.has(doc.id));
  return heading(hasIssue(ev)?"warn":"check","검증 결과")+(summary || `<section class="line"><strong class="${ev.tone}">${ev.label}</strong>
      ${reason && reason!==ev.label?`<p>${e(reason)}</p>`:""}</section>`)+
    ev.related.map(issue=>`<section class="line"><strong>${proofLabels.relatedHeading}</strong><p>${e(issue.message)}</p></section>`).join("")+
    `<details class="proof-details"><summary>${ic("right")}검증 상세</summary>${details}
      <section class="line related-links">${nodes.filter(n=>doc.nodes?.includes(n.id)).map(n=>link({...n,kind:"node"})).join(" ")}</section>
    </details>`+missing+(rest.length?heading("link","함께 볼 명제")+references(rest,report):"");
}

export function renderFacts(data) {
  const {doc}=data;
  const report=data.report.state==="complete" ? data.report : {...data.report,issues:[],checks:{},z3:null};
  const claim=!["node","note"].includes(doc.kind);
  const ev=claim && evidence(report,doc.id);
  verdict(ev);
  $("#statement").hidden=!claim;
  $("#statement .original").innerHTML=claim ? original(data) : "";
  $(".facts").innerHTML=facts(data,report,ev);
  for (const old of $(".facts").querySelectorAll("[data-open]")){
    old.dataset.docLink=old.dataset.open;
    delete old.dataset.open;
    old.classList.add("doc-link");
    old.querySelector("svg")?.remove();
  }
}
