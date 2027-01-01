// Personal document appearance is independent of app chrome and Markdown.
// The same theme source is used by the settings previews and standalone readers.
export const palettes = {indigo:"인디고 · 민트",teal:"청록 · 살구",violet:"보라 · 레몬"};
export const highlights = ["빨강","주황","노랑","초록","파랑","보라","민트","살구","레몬"];
const maxBytes = 3 * 1024 * 1024;

export function documentThemeOf(raw) {
  const files = Array.isArray(raw?.files) ? raw.files.slice(0,32).map(f=>({name:f?.name,css:f?.css})) : [];
  if (files.some(f=>typeof f.name!=="string" || typeof f.css!=="string" || !f.css.trim()) ||
      (files.length && new TextEncoder().encode(JSON.stringify(files)).length>maxBytes)) files.length=0;
  const selected = /^file-([1-9]\d*)$/.exec(raw?.theme);
  const theme = raw?.theme==="blue-topaz" || (selected && files[+selected[1]-1]) ? raw.theme : "rulegraph";
  return {theme,palette:Object.hasOwn(palettes,raw?.palette) ? raw.palette : "indigo",
    highlight:typeof raw?.highlight==="string" && /^[0-8]$/.test(raw.highlight) ? raw.highlight : "theme", files};
}

export function scopedSelector(input) {
  // @scope excludes its own root from ordinary descendant selectors in WebView2.
  // Map Obsidian's html, body and theme classes to that root, including nested CSS.
  return input.replace(/(^|[\s,(>+~])(?:html\s+)?(?:body|html|:root)(?=[^\w-]|$)/gi,"$1:scope")
    .replace(/(^|[\s,(>+~])(\.theme-(?:light|dark))\b/g,"$1:scope$2")
    .replace(/(:scope|&)\s+:scope(?=\.theme-|[\s,(>+~]|$)/g,"$1")
    .replace(/\bspan(?=\.cm-(?:highlight|strong|em|strikethrough|inline-code)\b)/g,":is(span,mark,strong,em,del,code)")
    .replace(/\ba(?=\.internal-link\b)/g,":is(a,button)");
}

export function safeThemeValue(value) {
  // No fetch-capable functions, escapes, interpolated attributes or declarations
  // that could break out of a rule during CSSOM serialization.
  return !/[\\{}@]|\/\*|(?:url|image|image-set|src|attr|paint|expression|element)\s*\(/i.test(value);
}

const paintProperty = /^(?:(?:background|border|font|text|outline)(?:-[\w-]+)?|color|caret-color|box-shadow|line-height|letter-spacing|word-spacing|fill|stroke|accent-color|vertical-align|list-style-type)$/;
function themeRules(rules) {
  let result="";
  for (const rule of rules) {
    const type=rule.constructor.name;
    if (["CSSMediaRule","CSSSupportsRule","CSSContainerRule","CSSLayerBlockRule"].includes(type)) {
      const content=themeRules(rule.cssRules);
      if (!content) continue;
      if (type==="CSSLayerBlockRule") result+=content;
      else if (safeThemeValue(rule.conditionText)) {
        const kind=type==="CSSMediaRule" ? "media" : type==="CSSContainerRule" ? "container" : "supports";
        result+="@"+kind+" "+rule.conditionText+"{"+content+"}";
      }
      continue;
    }
    // No imports, keyframes, font faces, global properties or plugin rules.
    if (type!=="CSSStyleRule" && type!=="CSSNestedDeclarations") continue;
    const style=rule.style;
    for (const name of Array.from(style)) {
      const value=style.getPropertyValue(name);
      if (!safeThemeValue(value) || (!name.startsWith("--") && !paintProperty.test(name)) ||
          /^--(?:marker-|doc-highlight|body-size$|rg-)/.test(name)) {
        style.removeProperty(name);
      } else {
        // Keep styles effective against the app's unlayered typography resets.
        style.setProperty(name,value,"important");
      }
    }
    const children=rule.cssRules ? themeRules(rule.cssRules) : "";
    if (!style.length && !children) continue;
    if (type==="CSSStyleRule") {
      const selector=scopedSelector(rule.selectorText);
      if (!/[{}@\\]|::(?:backdrop|view-transition)/i.test(selector))
        result+=selector+"{"+style.cssText+children+"}";
    } else result+=style.cssText+";";
  }
  return result;
}

let cachedSource, cachedSheet;
export function obsidianSheet(source) {
  if (!source?.trim()) throw Error("비어 있는 CSS 파일입니다.");
  if (source===cachedSource) return cachedSheet;
  // This sheet is parsed while detached and is never adopted by the document.
  const parsed=new CSSStyleSheet();
  parsed.replaceSync(source);
  const css=themeRules(parsed.cssRules);
  if (!css) throw Error("사용할 수 있는 문서 스타일이 없습니다.");
  const sheet=new CSSStyleSheet();
  sheet.replaceSync("@layer reader-theme { @scope ([data-reader-theme]) to "+
    "(.marks,.document-completion,.cm-widgetBuffer,[data-reader-chrome]) { "+css+" } }");
  const layer=sheet.cssRules[0], scoped=layer?.cssRules?.[0];
  if (sheet.cssRules.length!==1 || layer?.cssRules?.length!==1 ||
      scoped?.constructor.name!=="CSSScopeRule" || !scoped.cssRules.length)
    throw Error("테마 적용 범위를 확인할 수 없습니다.");
  cachedSource=source;
  cachedSheet=sheet;
  return sheet;
}

export async function importDocumentTheme(current,file) {
  if (!/\.css$/i.test(file.name)) throw Error("theme.css 파일을 선택하세요.");
  if (file.size>maxBytes || current.files.length>=32) throw Error("저장할 수 있는 테마 용량을 초과했습니다.");
  const css=await file.text();
  const title=css.match(/\/\*\s*@settings\s+name:[ \t]*([^\r\n*]{1,80})/i)?.[1].trim();
  const base=(/^theme\.css$/i.test(file.name) ? title || "theme.css" : file.name.slice(0,-4)).slice(0,80);
  const names=new Set(["Blue Topaz","Z3 Rulebook",...current.files.map(f=>f.name)]);
  let name=base, i=1;
  while (names.has(name)) name=base+" ("+(++i)+")";
  const files=[...current.files,{name,css}];
  const next={...current,theme:"file-"+files.length,files};
  if (new TextEncoder().encode(JSON.stringify(next)).length>maxBytes)
    throw Error("저장할 수 있는 테마 용량을 초과했습니다.");
  obsidianSheet(css);
  return next;
}

let activeSheet;
const requests=new WeakMap();
export async function paintReaderTheme(root, value, dark) {
  const ticket={};
  requests.set(root,ticket);
  let sheet;
  try {
    if (value.theme==="blue-topaz") {
      const {default:source}=await import("./markdown/vendor/blue-topaz.min.js");
      if (requests.get(root)!==ticket) return;
      sheet=obsidianSheet(source);
    } else if (value.theme!=="rulegraph") {
      sheet=obsidianSheet(value.files[Number(value.theme.slice(5))-1].css);
    }
    delete root.dataset.themeError;
  } catch {
    root.dataset.themeError="테마를 적용할 수 없어 기본 색상을 사용합니다.";
    value={...value,theme:"rulegraph"};
  }
  if (sheet!==activeSheet) {
    const other=document.adoptedStyleSheets.filter(s=>s!==activeSheet);
    document.adoptedStyleSheets=sheet ? [...other,sheet] : other;
    activeSheet=sheet;
  }
  root.classList.add("obsidian-theme","document-theme");
  root.classList.toggle("theme-dark",dark);
  root.classList.toggle("theme-light",!dark);
  root.dataset.readerTheme=value.theme;
  if (value.theme==="rulegraph") root.dataset.palette=value.palette;
  else delete root.dataset.palette;
  root.toggleAttribute("data-highlight-override",value.highlight!=="theme");
  if (value.highlight==="theme") root.style.removeProperty("--doc-highlight-override");
  else root.style.setProperty("--doc-highlight-override","var(--marker-"+value.highlight+")");
  root.dispatchEvent(new CustomEvent("reader-theme-change",{bubbles:true}));
}

export function watchReaderTheme(root, initial) {
  const system=window.matchMedia?.("(prefers-color-scheme: dark)");
  let value=documentThemeOf(initial);
  function apply() {
    const scheme=document.documentElement.style.colorScheme;
    const dark=scheme==="dark" || (scheme!=="light" && !!system?.matches);
    void paintReaderTheme(root,value,dark);
  }
  function update(ev) {
    value=documentThemeOf(ev.detail);
    apply();
  }
  system?.addEventListener("change",apply);
  window.addEventListener("reader-appearance",update);
  apply();
  return ()=>{
    requests.delete(root);
    system?.removeEventListener("change",apply);
    window.removeEventListener("reader-appearance",update);
  };
}
