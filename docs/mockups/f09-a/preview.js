// file:// 에서 모듈 서버 없이 여는 발전 설비 프리뷰 (a36c5db).
// src/common.js의 아이콘·그림, src/model.js, src/render.js의 순수 표시 함수만 사용한다.
// 앱 초기화, 단축키 등록, 데이터 저장과 Tauri 호출은 포함하지 않는다.
const preview = (() => {
const root = document.getElementById("rg-workbench");
const $ = (s) => root.querySelector(s);
const $$ = (s) => Array.from(root.querySelectorAll(s));
const paths = {
  settings: "M10 2h4l.6 2.5 2 .9 2.2-1.1 2.8 3.1-1.4 2.1.5 2.1 2.1 1.3-1.1 4-2.5.1-1.4 1.6.2 2.5-3.8 1.3-1.6-1.9h-2.1l-1.6 1.9-3.7-1.7.5-2.5-1.4-1.7-2.4-.3-.7-4 2.3-1.1.6-2.1-1.2-2.2 3-2.7 2.1 1.3 2-.9ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  keyboard: "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8",
  search: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM16 16l5 5",
  folderOpen: "M3 19 1.5 6a2 2 0 0 1 2-2H9l2.5 3H19a2 2 0 0 1 2 2v2M3 19l3-8h16.5l-3 8a1.5 1.5 0 0 1-1.4 1H4.5A1.5 1.5 0 0 1 3 19Z",
  copy: "M9 9h12v12H9ZM15 5V3H3v12h2",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 4.4 2.65c-1 .55-1.4 1-1.4 2.35M12 17.4h.01",
  hideNode:
    "M3 3l18 18M9.5 4.8A10 10 0 0 1 12 4.5c6.5 0 10 7.5 10 7.5a21 21 0 0 1-3 4M6 6.3A19 19 0 0 0 2 12s3.5 7.5 10 7.5a10 10 0 0 0 5.5-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2",
  pop: "M14 3h7v7m0-7-10 10M10 5H4v15h15v-6",
  split: "M3 4h18v16H3ZM12 4v16",
  minimal: "M4 16h16",
  maximum: "M4 4h16v16H4Z",
  stacked: "M8 8h12v12H8ZM4 16V4h12",
  push: "M2 12h11m-5-5 5 5-5 5M17 4v16m4-16v16",
  arrowBack: "M20 12H4m7-7-7 7 7 7",
  arrowNext: "M4 12h16m-7-7 7 7-7 7",
  undo: "M9 4 3 10l6 6M3 10h12a6 6 0 0 1 6 6v4",
  redo: "m15 4 6 6-6 6m6-6H9a6 6 0 0 0-6 6v4",
  trash: "M3 6h18M9 6V3h6v3M5 6l1.2 15h11.6L19 6M10 10v7m4-7v7",
  page: "M5 2h9l5 5v15H5ZM14 2v6h5M8 12h8M8 16h6",
  plan: "M5 3h14a2 2 0 0 1 2 2v16H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 15a2 2 0 0 1 2-2h16M7 3v13m4-9h6m-6 4h4",
  pencil: "M4 16 16 4l4 4L8 20l-5 1 1-5ZM13 7l4 4M13 20h8",
  expand: "M14 3h7v7m0-7-8 8M3 14v7h7m-7 0 8-8",
  shrink: "M21 3l-7 7m7 0h-7V3M3 21l7-7m-7 0h7v7",
  right: "M9 5l7 7-7 7",
  left: "m15 5-7 7 7 7",
  down: "m5 9 7 7 7-7",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  graph:
    "M9.5 4.5a2.5 2.5 0 1 1 5 0 2.5 2.5 0 0 1-5 0M2 18a2.5 2.5 0 1 1 5 0 2.5 2.5 0 0 1-5 0m15 0a2.5 2.5 0 1 1 5 0 2.5 2.5 0 0 1-5 0M11 7 6 15.7m7-8.7 5.3 8.7M7 18h10",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5",
  fit: "M3 9V4a1 1 0 0 1 1-1h5m6 0h5a1 1 0 0 1 1 1v5m0 6v5a1 1 0 0 1-1 1h-5M9 21H4a1 1 0 0 1-1-1v-5",
  cube: "m12 2 9 5v10l-9 5-9-5V7l9-5ZM3.4 7l8.6 5 8.6-5M12 12v10M7.5 4.5l9 5",
  drop: "M12 2c-2 4-7.5 8.3-7.5 12a7.5 7.5 0 0 0 15 0C19.5 10.3 14 6 12 2Zm-4 12q0 3 3 4",
  up: "M5 12l7-7 7 7M5 19l7-7 7 7",
  bolt: "m13.2 2-10 12h7.7L10 22l11-13h-8.9L13.2 2Z",
  check: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M8 12l3 3 5-6",
  warn: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 7v6m0 4h.01",
  link: "M10 13.8a5 5 0 0 0 7 .3l3.2-3.3a5 5 0 1 0-7-7L11.5 5.5M14 10.2a5 5 0 0 0-7-.3l-3.2 3.3a5 5 0 1 0 7 7l1.7-1.7",
  sort: "M7 20V4M3 8l4-4 4 4m6-4v16m-4-4 4 4 4-4",
  layers: "m12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5",
  lock: "M5 10h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Zm2 0V7a5 5 0 0 1 10 0v3m-5 4v3",
  mouse:
    "M11 2h2a6 6 0 0 1 6 6v8a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6V8a6 6 0 0 1 6-6Zm1 4v4",
  place: "M3 7V3h4m10 0h4v4m0 10v4h-4M7 21H3v-4M8 12h8m-4-4v8",
  focus:
    "M3 9V4a1 1 0 0 1 1-1h5m6 0h5a1 1 0 0 1 1 1v5m0 6v5a1 1 0 0 1-1 1h-5M9 21H4a1 1 0 0 1-1-1v-5M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0",
  terminal:
    "M4 3h16a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2.5 5 4 4-4 4M13 16h4",
  eye: "M2 12q10-16 20 0-10 16-20 0ZM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  arrange: "M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4Zm10 0h6v6h-6Z",
  send: "m5 12 7-7 7 7m-7-7v15",
  explain:
    "M3 10.5a7.5 7.5 0 1 1 15 0 7.5 7.5 0 1 1-15 0Zm13 5.5 5 5M7 11h2l1-3 2 6 1-3h1",
  suggest:
    "m11 3 2.5 6.5L20 12l-6.5 2.4L11 21l-2.5-6.6L2 12l6.5-2.5ZM20 2v5m-2.5-2.5h5",
  close: "m6 6 12 12M6 18 18 6",
};
function ic(n) {
  return (
    '<svg aria-hidden="true" class="rg-i" viewBox="0 0 24 24"><path d="' +
    paths[n] +
    '"/></svg>'
  );
}
root.insertAdjacentHTML(
  "afterbegin",
  `<svg width="0" height="0" style="position:absolute;overflow:hidden" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<defs>
<linearGradient id="rg-casing" x1=".4" y1=".05" x2=".82" y2=".92">
  <stop stop-color="#93dfff"/><stop offset=".17" stop-color="#62aaff"/><stop offset=".44" stop-color="#336eeb"/><stop offset=".7" stop-color="#2853c0"/><stop offset="1" stop-color="#173078"/>
</linearGradient>
<linearGradient id="rg-steel" x1=".2" y1="0" x2=".72" y2="1">
  <stop stop-color="#f1fbff"/><stop offset=".32" stop-color="#bedcf7"/><stop offset=".55" stop-color="#85a5d5"/><stop offset="1" stop-color="#45608d"/>
</linearGradient>
<linearGradient id="rg-iron" x1="0" y1="0" x2="1" y2="0">
  <stop stop-color="#4c6896"/><stop offset=".2" stop-color="#758fba"/><stop offset=".64" stop-color="#374b74"/><stop offset="1" stop-color="#263650"/>
</linearGradient>
<linearGradient id="rg-gold" x1="0" y1="0" x2="1" y2="0">
  <stop stop-color="#f5ad42"/><stop offset=".27" stop-color="#ffd277"/><stop offset=".68" stop-color="#f9a237"/><stop offset="1" stop-color="#d37018"/>
</linearGradient>
<linearGradient id="rg-cream" x1="0" y1="0" x2="1" y2="0">
  <stop stop-color="#d5dcec"/><stop offset=".26" stop-color="#fcfeff"/><stop offset=".65" stop-color="#c9d3e6"/><stop offset="1" stop-color="#94a3c1"/>
</linearGradient>
<linearGradient id="rg-fan" x1=".1" y1="0" x2=".76" y2="1">
  <stop stop-color="#dcf3fe"/><stop offset=".5" stop-color="#97c6fd"/><stop offset="1" stop-color="#4776be"/>
</linearGradient>
<linearGradient id="rg-cloud" x1="0" y1="0" x2=".27" y2="1">
  <stop stop-color="#ebfbff"/><stop offset=".55" stop-color="#b4ebff"/><stop offset="1" stop-color="#77c6f7"/>
</linearGradient>
<linearGradient id="rg-pur" x1=".4" y1="0" x2=".58" y2="1">
  <stop stop-color="#c4abff"/><stop offset="1" stop-color="#8661f4"/>
</linearGradient>
<path id="rg-vane" d="M-2-4Q-8-9-7-18L1-20Q-3-12 3-5Z" fill="url(#rg-fan)" stroke="#123066" stroke-width=".5"/>
<symbol id="rg-turbine" viewBox="0 0 136 100">
  <ellipse cx="68" cy="81" rx="54" ry="12" fill="#324c8a" opacity=".11"/>
  <g stroke-linejoin="round" stroke-linecap="round">
    <path d="m18 67 57-26 48 18v9L66 95 18 76Z" fill="#213660" stroke="#213660" stroke-width="2"/>
    <path d="m18 67 57-26 48 18-57 26Z" fill="#789bca" stroke="#253e71" stroke-width="1.5"/>
    <path d="m18 67 48 18v8L18 75Z" fill="#526f9f"/>
    <path d="M19 69 66 86l56-26" fill="none" stroke="#a5c5ea" stroke-width="1.4"/>
    <path d="m73 85 40-19v4L73 89" fill="#10244b"/>
    <path d="m42 58 5 14 16 6 8-15M87 45l7 20 15-7-7-17" stroke="#173678" stroke-width="3" fill="#2358c4"/>
    <path d="m77 27 25-11q14 0 16 21 1 10-9 15L92 60" fill="url(#rg-steel)" stroke="#304f84" stroke-width="1.8"/>
    <path d="M82 22 99 15c15-1 21 28 9 35l-18 8" fill="url(#rg-iron)" stroke="#24406a" stroke-width="1.4"/>
    <path d="M29 23 68 5C84-2 106 16 110 36c2 11-2 22-11 26L62 80Z" fill="url(#rg-casing)" stroke="#1d418c" stroke-width="2"/>
    <path d="M61 9c17-9 40 12 41 33 1 11-3 18-9 22M49 15c18-9 41 14 42 34 .5 10-3 16-9 20" stroke="#193b8b" stroke-width="4.6" fill="none"/>
    <path d="M60 9c17-9 40 13 41 33 1 11-3 18-9 22M48 15c18-9 41 14 42 34 .5 10-3 16-9 20" stroke="#94c3fc" stroke-width="2.3" fill="none"/>
    <path d="m41 22 30-14M50 26 82 12" stroke="#d0f6ff" stroke-width="1.8" opacity=".75"/>
    <path d="M107 44v22l9-4v-9q0-4 5-6h3" fill="none" stroke="#243e74" stroke-width="6.5"/>
    <path d="M106 44v21l9-4v-9q0-4 5-6h3" fill="none" stroke="#95b7dc" stroke-width="3.4"/>
    <path d="M93 66v-9q0-4 4-6l18-8" stroke="#633a19" stroke-width="5.4" fill="none"/>
    <path d="M93 65V56q0-3 4-5l18-8" stroke="#ffb347" stroke-width="3.4" fill="none"/>
    <path d="M36 23 44 19c16-5 35 12 38 34 2 14-3 21-14 25l-8 3" fill="url(#rg-steel)" stroke="#2c528e" stroke-width="1.6"/>
    <g transform="matrix(.89 .22 0 1 46 51)">
      <circle r="31" fill="#507ad2" stroke="#183677" stroke-width="2.5"/>
      <circle r="29" fill="url(#rg-steel)" stroke="#d4efff" stroke-width="1.3"/>
      <circle r="23" fill="#233e72" stroke="#42629c" stroke-width="2"/>
      <circle r="20.8" fill="#132e5e" stroke="#061e48" stroke-width="1.5"/>
      <use href="#rg-vane"/><use href="#rg-vane" transform="rotate(30)"/><use href="#rg-vane" transform="rotate(60)"/><use href="#rg-vane" transform="rotate(90)"/><use href="#rg-vane" transform="rotate(120)"/><use href="#rg-vane" transform="rotate(150)"/><use href="#rg-vane" transform="rotate(180)"/><use href="#rg-vane" transform="rotate(210)"/><use href="#rg-vane" transform="rotate(240)"/><use href="#rg-vane" transform="rotate(270)"/><use href="#rg-vane" transform="rotate(300)"/><use href="#rg-vane" transform="rotate(330)"/>
      <circle r="26" fill="none" stroke="#435c91" stroke-width="2.7" stroke-linecap="round" stroke-dasharray=".1 13.51"/>
      <circle r="7.7" fill="#38598c" stroke="#123062" stroke-width="1.5"/>
      <circle cx="-2.2" cy="1.2" r="6.5" fill="url(#rg-steel)" stroke="#234371" stroke-width="1.3"/>
      <circle cx="-3.2" cy="1.4" r="3.4" fill="#ffc66b" stroke="#bb7031" stroke-width="1.1"/>
    </g>
    <path d="m53 11 14-6 9 4v8l-14 6-9-4Z" fill="#386ad9" stroke="#254b9b" stroke-width="1.4"/>
    <path d="m53 11 14-6 9 4-14 6Z" fill="#a1dbff"/>
    <path d="m62 16 13-6v7l-13 6Z" fill="#224aa5"/>
    <path d="m66 16 6-3" stroke="#ffc95a" stroke-width="2"/>
  </g>
</symbol>
<symbol id="rg-refinery" viewBox="0 0 136 100">
  <ellipse cx="69" cy="82" rx="55" ry="12" fill="#71573c" opacity=".11"/>
  <g stroke-linejoin="round" stroke-linecap="round">
    <path d="M11 65 69 43l56 21v7L67 95 11 73Z" fill="#364462" stroke="#283851" stroke-width="2"/>
    <path d="M11 65 69 42l56 22-58 24Z" fill="#8b9bb8" stroke="#354568" stroke-width="1.7"/>
    <path d="m12 66 55 22v6L12 72Z" fill="#677d9d"/>
    <path d="m12 65 55 22 57-23" fill="none" stroke="#c7d5e9" stroke-width="1.5"/>
    <g stroke-width="1.45" stroke="#4c5267">
      <path d="M41 53 46 11h13l3 43q-7 7-21-1Z" fill="url(#rg-cream)"/>
      <path d="m45 16-.8 7q8 4 15.6 0l-.6-7q-6.5 3-14.2 0m-1.5 14-.9 8q9 4 18.4 0l-.5-8q-8 4-17 0" fill="#ea7a40" stroke="none"/>
      <ellipse cx="52.5" cy="11.5" rx="6.8" ry="2.6" fill="#273a53" stroke="#7b89a2" stroke-width="2"/>
      <path d="m65 55 4-46h14l4 46q-11 6-22 0Z" fill="url(#rg-cream)"/>
      <path d="m68.7 15-1 8q8 4 16.3 0l-.8-8q-7 3.5-14.5 0M67 31l-.8 8q9 4 19 0l-.6-8q-8.5 4-17.6 0" fill="#e77237" stroke="none"/>
      <ellipse cx="76" cy="9.8" rx="7.1" ry="2.8" fill="#273950" stroke="#7887a2" stroke-width="2"/>
      <path d="M86 36v25q13 10 28 0V36Z" fill="url(#rg-gold)" stroke="#a96222"/>
      <ellipse cx="100" cy="36" rx="14" ry="5.5" fill="#ffdb92" stroke="#b8762d"/>
      <path d="M86 43q13 11 28 0M86 54q13 11 28 0" stroke="#865322" stroke-width="2" fill="none"/>
      <path d="M93 34v-6q0-4 5-4h5q5 0 5 4v5" fill="none" stroke="#445575" stroke-width="3"/>
    </g>
    <path d="m41 48 25-12 25 10v24L66 81 41 71Z" fill="#e48c27" stroke="#8a4d1d" stroke-width="1.7"/>
    <path d="m42 49 23 9v22l-23-9Z" fill="#ffbb53"/>
    <path d="m40 46 26-12 27 11v4L66 61 40 51Z" fill="#354769" stroke="#213759" stroke-width="1.8"/>
    <path d="m40 46 26-12 27 11-27 12Z" fill="#88a0c4"/>
    <path d="m48 46 18-8 19 7-19 8Z" fill="#526587"/>
    <path d="m70 64 16-7v7l-16 7Z" fill="#273d5d"/>
    <path d="m48 57 12 5v6l-12-5Z" fill="#31466b"/>
    <path d="m74 63 0 5m5-7v5m5-7v5" fill="none" stroke="#ffd792" stroke-width="1.4"/>
    <path d="M20 49v17q14 11 29 0V49Z" fill="url(#rg-cream)" stroke="#384b68" stroke-width="1.6"/>
    <path d="M20 55q15 10 29 0v5q-15 9-29 0Z" fill="#f3a031"/>
    <ellipse cx="34.5" cy="49" rx="14.5" ry="5.8" fill="#e9edf6" stroke="#4c5974" stroke-width="1.5"/>
    <path d="M30 48v-7q0-4 5-4l5 2" stroke="#364b6d" stroke-width="4" fill="none"/>
    <path d="M78 78v-4q0-4 4-5l11 4q5 1 5-3v-8" stroke="#674622" stroke-width="6" fill="none"/>
    <path d="M78 78v-4q0-4 4-5l11 4q5 1 5-3v-8" stroke="#ffc55c" stroke-width="3.5" fill="none"/>
    <path d="M107 43v20M112 41v20M107 47l5-2m-5 7 5-2m-5 7 5-2" stroke="#725132" stroke-width="1.35"/>
  </g>
</symbol>
<symbol id="rg-vapor" viewBox="0 0 54 54">
  <ellipse cx="27" cy="45" rx="19" ry="3.4" fill="#3997d9" opacity=".13"/>
  <g stroke-linejoin="round" stroke-linecap="round">
    <path d="M16 42C3 42 1 27 12 24c1-6 6-10 12-8 8-8 20-2 20 8 10 4 7 18-3 18Z" fill="url(#rg-cloud)" stroke="#429fd7" stroke-width="1.7"/>
    <path d="M9 33c0-3 3-6 7-6q1-9 10-7M30 17q8-3 10 6" stroke="#fbffff" stroke-width="2.8" fill="none"/>
    <path d="M14 36q6 5 12-1 5 6 13 1" stroke="#5aafe7" fill="none" stroke-width="2.1"/>
    <path d="M17 13c-4-4 4-5 1-9m9 7c-4-4 4-5 0-9m10 10c-4-4 4-5 1-8" fill="none" stroke="#49a4e2" stroke-width="2.45"/>
  </g>
</symbol>
<symbol id="rg-barrel" viewBox="0 0 54 54">
  <ellipse cx="27" cy="46" rx="19" ry="4" fill="#243655" opacity=".13"/>
  <path d="M11 11h32v32c0 8-32 8-32 0Z" stroke="#243456" fill="url(#rg-iron)" stroke-width="1.6"/>
  <path d="M12 19q13 7 30 0v16q-15 7-30 0Z" fill="url(#rg-gold)"/>
  <path d="M10 18q17 7 34 0M10 35q17 7 34 0M11 42q16 7 32 0" stroke="#243655" stroke-width="3.2" fill="none" stroke-linecap="round"/>
  <path d="M11 17q14 6.8 32 0M11 34q14 6.8 32 0M11 41q14 6.8 32 0" stroke="#96a9ca" stroke-width="1.2" fill="none" stroke-linecap="round"/>
  <ellipse cx="27" cy="10" rx="16.6" ry="5.7" fill="url(#rg-steel)" stroke="#334562" stroke-width="1.65"/>
  <ellipse cx="27" cy="10" rx="13.6" ry="3.8" fill="#516589"/>
  <ellipse cx="34" cy="9" rx="3" ry="1.4" fill="#25385a" stroke="#c0ccdf" stroke-width="1"/>
  <path d="M27 24q-8 8.2 0 10 8.5-1.4 0-10" fill="#2c3c5e"/>
</symbol>
<symbol id="rg-up" viewBox="0 0 54 54">
  <ellipse cx="27" cy="45.8" rx="18" ry="3" fill="#8054ee" opacity=".16"/>
  <g stroke="#6240c9" stroke-linejoin="round" stroke-width="1.65">
    <path d="m8 34 19-11 19 11v6l-19 10L8 40Z" fill="#8563ed"/>
    <path d="m27 43.5 19-10V40L27 50Z" stroke="none" fill="#5939c1"/>
    <path d="m8 33.5 19-10.4 19 10.4L27 44Z" fill="url(#rg-pur)"/>
    <path d="m8 20 19-11 19 11v6L27 36 8 26Z" fill="#8f70ff"/>
    <path d="m27 30 19-10v6L27 36Z" stroke="none" fill="#6042cb"/>
    <path d="M8 20 27 9l19 11-19 10Z" fill="url(#rg-pur)"/>
    <path d="m21 21 6-4 6 4M27 23v-6" fill="none" stroke="#f9f6ff" stroke-width="2.4" stroke-linecap="round"/>
  </g>
  <path d="m42 1 1.8 5.1L49 8l-5.2 1.8L42 15l-1.7-5.2L35 8l5.3-1.9Z" fill="#aa85ff"/>
</symbol>
<symbol id="rg-box" viewBox="0 0 54 54">
  <g stroke="#4759c5" stroke-width="1.6" stroke-linejoin="round">
    <path d="M6 16 27 5l21 11v22L27 49 6 38Z" fill="#8293f4"/>
    <path d="M6 16 27 5l21 11-21 11Z" fill="#c9d6ff"/>
    <path d="M27 27 48 16v22L27 49Z" fill="#5d6ee2"/>
    <path d="M16 11 37 22v10" stroke="#4759c5" fill="none"/>
  </g>
</symbol>
</defs>
</svg>`,
);
$$("[data-rg-icon]").forEach((el) => (el.outerHTML = ic(el.dataset.rgIcon)));
const e = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const cap = (x, a, b) => Math.min(b, Math.max(a, x));
const items = {
  t: {
    name: "증기터빈",
    kind: "설비",
    art: "turbine",
    glyph: "cube",
    hue: "main",
    value: "130",
    unit: "kW",
    definition:
      "증기터빈은 팽창하는 증기로 회전축을 돌려 발전기를 구동하는 설비다.",
  },
  o: {
    name: "석유 발전기",
    kind: "설비",
    art: "refinery",
    glyph: "cube",
    hue: "amber",
    value: "120",
    unit: "kW",
    definition:
      "석유 발전기는 석유를 태워 얻은 에너지로 전기를 생산하는 설비다.",
  },
  s: {
    name: "증기",
    kind: "자원",
    art: "vapor",
    glyph: "drop",
    hue: "sky",
    value: "12",
    unit: "kg/s",
    definition:
      "증기는 물을 가열해 만든 기체로, 터빈의 날개를 돌리는 데 쓰인다.",
  },
  f: {
    name: "석유",
    kind: "자원",
    art: "barrel",
    glyph: "drop",
    hue: "amber",
    value: "8",
    unit: "L/s",
    definition: "석유는 탱크에 저장하고 배관으로 운반하는 액체 연료다.",
  },
  u: {
    name: "출력 강화",
    kind: "강화",
    art: "up",
    glyph: "up",
    hue: "lilac",
    value: "+30",
    unit: "%",
    definition:
      "출력 강화는 터빈을 더 설치하지 않고 한 대의 발전량을 늘리는 업그레이드다.",
  },
};
const relations = [
  {
    id: "c",
    a: "t",
    b: "o",
    name: "출력 상한",
    hue: "hot",
    icon: "warn",
    short: "출력 ≤",
    body: "같은 수의 설비를 가동할 때 증기터빈의 총출력은 석유 발전기의 총출력을 넘을 수 없다.",
    result: "130 kW > 120 kW",
    status: "위반",
    desc: "각 1대 기준 10 kW 초과",
  },
  {
    id: "m",
    a: "s",
    b: "t",
    name: "증기 공급 조건",
    hue: "teal",
    icon: "check",
    short: "10 kg/s 이상",
    body: "증기터빈을 가동하려면 증기가 초당 10 kg 이상 공급되어야 한다.",
    result: "12 kg/s ≥ 10 kg/s",
    status: "충족",
  },
  {
    id: "b",
    a: "u",
    b: "t",
    name: "강화 효과",
    hue: "lilac",
    icon: "bolt",
    short: "강화 +30%",
    body: "출력 강화를 적용하면 증기터빈의 기본 출력이 30% 증가한다.",
    result: "100 kW × 1.3 = 130 kW",
    status: "적용 중",
  },
  {
    id: "d",
    a: "f",
    b: "o",
    name: "석유 공급 조건",
    hue: "teal",
    icon: "check",
    short: "5 L/s 이상",
    body: "석유 발전기를 가동하려면 석유가 초당 5 L 이상 공급되어야 한다.",
    result: "8 L/s ≥ 5 L/s",
    status: "충족",
  },
];
const documents = {
  "def-t": {
    meaning:
      "터빈 안에서 증기가 팽창하면서 날개를 밀면 날개와 연결된 축이 돌아간다. 이 게임에서는 터빈과 축에 연결된 발전기를 한 대로 센다.",
    title: "증기 생산과 발전을 별도 단계로 둔다",
    intent:
      "증기를 만드는 곳과 전기를 쓰는 곳 사이에 터빈을 배치할 수 있게 한다. 전력이 부족하면 플레이어는 증기 생산을 늘릴지, 터빈을 더 지을지 판단하게 된다.",
    sketch: "증기에서 회전력으로",
    caption: "배관으로 들어온 증기가 날개를 밀어 축을 회전시킨다.",
    flow: ["s", "t", "증기 유입", "날개 회전"],
    photo: true,
    cases: [
      ["분류", "발전 설비"],
      ["입력", "증기"],
      ["역할", "발전기 구동"],
    ],
    note: "터빈을 가동하는 데 필요한 증기량과 다른 발전 설비와의 출력 비교는 각각 별도 명제로 관리한다.",
  },
  "def-o": {
    meaning:
      "석유를 연료로 받아 전기를 공급하는 발전 설비 한 대를 뜻한다. 연료를 저장하는 탱크와 연료를 운반하는 배관은 별도 설비로 본다.",
    title: "석유를 확보하면 발전 방식도 선택할 수 있게 한다",
    intent:
      "석유를 구할 수 있는 공장에서는 기존 증기 설비를 늘리거나 석유 공급망을 구축해 발전기를 가동할 수 있다. 두 방식의 연료 준비 과정을 다르게 설계해 선택에 의미를 둔다.",
    sketch: "석유 발전의 흐름",
    caption: "석유 발전기는 연료를 소비하고 전력을 공급한다.",
    flow: ["f", "o", "연료 공급", "연소·발전"],
    photo: false,
    cases: [
      ["분류", "발전 설비"],
      ["입력", "석유"],
      ["출력", "전력"],
    ],
    note: "석유 발전기를 설치하는 것과 연료를 공급해 실제로 가동하는 것은 서로 다른 상태다.",
  },
  "def-s": {
    meaning:
      "물에 열을 가하면 증기가 된다. 이 게임에서는 증기를 배관으로 이동시키고, 터빈에 도달한 증기로 회전력을 얻는다.",
    title: "열을 어디에서 사용할지 결정하게 한다",
    intent:
      "증기를 독립된 자원으로 두면 열을 만드는 곳과 터빈을 설치하는 곳을 따로 정할 수 있다. 여러 터빈이 한 배관을 공유할 때는 증기를 어떻게 나눌지도 선택할 수 있다.",
    sketch: "증기의 쓰임",
    caption: "증기가 열에너지를 터빈까지 운반한다.",
    flow: ["s", "t", "배관을 따라 이동", "터빈 구동"],
    photo: true,
    cases: [
      ["분류", "자원"],
      ["상태", "기체"],
      ["용도", "동력 전달"],
    ],
    note: "증기의 성질은 이 정의에 두고, 터빈 한 대가 요구하는 양은 증기 공급 조건에서 정한다.",
  },
  "def-f": {
    meaning:
      "석유는 연소할 때 열을 내는 연료다. 탱크에 모아 두었다가 발전기가 작동할 때 배관을 통해 보낼 수 있다.",
    title: "연료를 확보하는 일과 공급하는 일을 구분한다",
    intent:
      "플레이어가 석유를 미리 저장해 생산 중단에 대비할 수 있게 한다. 탱크에 연료가 충분해도 배관이 막히면 발전기가 멈추므로 저장 위치와 수송 경로가 모두 중요하다.",
    sketch: "저장한 연료의 이동 경로",
    caption: "저장한 석유는 배관을 거쳐 발전기의 연료로 쓰인다.",
    flow: ["f", "o", "배관으로 운반", "연료로 사용"],
    photo: false,
    cases: [
      ["분류", "연료 자원"],
      ["상태", "액체"],
      ["보관 장소", "저장 탱크"],
    ],
    note: "탱크가 얼마나 차 있는지는 저장량으로, 발전기까지 연료가 얼마나 빨리 이동하는지는 유량으로 표현한다.",
  },
  "def-u": {
    meaning:
      "출력 강화는 이미 설치한 증기터빈의 성능을 바꾼다. 강화를 적용한 터빈도 설비 수를 비교할 때는 그대로 한 대다.",
    title: "부지가 부족할 때도 생산량을 늘릴 수 있게 한다",
    intent:
      "새 터빈을 놓을 자리가 없을 때 플레이어가 기존 터빈에 투자할 수 있도록 한다. 터빈 수와 한 대의 성능을 따로 다루면 증설과 강화의 효과를 구분할 수 있다.",
    sketch: "기존 터빈에 강화 적용",
    caption: "출력 강화는 터빈의 성능을 바꾸고 설치 대수는 유지한다.",
    flow: ["u", "t", "강화 적용", "출력 증가"],
    photo: false,
    cases: [
      ["분류", "업그레이드"],
      ["적용 대상", "증기터빈"],
      ["유지되는 값", "설비 수"],
    ],
    note: "실제 증가율은 강화 효과 명제에서, 석유 발전기와의 관계는 출력 상한 명제에서 정한다.",
  },
  c: {
    meaning:
      "두 설비의 출력이 같으면 통과한다. 현재는 한 대당 증기터빈의 출력이 10 kW 더 높아서 이 명제를 위반한다.",
    title: "석유 발전기로 전환할 이유를 남긴다",
    intent:
      "플레이어가 발전 부지를 더 확보하기 어려울 때 석유 공급망에 투자할 이유가 있어야 한다. 기존 증기터빈을 강화하는 것만으로 석유 발전기보다 더 큰 출력을 얻으면 그 선택의 매력이 줄어든다.",
    sketch: "강화율에 따른 설비 1대의 출력",
    caption: "강화율 20%에서 두 설비의 출력이 120 kW로 같아진다.",
    photo: true,
    cases: [
      ["기본 · 0%", "100 kW", true],
      ["경계 · 20%", "120 kW", true],
      ["현재 · 30%", "130 kW", false],
    ],
    note: "석유 발전기가 항상 더 강해야 한다면 20% 강화도 허용할 수 없다. 지금 명제는 두 설비의 출력이 같아지는 지점까지 허용한다.",
  },
  m: {
    meaning:
      "공급량이 초당 10 kg에 도달하면 가동 조건을 만족한다. 현재는 필요한 양보다 초당 2 kg 더 공급된다.",
    title: "터빈을 가동하기 전에 증기 공급량을 확인하게 한다",
    intent:
      "플레이어가 터빈의 개수와 함께 증기를 만드는 설비와 배관의 용량도 고려하게 한다. 가동이 막혔을 때는 어디에서 공급이 부족한지 수치로 짚어 줄 수 있어야 한다.",
    sketch: "증기 공급 경로",
    caption: "터빈 입구에서 초당 공급량과 가동 기준을 비교한다.",
    flow: ["s", "t", "12 kg/s", "10 kg/s 이상 필요"],
    photo: true,
    cases: [
      ["9 kg/s", "공급 부족", false],
      ["10 kg/s", "기준 충족", true],
      ["현재 · 12 kg/s", "기준 충족", true],
    ],
    note: "이 조건은 한 대의 가동 기준만 정한다. 여러 터빈이 한 배관을 공유할 때 증기를 나누는 방식은 별도 명제로 정할 수 있다.",
  },
  b: {
    meaning:
      "기본 출력 100 kW의 30%는 30 kW다. 강화를 적용한 뒤 한 대의 출력은 130 kW가 된다.",
    title: "새 설비를 짓기 전에 기존 터빈을 개선할 수 있게 한다",
    intent:
      "설비를 더 설치할 공간이 부족할 때도 기존 터빈을 강화해 발전량을 늘릴 수 있게 한다. 플레이어가 투자 효과를 가늠할 수 있도록 기본 출력과 늘어난 출력은 구분해서 보여 준다.",
    sketch: "출력 강화 적용 전후",
    caption: "추가 출력은 기본 출력에 강화율을 곱한 값이다.",
    flow: ["t", "t", "+30 kW", "기본 출력의 30%"],
    photo: false,
    cases: [
      ["강화 전", "100 kW"],
      ["추가 출력", "+30 kW"],
      ["강화 후", "130 kW"],
    ],
    note: "강화 계산은 맞지만 결과가 석유 발전기의 120 kW를 넘어선다. 강화율을 바꿀 때는 출력 상한도 함께 검토한다.",
  },
  d: {
    meaning:
      "석유가 초당 5 L 이상 들어오면 이 조건을 만족한다. 현재 공급량은 기준보다 초당 3 L 많다.",
    title: "석유 발전의 이점에 연료 공급 조건을 둔다",
    intent:
      "석유 발전기를 선택할 때 한 대당 출력뿐 아니라 연료를 꾸준히 운반할 수 있는지도 고려하게 한다. 수송 경로가 바뀌면 발전기 입구에 도달하는 공급량으로 가동 가능 여부를 설명한다.",
    sketch: "석유 공급 경로",
    caption: "발전기 입구의 공급량을 초당 리터 단위로 비교한다.",
    flow: ["f", "o", "8 L/s", "5 L/s 이상 필요"],
    photo: false,
    cases: [
      ["4 L/s", "공급 부족", false],
      ["5 L/s", "기준 충족", true],
      ["현재 · 8 L/s", "기준 충족", true],
    ],
    note: "저장 탱크에 남아 있는 석유의 총량과 매초 발전기에 도달하는 양은 다르다. 이 명제는 공급 속도만 다룬다.",
  },
};
const ids = Object.keys(items);
const has = (id) => ids.includes(id);
const name = (id) => items[id]?.name || "발전 설비";
const value = (id) =>
  items[id].value + (items[id].unit === "%" ? "" : " ") + items[id].unit;
// An element definition has one subject. Only relations create edges and numerical checks.
const definitions = ids.map((owner) => ({
  id: "def-" + owner,
  owner,
  name: items[owner].name + " 정의",
  hue: items[owner].hue,
  icon: "plan",
  status: "정의",
  body: items[owner].definition,
}));
const statements = [...relations, ...definitions];
const rule = (id) => statements.find((r) => r.id === id);
const subjects = (r) => (r.owner ? [r.owner] : [r.a, r.b]);
const linked = (id) => relations.filter((r) => r.a === id || r.b === id);
const other = (r, id) => (r.a === id ? r.b : r.a);
const art = (id) =>
  '<svg class="rg-art" aria-hidden="true"><use href="#rg-' +
  items[id].art +
  '"/></svg>';
function outputDrawing() {
  return (
    '<span class="rg-sketch-legend"><span><i></i>증기터빈</span><span><i></i>석유 발전기</span></span>' +
    '<span class="rg-plotbox">' +
    '<svg viewBox="0 0 300 120" preserveAspectRatio="none" role="img" aria-label="증기터빈은 강화율 0%에서 100 kW, 20%에서 120 kW, 30%에서 130 kW다. 석유 발전기는 120 kW로 일정하다.">' +
    '<path d="M0 3V116H308" stroke="var(--edge)" stroke-width="1.1"/>' +
    '<path d="M1 104H300M1 8H300M200 40V116M300 8V116" stroke="var(--edge)" opacity=".6" stroke-dasharray="3 4"/>' +
    '<path d="M200 40 300 8V40Z" fill="var(--hotline)" opacity=".15"/>' +
    '<path d="M0 40 C87 39 185 41 300 40" stroke="var(--amber)" stroke-width="2.4"/>' +
    '<path d="M0 104Q100 73 200 40T300 8" stroke="var(--main)" stroke-width="2.5"/>' +
    '<path d="M213 40C214 25 186 24 186 41S218 55 212 36" stroke="var(--main)" stroke-width="1.5"/>' +
    '<path d="M198 41l4-2" stroke="var(--main)" stroke-width="6"/>' +
    '<path d="M300 8h.1" stroke="var(--hot)" stroke-width="7"/>' +
    '<path d="M0 104h.1" stroke="var(--main)" stroke-width="6"/></svg>' +
    '<span class="rg-scale-label rg-sy" style="top:6.67%;color:var(--hot)">130</span>' +
    '<span class="rg-scale-label rg-sy" style="top:33.33%;color:var(--amber)">120</span>' +
    '<span class="rg-scale-label rg-sy" style="top:86.67%">100</span>' +
    '<span class="rg-scale-label" style="left:0;top:97%">0%</span>' +
    '<span class="rg-scale-label" style="left:66.67%;top:97%;color:var(--main)">20%</span>' +
    '<span class="rg-scale-label" style="left:100%;top:97%">30%</span>' +
    '<span class="rg-cross">같은 출력</span></span>'
  );
}
function flowDrawing(doc) {
  const [from, to, flow, caption] = doc.flow;
  const pair = from === to;
  return (
    '<span class="rg-pair-figure"><span class="rg-pair-object">' +
    art(from) +
    (pair ? "기본 100 kW" : name(from)) +
    "</span>" +
    '<span class="rg-flow"><b>' +
    flow +
    '</b><svg viewBox="0 0 130 22" preserveAspectRatio="none" aria-hidden="true"><path d="M2 12Q60 9 126 11M113 3l14 8-14 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>' +
    caption +
    "</span>" +
    '<span class="rg-pair-object">' +
    art(to) +
    (pair ? "강화 후 130 kW" : name(to)) +
    "</span></span>"
  );
}
function figure(kind, id, transient = false, enlarged = false) {
  const doc = documents[id],
    photo = kind === "photo";

  const label = photo ? "증기터빈 사진" : doc.sketch;
  const source =
    '<a href="https://commons.wikimedia.org/wiki/File:SteamTurbine.jpg" target="_blank" rel="noopener noreferrer">사진 · MAN SE</a> · <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener noreferrer">CC BY 3.0</a>';
  const drawing = photo
    ? ""
    : '<span class="rg-sheet"><span class="rg-sketch-head">' +
      ic("pencil") +
      doc.sketch +
      (id === "c" ? " (kW)" : "") +
      "</span>" +
      (id === "c" ? outputDrawing() : flowDrawing(doc)) +
      "</span>";
  if (transient)
    return (
      '<figure><div class="rg-display' +
      (photo ? " rg-photo" : "") +
      '">' +
      drawing +
      "</div><figcaption>" +
      (photo
        ? '<span class="rg-compact-credit">MAN SE · CC BY 3.0</span>'
        : doc.caption) +
      "</figcaption></figure>"
    );
  return (
    '<figure><button class="rg-display' +
    (photo ? " rg-photo" : "") +
    '" type="button" data-act="media" data-id="' +
    kind +
    '" aria-label="' +
    label +
    (enlarged ? " 축소" : " 확대") +
    '">' +
    drawing +
    '<span class="rg-expand-icon">' +
    ic(enlarged ? "shrink" : "expand") +
    "</span></button><figcaption>" +
    (photo ? source : doc.caption) +
    "</figcaption></figure>"
  );
}
function intentArticle(r, transient = false) {
  const doc = documents[r.id];
  const cases = doc.cases
    .map(
      ([label, v, ok]) =>
        "<div><span>" +
        label +
        "</span><strong" +
        (typeof ok === "boolean" ? ' data-ok="' + ok + '"' : "") +
        ">" +
        v +
        "</strong></div>",
    )
    .join("");
  const heading = transient
    ? '<span class="rg-current">' +
      ic("right") +
      r.name +
      "</span><small><kbd>Alt</kbd> + 클릭으로 새 창 열기</small>"
    : "<small>예시 문서</small>";
  return (
    '<article class="rg-intent"><div class="rg-docbar">' +
    ic("plan") +
    "<h2>설계 의도</h2>" +
    heading +
    "</div>" +
    '<div class="rg-essay"><h3>' +
    doc.title +
    "</h3><p>" +
    doc.intent +
    "</p>" +
    '<div class="rg-exhibit' +
    (doc.photo ? " rg-has-photo" : "") +
    '">' +
    figure("drawing", r.id, transient) +
    (doc.photo ? figure("photo", r.id, transient) : "") +
    "</div>" +
    '<div class="rg-example" aria-label="조건별 비교">' +
    cases +
    '</div><p class="rg-footnote">' +
    doc.note +
    "</p></div></article>"
  );
}
function includePhoto(container) {
  const frame = container.querySelector(".rg-photo");
  if (frame) frame.prepend($("#rg-photo-template").content.cloneNode(true));
}
function panelContent(p) {
  const r = rule(p.id),
    doc = documents[p.id];
  if (p.media)
    return (
      '<div class="rg-reader rg-expanded"><div class="rg-large">' +
      figure(p.media, p.id, false, true) +
      "</div></div>"
    );
  const summary = r.owner
    ? '<div class="rg-doc-copy rg-definition-copy"><p class="rg-def-body">' +
      r.body +
      "</p><p>" +
      doc.meaning +
      '</p><div class="rg-def-portrait">' +
      art(r.owner) +
      "</div></div>"
    : '<div class="rg-doc-copy"><p>' +
      r.body +
      '</p><div class="rg-doc-math">' +
      subjects(r)
        .map(
          (id) =>
            "<div>" + art(id) + name(id) + "<b>" + value(id) + "</b></div>",
        )
        .join("") +
      "<strong>" +
      r.result +
      "</strong></div><p>" +
      doc.meaning +
      "</p></div>";
  return (
    '<div class="rg-reader"><section class="rg-explanation" style="--tone:var(--' +
    r.hue +
    ')">' +
    '<div class="rg-docbar">' +
    ic("focus") +
    '<h2>명제 설명</h2><span class="rg-pill">' +
    ic(r.icon) +
    r.status +
    "</span></div>" +
    summary +
    "</section>" +
    intentArticle(r) +
    "</div>"
  );
}
return {root, $, $$, ic, e, cap, items, ids, statements, relations, linked, subjects, rule, art, name, value, panelContent, includePhoto};
})();
