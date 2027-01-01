import {esc, mathHtml} from "./syntax.js";

// All navigation goes through catalog IDs. Never turn user text into a URL,
// an IPC path outside the current article, or a browser navigation target.
export function catalog(part) {
  return (part.documents ?? [part]).filter(d => !d.conflict && !d.error);
}

const stem = file => (file ?? "").replaceAll("\\","/").replace(/\.md$/i,"");
function decode(value) {
  try { return decodeURIComponent(value); } catch { return null; }
}

function candidates(part, input, wiki) {
  const path = input.replaceAll("\\","/");
  if (!path) return [part];
  // Keep deleted and unreadable references in ambiguity checks. A live
  // namesake must never inherit a link while the scan is incomplete.
  const docs = (part.documents ?? [part]).filter(d=>!d.conflict);
  const id = /^(?:id|rulegraph):(.+)$/.exec(path);
  if (id) return docs.filter(d=>d.id===id[1]);
  if (/^\/|[:?\0]/.test(path)) return [];
  const name = stem(path);
  if (wiki) {
    const options = docs.filter(d => name===stem(d.file) ||
      (!name.includes("/") && (name===d.name || name===stem(d.file).split("/").at(-1))));
    if (options.length) return options;
  }
  const parts = stem(part.file).split("/").slice(0,-1);
  for (const dir of name.split("/")) {
    if (dir === "..") {
      if (!parts.length) return [];
      parts.pop();
    } else if (dir && dir !== ".") parts.push(dir);
  }
  // Markdown references are relative to this document. A missing sibling
  // must never redirect to a same-named file in the project root.
  const relative = parts.join("/");
  return docs.filter(d=>stem(d.file)===relative);
}

export function targets(part, input, wiki = true) {
  const found=candidates(part,input,wiki);
  return found.some(doc=>doc.error) ? [] : found;
}

