# 화면 미노출 값 의도 원장

`lucy-uiux-qa` DATA 모드 D6 질문의 결정을 기록한다. `report-data.mjs --ledger`가 이 표를 읽어 이미 결정된 항목을 다시 묻지 않는다.
결정 값은 `intended` / `bug` / `next-phase` 중 하나. 원천 구조가 바뀌면 해당 행을 지우고 다시 확인한다.

| 원천 경로 / 화면 필드 | 결정 | 결정자 | 날짜 | 사유·근거 |
|---|---|---|---|---|
| `aggregate:ownership.meta.source_table` | intended | 담당자 | 2026-11-17 | 내부 추적용 메타데이터, 사용자 노출 대상 아님 |
| `aggregate:debt.items[0].covenant` | next-phase | 담당자 | 2026-11-17 | Phase 3 부채 상세에서 노출 예정 |
