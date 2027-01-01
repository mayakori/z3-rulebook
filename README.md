# Game Rules Project

**AI로 게임 데이터를 만들거나 수정할 때는 [AI용 데이터 작성 안내](docs/ai-data-guide.md)를 먼저 읽으세요.** 기획서와 함께 이 파일 하나를 전달하면 됩니다. 저장소가 없는 환경에서는 앱의 **? → AI용 데이터 작성 안내 → 안내서 복사** 또는 `gamerules help data --json`의 `markdown`에서 같은 내용을 얻습니다.

Z3 Rulebook은 Markdown의 게임 규칙과 외부 AI가 전달한 검증 결과를 보여 주는 Windows 앱입니다. **기본 검증기는 Z3입니다.** 외부 AI가 규칙을 수식으로 옮겨 검증하고, 앱은 명제 ID로 위반·모순과 근거를 연결합니다. 앱을 사용하는 PC에 Z3나 Lean을 설치할 필요가 없습니다.

외부 데이터 폴더에서 작업하는 AI가 `AGENTS.md`를 지원하면 그 폴더의 기존 지침에 작성 안내 경로와 먼저 읽을 조건을 추가할 수 있습니다. 앱은 사용자의 폴더에 지침 파일을 자동으로 쓰지 않습니다.

## Z3 Rulebook 베어본 실행

