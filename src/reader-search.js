import { $ } from "./common.js";
import { match, normalize } from "./palette-model.js";
import { searchMarkdown } from "./reader-markdown.js";

// Search only source spans rendered by this reader. The CSS Highlight API
// leaves the mapped DOM and CodeMirror's text and undo state untouched.
export function installReaderSearch({parts,selected,visible,tab,position}){
  const key="reader-search";
  let paint;
  function rows(text,targets){
    const items=parts().filter(p=>!p.error);
    const root=items[0];
    if(root?.kind==="note"){
      const hits=match(root.name,"name",normalize(text));
      if(hits.length)targets.push({id:root.id,doc:root,hits,kind:"세부 문서",context:root.file});
    }
    for(const part of items){
      const source=visible(part);
      const hits=searchMarkdown(source,text).map(h=>({...h,text:h.original,field:"body"}));
      if(!hits.length)continue;
      const name=part===root ? "기본 설명":part.name;
      targets.push({id:part.id,kind:"본문",body:true,hits,context:"",
        doc:{name,file:part.file,id:part.id,version:part.contentVersion}});
    }
    return targets;
  }
  function clear(){
    paint=null;
    window.CSS?.highlights?.delete(key);
    $(".markdown-host")?.removeAttribute("data-match-line");
  }
  function preview(item,scroll,spot){
    if(!item.body)return false;
    if(scroll && !tab(item.id,{search:true}))return true;
    if(selected().id!==item.id)return true;
    const focus=item.hits[spot] || item.hits[0];
    const host=$(".markdown-host");
    if(scroll)position.reveal(focus.from);
    const draw=()=>{
      if(host!==$(".markdown-host") || item.id!==selected().id)return;
      host.dataset.matchLine=String(focus.line);
      if(!window.CSS?.highlights || !window.Highlight)return;
      const ranges=item.hits.flatMap(hit=>hit.segments.map(s=>position.range(s.from,s.to))).filter(Boolean);
      CSS.highlights.set(key,new Highlight(...ranges));
    };
    paint=draw;
    draw();
    return true;
  }
  return {clear,preview,rows,refresh:()=>paint?.()};
}
