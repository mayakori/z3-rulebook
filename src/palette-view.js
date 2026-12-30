import { $, $$, e, ic } from "./common.js";
import { clearReaderMatches, paintReaderMatches, revealReaderMatch } from "./reader-search.js";

// Encoded before insertion. Match offsets always refer to the source text.
function snippet(hit,cache) {
  const points = new Set(hit.indices);
  const text = cache?.get(hit.text) || [...hit.text];
  cache?.set(hit.text,text);
  const start = Math.max(0,hit.indices[0]-(cache ? 12 : 32));
  const end = Math.min(text.length,hit.indices.at(-1)+48);
  return (start ? "…" : "") + text.slice(start,end).map((ch,i) =>
    points.has(start+i) ? "<mark>"+e(ch)+"</mark>" : e(ch)).join("") + (end<text.length ? "…" : "");
}

export function mountPalette(reader) {
  const host = $("#command-palette");
  host.innerHTML = `<div class="palette-line">
    <button type="button" id="palette-tool"></button>
    <input id="palette-query" type="text" maxlength="1024" autocomplete="off" spellcheck="false"
      aria-describedby="palette-key-tip" aria-keyshortcuts="Tab">
    <span id="palette-key-tip" class="rg-sr">${reader ? "Tab으로 고급 검색과 Codex 입력을 전환합니다." : "Tab으로 명령, 고급 검색, Codex 입력을 순환합니다."} Esc로 닫습니다.</span>
    <kbd id="palette-key"></kbd>
    </div><div id="palette-popup" hidden><div id="palette-count"></div>
    <div id="palette-results" role="listbox" aria-label="후보"></div></div>
    <span id="palette-feedback" role="status" class="rg-sr"></span>`;
  const input = $("#palette-query"), tool = $("#palette-tool"), list = $("#palette-results");
  const popup = $("#palette-popup"), count = $("#palette-count"), key = $("#palette-key");
  const bar = host.closest(".titlebar") || $(".rg-window");
  const scene = $(".rg-scene");
  const project = bar.querySelector(".project-slot");
  const controls = bar.querySelector("[data-action=minimize]");
  function layout() {
    const rect = bar.getBoundingClientRect();
    if (!rect.width) return;
    const right = controls ? controls.getBoundingClientRect().left : rect.right;
    let start, end;
    if (reader) {
      const room = Math.min(rect.width/2-240, right-rect.left-rect.width/2-140);
      const expanded = host.hasAttribute("data-open");
      host.classList.toggle("small-reader",room<84);
      if (room<84) {
        if (!expanded) {
          host.classList.add("keys-only");
          return;
        }
        start=rect.left+2;
        end=right-2;
      } else {
        start=rect.left+rect.width/2-Math.min(room,245);
        end=rect.left+rect.width/2+Math.min(room,245);
      }
    } else {
      const canvas = scene.getBoundingClientRect();
      // Ctrl+B hides the library, but its folder picker stays in the title bar.
      start=Math.max(canvas.left,project?.getBoundingClientRect().right ?? rect.left);
      end=canvas.right;
      // A wide inspector can leave the canvas narrower than the folder header.
      if (end-start<90) end=Math.max(end,Math.min(right,start+320));
      host.style.setProperty("--caption-reserve",Math.max(0,end-right)+"px");
      host.style.setProperty("--palette-limit",Math.max(32,canvas.height-118)+"px");
      host.classList.toggle("short-board",canvas.height<250);
    }
    host.classList.toggle("keys-only",end-start<30);
    host.style.left=Math.max(0,start-rect.left)+"px";
    host.style.width=Math.max(0,end-start)+"px";
  }
  const observer = new ResizeObserver(layout);
  for (const el of [bar,scene,project,controls,$("#library"),$("#rg-inspect")]) if (el) observer.observe(el);
  window.addEventListener("app-zoom",layout);
  window.addEventListener("pagehide",()=>{
    observer.disconnect();
    window.removeEventListener("app-zoom",layout);
  },{once:true});
  function describe(mode, shortcut, expanded) {
    const find = mode==="find" || (!mode && reader), draft = mode==="codex";
    const name = draft ? "Codex 입력 · 초안만 작성" : find ? "고급 검색" : "커맨드 팔레트";
    host.dataset.mode=draft ? "codex" : find ? "find" : "command";
    host.toggleAttribute("data-open",!!mode);
    input.placeholder = !mode ? (reader ? "이 창에서 찾기" : "명령 또는 노드 찾기") :
      draft ? "요청 초안 입력" : find ? "현재 창에서 찾기" : mode==="remove" ? "시트에서 제거할 노드 선택" :
      mode==="add" ? "추가할 노드 또는 명제 선택" : "";
    tool.innerHTML=ic(draft ? "terminal" : find ? "search" : "right");
    tool.title=reader ? (draft ? "고급 검색으로 전환" : "Codex 입력으로 전환") :
      find || draft ? "커맨드 팔레트로 전환" : "고급 검색으로 전환";
    tool.setAttribute("aria-label",tool.title);
    key.hidden=!!mode || !shortcut;
    key.textContent=shortcut;
    input.setAttribute("aria-label",!mode && reader ? "고급 검색" : name);
    input.setAttribute("role",draft ? "textbox" : "combobox");
    input.removeAttribute("aria-activedescendant");
    if (draft) {
      input.removeAttribute("aria-controls");
      input.removeAttribute("aria-expanded");
      input.removeAttribute("aria-autocomplete");
    } else {
      input.setAttribute("aria-controls",list.id);
      input.setAttribute("aria-expanded",String(expanded));
      input.setAttribute("aria-autocomplete","list");
    }
    popup.hidden=!expanded;
    count.hidden=!find;
    if (!expanded) list.replaceChildren();
    layout();
  }
  function show(rows, mode, text, expanded) {
    if (mode==="find") count.textContent = text.trim() ? "고급 검색 · "+rows.filter(r=>!r.disabled).length+"건" : "최근 검색";
    const offset = list.scrollTop;
    // A long paragraph can contribute many rows. Split it into code points once.
    const excerpts = reader ? new Map() : null;
    list.innerHTML = rows.map((r,i)=>{
      const attr = `id="palette-opt-${i}" role="option" data-option="${i}" aria-selected="false" aria-disabled="${!!r.disabled}"`;
      if (r.command || r.previous) {
        const binding = (r.key || "").split("+").filter(Boolean).map(k=>"<kbd>"+e(k)+"</kbd>").join(" + ");
        return `<div ${attr} class="palette-option${r.divider?" split":""}" ${r.command?'data-operation="'+r.command+'"':""}>
          <span class="palette-group">${e(r.previous ? "다시 찾기" : r.group)}</span>
          <span class="palette-name">${e(r.previous ? r.text : r.name)}</span>
          ${binding ? "<small>"+binding+"</small>" : ""}
          ${r.section ? "<small>"+e(r.section)+"</small>" : ""}
          ${r.previous ? '<button type="button" data-forget tabindex="-1" aria-label="검색어 삭제" title="검색어 삭제">'+ic("trash")+'</button>' : ""}
        </div>`;
      }
      const [first,...others] = r.hits;
      const opened = expanded.has(r.id);
      const title = first?.field==="name" ? snippet(first,excerpts) : e(r.doc.name);
      const hint = r.context && r.context!==r.doc.file ? r.context+" · "+r.doc.file : r.doc.file;
      const position = r.occurrences>1 ? `<small>${r.occurrence+1} / ${r.occurrences}</small>` : "";
      const extra = r.disabled ? "삭제됨" : others.length ?
        `<button type="button" data-more tabindex="-1" aria-expanded="${opened}">${opened?"접기":"외 "+others.length+"곳"}</button>` : position;
      return `<div ${attr} data-result="${e(r.id)}" class="palette-option">
        <span class="palette-group">${mode==="remove" ? "시트에서 제거" : r.kind}</span>
        <span class="palette-name" title="${e(hint)}">${title}<small>${e(r.context)}</small></span>${extra}
        ${first && first.field!=="name" ? '<span class="palette-snippet" data-hit="0">'+snippet(first,excerpts)+'</span>' : ""}
        ${opened ? others.map((hit,i)=>'<span class="palette-snippet" data-hit="'+(i+1)+'">'+snippet(hit)+'</span>').join("") : ""}
        </div>`;
    }).join("") || '<div class="palette-none">'+(text.trim() ? "결과 없음" : "검색어를 입력하세요")+"</div>";
    list.scrollTop=offset;
  }
  function select(index, scroll) {
    const old=list.querySelector('[aria-selected=true]');
    old?.setAttribute("aria-selected","false");
    const el=list.children[index];
    if (!el?.hasAttribute("data-option") || popup.hidden) return;
    el.setAttribute("aria-selected","true");
    input.setAttribute("aria-activedescendant",el.id);
    if (scroll) {
      const r=el.getBoundingClientRect(), box=list.getBoundingClientRect();
      if (r.top<box.top) list.scrollTop-=box.top-r.top;
      else if (r.bottom>box.bottom) list.scrollTop+=r.bottom-box.bottom;
    }
  }
  return {host,input,tool,popup,list,layout,describe,show,select};
}

