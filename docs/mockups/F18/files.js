// Read the same in-memory records as the tree. This preview has no filesystem bridge.
function installFilePreview(tree, {ic, nodes, rules, issue}, escape) {
  const dialog = document.getElementById("file-preview");
  const get = id => dialog.querySelector("#"+id);
  const list = get("file-list"), path = get("file-path"), preview = get("file-detail");
  let directory, selected, origin;

  function thumbnail(page) {
    const points = new Map();
    for (const [id,[x,y]] of Object.entries(page.layout.points)) {
      if (!page.layout.hidden.includes(id)) points.set(id, [42+196*x, 14+136*y]);
    }
    if (!points.size) return '<div class="file-empty">빈 캔버스</div>';
    const edges = rules.filter(r=>points.has(r.a) && points.has(r.b)).map(r=>{
      const [x,y] = points.get(r.a), [u,v] = points.get(r.b);
      const line = issue.targets.includes(r.id) ? 'stroke="var(--hotline)" stroke-dasharray="4 3"' : 'stroke="var(--edge)"';
      return `<path d="M${x} ${y}L${u} ${v}" ${line} />`;
    });
    const cards = [...points].map(([id,[x,y]])=>`
      <g transform="translate(${x} ${y})">
        <rect x="-41" y="-12" width="82" height="24" rx="3" fill="var(--paper)" stroke="var(--${id===page.selected?"main":"line"})"/>
        <text text-anchor="middle" y="4" fill="var(--ink)">${escape(nodes[id].name)}</text>
      </g>`);
    return `<svg viewBox="0 0 280 166" role="img" aria-label="저장된 노드 배치">${edges.join("")}${cards.join("")}</svg>`;
  }

  function select(item) {
    selected = item?.id;
    for (const button of list.querySelectorAll("[data-file]"))
      button.setAttribute("aria-pressed",String(button.dataset.file===selected));
    if (!item) {
      preview.innerHTML = `${ic("folderOpen")}<p>캔버스 파일을 선택하면<br>저장한 배치가 보입니다.</p>`;
      return;
    }
    const page = item.view.at(-1);
    preview.innerHTML = `${thumbnail(page)}<strong>${escape(item.name)}</strong>
      <span>저장 배율 ${page.zoom}%</span>`;
  }

  function browse(id, item, focus = false) {
    directory = tree.find(id);
    get("file-up").disabled = !directory;
    const parts = [{id:"",name:"캔버스"}, ...tree.ancestors(id)];
    path.innerHTML = parts.map((part,i)=>`<button data-browse="${part.id}"
      title="${escape(part.name)}" ${i===parts.length-1?'aria-current="location"':""}>${escape(part.name)}</button>`).join(ic("right"));
    path.scrollLeft = path.scrollWidth;
    const children = tree.entries().filter(row=>row.parent===id);
    list.innerHTML = children.map(row=>{
      const folder = tree.isFolder(row);
      const name = escape(row.name) + (folder ? "" : ".canvas.json");
      return `<button ${folder?"data-browse":"data-file"}="${row.id}" title="${name}">
        <span>${ic(folder?"folderOpen":"page")}<span>${name}</span></span>
        <small>${folder?"폴더":"JSON 파일"}</small></button>`;
    }).join("") || '<p class="file-empty">이 폴더는 비어 있습니다.</p>';
    select(item || children.find(row=>!tree.isFolder(row)));
    list.scrollTop = 0;
    list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
    if (focus) (list.querySelector("button") || path.lastElementChild).focus({preventScroll:true});
  }

  function align() {
    // Leave the app tree visible for a direct comparison on desktop.
    const panel = tree.getBoundingClientRect();
    const edge = !tree.hidden && panel.left >= 700 ? panel.left : window.innerWidth;
    dialog.style.left = Math.max(8,(edge-dialog.offsetWidth)/2)+"px";
  }
  dialog.addEventListener("click",event=>{
    event.stopPropagation();
    const button = event.target.closest("button");
    if (!button) return;
    if (button.id==="file-close" || button.id==="file-return") dialog.close();
    else if (button.id==="file-up") browse(directory?.parent || "",null,true);
    else if (button.hasAttribute("data-browse")) browse(button.dataset.browse,null,true);
    else if (button.dataset.file) select(tree.find(button.dataset.file));
  });
  dialog.addEventListener("keydown",event=>{
    if (event.altKey && event.key==="ArrowUp" && directory) {
      event.preventDefault();
      browse(directory.parent,null,true);
    }
  });
  dialog.addEventListener("close",()=>{
    if (origin?.isConnected && !dialog.open) origin.focus({preventScroll:true});
  });
  window.addEventListener("resize",()=>{if (dialog.open) align();});
  return {
    thumbnail,
    close() { if (dialog.open) dialog.close(); },
    open(entry) {
      const folder = tree.isFolder(entry);
      origin = (entry && tree.row(entry.id)) || tree.root;
      if (!dialog.open) dialog.showModal();
      browse(folder ? entry.id : entry?.parent || "",folder ? null : entry);
      align();
    },
  };
}
