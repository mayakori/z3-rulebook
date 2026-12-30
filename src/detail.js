import { $, ic, detailId, openNativeDocument } from "./common.js";
import { rule, statements, subjects, documents } from "./model.js";
import { includePhoto, panelContent } from "./render.js";

const id = detailId(),
  current = rule(id),
  paper = $("#paper");
const compare = $("#compare"),
  choices = $("#compare-options"),
  feedback = $("#feedback");
let media = "",
  scrollPosition = 0;

function draw() {
  paper.innerHTML = panelContent({ id, media });
  includePhoto(paper);
  $("#media-back").hidden = !media;
  $("#document-title").innerHTML = ic("page") + current.name;
}

function showMenu(visible) {
  choices.hidden = !visible;
  compare.setAttribute("aria-expanded", String(visible));
  if (visible) choices.querySelector("button")?.focus({ preventScroll: true });
}
function mediaView(kind) {
  const scroller = document.documentElement.classList.contains("rg-framed") ? $("#paper").closest("#rg-workbench") : window;
  if (!media) scrollPosition = scroller.scrollTop ?? window.scrollY;
  media = media ? "" : kind;
  draw();
  scroller.scrollTo(0, media ? 0 : scrollPosition);
}
function init() {
  draw();
  const relevant = (choice) =>
    subjects(choice).some((key) => subjects(current).includes(key));
  const options = statements
    .filter((choice) => choice.id !== id)
    .sort((a, b) => Number(relevant(b)) - Number(relevant(a)));
  for (const [i, other] of options.entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.id = other.id;
    button.style.setProperty("--tone", "var(--" + other.hue + ")");
    if (i && relevant(options[i - 1]) && !relevant(other))
      button.className = "rg-menu-break";
    button.innerHTML = ic(other.icon) + other.name + ic("pop");
    button.addEventListener("click", async () => {
      showMenu(false);
      feedback.textContent = "";
      try {
        await openNativeDocument(other.id, true);
      } catch (error) {
        feedback.textContent = "창을 나란히 열 수 없습니다. " + String(error);
      }
    });
    choices.appendChild(button);
  }
  compare.addEventListener("click", () => showMenu(choices.hidden));
  document.addEventListener("pointerdown", (ev) => {
    if (!ev.target.closest(".detail-actions")) showMenu(false);
  });
  document.addEventListener("focusin", (ev) => {
    if (!ev.target.closest(".detail-actions")) showMenu(false);
  });
  window.addEventListener("blur", () => showMenu(false));
  paper.addEventListener("click", (ev) => {
    const control = ev.target.closest('[data-act="media"]');
    if (control) mediaView(control.dataset.id);
  });
  $("#media-back").addEventListener("click", () => mediaView(""));
  $("#copy-document").addEventListener("click", async () => {
    const doc = documents[id];
    const body = [
      current.name,
      current.body,
      current.result,
      doc.meaning,
      doc.title,
      doc.intent,
      doc.caption,
      ...doc.cases.map(([k, v]) => k + "  " + v),
      doc.note,
    ]
      .filter(Boolean)
      .join(String.fromCharCode(10));
    try {
      await navigator.clipboard.writeText(body);
      feedback.textContent = "설명 본문을 복사했습니다.";
    } catch {
      feedback.textContent = "문서에서 원하는 내용을 선택하여 복사하세요.";
    }
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.isComposing || ev.defaultPrevented) return;
    if (ev.key === "Escape") {
      if (!choices.hidden) {
        showMenu(false);
        compare.focus();
      } else if (media) mediaView("");
      return;
    }
    if (
      !choices.hidden &&
      ["ArrowUp", "ArrowDown", "Home", "End"].includes(ev.key)
    ) {
      const rows = Array.from(choices.querySelectorAll("button"));
      const i = rows.indexOf(document.activeElement);
      const idx =
        ev.key === "Home"
          ? 0
          : ev.key === "End"
            ? rows.length - 1
            : Math.max(
                0,
                Math.min(rows.length - 1, i + (ev.key === "ArrowUp" ? -1 : 1)),
              );
      ev.preventDefault();
      rows[idx].focus();
    }
  });
}
if (current) init();
else {
  paper.textContent = "세부 설명을 찾지 못했습니다.";
  compare.disabled = true;
}
