import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {installThemeControls} from "../../src/markdown/theme-controls.js";
import {afterEach, beforeEach, expect, test, vi} from "vitest";
import {findTargets} from "../../src/palette-model.js";
import {
  markdownBlocks, markdownHit, mountEditor, parseMarkdown, readOffset, readRange, readRanges, refreshEditorSource,
  renderMarkdown, resolveAnchor, sourceOffset, sourcePoint,
} from "../../src/reader-markdown.js";
import {
  documentThemeOf, importDocumentTheme, obsidianSheet, palettes, scopedSelector, safeThemeValue, watchReaderTheme,
} from "../../src/reader-theme.js";

const documents = [
  {id:"c", kind:"relation", name:"출력 상한", file:"명제/출력 상한.md"},
  {id:"n", kind:"note", name:"강화 효과", file:"자료/강화 효과.md"},
  {id:"d", kind:"note", name:"강화", file:"자료/강화.md", conflict:true},
];
const part = (body, extra) => ({...documents[0], documents, body, bodyStart:8, project:"test", ...extra});
function searchMarkdown(doc, text) {
  const blocks=markdownBlocks(doc);
  const sections=new Map([[doc.id,{doc,blocks}]]);
  return findTargets({docs:[{...doc,kind:"note"}],sections,mode:"find"},text)
    .flatMap(row=>row.hits).filter(hit=>hit.block!=null)
    .map(hit=>markdownHit(blocks[hit.block],hit));
}
const excerpt = hit => [...hit.text].slice(hit.indices[0],hit.indices.at(-1)+1).join("");
// CodeMirror measures the caret after a completion transaction.
Range.prototype.getClientRects ||= () => [];
Range.prototype.getBoundingClientRect ||= () => new DOMRect();
let host, view;
const key = (key, options) => view.contentDOM.dispatchEvent(new KeyboardEvent("keydown",
  {key, bubbles:true, cancelable:true, ...options}));