export function clearMatches() {
  clearReaderMatches();
  for (const el of $$(".palette-found")) el.classList.remove("palette-found");
  for (const m of $$("mark.palette-hit")) {
    const parent=m.parentElement;
    m.replaceWith(m.textContent);
    parent.normalize();
  }
  $("#palette-evidence")?.remove();
}

function highlightText(container,hits,chosen) {
  let destination;
  const walker=document.createTreeWalker(container,NodeFilter.SHOW_TEXT);
  const parts=[];
  while (walker.nextNode()) parts.push(walker.currentNode);
  for (const node of parts) {
    const targets=new Set();
    let start;
    for (const hit of hits) {
      const at=node.data.indexOf(hit.text);
      if (at<0) continue;
      const offset=[...node.data.slice(0,at)].length;
      for(const i of hit.indices) targets.add(offset+i);
      if (hit===chosen) start=offset+hit.indices[0];
    }
    if (!targets.size) continue;
    const fragment=document.createDocumentFragment();
    let child;
    for (const [i,ch] of [...node.data].entries()) {
      const tag=targets.has(i);
      if (!child || i===start || tag!==(child.nodeType===Node.ELEMENT_NODE)) {
        child = tag ? document.createElement("mark") : document.createTextNode("");
        if (tag) child.className="palette-hit";
        fragment.append(child);
      }
      if (i===start) destination=child;
      child.textContent+=ch;
    }
    node.replaceWith(fragment);
  }
  return destination;
}