function linkHtml(part, raw, alias, node, sourceLabel, labelStart, depth) {
  const {from:at,to,name} = node;
  const wiki = name!=="Link", embed = name==="Embed";
  const [file,...fragments] = raw.split("#");
  const path = wiki ? file : decode(file);
  const anchor = wiki ? fragments.join("#") : decode(fragments.join("#"));
  const matches = path==null || anchor==null ? [] : candidates(part,path,wiki);
  const doc = matches.length === 1 ? matches[0] : null;
  const noteById = wiki && doc?.kind==="note" && file==="id:"+doc.id;
  const heading = anchor && (noteById ? doc.name+"#"+anchor : raw.replace(/^#/,""));
  const title = alias || heading || doc?.name || doc?.title || raw;
  // A catalog title can be much longer than [[id:a]]. Only literal labels
  // have per-character offsets. Generated text maps to the whole link token.
  const pos = noteById && !alias ? -1 : sourceLabel.indexOf(title);
  const location = pos<0 ? 'data-md-from="'+at+'" data-md-to="'+to+'"' : 'data-md-from="'+(labelStart+pos)+'"';
  const token = '<span '+location+'>'+esc(title)+'</span>';
  if(doc?.error){
    const status=doc.error==="삭제됨" ? "삭제됨" : "확인 불가";
    return '<span class="unresolved" title="'+status+'">'+token+' <small>'+status+'</small></span>';
  }
  if (!doc) {
    const reason = matches.length ? "동명 문서 · 폴더 경로를 포함해 주세요." : "연결된 문서를 찾을 수 없습니다.";
    return '<span class="unresolved" title="'+reason+'">'+token+'</span>';
  }
  const fragment = anchor ? ' data-anchor="'+esc(anchor)+'"' : "";
  const button = '<button type="button" class="doc-link internal-link" data-doc-link="'+esc(doc.id)+
    '" data-link-at="'+at+'"'+fragment+'>'+token+'</button>';
  if (!embed || doc.id===part.id || depth>0) return button;
  return '<span class="note-embed markdown-embed">'+button+
    '<span class="embed-body" data-embed="'+esc(doc.id)+'"'+fragment+'></span></span>';
}

function imageHtml(src, size, alt, wiki = false) {
  const path = decode(src);
  if (!path || /^[/\\]|[:?\0#]/.test(path) || !/\.(?:png|jpe?g|webp|gif)$/i.test(path))
    return '<span class="unresolved">[이미지 열기 불가]</span>';
  const match = /^(\d{1,4})(?:x(\d{1,4}))?$/.exec(size ?? "");
  const width = match ? Math.max(1,Number(match[1])) : 0;
  const style = width ? ' style="width:'+width+'px;'+
    (match[2] ? 'aspect-ratio:'+width+'/'+Math.max(1,Number(match[2]))+';' : '')+'"' : "";
  return '<img class="note-image" data-image="'+esc(src)+'"'+(wiki ? ' data-wiki=""' : "")+' alt="'+esc(alt || path.split("/").at(-1))+'"'+style+'>';
}

export function inlineContent(part, text, node, depth = 0) {
  const {name,from,to} = node;
  if (name==="InlineMath" || name==="DisplayMath") return mathHtml(text.slice(from,to));
  if (name==="WikiLink" || name==="Embed") {
    const embed = name==="Embed", begin=from+(embed ? 3 : 2);
    const raw = text.slice(begin,to-2);
    const [target,...fields] = raw.replaceAll("\\|","|").split("|");
    const alias = fields.join("|").trim(), ref = target.trim();
    if (embed && /\.(?:png|jpe?g|webp|gif)$/i.test(decode(ref) || "")) return imageHtml(ref,alias,undefined,true);
    const offset = alias ? raw.indexOf("|")+1 : 0;
    return linkHtml(part,ref,alias,node,raw.slice(offset),begin+offset,depth);
  }
  if (name==="Link" || name==="Image") {
    const url = node.getChild("URL"), [open,close]=node.getChildren("LinkMark");
    if (!url || !open || !close) return null;
    const target = text.slice(url.from,url.to).replace(/^<|>$/g,"");
    const label = text.slice(open.to,close.from);
    if (name==="Image") {
      const [alt,size] = label.split("|");
      return imageHtml(target,size,alt);
    }
    return linkHtml(part,target,label,node,label,open.to,depth);
  }
  return null;
}

// A reader/editor mount owns requests and cache. Old completions can update
// only the element that initiated them. Embedded text has its own source.
export function mountAssets(part, renderEmbed, measure) {
  const requests = new Map();
  const processed = new WeakSet();
  function request(command, args) {
    const key = JSON.stringify([command,args]);
    if (!requests.has(key)) {
      if (requests.size >= 64) requests.delete(requests.keys().next().value);
      requests.set(key, window.__TAURI__.core.invoke(command,{project:part.project,...args}));
    }
    return requests.get(key);
  }
  async function load(el, owner) {
    try {
      if (el.dataset.image) {
        const src = await request("article_image",{id:owner.id,src:el.dataset.image,...(el.hasAttribute("data-wiki") && {wiki:true})});
        if (!/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+=*$/i.test(src)) throw Error();
        el.onload = measure;
        el.src = src;
      } else {
        const id = el.dataset.embed;
        const data = await request("article_embed",{id});
        if (!data || data.id!==id || typeof data.body!=="string") throw Error();
        const embedded = {...data, documents:part.documents};
        el.innerHTML = renderEmbed(embedded,el.dataset.anchor);
        for (const child of el.querySelectorAll("[data-md-from],[data-k],input")) {
          for (const key of ["mdFrom","mdTo","k","row","col","task"]) delete child.dataset[key];
          if (child.matches("input")) child.disabled = true;
        }
        hydrate(el,embedded);
      }
    } catch {
      if (el.matches("img")) el.replaceWith("[이미지 열기 불가]");
      else el.textContent = "삽입한 자료를 찾지 못했습니다.";
    }
    measure?.();
  }
  function hydrate(root,owner = part) {
    for (const el of root.querySelectorAll("[data-image],[data-embed]")) {
      if (processed.has(el)) continue;
      processed.add(el);
      void load(el,owner);
    }
  }
  return hydrate;
}
