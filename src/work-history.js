import { $, ic, root, shortcuts } from "./common.js";
import { fadingNotice } from "./fading-notice.js";

const actions = ["undo", "redo"];
const labels = ["실행 취소", "다시 실행"];

// One instance per WebView. The owning window moves a step only after the
// controller (including any asynchronous writer) confirms that it applied.
export function workHistory({ commands, allowed, beforeApply, controls = false }) {
  const past = [], future = [];
  let pending = false, wheel;
  const notice = controls && document.createElement("div");
  const feedback = notice && fadingNotice(notice);
  if (notice) {
    notice.id = "work-notice";
    notice.className = "rg-reading-info";
    notice.setAttribute("role", "status");
    notice.setAttribute("aria-atomic", "true");
    notice.hidden = true;
    root.append(notice);
  }
  function report(index, text, skip) {
    if (!notice) return;
    notice.dataset.action = actions[index] || "blocked";
    notice.innerHTML = ic(actions[index] || "warn");
    const label = document.createElement("span"), command = document.createElement("strong");
    label.textContent = (labels[index] || "보류") + " ";
    command.textContent = text;
    notice.append(label, command);
    if (skip) {
      const button = document.createElement("button");
      button.textContent = "이 기록 제외";
      button.onclick = skip;
      notice.append(button);
    }
    feedback.show(skip ? 7000 : 1900);
  }

  function refresh() {
    if (!controls) return;
    for (const [index, stack] of [past, future].entries()) {
      const btn = $("#work-" + actions[index]), step = stack.at(-1);
      btn.disabled = pending || !step;
      const keys = shortcuts.localKeys("graph." + actions[index]);
      btn.title = [labels[index], step?.command, ...keys].filter(Boolean).join(" · ");
    }
  }
  function endWheel() {
    if (wheel) {
      wheel.evicted?.release?.();
      for (const entry of wheel.saved) entry.release?.();
      wheel = null;
    }
  }
  function record(entry, time) {
    if (pending) throw Error("작업을 처리하고 있습니다.");
    if (feedback) feedback.fade();
    const last = past.at(-1);
    if (time != null && wheel && last.page === entry.page &&
        time >= wheel.time && time - wheel.time <= 360 && sameCamera(last.after, entry.before)) {
      last.after = entry.after;
      wheel.time = time;
      if (sameCamera(last.before, entry.after)) {
        past.pop();
        if (wheel.evicted) past.unshift(wheel.evicted);
        future.push(...wheel.saved);
        wheel = null;
      }
    } else {
      endWheel();
      past.push(entry);
      wheel = {time, saved: future.splice(0), evicted: past.length > 256 ? past.shift() : null};
      if (time == null) endWheel();
    }
    refresh();
  }
  function discard(predicate) {
    endWheel();
    if (feedback) feedback.fade();
    for (const stack of [past, future]) {
      for (let i = stack.length - 1; i >= 0; --i) {
        if (predicate(stack[i])) stack.splice(i, 1)[0].release?.();
      }
    }
    refresh();
  }
  function discardRedo() {
    endWheel();
    for (const step of future.splice(0)) step.release?.();
    refresh();
  }
  for (const [index, action] of actions.entries()) {
    const [from, to] = index ? [future, past] : [past, future];
    const id = "graph." + action;
    const enabled = ctx => !pending && !!from.length && !ctx.dialogOpen && !ctx.menuOpen &&
      !ctx.inputFocused && allowed(ctx);
    const run = () => {
      const step = from.at(-1);
      if (!step || pending) return;
      endWheel();
      const finish = error => {
        pending = false;
        if (from.at(-1) !== step) return refresh();
        if (!error) {
          to.push(from.pop());
          report(index, step.command);
        } else {
          report(-1, String(error.message || error), () => {
            if (pending || from.at(-1) !== step) return;
            from.pop().release?.();
            feedback.fade();
            refresh();
          });
        }
        refresh();
      };
      try {
        beforeApply?.();
        const result = step.apply(!!index);
        if (result?.then) {
          pending = true;
          refresh();
          return result.then(() => finish(), reason => finish(reason || "변경 확인 필요"));
        }
        finish();
      } catch (error) {
        finish(error);
      }
    };
    commands.register({ id, title: labels[index], enabled, run });
    if (controls) $("#work-" + action).onclick = () => void commands.run(id);
  }
  refresh();
  return {record, refresh, endWheel, discard, discardRedo, clear: () => discard(() => true), busy: () => pending};
}

export function sameCamera(a, b) {
  return ["x","y","z"].every(k => Math.abs(a[k] - b[k]) < 1e-8);
}
