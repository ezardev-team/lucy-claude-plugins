---
name: lucy-uiux-qa
description: Lucy 화면(Phase 2 UIUX 등)을 실제 브라우저로 데이터·UI·퍼포먼스·접근성 네 축과 상태별 표시에서 검증하고 리포트한다. 어느 화면·컴포넌트든 상태 매트릭스(데이터 있음·빈 데이터·일부 누락·null/0/음수/극단값·오래된 데이터·로딩·오류·권한 없음·대체 데이터)로 확인하고, 실제 데이터와 구별되지 않는 placeholder·캐시·기본값·mock 값과 조건부 렌더(플래그·역할·데이터 유무·viewport·locale)의 깨진 숨김을 찾으며, 지적은 역할별로 찾아 다른 역할이 증거로 교차 검토한 뒤 보고한다(STATE). 전 종목 화면 값과 API·DB 원천을 설계 문서 기준으로 대조하고, 단위·통화·배율·0과 — 같은 오해 소지 표기와 화면에 안 나오는 값을 찾는다(DATA). 디자인 시스템·Radix 사용 규칙, 중복 컴포넌트, 컬러 토큰·폰트 위계·페이지 위계를 코드와 computed style로 확인한다(UI). cold·warm 캐시 계층별 API·웹 성능, 조회 대비 렌더 시간·데이터량, 로딩·스켈레톤 처리를 측정한다(PERF). WCAG 2.2 AA 기준으로 axe, 이름·라벨·제목 구조, 키보드 순회·포커스 표시·트랩, 320px reflow, 텍스트 간격, reduced motion, 보조기기에서 읽히는 데이터 표기를 확인한다(A11Y). "UIUX QA", "데이터 검증", "전종목 화면 확인", "디자인 시스템 지켰는지", "중복 컴포넌트", "cold/warm 성능", "스켈레톤 검증", "접근성 검증", "a11y", "키보드 접근", "스크린리더", "WCAG", "phase2 QA", "빈 상태", "오류 상태", "로딩 상태", "권한 없을 때", "fallback", "mock 데이터", "조건부 렌더", "교차 검토" 요청에 사용한다.
---

# Lucy UIUX QA

Lucy 웹 Phase 2 UIUX 작업에서 실제로 했던 검증(DART 100종목 숫자 표기 점검, 시설 7,371종목 × 2 viewport 전수 검증, 스켈레톤 감사, catalog/serving 성능 측정, UI 개선 검증)과 같은 기준으로 검증한다.
안내와 리포트는 한국어로 쓴다. 이 스킬은 **관찰과 보고**만 한다. 수정은 사용자가 요청할 때만 하고, 수정 후에는 같은 명령으로 재검증한다.

## 1. 모드와 수준

| 요청 | 모드 | 참고 문서 |
|---|---|---|
| 화면 값이 설계·원천과 같은지, 오해 소지 표기, 안 보이는 값 | **DATA** | `references/data-verification.md`, `references/misread-checklist.md` |
| 디자인 시스템·Radix·중복 컴포넌트·컬러·폰트·위계 | **UI** | `references/ui-verification.md` |
| cold/warm 성능, 조회 vs 렌더, 로딩·스켈레톤 | **PERF** | `references/perf-verification.md`, `references/loading-skeleton-checklist.md` |
| 키보드·스크린리더·대비·확대·reduced motion, WCAG | **A11Y** | `references/a11y-verification.md` |
| 빈·오류·로딩·권한·오래된 데이터·대체 데이터 등 상태별 표시, 조건부 렌더, 숨김이 의도인지 | **STATE** | `references/state-verification.md` |
| "QA 돌려줘", 범위 지정 없음 | **ALL** | 다섯 모드를 서브에이전트로 병렬 실행 후 리포트 하나로 병합 |

STATE는 단독 요청이 아니어도 **모든 모드에서 대상마다 수행한다**(3절). DATA만 요청받아도 대상의 상태 매트릭스를 만든다.
"화면 값 위주로"처럼 한 축을 강조한 요청은 그 모드와 STATE만 실행한다. 다른 모드는 실행하지 않고 리포트 요약에 `범위 밖`으로 쓴다. 강조가 어느 모드인지 애매하면 가정을 리포트에 적고 진행한다.

