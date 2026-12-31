import { e } from "./common.js";

// Only present a comparison when the entire report has this shape. The
// amount over the limit comes from the message, never from evaluating text.
const number=String.raw`\d+(?:\.\d+)?`;
const quantity=String.raw`${number} \k<unit>`;
const outputComparison=new RegExp(
  String.raw`^각 (?<count>\d+대), (?<base>기본 ${number} (?<unit>[\p{L}/]+))에 (?<rate>${number}%) (?<effect>[\p{L}]+)\. `+
  String.raw`(?<subject>[^<>=()]+?) (?<actual>${quantity}) > (?<limit>[\p{L} ]*상한) (?<cap>${quantity}) `+
  String.raw`\((?<formula>(?<other>[^<>=()]+?) (?<baseline>${quantity}) \+ ${quantity} × \k<count>)\)\.$`,"du");

export function excessComparison({doc,nodes,issue,query,sources,link}){
  if(issue.kind!=="violation" || query?.kind!=="counterexample" || query.target!==doc.id ||
    query.result!=="sat" || query.reason || !query.model)return;
  const match=outputComparison.exec(issue.evidence);
  const message=/^(.+) (\d+(?:\.\d+)? ([\p{L}/]+)) 초과합니다\.$/u.exec(issue.message);
  const metric=doc.name.match(/^(.+) 상한$/u)?.[1];
  if(!match || !message || !metric)return;
  const {subject,actual,unit,count,rate,effect,other,baseline,limit}=match.groups;
  if(message[3]!==unit || !["이","가"].some(p=>message[1]===`${subject}${p} ${doc.name}을`))return;

  const fields=Object.values(query.model);
  function measured(name,value){
    const participants=nodes.filter(n=>!n.conflict && n.name===name && doc.nodes?.includes(n.id));
    return participants.length===1 && fields.some(f=>f.nodeId===participants[0].id &&
      f.unit===unit && f.value+" "+f.unit===value &&
      (f.label===name+" "+metric || f.label===name+" 총"+metric));
  }
  if(!measured(subject,actual) || !measured(other,baseline) ||
    !fields.some(f=>f.unit==="대" && f.value+f.unit===count))return;
  const factors=fields.filter(f=>f.unit==="%" && f.value+f.unit===rate);
  if(factors.length!==1)return;
  const linked=sources.filter(d=>d.name.startsWith(effect) && d.nodes?.includes(factors[0].nodeId));
  const source=linked.length===1 && linked[0];

  // Keep original code-point offsets for F09-A, including identical numbers
  // in different positions. A link may add words after the matching prefix.
  function part(key,html=e(match.groups[key])){
    const start=[...issue.evidence.slice(0,match.indices.groups[key][0])].length;
    return `<span data-from="${start}" data-length="${[...match.groups[key]].length}">${html}</span>`;
  }
  const adjustment=source
    ? `${part("effect",link(source))} ${part("rate")} 적용`
    : `${part("rate")} ${part("effect")}`;
  return {source,html:
    `<strong>${e(limit)}보다 <span class="bad">${e(message[2])}</span> 높습니다.</strong>
    <div class="comparison" data-evidence="${e(issue.evidence)}">
      <p class="count">설비별 ${part("count")} 기준</p>
      <dl>
        <div class="measure"><dt>${part("subject")} ${e(metric)}</dt><dd>${part("actual")}</dd>
          <dd class="condition">${part("base")}에 ${adjustment}</dd></div>
        <div class="measure"><dt>${part("limit")}</dt><dd>${part("cap")}</dd>
          <dd class="condition">${part("formula")}</dd></div>
      </dl>
    </div>`};
}
