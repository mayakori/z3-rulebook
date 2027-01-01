// Read-only snapshot of docs/examples/발전 설비 예시 at 4e6ba2a, usable over file://.
// Blocks are keyed by the original Markdown line, including the front matter.
const docs = {
  "b": {"name": "강화 효과", "kind": "관계명제", "file": "명제/강화 효과.md", "text": "출력 강화를 적용하면 증기터빈의 기본 출력이 30% 증가한다.", "nodes": ["u", "t"], "label": "강화 +30%", "blocks": {"12": "## 설계 의도", "13": "부지가 좁을 때 이미 지은 증기터빈에 더 투자할 수 있게 한다."}},
  "d": {"name": "석유 공급 조건", "kind": "관계명제", "file": "명제/석유 공급 조건.md", "text": "석유 발전기를 가동하려면 석유가 초당 5 L 이상 공급되어야 한다.", "nodes": ["f", "o"], "label": "5 L/s 이상", "blocks": {"12": "연료를 안정적으로 공급할 수 있을 때 높은 출력을 얻도록 한다."}},
  "def-o": {"name": "석유 발전기 정의", "kind": "정의명제", "file": "명제/석유 발전기 정의.md", "text": "석유를 태워 전력을 생산하는 설비다.", "nodes": ["o"], "blocks": {"11": "석유를 태워 전력을 생산하는 설비다."}},
  "def-f": {"name": "석유 정의", "kind": "정의명제", "file": "명제/석유 정의.md", "text": "석유 발전기에 공급하는 액체 연료다.", "nodes": ["f"], "blocks": {"11": "석유 발전기에 공급하는 액체 연료다."}},
  "m": {"name": "증기 공급 조건", "kind": "관계명제", "file": "명제/증기 공급 조건.md", "text": "증기터빈을 가동하려면 증기가 초당 10 kg 이상 공급되어야 한다.", "nodes": ["s", "t"], "label": "10 kg/s 이상", "blocks": {"12": "증기가 부족할 때는 터빈을 추가해도 전력 생산량이 늘지 않도록 한다."}},
  "def-s": {"name": "증기 정의", "kind": "정의명제", "file": "명제/증기 정의.md", "text": "증기터빈을 움직이는 고온의 기체다.", "nodes": ["s"], "blocks": {"11": "증기터빈을 움직이는 고온의 기체다."}},
  "def-t": {"name": "증기터빈 정의", "kind": "정의명제", "file": "명제/증기터빈 정의.md", "text": "팽창하는 증기로 회전축을 돌려 발전기를 구동하는 설비다.", "nodes": ["t"], "blocks": {"11": "팽창하는 증기로 회전축을 돌려 발전기를 구동하는 설비다."}},
  "def-u": {"name": "출력 강화 정의", "kind": "정의명제", "file": "명제/출력 강화 정의.md", "text": "설비를 더 짓지 않고 터빈의 기본 출력을 높이는 업그레이드다.", "nodes": ["u"], "blocks": {"11": "설비를 더 짓지 않고 터빈의 기본 출력을 높이는 업그레이드다."}},
  "c": {"name": "출력 상한", "kind": "관계명제", "file": "명제/출력 상한.md", "text": "같은 수의 설비를 가동할 때 증기터빈의 총출력은 석유 발전기의 총출력보다 대당 최대 5 kW까지 높을 수 있다.", "nodes": ["t", "o"], "label": "대당 +5 kW 이내", "notes": ["simulation", "supply"], "blocks": {"13": "## 석유 발전기로 전환할 이유를 남긴다", "15": "발전 부지가 부족할 때도 **석유 공급망에 투자할 이유**가 있어야 한다. 기존 터빈을 강화하는 것만으로 더 큰 출력을 얻으면 전환할 동기가 사라진다.", "17": "### 경계 사례", "19": "석유 발전기가 대당 120 kW를 낼 때 증기터빈은 125 kW까지 허용한다. 125 kW는 상한과 같아 조건을 충족하고, 130 kW는 상한을 5 kW 초과한다.", "21": "![증기터빈의 회전축과 날개](../자료/증기터빈.jpg)", "23": "사진 · MAN SE · CC BY 3.0 · https://commons.wikimedia.org/wiki/File:SteamTurbine.jpg · https://creativecommons.org/licenses/by/3.0/"}},
  "o": {"name": "석유 발전기", "kind": "노드", "file": "요소/석유 발전기.md", "category": "설비", "value": "120 kW", "art": "refinery", "blocks": {"9": "## 설명", "11": "연료 공급 조건을 충족하면 한 대에서 전력을 생산합니다. 같은 수의 증기터빈과 총출력을 비교할 때 기준이 되는 설비입니다."}},
  "f": {"name": "석유", "kind": "노드", "file": "요소/석유.md", "category": "자원", "value": "8 L/s", "art": "barrel", "blocks": {"9": "## 설명", "11": "석유 발전기에 공급하는 액체 연료입니다. 표시값은 1초 동안 발전기에 들어가는 석유의 부피입니다."}},
  "s": {"name": "증기", "kind": "노드", "file": "요소/증기.md", "category": "자원", "value": "12 kg/s", "art": "vapor", "blocks": {"9": "## 설명", "11": "증기터빈에 열에너지를 전달하는 기체입니다. 표시값은 터빈에 1초 동안 공급되는 증기의 질량입니다."}},
  "t": {"name": "증기터빈", "kind": "노드", "file": "요소/증기터빈.md", "category": "설비", "value": "130 kW", "art": "turbine", "blocks": {"9": "## 설명", "11": "증기를 공급받아 전기를 생산합니다. 기본 출력은 100 kW이고, 노드에 표시한 값은 출력 강화를 적용한 뒤의 전력입니다."}},
  "u": {"name": "출력 강화", "kind": "노드", "file": "요소/출력 강화.md", "category": "강화", "value": "+30%", "art": "up", "blocks": {"9": "## 설명", "11": "설비를 추가로 짓지 않고 증기터빈의 출력을 높입니다. 강화율은 터빈 한 대의 기본 출력에 적용합니다."}},
  "simulation": {"name": "강화율별 시뮬레이션", "kind": "세부문서", "file": "자료/강화율별 시뮬레이션.md", "blocks": {"7": "| 강화율 | 증기터빈 | 석유 발전기 |", "8": "| --- | --- | --- |", "9": "| 0% | 100 kW | 120 kW |", "10": "| 20% | 120 kW | 120 kW |", "11": "| 30% | 130 kW | 120 kW |", "13": "이 폴더의 판정과 수치는 **화면 확인용 모의 자료**다."}},
  "supply": {"name": "석유 공급망 설계", "kind": "세부문서", "file": "자료/석유 공급망 설계.md", "blocks": {"7": "석유를 확보하고 발전소까지 운송하는 비용을 감수할 만큼의 이점이 필요하다.", "9": "기존 증기터빈을 강화해 얻는 이점은 대당 5 kW까지 허용한다. 이 차이가 더 커지면 새 공급망을 구축할 이유가 줄어든다. 예를 들어 두 설비를 각각 3대씩 가동할 때 허용하는 총출력 차이는 최대 15 kW다."}},
};

