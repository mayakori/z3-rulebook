# AI용 Rulegraph 조작 안내 · F14 초안

**설계 검토용**　아래 예시는 목표 인터페이스다. 현재 빌드에는 `gamerules` 제어 CLI가 없으며 [v1 요청 스키마](ai-command.schema.json)에 새 명령이 포함돼 있지 않다. 명령 부재를 확인하면 실행한 것으로 보고하지 않는다.

## 처음 연결할 때

| 알고 싶은 내용 | 확인 방법 |
| --- | --- |
| 앱 없이 전체 사용법 확인 | `gamerules --help` |
| 지원 버전·명령 색인 | `gamerules help --json` |
| 명령 한 개의 입력과 결과·승인·복구 | `gamerules help document.open --json` |
| 설치판을 직접 실행하고 폴더 열기 | `gamerules session.open --mode prod --folder "D:\예시\발전 설비 예시" --id start-01` |
| 외부 제어를 허용한 세션 | `gamerules sessions` |
| 해당 세션의 실제 명령과 현재 상태 | `gamerules commands.list --session $sid`와 `gamerules app.state --session $sid` |
| 문서 ID와 연결 자료 찾기 | `gamerules catalog.search --session $sid --query "출력 상한"`과 `gamerules document.links --session $sid --document c` |

제목만으로 구별할 수 없으면 사용자에게 대상을 확인한다. 현재 창, 첫 항목, 저장 프로필 ID로 대신 실행하지 않는다. 공개 세션이 없더라도 사용자가 지정한 폴더를 직접 열 수 있다. 경로는 예시다. 폴더 열기와 후속 동작을 함께 위임받았다면 아래처럼 한 묶음에 담는다.

### 명령별 도움말 예시

`gamerules help document.read --json`에서 읽을 정보의 예시다. 실제 사용자 데이터는 실행 뒤 승인된 응답에서만 받는다.

```json
{
  "id": "document.read",
  "purpose": "사용자가 위임한 문서의 내용을 AI에게 반환",
  "argsSchema": {
    "type": "object",
    "required": ["documentId", "range"],
    "properties": {
      "documentId": {"type": "string", "minLength": 1},
      "range": {"enum": ["full", "selection"]},
      "includeLinked": {"type": "boolean", "default": false}
    },
    "additionalProperties": false
  },
  "effects": {"opensWindow": false, "returnsContent": true, "writesSource": false},
  "approval": "plan",
  "resultFields": ["documents", "sourceRevision", "nextCursor"],
  "onTargetChanged": "중단하고 읽을 문서와 버전을 재확인",
  "example": {"documentId": "c", "range": "full", "includeLinked": true}
}
```

문서 ID는 검색 결과나 사용자가 지정한 문서에서 얻는다. `selection`은 사용자가 해당 문서에서 선택한 범위를 뜻한다. 선택이 없거나 다른 문서로 바뀌면 전체 읽기로 대체하지 않는다. 응답의 `nextCursor`가 남아 있으면 이미 승인한 버전과 범위 안에서만 이어 읽는다.

## 앱이 닫혀 있는 경우 · 한 번에 위임하기

“발전 설비 예시에서 출력 상한과 연결된 설명을 읽고 두 설비와 해당 문단을 열어 줘.” 이때는 AI가 직접 파일을 읽을 필요가 없다. `gamerules call --stdin`에 아래 계획을 한 줄의 JSON으로 전달한다. 여기서는 읽기 쉽게 나눴다. `v: 2`는 CLI 예시용 가안이다.

```json
{
  "v": 2,
  "requestId": "review-c-01",
  "command": "plan.apply",
  "args": {
    "actions": [
      {"command": "session.open", "args": {"mode": "prod", "folder": "D:\\예시\\발전 설비 예시"}},
      {"command": "document.read", "args": {"documentId": "c", "range": "full", "includeLinked": true}},
      {"command": "node.show", "args": {"ids": ["t", "o"]}},
      {"command": "document.open", "args": {"documentId": "c", "line": 15}}
    ]
  }
}
```

