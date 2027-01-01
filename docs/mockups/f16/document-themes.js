// The bundled file and user-selected theme.css files use the same loader.
// The workbench never receives an unscoped stylesheet, HTML, or an @import.
function obsidianSheet(source) {
  const parsed = new CSSStyleSheet();
  parsed.replaceSync(source);
  const result = new CSSStyleSheet();
  const scope = "@scope (.reading, .theme-preview) to (.marks, .matches)";
  // The document surface is the Obsidian body. Semantic tags remain accessible
  // in Live Preview even where Obsidian renders CM text with a span.
  function selector(input) {
    return input.replace(/(^|[\s,(>+~])(?:html\s+)?body(?=[^\w-]|$)|:root\b|(^|[\s,(>+~])html(?=[^\w-]|$)/gi,
      (_,before,html)=>(before || html || "")+":where(.obsidian-theme)")
      .replace(/\bspan(?=\.cm-(?:highlight|strong|em|strikethrough|inline-code)\b)/g,":is(span,mark,strong,em,del,code)")
      .replace(/\ba(?=\.internal-link\b)/g,":is(a,button)");
  }
  // Use the browser's parsed rules so CSS strings, comments, nested selectors,
  // data images, media queries and invalid syntax follow the CSS parser.
  let count = 0;
  function collect(rules) {
    let out = "";
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule ||
          rule instanceof CSSContainerRule || rule instanceof CSSLayerBlockRule) {
        const content = collect(rule.cssRules);
        if (!content) continue;
        if (rule instanceof CSSLayerBlockRule) out += content;
        else {
          const kind = rule instanceof CSSMediaRule ? "media" : rule instanceof CSSContainerRule ? "container" : "supports";
          out += `@${kind} ${rule.conditionText}{${content}}`;
        }
        continue;
      }
      if (!(rule instanceof CSSStyleRule) && rule.constructor.name !== "CSSNestedDeclarations") continue;
      const style = rule.style;
      for (const name of [...style]) {
        const value = style.getPropertyValue(name);
        // Local files and network resources cannot be requested by a theme.
        if (/(?:image-set|src)\s*\(|url\(\s*(?!["']?data:image\/)/i.test(value)) style.removeProperty(name);
      }
      const children = rule.cssRules ? collect(rule.cssRules) : "";
      if (!style.length && !children) continue;
      if (rule instanceof CSSStyleRule) {
        out += selector(rule.selectorText)+"{"+style.cssText+children+"}";
        count++;
      } else out += style.cssText+";";
    }
    return out;
  }
  const css = collect(parsed.cssRules);
  if (!count) throw Error("적용할 스타일이 없습니다.");
  result.replaceSync(`@layer theme { ${scope} { ${css} } }`);
  const layer = result.cssRules[0], scoped = layer?.cssRules?.[0];
  if (result.cssRules.length !== 1 || layer?.cssRules?.length !== 1 ||
      !(scoped instanceof CSSScopeRule) || !scoped.cssRules.length) throw Error("테마 적용 범위를 확인할 수 없습니다.");
  return result;
}

// The default Rulegraph view doesn't need to parse the bundled Obsidian CSS.
let topazSheet;
const documentThemes = new Map([
  ["rulegraph", {name:"Rulegraph"}],
  ["blue-topaz", {name:"Blue Topaz", get sheet() { return topazSheet ??= obsidianSheet(blueTopazCSS); }}],
]);
