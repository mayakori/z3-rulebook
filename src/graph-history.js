import { selectionSnapshot, restoredSelection } from "./selection.js";

// Only sheet layout transactions belong here. A drag's previews, selection,
// view transform, and document refreshes must never consume an undo step.
export function graphHistory({ commands, graph, current, render }) {
  const past = [], future = [];
  function snapshot(board = graph.snapshot()) {
    const { state } = current();
    return {
      placed: [...state.placed], hidden: [...state.hidden], missing: new Map(state.missing),
      selected: state.selected, mark: state.mark, selection: selectionSnapshot(state),
      board: { positions: board.positions, labels: board.labels, bounds: board.bounds },
    };
  }
  function record(before) {
    const after = snapshot();
    if (JSON.stringify([before.placed, before.hidden, before.board]) ===
        JSON.stringify([after.placed, after.hidden, after.board])) return;
    past.push({ before, after });
    if (past.length > 100) past.shift();
    future.length = 0;
  }
  for (const [action, title, stack, other, edge] of [
    ["undo", "노드 뷰 실행 취소", past, future, "before"],
    ["redo", "노드 뷰 다시 실행", future, past, "after"],
  ]) {
    commands.register({
      id: "graph." + action, title,
      enabled: (ctx) => ctx.rulesView && ctx.boardFocused && !ctx.inputFocused &&
        !ctx.menuOpen && !graph.dragging() && stack.length > 0,
      run() {
        const step = stack.pop(), view = step[edge];
        other.push(step);
        const { state, index } = current();
        state.placed = new Set(view.placed);
        state.hidden = new Set(view.hidden);
        state.missing = new Map(view.missing);
        Object.assign(state, restoredSelection(view, index, state.placed));
        render(true, true, { ...graph.snapshot(), ...view.board });
        graph.focusBoard();
      },
    });
  }
  return { snapshot, record, clear() { past.length = future.length = 0; } };
}