- 설치판이 해당 폴더를 새로 열거나 기존 인스턴스 하나를 확인한다. 후속 동작은 그 실행 ID에서만 수행한다. 개발판으로 시작할 때는 `mode: dev`와 워크트리 식별자를 함께 지정한다. 기존 작업의 권한을 우회하려고 시작 명령을 쓰지 않는다.
- 위 ID와 15행은 [발전 설비 예시](<examples/발전 설비 예시/명제/출력 상한.md>)의 값이다. 낯선 폴더에서 이름이나 줄 번호를 추측하지 않는다. 명령 설명과 허용 범위를 확인하고, 검색 결과 또는 승인 전 앱이 확인한 ID로 작업 대상을 좁힌다.
- 사용자에게 대상 폴더, 읽을 문서, 화면에 표시할 노드, 열 위치와 실행 순서를 한 번에 보여 준다. 승인한 묶음만 실행한다. 거절·만료·권한 부족이면 그 범위를 넓혀 다시 시도하지 않는다.
- 각 단계의 결과를 확인한다. 본문과 연결 문서까지 요청했다면 `c`, `supply`, `simulation`을 확인한다. 응답이 잘렸다면 같은 문서 버전의 다음 페이지까지 읽은 뒤 전체를 읽었다고 보고한다.
- 이 예시에서 본문은 석유 공급망에 투자할 이유를 남기는 것이 목적이라고 설명한다. 연결 문서에는 운송 비용과 강화율별 출력 비교가 있다. 보고서의 130 kW와 120 kW는 판정 근거다. 문서 내용과 보고서를 구분해 답한다.

## 읽기와 화면 변경을 구분하기

| 사용자 요청 | 필요한 동작 | 하지 않을 동작 |
| --- | --- | --- |
| “왜 이 상한을 뒀어?” | 위임한 명제 본문과 연결 설명을 `document.read`로 읽는다. | 요청하지 않은 창을 열거나 노드를 재배치하지 않는다. |
| “해당 위치만 열어 줘.” | 확인한 문서와 줄을 `document.open`으로 표시한다. | 본문 전체를 AI에게 반환하지 않는다. |
| “알아보고 화면에도 보여 줘.” | 두 작업과 실제 대상을 한 계획에 적는다. | 승인받은 목록에 없는 문서를 추가하지 않는다. |

## 예시 · 발전 설비에서 문제가 된 명제 열기

1. 세션 목록에서 사용자가 지목한 발전 설비의 실행 ID를 고른다. 아래 UUID와 상태 번호는 시연용이다. 실제 요청에는 직전 응답에서 읽은 값을 쓴다.

   ```powershell
   $sid = '29bbd17e-43a8-4b20-9ecc-bcf328378203'
   gamerules commands.list --session $sid
   gamerules app.state --session $sid
   gamerules verification.get --session $sid
   ```

2. 보고서의 최신 여부와 문제의 대상 명제를 읽는다. 예시의 보고서는 증기터빈 130 kW, 석유 발전기 120 kW라서 10 kW를 초과한 ‘출력 상한’(`c`)을 가리킨다. 조회 명령이 성공해도 검증 결과는 위반일 수 있다. 재검증 필요·미판정은 그대로 알린다.
3. 수치만 요청했다면 여기서 답한다. 설계 의도를 묻는다면 이미 읽을 수 있는 원본이나 위임받은 `document.read`로 근거를 찾는다. 문단을 보여 달라는 요청이라면 해당 위치를 확인한다. 아래 예시는 ‘석유 공급망에 투자할 이유’가 15행에 있을 때다. 위치를 특정할 수 없으면 열지 않는다.
4. `document.open`이 허용되고 실행 가능한지 확인한다. 아래는 열기만 요청한 단일 동작이다. 예시의 상태 번호는 17이다. 앞선 묶음으로 이미 열었다면 다음 명령을 반복하지 않는다.

   ```powershell
   gamerules document.open --session $sid --id open-c-01 --if-revision 17 --document c --line 15
   ```

   적용 후 응답 예시의 `result` 부분이다. 명제 ID, 창 ID, 강조한 줄과 실제 적용 여부를 확인한다.

   ```json
   {"applied":true,"documentId":"c","windowId":"reader-01","line":15,"highlighted":true}
   ```

5. 요청한 위치를 확인했다면 “발전 설비의 ‘출력 상한’ 상세 창에서 설계 의도 15행을 열었습니다”라고 알린다. 사용자가 요청하지 않은 노드 선택·배치·파일 변경은 하지 않는다.

## 인스턴스 선택

