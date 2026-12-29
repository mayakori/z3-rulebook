# Z3 예제 실행과 검증 결과

[Z3 Rulebook](../README.md)은 데이터 폴더의 `.gamerules/verification.json`을 읽어 명제 옆에 결과를 표시합니다. 샘플 폴더에는 결과가 포함돼 있습니다. 새 결과를 만들려면 별도 검증기에서 실제 규칙을 검사해야 합니다.

## 예제 다시 실행하기

프로젝트 루트에서 Python 3.11 이상을 사용합니다. 예제 검증기는 [번들 규칙에 맞춘 외부 모델](examples/verify_z3.py)입니다. 임의의 게임 규칙을 자연어에서 자동으로 수식으로 변환하지 않습니다.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe docs/examples/verify_z3.py "docs/examples/발전 설비 예시" --dry-run
.\.venv\Scripts\python.exe docs/examples/verify_z3.py "docs/examples/Z3 발전 효율" --dry-run
.\.venv\Scripts\python.exe docs/examples/verify_z3.py "docs/examples/Lean 반례 탐색" --dry-run
```

`--dry-run`은 파일을 바꾸지 않습니다. 이 옵션을 빼면 지정한 예제 폴더에 새 회차를 씁니다. 저장소의 원본을 보존하려면 사본에 실행하세요.

| 예제 | 확인할 결과 |
| --- | --- |
| [발전 설비](<examples/발전 설비 예시/.gamerules/verification.json>) | 100 kW에 30% 강화를 더한 터빈이 130 kW로 석유 발전기의 120 kW보다 10 kW 높습니다. |
| [발전 효율](<examples/Z3 발전 효율/.gamerules/verification.json>) | 입력 100 kJ에 두 효율 80%와 90%를 적용하면 상한은 72 kJ입니다. 최소 75 kJ라는 요구와 동시에 성립할 수 없습니다. |
| [쌍 보너스와 제작·분해](<examples/Lean 반례 탐색/.gamerules/verification.json>) | 6대에서 30 kW를 초과합니다. 제작과 분해를 5번 조합하면 광석 6개가 7개로 증가합니다. |

세 예제는 반례나 모순이 있으므로 정상적으로 검사해도 **종료 코드 1**을 돌려줍니다. 0은 검사 범위에서 위반을 찾지 못한 경우, 2는 미판정 또는 검사를 완료할 수 없는 경우입니다. 출력의 근거와 오류 사유를 함께 확인하세요.

## SAT와 UNSAT 읽기

| 질문 | SAT | UNSAT |
| --- | --- | --- |
| 지정한 조건을 동시에 만족하는 상태가 있는가? | 가능한 상태가 있습니다. | 해당 조건을 함께 만족할 수 없습니다. |
| 전제를 만족하면서 특정 요구를 위반하는 상태가 있는가? | 모델에서 반례를 읽을 수 있습니다. | 전제 자체가 가능하다면 검사 범위 안에서 반례가 없습니다. |

전제 자체가 불가능하면 해당 요구를 검증했다고 결론내릴 수 없습니다. `unknown`도 통과로 표시하지 않습니다. 여러 제약이 서로 충돌할 때는 결과의 제약 이름과 명제 ID를 대조하세요.

## 자체 모델 연결

1. [데이터 폴더](data-folder.md)의 모든 노드와 명제 ID를 확정합니다. 외부에서 명제의 역할, 적용 조건, 변수와 단위를 정하고 Z3 식을 연결합니다.
2. 검증 입력을 바꿀 때 새 `runId`의 `pending`을 먼저 게시합니다. 최신 회차는 폴더마다 한 파일입니다.
3. 결과의 `sources`에 모든 노드와 명제 ID를 넣습니다. 각 지문은 선두 BOM을 제거하고 줄바꿈을 LF로 맞춘 뒤, 두 YAML 구분선 사이의 줄만 LF 하나씩으로 이어 붙인 UTF-8 바이트의 SHA-256 소문자 16진수입니다. 구분선과 본문은 제외하고 줄 안의 공백과 빈 줄은 유지합니다.
4. `engine`에 검증기 버전과 모델 참조를, `scopes`에 범위를 기록합니다. `checks`, `queries`, `issues`로 명제와 질의, 반례 또는 충돌 근거를 연결합니다. 실행에 쓴 외부 모델이 바뀌면 모델 참조도 바꿉니다.
5. 원본과 대기 회차가 그대로인지 확인하고 완성된 JSON을 한 번에 교체합니다. `complete`는 회차의 기록이 끝났다는 의미입니다. 통과 여부는 각 명제의 판정에서 확인합니다.

[Z3 v2 스키마](verification-result-v2.schema.json) · [기존 v1 스키마](verification-result.schema.json) · [판독 예시 모음](verification-examples)
