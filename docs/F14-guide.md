# AI용 Rulegraph 조작 안내 · F14

게임 데이터를 만들거나 변환·수정할 때는 [AI용 데이터 작성 안내](ai-data-guide.md)를 먼저 읽는다. 앱을 실행하지 않아도 `gamerules help data --json`이 같은 원문을 `markdown`에 반환한다. `gamerules --help`와 `commands.list`의 `dataGuide.command`에서도 조회 방법을 확인할 수 있다. 아래에서는 그 데이터를 CLI로 읽고 편집하는 절차를 다룬다.

**Windows CLI v2 · 사용 안내**　설치판과 개발판은 동일한 실행 ID 형식을 쓴다. 실행 파일이나 명령이 없을 때 실제로 적용했다고 답하지 않는다. [F14 설계](F14.md) · [시연](<mockups/F14 · AI 앱 제어 CLI와 사용 안내.html#edit>) · [기존 v1](ai-cli.md) · [v1 요청 스키마](ai-command.schema.json)

**CLI 요청은 승인 없이 바로 실행한다.** 최초 연결, 원본 변경, 삭제, 복구에도 별도 사용자 입력이 없다. 묶음과 미리보기는 AI가 순서를 관리하고 버전을 대조하는 수단이다.


## 바로 사용하기

프로젝트 루트의 PowerShell에서 빌드하고 명령을 확인한다. 아래 예시는 이미 실행 중인 앱의 공개 정보만 조회한다.

```powershell
.\src-tauri\build-barebone.cmd
$cli = (Resolve-Path .\.harness\gamerules.exe).Path
& $cli --help
& $cli sessions
& $cli help document.open --json
```

직접 시작하려면 `& $cli session.open --mode prod --folder $folder --id ([guid]::NewGuid().ToString())`로 **새 설치판**을 연다. `$folder`는 실제 데이터 폴더의 절대 경로다. 일반 폴더 열기처럼 형식이 맞는 새 문서의 빈 ID가 자동 등록될 수 있다. 개발판은 `--mode dev --worktree $tree`로 빌드한 프로젝트나 등록된 로컬 워크트리를 지정한다. CLI와 함께 생성한 `Rulegraph-Barebone.exe`를 같은 폴더에 둔다.

아래 예시에서 `$sid`는 사용자가 가리킨 앱의 **도움말 → 실행 ID** 또는 기동 응답으로 확인한다. 다른 창이 같은 폴더를 열어도 이 값을 바꾸지 않는다. `$sid`를 실제 값으로 정한 뒤 다음을 실행하면 A의 ‘출력 상한’ 상세 창만 열린다.

```powershell
$state = & $cli app.state --session $sid | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$state.result.project) { throw '실행 대상 확인 필요' }
& $cli document.open --session $sid --project $state.result.project --if-revision $state.revision --id ([guid]::NewGuid().ToString()) --document c --line 15
```

`--id`는 제어 요청의 중복 방지 키다. `data.get / selection.set / node.hide / node.move / claim.highlight`의 대상 `args.id`는 인자 방식에서 `--node`로 넣는다. 일반 JSON은 `call --stdin`으로 UTF-8 한 줄을 전달한다. 다음 절의 `gamerules`는 위의 `& $cli`로 실행할 수 있다. 오류는 stdout JSON의 `error.code` 또는 묶음의 `result.steps`와 프로세스 종료 코드를 함께 확인한다.

## 처음 연결할 때

1. 앱 없이 `gamerules --help`와 `gamerules help --json`을 읽는다. 지원 버전과 동사를 확인한다. `gamerules help document.read --json`처럼 한 명령의 필수 인자, 허용 범위, 영향, 완료 근거와 실패 처리까지 확인한다.
2. `gamerules sessions`에서 연결 가능한 실행을 찾는다. [인스턴스 선택](#인스턴스-선택) 후 `commands.list`와 `app.state`로 지원 여부와 현재 상태를 대조한다. 새 실행은 [앱 직접 시작](#앱-직접-시작)을 따른다.
3. 필요한 명령을 호출한다. 연속 작업은 순서와 대상을 `plan.apply`에 묶어 바로 실행한다. 읽은 자료에 따라 내용이 달라지면 AI가 `plan.step`으로 다음 값을 제출한다. 앱 화면의 확인이나 CLI의 대화형 입력을 기다리지 않는다.
4. 응답의 전체 실행 ID·요청 ID·대상 버전과 실제 결과를 확인한다. 전달·저장·표시·검증을 구분한다. 연결을 잃으면 먼저 [원래 접수 건](#응답이-끊겼을-때)을 확인한다.

### 명령별 도움말 예시

`gamerules help document.read --json`은 `argsSchema`, 실행 구분, 필요 권한과 부작용, 확인할 결과, 입력 예시를 반환한다. `example`의 가상 ID는 실제 값으로 바꾼다. 앱이 없는 상태에서도 사용할 수 있다.

```json
{"v":2,"sessionId":"29bbd17e-43a8-4b20-9ecc-bcf328378203","requestId":"read-01",
 "command":"document.read","args":{"documentId":"c","range":"full","includeLinked":true}}
```

`full`은 `documents`에 각 문서의 `documentId / documentVersion / content / source`를 반환한다. `content`는 본문이고 `source`는 헤더를 포함한 원본이다. `includeLinked`는 직접 연결된 세부 문서를 포함한다. `data.get`의 `document.notes`에서 대상 ID를 찾아 해당 세부 문서의 ID와 버전으로 본문을 수정한다. 소유자 ID로 기존 본문 행을 열면 원래 본문이 어느 파일로 옮겨졌는지 확인할 수 있을 때만 [분리 저장](F16.md#분리-저장과-이전-자료) 전의 행 번호를 기준으로 현재 본문 위치를 찾는다. `selection`은 단독 호출에서 `windowId`에 해당 상세 창을 지정한다. 현재 문서 버전의 선택 구간만 반환하며 선택이 사라졌으면 중단한다. `commands.list`와 `app.state`로 실제 상태를 확인한다.

## 인스턴스 선택

[목업 ④](<mockups/F14 · AI 앱 제어 CLI와 사용 안내.html#instances>)의 A와 B는 같은 ‘발전 설비’ 폴더와 문서 `c`를 쓴다. 설치판도 같은 폴더를 중복해서 열 수 있다. 아래 ID는 시연용이다.

| 작업 | 실행 환경 예 | 전체 `sessionId` |
| --- | --- | --- |
| A | 설치판 또는 워크트리 1 | `29bbd17e-43a8-4b20-9ecc-bcf328378203` |
| B | 설치판 또는 워크트리 2 | `f085daa9-abf9-44b1-a5dd-58c8ce4d6bed` |

요청한 창의 실행 ID와 목록을 대조한다. 한 건이어도 전체 ID로 연결한다. 현재 창, 마지막 사용, 프로필, 워크트리, 포트, 경로, A·B나 짧은 ID만으로 실행하지 않는다. 실행 목록이 비었다고 앱이 꺼졌다고 판단하지 않는다. 입력한 실행 ID가 사라졌으면 멈춘다.

```powershell
$sid = '29bbd17e-43a8-4b20-9ecc-bcf328378203'
gamerules commands.list --session $sid
gamerules app.state --session $sid
gamerules window.get --session $sid --window main
gamerules sheet.get --session $sid --window main --sheet main
gamerules verification.get --session $sid
gamerules catalog.search --session $sid --query "출력 상한"
gamerules document.links --session $sid --document c
```

실제 출력에서 얻은 값만 다음 호출에 사용한다. 조회 예시의 `app.state` 일부다.

```json
{
  "v":2,"sessionId":"29bbd17e-43a8-4b20-9ecc-bcf328378203",
  "requestId":"state-01","revision":17,
  "result":{"project":"folder-a-17","mode":"prod","execution":"direct","appZoom":100,
    "windows":["main"],"sheetId":"main","selected":["t"],"dragging":false,
    "report":{"state":"complete","issues":1}}
}
```

| 필요한 정보 | 조회와 사용 |
| --- | --- |
| 창·탭·시트·포커스·드래그 | `app.state` → `window.get` → `sheet.get`. 같은 문서 창이 여러 개면 조작할 `windowId`까지 고정한다. |
| 노드·명제·숨긴 항목·참조 | `catalog.search`로 종류·이름·ID·상대 위치, `data.get`으로 허용된 필드·버전, `document.links`로 연결과 역참조를 확인한다. 검색 범위는 데이터 폴더 전체다. |
| 원문·표·그림·설계 의도 | `document.read`와 `asset.read`로 바로 읽는다. 요청한 자료와 연결 범위를 지킨다. |
| 설정·기록·작업 공간 | `personal.get`으로 지정한 소유 범위와 항목만 확인한다. 저장 성공 여부를 별도로 검사한다. |
| 검증 | `verification.get`의 회차, 최신 여부, 문제 대상과 근거를 대조한다. `model.export`로 현재 전체 입력과 지문을 읽는다. |

## 노드 뷰 다중선택

증기터빈과 석유 발전기를 함께 선택하고 ‘출력 상한’을 강조하는 예다. `app.state`에서 확인한 실행 ID, 프로젝트, 상태 번호를 사용한다. 다음 변경은 새 상태 번호와 새 요청 ID로 보낸다.

```json
{"v":2,"sessionId":"29bbd17e-43a8-4b20-9ecc-bcf328378203","project":"folder-a-17","ifRevision":17,"requestId":"select-01","command":"selection.set","args":{"ids":["t","o"],"claims":["c"]}}
```

| 명령 | 대상과 결과 |
| --- | --- |
| `selection.set` | `id` 한 개 또는 `ids` 배열로 노드 선택을 교체한다. 마지막 노드가 대표다. `claims`를 생략하면 명제 강조를 해제한다. `{"ids":[]}`로 모두 해제한다. |
| `claim.highlight` | 노드는 그대로 두고 명제 `id` 또는 `ids`만 강조한다. `ids: []`로 강조를 해제한다. |
| `node.hide` | `id` 또는 비어 있지 않은 `ids`에 있는 배치 노드만 함께 숨긴다. 선택한 다른 카드는 남는다. |
| `sheet.get` · `app.state` | `selected`와 `marks`는 노드와 명제 ID 배열이다. `representative`는 설명 패널의 노드, `mark`는 단일 문서 명령의 대상 명제다. 대상이 없으면 해당 값은 `null`이다. |

인자 방식은 기존 단일 대상에 `--node`, 복수 대상에 `--ids`, 함께 강조할 명제에 `--claims`를 쓴다. 배열은 JSON으로 입력한다. `id`와 `ids` 동시 지정, 중복 ID, 빈 문자열을 거절한다. 요청한 대상 중 한 건이라도 찾지 못하면 전체 조작을 중단한다. `gamerules help selection.set --json`에서 스키마와 예시를 확인할 수 있다.

## 앱 직접 시작

`gamerules folder.open --folder <절대경로>`처럼 폴더만 지정하면 설치판을 기본으로 한다. 기존 작업이 있어 대상이 모호하면 `TARGET_REQUIRED`(3)와 후보가 반환된다. 기존 창은 전체 ID를 쓰고 새 실행은 `session.open`으로 명시한다. 기존 작업이 없으면 지정한 폴더로 바로 시작한다. 앱을 먼저 실행하거나 확인창을 조작할 필요가 없다. 아래는 `gamerules call --stdin`의 한 줄 JSON을 읽기 쉽게 펼친 예시다.

```json
{
  "v":2,"requestId":"e5e72cc1-ddf6-4a44-a783-45ca8175127a","command":"plan.apply",
  "args":{"actions":[
    {"command":"session.open","args":{"mode":"prod","folder":"D:\\예시\\발전 설비"}},
    {"command":"document.read","args":{"documentId":"c","range":"full","includeLinked":true}},
    {"command":"node.show","args":{"ids":["t","o"]}},
    {"command":"document.open","args":{"documentId":"c","line":15}}
  ]}
}
```

- 첫 단계가 `session.open`인 시작만 기존 실행 ID와 상태 번호가 없다. `mode: dev`이면 검증된 워크트리 경로 `worktree`를 명시한다. 해당 워크트리 사용 중에는 `WORKTREE_IN_USE`로 끝낸다.
- 기동 요청과 새 실행 ID·환경을 대조한다. 일치하면 바로 폴더를 열고 `project`를 확인한 뒤 나머지를 실행한다. 기존 앱으로 자동 연결하지 않는다.
- 이미 실행 중인 빈 창은 전체 실행 ID, `project:null`, 상태 번호로 지정한다. 첫 동작은 `folder.open`이다. 같은 실행의 새 `project`를 받은 뒤 계속한다. 열린 작업 전환도 지정한 경로에 한한다.
- 낯선 폴더에서 ID나 줄을 추측하지 않는다. 앱이 대상 이름과 범위를 해석하도록 한다. 이 예시에서만 `c`, `simulation`, `supply`와 원본 15행이 확인됐다.

## 읽기와 화면 변경을 구분하기

| 요청 | 실행할 동작 |
| --- | --- |
| “왜 이 상한을 뒀어?” | 위임한 본문·연결 설명을 읽고 답한다. 기존 본문은 석유 공급망에 투자할 이유를 남기려는 의도다. 노드 배치와 창은 유지한다. |
| “해당 위치만 열어 줘.” | 확인한 문서·문맥만 `document.open`으로 표시한다. AI에 본문 전체를 전달하지 않는다. |
| “알아보고 화면에도 보여 줘.” | 읽기와 표시를 순서대로 같은 묶음에 담는다. |
| “설명만 수정해 줘.” | 지정한 본문 구간만 저장한다. 헤더와 검증 입력이 그대로면 기존 회차를 유지한다. |

## 예시 · 발전 설비에서 문제가 된 명제 열기

`verification.get`의 현재 보고서에서 위반 대상 `c`를 찾는다. 관련 근거 `b`와 구분한다. 같은 ID에서도 원본이 달라졌으면 재검증 필요로 알린다. 사용자가 A에만 해당 위치를 열어 달라고 한 경우 아래 한 동작으로 충분하다.

```json
{
  "v":2,"sessionId":"29bbd17e-43a8-4b20-9ecc-bcf328378203","project":"folder-a-17",
  "windowId":"main","requestId":"open-c-01","ifRevision":17,"command":"plan.apply",
  "args":{"actions":[{"command":"document.open","args":{"documentId":"c","line":15}}]}
}
```

실제 응답에서 확인할 결과 일부다. 선택·배치·시점은 유지한다. 해당 구절이 이동하면 문맥을 다시 대조한다. 창 생성 요청만 성공하거나 강조·포커스를 확인하지 못하면 완료로 보고하지 않는다.

```json
{"sessionId":"29bbd17e-43a8-4b20-9ecc-bcf328378203","requestId":"open-c-01",
 "result":{"applied":true,"documentId":"c","windowId":"reader-01","line":15,"highlighted":true,"focused":true}}
```

## 예시 · 조건과 연결 설명을 수정한 뒤 재검증

“발전 설비 A에서 출력 상한의 조건을 바꾸고 연결된 설명을 수정한 뒤 재검증해 줘.” [변경 전후](F14.md#발전-설비-한-묶음)에서 사용한 **대당 5 kW**는 시연을 위해 설정한 변경값이다. 모르는 값을 기존 정책으로 제시하지 않는다.

### 1. 읽기부터 게시까지 바로 실행하기

`resolve`로 실제 ID·버전·대상 수·변경 한도를 고정한다. 한 건으로 특정되면 바로 자료를 읽고 실행한다. 후보가 여러 개라면 앱은 종류와 상대 위치를 CLI에 반환한다. 대상을 정하지 못한 상태에서 원본을 바꾸지 않는다.

```json
{
  "v":2,"sessionId":"29bbd17e-43a8-4b20-9ecc-bcf328378203","project":"folder-a-17",
  "windowId":"main","requestId":"edit-01","ifRevision":17,"command":"plan.apply",
  "args":{
    "resolve":{"claim":{"kind":"관계명제","name":"출력 상한","count":1},
               "note":{"linkedFrom":"claim","name":"석유 공급망 설계","count":1}},
    "actions":[
      {"command":"document.read","args":{"documentId":{"ref":"claim"},"range":"full","includeLinked":true}},
      {"command":"model.export","args":{"scope":"all","fields":["headers","sources","checks"]}},
      {"command":"change.stage","by":"agent","limit":{"updates":[
        {"ref":"claim","fields":["명제","라벨"],"exact":{"명제":"같은 수의 설비를 가동할 때 증기터빈의 총출력은 석유 발전기의 총출력보다 대당 최대 5 kW까지 높을 수 있다.","라벨":"대당 +5 kW 이내"}},
        {"ref":"note","body":"append","paragraphs":1,"maxBytes":1024}],"allowStop":true}},
      {"command":"change.preview","args":{}},
      {"command":"verification.begin","by":"agent","limit":{"v":2,"count":1}},
      {"command":"change.commit","by":"agent","limit":{"requirePreviewMatch":true}},
      {"command":"model.export","args":{"scope":"all","fields":["headers","sources","checks"]}},
      {"command":"verification.publish","by":"agent","limit":{"sameRun":true,"count":1}},
      {"command":"verification.get","args":{}}
    ]
  }
}
```

`ref`는 요청을 해석할 때 고정한 대상이다. `by: agent`는 외부 AI가 해당 순번의 값을 나중에 채운다는 뜻이다. `requirePreviewMatch`는 저장 직전에 자동으로 계산한 차이와 쓰기 내용이 일치해야 한다는 조건이다. UI를 열거나 사용자가 확인할 필요가 없다. 이 예시에서는 상한과 라벨의 정확한 문구를 입력으로 지정하고 `supply`에는 한 문단만 추가한다.

### 2. 읽은 자료에 맞춰 후속 단계를 제출하기

`waitingForAgent`에 이르면 `planId`, `nextStep`, 고정한 대상·버전, 최신 `revision`과 앞 단계의 반환 자료를 확인한다. 예시의 `c-7`과 `supply-3`을 그대로 복사하지 않는다. 실제 `result.steps`에는 순서대로 처리한 `command`, `status`, `result`가 있다. `plan.step`에는 가장 최근 `revision`을 지정한다. `STALE_STATE`이면 상태와 의존 항목을 다시 대조한다. 셋째 단계의 전송 예시다.

```json
{
  "v":2,"sessionId":"29bbd17e-43a8-4b20-9ecc-bcf328378203","project":"folder-a-17",
  "requestId":"edit-01-s3","ifRevision":17,"command":"plan.step",
  "args":{"planId":"edit-01","step":3,"action":{"command":"change.stage","args":{"operations":[
    {"op":"update","id":"c","documentVersion":"c-7","set":{
      "명제":"같은 수의 설비를 가동할 때 증기터빈의 총출력은 석유 발전기의 총출력보다 대당 최대 5 kW까지 높을 수 있다.",
      "라벨":"대당 +5 kW 이내"}},
    {"op":"update","id":"supply","documentVersion":"supply-3",
      "appendParagraph":"강화한 터빈의 이점은 대당 5 kW까지로 제한한다."}
  ]}}}
}
```

- `change.preview`에서 ID 유지, 변경 두 건, 끊어지는 참조 0개, 읽기만 한 `simulation` 보존, B도 새 원본을 읽는다는 점을 확인한다. 이미 읽은 자료가 바뀌면 자동으로 덮지 않는다.
- 같은 `plan.step` 외피에 새 요청 ID·직전 상태 번호와 정확한 순번을 넣는다. 5단계는 `verification.begin`에 새 UUID v4와 형식 버전을 넣어 대기를 게시한다. 6단계는 `change.commit`에 미리보기 ID와 그 회차를 지정한다. 아래는 각 `action` 값이다.

```json
{"command":"verification.begin","args":{"v":2,"runId":"6f385092-5035-43c5-a6ee-ff454f995af2"}}
```

```json
{"command":"change.commit","args":{"previewId":"preview-01","runId":"6f385092-5035-43c5-a6ee-ff454f995af2"}}
```

- 7단계에서 저장 후 전체 헤더·지문·대상 집합을 확인한다. `checks`는 연결을 준비하는 참고 정보다. 대기 회차에 과거 판정을 넣지 않는다. AI가 [Z3 질의](z3-verification.md#질의와-판정)를 외부에서 실행하고 근거를 재확인한다. 입력 가능성·전체 제약의 양립·적용 전제·요구별 반례를 구분한다.
- 8단계에서 같은 대기 회차, 새 `modelRef`와 전체 입력을 다시 대조한다. 직접 파일 접근이 없다면 `upload.part`와 `upload.finish`로 [전체 결과](verification-results.md#z3-결과-v2)를 앱에 전달한다. 아래 값은 **실제로 검증한 보고서**를 전송한 경우의 참조 예시다.

```json
{"command":"verification.publish","args":{"runId":"6f385092-5035-43c5-a6ee-ff454f995af2","uploadId":"e92695b7-7aa4-4cab-aabc-9206d402c5f4"}}
```

- 9단계에서 실제 회차·판정·근거를 읽는다. 원래 예시의 130 kW는 새 기준 125 kW도 5 kW 초과한다. 실제로 확인한 반례가 있을 때만 보고한다. 검증기를 실행하지 못했으면 새 결과 없음과 저장 여부를 각각 알린다. `complete`만 보고 검증 통과로 답하지 않는다.

### 외부 검증기에 전달하기

현재 예제 검증기는 `uv run --locked python docs/examples/verify_z3.py --stdin`으로 데이터 폴더를 직접 열지 않고 검사할 수 있다. `model.export` 결과의 `headers`와 `sources`에 해당 대기 회차의 `runId`를 더해 JSON 표준 입력으로 준다. 표준 출력 전체가 게시할 보고서다. 종료 코드 1도 실제 반례나 모순이 기록된 결과일 수 있으므로 원판정과 근거를 읽는다. 예제에서 지원하는 형식 외의 규칙은 외부 AI가 모델을 따로 준비한다.

`verification.publish`는 `args.report`에 작은 보고서 객체를 직접 담거나 `args.uploadId`로 큰 보고서를 참조한다. 두 방식을 섞지 않는다. `upload.part`에는 새 UUID v4 `uploadId`, 0부터 증가하는 `index`와 Base64 `data`를 준다. `upload.finish`는 같은 ID와 원본 바이트의 `length`, 소문자 64자리 `sha256`을 받는다. 완전한 검증기에 제출한 입력과 같은지, 보고서가 현재 원본과 일치하는지 대조한다.

### 3. 다른 데이터도 같은 원칙으로 관리하기

| 작업 | 사용할 동작과 확인 항목 |
| --- | --- |
| 새 노드와 관계 생성 | `id.allocate`로 UUID를 확보한다. `create`에 종류·상대 위치·이름·필드와 연결 ID를 담는다. 기존 ID 충돌은 원본을 손대지 않고 중단한다. |
| 이름·분류 변경 또는 문서 이동 | `update`와 `move`를 구분한다. `id`와 `documentVersion`, 새 상대 위치, 영향을 받는 링크를 대조한다. |
| 참조가 있는 문서 삭제 | `delete`의 역참조를 검사한다. `c`가 여전히 `supply`를 가리키면 저장하지 않는다. 참조 해제도 작업에 포함돼 있다면 같은 묶음에서 처리한다. |
| 자료·개인 설정·기록 | 자료는 `asset.read`와 지정한 업로드로 다룬다. `personal.get / personal.apply`는 소유 범위와 항목을 명시한다. 공유 원본 쓰기만으로 개인 기록을 읽지 않는다. |
| 중단·복구 | `plan.cancel`은 남은 단계만 중단한다. 화면은 `history.undo`, 원본은 저장 결과의 `changeId`로 `change.restore`를 바로 실행한다. 이후 편집과 충돌하면 보류한다. |

### 문서와 자료 편집

단독 `change.apply`는 자동 검사 후 바로 저장한다. `args.operations`에 아래 작업을 함께 넣는다. 미리보기만 필요하면 `change.stage`의 `stageId`를 `change.preview`로 보내고 응답의 `previewId`로 `change.commit`을 호출한다. 검증 입력을 바꾸거나 복구할 경우 `args.runId`에 새 UUID v4를 지정한다. 이어 쓰는 회차는 같은 대기 ID를 쓴다.

| `op` | 입력 |
| --- | --- |
| `create` | `id.allocate`로 얻은 새 ID, `id`를 제외한 한글 YAML 필드 객체 `fields`, 기존 디렉터리 아래의 상대 `path`와 `body` |
| `update` | 기존 `id`, `documentVersion`, `set` 필드 객체, 선택적으로 본문 교체 `body` 또는 한 문단 추가 `appendParagraph` |
| `move / delete` | 기존 `id`와 `documentVersion`. 이동은 새 상대 `path`가 필요하다. |
| `asset.create / asset.update` | 이미지 상대 `path`와 Base64 `data` 또는 `uploadId`. 교체는 이전 `sha256`도 필요하다. |
| `asset.move / asset.delete` | 연결된 이미지의 `path`와 `sha256`. 이동은 새 상대 경로 `to`가 필요하다. 링크가 끊기지 않도록 같은 묶음에 Markdown 본문 수정도 포함한다. |

`asset.read`는 `document.links`로 확인한 연결 자료만 읽는다. 경로는 데이터 폴더 기준이며 하위 경로를 `/`로 구분한다. 이미지 한도는 12 MiB다. 문서와 자료를 복구하려면 `change.restore`에 `changeId`를 지정한다.

## 종료 결과 읽기

`completed`만으로는 실행 결과를 판단할 수 없다. 아래는 [목업 ⑤](<mockups/F14 · AI 앱 제어 CLI와 사용 안내.html#edit>)에서 원본을 한 번 저장한 뒤 검증을 중단했을 때의 원래 응답 일부다. `request.get` 조회 자체는 0으로 끝날 수 있다.

```json
{
  "requestId":"edit-01","status":"completed","exitCode":5,"outcome":"partial","error":"CANCELLED",
  "steps":{
    "save":{"status":"done","batchCount":1,"documentCount":2,"documentIds":["c","supply"],"changeId":"change-01"},
    "verification":{"begin":"done","publish":"skipped","verdict":null,"current":"pending"}
  }
}
```

| 결과 | 판단 |
| --- | --- |
| `applied` · 0 | 요청한 작업을 확인했다. 게시된 판정은 `verdict`에서 별도로 읽는다. `violation`은 위반이고 `unknown`은 미판정이다. |
| `denied / cancelled` · 5 | 실제 접근 권한이 없거나 작업이 중단됐다. 이미 반영한 단계는 결과에서 확인한다. |
| `partial` · 5 또는 6 | 중단 또는 회차 충돌이다. 확인한 원본을 다시 저장하지 않는다. |
| `conflict / blocked / restoreConflict` · 6 | 버전 충돌, 범위 불일치, 끊어질 참조 또는 복구 충돌이다. 다른 편집을 덮지 않는다. |
| `rolledBack` · 7 | 교체 실패 뒤 원복했다. `rolledBackIds`를 확인한다. 원복을 끝내지 못했으면 `recoveryRequired`다. |
| `restored` · 0 | 별도 요청한 복구가 완료됐다. `original`의 최초 저장과 `steps.restore`의 복구 개수를 따로 읽는다. |

## 응답이 끊겼을 때

```powershell
gamerules startup.get --target e5e72cc1-ddf6-4a44-a783-45ca8175127a
gamerules request.get --session $sid --target edit-01
gamerules request.get --session $sid --target edit-01-s3
```

첫 줄은 **새 기동의 ID를 못 받았을 때만** 쓴다. 연결되면 그 결과의 전체 실행 ID와 원래 시작 요청 ID로 확인한다. 아래 두 줄은 기존 A의 서로 다른 조회 예시다. 다른 실행이나 새 요청을 대신 보내지 않는다.

| 결과 | 다음 행동 |
| --- | --- |
| `starting / running` | 원래 건만 조회한다. 중복 기동·재실행을 하지 않는다. |
| `waitingForAgent` | 지정한 다음 순번을 확인한다. 이전 단계의 응답을 놓쳤다면 먼저 그 단계 ID를 조회한다. |
| `completed` | 조회 자체의 종료 코드와 원래 `exitCode`를 분리한다. `done / failed / skipped / unconfirmed`와 저장 결과를 확인한다. 완료 후 정확히 10분에 외부 공개가 끝난다. |
| 3 · 잘못된 형식·버전·크기 | 명령별 도움말과 버전을 확인한다. 한 줄 UTF-8 JSON은 64 KiB 이하로 한다. |
| 4 · 대상·요청 없음 | 미실행을 단정하지 않는다. 다른 창으로 우회하거나 자동 재전송하지 않는다. |
| 5 · 접근 불가·중단 | 후속 동작을 중단한다. 이미 저장한 결과는 유지한다. |
| 6 · 상태·대상·ID·동시 실행 충돌 | 원본과 대상을 다시 대조한다. 버전만 갱신해 덮지 않는다. |
| 7 · 단절·시간 초과·적용 미확인 | 원래 ID로 조회한다. 확인할 수 없으면 불명확한 단계와 확인한 결과를 분리해 알린다. |

긴 결과가 `encoding: "base64-json"`이면 첫 조각부터 각 `data`를 Base64로 디코딩한다. `page.get`에 `args.cursor`로 직전 `nextCursor`를 지정한다. `offset` 순서대로 이어 붙여 `length`와 `sha256`을 대조하고 마지막에 UTF-8 JSON을 파싱한다. `page.get`은 앞 응답의 커서를 같은 권한·대상·버전에서만 사용한다. 마지막 페이지와 실제 길이를 확인하기 전에 전체 열람으로 보고하지 않는다. 재조회 중 권한이 철회되면 멈춘다. [Q27](ai-cli.md#q27--cli-재연결과-오류-응답)의 기존 v1 검사에서 0·1·2는 각각 통과·반례나 모순·미판정이다. F14의 결과 **조회** 성공 0은 보고서의 판정과 별개다.