beforeEach(() => {
  document.body.innerHTML = '<div id="rg-workbench"><article class="markdown-host"></article></div>';
  host = document.querySelector("article");
  window.__TAURI__ = {core:{invoke:vi.fn()}};
  // Pele falls back to its own metrics in the absence of a canvas.
  vi.spyOn(HTMLCanvasElement.prototype,"getContext").mockReturnValue(null);
  vi.stubGlobal("matchMedia", () => ({matches:false, addEventListener(){}, removeEventListener(){}}));
});
afterEach(() => {
  view?.destroy();
  view = undefined;
  delete window.__TAURI__;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("maps visible Markdown to Unicode source positions and skips hidden syntax", () => {
  const doc = part("## 이유\n\n😀 **출력** ==130 kW== %%감춤%%\n[[강화 효과|별칭]]\n\n> [!warning]- 접힘\n> 검토");
  const at = doc.body.indexOf("출력");
  renderMarkdown(doc,host);
  expect(sourcePoint(doc,at)).toEqual({line:10,column:5});
  expect(sourceOffset(doc,{line:10,column:5})).toBe(at);
  const range = readRange(host,at,at+2);
  expect(range.toString()).toBe("출력");
  expect(readOffset(range.startContainer,range.startOffset)).toBe(at);
  expect(resolveAnchor(doc,"이유")).toBe(doc.body.indexOf("이유"));
  for (const q of ["감춤","**","강화 효과","warning"]) expect(searchMarkdown(doc,q)).toEqual([]);
  expect(searchMarkdown(doc,"별칭")[0].from).toBe(doc.body.indexOf("별칭"));
  expect(searchMarkdown(doc,"검토")[0].line).toBe(14);
  expect(excerpt(searchMarkdown(doc,"130kW")[0])).toBe("130 kW");
  expect(searchMarkdown(doc,"13kW")[0].segments.map(s=>doc.body.slice(s.from,s.to))).toEqual(["13","kW"]);
  expect(parseMarkdown(doc).runs.find(r=>r.from===at)).toMatchObject({line:10,column:5,text:"출력"});

  const heading=part("## 😀 **출력** [[강화 효과|상한]]\n\n출력 상한\n\n😀 가가가\n\n100 kW × 1.3 = 130 kW");
  for (const query of ["ㅊㄽㅎ","ㅊㄹㅅㅎ","cftg"]) {
    const hits=searchMarkdown(heading,query);
    expect(hits).toMatchObject([
      {field:"heading",indices:[2,3,5,6],line:8,column:8},
      {field:"body",indices:[0,1,3,4],line:10,column:1},
    ]);
    for(const hit of hits)
      expect(hit.segments.map(s=>heading.body.slice(s.from,s.to))).toEqual(["출력","상한"]);
  }
  const first=heading.body.indexOf("가가");
  expect(searchMarkdown(heading,"가가")).toMatchObject([
    {from:first,to:first+2,line:12,column:3},{from:first+1,to:first+3,line:12,column:4},
  ]);
  const tight=heading.body.lastIndexOf("13");
  expect(searchMarkdown(heading,"13kW")).toMatchObject([{
    from:tight,segments:[{from:tight,to:tight+2},{from:tight+4,to:tight+6}],
  }]);
  const separated=part("앞 **글자** [[강화 효과|뒷글자]]\n\n다른 문단\n\n| 한칸 | 두칸 |\n|---|---|\n| 100 | kW |");
  expect(searchMarkdown(separated,"글자뒷글자")).toHaveLength(1);
  for(const q of ["뒷글자다른문단","100kW","   "]) expect(searchMarkdown(separated,q)).toEqual([]);

  const wrapped=part("문단의 **첫줄**\n둘째 글자");
  const sections=new Map([[wrapped.id,{blocks:markdownBlocks(wrapped)}]]);
  const rows=findTargets({docs:[{...wrapped,kind:"note"}],sections,mode:"find"},"둘째");
  expect(rows[0].hits[0].line).toBe(9);
  expect(searchMarkdown(wrapped,"첫줄둘째")[0].segments.map(s=>wrapped.body.slice(s.from,s.to)))
    .toEqual(["첫줄","둘째"]);

  const named = {id:"a", name:"😀 A very very long title", file:"a.md"};
  for (const token of ["[[id:a]]", "[](rulegraph:a)"]) {
    const linked = part("앞\n😀 "+token+" 다음",{documents:[...documents,named]});
    const from=linked.body.indexOf(token), to=from+token.length;
    renderMarkdown(linked,host);
    const hit=searchMarkdown(linked,"title")[0];
    expect(excerpt(hit)).toBe("title");
    expect(hit).toMatchObject({line:9,column:3,from,to,segments:[{from,to}]});
    expect(readRange(host,from,to).toString()).toBe(named.name);
    expect(readRange(host,from,to,hit.segments[0]).toString()).toBe("title");
    expect(searchMarkdown(linked,"ile")[0].segments.map(s=>readRange(host,s.from,s.to,s).toString()))
      .toEqual(["i","le"]);
    const label=host.querySelector("[data-doc-link=a] span").firstChild;
    expect(readOffset(label,label.length)).toBe(to);
    expect(searchMarkdown(linked,"다음")[0].from).toBe(linked.body.indexOf("다음"));
    expect(parseMarkdown(linked).runs.every(r=>linked.body.slice(r.from,r.from+r.text.length)===r.text)).toBe(true);
  }
});

test("indexes Markdown source spans once per redraw across many paragraph matches", () => {
  const count=256;
  const doc=part(Array(count).fill("😀 출력 상한").join("\n\n"));
  renderMarkdown(doc,host);
  const hits=searchMarkdown(doc,"출력");
  const paragraphs=host.querySelectorAll("p");
  expect(hits).toHaveLength(count);
  const scans=vi.spyOn(host,"querySelectorAll");
  const visits=vi.spyOn(Element.prototype,"closest");
  const range=readRanges(host);
  // Search order need not follow the source order.
  for (let i=count-1;i>=0;i--) {
    const {from,to}=hits[i];
    const selected=range(from,to);
    expect(selected.startContainer).toBe(paragraphs[i].firstChild.firstChild);
    expect(selected.toString()).toBe("출력");
  }
  expect(scans).toHaveBeenCalledTimes(1);
  expect(visits.mock.calls.length).toBeLessThanOrEqual(count*2);
  visits.mockRestore();
  scans.mockRestore();

  // Same host, new DOM. At adjacent boundaries the selected characters
  // determine which text node owns each endpoint.
  const adjacent=part("앞[[id:n]][[id:c]]뒤");
  renderMarkdown(adjacent,host);
  const fresh=readRanges(host);
  const left=adjacent.body.indexOf("[["), right=adjacent.body.lastIndexOf("[[");
  const last=adjacent.body.indexOf("뒤");
  const title=fresh(right,last,{displayFrom:0,displayTo:2});
  expect(title.toString()).toBe("출력");
  expect(title.startContainer.parentElement.closest(".doc-link").dataset.docLink).toBe("c");
  expect(fresh(left,right).toString()).toBe("강화 효과");
  expect(fresh(0,left).endContainer).toBe(host.querySelector("p").firstChild.firstChild);
  expect(fresh(last,last+1).startContainer).toBe(host.querySelector("p").lastChild.firstChild);
  expect(fresh(0,last+1).toString()).toBe("앞강화 효과출력 상한뒤");
  expect(fresh(last+2)).toBeNull();

  const live=part("[[id:n]]본문[[id:c]]");
  view=mountEditor(live,host);
  const widgets=readRanges(host);
  const [literal]=searchMarkdown(live,"본문")[0].segments;
  const [generated]=searchMarkdown(live,"강화")[0].segments;
  expect(widgets(literal.from,literal.to,literal)).toBeNull();
  expect(widgets(generated.from,generated.to,generated).toString()).toBe("강화");
  view.dispatch({selection:{anchor:1}});
  expect(readRanges(host)(generated.from,generated.to,generated)).toBeNull();
});

test("resolves unique project links and limits embeds to local content", async () => {
  const doc = part("[[강화 효과|30% 강화]] [자료](../자료/강화%20효과.md#이유) [[강화]]\n\n![[강화 효과]]\n\n![[회전축.jpg|180]]\n\n![원격](https://example.invalid/x.png) <img onerror=bad src=x>");
  const invoke = window.__TAURI__.core.invoke;
  invoke.mockImplementation(async cmd => cmd === "article_image" ? "data:image/jpeg;base64,YQ==" :
    {...documents[1],body:"내부 본문\n\n- [ ] 안쪽\n\n![[출력 상한]]",bodyStart:2});
  renderMarkdown(doc,host);
  expect(host.querySelector("[data-doc-link=n]").textContent).toBe("30% 강화");
  expect(host.querySelector("[data-anchor]").dataset.anchor).toBe("이유");
  expect(host.querySelector("[data-doc-link=d], [onerror], a[href]")).toBeNull();
  await vi.waitFor(() => expect(host.querySelector(".note-embed")?.textContent).toContain("내부 본문"));
  expect(host.querySelector(".note-embed input").disabled).toBe(true);
  expect(host.querySelector("img").src).toBe("data:image/jpeg;base64,YQ==");
  expect(host.querySelector("img").style.width).toContain("180px");
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(searchMarkdown(doc,"내부 본문")).toEqual([]);
  const ambiguous = part("[[강화 효과]]",{documents:[...documents,{...documents[1],id:"s",file:"설비/강화 효과.md"}]});
  renderMarkdown(ambiguous,host);
  expect(host.querySelector("[data-doc-link]")).toBeNull();
  const root = {...documents[1],id:"root",file:"강화 효과.md"};
  const missing=part("[강화 효과](강화%20효과.md) [루트](../강화%20효과.md)",{documents:[...documents,root]});
  renderMarkdown(missing,host);
  expect(host.querySelector(".unresolved")?.textContent).toBe("강화 효과");
  expect([...host.querySelectorAll("[data-doc-link]")].map(n=>n.textContent)).toEqual(["루트"]);
});

test("formats drafts and navigates editable table cells", () => {
  const doc = part("## 설계\n\n**기본** ==강화==\n\n| 조건 | 출력 |\n| :-- | --: |\n| 기본 | 100 kW |");
  const onChange = vi.fn();
  view = mountEditor(doc,host,{onChange});
  expect(host.querySelector(".md-heading").textContent).toBe("설계");
  expect(host.querySelector(".md-row").querySelectorAll(".md-cell")).toHaveLength(2);
  view.dispatch({selection:{anchor:doc.body.indexOf("기본")}});
  expect(host.querySelector("strong").textContent).toBe("**기본**");
  expect(host.querySelector("mark").textContent).toBe("강화");
  view.dispatch({selection:{anchor:doc.body.lastIndexOf("기본")}});
  key("Tab");
  expect(view.state.selection.main.head).toBe(doc.body.indexOf("100"));
  view.dispatch(view.state.replaceSelection("1"));
  expect(onChange).toHaveBeenLastCalledWith(doc.body.replace("100","1100"));
  const state = view.state;
  view.destroy();
  view = mountEditor({...doc,body:state.doc.toString()},host,{state});
  key("z",{ctrlKey:true});
  expect(view.state.doc.toString()).toBe(doc.body);
});

test("completes wiki links without committing composing input", async () => {
  const doc = part("");
  view = mountEditor(doc,host,{});
  view.focus();
  view.dispatch(view.state.replaceSelection("[[강화"));
  await vi.waitFor(() => expect(host.querySelector('[role="option"]')?.textContent).toContain("강화 효과"));
  key("Enter",{isComposing:true,keyCode:229});
  expect(view.state.doc.toString()).toBe("[[강화");
  key("Enter");
  expect(view.state.doc.toString()).toBe("[[강화 효과]]");
});

const frame = () => new Promise(resolve=>requestAnimationFrame(resolve));
const completion = () => host.querySelector(".document-completion");
const options = () => [...completion().querySelectorAll('[role="option"]')];
const titles = () => options().map(el=>el.querySelector("span").textContent);
const marked = el => [...el.querySelectorAll("mark")].map(m=>m.textContent).join("");
async function editLink(text, head=text.length) {
  view.dispatch({changes:{from:0,to:view.state.doc.length,insert:text},selection:{anchor:head}});
  await frame();
}

test("ranks link completions like search and highlights only matched document fields", async () => {
  const docs = [...documents,
    {kind:"node",id:"en",name:"CFTG",file:"en.md"},
    {kind:"node",id:"g",name:"가치",file:"g.md"},
    {kind:"node",id:"gg",name:"까치",file:"gg.md"},
    {kind:"node",id:"kw",name:"100 kW × 1.3 = 130 kW",file:"kw.md"},
    {kind:"node",id:"sum",name:"총출력",file:"sum.md"},
    {kind:"note",id:"power",name:"출력",file:"power.md"},
    {kind:"definition",id:"drop",name:"출력 감쇠",file:"drop.md"},
    {kind:"node",id:"z",name:"😀Power <img> Limit",file:"자료/상한.md",intro:{definition:"검색본문"}},
    {kind:"relation",id:"other",name:"제한",file:"출력/조건.md",text:"검색본문"},
  ];
  view = mountEditor(part("",{documents:docs}),host);
  view.focus();
  await editLink("[[출 력");
  expect(titles()).toEqual(["출력","출력 감쇠","출력 상한","총출력","제한"]);
  expect(marked(options().at(-1).querySelector("small"))).toBe("출력");
  await editLink("[[ㅊ ㄹㅅ");
  expect(titles()).toEqual(["출력 상한"]);
  expect(marked(options()[0])).toBe("출력상");
  view.contentDOM.dispatchEvent(new Event("compositionstart"));
  await editLink("[[ㅊㄽㅎ");
  view.contentDOM.dispatchEvent(new Event("compositionend"));
  await frame();
  expect(view.state.doc.toString()).toBe("[[ㅊㄽㅎ");
  expect(completion().hidden).toBe(false);
  expect(titles()).toEqual(["출력 상한"]);
  expect(marked(options()[0].querySelector("span"))).toBe("출력상한");
  expect(marked(options()[0].querySelector("small"))).toBe("");
  key("Tab");
  expect(view.state.doc.toString()).toBe("[[출력 상한]]");
  await editLink("[[ㅊㄹㅅㅎ");
  expect(titles()).toEqual(["출력 상한"]);
  await editLink("[[c ftg");
  expect(titles()).toEqual(["CFTG","출력 상한"]);
  expect(options().map(marked)).toEqual(["CFTG","출력상한"]);
  expect(view.state.doc.toString()).toBe("[[c ftg");
  key("ArrowDown");
  key("Enter");
  expect(view.state.doc.toString()).toBe("[[출력 상한]]");
  await editLink("[[rc");
  expect(titles()).toEqual(["가치"]);
  await editLink("[[Rc");
  expect(titles()).toEqual(["까치","가치"]);
  await editLink("[[13kW");
  const numeric=options()[0].querySelector("span");
  expect(marked(numeric)).toBe("13kW");
  expect(numeric.firstChild.textContent).toBe("100 kW × 1.3 = ");
  await editLink("[[ㄽ");
  expect(marked(options()[0])).toBe("력상");
  await editLink("[[p Wl");
  expect(titles()).toEqual(["😀Power <img> Limit"]);
  expect(marked(options()[0])).toBe("PwL");
  expect(completion().querySelector("img")).toBeNull();
  await editLink("[[ID:DrOp");
  expect(titles()).toEqual(["출력 감쇠"]);
  expect(options()[0].querySelector("small").textContent).toContain("drop.md");
  await editLink("[[검색본문");
  expect(completion().hidden).toBe(true);
});

test("offers only resolvable wiki targets and disambiguates duplicate titles", async () => {
  const duplicate = {...documents[1],id:"root",file:"강화 효과.md"};
  const docs = [...documents,duplicate,
    {...duplicate,id:"missing",error:"없음"}, {...duplicate,id:"denied",unavailable:true},
    {...duplicate,id:"sheet",kind:"sheet"}, {...duplicate,id:""}, {...duplicate,id:"dup"},
    {...duplicate,id:"dup",name:"다른 이름"}, {...duplicate,id:"bad#id",name:"별칭|문서",file:"[x].md"},
  ];
  const doc = part("",{documents:docs});
  view = mountEditor(doc,host);
  view.focus();
  await editLink("[[");
  expect(titles()).toEqual(["강화 효과","강화 효과","출력 상한"]);
  for (const [target,token] of [[documents[1],"자료/강화 효과.md"],[duplicate,"id:root"]]) {
    await editLink("[[강화");
    const row = options().find(el=>el.querySelector("small").textContent===target.file);
    row.querySelector("mark").click();
    const body = view.state.doc.toString();
    expect(body).toBe("[["+token+"]]");
    const preview = document.createElement("div");
    renderMarkdown({...doc,body},preview);
    expect(preview.querySelector("[data-doc-link]")?.dataset.docLink).toBe(target.id);
  }
});

test("keeps generated note links on the same ID after rename and title reuse", async () => {
  const id="6bb8d1c8-df55-4db3-afe7-5100bd979264";
  const note={id,kind:"note",name:"연료 비용",file:"자료/"+id+".md"};
  const doc=part("",{documents:[...documents,note]});
  view=mountEditor(doc,host);
  view.focus();
  const manual="\n\n[[강화 효과|수동 링크]]";
  await editLink("[[연료]]"+manual,4);
  expect(titles()).toEqual([note.name]);
  key("Enter");
  const body="[[id:"+id+"]]"+manual;
  expect(view.state.doc.toString()).toBe(body);
  view.dispatch({selection:{anchor:body.length}});

  const renamed={...note,name:"발전 원가"};
  const reused={...note,id:"other",file:"자료/other.md"};
  const legacy={kind:"note",id:"prior",name:"재가동 비용",file:"자료\\예전 이름.md"};
  const node={kind:"node",id:"line",name:"송전선",file:"자료/line.md"};
  const updated={...doc,body,documents:[...documents,reused,renamed,legacy,node]};
  refreshEditorSource(view,updated);
  expect(view.state.doc.toString()).toBe(body);
  const preview=document.createElement("div");
  renderMarkdown(updated,preview);
  for(const pane of [view.contentDOM,preview]){
    const link=pane.querySelector("[data-doc-link]");
    expect(link.dataset.docLink).toBe(id);
    expect(link.textContent).toBe(renamed.name);
  }
  expect(searchMarkdown(updated,"발전 원가")).toHaveLength(1);
  expect(searchMarkdown(updated,"연료 비용")).toEqual([]);
  for(const suffix of ["#한도","#한도|기준"]){
    await editLink("[[발전"+suffix+"]]",4);
    expect(titles()).toEqual([renamed.name]);
    key("Tab");
    const anchored=view.state.doc.toString();
    expect(anchored).toBe("[[id:"+id+suffix+"]]");
    renderMarkdown({...updated,body:anchored},preview);
    const link=preview.querySelector("[data-doc-link]");
    expect([link.dataset.docLink,link.dataset.anchor]).toEqual([id,"한도"]);
    expect(link.textContent).toBe(suffix.includes("|")?"기준":renamed.name+"#한도");
  }
  await editLink("[[재가동");
  key("Enter");
  expect(view.state.doc.toString()).toBe("[[id:prior]]");
  await editLink("[[송전");
  key("Enter");
  expect(view.state.doc.toString()).toBe("[[송전선]]");
});

test("keeps link suggestions visible across spaces and confirms the latest match with Tab or Enter", async () => {
  view = mountEditor(part(""),host);
  view.focus();
  await editLink("[[");
  key("ArrowDown");
  const active = () => completion().querySelector('[aria-selected="true"] span').textContent;
  expect(active()).toBe("출력 상한");
  const changes = vi.fn();
  const observer = new MutationObserver(changes);
  observer.observe(completion(),{attributes:true,attributeFilter:["hidden"]});
  expect(key(" ")).toBe(true);
  expect(completion().hidden).toBe(false);
  view.dispatch(view.state.replaceSelection(" "));
  await frame();
  observer.disconnect();
  expect(changes).not.toHaveBeenCalled();
  expect(active()).toBe("출력 상한");
  expect(key("Tab")).toBe(false);
  expect(view.state.doc.toString()).toBe("[[출력 상한]]");
  await editLink("[[강화");
  key(" ");
  view.dispatch(view.state.replaceSelection(" "));
  await frame();
  expect(view.state.doc.toString()).toBe("[[강화 ");
  expect(completion().hidden).toBe(false);
  view.dispatch(view.state.replaceSelection("효"));
  expect(key("Enter")).toBe(false);
  expect(view.state.doc.toString()).toBe("[[강화 효과]]");
  await editLink("[[");
  view.dispatch(view.state.replaceSelection("출상"));
  key("Tab");
  expect(view.state.doc.toString()).toBe("[[출력 상한]]");
  await frame();
  expect(completion().hidden).toBe(true);
  await editLink("[[강");
  view.dispatch(view.state.replaceSelection("xyz"));
  key("Enter");
  expect(view.state.doc.toString()).toBe("[[강xyz\n");
});

test("protects composing input, aliases and editor shortcuts during link completion", async () => {
  view = mountEditor(part(""),host);
  view.focus();
  view.contentDOM.dispatchEvent(new Event("compositionstart"));
  await editLink("[[ㅊ");
  expect(titles()).toEqual(["출력 상한"]);
  expect(marked(options()[0])).toBe("출");
  for (const k of ["Tab","Enter"]) key(k,{isComposing:true,keyCode:229});
  expect(view.state.doc.toString()).toBe("[[ㅊ");
  view.contentDOM.dispatchEvent(new Event("compositionend"));
  await frame();
  expect(completion().hidden).toBe(true);
  await editLink("[[강");
  for (const modifiers of [{ctrlKey:true},{shiftKey:true},{ctrlKey:true,shiftKey:true}])
    expect(key("Tab",modifiers)).toBe(true);
  view.contentDOM.dispatchEvent(new Event("compositionstart"));
  view.dispatch(view.state.replaceSelection("화"));
  for (const k of ["Tab","Enter"]) key(k,{isComposing:true,keyCode:229});
  expect(view.state.doc.toString()).toBe("[[강화");
  view.contentDOM.dispatchEvent(new Event("compositionend"));
  key("Tab");
  expect(view.state.doc.toString()).toBe("[[강화 효과]]");
  for (const [tail,suffix] of [["]]",""],["]",""],["|별칭]]","|별칭"],["|별칭","|별칭"],
      ["\\|별칭]]","\\|별칭"],["화#경계|별칭]]","#경계|별칭"]]) {
    await editLink("[[강"+tail,3);
    key("Enter");
    expect(view.state.doc.toString()).toBe("[[강화 효과"+suffix+"]]");
    await frame();
    expect(completion().hidden).toBe(true);
  }
  const header="| 항목 | 수치 |\n|---|---|\n";
  for (const confirm of ["Tab","Enter"]) {
    for (const [row,expected] of [
      ["| [[강| 900 |","| [[강화 효과]]| 900 |"],
      ["| [[강| 900]] |","| [[강화 효과]]| 900]] |"],
      ["| [[강\\|별칭| [[출력 상한]] |","| [[강화 효과\\|별칭]]| [[출력 상한]] |"],
      ["| [[강화\\|별칭]] | [[출력 상한]] |","| [[강화 효과\\|별칭]] | [[출력 상한]] |"],
      ["| [[출 | [[강 |","| [[출 | [[강화 효과]] |"],
    ]) {
      const text=header+row;
      await editLink(text,text.indexOf("[[강")+3);
      expect(key(confirm)).toBe(false);
      expect(view.state.doc.toString()).toBe(header+expected);
    }
  }
  await editLink("앞 [[출 그리고 [[강");
  key("Tab");
  expect(view.state.doc.toString()).toBe("앞 [[출 그리고 [[강화 효과]]");
  await editLink("[[강");
  key("Escape");
  expect(completion().hidden).toBe(true);
  expect(key("Tab")).toBe(true);
  key("Enter");
  expect(view.state.doc.toString()).toBe("[[강\n");
  await editLink("`[[강`",4);
  expect(completion().hidden).toBe(true);
});

test("renders offline Markdown extensions in reading and editing", () => {
  const doc = part("> [!warning]+ 상한\n> ==🔴초과==\n\n- [x] 확인\n\n계산 $2+2$[^n]\n\n~~~python\nx = 4\n~~~\n\n~~~mermaid\nflowchart LR\n A --> B\n~~~\n\n[^n]: 근거");
  renderMarkdown(doc,host);
  expect(host.querySelector("details.callout-warning").open).toBe(true);
  expect(Number(host.querySelector("input[data-task]").dataset.task)).toBe(doc.body.indexOf("[x]")+1);
  for (const mode of ["read","edit"]) {
    if (mode==="edit") view = mountEditor(doc,host,{});
    for (const selector of [".color-0",".ref-number",".equation svg",".diagram svg",".token.number"])
      expect(host.querySelector(selector),selector).toBeTruthy();
    expect(host.querySelector("script,svg style,foreignObject,[onclick]")).toBeNull();
  }
});

test("Rulegraph underlines only level one headings in reading and live editing", () => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(readFileSync(resolve(import.meta.dirname,"../../src/markdown/rulegraph.css"),"utf8"));
  // jsdom retains the gradient shorthand in CSSOM but cannot compute its image.
  const rules = [...sheet.cssRules];
  const root = document.createElement("section");
  root.className = "obsidian-theme document-theme";
  host.replaceWith(root);
  root.append(host);
  const doc = part("# 출력 상한\n\n## 설계 의도\n\n### 근거");
  renderMarkdown(doc,host);
  for (const mode of ["read","edit"]) {
    if (mode==="edit") view = mountEditor(doc,host,{});
    const headings = [...host.querySelectorAll("h1,h2,h3,.md-heading")];
    const marked = test => headings.filter(el=>rules.some(rule=>test(rule.style) && el.matches(rule.selectorText)))
      .map(el=>el.textContent);
    for (const palette of [...Object.keys(palettes),null]) {
      if (palette) root.dataset.palette = palette;
      else delete root.dataset.palette;
      const expected = palette ? ["출력 상한"] : [];
      expect(marked(style=>style.background.includes("linear-gradient"))).toEqual(expected);
      expect(marked(style=>parseFloat(style.paddingBottom)>0)).toEqual(expected);
    }
  }
});

test("keeps reader appearance separate and validates local styles", async () => {
  const theme = documentThemeOf({theme:"light",palette:"teal",highlight:"3"});
  expect(theme).toEqual({theme:"rulegraph",palette:"teal",highlight:"3",files:[]});
  expect(documentThemeOf().palette).toBe("indigo");
  expect(scopedSelector("body.theme-dark h1, :root, .theme-light")).toBe(":scope.theme-dark h1, :scope, :scope.theme-light");
  for (const value of ['url(https://example.invalid)', 'image-set("a.png" 1x)', 'u\\72l(file:///x)', 'src("a")'])
    expect(safeThemeValue(value)).toBe(false);
  expect(safeThemeValue("hsl(57 40% 38% / .541)")).toBe(true);
  const stop = watchReaderTheme(host,theme);
  expect(host.dataset.palette).toBe("teal");
  expect(document.documentElement.dataset.palette).toBeUndefined();
  await expect(importDocumentTheme(theme,{name:"theme.css",text:async()=>""})).rejects.toThrow();
  expect(host.dataset.palette).toBe("teal");
  stop();
});

test("shares both live theme previews and rejects invalid imports", async () => {
  const html=readFileSync(resolve(import.meta.dirname,"../../src/workspace.html"),"utf8");
  const parsed=new DOMParser().parseFromString(html,"text/html");
  // Settings starts on General. This isolated preview mounts the selected Appearance tab.
  const appearance=parsed.getElementById("appearance-panel");
  appearance.hidden=false;
  document.body.replaceChildren(appearance);
  const send=vi.fn(), reset=vi.fn();
  const ui=installThemeControls(send,reset);
  const el=id=>document.getElementById(id);
  ui.show(undefined,true);
  expect(el("reader-theme-panel").hidden).toBe(true);
  el("reader-theme-open").click();
  expect(document.activeElement).toBe(el("document-theme"));
  expect(document.querySelector(".appearance-scroll").hidden).toBe(true);
  const blue=el("default-highlight");
  const change=el=>el.dispatchEvent(new Event("change"));
  blue.value="4";
  change(blue);
  expect(document.querySelectorAll(".theme-preview[data-highlight-override]")).toHaveLength(2);
  document.querySelector("#palette-settings [data-palette=teal]").click();
  expect(blue.value).toBe("theme");
  expect(document.querySelectorAll(".theme-preview[data-palette=teal]")).toHaveLength(2);
  const importCss=async css=>{
    Object.defineProperty(el("theme-file"),"files",{value:[{name:"theme.css",text:async()=>css}],configurable:true});
    change(el("theme-file"));
    await vi.waitFor(()=>expect(el("import-theme").disabled).toBe(false));
  };
  await importCss(".theme-light { --h2-color: seagreen }");
  expect(el("document-theme").value).toBe("file-1");
  expect(document.querySelectorAll(".theme-preview[data-reader-theme=file-1]")).toHaveLength(2);
  const last=send.mock.calls.at(-1)[0];
  expect(last).toMatchObject({type:"document-theme",documentTheme:{theme:"file-1",palette:"teal",highlight:"theme"}});
  await importCss("");
  expect(el("theme-message").hidden).toBe(false);
  expect(el("document-theme").value).toBe("file-1");
  ui.show(last.documentTheme,true);
  expect(el("document-theme").value).toBe("file-1");
  el("restore-document-theme").click();
  expect(reset).toHaveBeenCalledOnce();
  expect(el("document-theme").value).toBe("rulegraph");
  expect(document.adoptedStyleSheets).toHaveLength(0);
});

test("confines Blue Topaz and nested imported rules to the reading surface", async () => {
  const custom=obsidianSheet([
    ":root { --h2-color: #222; }",
    "body { &.theme-dark { --h2-color: #def; } .markdown-rendered { color: tomato; } }",
    "@media screen { .theme-light h3 { color: blue; position: fixed; } }",
    "@font-face {font-family:remote;src:url(https://example.invalid/font.woff2)}",
    "@keyframes exterior {to {color:red}}",
    ".markdown-rendered { background-image:url(file:///home/test); --hostile:url(https://example.invalid/x); }",
  ].join("\n"));
  const rules=custom.cssRules[0].cssRules;
  expect(rules).toHaveLength(1);
  const scoped=rules[0].cssText;
  expect(scoped).toContain("@scope ([data-reader-theme])");
  expect(scoped).toContain(":scope.theme-light h3");
  expect(scoped).toContain("--h2-color");
  expect(scoped).not.toMatch(/keyframes|font-face|url\(|position:|--hostile/);
  const {default:topaz}=await import("../../src/markdown/vendor/blue-topaz.min.js");
  const sheet=obsidianSheet(topaz);
  const rulesText=sheet.cssRules[0].cssText;
  expect(rulesText).toContain("--text-highlight-bg-h-light");
  expect(rulesText).toContain("--text-highlight-bg-a-dark");
  expect(rulesText).not.toMatch(/@import|@keyframes|@font-face|url\(/i);
  const selected=await importDocumentTheme(documentThemeOf(),{name:"theme.css",text:async()=>topaz});
  expect(obsidianSheet(selected.files[0].css)).toBe(sheet);
  const stop=watchReaderTheme(host,selected);
  expect(host.dataset.readerTheme).toBe("file-1");
  expect(document.adoptedStyleSheets).toContain(sheet);
  window.dispatchEvent(new CustomEvent("reader-appearance",{detail:documentThemeOf()}));
  expect(document.adoptedStyleSheets).not.toContain(sheet);
  stop();
});
