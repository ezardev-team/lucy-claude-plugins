# 골든셋 (스킬 보정·회귀)

스킬이 과거 lucy-landing에서 사람이 찾은 결함을 다시 찾는지 확인한다. 스킬·스캔 규칙·체크리스트를 바꾸면 다시 돌린다.

## 자동 (스크립트만으로 재현)

| 사례 | 준비 | 기대 결과 | 상태 |
|---|---|---|---|
| fixture 56종 결함·오버레이 동작 (DATA·UI·PERF·A11Y, 레포 규칙 비활성·심각도 대체) | `node scripts/selftest/selftest.mjs` (`AXE_PATH` 지정 시 57종) | 56/56 PASS | 2026-11-23 통과 (axe 포함 57/57) |
| topics 유령 토큰 (`1b210776`, `ed101250` QA 커밋) | 아래 명령 | `U4-unknown-token-class` `text-text-strong`, `U4-undefined-var` `--surface`·`--text-secondary`·`--text-primary` | 2026-11-17 재현 (변수 8건, 클래스 9건), 2026-11-20 오버레이 기반 프로필로 동일 재현 |

```sh
G=$(mktemp -d); cd /path/to/lucy-landing   # 레포 오버레이가 있는 체크아웃
node <skill>/scripts/lib/overlay.mjs --skill-dir <skill> --repo . --out "$G/profile.json"
git archive 1b210776^ src | tar -x -C "$G"
F=$(git show --name-only --format= 1b210776 ed101250 | sort -u | tr '\n' ',')
node <skill>/scripts/scan-ui-static.mjs --repo "$G" --profile "$G/profile.json" --files "$F" --out "$G/out"
```

## 반자동 (서버 실행 필요)

수정 전 커밋을 체크아웃해 서버를 띄우고 스킬을 돌린다. 기대 결과는 각 문서에 사람이 기록한 결함이다.

| 사례 | 근거 문서 | 모드 | 스킬이 찾아야 하는 것 |
|---|---|---|---|
| DART 100종목 숫자 표기 | `docs/audits/dart-number-display-2026-11-02.md` | DATA | 7개 영역 축약·통화 문제(M01·M02), 005830 scale 플래그(M04), 자사주·보유량 집계 의미(M07) |
| 시설 전수 | `docs/facilities-verification.md` | DATA | 상태 5분류 분포, `N/A` 티커 경로 오류(D1), ACT 계층 재합산 금지(M11) |
| 스켈레톤 감사 | `docs/skeleton-audit-2026-11-03.md` | PERF | IPO 표 컬럼 불일치·모바일 행 누락, 하위 fallback 가시 문장으로 인한 이동, Finder Popular 행 누락 |
| UI 개선 | `docs/ui-improvement-verification.md` | UI·A11Y | text-faint 대비, Tabs에 패널 없음(→ToggleGroup), 전역 포커스 제외 |
| 접근성 개선 | `docs/design-system.md` 개선 표 P2 행 | A11Y | 본문 바로가기 없음(A3 skip link), 계정 disclosure의 menu 역할 오용, 스크롤 미리보기 키보드 진입 불가, JSON 9px |
| Benchmark | `docs/benchmark.md` | DATA·UI | Accuracy vs Correctness 혼동(M10), 표 최소 폭 초과로 테두리 어긋남 |

## 운영 중 추가

사용자의 직접 리뷰에서만 나온 지적은 여기에 행으로 추가하고(날짜·화면·지적·반영한 규칙), 해당 규칙이 다음 실행에서 그 지적을 잡는지 확인한다.

| 날짜 | 화면 | 사용자 지적 | 반영 위치 | 재현 확인 |
|---|---|---|---|---|
