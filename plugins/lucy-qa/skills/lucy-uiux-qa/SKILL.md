---
name: lucy-uiux-qa
description: Lucy 화면(Phase 2 UIUX 등)을 실제 브라우저로 데이터·UI·퍼포먼스·접근성 네 축에서 검증하고 리포트한다. 전 종목 화면 값과 API·DB 원천을 설계 문서 기준으로 대조하고, 단위·통화·배율·0과 — 같은 오해 소지 표기와 화면에 안 나오는 값을 찾는다(DATA). 디자인 시스템·Radix 사용 규칙, 중복 컴포넌트, 컬러 토큰·폰트 위계·페이지 위계를 코드와 computed style로 확인한다(UI). cold·warm 캐시 계층별 API·웹 성능, 조회 대비 렌더 시간·데이터량, 로딩·스켈레톤 처리를 측정한다(PERF). WCAG 2.2 AA 기준으로 axe, 이름·라벨·제목 구조, 키보드 순회·포커스 표시·트랩, 320px reflow, 텍스트 간격, reduced motion, 보조기기에서 읽히는 데이터 표기를 확인한다(A11Y). "UIUX QA", "데이터 검증", "전종목 화면 확인", "디자인 시스템 지켰는지", "중복 컴포넌트", "cold/warm 성능", "스켈레톤 검증", "접근성 검증", "a11y", "키보드 접근", "스크린리더", "WCAG", "phase2 QA" 요청에 사용한다.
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
| "QA 돌려줘", 범위 지정 없음 | **ALL** | 네 모드를 서브에이전트로 병렬 실행 후 리포트 하나로 병합 |

| 수준 | DATA | UI | PERF | A11Y |
|---|---|---|---|---|
| quick | 대표 3종목 + edge case, 1440만 | 정적 스캔만 | server-warm API, browser-warm 1회 | 정적 A2/A3 + 대표 라우트 `audit-a11y` 1440 |
| **standard** (기본) | 균등 표본 30종목 + edge case, 2 viewport | 정적 + computed style | cold/warm API 30회, 웹 3회 중앙값, 스켈레톤 캡처 | 정적 + `audit-a11y`(axe 포함) 2 viewport + 대비·대상 + 키보드 흐름 표 |
| full | 전 종목 × 2 viewport (재개 가능) | standard + 320/768/1024 | standard + 오류 주입 + SPA 재진입 + 모바일 | standard + 변경 라우트 전부 + 스크린리더 표본 + A6 수동 표본 |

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

스크립트 결과(결정론적 후보)와 LLM 판정(문맥 판단)을 구분해서 쓴다. 스크립트 후보는 코드·화면을 직접 확인한 뒤에만 결함으로 올린다.

## 3. 공통 흐름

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
2. **계약 추출** — 설계 문서에서 DATA는 `field-map.json`, UI는 effective 프로필·레포 디자인 문서, PERF는 대상 라우트·엔드포인트·ready 셀렉터를 만든다. 설계에 없는 규칙은 추정하지 않고 `spec_missing`으로 묻는다.
3. **실행** — `scripts/`로 결정론적 증거(jsonl·json·png)를 모은다.
4. **판단** — 후보를 코드·화면에서 확인하고 심각도를 매긴다. 오해 소지(M04, M07, M08, M10–M12), 중복 컴포넌트, 접근성 이름·데이터 읽기(A6)는 LLM이 문맥으로 판정한다.
5. **리포트** — `references/report-template.md` 형식. 판정, 분모, 결함, 전후 비교, 의도 확인 요청, 미검증, 재현 명령.

## 4. 실행 환경

- Node 18+. Playwright는 **대상 앱 레포에 의존성으로 추가하지 않는다.** 둘 중 하나:
  - `PLAYWRIGHT_MODULE=/abs/path/node_modules/playwright` (이미 설치된 경로)
  - `npm i -g playwright && npx playwright install chromium` 후 `NODE_PATH=$(npm root -g)`
