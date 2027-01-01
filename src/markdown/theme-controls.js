import {documentThemeOf, highlights, importDocumentTheme, paintReaderTheme, palettes} from "../reader-theme.js";

export function installThemeControls(send, resetApp) {
  const el = id=>document.getElementById(id);
  const app=el("appearance-panel").querySelector(".appearance-scroll"), panel=el("reader-theme-panel");
  const open=el("reader-theme-open"), back=el("reader-theme-back");
  const theme=el("document-theme"), highlight=el("default-highlight");
  const file=el("theme-file"), choose=el("import-theme"), message=el("theme-message");
  const colors=panel.querySelector(".palette-options");
  const [light,dark]=panel.querySelectorAll(".theme-preview");
  dark.replaceChildren(light.firstElementChild.cloneNode(true));
  let settings=documentThemeOf(), revision=0;

  function display(active) {
    app.hidden=active;
    panel.hidden=!active;
    open.setAttribute("aria-expanded",String(active));
  }
  function paint() {
    const local=settings.theme==="rulegraph";
    el("palette-settings").hidden=!local;
    for (const button of colors.children)
      button.setAttribute("aria-pressed",String(local && button.dataset.palette===settings.palette));
    theme.replaceChildren(new Option("Z3 Rulebook","rulegraph"),new Option("Blue Topaz","blue-topaz"),
      ...settings.files.map((f,i)=>new Option(f.name,"file-"+(i+1))));
    theme.value=settings.theme;
    highlight.value=settings.highlight;
    void Promise.all([paintReaderTheme(light,settings,false),paintReaderTheme(dark,settings,true)]).then(()=>{
      if (light.dataset.themeError) {
        message.hidden=false;
        message.textContent=light.dataset.themeError;
      }
    });
  }
  function change(update) {
    message.hidden=true;
    settings={...settings,...update};
    revision++;
    paint();
    send({type:"document-theme",documentTheme:settings});
  }
  open.onclick=()=>{
    display(true);
    theme.focus();
  };
  back.onclick=()=>{
    display(false);
    open.focus();
  };
  for (const [key,label] of Object.entries(palettes)) {
    const button=document.createElement("button");
    button.dataset.palette=key;
    button.textContent=label;
    button.onclick=()=>change({theme:"rulegraph",palette:key,highlight:"theme"});
    colors.append(button);
  }
  highlight.add(new Option("테마 기본색","theme"));
  highlights.forEach((name,i)=>highlight.add(new Option(name,String(i))));
  theme.onchange=()=>change({theme:theme.value});
  highlight.onchange=()=>change({highlight:highlight.value});
  el("restore-document-theme").onclick=()=>{
    resetApp();
    change({...documentThemeOf(),files:settings.files});
  };
  choose.onclick=()=>file.click();
  file.onchange=async()=>{
    const selected=file.files[0];
    if (!selected) return;
    file.value="";
    choose.disabled=true;
    const started=revision;
    try {
      const next=await importDocumentTheme(settings,selected);
      if (started===revision && !panel.closest("[inert]")) change(next);
    } catch (error) {
      if (started!==revision) return;
      message.hidden=false;
      message.textContent=error.message || "테마 파일을 읽지 못했습니다.";
    } finally {
      choose.disabled=false;
    }
  };
  return {
    show(value,fresh) {
      if (fresh) {
        revision++;
        message.hidden=true;
        display(false);
        app.scrollTop=panel.scrollTop=0;
      }
      settings=documentThemeOf(value);
      paint();
    },
    cancelImport() { revision++; },
  };
}