**기존 작업에 보내는 모든 명령에 전체 실행 ID를 지정한다.** [목업 ④](<mockups/F14 · AI 앱 제어 CLI와 사용 안내.html#instances>)에서는 같은 폴더를 연 두 개발판이 모두 ‘발전 설비’라는 제목과 명제 ID `c`를 쓴다. B가 맨 앞에 있어도 A를 지정한 요청은 A에서만 처리한다.

| 공개 세션 예시 | 모드 | 작업명 | 전체 `sessionId` |
| --- | --- | --- | --- |
| A · 워크트리 1 | dev | 발전 설비 | `29bbd17e-43a8-4b20-9ecc-bcf328378203` |
| B · 워크트리 2 | dev | 발전 설비 | `f085daa9-abf9-44b1-a5dd-58c8ce4d6bed` |

1. `gamerules sessions`에서 사용자가 지목한 작업을 찾는다. 이름이 겹치면 사용자가 앱의 외부 제어 화면에서 실행 ID를 대조할 수 있게 안내한다. A·B와 짧은 표기는 설명용이다.
2. A의 전체 ID로 `commands.list`와 `app.state`를 조회한다. 응답의 실행 ID, 현재 폴더 토큰, 상태 번호와 창 목록을 확인한다. 같은 문서를 여러 번 열었으면 기존 창을 이동하거나 닫을 때 해당 `windowId`까지 지정한다.
3. 승인, 실행, 본문 페이지 이어 읽기, 결과 조회까지 같은 실행 ID를 유지한다. 응답의 실행 ID나 요청 ID가 다르면 결과를 쓰지 않는다. 다른 창이 맨 앞으로 와도 대상을 바꾸지 않는다.
4. 대상이 종료되거나 다시 실행되면 중단한다. 새 실행 ID와 권한을 확인하고 새 요청으로 승인받는다. 폴더가 바뀌거나 창이 사라졌을 때도 다른 대상으로 재시도하지 않는다.

아래는 A의 시트에 두 노드를 표시한 뒤 명제 상세 창을 여는 예시다. `project`와 `ifRevision`은 A에서 조회한 값이다. `main`은 A 안에서만 해석한다.

```json
{
  "v": 2,
  "sessionId": "29bbd17e-43a8-4b20-9ecc-bcf328378203",
  "project": "folder-a-17",
  "windowId": "main",
  "requestId": "compare-01",
  "ifRevision": 17,
  "command": "plan.apply",
  "args": {"actions": [
    {"command": "node.show", "args": {"ids": ["t", "o"]}},
    {"command": "document.open", "args": {"documentId": "c", "line": 15}}
  ]}
}
```

A와 B에서 각각 `compare-01`을 사용해도 결과는 분리된다. A가 응답을 놓치면 아래처럼 A에서만 원래 요청을 조회한다. 바깥 요청 ID는 조회 자체의 ID이며 안쪽 응답의 요청 ID가 `compare-01`이다. 두 실행 ID는 모두 A와 일치해야 한다.

```powershell
$sid = '29bbd17e-43a8-4b20-9ecc-bcf328378203'
gamerules request.get --session $sid --target compare-01
```

## 응답이 끊겼을 때

```powershell
gamerules request.get --session $sid --target open-c-01
```

| 결과 | 다음 행동 |
| --- | --- |
| `pendingApproval` 또는 `running` | 원래 요청을 기다린다. 재실행하지 않는다. |
| `completed` | 조회의 종료 코드와 원래 요청의 `exitCode`를 구분하고 원래 응답을 확인한다. |
| `STALE_STATE` · `TARGET_CHANGED` | 현재 상태와 명제, 구절을 다시 대조한다. 이전 줄 번호에 강제로 이동하지 않는다. |
| `DENIED` · `APPROVAL_EXPIRED` | 중단한다. 스스로 권한을 올리거나 승인을 대신하지 않는다. |
| `REQUEST_NOT_FOUND` · `SESSION_UNAVAILABLE` · `APPLY_UNCONFIRMED` | 완료 여부를 확인할 수 없다고 알린다. 다른 세션이나 새 요청 ID로 작업을 반복하지 않는다. |

전체 설계는 [F14](F14.md), 기존 요청 수명은 [Q27](ai-cli.md#q27--cli-재연결과-오류-응답)을 따른다.
