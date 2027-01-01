import { selectionSnapshot, restoredSelection } from "./selection.js";
import { snapshotSheet, restoreSheet } from "./personal.js";
import { workHistory, sameCamera } from "./work-history.js";

const rootOf = page => {
  while (page?.parent) page = page.parent;
  return page;
};
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);

function changedKeys(a, b) {
  const before = new Map(a), after = new Map(b);
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter(id => !equal(before.get(id), after.get(id)));
}

export function graphHistory({ commands, graph, list, current, render, remember = () => {},
  extraDrag = () => false, beforeApply, controls = false }) {
  const history = workHistory({
    commands, controls, beforeApply,
    allowed: ctx => ctx.rulesView && !graph.dragging() && !list.dragging() && !extraDrag(),
  });

  function snapshot(board = graph.snapshot()) {
    const { state } = current();
    return {
      placed: [...state.placed], hidden: [...state.hidden],
      selected: state.selected, mark: state.mark, selection: selectionSnapshot(state),
      library: state.library, folded: [...state.folded],
      expanded: [...state.expanded], companions: [...state.companions],
      board: { positions: board.positions, labels: board.labels, bounds: board.bounds },
    };
  }

  function record(before, command) {
    const after = snapshot();
    // Library order belongs to the window even when its initiating tab closes.
    if (before.library !== after.library) {
      history.record({command:"목록 순서 변경", apply(redo) {
        const view = redo ? after : before, {state} = current();
        const focus = document.activeElement?.closest("#rg-lib button")?.dataset;
        state.library = view.library;
        state.folded = new Set(view.folded);
        render(true, false, graph.snapshot());
        if (focus) list.focus(focus);
      }});
      return;
    }
    const fields = ["placed","hidden","expanded","companions"];
    if (fields.every(k=>equal(before[k],after[k])) && equal(before.board, after.board)) return;
    const page = current().page;
    const affected = new Set(changedKeys(before.board.positions,after.board.positions));
    const labels = changedKeys(before.board.labels,after.board.labels);
    for (const k of fields) {
      const a=new Set(before[k]), b=new Set(after[k]);
      for (const id of a) if (!b.has(id)) affected.add(id);
      for (const id of b) if (!a.has(id)) affected.add(id);
    }
    command ??= after.placed.length < before.placed.length ? "배치 삭제" : "배치";
    history.record({page, command, apply(redo) {
      const view = redo ? after : before;
      const { state, index } = current();
      if ([...affected].some(id=>index.byId.get(id)?.kind!=="node") ||
          labels.some(id=>!index.byId.has(id))) throw Error("원본 확인 필요");
      if (page && page !== current().page) {
        const saved = page.view;
        page.view = snapshotSheet(restoreSheet(view,index), {...saved.board,...view.board}, saved, index);
        remember();
        return;
      }
      // Keep live missing-node placeholders. Never restore old document data.
      const restored = restoreSheet(view,index);
      for (const id of view.placed) if (state.missing.has(id)) restored.placed.add(id);
      for (const k of fields) state[k]=restored[k];
      Object.assign(state, restoredSelection(view, index, state.placed));
      render(true, true, { ...graph.snapshot(), ...view.board });
      graph.focusBoard();
    }});
  }

  function camera(before, after, wheel=false, now=performance.now()) {
    if (sameCamera(before,after)) return;
    const page=current().page;
    history.record({
      page, before, after, command:before.z===after.z ? "화면 이동" : "그래프 배율",
      apply(redo) {
        const view = redo ? this.after : this.before;
        if (page && page !== current().page) {
          const saved=page.view;
          page.view={...saved,board:{...saved.board,camera:view,fitted:false}};
        } else graph.restoreCamera(view);
        remember();
      }
    }, wheel ? now : null);
  }
  return { snapshot, record, camera, endWheel:history.endWheel, clear:history.clear,
    recordPins: step => history.record({...step, pins:true}),
    recordCanvas: history.record,
    discardRedo: history.discardRedo,
    clearPins: () => history.discard(step => step.pins), refresh:history.refresh,
    discardPages: pages => history.discard(step=>pages.has(step.page)),
    closeTab(page) {
      const root=rootOf(page);
      history.discard(step=>step.page && rootOf(step.page)===root);
    },
  };
}