| 수준 | DATA | UI | PERF | A11Y | STATE |
|---|---|---|---|---|---|
| quick | 대표 3종목 + edge case, 1440만 | 정적 스캔만 | server-warm API, browser-warm 1회 | 정적 A2/A3 + 대표 라우트 `audit-a11y` 1440 | 대표 대상 1개의 매트릭스 9행 전부 분류, 실제 대상·레포 수단으로 되는 상태만 실행, 역할 R1·R2·R5 |
| **standard** (기본) | 균등 표본 30종목 + edge case, 2 viewport | 정적 + computed style | cold/warm API 30회, 웹 3회 중앙값, 스켈레톤 캡처 | 정적 + `audit-a11y`(axe 포함) 2 viewport + 대비·대상 + 키보드 흐름 표 | 대상 전부, 주입 포함 전 상태 실행, 조건별 양쪽 분기, 2 viewport, 역할 R1–R5 |
| full | 전 종목 × 2 viewport (재개 가능) | standard + 320/768/1024 | standard + 오류 주입 + SPA 재진입 + 모바일 | standard + 변경 라우트 전부 + 스크린리더 표본 + A6 수동 표본 | standard + 서로 영향을 주는 조건 쌍, 상태 전이 전부, 320/768/1024 |

리포트 첫 줄에 수준과 분모를 쓴다. quick·standard 결과를 "전수 검증 완료"라고 쓰지 않는다.

## 2. 원칙 (모든 모드 공통, 상세는 `references/principles.md`)

1. 분모를 밝힌다. 전수가 기본이고 표본이면 표본이라고 쓴다.
2. 지어내지 않는다. 빈 데이터에서 수치를 만들지 않고, 배율이 불분명하면 추정하지 않고 플래그만 남긴다.
3. 0, 미공시(—), 데이터셋 부재는 서로 다른 상태다.
4. 측정 조건(서버 종류·캐시·viewport·관찰 시간)을 함께 쓰고, 측정값을 운영 보장으로 해석하지 않는다.
5. 실패 기록은 보존하고 최종 결과와 분리한다. 재시도로 통과한 건은 재시도였다고 쓴다.
6. 못 한 검증은 `미검증`으로 쓴다(인증·DB·환경 제약).
7. 관찰만 한다. 운영 코드·데이터·API 응답은 바꾸지 않고, 로딩 재현은 QA 브라우저 안에서만 보류·주입한다.
8. 실제 UI를 스켈레톤·검사 도구에 맞추지 않는다. 자동 검사 통과를 기준 준수로 표현하지 않는다.
9. 대체 데이터(placeholder·캐시·기본값·mock)는 실제 데이터와 구별되어야 한다. 구별되지 않으면 값이 맞아 보여도 결함이다.
10. 숨김은 의도된 숨김이어야 한다. 안 보이는 요소는 조건의 입력 값과 근거 문서를 확인한 뒤에만 정상으로 쓴다.
11. 보고하는 상태마다 증거가 있고, 지적은 다른 역할이 독립된 증거로 확인한 뒤에만 결함으로 보고한다. 실행하지 못한 상태는 통과가 아니라 `미검증`이다.

스크립트 결과(결정론적 후보)와 LLM 판정(문맥 판단)을 구분해서 쓴다. 스크립트 후보는 코드·화면을 직접 확인한 뒤에만 결함으로 올린다.

## 3. 상태·조건부 렌더·역할 (STATE, 모든 모드 공통)

특정 화면이 아니라 **어느 화면·컴포넌트에나** 적용한다. 표 전체, 판정 기준, 지적 카드 형식, 예시는 `references/state-verification.md`에 있고 실행 전에 반드시 읽는다.

