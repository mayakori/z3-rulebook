import { $, root, e } from "./common.js";

export function installReaderMenu({view,activate,notify,codexAction}){
  const menu=$("#reader-menu");
  menu.tabIndex=-1;
  let context;
  const option=(id,text,enabled=true,key="")=>
    `<button role="menuitem" tabindex="-1" data-menu="${id}" ${enabled?"":"disabled"}>${text}<kbd>${key}</kbd></button>`;
  function close(restore=false){
    const target=context?.focus;
    context=null;
    menu.hidden=true;
    if(restore && target?.isConnected)target.focus({preventScroll:true});
  }
  function show(ev,ctx,label,items){
    ev.preventDefault();
    if (ev.target.closest("#document-title,#reader-verdict")) ev.stopPropagation();
    context=ctx;
    menu.setAttribute("aria-label",label);
    // A navigation link is not an attachment of its enclosing statement.
    const action=ctx.link ? null : codexAction(ev.target);
    if (action) {
      const [id,title,run,disabled,key]=action;
      ctx.attach=run;
      items+=option(id,e(title),!disabled,e(key));
    }
    menu.innerHTML=items;
    menu.hidden=false;
    const rect=ctx.link?.getBoundingClientRect();
    menu.style.left=Math.max(4,Math.min(ev.clientX || rect?.left || 4,innerWidth-menu.offsetWidth-4))+"px";
    menu.style.top=Math.max(4,Math.min(rect ? rect.bottom+2 : ev.clientY,innerHeight-menu.offsetHeight-4))+"px";
    (menu.querySelector("button:enabled") || menu).focus({preventScroll:true});
  }
  root.addEventListener("contextmenu",ev=>{
    close();
    const link=ev.target.closest("[data-doc-link],[role=tab][data-id]");
    if(link)return show(ev,{link,focus:link},link.textContent,option("current","열기")+option("new","새 창에서 열기"));
    const host=ev.target.closest(".markdown-host");
    if(!host){
      const item=ev.target.closest("#document-title,#reader-verdict,#statement,.verdict,.query-row");
      if (item && codexAction(ev.target))
        show(ev,{focus:$(".reading")},"Codex에 첨부","");
      return;
    }
    const sel=document.getSelection();
    const cm=view();
    const ctx={focus:cm?.contentDOM || host,cm};
    ctx.copy=sel?.rangeCount && host.contains(sel.getRangeAt(0).commonAncestorContainer) && sel.toString()
      || ev.target.closest("p,li,td,th,h1,h2,h3,h4,h5,h6,pre,.cm-line")?.textContent;
    if(cm){
      const {from,to}=cm.state.selection.main;
      const at=ev.clientX || ev.clientY ? cm.posAtCoords({x:ev.clientX,y:ev.clientY}):from;
      if(at!=null && at>=from && at<=to && from!==to){
        ctx.range={from,to};
        ctx.copy=cm.state.doc.sliceString(from,to);
      }else if(at!=null)ctx.range={from:at,to:at};
      ctx.doc=cm.state.doc;
      ctx.selection=cm.state.selection;
    }
    show(ev,ctx,"세부 문서 본문",option("copy","복사",!!ctx.copy,"Ctrl+C")+option("paste","붙여넣기",!!ctx.range,"Ctrl+V"));
  },true);
  async function execute(action){
    const ctx=context;
    close(true);
    if(!ctx?.focus.isConnected)return;
    const {link,cm,range}=ctx;
    if(action==="codex")return ctx.attach();
    if(link)return activate(link,action==="new");
    try{
      if(action==="copy"){
        await navigator.clipboard.writeText(ctx.copy);
        notify("텍스트를 복사했습니다.");
      }else if(action==="paste" && cm && range){
        const text=await navigator.clipboard.readText();
        if(!text || view()!==cm || cm.state.doc!==ctx.doc || !cm.state.selection.eq(ctx.selection) ||
          !cm.hasFocus || $("dialog[open]"))return;
        const insert=cm.state.toText(text);
        cm.dispatch({changes:{...range,insert},selection:{anchor:range.from+insert.length},userEvent:"input.paste",scrollIntoView:true});
      }
    }catch{notify("클립보드 접근이 제한됩니다. "+(action==="copy"?"Ctrl+C":"Ctrl+V")+"를 사용하세요.");}
  }
  menu.onclick=ev=>{
    const button=ev.target.closest("button:enabled");
    if(button)void execute(button.dataset.menu);
  };
  menu.onkeydown=ev=>{
    if(ev.key==="Escape" || ev.key==="Tab"){ev.preventDefault();close(true);return;}
    if(ev.ctrlKey && ["KeyC","KeyV"].includes(ev.code)){
      ev.preventDefault();
      menu.querySelector('[data-menu="'+(ev.code==="KeyC"?"copy":"paste")+'"]:enabled')?.click();
      return;
    }
    if(!["ArrowDown","ArrowUp","Home","End"].includes(ev.key))return;
    ev.preventDefault();
    const items=[...menu.querySelectorAll("button:enabled")];
    const step=ev.key==="ArrowDown"?1:-1;
    const next=ev.key==="Home"?items[0]:ev.key==="End"?items.at(-1):
      items[(items.indexOf(document.activeElement)+step+items.length)%items.length];
    next?.focus();
  };
  menu.oncontextmenu=ev=>ev.preventDefault();
  for(const type of ["pointerdown","scroll"])
    document.addEventListener(type,ev=>{if(!menu.contains(ev.target))close();},true);
  window.addEventListener("blur",()=>close());
  window.addEventListener("resize",()=>close());
  return {visible:()=>!!context,close};
}
