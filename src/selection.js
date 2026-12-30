// A direct click can nominate a representative. Rectangles do not give the
// last intersection (or the order in which cards were placed) that privilege.
const one = (id) => id ? [id] : [];
export function selectedItems(state) {
  return state.selection || {
    nodes: new Set(one(state.selected)), claims: new Set(one(state.mark)),
    direct: state.selected, anchor: state.mark,
  };
}

export const modeOf = (ev) => ev.ctrlKey ? "toggle" : ev.shiftKey ? "add" : "replace";

export function combine(start, hits, mode) {
  const result = new Set(mode === "replace" ? [] : start);
  for (const id of hits) {
    if (mode !== "toggle" || !result.delete(id)) result.add(id);
  }
  return result;
}

function firstNode(nodes, index) {
  if (nodes.size <= 1) return nodes.values().next().value ?? null;
  // Use the full list, independent of folding and the current filter.
  const first = index.listOrder?.find((id) => nodes.has(id));
  if (first) return first;
  const ordered = index.nodes.filter((n) => !n.conflict && nodes.has(n.id));
  ordered.sort((a, b) =>
    (a.category || "미분류").localeCompare(b.category || "미분류", "ko") ||
    a.name.localeCompare(b.name, "ko"));
  return ordered[0]?.id ?? nodes.values().next().value;
}

export function isClaim(doc) {
  return doc?.kind === "relation" || doc?.kind === "definition";
}

// Keep the legacy scalar IDs as the inspector and keyboard targets. Only
// node-only changes prune highlights. A box may expressly include any label.
export function selectionFields(index, nodes, direct, claims = [], anchor = null, target = anchor) {
  nodes = new Set(nodes);
  claims = new Set(claims);
  if (!nodes.has(direct)) direct = null;
  const selected = direct || firstNode(nodes, index);
  const mark = claims.has(target) ? target : [...claims].at(-1) ?? null;
  return { selected, mark, selection: { nodes, claims, direct, anchor: anchor ?? mark } };
}

export function selectNodes(state, index, nodes, direct) {
  const current = selectedItems(state);
  const next = selectionFields(index, nodes, direct);
  const relevant = (id) => next.selected === state.selected ||
    index.byId.get(id)?.nodes.includes(next.selected);
  const claims = [...current.claims].filter(relevant);
  Object.assign(state, selectionFields(index, nodes, direct, claims,
    relevant(current.anchor) ? current.anchor : null, state.mark));
}

export function selectCard(state, index, id, mode) {
  const start = selectedItems(state);
  const nodes = combine(start.nodes, [id], mode);
  selectNodes(state, index, nodes, nodes.has(id) ? id : start.direct);
}

export function selectClaim(state, index, id, mode, order) {
  const { nodes, direct, claims, anchor } = selectedItems(state);
  const a = order.indexOf(anchor), b = order.indexOf(id);
  const range = mode === "add" && a >= 0 && b >= 0;
  const next = range ? order.slice(Math.min(a, b), Math.max(a, b) + 1) :
    combine(claims, [id], mode === "toggle" ? mode : "replace");
  Object.assign(state, selectionFields(index, nodes, direct, next, range ? anchor : id, id));
}

export function restoredSelection(view, index, placed) {
  const stored = view.selection;
  const nodes = (stored?.nodes ?? one(view.selected)).filter((id) => placed.has(id));
  const claims = (stored?.claims ?? one(view.mark)).filter((id) => {
    const doc = index.byId.get(id);
    return isClaim(doc) && (stored || (nodes.length && doc.nodes.includes(view.selected)));
  });
  const anchor = isClaim(index.byId.get(stored?.anchor)) ? stored.anchor : null;
  return selectionFields(index, nodes, stored ? stored.direct : view.selected, claims, anchor, view.mark);
}

export function selectionSnapshot(state) {
  const { nodes, claims, direct, anchor } = selectedItems(state);
  return { nodes: [...nodes], claims: [...claims], direct, anchor };
}

export function orderedClaims(links, placed, problems, sort) {
  const visible = (doc) => doc.nodes.filter((id) => placed.has(id)).length >= 2;
  const priority = (doc) => {
    if (sort === "created") return doc.created ?? Number.MAX_SAFE_INTEGER;
    if (sort === "modified") return -(doc.modified ?? 0);
    if (sort === "name") return 0;
    return problems.has(doc.id) ? 0 : 1;
  };
  return links.filter((r) => r.kind === "relation").sort((a, b) =>
    Number(visible(b)) - Number(visible(a)) || priority(a) - priority(b) ||
    a.name.localeCompare(b.name, "ko") || a.id.localeCompare(b.id));
}

export function relatedSelection(index, placed, node, claim) {
  const nodes = new Set(node ? [node] : []), claims = new Set();
  const links = node ? index.links.get(node) || [] : [index.byId.get(claim)];
  for (const doc of links) {
    if (doc?.kind !== "relation") continue;
    const endpoints = doc.nodes.filter((id) => placed.has(id));
    if (endpoints.length < 2) continue;
    claims.add(doc.id);
    for (const id of endpoints) nodes.add(id);
  }
  return selectionFields(index, nodes, node, claims, claim);
}
