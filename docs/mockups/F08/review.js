/* F08 review only. The data is the local 발전 설비 예시, including report all/counterexample/c.
   Session state and the simulated external source are deliberately separate. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const { icon, createMovement, placementBounds } = F08;
  const board = $('#rg-board'), world = $('#rg-world');
  let draft = $('#rg-input');
  const copy = structuredClone, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const nodes = {
    t: ['증기터빈', '설비', 'turbine', '130', 'kW', '팽창하는 증기로 회전축을 돌려 발전기를 구동하는 설비다.'],
    o: ['석유 발전기', '설비', 'refinery', '120', 'kW', '석유를 태워 전력을 생산하는 설비다.'],
    s: ['증기', '자원', 'vapor', '12', 'kg/s', '증기터빈을 움직이는 고온의 기체다.'],
    f: ['석유', '자원', 'barrel', '8', 'L/s', '석유 발전기에 공급하는 액체 연료다.'],
    u: ['출력 강화', '강화', 'up', '+30', '%', '설비를 더 짓지 않고 터빈의 기본 출력을 높이는 업그레이드다.']
  };
  const claims = {
    c: ['출력 상한', 't', 'o', '대당 +5 kW 이내', '같은 수의 설비를 가동할 때 증기터빈의 총출력은 석유 발전기의 총출력보다 대당 최대 5 kW까지 높을 수 있다.', 'hot'],
    m: ['증기 공급 조건', 's', 't', '10 kg/s 이상', '증기터빈을 가동하려면 증기가 초당 10 kg 이상 공급되어야 한다.', 'teal'],
    b: ['강화 효과', 'u', 't', '강화 +30%', '출력 강화를 적용하면 증기터빈의 기본 출력이 30% 증가한다.', 'lilac'],
    d: ['석유 공급 조건', 'f', 'o', '5 L/s 이상', '석유 발전기를 가동하려면 석유가 초당 5 L 이상 공급되어야 한다.', 'teal']
  };
  const sourceNames = { original: '기존 원본', rename: '이름 변경', edit: '명제 수정', error: '읽기 오류',
    collision: 'ID 충돌', missing: '삭제·동명', restored: '같은 ID 복구' };
  const sequence = ['시작', '두 설비 이동', '상세 창에서 해제', '문장 편집', '글자만 취소', '탭 2로', '해제 취소', '이동 취소'];
  const scenes = {
    overview: {
      number: '설계 초안', question: '앱 작업은 창을 오가도 완료한 역순으로 되돌립니다. 입력란에서는 글자만 바뀝니다.',
      steps: [...sequence, '탭 1 확인', '이동 다시', '해제 다시'], ready: 0
    },
    cross: {
      number: '미결 · Q16-5·7', question: '같은 작업을 취소하면서 현재 위치를 유지하거나 작업한 창으로 이동합니다.',
      options: ['현재 위치 유지 · 직접 보기', '작업한 창으로 이동'], ready: 5,
      steps: [...sequence, '이동 다시', '해제 다시']
    },
    closed: {
      number: '미결 · Q16-2', question: '탭 1을 닫은 뒤 두 설비의 이동을 취소하는 장면입니다.',
      options: ['먼저 묻기', '바로 열기', '닫은 탭 기록 제외'], ready: 3,
      steps: ['시작', '고정 추가', '두 설비 이동', '탭 1 닫기', '실행 취소']
    },
    lost: {
      number: '미결 · Q17-1', question: '두 설비를 함께 옮긴 뒤 석유 발전기만 사라졌습니다.',
      options: ['묶음 전체 보류', '남은 노드 복원'], ready: 3,
      steps: ['시작', '고정 추가', '두 설비 이동', '석유 발전기 삭제', '실행 취소']
    },
    branch: {
      number: '합의 · Q15-005~008', question: '화면 이동과 연속 휠은 각각 한 단계입니다. 새 작업이 생길 때만 다시 실행을 비웁니다.',
      steps: ['시작', '화면 이동', 'Ctrl+휠 3회', '배율 취소', '문서 열람', '다시 확대', '다시 취소', '새 고정'], ready: 2
    },
    source: {
      number: '복구 시험 · Q17', question: '두 설비를 옮긴 상태에서 원본만 바꿔 보세요. 같은 이름과 같은 ID를 구분합니다.',
      steps: ['시작', '두 설비 이동', '이름 변경', '이동 취소', '다시 실행', '명제 수정', '이동 취소'], ready: 2
    }
  };
  const draftStart = '출력 상한을 확인해 줘.';
  const zero = () => ({ x: 0, y: 0, z: 1 });
  const initial = n => n === 1 ?
    { t: {x:0,y:-73}, o:{x:0,y:76}, s:{x:-214,y:-73}, f:{x:214,y:95}, u:{x:214,y:-105} } :
    { t: {x:104,y:-64}, o:{x:-104,y:78}, s:{x:-117,y:-93}, f:{x:117,y:112}, u:{x:277,y:-64} };
  const sheet = n => ({ id:n, open:true, points:initial(n), camera:zero(),
    pick:n === 1 ? ['o','t'] : ['o'], mark:n === 1 ? 'c' : '' });
  let s, scene = 'overview', option = 0, step = 0, player, toastTimer, fadeTimer, pinTimer, drag;
  const mainFlow = () => scene === 'overview' || scene === 'cross';
  const config = () => scenes[scene];
  const tab = () => s.tabs[s.active];
  const active = () => s.detail ? '상세 창' : '탭 ' + s.active;
  const name = id => id === 't' && s.source === 'rename' ? '고압 증기터빈' : (nodes[id] || claims[id])[0];
  const art = id => nodes[id] ? `<svg class="rg-art" aria-hidden="true"><use href="#rg-${nodes[id][2]}"/></svg>` : icon('page');
  const label = id => id === 'c' && s.source === 'edit' ? '대당 +10 kW 이내' : claims[id][3];
  const body = id => id === 'c' && s.source === 'edit' ? claims.c[4].replace('5 kW','10 kW') : claims[id][4];
  const invalid = id => id === 'o' && ({ error:'확인 필요', collision:'ID 충돌', missing:'삭제됨' })[s.source];
  const report = () => invalid('o') ? '연결 확인 필요' : ['edit','rename'].includes(s.source) ? '재검증 대기' : '위반 1건';
  const proof = () => invalid('o') ? '석유 발전기 · ' + invalid('o') :
    report() === '위반 1건' ? '130 kW > 125 kW · 5 kW 초과' : '원본 변경 · 새 검증 결과 대기';
  const from = redo => redo ? s.future : s.past;
  const verb = redo => redo ? '다시 실행' : '실행 취소';
  const title = entry => entry ? entry.origin + ' · ' + entry.title : '없음';
  const position = () => s.detail ? '상세 창 · ' + name(s.doc) : '메인 윈도우 · 탭 ' + s.active;
  const endWheel = () => { s.wheel = null; };

  function start() {
    clearTimeout(pinTimer);
    dismiss();
    $('#main-window').inert = false;
    s = { tabs:{1:sheet(1),2:sheet(2)}, active:1, doc:'c', opened:false, detail:false, pane:'elements',
      folded:new Set(), pins:['s','c','u'], attached:['c'], recent:[], past:[], future:[], wheel:null,
      source:'original', note:'', target:null, pending:null, status:'', textStart:draftStart };
    // Replays have a fresh editor so native undo cannot retrieve a previous trial's input.
    const clean = draft.cloneNode(false);
    draft.replaceWith(clean);
    draft = clean;
    draft.addEventListener('pointerdown', () => {stop(); endWheel();});
    draft.value = draftStart;
    $('.rg-main').classList.remove('rg-show');
    $('#help').hidden = $('#decision').hidden = true;
    $('#paper').scrollTop = 0;
  }

  // Only completed, non-empty changes get an entry. No app snapshot contains a draft, visit or source.
  function record(entry) {
    if (same(entry.before, entry.after)) return;
    endWheel();
    dismiss();
    s.note = '';
    s.past.push(entry);
    if (s.past.length > 256) s.past.shift();
    s.future.length = 0;
    s.target = null;
  }
  function camera(next, time = null) {
    const page = tab(), before = page.camera;
    if (same(before, next)) return;
    const previous = s.past.at(-1);
    const joining = time !== null && s.wheel !== null && time >= s.wheel.time && time - s.wheel.time <= 360 &&
      previous?.kind === 'camera' && previous.tab === s.active && !s.future.length && same(previous.after, before);
    page.camera = next;
    if (joining) {
      previous.after = next;
      if (same(previous.before, next)) {
        s.past.pop();
        if (s.wheel.evicted) s.past.unshift(s.wheel.evicted);
        s.future = s.wheel.future;
        endWheel();
      } else s.wheel.time = time;
    } else {
      const group = time === null ? null : {
        time, future:[...s.future], evicted:s.past.length === 256 ? s.past[0] : null
      };
      record({ kind:'camera', tab:s.active, origin:active(), title:before.z === next.z ? '화면 이동' : '그래프 배율', before, after:next });
      s.wheel = group;
    }
  }
  function zoom(direction, time, x = 0, y = 0) {
    const c = tab().camera;
    const z = Math.max(.5, Math.min(2, Math.round(c.z * 10 + direction) / 10));
    const offset = (p, old) => Math.round((p - (p-old) * z/c.z) * 1e9) / 1e9;
    camera({ x:offset(x,c.x), y:offset(y,c.y), z }, time);
  }
  function keys(page) { return [...page.pick, ...(page.mark ? [page.mark] : [])]; }
  function togglePins(ids) {
    const before = s.pins, add = ids.filter(id => !before.includes(id) && !invalid(id));
    const remove = !add.length && ids.every(id => before.includes(id));
    const changed = remove ? ids : add;
    if (!changed.length) return;
    s.pins = remove ? before.filter(id => !ids.includes(id)) :
      [...before, ...Object.keys({...nodes,...claims}).filter(id => add.includes(id))];
    const title = (changed.length > 1 ? changed.length + '개' : name(changed[0])) + ' 고정 ' + (remove ? '해제' : '추가');
    record({ kind:'pins', origin:active(), doc:s.detail ? s.doc : null, title, before, after:s.pins });
    s.status = '즐겨찾기 ' + (remove ? '해제 ' : '추가 ') + changed.length + '개';
    clearTimeout(pinTimer);
    pinTimer = setTimeout(() => { s.status = ''; updateProof(); }, 2000);
  }
  function attach(ids, remove = false) {
    const before = s.attached;
    s.attached = remove ? before.filter(id => !ids.includes(id)) : [...new Set([...before, ...ids.filter(id => !invalid(id))])];
    record({ kind:'attached', origin:'메인', title:remove ? '첨부 해제' : '선택 첨부', before, after:s.attached });
  }

  // Use F07's actual collision and grid-preview routines for scripted and manual moves.
  const sizes = () => new Map(Object.keys(nodes).map(id => [id, {width:142,height:52}]));
  function motion(points, moving) {
    const map = new Map(Object.entries(copy(points)));
    const bounds = placementBounds(map, sizes(), {w:board.clientWidth,h:board.clientHeight});
    return { map, advance:createMovement(map, sizes(), new Set(moving), bounds) };
  }
  const selection = page => ({ pick:[...page.pick], mark:page.mark });
  function completeMove(before, after, prior, moving) {
    const page = tab();
    page.points = after;
    const ids = Object.keys(before).filter(id => !same(before[id],after[id]));
    if (!ids.length) return;
    const only = points => Object.fromEntries(ids.map(id => [id,points[id]]));
    const pushed = ids.filter(id => !moving.includes(id));
    const what = moving.length > 1 ? moving.length + '개 묶음 이동' : name(moving[0]) + ' 이동';
    record({ kind:'move', tab:page.id, origin:active(), title:what + (pushed.length ? ' + ' + pushed.map(name).join('·') + ' 밀기' : ''),
      ids, before:only(before), after:only(after), prior, next:selection(page) });
  }
  function pairMove() {
    if (invalid('o')) return inform('석유 발전기 원본을 먼저 확인하세요.');
    showMain();
    const page = tab();
    page.pick = ['o','t'];
    page.mark = 'c';
    const m = motion(page.points, page.pick);
    m.advance(page.points.t.x < -60 ? 110 : -110, 0);
    completeMove(page.points, Object.fromEntries(m.map), selection(page), page.pick);
  }
  function showMain(n = s.active) {
    endWheel();
    s.detail = false;
    s.active = n;
  }
  function openDoc(id, direct = true) {
    if (invalid(id)) return;
    endWheel();
    if (s.doc !== id || !s.opened) $('#paper').scrollTop = 0;
    s.doc = id;
    s.opened = s.detail = true;
    if (direct) s.recent = [id, ...s.recent.filter(key => key !== id)];
  }
  function closeTab() {
    if (!s.tabs[1].open || !s.tabs[2].open) return;
    tab().open = false;
    showMain(3 - s.active);
  }
  function changeSource(mode) {
    endWheel();
    s.source = mode;
    if (invalid('o')) {
      for (const page of Object.values(s.tabs)) {
        page.pick = page.pick.filter(id => !invalid(id));
        if (['c','d'].includes(page.mark)) page.mark = '';
      }
    }
  }


  function go(entry) {
    if (entry.doc && s.opened && s.doc === entry.doc) openDoc(entry.doc, false);
    else if (entry.tab && s.tabs[entry.tab].open) showMain(entry.tab);
    else { showMain(); s.pane = 'pins'; }
    s.target = null;
  }
  function ask(kind, redo, reason, explain, actions) {
    s.pending = {kind, redo};
    $('#reason').textContent = reason;
    $('#explain').textContent = explain;
    $('#resolution').innerHTML = actions.map(([key,text]) => `<button data-act="${key}">${text}</button>`).join('');
    $('#decision').hidden = false;
    s.note = reason + ' · 작업 이력 유지';
  }
  function dismiss() {
    clearTimeout(toastTimer);
    clearTimeout(fadeTimer);
    $('#toast').hidden = true;
  }
  function inform(text, link = '') {
    dismiss();
    s.note = text;
    const toast = $('#toast');
    toast.innerHTML = `<span>${text}</span>` + (link ? `<button data-act="go">${link}</button>` : '');
    toast.hidden = false;
    toast.classList.remove('fade');
    toastTimer = setTimeout(() => {
      toast.classList.add('fade');
      fadeTimer = setTimeout(() => { toast.hidden = true; }, 480);
    }, 2650);
  }
  function skip(redo) {
    const entry = from(redo).pop();
    s.target = null;
    inform(`${entry.origin} · ${entry.title} 한 건 제외. 다음 작업은 그대로입니다.`);
  }
  function travel(redo, reopen = false) {
    const stack = from(redo), entry = stack.at(-1);
    if (!entry || drag || s.pending) return;
    endWheel();
    const page = s.tabs[entry.tab], value = redo ? entry.after : entry.before;
    const action = verb(redo);
    let applied = entry, partial = false, jump = '';
    if (entry.kind === 'move') {
      const absent = entry.ids.filter(invalid);
      const allowed = entry.ids.filter(id => !invalid(id));
      if (absent.length) {
        if (s.source === 'missing' && scene === 'lost' && option === 1 && allowed.length) {
          partial = true;
          // Even if the missing ID returns later, redo only the coordinates actually reversed.
          const subset = points => Object.fromEntries(allowed.map(id => [id,points[id]]));
          applied = {...entry, partial:true, ids:allowed, before:subset(entry.before), after:subset(entry.after),
            title:allowed.map(name).join('·') + ' 부분 이동'};
        } else {
          const missing = s.source === 'missing';
          dismiss();
          return ask('invalid', redo, `${action} 보류 · 석유 발전기(o) ${invalid('o')}`,
            (missing ? '같은 이름의 o2를 대신 쓰지 않습니다. ' : '원본을 확정할 수 없습니다. ') +
            '좌표와 이전 고정은 그대로입니다. 기록을 제외해도 다음 작업이 실행되지는 않습니다.',
            [['restore','같은 ID 복구 후 재시도'],['skip','이 기록만 제외'],['cancel','보류']]);
        }
      }
    }
    if (page && !page.open) {
      const mode = scene === 'closed' ? option : 0;
      if (mode === 2) return skip(redo);
      if (mode === 0 && !reopen) {
        dismiss();
        return ask('closed', redo, `닫은 탭 ${entry.tab}의 작업`,
          `‘${entry.title}’ 단계입니다. 탭을 열면 원래 시트에서 이 작업만 ${action}합니다.`,
          [['reopen','탭 열고 ' + action],['skip','이 기록만 제외'],['cancel','취소']]);
      }
      page.open = true;
      showMain(page.id);
    }
    if (entry.kind === 'move') {
      Object.assign(page.points, redo ? applied.after : applied.before);
      const sel = redo ? entry.next : entry.prior;
      page.pick = sel.pick.filter(id => !invalid(id) && (!applied.partial || applied.ids.includes(id)));
      page.mark = ['c','d'].includes(sel.mark) && (invalid('o') || applied.partial) ? '' : sel.mark;
    } else if (entry.kind === 'camera') page.camera = value;
    else if (entry.kind === 'pins') {
      s.pins = value;
      s.status = '';
      clearTimeout(pinTimer);
    } else s.attached = value;
    stack.pop();
    from(!redo).push(applied);
    s.target = null;
    if (entry.doc && (!s.detail || s.doc !== entry.doc) || page && (s.detail || page.id !== s.active)) {
      if (scene === 'cross' && option === 1) go(entry);
      else {
        s.target = entry;
        jump = page ? '탭 ' + page.id + ' 보기' : (s.opened && s.doc === entry.doc ? '상세 보기' : '즐겨찾기 보기');
      }
    }
    const extra = partial ? ' · ' + applied.ids.length + '/' + entry.ids.length + '개 복원' : '';
    inform(`${action} · ${title(applied)}${extra}`, jump);
  }
  function resolve(act) {
    const {redo} = s.pending;
    s.pending = null;
    $('#decision').hidden = true;
    if (act === 'reopen') travel(redo, true);
    if (act === 'restore') { changeSource('restored'); travel(redo); }
    if (act === 'skip') skip(redo);
    if (act === 'cancel') inform('기록과 화면을 그대로 유지했습니다.');
  }

  function typeSample() {
    // Use the native editor so real keyboard undo/redo stays local to this textarea.
    showMain();
    draft.focus({ preventScroll:true });
    draft.setSelectionRange(draft.value.length, draft.value.length);
    const addition = ' 강화 효과도 비교해 줘.';
    s.textStart = draft.value;
    if (document.activeElement !== draft || !document.execCommand('insertText', false, addition)) draft.value += addition;
  }
  function example(index) {
    if (mainFlow()) {
      if (index === 1) pairMove();
      if (index === 2) { openDoc('c'); togglePins(['c']); }
      if (index === 3) typeSample();
      if (index === 4) {
        draft.focus({preventScroll:true});
        if (document.activeElement === draft) document.execCommand('undo');
        if (draft.value !== s.textStart) draft.value = s.textStart;
      }
      if (index === 5) { draft.blur(); showMain(2); }
      if (scene === 'overview' && index === 8) {
        showMain(1);
        s.target = null;
        dismiss();
      } else if (index >= 6) travel(index >= 8);
    } else if (scene === 'closed' || scene === 'lost') {
      if (index === 1) togglePins(['t']);
      if (index === 2) pairMove();
      if (index === 3) scene === 'closed' ? closeTab() : changeSource('missing');
      if (index === 4) travel(false);
    } else if (scene === 'branch') {
      if (index === 1) camera({x:38,y:20,z:1});
      if (index === 2) [0,100,230].forEach(time => zoom(1,time));
      if (index === 3 || index === 6) travel(false);
      if (index === 4) { openDoc('c'); showMain(); s.pane='recent'; }
      if (index === 5) travel(true);
      if (index === 7) { s.pane='pins'; togglePins(['t']); }
    } else {
      if (index === 1) pairMove();
      if (index === 2) changeSource('rename');
      if (index === 3 || index === 6) travel(false);
      if (index === 4) travel(true);
      if (index === 5) changeSource('edit');
    }
  }
  function note() {
    if (step === 0) return '증기터빈이 허용 상한을 5 kW 초과했습니다. ‘전체 재생’으로 두 설비를 옮기고 근거를 읽은 뒤, 작업을 되짚어 봅니다.';
    if (mainFlow()) return [
      '', '탭 1에서 두 설비를 왼쪽으로 옮겼습니다. 밀린 증기까지 한 단계입니다.',
      '상세 창에서 ‘출력 상한’의 별을 껐습니다. 즐겨찾기는 3개에서 2개로 줄었습니다.',
      '아래 입력란에 문장을 덧붙였습니다. 앱 이력은 2단계입니다.',
      '입력란에서 Ctrl+Z를 눌러 덧붙인 문장만 지웠습니다. 고정과 배치는 그대로입니다.',
      '탭 2로 옮겨도 마지막 앱 작업은 상세 창에서 ‘출력 상한’ 고정을 해제한 일입니다.',
      '‘출력 상한’이 원래 순서로 돌아왔습니다. 활성 창을 확인하고 Ctrl+Z를 한 번 더 누르세요.',
      '탭 1의 두 설비와 증기가 돌아왔습니다. 아래 X 좌표와 활성 탭을 비교하세요.',
      ...(scene === 'overview' ? ['탭 1을 직접 열어 원래 위치와 선택을 확인합니다. 탭 전환은 다시 실행에 영향을 주지 않습니다.'] : []),
      'Ctrl+Y로 두 설비와 증기를 다시 옮겼습니다. 문장은 그대로입니다.',
      '고정을 다시 해제했습니다. 탭 1의 배치와 별이 작업 직후와 같습니다.'
    ][step];
    if (scene === 'closed' || scene === 'lost') return [
      '', '먼저 증기터빈을 고정했습니다. 이 기록은 묶음 이동보다 한 단계 앞입니다.',
      '묶음 이동 한 번에 두 설비와 밀린 증기의 좌표가 바뀝니다.',
      scene === 'closed' ? '탭 2가 남았습니다. 위 선택지로 탭 1의 이동을 취소하고, 이전 고정이 유지되는지 보세요.' :
        'o가 삭제됐고 동명 o2가 생겼습니다. 위 선택지로 취소한 뒤 탭 1의 세 좌표를 확인하세요.',
      s.note
    ][step];
    if (scene === 'branch') return [
      '', '오른쪽 드래그 한 번으로 화면만 옮겼습니다. 방문은 0단계입니다.',
      'Ctrl+휠 세 번으로 100% → 130%. Ctrl+Z 한 번이면 위치를 보존하고 배율을 100%로 돌립니다.',
      '다시 실행에 배율 한 건이 남습니다. 한 번 더 취소하면 화면 이동이 돌아옵니다.',
      '‘출력 상한’을 열고 메인으로 복귀했습니다. 최근 방문은 1건이고 다시 실행은 여전히 가능합니다.',
      '그래프 배율이 130%로 돌아왔습니다. 최근 방문은 그대로입니다.',
      '배율을 취소했습니다. 이어서 새로 고정하면 다시 실행은 사라집니다.',
      '증기터빈을 고정한 순간 배율의 다시 실행이 사라졌습니다. 고정을 취소해도 이전 분기는 살아나지 않습니다.'
    ][step];
    return s.source === 'rename' ? 't의 이름만 고압 증기터빈으로 바뀌었습니다. 이동을 취소해도 최신 이름은 남습니다.' :
      s.source === 'edit' ? '상한만 +10 kW로 바뀐 가상 원본입니다. 배치를 취소해도 문구는 유지되며 이전 판정을 쓰지 않습니다.' :
      '이동을 취소하거나 다시 실행하기 전에 위에서 원본 상태를 바꿔 보세요.';
  }

  function stop() {
    if (!player) return;
    clearInterval(player);
    player = null;
    $('.play').textContent = '▶ 전체 재생';
  }
  function seek(index) {
    if (drag) cancelDrag();
    start();
    step = index;
    for (let i=1; i<=index; i++) example(i);
    if (index > (mainFlow() ? 2 : 1) && !(scene === 'branch' && index===7)) s.status='';
    if (index !== 0 && config().steps.length-1 === index) stop();
    render(note());
    if (document.activeElement !== draft) focusApp();
  }
  function play() {
    if (player) return stop();
    seek(0);
    $('.play').textContent = 'Ⅱ 일시 정지';
    player = setInterval(() => seek(step+1), 1900);
  }


  function review(noteText) {
    const cfg = config();
    $$('[data-scene]').forEach(el => el.setAttribute('aria-pressed', el.dataset.scene === scene));
    $('#number').textContent = cfg.number;
    $('#question').textContent = cfg.question;
    $('#choices').innerHTML = cfg.options ? cfg.options.map((text,i) =>
      `<button data-option="${i}" aria-pressed="${option === i}" title="같은 조건으로 실행 취소 · 시험용">${text}</button>`).join('') :
      scene === 'source' ? `<select id="source" aria-label="외부 원본 상태">${Object.entries(sourceNames).map(([key,text]) =>
        `<option value="${key}" ${s.source === key ? 'selected' : ''}>${text}</option>`).join('')}</select>` :
      scene === 'branch' ? '<button data-act="limit">257회 이동 시험</button>' : '';
    $('#steps').innerHTML = cfg.steps.map((text,i) =>
      `<button data-step="${i}" aria-current="${step === i ? 'step' : 'false'}">${text}</button>`).join('');
    $('[data-act="prev"]').disabled = !step;
    $('[data-act="next"]').disabled = step === cfg.steps.length - 1;
    $('#instruction').textContent = noteText;
    $('#replay').hidden = !cfg.options;
    centerStep();
  }
  function centerStep() {
    const item = $('#steps [aria-current="step"]');
    $('#steps').scrollLeft = item.offsetLeft - ($('#steps').clientWidth - item.offsetWidth)/2;
  }

  function star(id) {
    return `<button class="star" data-pin="${id}" aria-label="${name(id)} 고정" title="${name(id)} 고정 전환" aria-pressed="${s.pins.includes(id)}" ${invalid(id) && !s.pins.includes(id) ? 'disabled' : ''}>${icon('star')}</button>`;
  }
  function library() {
    const row = (id, pin = true) =>
      `<div class="rg-lib-row ${tab().pick.includes(id) ? 'is-active' : ''}">
        <button class="rg-lib-item" data-item="${id}" title="${name(id)}" ${invalid(id) ? 'disabled' : ''}>
          ${art(id)}<span class="rg-railword">${name(id)}${invalid(id) ? ' · '+invalid(id) : ''}</span>
        </button>${pin ? star(id) : ''}
      </div>`;
    $('#count').textContent = s.pins.length;
    $$('[data-pane]').forEach(el => el.setAttribute('aria-pressed', el.dataset.pane === s.pane));
    if (s.pane === 'elements') {
      $('#rg-lib').innerHTML = ['설비','자원','강화'].map(kind => {
        const ids = Object.keys(nodes).filter(id => nodes[id][1] === kind);
        const expanded = !s.folded.has(kind);
        const other = kind === '설비' && ['missing','collision'].includes(s.source);
        return `<section class="rg-group">
          <h3><button class="rg-folder" data-folder="${kind}" aria-expanded="${expanded}">
            ${icon('right')}${kind}<span class="rg-qty">${ids.length + Number(other && s.source==='collision')}</span>
          </button></h3>
          <div ${expanded ? '' : 'hidden'}>${ids.map(id => row(id)).join('')}
            ${other ? '<div class="foreign">석유 발전기 · '+(s.source==='collision' ? 'o<br>다른 파일 / ID 충돌' : 'o2<br>동명 / 미배치')+'</div>' : ''}
          </div></section>`;
      }).join('');
    } else {
      const pins = s.pane === 'pins', ids = pins ? s.pins : s.recent;
      $('#rg-lib').innerHTML = ids.map(id => row(id,pins)).join('') || `<p class="empty">${pins ? '즐겨찾기' : '최근 방문'} 없음</p>`;
    }
  }

  const scale = () => Math.min(1, board.clientWidth / 740, board.clientHeight / 362);
  function draw() {
    const page = tab(), c = page.camera, ratio = scale(), z = ratio * c.z;
    const point = id => ({x:board.clientWidth/2 + page.points[id].x*z + c.x*ratio,
      y:board.clientHeight/2 + page.points[id].y*z + c.y*ratio});
    const style = p => `left:${p.x}px;top:${p.y}px`;
    board.style.setProperty('--rg-z', z);
    board.style.setProperty('--rg-spacing', 16*z+'px');
    board.style.backgroundPosition = `calc(50% + ${c.x*ratio}px) calc(50% + ${c.y*ratio}px)`;
    $('.rg-ratio').textContent = Math.round(c.z*100)+'%';
    $('#rg-vertices').innerHTML = Object.entries(nodes).map(([id,node]) => {
      const sel = page.pick.includes(id);
      return `<div class="rg-vertex rg-placed ${sel ? 'rg-active' : ''} ${invalid(id) ? 'missing' : ''}" data-el="${id}" style="${style(point(id))}">
        <button class="rg-node" data-node="${id}" aria-pressed="${sel}" title="${name(id)} · ${id}" ${invalid(id) ? 'disabled' : ''}>
          ${art(id)}<span class="rg-nodecopy">
          <span class="rg-node-name">${name(id)}</span>
          <span class="rg-node-data">${invalid(id) || (node[3]+' <small>'+node[4]+'</small>')}</span></span>
        </button></div>`;
    }).join('');
    let wires = '', marks = '';
    for (const [id, [,a,b,,,color]] of Object.entries(claims)) {
      const A = point(a), B = point(b);
      const dx = B.x-A.x, dy = B.y-A.y;
      const ink = invalid(a) || invalid(b) ? 'faint' : id === 'c' && report() !== '위반 1건' ? 'amber' :
        id === page.mark || id === 'c' ? color : 'edge';
      const hot = ink === 'hot';
      // Adapt src/board.js's cubic to the preview card dimensions. Its midpoint is the label.
      const vertical = Math.abs(dy)-52*z >= Math.abs(dx)-142*z;
      const ox = vertical ? Math.max(-34*z, Math.min(34*z, dx*.17)) : Math.sign(dx)*71*z;
      const oy = vertical ? Math.sign(dy)*26*z : Math.max(-14*z, Math.min(14*z,dy*.14));
      const x = B.x-ox, y = B.y-oy;
      const mid = {x:(A.x+B.x)/2, y:(A.y+B.y)/2};
      const offset = !vertical && Math.abs(dy) < 83*z && Math.abs(dx) < 244*z ? (mid.y > board.clientHeight/2 ? 1 : -1)*47*z : 0;
      const cx = vertical ? x : mid.x, cy = vertical ? mid.y : y+offset*4/3;
      const angle = Math.atan2(y-cy,x-cx) * 180 / Math.PI;
      const control = vertical ? [A.x+ox, mid.y] : [mid.x, A.y+oy+offset*4/3];
      wires += `<g style="color:var(--${ink})"><path d="M${A.x+ox} ${A.y+oy} C ${control} ${cx},${cy} ${x},${y}" fill="none" stroke="currentColor" stroke-width="${id === page.mark ? 2.5 : 1.65}" ${invalid(a)||invalid(b) ? 'stroke-dasharray="5 4"' : ''}/>
        <path d="M0 0L-8 -4V4Z" transform="translate(${x} ${y}) rotate(${angle}) scale(${z})" fill="currentColor"/></g>`;
      mid.y += offset;
      marks += `<button class="rg-mark ${hot ? 'rg-err' : ''}" data-claim="${id}" title="${name(id)}"
        aria-pressed="${id===page.mark}" style="${style(mid)};transform:translate(-50%,-50%) scale(${z});--rg-state:var(--${ink})">
        ${hot ? icon('warn') : ''}${label(id)}</button>`;
    }
    $('#rg-wires').innerHTML = wires;
    $('#rg-marks').innerHTML = marks;
  }
  const openButton = id => `<button class="rg-open-doc" data-doc="${id}" aria-label="${name(id)} 상세 창 열기">${icon('pop')}</button>`;
  function inspector() {
    const page = tab(), id = page.pick.at(-1);
    const info = invalid('o') ? `<p class="warn">석유 발전기(o) · ${invalid('o')}${s.source === 'missing' ? '<br>동명 o2는 별도 노드입니다.' : ''}</p>` : '';
    const close = '<button class="rg-sq rg-viewrule" data-act="hide" aria-label="명제 닫기">'+icon('close')+'</button>';
    if (!id) {
      $('#rg-inspect').innerHTML = info+'<div class="rg-aside-heading">선택한 노드 없음'+close+'</div>';
      return;
    }
    const rows = Object.keys(claims).filter(k => claims[k].slice(1,3).includes(id));
    $('#rg-inspect').innerHTML = info + `<section class="rg-section rg-rule-pair rg-identity">
      <div class="rg-aside-heading"><span class="rg-avatar" style="--rg-hue:var(--main)">${icon(id==='u'?'up':nodes[id][1]==='자원'?'drop':'cube')}</span>
      <div class="rg-grow"><h2>${name(id)}</h2><span class="rg-kicker">${page.pick.length > 1 ? '선택 '+page.pick.length+'개' : nodes[id][1]}</span></div>${close}</div>
      <p class="definition">${nodes[id][5]}</p>${openButton(id)}</section>
      <section class="rg-rule-section">
        <div class="rg-between rg-rule-heading"><h3>관련 명제 <span class="rg-tally">${rows.length}</span></h3><span class="rg-rule-note">↗ 상세 창</span></div>
        <div class="rg-rules">${rows.map(k => {
          const bad = k === 'c' && report() === '위반 1건';
          return `<div class="rg-rule-pair">
            <button class="rg-rule ${bad ? 'rg-bad' : ''}" data-claim="${k}" aria-pressed="${page.mark===k}" style="--rg-state:var(--${k==='c' && !bad ? 'amber' : claims[k][5]})">
              <span class="rg-rule-line">${icon(k==='c'?'warn':k==='b'?'bolt':'check')}${name(k)}
              ${bad ? '<span class="rg-pill rg-fail">위반</span>' : ''}${s.pins.includes(k) ? '<span class="pinned">★</span>' : ''}</span>
              <span class="rg-rule-caption">${body(k)}</span>
              ${k==='c' ? '<span class="rg-rule-readout">'+proof()+'</span>' : ''}
            </button>${openButton(k)}</div>`;
        }).join('')}</div>
      </section>`;
  }

  function detail() {
    const id = s.doc;
    $('#detail').hidden = !s.detail;
    $('#detail-label').textContent = (s.opened ? '상세 창 · ' : '상세 창 열기 · ') + name(id);
    $('#document-title').innerHTML = icon('page') + name(id);
    const pinned = s.pins.includes(id);
    $('#pin-doc').setAttribute('aria-pressed',pinned);
    $('#pin-doc span').textContent = pinned ? '고정 해제' : '고정';
    $('#pin-doc').disabled = !!invalid(id);
    $('#paper').innerHTML = `<article class="rg-essay">
      <h3>${claims[id] ? '명제 원문' : '노드 설명'}</h3>
      <p>${invalid(id) || (claims[id] ? body(id) : nodes[id][5])}</p>
      ${id === 'c' ? `<div class="finding">
        <b>${report() === '위반 1건' ? 'Z3 · 반례' : report()}</b>
        <strong>${proof()}</strong>
        ${report()==='위반 1건' ? '<p>두 설비를 각각 1대 가동했습니다. 기본 100 kW에 30%를 더한 출력이 석유 발전기 120 kW에 5 kW를 더한 상한을 넘습니다.</p>' : ''}
      </div>
      <h3>석유 발전기로 전환할 이유를 남긴다</h3>
      <p>발전 부지가 부족할 때도 <b>석유 공급망에 투자할 이유</b>가 있어야 한다. 기존 터빈을 강화하는 것만으로 더 큰 출력을 얻으면 전환할 동기가 사라진다.</p>` : ''}
    </article>`;
  }


  function updateProof() {
    const latest = redo => title(from(redo).at(-1));
    for (const redo of [false,true]) {
      for (const button of $$('[data-act="'+(redo?'redo':'undo')+'"]')) {
        button.disabled = !!s.pending || !from(redo).length || !!drag;
        button.title = verb(redo)+' · '+latest(redo)+' · '+(redo ? 'Ctrl+Y / Ctrl+Shift+Z' : 'Ctrl+Z');
      }
    }
    $('#status').textContent = s.status || s.note || '오른쪽 드래그로 화면 이동 · 휠로 확대/축소';
    $('#target').innerHTML = s.target ? `<button data-act="go">${s.target.tab ? '탭 '+s.target.tab+' 보기' : s.opened && s.doc === s.target.doc ? '상세 보기' : '즐겨찾기 보기'} ${icon('right')}</button>` : '';
    $('#pin-readout').innerHTML = `<span class="${s.pins.includes('c')?'pinned':''}">${s.pins.includes('c')?'★':'☆'}</span> 출력 상한 · ${s.pins.includes('c')?'고정됨':'고정 안 됨'}`;
    $('#history').innerHTML = `<b>작업 ${s.past.length}/256</b>
      <span>${icon('undo')} 취소할 작업　<strong>${latest(false)}</strong></span>
      <span>${icon('redo')} 다시 실행 ${s.future.length}　<strong>${latest(true)}</strong></span>`;
    const p = s.tabs[1].points;
    $('#coordinates').innerHTML = `<span>탭 1${s.tabs[1].open ? '' : ' (닫힘)'} · X 좌표　${['t','o','s'].map(id =>
      `${name(id)} <strong data-x="${id}">${Math.round(p[id].x)}</strong>`).join('　')}</span>
      <span>원본　<strong>${sourceNames[s.source]}</strong></span><span>최근 방문　<strong>${s.recent.length}건</strong></span>`;
  }
  function render(noteText) {
    if (noteText) review(noteText);
    $('#active-tab').textContent = ' · 탭 '+s.active;
    $('[data-act="main"]').setAttribute('aria-pressed', !s.detail);
    $('[data-act="detail"]').setAttribute('aria-pressed', s.detail);
    $('#tabs').innerHTML = Object.values(s.tabs).filter(page => page.open).map(page =>
      `<button data-tab="${page.id}" aria-pressed="${s.active===page.id}">탭 ${page.id}</button>`).join('') +
      `<button data-act="close-tab" aria-label="현재 탭 닫기" title="현재 탭 닫기" ${s.tabs[3-s.active].open ? '' : 'disabled'}>${icon('close')}</button>`;
    $('#issue').textContent = report();
    $('#rg-context').innerHTML = '<span class="rg-scope">첨부</span>' + s.attached.map(id =>
      `<button class="rg-ctx" data-remove="${id}" title="${name(id)} 첨부 해제">${name(id)}${invalid(id) || ''}${icon('close')}</button>`).join('');
    $('[data-act="move"]').disabled = !!invalid('o');
    $('#main-window').inert = s.detail || !!s.pending;
    $('#detail').inert = !!s.pending;
    $('.windows').inert = !!s.pending;
    if ($('#source')) $('#source').value = s.source;
    library();
    draw();
    inspector();
    detail();
    updateProof();
  }
  function focusApp() {
    const target = s.pending ? $('#resolution button') : s.detail ? $('#detail') : board;
    target.focus({preventScroll:true});
  }
  function selectItem(id, add) {
    const page = tab();
    if (invalid(id)) return;
    page.pick = add ? (page.pick.includes(id) ? page.pick.filter(key=>key!==id) : [...page.pick,id]) : [id];
    page.mark = '';
  }
  function highlight(id) {
    const page = tab(), [,a,b] = claims[id];
    if (![a,b].includes(page.pick.at(-1))) page.pick=[a,b].filter(key=>!invalid(key)).slice(0,1);
    page.mark = page.mark === id ? '' : id;
  }
  function limitDemo() {
    start();
    for (let i=0;i<257;i++) camera({x:i%2===0?24:0,y:0,z:1});
    review('257번의 개별 화면 이동 중 첫 단계만 빠졌습니다. 취소할 수 있는 단계는 256개입니다.');
  }
  function apply(act, data = {}, event = {}) {
    if (s.pending) resolve(act);
    else if (data.tab) showMain(+data.tab);
    else if (data.pane) s.pane=data.pane;
    else if (data.pin) togglePins([data.pin]);
    else if (data.remove) attach([data.remove],true);
    else if (data.folder) {
      const key=data.folder;
      if (s.folded.has(key)) s.folded.delete(key); else s.folded.add(key);
    } else if (data.item) {
      if (nodes[data.item] && s.pane !== 'recent') selectItem(data.item,event.shiftKey);
      else openDoc(data.item);
    } else if (data.claim) highlight(data.claim);
    else if (data.doc) openDoc(data.doc);
    else if (data.node) selectItem(data.node,event.shiftKey);
    else switch (act) {
      case 'undo': case 'redo': travel(act==='redo'); break;
      case 'go': if (s.target) go(s.target); break;
      case 'main': showMain(); break;
      case 'detail': openDoc(s.opened?s.doc:'c', !s.opened); break;
      case 'close-doc': s.opened=false; showMain(); break;
      case 'pin-doc': togglePins([s.doc]); break;
      case 'pin-selection': togglePins(keys(tab())); break;
      case 'issue': openDoc('c'); break;
      case 'close-tab': closeTab(); break;
      case 'attach': attach(keys(tab())); break;
      case 'move': pairMove(); break;
      case 'sample': typeSample(); break;
      case 'in': case 'out': zoom(act==='in'?1:-1); break;
      case 'normal': camera({...tab().camera,z:1}); break;
      case 'fit': {
        const values=Object.values(tab().points);
        const range=axis => [Math.min(...values.map(p=>p[axis])), Math.max(...values.map(p=>p[axis]))];
        const [x1,x2]=range('x'), [y1,y2]=range('y');
        const z=Math.min(1,740/(x2-x1+180),362/(y2-y1+134));
        camera({x:-(x1+x2)*z/2,y:-(y1+y2)*z/2,z}); break;
      }
      case 'drawer': case 'hide': $('.rg-main').classList.toggle('rg-show',act==='drawer'); break;
      case 'limit': limitDemo(); break;
    }
    if (act === 'undo' || act === 'redo') {
      if (mainFlow() && step >= 5 && s.past.length+s.future.length === 2 && !s.pending) {
        step = act === 'undo' ? 7-s.past.length : config().steps.length-3+s.past.length;
      }
      if (['closed','lost'].includes(scene) && step === config().ready && act === 'undo') step++;
      review(s.note || note());
    } else if (['skip','reopen','restore','cancel'].includes(act)) review(s.note);
    render();
    if (act !== 'sample') focusApp();
  }
  function closeHelp() {
    $('#help').hidden = true;
    focusApp();
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled || drag) return;
    const data=button.dataset, act=data.act;
    if (act === 'play') return play();
    stop();
    if (act === 'help') {
      $('#help').hidden=false;
      $('[data-act="close-help"]').focus();
      return;
    }
    if (act === 'close-help') return closeHelp();
    if (act === 'theme') {
      const dark=getComputedStyle(document.documentElement).colorScheme==='dark' ||
        (document.documentElement.style.colorScheme==='' && matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.style.colorScheme=dark?'light':'dark';
      return;
    }
    if (data.scene) {
      scene=data.scene;
      option=0;
      return seek(config().ready);
    }
    if (act==='reset') return seek(config().ready);
    if (act==='prev' || act==='next') return seek(step+(act==='next'?1:-1));
    if (data.step !== undefined) return seek(+data.step);
    if (data.option !== undefined || act === 'replay') {
      if (data.option !== undefined) option=+data.option;
      return seek(config().ready+1);
    }
    if (s.pending && !button.closest('#resolution')) return;
    if (data.node && event.detail > 0) return; // Pointer release already handled the card.
    endWheel();
    apply(act,data,event);
  });
  document.addEventListener('change', event => {
    if (event.target.id !== 'source') return;
    stop();
    if (s.pending) resolve('cancel');
    changeSource(event.target.value);
    review('외부 변경 · '+sourceNames[s.source]+'. 좌표를 취소하거나 다시 실행해도 이 원본은 그대로입니다.');
    render();
    focusApp();
  });
  window.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode===229) return;
    const key = event.key.toLowerCase();
    if (drag && key==='control') return previewDrag(event.ctrlKey);
    if (key==='escape') {
      stop();
      if (drag) return cancelDrag();
      if (!$('#help').hidden) return closeHelp();
      if (s.pending) return apply('cancel');
      if (event.target===draft) return focusApp();
      if (s.detail) return apply('close-doc');
      return apply('hide');
    }
    if (event.target.closest('input,textarea,select,[contenteditable]')) {
      stop();
      return;
    }
    if (!event.ctrlKey || !['z','y','d'].includes(key) || event.altKey) return;
    event.preventDefault();
    stop();
    if (s.pending || !$('#help').hidden || drag) return;
    if (key==='d') return apply(s.detail?'pin-doc':'pin-selection');
    endWheel();
    apply(key==='y' || event.shiftKey?'redo':'undo');
  });
  window.addEventListener('keyup', event => { if (drag && event.key==='Control') previewDrag(false); });
  board.addEventListener('wheel', event => {
    event.preventDefault();
    if (!event.deltaY || drag || s.pending || s.detail) return;
    stop();
    const rect = board.getBoundingClientRect(), ratio=scale();
    zoom(event.deltaY < 0 ? 1 : -1, performance.now(),
      (event.clientX-rect.left-rect.width/2)/ratio, (event.clientY-rect.top-rect.height/2)/ratio);
    draw();
    updateProof();
    focusApp();
  }, {passive:false});
  world.addEventListener('contextmenu', event => event.preventDefault());
  world.addEventListener('pointerdown', event => {
    if (drag || s.pending || s.detail || ![0,2].includes(event.button) || event.target.closest('[data-claim]')) return;
    const node = event.target.closest('[data-node]')?.dataset.node;
    if (node && invalid(node) || !node && event.button===0) return;
    event.preventDefault();
    stop();
    endWheel();
    focusApp();
    const page = tab(), pan = event.button===2;
    const moving = page.pick.includes(node) ? page.pick : [node];
    drag = {id:event.pointerId, x:event.clientX, y:event.clientY, dx:0, dy:0, before:page.points,
      camera:page.camera, prior:selection(page), started:false, node, moving, pan, shift:event.shiftKey,
      motion:pan ? null : motion(page.points,moving)};
    world.setPointerCapture(event.pointerId);
  });
  function previewDrag(snap) {
    if (!drag?.started || drag.pan) return;
    const {map,advance}=drag.motion;
    const {x,y}=map.get(drag.node);
    const grid = n => Math.round(n/16)*16 - n;
    tab().points = Object.fromEntries(snap ? advance.preview(grid(x),grid(y)) : map);
    board.dataset.dots=String(snap);
    draw();
  }
  function moveDrag(event) {
    if (!drag || event.pointerId!==drag.id) return;
    const dx=event.clientX-drag.x, dy=event.clientY-drag.y;
    if (!drag.started && Math.hypot(dx,dy)<5) return;
    if (!drag.started) {
      drag.started=true;
      if (!drag.pan && !tab().pick.includes(drag.node)) selectItem(drag.node,false);
    }
    if (drag.pan) {
      tab().camera={x:drag.camera.x+dx/scale(),y:drag.camera.y+dy/scale(),z:drag.camera.z};
      return draw();
    }
    drag.motion.advance((dx-drag.dx)/(scale()*drag.camera.z),(dy-drag.dy)/(scale()*drag.camera.z));
    drag.dx=dx;
    drag.dy=dy;
    previewDrag(event.ctrlKey);
  }
  function cancelDrag() {
    if (!drag) return;
    const d=drag;
    drag=null;
    Object.assign(tab(),d.prior,{points:d.before,camera:d.camera});
    if (world.hasPointerCapture(d.id)) world.releasePointerCapture(d.id);
    board.dataset.dots='false';
    render();
  }
  world.addEventListener('pointermove',moveDrag);
  world.addEventListener('pointerup',event => {
    if (!drag || event.pointerId!==drag.id) return;
    moveDrag(event);
    const d=drag;
    drag=null;
    board.dataset.dots='false';
    if (!d.started) {
      if (!d.pan) selectItem(d.node,d.shift);
    } else if (d.pan) {
      const after=tab().camera;
      tab().camera=d.camera;
      camera(after);
    } else completeMove(d.before,tab().points,d.prior,d.moving);
    render();
  });
  for (const type of ['pointercancel','lostpointercapture']) world.addEventListener(type,cancelDrag);
  window.addEventListener('blur',cancelDrag);
  new ResizeObserver(() => {
    draw();
    centerStep();
  }).observe(board);
  seek(config().ready);
})();
