# Z3 Rulebook

**게임 설계 문서를 노드로 연결하고, 규칙이 충돌하는 지점을 원문에서 확인하는 Windows 앱입니다.**

“터빈을 강화하면 석유 발전기로 넘어갈 이유가 남을까?” 같은 질문을 설계 문서에서 출발해 살펴볼 수 있습니다. 아래 예시에서 기본 출력 100 kW인 증기터빈은 30% 강화 후 130 kW를 냅니다. 석유 발전기의 120 kW를 넘지 않아야 한다는 규칙과 10 kW 차이가 납니다.

![발전 설비 예시에서 증기터빈과 석유 발전기를 연결하는 출력 상한 위반을 표시한 화면](docs/images/power-station.png)

왼쪽 **노드 리스트**에서 설비를 찾고, 가운데 **노드 뷰**에서 연결된 조건을 살펴봅니다. 오른쪽 **설명 패널**의 명제를 열면 제약을 둔 이유와 검증 근거를 함께 읽을 수 있습니다.

## Windows에서 실행하기

이 저장소는 소스와 예제 문서를 제공합니다. Windows용 Rust MSVC 도구 체인, Visual Studio C++ 빌드 도구와 Windows SDK, WebView2 런타임이 필요합니다. PowerShell에서 실행합니다.

```powershell
git clone https://github.com/mayakori/z3-rulebook.git
cd z3-rulebook
.\src-tauri\build-barebone.cmd
& ".\.harness\Z3 Rulebook.exe"
```

이 명령은 로컬 확인용 실행 파일을 빌드합니다. 저장된 검증 결과를 열람할 때는 Python이나 Z3가 필요하지 않습니다.

## 예제에서 규칙 읽기

1. **폴더 열기**에서 [발전 설비 예시](<docs/examples/발전 설비 예시>) 폴더를 선택합니다.
2. **증기터빈**을 선택하고 붉은 점선으로 강조된 **출력 상한**을 찾습니다.
3. 설명 패널에서 [출력 상한](<docs/examples/발전 설비 예시/명제/출력 상한.md>) 옆의 ↗를 누릅니다. 설계 의도와 [석유 공급망 설계](<docs/examples/발전 설비 예시/자료/석유 공급망 설계.md>)를 비교합니다.

| 데이터 폴더 | 확인할 내용 |
| --- | --- |
| [발전 설비 예시](<docs/examples/발전 설비 예시>) | 강화 효과가 출력 상한을 위반하는 반례 |
| [Z3 발전 효율](<docs/examples/Z3 발전 효율>) | 최대 72 kJ와 최소 요구량 75 kJ를 함께 만족할 수 없는 세 조건 |
| [Lean 반례 탐색](<docs/examples/Lean 반례 탐색>) | 설비 대수와 제작·분해 순서에 따라 생기는 두 반례. 이 폴더의 최신 보고서도 Z3 형식입니다. |

## 문서와 검증 결과

규칙은 Markdown 문서에 저장합니다. 문서의 고유 ID로 노드, 명제와 추가 설명을 연결합니다. **ID가 비어 있는 등록 대상 문서를 열면 앱이 원본에 ID를 추가할 수 있습니다.** 기존 자료를 시험할 때는 폴더를 복사해서 사용하세요.

Z3 검증은 앱 밖에서 수행합니다. 앱은 폴더의 `.gamerules/verification.json`을 읽고 현재 규칙에 해당하는 결과를 표시합니다. 예제에 포함된 반례와 모순은 의도한 검사 결과입니다.

- [데이터 폴더 만들기](docs/data-folder.md)
- [Z3 예제 다시 실행하기 및 결과 해석](docs/verification-results.md)
- [v2 결과 스키마](docs/verification-result-v2.schema.json) · [v1 결과 스키마](docs/verification-result.schema.json)

## 개발

화면은 [HTML·CSS·JavaScript](src), Windows 앱과 문서 판독기는 [Rust·Tauri 2](src-tauri)로 작성했습니다. 개발 실행에는 위의 빌드 도구 외에 Node.js 22.12 이상, npm, Tauri CLI 2가 필요합니다.

```powershell
cargo install tauri-cli --version "^2" --locked
npm ci --ignore-scripts
.\src-tauri\dev.cmd "설계 문서 탐색"
```

개발 창의 제목은 지정한 작업 이름입니다. 개발 실행기는 폴더마다 독립된 포트와 WebView2 프로필을 사용합니다. 화면 코드를 바꾸면 새로고침하고 Rust 코드를 바꾸면 앱을 다시 빌드합니다. 로컬 빌드와 개발 세션 파일은 `.harness/` 아래에 생성됩니다.

Rust 단위 테스트는 앱 창을 열지 않고 실행할 수 있습니다.

```powershell
cargo test --locked --no-default-features --manifest-path src-tauri/Cargo.toml --target-dir .harness/tauri-target
```

## 포함 자료

- Noto Sans KR 글꼴의 [SIL Open Font License](src/fonts/OFL.txt)
- [SteamTurbine.jpg](https://commons.wikimedia.org/wiki/File:SteamTurbine.jpg) · MAN SE · [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)
