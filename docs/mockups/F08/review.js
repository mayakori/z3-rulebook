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
  const scenes = {
    overview: {
      number: '확정 · 윈도우별 이력', question: '메인은 노드 작업을, 세부 문서 창은 본문 수정을 되돌립니다. 즐겨찾기는 바꾼 창에서 취소합니다.',
      steps: ['시작','묶음 이동','본문 수정','고정 해제','문장 입력','입력 취소','이동 취소','해제 취소','수정 취소','본문 다시','해제 다시','이동 다시'], ready:0
    },
    nodes: {
      number:'메인 윈도우', question:'배치를 삭제하면 시트에서 빠집니다. 숨긴 노드는 위치를 기억합니다. 두 동작 모두 원본을 보존합니다.',
      steps:['시작','터빈 숨김','다시 표시','배치 삭제','다시 배치','고정','고정 취소','배치 취소','삭제 취소','표시 취소','숨김 취소'], ready:0
    },
    readers: {
      number:'세부 문서 윈도우', question:'같은 문서를 열어도 이력은 창마다 따로 쌓입니다. 본문과 별의 상태는 함께 갱신됩니다.',
      steps:['시작','창 1 수정','창 2 해제','창 1 취소','창 2 취소','메인 고정','창 2 다시','창 1 다시'], ready:2
    },
    tabs: {
      number: '미결 · Q16-7', question: '메인 윈도우 안에서 탭 1의 이동을 탭 2에서 취소합니다.',
      options: ['현재 탭 유지 · 직접 보기', '작업한 탭으로 이동'], ready: 2,
      steps: ['시작','두 설비 이동','탭 2로','이동 취소','다시 실행']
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
      number: '합의 · Q15 · F08-007', question: '화면 이동과 연속 휠은 각각 한 단계입니다. 새 작업이 생길 때만 다시 실행을 비웁니다.',
      steps: ['시작', '화면 이동', '일반 휠 3회', '배율 취소', '문서 열람', '다시 확대', '다시 취소', '새 고정'], ready: 2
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
  const sheet = n => ({ id:n, open:true, points:initial(n), camera:zero(), hidden:[], removed:[],
    pick:n === 1 ? ['o','t'] : ['o'], mark:n === 1 ? 'c' : '' });
  const timeline = () => ({past:[],future:[],note:''});
  let s, scene = 'overview', option = 0, step = 0, player, toastTimer, fade, pinTimer, drag, appScale=1;
  const config = () => scenes[scene];
  const tab = () => s.tabs[s.active];
  const owner = () => s.detail || s.main;
  const active = () => s.detail ? '문서 창 ' + s.detail.id : '탭 ' + s.active;
  const visible = (id, page=tab()) => !page.hidden.includes(id) && !page.removed.includes(id);
  const name = id => id === 't' && s.source === 'rename' ? '고압 증기터빈' : (nodes[id] || claims[id])[0];
  const art = id => nodes[id] ? `<svg class="rg-art" aria-hidden="true"><use href="#rg-${nodes[id][2]}"/></svg>` : icon('page');
  const label = id => id === 'c' && s.source === 'edit' ? '대당 +10 kW 이내' : claims[id][3];
  const body = id => id === 'c' && s.source === 'edit' ? claims.c[4].replace('5 kW','10 kW') : claims[id][4];
  const invalid = id => id === 'o' && ({ error:'확인 필요', collision:'ID 충돌', missing:'삭제됨' })[s.source];
  const report = () => invalid('o') ? '연결 확인 필요' : ['edit','rename'].includes(s.source) ? '재검증 대기' : '위반 1건';
  const proof = () => invalid('o') ? '석유 발전기 · ' + invalid('o') :
    report() === '위반 1건' ? '130 kW > 125 kW · 5 kW 초과' : '원본 변경 · 새 검증 결과 대기';
  const from = (redo, win = owner()) => redo ? win.future : win.past;
  const verb = redo => redo ? '다시 실행' : '실행 취소';
  const title = entry => entry?.title || '없음';
  const endWheel = () => { s.wheel = null; };

  function start() {
    clearTimeout(pinTimer);
    dismiss();
    $('#main-window').inert = false;
    s = { tabs:{1:sheet(1),2:sheet(2)}, active:1, pane:'elements', main:timeline(),
      readers:[], detail:null, nextWindow:1, shared:new Map(), nextRank:4,
      folded:new Set(), attached:['c'], recent:[], wheel:null,
      source:'original', target:null, pending:null, status:'', textStart:draftStart,
      get pins() {
        const rank = id => this.shared.get('pin:'+id)?.value;
        return Object.keys({...nodes,...claims}).filter(rank).sort((a,b)=>rank(a)-rank(b));
      }
    };
    ['s','c','u'].forEach((id,i)=>s.shared.set('pin:'+id,{value:i+1}));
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

  // The caller's window owns both stacks, including the branch cut and the 256-step limit.
  function record(entry) {
    if (!entry.changes && same(entry.before,entry.after)) return;
    endWheel();
    fadeOut();
    const win = owner();
    win.note = '';
    win.past.push(entry);
    if (win.past.length > 256) win.past.shift();
    win.future.length = 0;
    if (!s.detail) s.target = null;
  }
  function camera(next, time = null) {
    const page = tab(), before = page.camera, win = s.main;
    if (same(before, next)) return;
    const previous = win.past.at(-1);
    const joining = time !== null && s.wheel !== null && time >= s.wheel.time && time - s.wheel.time <= 360 &&
      previous?.kind === 'camera' && previous.tab === s.active && !win.future.length && same(previous.after, before);
    page.camera = next;
    if (joining) {
      previous.after = next;
      if (same(previous.before, next)) {
        win.past.pop();
        if (s.wheel.evicted) win.past.unshift(s.wheel.evicted);
        win.future = s.wheel.future;
        endWheel();
      } else s.wheel.time = time;
    } else {
      const group = time === null ? null : {
        time, future:[...win.future], evicted:win.past.length === 256 ? win.past[0] : null
      };
      record({ kind:'camera', tab:s.active, title:before.z === next.z ? '화면 이동' : '그래프 배율', before, after:next });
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
  // Shared items have identity as well as a value. Editing the same item in a
  // second window supersedes this version, even if the values later look alike.
  function change(key,value) {
    const before = s.shared.get(key), after = {value};
    s.shared.set(key,after);
    return {key,before,after};
  }
  function togglePins(ids) {
    const pins = s.pins, add = ids.filter(id => !pins.includes(id) && !invalid(id));
    const remove = !add.length && ids.every(id => pins.includes(id));
    const changed = remove ? ids : Object.keys({...nodes,...claims}).filter(id=>add.includes(id));
    if (!changed.length) return;
    const changes = changed.map(id=>change('pin:'+id,remove ? null : s.nextRank++));
    record({kind:'pins',title:remove ? '고정 해제' : '고정 추가',changes});
    if (!s.detail) {
      s.status = '즐겨찾기 ' + (remove ? '해제 ' : '추가 ') + changed.length + '개';
      clearTimeout(pinTimer);
      pinTimer = setTimeout(() => { s.status = ''; updateProof(); }, 2000);
    }
  }
  function attach(ids, remove = false) {
    const before = s.attached;
    s.attached = remove ? before.filter(id => !ids.includes(id)) : [...new Set([...before, ...ids.filter(id => !invalid(id))])];
    record({ kind:'attached', title:remove ? '첨부 해제' : '선택 첨부', before, after:s.attached });
  }

  // Use F07's actual collision and grid-preview routines for scripted and manual moves.
  const sizes = () => new Map(Object.keys(nodes).map(id => [id, {width:142,height:52}]));
  function motion(points, moving) {
    const map = new Map(Object.entries(copy(points)).filter(([id])=>visible(id)));
    const bounds = placementBounds(map, sizes(), {w:board.clientWidth,h:board.clientHeight});
    const advance = createMovement(map, sizes(), new Set(moving), bounds);
    const result = (preview = map) => ({...points,...Object.fromEntries(preview)});
    return {map,advance,result};
  }
  const selection = page => ({ pick:[...page.pick], mark:page.mark });
  function completeMove(before, after, prior, moving) {
    const page = tab();
    page.points = after;
    const ids = Object.keys(before).filter(id => !same(before[id],after[id]));
    if (!ids.length) return;
    const only = points => Object.fromEntries(ids.map(id => [id,points[id]]));
    record({ kind:'move', tab:page.id, title:moving.length > 1 ? '묶음 이동' : '이동',
      ids, before:only(before), after:only(after), prior, next:selection(page) });
  }
  function pairMove() {
    if (invalid('o') || !visible('o') || !visible('t')) return;
    showMain();
    const page = tab();
    page.pick = ['o','t'];
    page.mark = 'c';
    const m = motion(page.points, page.pick);
    m.advance(page.points.t.x < -60 ? 110 : -110, 0);
    completeMove(page.points, m.result(), selection(page), page.pick);
  }
  function layoutChange(act, ids) {
    const page=tab();
    const snapshot=()=>({...selection(page), hidden:[...page.hidden], removed:[...page.removed], points:copy(page.points)});
    const before=snapshot();
    const captions={conceal:'숨김',reveal:'다시 표시',unplace:'배치 삭제',place:'배치'};
    if (!ids.length) return;
    if (act==='conceal' || act==='unplace') {
      page[act==='conceal'?'hidden':'removed'].push(...ids);
      page.pick=page.pick.filter(id=>!ids.includes(id));
      page.mark='';
    } else {
      for (const id of ids) {
        page.hidden=page.hidden.filter(key=>key!==id);
        page.removed=page.removed.filter(key=>key!==id);
        // A card may have been placed over this reserved spot while the node was absent.
        const p=page.points[id];
        while (Object.entries(page.points).some(([k,q])=>k!==id && visible(k) &&
          Math.abs(q.x-p.x)<148 && Math.abs(q.y-p.y)<58)) p.y+=62;
      }
      page.pick=[...ids];
      page.mark='';
    }
    record({kind:'layout',title:captions[act],tab:page.id,ids,before,after:snapshot()});
  }
  function selectWindow(reader) {
    endWheel();
    dismiss();
    if (s.detail) {
      s.detail.scroll=$('#paper').scrollTop;
      s.detail.batch=null;
    }
    s.detail=reader;
  }
  function showMain(n = s.active) {
    selectWindow(null);
    s.active = n;
  }
  function openDoc(doc) {
    if (invalid(doc)) return;
    const reader={...timeline(), id:s.nextWindow++, doc, editing:false, scroll:0};
    s.readers.push(reader);
    selectWindow(reader);
    s.recent = [doc, ...s.recent.filter(key => key !== doc)];
  }
  function closeDoc() {
    s.readers = s.readers.filter(reader=>reader!==s.detail);
    showMain();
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
    if (s.tabs[entry.tab]?.open) showMain(entry.tab);
    s.target=null;
  }
  function ask(kind, redo, reason, explain, actions) {
    s.pending = {kind, redo};
    $('#reason').textContent = reason;
    $('#explain').textContent = explain;
    $('#resolution').innerHTML = actions.map(([key,text]) => `<button data-act="${key}">${text}</button>`).join('');
    $('#decision').hidden = false;
    owner().note = reason + ' · 작업 이력 유지';
  }
  function dismiss() {
    clearTimeout(toastTimer);
    fade?.cancel();
    fade=null;
    $('#toast').hidden = true;
  }
  function inform(text, command = '', direction = '') {
    dismiss();
    owner().note = command ? text+' · '+command : text;
    const toast = $('#toast');
    const windowEl = s.detail ? $('#detail') : $('#main-window');
    if (toast.parentElement !== windowEl) windowEl.append(toast);
    const message = document.createElement('span');
    message.textContent = text;
    toast.dataset.direction = direction;
    toast.innerHTML = icon(direction || 'warn');
    toast.append(message);
    if (command) {
      const highlight = document.createElement('strong');
      highlight.textContent = command;
      toast.append(highlight);
      if (!s.detail && s.target) toast.insertAdjacentHTML('beforeend',
        `<button data-act="go" aria-label="작업 위치 보기" title="작업 위치 보기">${icon('right')}</button>`);
    }
    toast.hidden = false;
    toast.classList.remove('fade');
    toastTimer = setTimeout(fadeOut,1900);
  }
  function fadeOut() {
    const toast=$('#toast');
    if (toast.hidden || fade) return;
    clearTimeout(toastTimer);
    toast.classList.add('fade');
    const animation=toast.animate([{opacity:1},{opacity:0}], {
      duration:matchMedia('(prefers-reduced-motion: reduce)').matches ? 250 : 750,
      easing:'ease-in-out',fill:'forwards'
    });
    fade=animation;
    animation.onfinish=()=>{ if(fade===animation) dismiss(); };
  }
  function skip(redo) {
    const entry = from(redo).pop();
    if (!s.detail) s.target = null;
    inform(entry.title+' 기록 제외');
  }
  function travel(redo, reopen = false) {
    const stack = from(redo), entry = stack.at(-1);
    if (drag || s.pending) return;
    if (!entry) return inform(verb(redo)+'할 작업이 없습니다.');
    endWheel();
    if (s.detail) s.detail.batch=null;
    const page = s.tabs[entry.tab], value = redo ? entry.after : entry.before;
    const action = verb(redo);
    let applied = entry;
    if (entry.changes?.some(item=>s.shared.get(item.key)!==item[redo?'before':'after'])) {
      dismiss();
      return ask('conflict',redo,action+' 보류 · 다른 창에서 변경됨',
        '같은 항목에 더 최근 변경이 있습니다. 다른 창에서 그 변경을 취소한 뒤 다시 시도할 수 있습니다.',
        [['cancel','그대로 두기'],['skip','이 기록만 제외']]);
    }
    if (entry.kind === 'move' || entry.kind === 'layout') {
      const absent = entry.ids.filter(invalid);
      const allowed = entry.ids.filter(id => !invalid(id));
      if (absent.length) {
        if (entry.kind==='move' && s.source === 'missing' && scene === 'lost' && option === 1 && allowed.length) {
          // Even if the missing ID returns later, redo only the coordinates actually reversed.
          const subset = points => Object.fromEntries(allowed.map(id => [id,points[id]]));
          applied = {...entry, partial:true, ids:allowed, before:subset(entry.before), after:subset(entry.after),
            title:'부분 이동'};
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
    else if (entry.kind === 'layout') {
      Object.assign(page,copy(value));
      page.pick=page.pick.filter(id=>!invalid(id));
      if (invalid('o') && ['c','d'].includes(page.mark)) page.mark='';
    } else if (entry.changes) {
      for (const item of entry.changes) {
        const version = item[redo?'after':'before'];
        if (version) s.shared.set(item.key,version);
        else s.shared.delete(item.key);
      }
    } else s.attached = value;
    stack.pop();
    from(!redo).push(applied);
    if (!s.detail) {
      s.target = null;
      s.status = '';
      clearTimeout(pinTimer);
    }
    if (page && page.id !== s.active) {
      if (scene === 'tabs' && option === 1) go(entry);
      else s.target = entry;
    }
    inform(action, applied.title, redo ? 'redo' : 'undo');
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
  const articles = {
    c: '발전 부지가 부족할 때도 **석유 공급망에 투자할 이유**가 있어야 한다. 기존 터빈을 강화하는 것만으로 더 큰 출력을 얻으면 전환할 동기가 사라진다.',
    b: '부지가 좁을 때 이미 지은 증기터빈에 더 투자할 수 있게 한다.',
    m: '증기가 부족할 때는 터빈을 추가해도 전력 생산량이 늘지 않도록 한다.',
    d: '연료를 안정적으로 공급할 수 있을 때 높은 출력을 얻도록 한다.'
  };
  const paragraph = id => s.shared.get('md:'+id)?.value ?? articles[id] ?? nodes[id]?.[5] ?? '';
  function editBody(text) {
    const win = s.detail;
    if (!win || invalid(win.doc) || text===paragraph(win.doc)) return;
    const key='md:'+win.doc;
    const before=paragraph(win.doc);
    const batch=win.batch;
    if (batch && win.past.at(-1)===batch.entry && batch.entry.changes[0].after===s.shared.get(key)) {
      const item=batch.entry.changes[0];
      if (text===batch.original) {
        if (item.before) s.shared.set(key,item.before);
        else s.shared.delete(key);
        win.past.pop();
        if (batch.evicted) win.past.unshift(batch.evicted);
        win.future=batch.future;
        win.batch=null;
      } else item.after = change(key,text).after;
    } else {
      const entry={kind:'markdown',title:'본문 수정',changes:[change(key,text)]};
      win.batch={entry,original:before,future:[...win.future],evicted:win.past.length===256?win.past[0]:null};
      record(entry);
    }
  }
  function editSample() {
    const win=s.detail;
    win.batch=null;
    const suffix=win.doc==='c' ? ' 허용 차이는 대당 **5 kW**다.' : ' **조건**을 확인한다.';
    const current=paragraph(win.doc);
    editBody(current.endsWith(suffix) ? current.slice(0,-suffix.length) : current+suffix);
    win.batch=null;
  }
  function example(index) {
    if (scene==='overview') {
      if (index===1) pairMove();
      if (index===2) { openDoc('c'); editSample(); }
      if (index===3) togglePins(['c']);
      if (index===4) typeSample();
      if (index===5) {
        draft.focus({preventScroll:true});
        if (document.activeElement===draft) document.execCommand('undo');
        if (draft.value!==s.textStart) draft.value=s.textStart;
      }
      if (index===6) { draft.blur(); travel(false); }
      if (index===7) selectWindow(s.readers[0]);
      if (index===11) showMain();
      if (index>=7) travel(index>=9);
    } else if (scene==='nodes') {
      if (index===1) { selectItem('t',false); layoutChange('conceal',['t']); }
      if (index===2) layoutChange('reveal',['t']);
      if (index===3) layoutChange('unplace',['t']);
      if (index===4) layoutChange('place',['t']);
      if (index===5) togglePins(['t']);
      if (index>=6) travel(false);
    } else if (scene==='readers') {
      if (index===1) { openDoc('c'); editSample(); }
      if (index===2) { openDoc('c'); togglePins(['c']); }
      if (index===3 || index===7) selectWindow(s.readers[0]);
      if (index===4 || index===6) selectWindow(s.readers[1]);
      if (index===5) { showMain(); togglePins(['t']); }
      else if (index>=3) travel(index>=6);
    } else if (scene==='tabs') {
      if (index===1) pairMove();
      if (index===2) showMain(2);
      if (index>=3) travel(index===4);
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
    if (scene==='overview') return [
      '', '메인에서 두 설비를 옮겼습니다. 밀린 증기도 같은 단계에 포함됩니다.',
      '문서 창 1에서 ‘허용 차이는 대당 5 kW다.’를 본문에 추가했습니다. 메인의 마지막 작업은 여전히 이동입니다.',
      '문서 창 1에서 ‘출력 상한’의 별을 껐습니다. 이 창의 다음 취소 대상은 고정 해제입니다.',
      '메인 아래쪽 Codex 입력란에 문장을 덧붙였습니다. 두 창의 작업 건수는 그대로입니다.',
      '입력란의 Ctrl+Z로 덧붙인 문장만 지웠습니다. 이제 캔버스에서 이동을 취소합니다.',
      '메인 Ctrl+Z · 두 설비와 증기가 돌아왔습니다. 문서에서 해제한 별과 수정한 본문은 그대로입니다.',
      '문서 창 1 Ctrl+Z · ‘출력 상한’의 별을 복원했습니다. 메인의 이동은 계속 다시 실행할 수 있습니다.',
      '문서 창 1 Ctrl+Z · 본문도 원래대로 돌아왔습니다. 각 창에 다시 실행할 작업이 따로 남았습니다.',
      '문서 창 1 Ctrl+Y · 5 kW 문장만 다시 추가했습니다.',
      '문서 창 1 Ctrl+Y · 고정을 다시 해제했습니다. 메인의 노드는 원래 자리에 있습니다.',
      '메인 Ctrl+Y · 두 설비와 증기를 다시 옮겼습니다. 어느 창에서도 다른 창의 단계를 사용하지 않았습니다.'
    ][step];
    if (scene==='nodes') return [
      '', '증기터빈을 숨겼습니다. 노드 리스트에는 숨김 상태가 남습니다.',
      '저장한 자리에 증기터빈과 연결선을 다시 표시했습니다.',
      '시트에서 증기터빈 배치를 삭제했습니다. 노드 리스트에는 원본이 남습니다.',
      '노드 리스트의 증기터빈을 눌러 다시 배치했습니다.',
      '메인에서 증기터빈을 즐겨찾기에 추가했습니다.',
      '고정만 취소했습니다. 배치는 유지됩니다.',
      '다시 배치한 작업을 취소했습니다. 증기터빈은 미배치 상태입니다.',
      '배치 삭제를 취소해 증기터빈과 연결선, 선택이 돌아왔습니다.',
      '다시 표시를 취소해 증기터빈이 숨김 상태로 돌아갔습니다.',
      '첫 숨김까지 취소했습니다. 원본과 다른 창의 이력에는 변화가 없습니다.'
    ][step];
    if (scene==='readers') return [
      '', '문서 창 1에서 ‘출력 상한’ 본문을 수정했습니다.',
      '같은 문서를 새로 연 창 2에서 별을 껐습니다. 창 1의 본문 수정과 창 2의 해제는 별개입니다.',
      '창 1에서 취소하니 추가한 문장만 사라졌습니다. 창 2에서 끈 별은 꺼져 있습니다.',
      '창 2에서 취소해 ‘출력 상한’의 별을 복원했습니다.',
      '메인에서 증기터빈을 고정해도 두 문서 창의 다시 실행은 유지됩니다.',
      '창 2에서 ‘출력 상한’의 별을 다시 껐습니다. 메인에서 추가한 증기터빈은 남습니다.',
      '창 1에서 문장을 다시 추가했습니다. 같은 내용을 읽어도 창별 취소 순서는 독립적입니다.'
    ][step];
    if (scene==='tabs') return [
      '', '탭 1에서 두 설비를 옮겼습니다.', '메인의 작업 이력은 두 탭이 함께 씁니다. 취소할 대상은 탭 1의 이동입니다.',
      '탭 1의 세 좌표가 돌아왔습니다. 어느 탭을 보여 줄지는 시험 동작입니다.', '탭 1에 같은 이동을 다시 적용했습니다.'
    ][step];
    if (scene === 'closed' || scene === 'lost') return [
      '', '먼저 증기터빈을 고정했습니다. 이 기록은 묶음 이동보다 한 단계 앞입니다.',
      '묶음 이동 한 번에 두 설비와 밀린 증기의 좌표가 바뀝니다.',
      scene === 'closed' ? '탭 2가 남았습니다. 위 선택지로 탭 1의 이동을 취소하고, 이전 고정이 유지되는지 보세요.' :
        'o가 삭제됐고 동명 o2가 생겼습니다. 위 선택지로 취소한 뒤 탭 1의 세 좌표를 확인하세요.',
      owner().note
    ][step];
    if (scene === 'branch') return [
      '', '오른쪽 드래그 한 번으로 화면만 옮겼습니다. 방문은 0단계입니다.',
      '일반 휠 세 번으로 그래프를 100%에서 130%로 확대했습니다. Ctrl+휠은 앱 배율만 바꿉니다.',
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
    if (index > 1 && config().steps[index]!=='고정' && config().steps[index]!=='메인 고정' && config().steps[index]!=='새 고정') s.status='';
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
    const badge = id => tab().hidden.includes(id) ? '숨김' : tab().removed.includes(id) ? '미배치' : '';
    const row = (id, pin = true) =>
      `<div class="rg-lib-row ${tab().pick.includes(id) ? 'is-active' : ''}">
        <button class="rg-lib-item" data-item="${id}" title="${name(id)}" ${invalid(id) ? 'disabled' : ''}>
          ${art(id)}<span class="rg-railword">${name(id)}${invalid(id) ? ' · '+invalid(id) : ''}${badge(id) ? '<small>'+badge(id)+'</small>' : ''}</span>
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
    $('#rg-vertices').innerHTML = Object.entries(nodes).filter(([id])=>visible(id)).map(([id,node]) => {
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
      if (!visible(a) || !visible(b)) continue;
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
    const win=s.detail;
    $('#readers').innerHTML=s.readers.map(w=>`<button data-reader="${w.id}" aria-pressed="${w===win}" title="세부 문서 윈도우 ${w.id} · ${name(w.doc)}">${icon('page')}창 ${w.id} · ${name(w.doc)}</button>`).join('');
    $('#detail-label').textContent=s.readers.length ? '새 문서 창' : '세부 문서 열기 · 출력 상한';
    $('#detail').hidden=!win;
    if (!win) return;
    const id=win.doc;
    $('#document-title').innerHTML = icon('page') + name(id);
    const pinned = s.pins.includes(id);
    $('#pin-doc').setAttribute('aria-pressed',pinned);
    $('#pin-doc span').textContent = pinned ? '고정 해제' : '고정';
    $('#pin-doc').disabled = !!invalid(id);
    const editing=win.editing && !invalid(id);
    const toggle=$('#edit-doc');
    toggle.innerHTML=icon(editing?'book':'pencil');
    toggle.title=(editing?'열람':'편집')+' · Ctrl+E';
    toggle.setAttribute('aria-label',toggle.title);
    toggle.setAttribute('aria-pressed',editing);
    toggle.disabled=$('[data-act="sample-md"]').disabled=!!invalid(id);
    $('#editor-mode').textContent=`문서 창 ${win.id} · ${editing?'편집':'열람'} · Ctrl+E`;
    $('#paper').innerHTML = `<article class="rg-essay">
      <h3>${claims[id] ? '명제 원문' : '노드 설명'}</h3>
      <p>${invalid(id) || (claims[id] ? body(id) : nodes[id][5])}</p>
      ${id === 'c' ? `<div class="finding">
        <b>${report() === '위반 1건' ? 'Z3 · 반례' : report()}</b>
        <strong>${proof()}</strong>
        ${report()==='위반 1건' ? '<p>각 1대 · 기본 100 kW에 30%를 더한 출력이 석유 발전기 120 kW에 5 kW를 더한 상한을 넘습니다.</p>' : ''}
      </div>` : ''}
      <h3 class="body-title">${id==='c' ? '석유 발전기로 전환할 이유를 남긴다' : '설계 의도'}</h3>
      <p id="md-body" aria-label="Markdown 본문" spellcheck="false" ${editing?'role="textbox" aria-multiline="true" contenteditable="plaintext-only"':''}></p>
    </article>`;
    const paragraphEl=$('#md-body');
    const text=invalid(id) || paragraph(id);
    if (editing) paragraphEl.textContent=text;
    else {
      // The preview accepts plain text and bold Markdown only. Never insert edited HTML.
      text.split(/(\*\*[^*\n]+\*\*)/g).forEach(part=>{
        if (part.length>=5 && part.startsWith('**') && part.endsWith('**')) {
          const bold=document.createElement('strong');
          bold.textContent=part.slice(2,-2);
          paragraphEl.append(bold);
        } else paragraphEl.append(part);
      });
    }
    $('#paper').scrollTop=win.scroll;
  }

  function focusEditor() {
    const field=$('#md-body[contenteditable]');
    if (!field) return focusApp();
    field.focus({preventScroll:true});
    const range=document.createRange(), selection=getSelection();
    range.selectNodeContents(field);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    $('#paper').scrollTop=$('#paper').scrollHeight;
  }
  $('#paper').addEventListener('input', event=>{
    if (event.target.id!=='md-body' || !s.detail?.editing) return;
    stop();
    editBody(event.target.innerText.replace(/\r/g,''));
    updateProof();
    $('#instruction').textContent=active()+' · Markdown 본문을 편집합니다. 이 창에서만 수정 이력이 쌓입니다.';
  });
  $('#paper').addEventListener('focusout', event=>{
    if (event.target.id==='md-body' && s.detail) s.detail.batch=null;
  });
  $('#paper').addEventListener('beforeinput', event=>{
    if (!s.detail || event.target.id!=='md-body' || !['historyUndo','historyRedo'].includes(event.inputType)) return;
    event.preventDefault();
    apply(event.inputType==='historyRedo'?'redo':'undo');
  });

  function updateProof() {
    const windows=[s.main,...s.readers];
    for (const redo of [false,true]) {
      for (const button of $$('[data-act="'+(redo?'redo':'undo')+'"]')) {
        const win=button.closest('#detail') ? s.detail : s.main;
        const entries=win ? from(redo,win) : [];
        button.disabled=!!s.pending || !entries.length || !!drag;
        button.title=verb(redo)+' · '+title(entries.at(-1))+' · '+(redo?'Ctrl+Y / Ctrl+Shift+Z':'Ctrl+Z');
      }
    }
    $('#status').textContent=s.status || s.main.note || '오른쪽 드래그로 화면 이동 · 휠로 확대/축소';
    $('#target').innerHTML=s.target ? `<button data-act="go">위치 보기 ${icon('right')}</button>` : '';
    $('#pin-readout').innerHTML=`<span class="${s.pins.includes('c')?'pinned':''}">${s.pins.includes('c')?'★':'☆'}</span> 출력 상한 · ${s.pins.includes('c')?'고정됨':'고정 안 됨'}`;
    $('#history').innerHTML=windows.map(win=>{
      const next=redo=>from(redo,win).at(-1);
      const nameOf=redo=>title(next(redo));
      return `<div class="log" data-log="${win.id||'main'}" aria-current="${owner()===win}">
        <b>${win===s.main?'메인 윈도우':'문서 창 '+win.id}　${win.past.length}/256</b>
        <span>${icon('undo')} 취소　<strong>${nameOf(false)}</strong></span>
        <span>${icon('redo')} 다시 실행 ${win.future.length}　<strong>${nameOf(true)}</strong></span></div>`;
    }).join('');
    if (!s.readers.length) $('#history').insertAdjacentHTML('beforeend','<div class="log inactive">세부 문서 윈도우　열기 전</div>');
    const p = s.tabs[1].points;
    $('#coordinates').innerHTML = `<span>탭 1${s.tabs[1].open ? '' : ' (닫힘)'} · X 좌표　${['t','o','s'].map(id =>
      `${name(id)} <strong data-x="${id}">${Math.round(p[id].x)}</strong>`).join('　')}</span>
      <span>원본　<strong>${sourceNames[s.source]}</strong></span><span>최근 방문　<strong>${s.recent.length}건</strong></span>`;
  }
  function render(noteText) {
    if (noteText) review(noteText);
    $('#active-tab').textContent = ' · 탭 '+s.active;
    $('[data-act="main"]').setAttribute('aria-pressed', !s.detail);
    $('#tabs').innerHTML = Object.values(s.tabs).filter(page => page.open).map(page =>
      `<button data-tab="${page.id}" aria-pressed="${s.active===page.id}">탭 ${page.id}</button>`).join('') +
      `<button data-act="close-tab" aria-label="현재 탭 닫기" title="현재 탭 닫기" ${s.tabs[3-s.active].open ? '' : 'disabled'}>${icon('close')}</button>`;
    $('#issue').textContent = report();
    $('#rg-context').innerHTML = '<span class="rg-scope">첨부</span>' + s.attached.map(id =>
      `<button class="rg-ctx" data-remove="${id}" title="${name(id)} 첨부 해제">${name(id)}${invalid(id) || ''}${icon('close')}</button>`).join('');
    $('[data-act="move"]').disabled = !!invalid('o') || !visible('t') || !visible('o');
    $('[data-act="conceal"]').disabled=$('[data-act="unplace"]').disabled=!tab().pick.length;
    $('[data-act="reveal"]').disabled=!tab().hidden.some(id=>!invalid(id));
    $('#main-window').inert = !!s.detail || !!s.pending;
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
    if (invalid(id) || !visible(id)) return;
    page.pick = add ? (page.pick.includes(id) ? page.pick.filter(key=>key!==id) : [...page.pick,id]) : [id];
    page.mark = '';
  }
  function highlight(id) {
    const page = tab(), [,a,b] = claims[id];
    if (![a,b].includes(page.pick.at(-1))) page.pick=[a,b].filter(key=>visible(key) && !invalid(key)).slice(0,1);
    page.mark = page.mark === id ? '' : id;
  }
  function limitDemo() {
    start();
    for (let i=0;i<257;i++) camera({x:i%2===0?24:0,y:0,z:1});
    review('257번의 개별 화면 이동 중 첫 단계만 빠졌습니다. 취소할 수 있는 단계는 256개입니다.');
  }
  function apply(act, data = {}, event = {}) {
    const typing=document.activeElement?.id==='md-body';
    if (s.pending) resolve(act);
    else if (data.reader) selectWindow(s.readers.find(win=>win.id===+data.reader));
    else if (data.tab) showMain(+data.tab);
    else if (data.pane) s.pane=data.pane;
    else if (data.pin) togglePins([data.pin]);
    else if (data.remove) attach([data.remove],true);
    else if (data.folder) {
      const key=data.folder;
      if (s.folded.has(key)) s.folded.delete(key); else s.folded.add(key);
    } else if (data.item) {
      if (nodes[data.item] && s.pane !== 'recent') {
        if (!visible(data.item)) layoutChange(tab().hidden.includes(data.item)?'reveal':'place',[data.item]);
        else selectItem(data.item,event.shiftKey);
      }
      else openDoc(data.item);
    } else if (data.claim) highlight(data.claim);
    else if (data.doc) openDoc(data.doc);
    else if (data.node) selectItem(data.node,event.shiftKey);
    else switch (act) {
      case 'undo': case 'redo': travel(act==='redo'); break;
      case 'go': if (s.target) go(s.target); break;
      case 'main': showMain(); break;
      case 'detail': openDoc('c'); break;
      case 'close-doc': closeDoc(); break;
      case 'pin-doc': togglePins([s.detail.doc]); break;
      case 'edit-doc': s.detail.editing=!s.detail.editing; break;
      case 'sample-md': editSample(); break;
      case 'conceal': case 'unplace': layoutChange(act,tab().pick); break;
      case 'reveal': layoutChange(act,tab().hidden.filter(id=>!invalid(id))); break;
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
      if (['closed','lost'].includes(scene) && step === config().ready && act === 'undo') step++;
      review(owner().note || note());
    } else if (['skip','reopen','restore','cancel'].includes(act)) review(owner().note);
    else if (act!=='limit') $('#instruction').textContent=(s.detail ? active()+' · '+name(s.detail.doc) : '메인 윈도우 · '+active())+'　다음 실행 취소 · '+title(from(false).at(-1));
    render();
    if (s.detail?.editing && !s.pending && (act==='edit-doc' || typing)) focusEditor();
    else if (act !== 'sample') focusApp();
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
    if (act==='app-reset') return setAppScale(100);
    if (act==='prev' || act==='next') return seek(step+(act==='next'?1:-1));
    if (data.step !== undefined) return seek(+data.step);
    if (data.option !== undefined || act === 'replay') {
      if (data.option !== undefined) option=+data.option;
      return seek(config().ready+1);
    }
    if (s.pending && act==='dismiss') return apply('cancel');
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
    if (event.target.closest('input,textarea,select')) {
      stop();
      return;
    }
    if (s.detail && !s.pending && $('#help').hidden && event.ctrlKey && key==='e' && !invalid(s.detail.doc)) {
      event.preventDefault();
      stop();
      return apply('edit-doc');
    }
    if (!s.detail && !drag && !s.pending && $('#help').hidden && ['delete','backspace'].includes(key) && tab().pick.length) {
      event.preventDefault();
      stop();
      return apply('unplace');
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
  function setAppScale(n) {
    const percent = Math.max(50,Math.min(200,Math.round(n)));
    appScale = percent/100;
    $('.desk').style.zoom = appScale;
    $('[data-act="app-reset"]').textContent = '앱 '+percent+'%';
    draw();
  }
  window.addEventListener('wheel',event=>{
    if (!event.ctrlKey || !event.deltaY || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.metaKey && !event.altKey && !event.shiftKey && !drag)
      setAppScale(appScale*100 + (event.deltaY<0 ? 10 : -10));
  }, {capture:true,passive:false});
  board.addEventListener('wheel', event => {
    event.preventDefault();
    if (!event.deltaY || drag || s.pending || s.detail) return;
    stop();
    const rect = board.getBoundingClientRect(), ratio=scale()*appScale;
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
    tab().points = drag.motion.result(snap ? advance.preview(grid(x),grid(y)) : map);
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
      tab().camera={x:drag.camera.x+dx/(scale()*appScale),y:drag.camera.y+dy/(scale()*appScale),z:drag.camera.z};
      return draw();
    }
    drag.motion.advance((dx-drag.dx)/(scale()*drag.camera.z*appScale),(dy-drag.dy)/(scale()*drag.camera.z*appScale));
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
