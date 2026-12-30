import { $, shortcuts } from "./common.js";
import { invoke } from "./project.js";
import { workHistory } from "./work-history.js";

// The native editor owns draft undo. A successful save is one document
// operation shared with this reader's pin commands, including after navigation.
export function installReaderHistory({ current, display, navigating }) {
  const edit = $("#body-edit");
  let project, saving = false, form, epoch = 0;
  const history = workHistory({
    controls:true, commands:shortcuts.commands,
    allowed:ctx=>ctx.detailView && !!current() && !form && !saving && !navigating(),
  });
  function bind(data) {
    if (project !== data.project) history.clear();
    project = data.project;
    form = null;
    edit.disabled = typeof data.body !== "string";
    edit.setAttribute("aria-pressed","false");
    history.refresh();
  }
  const blocked = () => !!form || saving || history.busy();
  async function write(id, version, body) {
    if (current()?.doc.id !== id) throw Error("편집한 문서로 돌아가세요");
    epoch++;
    saving=true;
    try {
      const result=await invoke("save_article_body",{project,id,version,body});
      if (!result || result.project!==project || result.doc.id!==id || result.body!==body)
        throw Error("저장 결과 확인 필요");
      display(result);
      return result.contentVersion;
    } finally {
      saving=false;
    }
  }
  function cancel() {
    if (!form || saving) return;
    form.remove();
    form=null;
    $("#body .markdown").hidden=false;
    edit.setAttribute("aria-pressed","false");
    history.refresh();
    edit.focus();
    $("#body .reading").focus({preventScroll:true});
  }
  async function save() {
    if (!form || saving) return;
    const source=$("#body-source");
    const before=current().body, after=source.value;
    if (before===after) return cancel();
    const id=current().doc.id;
    form.querySelectorAll("button,textarea").forEach(b=>b.disabled=true);
    try {
      let version=await write(id,current().contentVersion,after);
      history.record({
        command:"본문 수정",
        async apply(redo) {
          version=await write(id,version,redo ? after : before);
        },
      });
      $("#body .reading").focus({preventScroll:true});
    } catch (error) {
      if (!form) return;
      form.querySelectorAll("button,textarea").forEach(b=>b.disabled=false);
      $("#body-message").textContent="저장 안 됨 · "+String(error);
      source.focus();
    }
  }
  function start() {
    if (editingUnavailable()) return;
    if (form) {
      if ($("#body-source").value===current().body) cancel();
      else $("#body-source").focus();
      return;
    }
    epoch++;
    const article=$("#body .markdown");
    form=document.createElement("section");
    form.id="body-form";
    form.innerHTML='<textarea id="body-source" spellcheck="false" aria-label="Markdown 본문"></textarea>'+
      '<div><span id="body-message" role="status">Markdown 본문 · Ctrl+S로 저장</span>'+
      '<button id="body-cancel">편집 취소</button><button id="body-save">저장</button></div>';
    article.hidden=true;
    article.before(form);
    edit.setAttribute("aria-pressed","true");
    const source=$("#body-source");
    source.value=current().body;
    $("#body-save").onclick=save;
    $("#body-cancel").onclick=cancel;
    form.addEventListener("keydown",ev=>{
      if (shortcuts.widgetBlocked(ev)) return;
      if (ev.ctrlKey && ev.key.toLowerCase()==="s") {
        ev.preventDefault();
        void save();
      } else if (ev.key==="Escape") {
        ev.preventDefault();
        if (source.value===current().body) cancel();
        else $("#body-cancel").focus();
      }
    });
    source.focus();
  }
  function editingUnavailable() {
    return saving || navigating() || history.busy() || edit.disabled || !current();
  }
  edit.onclick=start;
  window.addEventListener("keydown",ev=>{
    if (ev.defaultPrevented || shortcuts.widgetBlocked(ev) || editingUnavailable() ||
        !ev.ctrlKey || ev.altKey || ev.shiftKey || ev.metaKey || ev.key.toLowerCase()!=="e") return;
    ev.preventDefault();
    start();
  });
  return {history,bind,blocked,epoch:()=>epoch};
}