1. **대상 나누기** — 페이지와, 그 안에서 스스로 조회·로딩·오류 처리를 하는 섹션·컴포넌트를 대상으로 나눈다.
2. **상태 매트릭스** — 대상마다 9행을 모두 채운다: S1 데이터 있음, S2 빈 데이터, S3 일부 필드 누락, S4 null·0·음수·극단값, S5 오래된 데이터, S6 로딩, S7 오류, S8 권한 없음, S9 대체 데이터. 행마다 `해당` / `해당 없음(근거)`으로 분류하고, 해당 행은 실제 대상 → 레포 수단 → QA 브라우저 안 주입 순으로 그 상태를 만들어 관찰한다. 빈 데이터·오류·권한 없음·로딩이 같은 모습이면 결함이다.
3. **대체 데이터(S9)** — 원천 대조, 원천 차단, 코드 탐색 세 방법을 모두 써서 찾는다. 대체 값이 실제 값과 구별되지 않게 보이면 P0다.
4. **조건부 렌더** — UI를 보이거나 숨기거나 바꾸는 조건(플래그, 역할, 데이터 유무, viewport, locale)을 조건 표로 만들고 조건마다 참·거짓을 모두 실행한다. 안 보이는 요소는 `의도된 숨김` / `깨진 숨김` / `근거 없는 숨김` / `판정 불가`로 판정한다.
5. **역할** — R1 데이터 정합성, R2 렌더·시각, R3 상호작용·흐름, R4 접근성, R5 반박자. 역할은 STATE 안의 책임이다. 범위 밖 모드의 스크립트(예: DATA만일 때 `audit-a11y`·axe)는 돌리지 않는다. 역할마다 정해진 산출물을 내고 지적은 지적 카드로 쓴다. 서브에이전트를 쓸 수 있으면 역할마다 따로 띄운다.
6. **교차 검토** — 모든 지적은 발견한 역할과 **다른 역할**이 스스로 확보한 증거로 `확인` / `기각` / `판정 불가` 판정한다. 검토자 판정이 나온 뒤 R5가 P0·P1 제안에 반박을 시도한다. 최종 심각도와 같은 원인의 지적 병합은 리포트를 합치는 에이전트가 정하고 바꾼 이유를 적는다. `확인`된 지적만 결함 표에 싣고, 기각과 판정 불가는 지우지 않고 각자의 표에 남긴다.
7. **증거** — 통과를 포함해 `해당` 행과 조건 분기마다 증거(스크린샷, DOM·네트워크 관찰, 재현 절차)를 하나 이상 붙이고 상태를 만든 방법을 적는다. 실행하지 못한 행은 `미검증`(사유, 필요한 것), 코드만 읽은 행은 `미검증(코드 확인만)`이다. 분모는 `해당 m행 중 실행 n행, 미검증 k행`으로 쓴다.

## 4. 공통 흐름

0. **레포 오버레이 해석 (항상 먼저)** — 대상 레포 루트에서 실행한다.
   ```sh
   node <skill>/scripts/lib/overlay.mjs --skill-dir <skill> --repo . --out <run>/effective-profile.json
   ```
   - 범용 기본값(`defaults/config.json`, `defaults/rules.json`)에 대상 레포 `.agents/skill-overlays/lucy-qa/lucy-uiux-qa/overlay.json`을 병합한다. 같은 키·같은 규칙 id는 **레포 값이 이긴다**.
   - 출력 요약(적용 오버레이, 덮어쓴 키, 비활성·대체·추가 규칙)을 리포트 머리에 그대로 옮긴다.
   - 이후 모든 스크립트의 `--profile`은 `<run>/effective-profile.json`이다. `defaults/`를 직접 넘기지 않는다.
   - 레포 `notes.md`(기준 문서, 스택, 토큰·타이포 요약, 레포 예외)를 읽는다. 이 문서 본문과 충돌하면 **notes.md를 따른다**.
   - 오버레이 오류가 나면 병합하지 않고 멈춘 뒤 오류를 보여준다.
   - 오버레이가 없으면 범용 기본값으로 진행하되, 토큰·타이포·래퍼 검사가 비어 UI 결과가 약해진다는 것을 리포트에 쓰고 `overlay.schema.json`에 맞춰 오버레이를 만들자고 제안한다.
1. **범위 선언** — 대상 레포·라우트·설계 문서·universe·base URL·인증 방식·수준을 확정한다. 빠진 것이 있으면 한 번에 묻는다.
   - 대상 레포의 `CLAUDE.md`, `.crew/<project>/config.md`·`gotchas.md`의 금지 작업(예: Next build 금지, DB 쓰기·integration 테스트 금지, 새 env 금지)을 먼저 읽고 따른다. 이 스킬은 그 제약을 덮어쓰지 않는다.