export function highlightResult(row,reader,scroll,spot=0,results=[row]) {
  const {id,doc}=row;
  const chosen=row.hits[spot] || row.hits[0];
  const hits=reader ? results.filter(r=>!r.disabled && !r.section?.title)
    .flatMap(r=>r.hits).filter(h=>h.block===undefined) : row.hits;
  const target = (selector,key)=>$$(selector).find(el=>el.dataset[key]===id);
  const destinations=[];
  if (reader) {
    if (hits.some(hit=>hit.field==="name")) destinations.push($("#document-title"));
    if (hits.some(hit=>hit.field==="text" || hit.field==="formula")) destinations.push($(".facts"));
  } else if (doc.kind==="node") {
    const elements=$("#elements-tab")?.getAttribute("aria-selected")==="true";
    destinations.push(target("[data-el]","el") || (elements && target("[data-list]","list")));
  } else {
    destinations.push(target("[data-wire]","wire"),target("[data-mark]","mark"),
      target("[data-rule]","rule"));
  }
  // A folded library keeps its buttons in the DOM. They cannot show a hit.
  const found=destinations.filter(el=>el && !el.closest("[hidden]"));
  for(const el of found) el.classList.add("palette-found");
  // Never treat a repeated card value, a graph label or a table cell as
  // the source of a match. Offsets belong to one indexed field.
  let destination;
  function paint(el,field) {
    if (!el) return;
    const local=hits.filter(hit=>hit.field===field);
    if (local.length) destination=highlightText(el,local,chosen) || destination;
  }
  if (reader) {
    paint($("#document-title"),"name");
    paint($(".facts .original"),"text");
    for (const el of $$(".facts .incident > p, .facts .line > p:not(.original)")) paint(el,"formula");
    if (paintReaderMatches(results,chosen,scroll)) return;
  } else if (doc.kind==="node") {
    for (const el of found) paint(el.querySelector(".rg-node-name,.entry-name"),"name");
  } else {
    const rule=found.find(el=>el.hasAttribute("data-rule"));
    paint(rule?.querySelector(".rg-rule-line"),"name");
    paint(rule?.querySelector(".rg-rule-caption"),"text");
  }
  const panel=reader ? $(".facts") : $("#rg-inspect-body");
  // A match can belong to an unplaced node or to another representative.
  // Render the original excerpt without changing the selection.
  if (panel && !destination) {
    const box=document.createElement("div");
    box.id="palette-evidence";
    const title=hits.find(hit=>hit.field==="name");
    const match=chosen.field==="name" ? hits.find(hit=>hit.field!=="name") : chosen;
    const detail=match ? snippet(match) : e(doc.kind==="node" ? doc.intro?.definition || doc.file : doc.text);
    box.innerHTML=`<strong>${title ? snippet(title) : e(doc.name)}</strong><div>${detail}</div>`;
    if (!reader) box.innerHTML+=`<button type="button" ${doc.kind==="node"?"data-node-open":"data-open"}="${e(id)}" aria-label="상세 창 열기">${ic("pop")}</button>`;
    panel.prepend(box);
  }
  if (scroll) {
    const target=$("#palette-evidence") || destination || found.at(-1);
    if (reader) revealReaderMatch(target);
    else if (!target?.closest("#rg-board")) target?.scrollIntoView?.({block:"nearest"});
  }
}
