// Presentation and per-combination editing for the offline F13 prototype.
// Keep the command's ordered key list separate from the text the user sees.
function createCombinationEditor({ e, ic, resetIcon, normKey }) {
  const labels = {
    Meta: "Win", PageUp: "Page Up", PageDown: "Page Down", Escape: "Esc",
    Plus: "＋", Minus: "−", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓",
  };
  const format = spec => spec.split("+").map(part =>
    Object.hasOwn(labels, part) ? labels[part] : part).join(" + ");

  const addIcon = '<svg class="rg-i" viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9"/><path d="M8 12h8m-4-4v8"/></svg>';

  function aliases(key, extra) {
    const seen = new Set([normKey(key)]);
    return extra.filter(spec => {
      const value = normKey(spec);
      if (!value || seen.has(value)) return false;
      seen.add(value);
      return true;
    });
  }
  function sameAliases(a = [], b = []) {
    return a.length === b.length && a.every((spec, i) => normKey(spec) === normKey(b[i]));
  }

  function chip(title, spec, index, groups) {
    const label = e(format(spec));
    const conflict = groups.get(normKey(spec))?.titles.length > 1;
    return '<span class="ks-chip' + (conflict ? ' collision' : '') + '">' +
      '<button data-bind="' + index + '" data-capturing="false" title="단축키 변경" aria-label="' +
      e(title) + ' ' + label + ' 단축키 변경">' + label + '</button>' +
      '<button data-clear-key="' + index + '" aria-label="' + e(title) + ' ' + label +
      ' 단축키 제거">' + ic("close") + '</button></span>';
  }

  function row({ id, key, title, customized, conflictWith, global }, command, extra, groups) {
    const conflict = conflictWith.length > 0;
    const scope = command.global
      ? '<button class="ks-switch" role="switch" aria-checked="' + global +
        '" aria-label="' + e(title) + ' 전역 단축키" data-global>전역</button>' : "";
    const chips = key ? [key, ...extra].map((spec, i) => chip(title, spec, i, groups)).join("") : "";
    return '<li data-command="' + e(id) + '" data-conflict="' + conflict +
      '" data-customized="' + customized + '">' +
      '<div class="ks-title"><strong title="' + e(id) + '">' + e(title) + '</strong>' +
      (conflict ? '<span class="ks-error">' + ic("warn") + '키 충돌</span>' : '') +
      '</div>' + scope + '<div class="ks-controls">' + chips +
      '<span class="ks-actions">' +
      (customized ? '<button data-restore-key title="기본값으로 복원" aria-label="' +
        e(title) + ' 기본값으로 복원">' + resetIcon + '</button>' : '') +
      '<button data-add-key data-capturing="false" title="단축키 추가" aria-label="' +
      e(title) + ' 단축키 추가">' + addIcon + '</button></span></div></li>';
  }

  // Replacing or removing a shortcut changes just its slot. The next shortcut
  // becomes the primary when the first is removed. Never duplicate a chord.
  function edit(binding, button, spec) {
    const keys = binding ? [binding.key, ...(binding.aliases || [])] : [];
    const slot = Number(button.dataset.bind ?? button.dataset.clearKey ?? keys.length);
    if (spec === null) keys.splice(slot, 1);
    else {
      const found = keys.findIndex(key => normKey(key) === normKey(spec));
      if (found !== -1) return { focus: found, duplicate: found !== slot };
      keys[slot] = spec;
    }
    return {
      change: { key: keys[0] ?? null, aliases: keys.slice(1) },
      focus: Math.min(slot, keys.length - 1),
    };
  }

  return { aliases, sameAliases, row, edit, format };
}
