---
ID: c
종류: 관계명제
이름: 출력 상한
라벨: 출력 ≤
연결노드: [t, o]
명제: 같은 수의 설비를 가동할 때 증기터빈의 총출력은 석유 발전기의 총출력을 넘을 수 없다.
추가문서: [simulation, supply]
Lean모듈: Power
Lean정리: Power.outputCap
---

## 석유 발전기로 전환할 이유를 남긴다

발전 부지가 부족할 때도 **석유 공급망에 투자할 이유**가 있어야 한다. 기존 터빈을 강화하는 것만으로 더 큰 출력을 얻으면 전환할 동기가 사라진다.

### 경계 사례

두 설비가 한 대당 120 kW로 같아지면 이 조건을 충족한다. 항상 낮아야 한다는 조건과는 다르다.

![증기터빈의 회전축과 날개](../자료/증기터빈.jpg)

사진 · MAN SE · CC BY 3.0 · https://commons.wikimedia.org/wiki/File:SteamTurbine.jpg · https://creativecommons.org/licenses/by/3.0/