2. **계약 추출** — 설계 문서에서 DATA는 `field-map.json`, UI는 effective 프로필·레포 디자인 문서, PERF는 대상 라우트·엔드포인트·ready 셀렉터를 만든다. 모든 모드에서 대상 목록, 대상별 상태 매트릭스(행 분류와 상태를 만들 방법), 조건 표를 이 단계에서 만들어 `<run>/state-matrix.md`에 둔다. 설계에 없는 규칙은 추정하지 않고 `spec_missing`으로 묻는다.
3. **실행** — `scripts/`로 결정론적 증거(jsonl·json·png)를 모은다. 매트릭스의 `해당` 행과 조건의 양쪽 분기를 실제로 만들어 증거를 남긴다. 주입에 쓴 스크립트·명령은 `<run>/`에 둔다.
4. **판단** — 후보를 코드·화면에서 확인하고 심각도를 매긴다. 오해 소지(M04, M07, M08, M10–M12), 중복 컴포넌트, 접근성 이름·데이터 읽기(A6)는 LLM이 문맥으로 판정한다. 역할(R1–R5)별로 지적 카드를 낸다.
5. **교차 검토** — 지적마다 다른 역할이 독립된 증거로 확인·기각·판정 불가를 정하고, R5가 P0·P1 제안과 증거가 약한 `통과`·`해당 없음`을 반박한다. 이 단계를 건너뛴 지적은 결함 표에 올리지 않는다.
6. **리포트** — `references/report-template.md` 형식. 판정, 분모, 상태 매트릭스, 조건부 렌더, 결함(발견·검토 역할), 기각·확인 필요, 전후 비교, 의도 확인 요청, 미검증, 재현 명령.

## 5. 실행 환경

- Node 18+. Playwright는 **대상 앱 레포에 의존성으로 추가하지 않는다.** 둘 중 하나:
  - `PLAYWRIGHT_MODULE=/abs/path/node_modules/playwright` (이미 설치된 경로)
  - `npm i -g playwright && npx playwright install chromium` 후 `NODE_PATH=$(npm root -g)`
- axe 검사: `audit-a11y.mjs --axe /abs/path/node_modules/axe-core/axe.min.js` (대상 레포 `node_modules`에 있으면 그 경로. notes.md 참고)
- 설치·스크립트 동작 확인: `node scripts/selftest/selftest.mjs` (fixture에 심은 결함과 오버레이 동작 56종을 모두 찾아야 통과. `AXE_PATH`를 주면 axe 포함 57종)
- 인증 화면: 로컬 `AUTH_ENABLED=false` 또는 `--cookie "authjs.session-token=…"`(env `QA_COOKIE`). 쿠키 값을 리포트·로그에 쓰지 않는다. guest가 소개 페이지·로그인 리다이렉트를 보면 데이터 화면 검증으로 세지 않는다.
- DB 원천 대조는 읽기 전용만. 대상 레포가 정한 읽기 전용 조회 수단을 쓰고, 없으면 DB 대조를 `미검증`으로 쓴다.
- 서버 종류를 리포트에 쓴다: dev 서버 / 프로덕션 빌드(`next start`) / 스테이징. 성능 수치는 dev 서버 값을 운영 수치로 쓰지 않는다.

`<skill>`은 이 스킬 디렉터리, `<run>`은 `reports/uiux-qa/<YYYY-MM-DD>-<scope>/`(대상 레포 루트, gitignore 경로)이다.

## 6. 스크립트

| 스크립트 | 단계 | 산출물 |
|---|---|---|
| `collect-universe.mjs --config universe.json` | D1 전 종목 수집, 목록 화면 링크 대조 | `universe.json` |
| `verify-data.mjs --field-map … --universe …` | D3–D6 방문·대조·상태·오해 후보·미렌더 값. jsonl 체크포인트로 재개 | `results.jsonl`, `screens/` |
| `report-data.mjs --out <run> [--ledger docs/audits/intent-ledger.md]` | 집계 | `data-summary.md/json` |
| `scan-ui-static.mjs --repo … --profile …` | U1–U6 코드 스캔, 중복 컴포넌트 후보, A2/A3 정적 접근성 규칙 | `ui-static.md/json` |
| `inspect-computed-style.mjs --routes …` | U5–U7·A7 computed style·대비·투명 토큰·터치 대상 | `ui-computed.md/json` |
| `audit-a11y.mjs --routes … [--axe …]` | A1–A6 axe, 구조·이름, Tab 순회·포커스 표시·가림·트랩, 320px reflow, 텍스트 간격, reduced motion, busy·스켈레톤 노출, 자리표시 기호 | `a11y.md/json` |
| `measure-api.mjs --endpoints …` | P1–P2 server-cold/warm p50/p95, Server-Timing | `perf-api.md/json` |
| `measure-web.mjs --routes …` | P1·P3·P4 browser-cold/warm·query-warm, TTFB/FCP/LCP/CLS/ready, overfetch | `perf-web.md/json` |
| `skeleton-hold.mjs --routes …` | P5–P6 reveal 보류 캡처, 박스 좌표 비교 | `skeleton-<phase>.md/json` |
| `build-gallery.mjs --dirs <run>/screens` | 전후 캡처 단일 HTML | `gallery.html` |

