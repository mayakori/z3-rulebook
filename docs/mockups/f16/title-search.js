// F16: each simulated reader has its own F09-B title field. See
// src/palette-view.js (mountPalette) and src/palette.js at c071681.
const titleFind = (() => {
  const history = [];
  let dock, commandFrom, press, suppressed;
  const boxFor = w => $(".title-field",frameOf(w.num));
  const owner = el => windows.get(+el.closest(".reader")?.dataset.win);
  const query = box => $(".find-query",box);
  const popup = box => $(".find-popup",box);
  const results = box => $(".find-results",box);
  const commands = [
    ["위반 근거 보기","검증 결과",'[data-new="c"]'],
    ["즐겨찾기 보기","노드 리스트",'[data-tab="1"]'],
    ["최근 방문 보기","노드 리스트",'[data-tab="2"]'],
    ["설정 열기","설정","#open-settings"],
  ];
  function field(num) {
    const id = "find-options-"+num;
    return `<div class="title-field" role="group" aria-label="상세 창 고급 검색" data-mode="command">
      <div class="palette-line">
        <button class="find-start" aria-label="커맨드 팔레트로 전환" title="커맨드 팔레트로 전환" aria-keyshortcuts="Control+P">${ic("search")}</button>
        <input class="find-query" type="text" maxlength="1024" aria-label="고급 검색" placeholder="이 창에서 찾기"
          aria-keyshortcuts="Control+F Tab" autocomplete="off" spellcheck="false" role="combobox"
          aria-autocomplete="list" aria-controls="${id}" aria-expanded="false" aria-describedby="${id}-tip">
        <span class="rg-sr" id="${id}-tip">Tab으로 명령, 고급 검색, Codex 입력을 순환합니다. Esc로 닫습니다.</span>
        <kbd class="find-key">Ctrl+F</kbd>
      </div>
      <div class="find-popup" hidden>
        <div class="find-scope" role="status"></div>
        <div class="find-results" role="listbox" id="${id}" aria-label="후보"></div>
      </div>
    </div>`;
  }

  // Use the actual caption track, including its narrow-window button widths.
  function layout(box) {
    const bar=box.closest(".titlebar");
    if (!bar) return;
    const rect=bar.getBoundingClientRect();
    if (!rect.width) return;
    const right=$('[data-act="min"]',bar).getBoundingClientRect().left-rect.left;
    const room=Math.min(rect.width/2-240,right-rect.width/2-140);
    const small=room<84, half=Math.min(room,245);
    const start=small ? 2 : rect.width/2-half;
    const end=small ? right-2 : rect.width/2+half;
    const hidden=(small && !box.hasAttribute("data-open")) || end-start<30;
    box.classList.toggle("keys-only",hidden);
    box.classList.toggle("small-reader",small);
    box.style.left=start+"px";
    box.style.width=Math.max(0,end-start)+"px";
    $(".strip",bar).inert=small && !hidden;
    if (small) bar.style.removeProperty("--field-start");
    else bar.style.setProperty("--field-start",start+"px");
  }
  function resize() {
    for (const box of $$(".reader .title-field")) layout(box);
  }

  // Preserve text offsets through inline document buttons and number/unit tags.
  // The comparison contains visual labels in <small>, not part of the formula.
  function target(el) {
    const walker = document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
    const parts = [];
    let text = "";
    for (let n=walker.nextNode(); n; n=walker.nextNode()) {
      if (n.parentElement.closest("small") || (n.parentElement===el && el.matches(".comparison") && !n.data.trim())) continue;
      const op=n.parentElement.matches(".comparison > b");
      if (op) text+=" ";
      parts.push({n,offset:text.length});
      text+=n.data;
      if (op) text+=" ";
    }
    return {el,parts,text};
  }
  function objects(w) {
    const frame=frameOf(w.num), id=hostOf(w.page), d=docs[id], items=[];
    function add(id,name,body,result) {
      if (!name || problem(id)) return;
      const item={id,fields:{}};
      for (const [field,el] of Object.entries({name,body,result})) {
        if (!el) continue;
        const data=target(el);
        item.fields[field]=data;
        item[field]=data.text;
      }
      items.push(item);
    }
    if (d.nodes || d.art) add(id,$(".reader-id h2",frame),$(".statement .original",frame),$(".comparison",frame));
    for (const row of $$("[data-find-id]",frame)) add(row.dataset.findId,$(".doc-link > span",row),$("p",row));
    for (const btn of $$(".related-links [data-go]",frame)) {
      if (docs[btn.dataset.go].nodes) add(btn.dataset.go,$("span",btn));
    }
    return items;
  }
  function clear(frame) {
    bodySearch.clear(frame);
    for (const mark of $$(".find-hit",frame)) {
      const parent=mark.parentNode;
      mark.replaceWith(...mark.childNodes);
      parent.normalize();
    }
  }
  function highlight(frame,row) {
    clear(frame);
    if (!row || row.object.docId) return;
    for (const [field,data] of Object.entries(row.object.fields)) {
      // Each refresh may have unwrapped a previous hit, so get fresh text nodes.
      const matches=row.hits.filter(hit=>hit.field===field);
      if (!matches.length) continue;
      const selected=new Set(matches.flatMap(hit=>hit.positions));
      for (const {n,offset} of target(data.el).parts) {
        for (let i=n.length-1;i>=0;i--) {
          if (!selected.has(offset+i)) continue;
          const end=i+1;
          while (i>0 && selected.has(offset+i-1)) i--;
          const r=document.createRange(), mark=document.createElement("mark");
          mark.className="find-hit palette-hit";
          mark.dataset.at=offset+i;
          r.setStart(n,i);
          r.setEnd(n,end);
          r.surroundContents(mark);
        }
      }
    }
  }
  function rowHtml(row,i,f) {
    const {object:obj,hits}=row, first=hits[0], d=docs[obj.id];
    const other=hits.length-1, expanded=f.expanded===i;
    if (obj.docId) {
      const line=(h,j)=>`<span class="palette-snippet note-snippet" data-spot="${j}" aria-current="${i===f.index && j===f.spot}"><small>${h.line.row}행</small>${bodySearch.snippet(h)}</span>`;
      return `<div role="option" class="palette-option" data-result="${obj.id}" data-tab-result="${obj.docId}" data-option="${i}" aria-selected="${i===f.index}">
        <span class="palette-group">본문</span>
        <span class="palette-name" title="${esc(file(obj.docId))}">${esc(obj.name)}</span>
        ${other ? `<button tabindex="-1" class="find-more" aria-expanded="${expanded}">${expanded ? "접기" : "외 "+other+"곳"}</button>` : ""}
        ${hits.slice(0,expanded ? hits.length : 1).map(line).join("")}
      </div>`;
    }
    const context=d.art ? file(obj.id) : d.nodes.join(" · ");
    const snippet=(hit,spot)=>`<span class="palette-snippet" data-spot="${spot}" aria-current="${i===f.index && spot===f.spot}">${findInWindow.marked(hit.original,[hit])}</span>`;
    return `<div role="option" class="palette-option" data-result="${obj.id}" data-option="${i}" aria-selected="${i===f.index}">
      <span class="palette-group">${kind(obj.id)}</span>
      <span class="palette-name" title="${esc(file(obj.id))}">${first.field==="name" ? findInWindow.marked(obj.name,[first]) : esc(obj.name)}<small>${esc(context)}</small></span>
      ${other ? `<button tabindex="-1" class="find-more" aria-expanded="${expanded}">${expanded ? "접기" : "외 "+other+"곳"}</button>` : ""}
      ${first.field==="name" ? "" : snippet(first,0)}
      ${expanded ? hits.slice(1).map((h,j)=>snippet(h,j+1)).join("") : ""}
    </div>`;
  }
  function simpleRow(i,name,group,previous=false) {
    return `<div role="option" data-option="${i}" class="palette-option find-simple">
      <span class="palette-group">${esc(group)}</span><span class="palette-name">${esc(name)}</span>
      ${previous ? `<button data-forget tabindex="-1" title="검색어 삭제" aria-label="검색어 삭제">${ic("trash")}</button>` : ""}
    </div>`;
  }
  function render(box,w) {
    const f=w?.find, raw=query(box).value, key=findInWindow.key(raw);
    let html;
    if (w) {
      f.text=raw;
      clear(frameOf(w.num));
      f.rows=[...findInWindow.query(objects(w),raw),...bodySearch.query(w,key)];
      f.index=0;
      f.spot=0;
      f.expanded=-1;
      f.previous=!key;
      $(".find-scope",box).textContent=key ? "고급 검색 · "+f.rows.length+"건" : "최근 검색";
      html=key ? f.rows.map((r,i)=>rowHtml(r,i,f)).join("") :
        history.map((q,i)=>simpleRow(i,q,"다시 찾기",true)).join("");
    } else {
      html=commands.filter(([name,group,selector])=>$(selector) && findInWindow.key(group+name).includes(key))
        .map(([name,group],i)=>simpleRow(i,name,group)).join("");
    }
    const empty=key ? "결과 없음" : "검색어를 입력하세요";
    results(box).innerHTML=html || `<div class="palette-none">${empty}</div>`;
    results(box).scrollTop=0;
    select(box,0,0);
  }
  function select(box,i,spot) {
    const list=results(box), options=$$("[role=option]",list);
    const w=owner(box), f=w?.find;
    if (w) {
      if (f.index!==i && f.expanded!==-1) {
        const old=f.expanded;
        f.expanded=-1;
        options[old].outerHTML=rowHtml(f.rows[old],old,f);
        options[old]=list.children[old];
      }
      f.index=i;
      f.spot=spot;
      highlight(frameOf(w.num),f.rows[i]);
      const local=f.rows.find(row=>row.object.docId===w.page.id);
      if (local) bodySearch.show(w,local,local===f.rows[i] ? spot : -1);
    }
    const picked=options[i];
    if (!picked) { query(box).removeAttribute("aria-activedescendant"); return; }
    options.forEach((n,j)=>{
      n.id=list.id+"-"+j;
      n.setAttribute("aria-selected",String(i===j));
      for (const s of $$("[data-spot]",n)) s.setAttribute("aria-current",String(i===j && spot===+s.dataset.spot));
    });
    query(box).setAttribute("aria-activedescendant",picked.id);
    const entry=$('[data-spot="'+spot+'"]',picked) || picked;
    const a=entry.getBoundingClientRect(), b=list.getBoundingClientRect();
    list.scrollTop+=Math.min(0,a.top-b.top)+Math.max(0,a.bottom-b.bottom);
  }
  function expand(box,i,on) {
    const w=owner(box), f=w.find;
    if (!f.rows[i] || f.rows[i].hits.length<2) return;
    select(box,i,0);
    f.expanded=on ? i : -1;
    results(box).children[i].outerHTML=rowHtml(f.rows[i],i,f);
    select(box,i,0);
    query(box).focus({preventScroll:true});
  }
  function remember(raw) {
    const key=findInWindow.key(raw);
    if (!key) return;
    const index=history.findIndex(t=>findInWindow.key(t)===key);
    if (index!==-1) history.splice(index,1);
    history.unshift(raw);
    if (history.length>100) history.pop();
  }
  function toggle(box,shown) {
    popup(box).hidden=!shown;
    if (box.dataset.mode!=="codex") query(box).setAttribute("aria-expanded",String(shown));
    if (!shown) query(box).removeAttribute("aria-activedescendant");
  }
  function describe(box,mode,expanded) {
    const input=query(box), draft=mode==="codex", reader=!!owner(box);
    box.dataset.mode=mode || "command";
    box.toggleAttribute("data-open",!!mode);
    $(".find-key",box).hidden=!!mode;
    $(".find-scope",box).hidden=mode!=="find";
    const tool=$(".find-start",box);
    tool.innerHTML=ic(draft ? "terminal" : reader ? "search" : "right");
    tool.title=tool.ariaLabel=reader ? "커맨드 팔레트로 전환" : "상세 창으로 돌아가기";
    input.placeholder=draft ? "요청 초안 입력" : !mode ? "이 창에서 찾기" : mode==="find" ? "현재 창에서 찾기" : "";
    input.ariaLabel=draft ? "Codex 입력 · 초안만 작성" : reader ? "고급 검색" : "커맨드 팔레트";
    input.setAttribute("role",draft ? "textbox" : "combobox");
    if (draft) {
      for (const key of ["controls","expanded","autocomplete"]) input.removeAttribute("aria-"+key);
    } else {
      input.setAttribute("aria-controls",results(box).id);
      input.setAttribute("aria-autocomplete","list");
    }
    toggle(box,expanded);
    layout(box);
  }
  function collapse(box) {
    toggle(box,false);
    if (dock===box) dock=null;
  }
  function cancel(box,restoreFocus=true) {
    if (!box) return;
    collapse(box);
    const w=owner(box);
    if (!w) {
      const origin=commandFrom;
      commandFrom=null;
      box.remove();
      if (origin && windows.has(origin.num)) {
        foreground(origin.num); draw();
        focusReader(origin,origin.returnEditor ? ".cm-content" : ".reading");
      }
      return;
    }
    const prior=w.find?.prior;
    clear(frameOf(w.num));
    delete w.find;
    describe(box,null,false);
    query(box).value="";

    results(box).replaceChildren();
    if (restoreFocus) {
      if (prior?.isConnected && prior!==document.body && !box.contains(prior) && frameOf(w.num).contains(prior)) prior.focus({preventScroll:true});
      else focusReader(w,w.editing ? ".cm-content" : ".paper");
    }
  }
  function confirm(box,i,spot) {
    const w=owner(box);
    if (!w) {
      const name=$('[aria-selected=true] .palette-name',box)?.textContent;
      const command=commands.find(c=>c[0]===name);
      if (command) {
        const action=$(command[2]);
        if (command[2]==="#open-settings") cancel(box);
        else { collapse(box); box.remove(); commandFrom=null; }
        action?.click();
      }
      return;
    }
    const f=w.find;
    if (f.previous) {
      if (history[i]) { query(box).value=history[i]; render(box,w); query(box).focus(); }
      return;
    }
    const row=f.rows[i], hit=row?.hits[spot];
    if (!hit) {
      if (!f.rows.length) {remember(f.text);tell("0건 · 검색어만 기록했습니다.");}
      return;
    }
    if (row.object.docId) {
      const {docId,name}=row.object;
      const fresh=bodySearch.query(w,findInWindow.key(f.text)).find(r=>r.object.docId===docId);
      if (!fresh || fresh.hits[spot]?.line!==hit.line) {
        render(box,w);tell("본문이 바뀌었습니다. 결과를 다시 선택하세요.");return;
      }
      if (w.page.id!==docId) {
        if (w.repair) {tell("위치 재지정을 마친 뒤 탭을 변경하세요.");return;}
        capture();
        if (!follow(w,docId,true)) return;
        w.past.at(-1).focus='[role="tab"][aria-selected=true]';
        draw();
        box=boxFor(w);
      }
      remember(f.text);
      collapse(box);
      const next=f.rows.findIndex(r=>r.object.docId===docId);
      if (next<0) return;
      select(box,next,spot);
      bodySearch.show(w,f.rows[next],spot,true);
      query(box).focus({preventScroll:true});
      tell(`${name} · 본문 ${hit.line.row}행 · ${spot+1} / ${row.hits.length}곳`);
      return;
    }
    clear(frameOf(w.num));
    const now=objects(w).find(obj=>obj.id===row.object.id);
    if (!now || now[hit.field]!==hit.original) {
      render(box,w);tell("원본이 바뀌었습니다. 결과를 다시 선택하세요.");return;
    }
    select(box,i,spot);
    remember(f.text);
    collapse(box);
    const el=now.fields[hit.field].el;
    const position=$('[data-at="'+hit.positions[0]+'"]',el) || el;
    const pane=el.closest(".facts");
    if (pane) {
      const rect=position.getBoundingClientRect(), bounds=pane.getBoundingClientRect();
      pane.scrollTop+=Math.min(0,rect.top-bounds.top-8)+Math.max(0,rect.bottom-bounds.bottom+8);
    }
    query(box).focus({preventScroll:true});
    tell(`${row.object.name} · ${spot+1} / ${row.hits.length}곳 · ${{name:"제목",body:"명제 원문",result:"비교식"}[hit.field]}`);
  }
  function show(box) {
    if (dock && dock!==box) collapse(dock);
    dock=box;
    describe(box,owner(box) ? "find" : "command",true);
  }
  function open(w,text,prior=document.activeElement) {
    const box=boxFor(w), input=query(box);
    if (!w.find) w.find={id:hostOf(w.page),prior};
    w.find.draft=false;
    show(box);
    input.value=text ?? w.find.text ?? "";
    render(box,w);
    input.focus({preventScroll:true});
    input.select();
  }
  function draft(w) {
    const box=boxFor(w);
    clear(frameOf(w.num));
    w.find.draft=true;
    dock=box;
    describe(box,"codex",false);
    query(box).value=w.draft || "";
    query(box).focus({preventScroll:true});
    tell("Codex 입력 · 이 창에만 남는 초안입니다. 전송하지 않습니다.");
  }
  function restore(w) {
    if (dock && !dock.isConnected) dock=null;
    const box=boxFor(w);
    if (w.find && (w.find.id!==hostOf(w.page) || problem(w.find.id))) delete w.find;
    if (!w.find) { layout(box); return; }
    if (w.find.draft) {
      describe(box,"codex",false);
      query(box).value=w.draft || "";
      return;
    }
    describe(box,"find",false);
    query(box).value=w.find.text;
    render(box,w);
    collapse(box);
  }
  function refreshText(id) {
    for (const w of visible()) {
      const host=hostOf(w.page);
      if (!w.find || w.find.draft || (host!==id && !notesFor(host).includes(id))) continue;
      render(boxFor(w),w);
    }
  }
  function command(w) {
    if (!w) return;
    const prior=w.find?.prior || document.activeElement;
    if (w.find) cancel(boxFor(w),false);
    commandFrom=w;
    w.returnEditor=!!prior?.closest(".cm-content");
    capture();foreground(0);draw();
    const header=$(".main-head");
    header.insertAdjacentHTML("beforeend",field(0));
    const box=$(".title-field",header);
    box.ariaLabel="메인 윈도우의 커맨드 팔레트";
    show(box);
    render(box);
    query(box).focus({preventScroll:true});
    tell("메인 윈도우 · 상세 창 목업에서 실행할 수 있는 명령만 표시합니다. Esc로 돌아갑니다.");
  }

  // As in the native title bar, a press on a closed line must first resolve
  // to a click or a drag. The mock does not move an operating-system window.
  document.addEventListener("pointerdown",ev=>{
    const box=ev.target.closest(".title-field"), frame=ev.target.closest(".reader");
    press=null;
    suppressed=null;
    const local=frame && owner(frame);
    if (!box && local?.find && boxFor(local)!==dock) cancel(boxFor(local),false);
    if (dock && dock.isConnected && dock!==box) {
      if (!owner(dock)) {
        collapse(dock); $(".main-head .title-field")?.remove(); commandFrom=null;
      } else if (frame && owner(dock).num!==+frame.dataset.win) collapse(dock);
      else cancel(dock,false);
    }
    if (!box || ev.button!==0 || !ev.isPrimary) return;
    if (!box.hasAttribute("data-open")) {
      ev.preventDefault();
      selectFrame(box.closest(".reader"));
      press={id:ev.pointerId,x:ev.clientX,y:ev.clientY,box};
      const target=ev.target.closest("button") || ev.target;
      target.setPointerCapture?.(ev.pointerId);
    } else if (ev.target!==query(box)) ev.preventDefault();
  },true);
  function motion(ev) {
    if (press?.id!==ev.pointerId) return;
    if (Math.hypot(ev.clientX-press.x,ev.clientY-press.y)>=5) suppressed=press.box;
    if (ev.type!=="pointermove") press=null;
  }
  for(const type of ["pointermove","pointerup","pointercancel"]) document.addEventListener(type,motion,true);
  document.addEventListener("focusin",ev=>{
    const box=ev.target.closest(".title-field");
    if (box && !box.hasAttribute("data-open") && ev.target.matches(".find-query") && owner(box))
      open(owner(box),undefined,ev.relatedTarget);
    else if (dock?.isConnected && owner(dock) && !box) collapse(dock);
  });
  document.addEventListener("input",ev=>{
    if (!ev.target.matches(".find-query")) return;
    const box=ev.target.closest(".title-field"), w=owner(box);
    if (w?.find?.draft) {w.draft=ev.target.value; return;}
    if (w && !w.find) w.find={id:hostOf(w.page)};
    show(box);
    render(box,w);
  });
  document.addEventListener("click",ev=>{
    const box=ev.target.closest(".title-field");
    if (!box || composing) return;
    if (suppressed===box && ev.detail) {suppressed=null;ev.preventDefault();return;}
    const w=owner(box);
    if (ev.target.closest(".find-start")) return w ? command(w) : cancel(box);
    if (w && !w.find) return open(w);
    const option=ev.target.closest("[data-option]");
    if (!option) return;
    const i=+option.dataset.option, more=ev.target.closest(".find-more");
    if (ev.target.closest("[data-forget]")) {
      history.splice(i,1);render(box,w);query(box).focus({preventScroll:true});return;
    }
    if (more) return expand(box,i,more.ariaExpanded!=="true");
    const spot=+(ev.target.closest("[data-spot]")?.dataset.spot || 0);
    select(box,i,spot);
    confirm(box,i,spot);
  });
  document.addEventListener("pointermove",ev=>{
    if (!dock || !(ev.movementX || ev.movementY)) return;
    const item=ev.target.closest("[data-option]");
    if (!item || !dock.contains(item)) return;
    const i=+item.dataset.option, spot=+(ev.target.closest("[data-spot]")?.dataset.spot || 0);
    if (item.ariaSelected!=="true" || (owner(dock)?.find?.spot || 0)!==spot) select(dock,i,spot);
  });
  document.addEventListener("keydown",ev=>{
    if (ev.defaultPrevented || ev.isComposing || composing || ev.target.closest("#settings-sheet") ||
        $("#reader-menu").matches(":popover-open")) return;
    const w=current(), box=ev.target.closest(".title-field");
    if (ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey && (w || box) &&
        ["KeyF","KeyP"].includes(ev.code)) {
      ev.preventDefault();
      if (ev.repeat) return;
      if (!w) { query(box).select(); return; }
      return ev.code==="KeyF" ? open(w) : command(w);
    }
    if (ev.key==="Escape" && !box && w?.find && !ev.target.closest(".live")) {
      ev.preventDefault();return cancel(boxFor(w));
    }
    if (!box) return;
    if (ev.key==="Tab" && ev.target.matches(".find-query") && w?.find &&
        !ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.metaKey) {
      ev.preventDefault();
      if (!ev.repeat) w.find.draft ? command(w) : draft(w);
      return;
    }
    if (ev.key==="Escape") {ev.preventDefault();return cancel(box);}
    if (!ev.target.matches(".find-query")) return;
    if (w?.find?.draft) {
      if (ev.key==="Enter") {ev.preventDefault();tell("목업에서는 초안을 전송하지 않습니다.");}
      return;
    }
    if (popup(box).hidden && ["ArrowUp","ArrowDown"].includes(ev.key)) show(box);
    const list=results(box), rows=$$("[data-option]",list);
    const selected=$("[aria-selected=true]",list);
    const i=+(selected?.dataset.option || 0), spot=w?.find?.spot || 0;
    if (ev.key==="Enter") {
      ev.preventDefault();
      if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey && !ev.repeat) confirm(box,i,spot);
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || !rows.length) return;
    const f=w?.find;
    if (ev.key==="ArrowRight" && f?.rows[i]?.hits.length>1 && f.expanded!==i &&
        ev.target.selectionStart===ev.target.value.length) {
      ev.preventDefault(); return expand(box,i,true);
    }
    if (ev.key==="ArrowLeft" && f?.expanded===i) {ev.preventDefault();return expand(box,i,false);}
    if (!["ArrowDown","ArrowUp"].includes(ev.key)) return;
    ev.preventDefault();
    const step=ev.key==="ArrowDown" ? 1 : -1;
    if (f?.expanded===i) {
      const n=f.rows[i].hits.length;
      return select(box,i,(spot+step+n)%n);
    }
    select(box,(i+step+rows.length)%rows.length,0);
  },true);
  function reset() { history.length=0;dock=null;commandFrom=null;press=null;suppressed=null; }
  return {field,open,restore,reset,resize,refreshText};
})();
