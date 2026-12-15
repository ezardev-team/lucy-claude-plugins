# lucy-qa

Lucy 화면(Phase 2 UIUX 등)을 실제 브라우저로 검증하는 QA 플러그인입니다. lucy-landing에서 했던 검증(DART 100종목 숫자 표기 점검, 시설 7,371종목 전수 검증, 스켈레톤 감사, catalog/serving 성능 측정, UI 개선 검증, 접근성 개선)의 기준을 스킬·체크리스트·스크립트로 옮겨서 팀원 누구나 같은 기준으로 검증하도록 합니다.

## 설치

```bash
claude plugin marketplace add ezardev-team/lucy-claude-plugins
claude plugin install lucy-qa@lucydata
```

Playwright는 대상 앱 레포의 의존성으로 추가하지 않습니다. 한 번만 전역 설치하거나 이미 설치된 경로를 지정합니다.

```bash
npm i -g playwright && npx playwright install chromium
export NODE_PATH=$(npm root -g)
# 또는
export PLAYWRIGHT_MODULE=/abs/path/to/node_modules/playwright
```

설치 확인: 스킬 디렉터리에서 `node scripts/selftest/selftest.mjs` (fixture에 심은 결함과 오버레이 동작 56종을 모두 찾으면 통과. `AXE_PATH=/abs/path/axe.min.js`를 주면 axe 포함 57종).

## 스킬

### `lucy-uiux-qa`

| 모드 | 확인 내용 |
|---|---|
| DATA | 전 종목 × 2 viewport 방문, 화면 값 ↔ 원천(API·DB) + 설계 표시 규칙 대조, 상태 분류(0 / — / 데이터셋 부재), 오해 소지 표기 M01–M12, 화면에 안 나오는 원천 값의 의도 확인과 원장 기록 |
| UI | Radix Primitives·`components/ui` 사용 규칙, 중복 컴포넌트 후보, 역할 토큰·유령 토큰·원시 색상, 타이포 역할과 computed style, 페이지 위계, 대비·터치 대상 |
| PERF | 캐시 계층별 cold/warm(server / browser / query), API p50/p95와 Server-Timing, TTFB·FCP·LCP·CLS·ready, 조회 vs 렌더 시간·데이터량, 로딩 소유권, 스켈레톤 ↔ 실제 화면 박스 비교 |
| A11Y | WCAG 2.2 AA: axe, lang·title·landmark·제목 단계·alt·컨트롤 이름·입력 라벨·표 헤더, Tab 순회(skip link, 포커스 표시·가림, 키보드 트랩), 320px reflow, 텍스트 간격, reduced motion, busy·스켈레톤 노출, `—`처럼 보조기기에서 안 읽히는 데이터 표기, 대비·터치 대상, 키보드 흐름·스크린리더 표본 |
| STATE | 화면·컴포넌트마다 상태 매트릭스(데이터 있음·빈 데이터·일부 필드 누락·null/0/음수/극단값·오래된 데이터·로딩·오류·권한 없음·대체 데이터), 실제 데이터와 구별되지 않는 placeholder·캐시·기본값·mock 값, 조건부 렌더 양쪽 분기와 숨김 판정, 역할 5개(데이터 정합성·렌더·흐름·접근성·반박자)의 교차 검토. 모든 모드에서 함께 수행 |
| ALL | 다섯 모드 병렬 실행 후 리포트 하나로 병합 |

수준: quick / standard(기본) / full. 리포트는 GO / CONDITIONAL-GO / NO-GO 판정, 분모, 상태 매트릭스, 조건부 렌더, 교차 검토를 거친 결함, 전후 비교, 의도 확인 요청, 미검증 항목, 재현 명령을 담습니다. 실행하지 못한 상태는 통과가 아니라 미검증으로 씁니다.

사용 예:

```
lucy-landing의 IPO 상세 화면 데이터 전 종목 검증해줘 (full)
이 브랜치 UI가 디자인 시스템 지켰는지, 중복 컴포넌트 없는지 봐줘
펀드 상세 cold/warm 성능이랑 스켈레톤 확인해줘
이 화면 접근성 검증해줘 (키보드·스크린리더)
이 카드 빈 상태·오류·권한 없을 때 어떻게 보이는지, mock이나 기본값이 실제 값처럼 나오는 데 없는지 봐줘
phase2 화면 QA 돌려줘
```

## 화면 쪽 컨벤션

Phase 2 신규 화면은 검증 대상 값에 `data-qa-field="<섹션>.<필드>"`, 상태 컨테이너에 `data-qa-state="present|explicit_none|generic|dataset_absent|filing_absent|error"`를 붙입니다. field-map과 1:1로 이어져 추출이 레이아웃 변경에 깨지지 않습니다.

## 산출물

- 원시 증거: 대상 레포 `reports/uiux-qa/<YYYY-MM-DD>-<scope>/` (gitignore 권장) — `results.jsonl`, 요약 md/json, 스크린샷, `gallery.html`
- 상태 매트릭스·조건 표: `<run>/state-matrix.md`, 주입 스크립트도 같은 폴더
- 요약 리포트: 대상 레포 `docs/audits/<scope>-<YYYY-MM-DD>.md`
- 의도 원장: 대상 레포 `docs/audits/intent-ledger.md`

## 레포 오버레이

이 스킬은 범용 + 레포 오버레이(`generic+overlay`) 스킬입니다. 범용 기본값은 스킬의 `defaults/config.json`·`defaults/rules.json`에 있고, 레포별 기준(토큰, 타이포 역할, `components/ui` 래퍼, 허용 예외, 성능 env, 접근성 설정)은 **대상 레포**에 둡니다.

```
<대상 레포>/.agents/skill-overlays/lucy-qa/lucy-uiux-qa/
  overlay.json   # 범용 기본값과 다른 값만. 같은 키·규칙 id는 레포 값이 우선
  notes.md       # 기준 문서, 스택, 레포 예외. 스킬 본문과 충돌하면 이 문서가 우선
```

- 스킬은 실행 첫 단계에서 `scripts/lib/overlay.mjs`로 병합한 `effective-profile.json`을 만들고, 모든 스크립트가 이 파일을 읽습니다. 바꿀 수 있는 키는 `overlay.schema.json`에 있습니다.
- 규칙은 id로 끄거나(`rules.disable`) 심각도를 바꾸거나(`rules.replace`) 레포 규칙을 더합니다(`rules.add`). 규칙 목록은 `defaults/rules.json`.
- 새 레포 오버레이는 `overlay.schema.json`의 키에 맞춰 위 경로에 직접 작성합니다. 오버레이가 없으면 범용 기본값으로 동작하지만 토큰·타이포·래퍼 검사가 비어 UI 결과가 약해집니다.

## 제약

- 관찰과 보고만 합니다. 운영 코드·데이터·API 응답을 바꾸지 않고, 로딩 보류·오류 주입은 QA 브라우저 안에서만 합니다.
- DB는 읽기 전용 조회만 사용합니다.
- 대상 레포의 금지 작업(build 금지, DB 쓰기 금지 등)을 따릅니다.
- 쿠키·토큰 값을 리포트나 로그에 쓰지 않습니다.
