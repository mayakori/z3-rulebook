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
  if(fields.some(f=>f.step!==undefined))return;
  function measured(name,value){
    const participants=nodes.filter(n=>!n.conflict && n.name===name && doc.nodes?.includes(n.id));
    if(participants.length!==1)return;
    const readings=fields.filter(f=>f.nodeId===participants[0].id && f.unit===unit &&
      (f.label===name+" "+metric || f.label===name+" 총"+metric));
    if(readings.length===1 && readings[0].value+" "+unit===value)return participants[0];
  }
  const output=measured(subject,actual);
  const counts=fields.filter(f=>f.unit==="대");
  const rates=fields.filter(f=>f.unit==="%");
  if(!output || subject===other || !measured(other,baseline) ||
    counts.length!==1 || counts[0].value+"대"!==count ||
    rates.length!==1 || rates[0].value+"%"!==rate)return;
  const [factor]=rates;
  if(fields.some(f=>f.sort==="Bool" && f.nodeId===factor.nodeId && f.label===effect+" 적용" &&
    !/^true$/i.test(f.value)))return;

  // A similarly named rule about costs or prerequisites is still a useful
  // reference, but it must not be presented as the source of this rate.
  const linked=sources.filter(d=>d.name===effect+" 효과" && factor.label.includes(effect+"율") &&
    d.nodes?.includes(factor.nodeId) && d.nodes.includes(output.id) &&
    d.text?.match(/[+-]?\d+(?:\.\d+)?%/g)?.join()===rate);
  const source=linked.length===1 ? linked[0] : null;

  // Keep original code-point offsets for F09-A, including identical numbers
  // in different positions. A link may add words after the matching prefix.
  function part(key,html=e(match.groups[key])){
    const start=[...issue.evidence.slice(0,match.indices.groups[key][0])].length;
    return `<span data-from="${start}" data-length="${[...match.groups[key]].length}">${html}</span>`;
  }
  const adjustment=source
    ? `${part("effect",link(source))} ${part("rate")}`
    : `${part("rate")} ${part("effect")}`;
  return {source,html:
    `<strong>${e(limit)}보다 <span class="bad">${e(message[2])}</span> 높습니다.</strong>
    <div class="comparison" data-evidence="${e(issue.evidence)}">
      <p class="count">설비별 ${part("count")} 기준</p>
      <dl>
        <div class="measure"><dt>${part("subject")} ${e(metric)}</dt><dd>${part("actual")}</dd>
          <dd class="condition">${part("base")} · ${adjustment}</dd></div>
        <div class="measure"><dt>${part("limit")}</dt><dd>${part("cap")}</dd>
          <dd class="condition">${part("formula")}</dd></div>
      </dl>
    </div>`};
}