STATE의 상태 만들기는 전용 스크립트가 없다. `verify-data.mjs`의 `states`·`hidden_when`, `skeleton-hold.mjs`(S6), 그리고 Playwright 요청 가로채기로 직접 주입한다(`references/state-verification.md`의 `상태 만들기`).

템플릿: `templates/field-map.example.json`, `universe.example.json`, `endpoints.example.json`, `intent-ledger.example.md`.

## 7. 화면 값 추출 규칙 (`data-qa-field`)

Phase 2 신규 화면은 검증 대상 값에 `data-qa-field="<섹션>.<필드>"`를, 상태 컨테이너에 `data-qa-state="present|explicit_none|generic|dataset_absent|filing_absent|error"`를 붙이는 컨벤션을 따른다. field-map의 `field`와 같은 이름을 쓴다. 기존 화면은 field-map의 `locator`에 CSS 셀렉터를 쓰되 `:visible` 노드만 읽는다(데스크톱·모바일 중복 노드, 숨은 스트리밍 노드 오선택 방지). 속성이 없는 신규 화면은 UI 리포트에 P2로 남긴다.

## 8. 산출물 위치와 의도 원장

- 원시 증거: `<run>/` (gitignore). 공유할 때는 `gallery.html`과 요약 md를 전달한다.
- 추적되는 요약: 대상 레포 `docs/audits/<scope>-<YYYY-MM-DD>.md`.
- 의도 원장: 대상 레포 `docs/audits/intent-ledger.md` (`templates/intent-ledger.example.md`). D6 질문의 답을 기록하고, 다음 실행에서는 원장에 있는 항목을 다시 묻지 않는다. 원천 구조가 바뀐 항목만 재확인한다.

## 9. 판정

| 심각도 | 예 | 판정 |
|---|---|---|
| P0 | 틀린 숫자·배율, 0과 — 혼동, 다른 의미의 집계를 다른 이름으로 표시, 데이터 생성, 렌더 실패·pageerror, 키보드 트랩·핵심 기능 키보드 도달 불가, 실제 데이터와 구별되지 않는 대체 값, 오류·권한 없음을 정상 데이터나 빈 상태로 표시, 권한으로 숨긴 데이터가 응답·DOM에 남음, 조건이 참인데 핵심 정보·기능이 안 보임 | 1건이라도 있으면 **NO-GO** |
| P1 | 통화·기준일 누락, 디자인 시스템 위반, 중복 컴포넌트, 대비 미달, 이름 없는 컨트롤·라벨 없는 입력, 포커스 표시 없음·가려짐, 320px 넘침, 스켈레톤 불일치, 재조회 오류 시 DOM 소실, 설명 없는 빈 화면, 기준 시각 없는 오래된 값, 끝나지 않는 로딩, 다시 시도할 방법 없는 오류, 교체된 UI의 정보·기능 누락 | **CONDITIONAL-GO** + 수정 계획 |
| P2 | 축약 개선, 미세 간격, 예산 근접, `data-qa-field` 누락, 제목 단계 건너뜀 | 기록 |
| 미검증 | 인증·DB·환경 제약, 실제 스크린리더, 만들지 못한 상태·조건 분기, 코드만 읽은 판단 | 항상 표시. 통과로 세지 않는다. 핵심 경로가 미검증이거나 핵심 경로 대상의 S7·S8·S9가 미검증이면 GO를 내지 않는다 |

## 10. 보정

스킬을 고치면 `references/golden-set.md`의 골든셋을 다시 돌려 과거 결함을 재현하는지 확인한다. 사용자의 직접 리뷰에서만 나온 지적은 일반화할 수 있으면 체크리스트·스캔 규칙·원칙에 사례와 함께 추가하고, 레포 특수 사항이면 그 레포 오버레이(`overlay.json` 값, `notes.md` 문맥)나 원장에 남긴다. 레포 값을 이 스킬의 `defaults/`나 본문에 넣지 않는다.
