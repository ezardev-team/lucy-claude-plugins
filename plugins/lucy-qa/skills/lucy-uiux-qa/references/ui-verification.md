# UI 디자인 시스템 검증 (U1–U7)

정적 스캔(코드)과 브라우저 측정(computed style) 두 층으로 본다. 코드에 토큰을 썼어도 브라우저에서 투명·상속 fallback이 되는 경우가 실제로 있었다(과거 사례 `1b210776` `bg-[var(--surface)]` 투명 fallback, `ed101250` 존재하지 않는 `text-text-strong`).

기준 문서는 레포 오버레이의 `design_docs`가 가리키는 레포 문서다. `overlay.json`은 스캔용 기계 판독 값(범용 기본값과 다른 것만), `notes.md`는 판정 기준 요약이다. 디자인 문서가 오버레이보다 새로우면 대상 레포의 오버레이를 먼저 갱신한다. 스크립트는 Step 0이 만든 effective 프로필만 읽는다.

## 실행

```sh
# 정적: 기본은 base...HEAD 변경 파일 + 작업 트리. 전체는 --all
node <skill>/scripts/scan-ui-static.mjs --repo . --profile <run>/effective-profile.json \
  --base origin/master --out <run>

# 브라우저: 변경 컴포넌트를 소비하는 라우트
node <skill>/scripts/inspect-computed-style.mjs --profile <run>/effective-profile.json \
  --base http://localhost:3100 --routes /pricing,/data/sec_filings/funds_etfs \
  --viewports 1440x1000,390x844 --out <run>
```

full 수준은 `--viewports 1440x1000,1024x900,768x1000,390x844,320x800`를 쓴다. axe·키보드·스크린리더는 A11Y 모드(`a11y-verification.md`)가 맡는다.

## 단계

| 단계 | 확인 | 스크립트 규칙 / 측정 | 판정 |
|---|---|---|---|
| U1 인벤토리 | 신규·변경 컴포넌트, 소비 라우트 | git diff | 소비 라우트를 브라우저 측정 대상에 넣는다 |
| U2 Primitive | Tabs는 실제 탭-패널에만, 결과를 바꾸는 필터는 ToggleGroup. disclosure는 Collapsible, 모달은 Dialog 계열. Radix Themes·다른 headless 라이브러리 금지. Button 기본 `type="button"`, 제출은 `type="submit"`, 이동은 `asChild`+Link | `U2-tabs-without-panel`, `U2-banned-import`, `U2-bypass-wrapper`, `U2-button-no-type`, `U2-submit-type` | 래퍼 우회는 래퍼가 그 기능을 지원하는지 확인 후 판정 |
| U3 중복 컴포넌트 | `components/ui/*`와 기능이 겹치는 신규 컴포넌트 | 이름·props·JSX·스타일 유사도, `U3-duplicate-breadcrumb`, `U3-raw-table` | 아래 판정 절차 |
| U4 컬러 | 역할 토큰만 사용, 원시 hex/rgb 금지(허용 경로 제외), 정의되지 않은 변수·토큰 클래스 금지, 색만으로 상태 표시 금지 | `U4-raw-color`, `U4-undefined-var`, `U4-unknown-token-class`, `U4-palette-class` + 브라우저 `transparent_token_bg` | 미정의 토큰은 실제 렌더 결과(투명·상속)를 브라우저로 확인 |
| U5 타이포 | 역할 클래스 사용, 임의 크기 금지, 페이지당 H1 하나, 라벨류 `text-label`, 숫자 표 `tabular-nums` | `U5-arbitrary-type`, `U5-inline-font-size`, `U5-multiple-h1` + 브라우저 `role_mismatch`, `off_scale` | computed 크기·행간·굵기가 역할 표와 다르면 덮어쓴 곳을 찾는다 |
| U6 컴포넌트 위계 | PageContainer → Breadcrumb(유일 구현) → page-header → 섹션 → Card/Table. 상위 셸이 간격을 소유하면 내부는 `spacing="none"`. 영역당 브랜드 CTA 하나 | `U6-arbitrary-spacing` + 스크린샷 | 중복 여백·외곽 폭 차이는 박스 좌표로 확인 |
| U7 대비·반응형 | 대비 4.5:1 / 큰 글자 3:1 / 컨트롤·포커스 3:1, 모바일 대상 44px(최소 24px), viewport별 넘침 없음, pageerror 없음 | 브라우저 `contrast_fail`, `small_targets`, `overflow` | 같은 측정값을 A11Y의 A7로도 쓴다. 한 결함은 리포트에 한 번만 싣는다 |

### U3 중복 컴포넌트 판정

1. `ui-static.md`의 후보마다 신규 파일과 후보 `ui/*` 파일을 나란히 읽는다.
2. 다음 중 하나로 분류한다.
   - **재사용 가능**: 기존 컴포넌트의 props로 같은 결과가 나온다 → P1, 교체 제안
   - **기존 확장 필요**: variant·prop 하나를 추가하면 된다 → P1, 확장 제안
   - **정당한 신규**: 의미·상호작용이 다르다 → 기록만, 기존과 다른 점 한 줄
3. 점수가 낮아도 이름에 `Badge/Chip/Tag/Pill/Card/Table/Tabs/Skeleton/Breadcrumb/Tooltip/Dialog/Drawer`가 있는 신규 파일은 카탈로그를 직접 훑는다.

## 스캔 결과 읽는 법

- 정적 스캔은 정규식 근사다. 문자열 안 색상, 동적 클래스, 조건부 렌더는 놓치거나 오탐할 수 있다. 모든 후보는 코드를 열어 확인한다.
- `--all` 전체 스캔은 기존 부채를 보여 준다. Phase 2 리뷰의 판정에는 **변경 파일 결과만** 쓰고, 전체 결과는 참고로만 첨부한다.
- 허용 예외(차트 시리즈, 지도, Canvas, 공시 원문, 블로그 편집 팔레트, 이메일 HTML, OG 이미지)는 프로필 `raw_color_allowed`에 있다. 새 예외는 사용자 확인 후 프로필에 추가한다.
