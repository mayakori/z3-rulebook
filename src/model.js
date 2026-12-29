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
export {
  items,
  relations,
  documents,
  ids,
  has,
  name,
  value,
  definitions,
  statements,
  rule,
  subjects,
  linked,
  other,
  art,
};