// Extra fixtures for the overflow scene only. They are not part of the project folder.
const trialNotes = {
  baseline: ["기본 출력 계산", "강화하기 전 증기터빈의 출력은 대당 **100 kW**다."],
  threshold: ["경계값 검토", "석유 발전기 한 대의 출력은 120 kW다. 허용 차이를 더한 **125 kW**까지는 규칙을 충족한다."],
  fleet: ["설비 대수별 출력 차이", "세 대씩 가동한다면 허용 차이는 15 kW다. 강화한 증기터빈은 390 kW, 석유 발전기는 360 kW를 낸다."],
  inputs: ["연료 공급 조건", "이 사례에서는 대당 증기 12 kg/s와 석유 8 L/s를 공급한다."],
  upgrade: ["강화 전후 비교", "기본 100 kW에서 30%를 강화하면 130 kW다. 상한을 5 kW 넘는다.", "계산에 쓴 명제　[강화 효과](../명제/강화%20효과.md)"],
};
for (const [id, [name, text, link]] of Object.entries(trialNotes)) {
  docs[id] = {name, kind:"세부문서", file:`시연/${name}.md`, blocks:{7:`## ${name}`,9:text,...(link ? {11:link} : {})}};
}

// The example report already contains the counterexample and its scope.
const run = "2c0e6991-1d72-417f-80bf-0fb802f26c89";
const scope = {
  "bounds": "동일한 양의 정수 대수. 대당 증기 12 kg/s, 석유 8 L/s. 기본 100 kW. 정의는 공급·강화 연결을 확인합니다.",
  "context": "발전 설비 · 강화 선택 가능"
};
const issue = {
  "evidence": "각 1대, 기본 100 kW에 30% 강화. 증기터빈 130 kW > 허용 상한 125 kW (석유 발전기 120 kW + 5 kW × 1대).",
  "kind": "violation",
  "message": "증기터빈이 출력 상한을 5 kW 초과합니다.",
  "queryId": "all/counterexample/c",
  "related": [
    "b"
  ],
  "targets": [
    "c"
  ]
};
const queries = {
  "all/consistency": {
    "kind": "consistency",
    "result": "sat",
    "scope": "all"
  },
  "all/counterexample/c": {
    "kind": "counterexample",
    "model": {
      "boost": {
        "label": "적용한 강화율",
        "nodeId": "u",
        "sort": "Int",
        "unit": "%",
        "value": "30"
      },
      "count": {
        "label": "설비별 대수",
        "sort": "Int",
        "unit": "대",
        "value": "1"
      },
      "oil": {
        "label": "석유 발전기 총출력",
        "nodeId": "o",
        "sort": "Int",
        "unit": "kW",
        "value": "120"
      },
      "steam": {
        "label": "증기터빈 총출력",
        "nodeId": "t",
        "sort": "Int",
        "unit": "kW",
        "value": "130"
      },
      "upgraded": {
        "label": "강화 적용",
        "nodeId": "u",
        "sort": "Bool",
        "value": "True"
      }
    },
    "result": "sat",
    "scope": "all",
    "target": "c"
  },
  "all/domain": {
    "kind": "domain",
    "result": "sat",
    "scope": "all"
  },
  "all/feasibility/c": {
    "kind": "feasibility",
    "result": "sat",
    "scope": "all",
    "target": "c"
  }
};