- axe 검사: `audit-a11y.mjs --axe /abs/path/node_modules/axe-core/axe.min.js` (대상 레포 `node_modules`에 있으면 그 경로. notes.md 참고)
- 설치·스크립트 동작 확인: `node scripts/selftest/selftest.mjs` (fixture에 심은 결함과 오버레이 동작 56종을 모두 찾아야 통과. `AXE_PATH`를 주면 axe 포함 57종)
- 인증 화면: 로컬 `AUTH_ENABLED=false` 또는 `--cookie "authjs.session-token=…"`(env `QA_COOKIE`). 쿠키 값을 리포트·로그에 쓰지 않는다. guest가 소개 페이지·로그인 리다이렉트를 보면 데이터 화면 검증으로 세지 않는다.
- DB 원천 대조는 읽기 전용만. 대상 레포가 정한 읽기 전용 조회 수단을 쓰고, 없으면 DB 대조를 `미검증`으로 쓴다.
- 서버 종류를 리포트에 쓴다: dev 서버 / 프로덕션 빌드(`next start`) / 스테이징. 성능 수치는 dev 서버 값을 운영 수치로 쓰지 않는다.

`<skill>`은 이 스킬 디렉터리, `<run>`은 `reports/uiux-qa/<YYYY-MM-DD>-<scope>/`(대상 레포 루트, gitignore 경로)이다.

## 5. 스크립트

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

템플릿: `templates/field-map.example.json`, `universe.example.json`, `endpoints.example.json`, `intent-ledger.example.md`.

## 6. 화면 값 추출 규칙 (`data-qa-field`)

Phase 2 신규 화면은 검증 대상 값에 `data-qa-field="<섹션>.<필드>"`를, 상태 컨테이너에 `data-qa-state="present|explicit_none|generic|dataset_absent|filing_absent|error"`를 붙이는 컨벤션을 따른다. field-map의 `field`와 같은 이름을 쓴다. 기존 화면은 field-map의 `locator`에 CSS 셀렉터를 쓰되 `:visible` 노드만 읽는다(데스크톱·모바일 중복 노드, 숨은 스트리밍 노드 오선택 방지). 속성이 없는 신규 화면은 UI 리포트에 P2로 남긴다.

## 7. 산출물 위치와 의도 원장

- 원시 증거: `<run>/` (gitignore). 공유할 때는 `gallery.html`과 요약 md를 전달한다.
- 추적되는 요약: 대상 레포 `docs/audits/<scope>-<YYYY-MM-DD>.md`.
- 의도 원장: 대상 레포 `docs/audits/intent-ledger.md` (`templates/intent-ledger.example.md`). D6 질문의 답을 기록하고, 다음 실행에서는 원장에 있는 항목을 다시 묻지 않는다. 원천 구조가 바뀐 항목만 재확인한다.

## 8. 판정

| 심각도 | 예 | 판정 |
|---|---|---|
| P0 | 틀린 숫자·배율, 0과 — 혼동, 다른 의미의 집계를 다른 이름으로 표시, 데이터 생성, 렌더 실패·pageerror, 키보드 트랩·핵심 기능 키보드 도달 불가 | 1건이라도 있으면 **NO-GO** |
| P1 | 통화·기준일 누락, 디자인 시스템 위반, 중복 컴포넌트, 대비 미달, 이름 없는 컨트롤·라벨 없는 입력, 포커스 표시 없음·가려짐, 320px 넘침, 스켈레톤 불일치, 재조회 오류 시 DOM 소실 | **CONDITIONAL-GO** + 수정 계획 |
| P2 | 축약 개선, 미세 간격, 예산 근접, `data-qa-field` 누락, 제목 단계 건너뜀 | 기록 |
| 미검증 | 인증·DB·환경 제약, 실제 스크린리더 | 항상 표시. 핵심 경로가 미검증이면 GO를 내지 않는다 |

## 9. 보정

스킬을 고치면 `references/golden-set.md`의 골든셋을 다시 돌려 과거 결함을 재현하는지 확인한다. 사용자의 직접 리뷰에서만 나온 지적은 일반화할 수 있으면 체크리스트·스캔 규칙·원칙에 사례와 함께 추가하고, 레포 특수 사항이면 그 레포 오버레이(`overlay.json` 값, `notes.md` 문맥)나 원장에 남긴다. 레포 값을 이 스킬의 `defaults/`나 본문에 넣지 않는다.
