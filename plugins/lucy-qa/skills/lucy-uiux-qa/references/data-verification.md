# DATA 데이터 검증 (D1–D6)

목표: 화면에 보이는 값이 **원천(API·DB) 값에 설계 문서의 표시 규칙을 적용한 결과**와 같은지, 사용자가 잘못 읽을 표기가 없는지, 원천에 있는데 화면에 없는 값이 의도된 것인지 확인한다.

## D1. Universe 수집

1. 실제 목록 API의 페이지네이션을 `templates/universe.example.json` 형식으로 적는다.
2. 목록 화면도 있으면 `list` 블록을 넣어 렌더된 링크의 id를 API 페이지와 대조한다.

```sh
node <skill>/scripts/collect-universe.mjs --config <run>/universe.config.json \
  --base http://localhost:3100 --out <run>/universe.json
```

확인: `total_ids`, 마지막 페이지 크기, 페이지 간 중복 id, `list_vs_api_diffs`(화면에 없는 id, API에 없는 id, 경로를 만들 수 없는 링크). 경로 불가 식별자(`N/A` 티커 등)는 결함 후보다.

## D2. field-map 작성

설계 문서(PRD·design-ui·design-fe)에서 화면 필드마다 다음을 뽑아 `field-map.json`으로 고정한다. `templates/field-map.example.json` 참고.

| 키 | 뜻 |
|---|---|
| `route` | 상세 화면 경로 템플릿 (`{id}`) |
| `ready` | 데이터 영역이 렌더됐다고 볼 셀렉터 |
| `sources` | 원천 API 경로 템플릿. 같은 쿠키로 호출된다 |
| `edge_case_ids` | 표본에 항상 넣을 종목: 대형값, 외화, 데이터 부재, 한글 원문, 정정공시 등 |
| `fields[].field` | `섹션.필드` 이름. 화면의 `data-qa-field`와 같게 |
| `fields[].locator` | 화면 셀렉터. 보이는 노드만 읽는다 |
| `fields[].source`, `path` | 원천과 JSON 경로 (`a.b[0].c`) |
| `fields[].scale_path`, `currency_path` | 원천에 배율·통화가 따로 있을 때 |
| `fields[].display` | `kind`(count/amount/price/percent/date/id/text), `unit_label`, `currency`, `scale`, `max_decimals`, `abbreviate`, `undisclosed`(기본 `—`, `hide`면 숨김 기대), `zero`, `date_format`(`iso`/`long`/`short`), `labels`(코드값 → 화면 라벨, 예 `{"equity": "Equity"}`), `join`(배열 값 구분자, 예 `" · "`) |
| `fields[].hidden_when` | 이 페이지 상태에서는 필드가 없어야 정상 (`["dataset_absent"]`) |
| `fields[].match` | `contains`(기본) 또는 `exact` |
| `states` | 페이지 상태 판별 규칙. 위에서부터 첫 일치 (`missing`/`null`/`empty`/`equals`/`truthy`/`http_error`) |
| `unrendered_scan` | D6에서 원천 키를 훑을 루트와 무시할 접두어 |

표시 규칙의 기본값은 DART 점검 규칙이다(`misread-checklist.md`). 설계 문서에 규칙이 없으면 추정하지 말고 필드에 `"spec_missing": true`를 달고 사용자에게 묻는다.

DB 값까지 대조해야 하는 필드는 대상 레포가 정한 읽기 전용 조회 수단으로 얻은 결과를 `<run>/db-values.json`에 저장하고, `verify-data` 결과의 API 값과 나란히 놓아 리포트에 별도 표로 비교한다(화면 ↔ API ↔ DB 3단 대조). 표본 종목으로 충분하며 DB 쓰기·마이그레이션은 하지 않는다.

## D3. 전수 방문

```sh
node <skill>/scripts/verify-data.mjs --field-map <run>/field-map.json --universe <run>/universe.json \
  --base http://localhost:3100 --out <run> --level full --concurrency 3
node <skill>/scripts/report-data.mjs --out <run> --ledger docs/audits/intent-ledger.md
```

- 기본 viewport 1440×1000, 390×844. 방문마다 HTTP, 최종 URL, pageerror, 콘솔 오류, 실패 요청(외부/내부 구분), 가로 넘침, 필드별 기댓값·화면 값, 상태를 `results.jsonl` 한 줄로 남긴다.
- 상류 5xx·실행 오류는 최대 3회 재시도하고 모든 시도를 남긴다. 중단되면 같은 명령으로 재개한다(통과한 id×viewport는 건너뜀). `--rerun-failed`는 불일치가 있던 방문만 다시 본다.
- 실패한 방문은 전체 페이지 스크린샷을 자동 저장한다(`--screenshots`면 모두).
- 7,000종목 × 2 viewport 규모는 몇 시간 걸린다. 백그라운드로 실행하고 진행률(`[verify-data] n/N`)만 보고한다.

## D4. 상태 분류

`present` / `explicit_none` / `generic` / `dataset_absent` / `filing_absent` / `error`. 요약의 viewport별 상태 분포를 싣는다. 분포가 예상과 크게 다르면(예: 대부분 `dataset_absent`) 원천 연결 문제일 수 있으니 확인 요청으로 올린다. 화면에 `data-qa-state`가 있으면 원천 판별(`page_state`)과 화면 표시(`screen_state`)가 같은지도 본다.

`page_state` 분류는 화면이 상태를 맞게 판별하는지까지만 본다. 각 상태에서 화면이 무엇을 보여 주는지(빈·오류·로딩·권한·대체 데이터)와 `hidden_when` 숨김이 의도된 것인지는 `state-verification.md`의 상태 매트릭스와 숨김 판정으로 확인한다.

## D5. 오해 소지 표기

스크립트는 M01·M02·M03·M04·M05·M06·M09 후보를 찾는다. 요약 표의 후보마다 화면을 열어 문맥을 보고 판정한다. M07·M08·M10·M11·M12는 스크립트가 찾지 못하므로 대표 종목 화면과 설계 문서를 읽고 직접 점검한다. 리포트는 DART 점검 표 형식을 쓴다:

| 영역 | 해당 종목 수 | 실제 발견 예시 | 개선 후 |
|---|---:|---|---|
| Share Repurchases | 55 | 005930 · acquire: 134,779,992 shares | 134.8M shares |

종목 수는 "그 표기가 실제로 발견된 회사 수"이며 고유 사실 수로 읽지 않는다는 주석을 붙인다.

## D6. 렌더링되지 않은 값

1. `report-data`의 `렌더링되지 않은 값` 표: 원천 경로(`source:path`)와 field-map에 없는 화면 필드(`screen:...`).
2. 기존 정책 문서로 설명되는 항목(예: missing topic은 섹션·목차 숨김)은 근거 링크와 함께 `intended`로 분류한다.
3. 나머지는 필드 단위로 묶어 **한 번에** 묻는다(AskUserQuestion, 질문당 최대 4개 항목, 선택지: 의도됨 / 버그 / 다음 Phase). 종목별로 따로 묻지 않는다.
4. 답을 `docs/audits/intent-ledger.md`에 기록한다. `report-data --ledger`가 다음 실행부터 결정을 표시한다.
