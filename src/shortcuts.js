import { DEFAULT_KEYBINDINGS, keyEventToSpec, normKey, parseWhen, readKeybindings, resolveKeymap } from "./keymap.js";

export function createCommandRegistry(context = () => ({}), changed = () => {}) {
  const entries = new Map();
  function register(command) {
    const { id } = command;
    if (entries.has(id)) console.warn('[shortcuts] command "' + id + '" re-registered');
    entries.set(id, command);
    changed();
    return () => {
      if (entries.get(id) !== command) return;
      entries.delete(id);
      changed();
    };
  }

  // Evaluate command guards for every entry point. A key is consumed
  // synchronously only after the handler, arguments and state are known.
  async function run(id, args, keypress) {
    const command = entries.get(id);
    if (!command) return false;
    const ctx = context(keypress?.event);
    if (keypress) {
      const { event, key, when } = keypress;
      if (ctx.dialogOpen || !when(ctx)) return false;
      if (ctx.inputFocused && !command.allowInInput?.(key)) return false;
      if (event.repeat && !command.repeat) return false;
    }
    if (command.accepts ? !command.accepts(args) : args !== undefined) return false;
    if (command.enabled && !command.enabled(ctx, args)) return false;
    keypress?.consume(command.repeat);
    await command.run(args, ctx);
    return true;
  }
  return { register, run, get: (id) => entries.get(id), list: () => [...entries.values()] };
}

function editing(el) {
  if (el?.isContentEditable || el?.closest?.("input, textarea, select, [role=textbox]")) return true;
  const mode = el?.closest?.("[contenteditable]")?.getAttribute("contenteditable");
  return ["", "true", "plaintext-only"].includes(mode?.toLowerCase());
}

// Use the event target itself as the owner so replacing an entire module
// cannot leave a second dispatcher attached to the same WebView.
const owner = Symbol.for("rulegraph.shortcuts.dispose");

export function createShortcuts({ defaults = DEFAULT_KEYBINDINGS, getContext = () => ({}) } = {}) {
  let overrides = [], bindings = resolveKeymap(defaults, overrides);
  const locals = new Map(), globals = new Map();
  const captures = [];
  // Focus can change on the first Enter. Until keyup, prevent its repeats
  // from activating the newly focused button, even if when is now false.
  const held = new Set();
  const physical = (ev) => ev.code || ev.key.toLowerCase();
  const repeating = (ev) => ev.repeat && held.has(physical(ev));
  let composing = false, dispose;
  let viewContext = getContext;
  const commands = createCommandRegistry(context, compile);

  function context(event) {
    const active = document.activeElement;
    const target = event?.target?.closest ? event.target : active;
    const view = viewContext(target);
    return {
      ...view,
      inputFocused: editing(target) || editing(active),
      controlFocused: !!target?.closest?.("button, a, input, select, textarea, [role=button], [tabindex]"),
      dialogOpen: !!view.dialogOpen || [...document.querySelectorAll("dialog[open]:not([data-independent]), [role=dialog][aria-modal=true]")]
        .some((el) => !el.closest("[hidden], [aria-hidden=true]")),
    };
  }

  // Resolve collisions before evaluating conditions. A false condition on
  // the final entry cannot reactivate a shadowed command.
  function compile() {
    locals.clear();
    globals.clear();
    for (const binding of bindings) {
      const command = commands.get(binding.command);
      if (!command || (binding.global && !command.global)) continue;
      const when = parseWhen(binding.when);
      if (!when) continue;
      for (const spec of [binding.key, ...(binding.aliases || [])]) {
        const key = normKey(spec);
        if (!key) continue;
        if (binding.global) globals.set(key, binding);
        else locals.set(key, { binding, when });
      }
    }
  }

  function applyKeybindings(contents) {
    overrides = readKeybindings(contents);
    bindings = resolveKeymap(defaults, overrides);
    compile();
  }

  function unavailable(event) {
    return composing || event.defaultPrevented || event.isComposing || event.keyCode === 229;
  }

  function onKeydown(event) {
    if (unavailable(event)) return;
    if (repeating(event)) {
      event.preventDefault();
      return;
    }
    if (!event.repeat) held.delete(physical(event));
    function consume(allowRepeat) {
      event.preventDefault();
      if (!allowRepeat) held.add(physical(event));
    }
    const spec = keyEventToSpec(event);
    const capture = captures.at(-1);
    if (capture) {
      consume(false);
      if (!event.repeat) capture.onKey(spec, event);
      return;
    }
    const key = normKey(spec);
    if (!key || globals.has(key)) return;
    const match = locals.get(key);
    if (!match) return;
    void commands.run(match.binding.command, undefined, { event, key, when: match.when, consume }).catch((error) => {
      console.error("[shortcuts] command failed", match.binding.command, error);
    });
  }

  function start(target = window, onDispose) {
    dispose?.();
    target[owner]?.();
    const begin = () => { composing = true; };
    const end = () => { composing = false; };
    const release = (ev) => held.delete(physical(ev));
    function blur() {
      held.clear();
      end();
    }
    function stop() {
      if (dispose !== stop) return;
      target.removeEventListener("keydown", onKeydown);
      target.removeEventListener("keyup", release, true);
      target.removeEventListener("compositionstart", begin);
      target.removeEventListener("compositionend", end);
      target.removeEventListener("blur", blur);
      target.removeEventListener("pagehide", stop);
      delete target[owner];
      dispose = undefined;
      blur();
      captures.length = 0;
      onDispose?.();
    }
    dispose = target[owner] = stop;
    target.addEventListener("keydown", onKeydown);
    target.addEventListener("keyup", release, true);
    target.addEventListener("compositionstart", begin);
    target.addEventListener("compositionend", end);
    target.addEventListener("blur", blur);
    target.addEventListener("pagehide", stop);
    return stop;
  }

  function capture(onKey) {
    const handle = { onKey };
    captures.push(handle);
    return () => {
      const index = captures.indexOf(handle);
      if (index !== -1) captures.splice(index, 1);
    };
  }

  // F15 can pull this session's effective bindings and forward a matched
  // press. Local when clauses never replace the command's own preconditions.
  const globalActive = () => !!dispose && !captures.length;
  async function runGlobal(spec, { repeat = false } = {}) {
    if (!globalActive() || repeat) return false;
    const match = globals.get(normKey(spec));
    return match ? commands.run(match.command) : false;
  }

  return {
    commands, start, capture, applyKeybindings, runGlobal,
    localKeys(id) {
      const binding = bindings.find((b) => b.command === id);
      if (!binding) return [];
      return [binding.key, ...(binding.aliases || [])]
        .filter((key) => locals.get(normKey(key))?.binding === binding);
    },
    keymap: () => structuredClone({ overrides, effective: bindings }),
    setContext(provider) { viewContext = provider; },
    widgetBlocked: (event) => unavailable(event) || repeating(event) || captures.length > 0,
    globalBindings: () => globalActive() ? [...globals.values()] : [],
  };
}
