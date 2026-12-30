import { selectionSnapshot, restoredSelection } from "./selection.js";

// Layout and personal shortcuts share chronology, not snapshots. Undoing a
// shortcut must not roll back any selection, pan or camera changes.
export function graphHistory({ commands, graph, list, current, render, extraDrag = () => false }) {
  const past = [], future = [];
  function push(step) {
    past.push(step);
    if (past.length > 100) past.shift();
    future.length = 0;
  }
  function travelPins(redo = false) {
    const [stack, other] = redo ? [future, past] : [past, future];
    if (!stack.at(-1)?.applyPins || graph.dragging() || list.dragging() || extraDrag()) return false;
    const step = stack.pop();
    other.push(step);
    step.applyPins(redo ? step.after : step.before);
    return true;
  }
  function snapshot(board = graph.snapshot()) {
    const { state } = current();
    return {
      placed: [...state.placed], hidden: [...state.hidden], missing: new Map(state.missing),
      selected: state.selected, mark: state.mark, selection: selectionSnapshot(state),
      library: state.library, folded: [...state.folded],
      expanded: [...state.expanded], companions: [...state.companions],
      board: { positions: board.positions, labels: board.labels, bounds: board.bounds },
    };
  }
  function record(before) {
    const after = snapshot();
    if (before.library === after.library &&
        JSON.stringify([before.placed, before.hidden, before.expanded, before.companions, before.board]) ===
        JSON.stringify([after.placed, after.hidden, after.expanded, after.companions, after.board])) return;
    push({ before, after });
  }
  for (const [action, title, stack, other, edge] of [
    ["undo", "노드 뷰 실행 취소", past, future, "before"],
    ["redo", "노드 뷰 다시 실행", future, past, "after"],
  ]) {
    commands.register({
      id: "graph." + action, title,
      enabled: (ctx) => ctx.rulesView && (ctx.boardFocused || ctx.listFocused || !!stack.at(-1)?.applyPins) && !ctx.inputFocused &&
        !ctx.menuOpen && !graph.dragging() && !list.dragging() && !extraDrag() && stack.length > 0,
      run() {
        if (travelPins(action === "redo")) return;
        const step = stack.pop(), view = step[edge];
        other.push(step);
        const { state, index } = current();
        if (step.before.library !== step.after.library) {
          const focus = document.activeElement?.closest("#rg-lib button")?.dataset;
          state.library = view.library;
          state.folded = new Set(view.folded);
          render(true, false, graph.snapshot());
          if (focus) list.focus(focus);
          return;
        }
        state.placed = new Set(view.placed);
        state.hidden = new Set(view.hidden);
        state.missing = new Map(view.missing);
        state.expanded = new Set(view.expanded);
        state.companions = new Set(view.companions);
        Object.assign(state, restoredSelection(view, index, state.placed));
        render(true, true, { ...graph.snapshot(), ...view.board });
        graph.focusBoard();
      },
    });
  }
  return { snapshot, record, travelPins,
    recordPins(before, after, applyPins) { push({before, after, applyPins}); },
    clear() { past.length = future.length = 0; } };
}