초기 베어본은 **노드 리스트 → 노드 뷰 → 상세보기**에서 규칙과 검증 결과를 읽는 흐름을 제공합니다. 두 노드는 [한 줄 곡선](docs/node-view.md#연결선-모양)으로 잇고, 셋 이상이 참여하는 명제는 라벨 하나에 연결선을 모읍니다. [초기 구현 범위와 후속 작업](docs/barebone.md)을 확인할 수 있습니다.

**개발 중에는 승인 여부와 관계없이 항상 [개발 실행기](src-tauri/dev.cmd)로 Z3 Rulebook을 실행하고 자동 갱신을 유지합니다.** Windows에서 Node.js와 npm, Rust, Tauri 2 CLI 및 빌드 환경이 필요합니다. 프로젝트 루트에서 실행합니다.

```powershell
.\src-tauri\dev.cmd
```

- 개발 실행기가 1420~1519 범위의 빈 로컬 포트에 Vite를 띄우고 같은 주소로 Tauri를 실행합니다. 처음에 필요한 npm 의존성이 없으면 테스트와 공유하는 잠금 파일로 설치합니다.
- `src/` 화면 코드를 저장하면 메인 화면과 열린 상세 창이 자동으로 새로고침됩니다. 현재 폴더와 노드 배치, 선택, 검색어, 화면 위치를 같은 개발 창에서 복구합니다. Rust 코드를 저장하면 Tauri가 다시 빌드하고 앱을 재시작합니다. 이때 폴더를 다시 엽니다.
- 워크트리마다 `.harness/dev/` 아래에 설정·WebView2 프로필·캐시·빌드를 둡니다. 앱 배율은 포트가 바뀌어도 복원됩니다. 같은 워크트리의 두 번째 실행은 `WORKTREE_IN_USE`로 중단됩니다.

### 워크트리 두 개에서 동시에 개발하기

각 워크트리 루트에서 실행기에 TODO 코드와 명칭을 전달합니다. 예를 들어 `.\src-tauri\dev.cmd "F13 단축키 설정"`으로 열면 개발판 메인의 OS 창 제목과 작업표시줄에 `F13 단축키 설정`만 표시됩니다. 폴더를 바꿔도 제목은 유지됩니다. 작업명을 생략하면 워크트리 폴더명을 씁니다. 개발 포트는 실행기 출력에서 확인하며, 상세 창에는 문서명과 작업명·포트가 함께 표시됩니다.

```powershell
.\src-tauri\dev.cmd "D02 개발 인스턴스 분리"
```

**두 앱에서 같은 데이터 폴더를 동시에 열 수 있습니다.** 외부에서 문서와 Z3 결과를 수정하면 양쪽이 각자 갱신합니다. 검색어·노드 배치·앱 배율·상세 창은 따로 유지합니다. 한쪽에서 폴더를 바꾸거나 실행기를 종료해도 다른 쪽은 그대로입니다.

Windows에서는 실행기별로 프로세스를 묶습니다. [개발용 실행 사본](src-tauri/dev-runner.mjs)은 재빌드마다 `.harness/dev/run/` 아래에 따로 만듭니다. 종료 및 다음 실행 때 사용이 끝난 사본을 정리합니다. 실행기 자체를 업데이트한 경우 기존 실행기를 닫고 `dev.cmd`를 한 번 다시 실행해야 적용됩니다.

### 예시 폴더 살펴보기

[기존 v1과 Z3 v2 보고서](docs/verification-results.md)를 그대로 열 수 있습니다. 설명 패널 맨 위의 **검증 결과**에는 문제 요약과 명제 목록이 표시됩니다. 명제 행을 누르면 상세 창에서 검사 조건과 반례를 확인할 수 있습니다.

1. **데이터 폴더 열기**로 [발전 설비 예시](<docs/examples/발전 설비 예시>)를 선택합니다. 30% 강화 시 증기터빈은 대당 130 kW로 석유 발전기 120 kW를 초과합니다.
2. **증기터빈**을 누르면 직접 연결된 세 노드가 함께 나타납니다. ‘출력 ≤’ 라벨을 클릭해 ‘출력 상한’ 명제 행을 찾습니다. ↗를 누를 때마다 새 상세 창에서 설계 의도·이미지·검증 근거를 읽을 수 있습니다. 노드 이름 옆 **설명 ↗**로 해당 노드의 정의와 전체 Markdown을 읽을 수 있습니다. 명제 상세 창의 노드 이름을 눌러도 같은 내용을 엽니다.
3. 마우스 왼쪽으로 카드를 끌고 오른쪽으로 화면을 옮깁니다. 캔버스 위에서 휠을 굴리면 포인터 위치를 기준으로 노드 뷰만 확대·축소합니다. `Ctrl+휠`과 `Ctrl + 더하기/빼기`는 앱 전체 배율을 10%p씩 조절합니다. `Delete`와 `Backspace`는 선택한 카드의 배치를 현재 시트에서 삭제합니다. 숨김 상태를 유지하려면 카드를 우클릭해 **숨기기**를 선택합니다. 노드 리스트와 설명 패널의 경계를 끌어 크기를 조정하고, 더블클릭하면 기본 크기로 되돌릴 수 있습니다. 검증 결과는 설명 패널 맨 위에서 확인합니다. 왼쪽 아래의 **?**로 도움말을, 바로 옆 톱니바퀴로 단축키 설정 창을 엽니다.
4. 외부에서 문서를 바꾸면 변경을 감지해 다시 읽습니다. 파일 감시가 불가능한 위치는 주기적으로 다시 확인합니다. [검증 결과 파일](docs/verification-results.md)이 없어도 열람할 수 있습니다. 폴더를 열거나 갱신해도 검증 코드가 실행되지 않습니다.
5. 상단의 **폴더 변경**으로 [Lean 반례 탐색](<docs/examples/Lean 반례 탐색>)을 엽니다. 현재 보고서는 Z3로 생성했습니다. 쌍 보너스는 6대부터 상한을 초과하고, 제작·분해에서는 행동 5회로 광석이 6개에서 7개로 늘어납니다. 두 명제의 상세 창에 수치와 재고 변화가 표시됩니다.
6. [Z3 발전 효율](<docs/examples/Z3 발전 효율>)을 열면 최소 발전량 75 kJ와 두 효율의 상한 72 kJ가 충돌합니다. **명제 간 모순 1건**에서 원인 집합에 속한 세 명제를 각각 열 수 있습니다.

### 예제의 Z3 결과 갱신

아래 명령은 외부 AI가 세 예제의 Markdown과 수치를 바꿨을 때 프로젝트 루트에서 실행합니다. 이미 저장된 결과를 앱에서 읽는 데는 필요하지 않습니다.

```powershell
uv run --locked python -I -B -X utf8 docs/examples/verify_z3.py "docs/examples/발전 설비 예시"
uv run --locked python -I -B -X utf8 docs/examples/verify_z3.py "docs/examples/Lean 반례 탐색"
uv run --locked python -I -B -X utf8 docs/examples/verify_z3.py "docs/examples/Z3 발전 효율"
```

세 폴더 모두 의도한 위반 또는 모순이 있어 기본 실행의 종료 코드는 1입니다. 원본을 바꾸지 않고 확인하려면 `--dry-run`을 붙입니다. 다른 게임에는 원문에 맞는 모델을 따로 작성해야 합니다. [재실행 범위와 v1 백업 방법](docs/z3-examples.md#앱에서-예제-열기)을 참고하세요.

**원본 기록 주의** — [등록 형식](docs/data-folder.md#베어본에서-읽는-문서)을 갖춘 새 문서에 ID가 없는 경우에만 앱이 UUID를 추가합니다. 같은 폴더의 문서 목록을 만들고 ID를 등록하는 동안만 다른 앱의 목록 읽기가 기다립니다.

등록이 중단되어 **데이터 확인**에 `.rulegraph-id-*.bak` 폴더가 표시되면 안에 원래 파일명의 문서가 있는지 확인하세요. 상위 폴더에 같은 이름이 없으면 백업에서 상위 폴더로 복사해 복구할 수 있습니다. 같은 이름이 있으면 두 사본을 먼저 비교하세요. 앱은 백업을 덮어쓰거나 자동 등록하지 않습니다.

단일 Markdown 파일은 4 MiB, 검증 결과는 16 MiB, 로컬 이미지(PNG·JPEG·GIF·WebP)는 개별 12 MiB, 상세 창 합계 24 MiB까지 읽습니다. 링크된 외부 디렉터리, 원격 이미지, 원본의 HTML 실행은 허용하지 않습니다. 일반 메모와 `.git`, `.gamerules`, `.lake`, `.obsidian`, `node_modules` 내부 파일은 노드 목록에서 제외합니다.

### Windows x64 설치판과 포터블판

깨끗한 작업 브랜치의 루트에서 `uv run --locked python -m tests.cd.local`을 실행하면 Z3 Rulebook 설치 EXE와 포터블 ZIP을 만들고 격리 실행을 검사합니다. [D13 실행 조건과 결과 판정](docs/D13.md#로컬-후보-만들기)을 확인하세요. 로컬 검증용 무서명 후보이며 설치·게시하지 않습니다.

### 배포용 독립 실행 파일

배포용 `.harness\Rulegraph-Barebone.exe`는 아래 명령으로 만듭니다. 빌드 당시의 화면 코드를 포함하며 개발 서버에 연결하지 않습니다.

```powershell
.\src-tauri\build-barebone.cmd
```

## 창 없이 테스트하기

개발 실행기 검사는 전체 하네스에 포함됩니다. 따로 실행할 때는 `node --test tests/desktop-dev.test.mjs tests/desktop-isolation.test.mjs`를 사용합니다. 실제 Vite 서버와 창 없는 대체 프로세스로 포트·프로필·코드 갱신·강제 종료를 확인합니다.

Windows의 PowerShell 7에서 `.\tests\background.ps1`을 실행하면 바로 프롬프트로 돌아옵니다. 하네스는 별도 프로세스에서 검사하며 Z3 Rulebook, WebView2, 브라우저를 열지 않습니다. 이미 실행 중인 프리뷰를 닫을 필요도 없습니다.

```powershell
$run = .\tests\background.ps1
$run
# 결과를 확인할 때만 아래 두 줄을 실행합니다.
Wait-Process -Id $run.ProcessId -ErrorAction SilentlyContinue
Get-Content -LiteralPath $run.Result -Raw -Encoding UTF8 | ConvertFrom-Json
```

실행마다 `.harness/background/` 아래에 결과 파일과 오류 로그가 따로 생깁니다. 실행 중에는 결과 파일이 비어 있을 수 있습니다. 완료된 JSON의 `status`가 `PASS`인지 확인하세요. 결과가 없으면 `$run.Stderr` 경로를 확인합니다.

기본 하네스의 종료를 기다릴 때는 `.\tests\background.ps1 -Wait` 또는 `uv run --locked harness verify`를 사용합니다. 두 명령 모두 앱을 열지 않고 종료 코드로 실패를 전달합니다.

### CI와 배포 전 검증

Windows CI와 로컬에서 같은 명령을 사용합니다. [Q28 검사 정의](tests/ci/cases.toml)에서 설계 결정별 입력·기대값과 실제 테스트를 확인할 수 있습니다.

```powershell
uv run --locked python -m tests.ci.run
```

CI는 기본 하네스와 개별 테스트에 이어 실제 Windows 앱 검사 8개를 실행합니다. [베어본 검사 5개](docs/verification.md#베어본-실앱-검사)는 폴더 열기·전환, 상세 창, 배율과 드래그, Z3 보고서, 메모리를 확인합니다. [워크트리 검사 3개](docs/verification.md#개발판-워크트리-두-개)는 같은 폴더 사용·재빌드·강제 종료를 각각 3회 확인합니다.

검사할 앱 소스와 예제, 프런트엔드 의존성은 커밋된 상태여야 합니다. Git 워크트리 두 개를 만들 수 있는 64비트 Windows 로그인 세션과 WebView2, Cargo Tauri CLI 및 빌드 도구가 필요합니다. 각 사례는 새 비활성 Win32 데스크톱에서만 실행합니다. 격리할 수 없으면 보류합니다. 기본 CI는 단일 DPI 환경에서도 실행할 수 있습니다. 실행기가 사용자 모니터 설정을 바꾸지 않습니다.

| 추가 옵션 | 판정 범위 |
| --- | --- |
| 기본 명령 | 해제 대상 잔존 0건과 앱·노드 뷰 동작, WebView2 150%·200% 모의 검사를 요구합니다. |
| `--compatibility` | 실제 Windows DPI가 다른 두 화면 사이의 창 이동도 요구합니다. 한 종류만 관측하면 호환성만 미검증입니다. |
| `--extended` | 독립된 앱 쌍 3개로 메모리 증가 추세를 수집합니다. 기준 빌드가 없으면 추세 비교만 보류합니다. |
| `--extended --memory-baseline <이전-실행의-evidence.json>` | 지정한 이전 정상 빌드의 같은 환경 3회와 비교합니다. 재현되는 증가에는 경고를 남기고, 유의한 회귀는 원인 확인까지 배포를 보류합니다. |

판정은 `.harness/ci/<실행 ID>/evidence.json`의 `ci`, `compatibility`, `extended`, `release`에 남습니다. 같은 경로의 `installed/`, `open/`, `detail/`, `dpi/`, `report/`, `heap/`, `shared/`, `rebuild/`, `kill/`에 실측값을, 확장 실행에서는 `heap-2/`, `heap-3/`에 추가 측정값을 기록합니다. `--review`는 재검토 목록을 표시합니다. `--release`는 호환성·확장 검사와 최종 파일 대조 등 [배포 증거](docs/verification.md#사례별-ci-실행)를 모두 요구합니다. 실패는 종료 코드 1, 미검증은 2이며 이 명령은 배포하지 않습니다.

| 기본 검사 | 확인하는 동작 |
|---|---|
| Python/Z3, Ruff | 게임 규칙 판정과 종료 코드, 실제 창 검사의 실행 옵션 확인, Python 코드 검사 |
| Rust, [Tauri MockRuntime](https://v2.tauri.app/develop/tests/) | 창 배치 계산, 실제 `open_detail` 명령의 요청 처리, 재사용·비교·거절 |
| [Vitest, jsdom](https://vitest.dev/guide/environment.html), [mockIPC](https://v2.tauri.app/reference/javascript/api/namespacemocks/) | 화면에서 선택한 명제와 비교 대상의 전달, 성공·오류 시 화면 상태 |

처음 받는 환경에서는 Git, uv, Python 3.11 이상, Rust MSVC, C++ Build Tools, Node.js와 npm을 준비합니다. 이 PC에서는 Node.js 26으로 확인했습니다. 아래 설치는 처음 한 번 또는 의존성 잠금 파일이 바뀐 뒤 실행합니다.

```powershell
uv sync --locked
npm.cmd --prefix tests/frontend ci --ignore-scripts
```

Rust만 실행할 때는 `cargo test --locked --no-default-features --manifest-path src-tauri/Cargo.toml --target-dir .harness/tauri-target`, 화면 테스트만 실행할 때는 `npm.cmd --prefix tests/frontend test`를 사용합니다. 첫 Rust 검사에서는 의존성을 내려받고 컴파일할 수 있습니다.

## Windows 데스크톱 프리뷰

기존 읽기 전용 프리뷰는 [Windows 프리뷰 빌드 스크립트](src-tauri/build-preview.cmd)로 빌드한 뒤 `.harness\Rulegraph.exe`를 실행합니다. 베어본 실행 파일에 `--preview`를 주어도 기존 예시를 열 수 있습니다. 아래의 창 재사용과 비교 동작은 이 프리뷰에 해당합니다.

**앱 배율**은 메인·상세·설정 창에서 `Ctrl` + `+`로 확대하고 `Ctrl` + `-`로 축소합니다. `Ctrl+0`으로 100%에 돌아갑니다. 일반 키보드의 `Ctrl+=`, `Ctrl+Shift+=`와 숫자패드의 더하기·빼기도 지원합니다. 50~200% 범위에서 10%p씩 조절하며, 같은 프리뷰 프로필의 창에 적용하고 다음 실행에도 복원합니다. 캔버스 위의 일반 휠은 캔버스만 확대·축소합니다. `Ctrl+휠`은 앱 전체에 적용합니다.

1. 설명 패널의 정의 명제나 관련 명제 행에서 **↗**를 누르거나 **Alt+클릭**합니다. 각 명제의 세부 설명은 자체 제목 표시줄과 작업 표시줄 항목을 가진 상세 창으로 열립니다. 같은 문서를 다시 열면 기존 창을 복원합니다.
2. 상세 창의 **비교**에서 다른 명제를 고르면 두 창을 현재 모니터에 좌우로 배치합니다. 창을 개별적으로 이동하거나 다른 모니터로 옮길 수 있습니다.
3. 메인 윈도우를 닫아도 상세 창은 유지됩니다. 마지막 창을 닫으면 앱이 종료됩니다.

화면에는 [예시 데이터](src/model.js)를 사용합니다. Codex 요청 패널의 **요청 복사**를 누르면 작성한 요청과 선택한 근거가 클립보드에 복사됩니다. 실제 규칙 검사는 아래 Python 예제와 `check.cmd`로 실행합니다.

### 실제 Windows 창 검사

프리뷰 창 자동 검사도 비활성 Win32 데스크톱에서 실행합니다. WebView2가 필요합니다. 실행 파일을 교체할 때는 해당 프리뷰를 먼저 닫습니다.

```powershell
.\src-tauri\build-preview.cmd
.\tests\desktop-windows.ps1 -Interactive
```

[Windows UI 검사](tests/desktop-windows.ps1)는 옵션 없이 호출하면 앱을 실행하기 전에 종료 코드 2로 중단합니다. `-Interactive`는 별도 프로필로 창 세 개를 검사하고 닫습니다. `-ShowComparison`은 **출력 상한**과 **강화 효과**를 열어 두는 시연용 옵션입니다.

## 데스크톱 앱 설계

[Z3 Rulebook 베어본](docs/barebone.md)은 노드 리스트와 노드 뷰에서 문제 명제를 찾아 상세보기에서 설계 의도와 근거를 함께 확인하는 흐름을 다룹니다. 외부 AI는 데이터 폴더 전체를 대상으로 [Z3 검증](docs/z3-verification.md)을 수행하고 문제 명제와 근거를 식별합니다. [화면 목업](<docs/mockups/Rulegraph 베어본 · 규칙 탐색과 오류 확인.html>)은 이 과정을 시연합니다.

[검증 결과와 문서 ID](docs/verification-results.md)에는 데이터 폴더의 `.gamerules/verification.json` 갱신 기준, [기존 v1](docs/verification-result.schema.json)과 [Z3 v2](docs/verification-result-v2.schema.json)의 호환 방식이 있습니다.

[화면 명칭과 HTML 목업 기준](docs/ui-terms.md)에서 실제 화면의 구성과 공통 명칭을 확인할 수 있습니다. [세션별 목업](docs/mockups/index.html)은 Microsoft Edge에서 열어볼 수 있습니다.

아래 문서는 전체 설계와 보관 자료입니다. 첫 버전의 범위는 [베어본 완료 기준](docs/barebone.md#완료-기준)을 따릅니다.

- [데이터 폴더와 고유 ID](docs/data-folder.md)는 노드·명제·설명 문서를 읽는 방법과 [명제 ID를 Z3 제약식에 연결하는 기준](docs/data-folder.md#명제와-z3-검증-모델)을 다룹니다.
- [탭과 독립 창](docs/desktop-system.md#탭과-독립-창의-작업-범위)은 탭별 하위 시트와 공통 Codex 초안의 복원을 다룹니다. 목표 설계에서는 같은 문서도 열 때마다 새 상세 창이 생기며 메인 윈도우를 닫으면 함께 닫힙니다.
- [고급 검색과 노드 뷰](docs/node-view.md)는 현재 창에서 노드 이름과 명제를 찾는 고급 검색과 메인 윈도우에서 노드를 추가·제거하는 커맨드 팔레트를 구분합니다. 최근 검색, 다중선택, 자동 밀기와 우클릭 메뉴도 다룹니다.
- [개인 설정과 실행 취소](docs/history-and-checks.md)는 즐겨찾기·북마크와 [검색·열람 기록](docs/node-view.md#이전-검색-기록)을 각각 저장하는 방식, Git 제외 범위, 앱 내부 변경의 취소 기준을 정리합니다.
- [설계 TODO](docs/TODO.md)는 아직 결정할 동작과 기술 검토를 선행 질문·완료 기준별로 정리합니다. 검사 결과·알림 센터와 Git 기반 명제 변경 이력은 [보류 목록](docs/TODO.md#보류-중인-두-작업)에 따로 둡니다.
- [설치판](docs/desktop-system.md#설치판에서-여러-세션-열기)은 다시 시작하면 직전 폴더를 복원합니다. 실행 중 한 번 더 열면 새 창에서 **폴더 열기**로 같은 폴더도 선택할 수 있습니다. 외부 원본 변경은 양쪽에 반영되고 노드 뷰 조작은 창마다 독립적입니다.
- [개인 설정과 기록](docs/desktop-system.md#데이터-폴더에-설정-저장)은 데이터 폴더의 `.gamerules/personal/`에 모아 Git에서 제외합니다. [폴더가 읽기 전용이거나 Git이 개인 파일을 이미 추적하면](docs/history-and-checks.md#저장-위치와-예외-처리) 새 변경을 이 PC에만 저장합니다. [직전 폴더 설정 복사](docs/desktop-system.md#직전-데이터-폴더에서-설정-복사)로 일반·외형·단축키 설정만 선택해 가져올 수 있습니다.
- [창 가장자리 자석 스냅](docs/desktop-system.md#창-가장자리-자석-스냅)과 [트레이 상주](docs/desktop-system.md#트레이-상주)는 세션별로 설정합니다. [데스크톱 E2E 계획](docs/desktop-system.md#실제-데스크톱-e2e-테스트)은 기존 Windows 창 검사에서 확장할 항목을 다룹니다.
- [F14 AI 제어 CLI](docs/F14.md)는 외부 AI가 앱을 시작하고 지정한 창을 조작하며 [원본 데이터도 편집](docs/data-folder.md#f14에서-원본을-편집하는-절차)하는 Windows CLI입니다. [AI용 안내](docs/F14-guide.md)와 [HTML 시연](<docs/mockups/F14 · AI 앱 제어 CLI와 사용 안내.html>)을 제공합니다. `src-tauri\build-barebone.cmd`로 빌드한 뒤 `.\.harness\gamerules.exe --help`를 실행하세요. 같은 Windows 로그온에서 별도 승인 없이 작동합니다. [기존 v1 명령](docs/ai-cli.md)과 [요청 스키마](docs/ai-command.schema.json)는 이전 규격을 설명합니다.
- [개발 진척도 관리](docs/desktop-system.md#개발-진척도-관리)는 `dc_browser`의 진행·완료·이력 문서 구조와 작업 단계별 기록 방법을 정리한 설계안입니다.

## Codex 하네스

저장·IPC 작업을 시작할 때는 [D11 재발 방지 절차](docs/D11.md)에서 관련 유형을 골라 작업 계약에 반영합니다. `uv run --locked python -m tests.ci.lessons check`로 현재 계약과 테스트 연결을 확인할 수 있습니다.

프로젝트 루트에서 Git, uv, Python 3.11 이상을 사용합니다. [Codex Harness 0.11.0](Tools/Packages/codex_harness-0.11.0-py3-none-any.whl)을 프로젝트에 포함하고 [uv.lock](uv.lock)에 버전을 고정했습니다.

```powershell
uv sync --locked
uv run --locked harness doctor
uv run --locked harness verify
```

`doctor`는 Git과 Codex CLI 등 실행 환경을 확인합니다. `verify`는 [검사 설정](harness.toml)에 등록한 창 없는 검사를 모두 실행합니다. [게임 규칙 회귀 테스트](tests/test_rules.py)는 Windows에서 발전량 두 경우를 실제 `check.cmd`로 실행합니다.

- **규칙 판정**을 보려면 `.\check.cmd`를 실행합니다. `--allow-steam-upgrade`를 붙이면 반례가 발생해 종료 코드 1을 반환합니다.
- **검증 코드가 제대로 동작하는지** 확인하려면 `uv run --locked harness verify`를 실행합니다. 기본 조건의 통과, 보너스 반례의 설비 수와 출력, 재료·에너지 충돌의 규칙 이름 및 각 종료 코드가 맞아야 통과합니다.

Codex의 프로젝트 지침은 [AGENTS.md](AGENTS.md)에 있습니다. 별도 작업을 맡길 때 쓰는 `uv run --locked harness run "작업 내용"`은 Codex CLI를 호출해 파일을 수정하고 변경 범위와 검사 결과를 확인합니다. [설정](harness.toml)의 검토 대상 경로가 바뀌면 독립 리뷰도 실행합니다. 대화 종료 시 자동 검사를 실행하는 Stop Hook은 켜지 않았습니다.

기본 하네스의 통과 범위에는 실제 Windows 창 조작이 포함되지 않습니다.

## 마지막으로 논의한 규칙

> 동일한 개수의 증기터빈이 석유 발전 시설보다 더 많은 전력을 생산할 수 없다.

같은 수의 설비를 놓았을 때 증기 쪽 총출력(kW)이 석유 쪽보다 큰 경우를 찾습니다. Z3가 찾으면 설비 수, 업그레이드 여부, 양쪽 출력을 출력하고 실패합니다. 찾을 수 없으면 모델에 넣은 조건에서 통과합니다.

예제는 증기터빈 100 kW, 석유 발전 시설 120 kW, 선택 가능한 증기 출력 보너스 +30%를 사용합니다. 이 숫자와 비교 조건은 검증 방식을 설명하기 위해 고른 예제입니다. 실제 게임에서는 시설당 출력, 허용 업그레이드, 가동 조건과 비교할 시간 구간을 정해야 합니다.

## 앞서 검토한 예제

| 파일 | 검사 내용 |
| --- | --- |
| [check_material_rules.py](check_material_rules.py) | 재료 5개에서 모든 재료가 다른 4개와 조합 가능하다는 규칙과, 적어도 한 재료가 정확히 절반인 2개하고만 조합 가능하다는 규칙의 충돌 |
| [check_energy_rules.py](check_energy_rules.py) | 증기 100 kJ, 터빈 효율 최대 80%, 발전기 효율 최대 90%라서 출력 상한이 72 kJ일 때, 75 kJ 목표의 충돌 |
| [check_power_balance.py](check_power_balance.py) | 동수의 증기 및 석유 시설에서 증기 쪽이 더 큰 전력을 낼 수 있는지 검사 |

앞의 두 예제는 모순이 있는 입력으로 실패를 보여줍니다. 재료 예제에서 50%를 100%로 바꾸거나, 에너지 예제에서 목표를 72 kJ로 낮추면 통과합니다.

## 로컬과 Windows Jenkins

이 폴더에서 `uv`로 실행합니다. 예제는 `z3-solver 4.15.4.0`을 사용합니다.

```powershell
.\check.cmd
.\check.cmd --allow-steam-upgrade
uv run --locked python check_material_rules.py
uv run --locked python check_energy_rules.py
```

기본 발전 예제는 종료 코드 0, 보너스를 허용한 예제는 반례와 종료 코드 1을 반환합니다. Z3가 판정하지 못하면 종료 코드 2를 반환합니다. Windows Jenkins의 배치 단계에서 이 폴더로 이동한 뒤 `check.cmd`를 실행하면 코드가 전달됩니다. 실제 Jenkins 작업 연결은 별도입니다.

## 도구를 고른 이유

Z3는 여러 제약을 동시에 만족하는 상태가 있는지, 설계상 금지한 상태를 재현할 수 있는지 확인합니다. [검사별 판정 기준](docs/z3-verification.md#질의와-판정)에 따라 모순에 함께 관여한 명제 집합 또는 실제 반례를 보고합니다. 앞의 세 콘솔 검사는 독립적으로 유지됩니다. 앱용 v2 보고서는 [외부 예제 검증기](docs/examples/verify_z3.py)가 작성합니다. Lean 프로젝트와 증명은 선택적으로 유지할 수 있습니다.
