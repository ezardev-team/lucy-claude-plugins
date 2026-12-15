# PERF 퍼포먼스 검증 (P1–P6)

## P1. cold·warm은 캐시 계층으로 정의한다

| 계층 | cold | warm | 스크립트 모드 |
|---|---|---|---|
| 서버 인프로세스 캐시 | 우회 (`x-perf-nocache: 1`, 서버 `PERF_NOCACHE=1`) | 1회 예열 후 | `measure-api` `server-cold` / `server-warm` |
| 브라우저 HTTP·JS 캐시 | 새 browser context | 같은 context 재방문 | `measure-web` `browser-cold` / `browser-warm` |
| 클라이언트 Query 캐시 | 하드 로드 | SPA 내부 링크 → 뒤로 가기 재진입 | `measure-web` `query-warm` |

리포트 열 이름에 계층을 붙인다. "cold 1.2s"처럼 계층 없는 표현을 쓰지 않는다.
서버 종류를 반드시 쓴다. dev 서버 값은 운영 수치로 쓰지 않는다. 대상 작업이 build를 금지하면 그 사실과 함께 dev 서버 값만 낸다.

## P2. API

```sh
# 측정 윈도우에서만 서버 env를 켠다 (effective 프로필 `perf.server_env`, 예: PERF_TRACE=1 PERF_NOCACHE=1)
node <skill>/scripts/measure-api.mjs --base http://localhost:3100 --endpoints <run>/endpoints.json \
  --runs 30 --modes server-cold,server-warm --out <run>
```

- 엔드포인트별 p50/p95/max, 응답 바이트, 상태 코드 분포, Server-Timing 지표별 중앙값(`grpc`, `s3`, `app`).
- 인증 API는 `--cookie` 또는 `AUTH_ENABLED=false`. 응답이 401/302면 측정값으로 쓰지 않는다.
- RefreshServing 같은 배치 시간대와 겹치면 표에 표시한다. 측정 후 env를 끈다.

## P3. 웹

```sh
node <skill>/scripts/measure-web.mjs --base http://localhost:3100 \
  --routes /data/sec_filings/funds_etfs/S000006414 --ready "[data-qa-section]" \
  --devices mobile,desktop --runs 3 --api-pattern "/api/" --out <run>
```

TTFB, FCP, LCP, CLS(load 후 관찰 시간 명시), ready(데이터 셀렉터가 보인 시점), 전송 바이트, 문서 Server-Timing. 3회 이상 중앙값.

## P4. 원천 조회와 렌더 비교

| 비교 | 어떻게 | 해석 |
|---|---|---|
| 시간 분해 | API Server-Timing(`grpc`·`s3`·`app`) → TTFB → ready → LCP | 원천 조회가 대부분이면 서빙·쿼리 문제, ready−TTFB가 크면 클라이언트 fetch·렌더 문제 |
| 데이터량 | `--api-pattern`으로 받은 JSON 바이트·값 수 vs 렌더된 `data-qa-field` 수 | 받은 값 대비 렌더 값이 매우 적으면 overfetch 후보 (예: 목록이 쓰지 않는 섹터 분류를 함께 읽던 `64586495`) |

값이 같은지(정합성)는 DATA 모드가 맡는다. 서버 컴포넌트가 서버에서 읽는 데이터는 브라우저에서 보이지 않으므로 Server-Timing과 서버 로그(`[perf-trace]`)로 본다.

## P5. 로딩 처리

라우트마다 **로딩 소유권 표**를 먼저 만든다(코드 읽기):

| 화면 | 로딩 소유권 / 데이터 | 구조와 유지할 셸 | 최초 / 재조회 |
|---|---|---|---|
| 예: IPO 목록 | 서버 page의 listIpoExplorer, 상위 loading | 26/26/16/16/16% 표, lg 아래 카드. 제목·설명·필터 라벨·표 헤더 유지 | 최초만 전체 셸, 필터 transition은 기존 콘텐츠 유지 |

그다음 `loading-skeleton-checklist.md`를 따라 확인한다. 오류 주입이 필요하면 Playwright `page.route`로 해당 API에만 503을 돌려준다(QA 브라우저 안에서만).

## P6. 스켈레톤 ↔ 실제 화면

```sh
node <skill>/scripts/skeleton-hold.mjs --base http://localhost:3100 \
  --routes ipo=/data/sec_filings/ipo_tracker,ipoDetail=/data/sec_filings/ipo_tracker/0002147831/0001213900-26-114455 \
  --viewports 1440x1000,390x1000 --phase after --out <run>
node <skill>/scripts/build-gallery.mjs --dirs <run>/screens --out <run>/gallery.html --title "스켈레톤 전후"
```

- 수정 전 캡처가 필요하면 수정 전 커밋에서 `--phase before`로 먼저 찍는다. 같은 `screens/`에 쌓이면 갤러리가 before/after를 나란히 보여 준다.
- 판정 기준: `held ≥ 1`, 보류 중 가시 busy status 정확히 1개, 넘침 없음, 주요 컨테이너의 x·w 차이 0. y·h 차이는 데이터 길이에 따라 생길 수 있으니 섹션 순서·컬럼·breakpoint가 같은지 스크린샷으로 본다.
- `held = 0`이면 성공으로 세지 않는다. 스트리밍 경계가 없거나 Next 내부 형식이 바뀐 것이다.
- 클라이언트에서 데이터를 불러오는 섹션이 있으면 `--hydrate`를 붙인다. 이때 "완료" 쪽은 보류 없이 새로 연 같은 화면을 끝까지 스크롤한 뒤 가시 busy status가 사라질 때까지(최대 15초) 기다린 결과다. `--hydrate` 없이는 JS가 막혀 클라이언트 섹션이 로드되지 않으므로 완료 쪽 busy 수를 판정에 쓰지 않는다.
- `measure-web`의 `API 응답 상위`는 브라우저가 받은 JSON을 URL별 크기순으로 보여 준다. 화면에 쓰지 않는 큰 응답은 overfetch 후보다.
- 자연 CLS는 `measure-web`의 값만 쓴다. 보류 캡처는 CLS가 아니다.

## 성능 예산

첫 실행은 기준선만 기록한다. 라우트별 예산(API p95, 모바일 LCP, ready)은 기준선을 본 뒤 팀이 합의해 프로필 `perf.budgets`에 넣는다. 예산이 없으면 리포트는 "예산 미정, 기준선 기록"이라고 쓰고 성능을 GO/NO-GO 판정에 쓰지 않는다. 예산이 생긴 뒤에는 초과를 P1, 10% 이내 근접을 P2로 둔다.
