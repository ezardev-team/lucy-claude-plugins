#!/usr/bin/env node
// Aggregate verify-data results.jsonl into data-summary.md / data-summary.json.
// Uses the latest record per id × viewport; earlier failed attempts are counted as retries,
// never hidden. Items already decided in the intent ledger are marked, not re-asked.
//
//   node report-data.mjs --out reports/uiux-qa/<run>/ [--ledger docs/audits/intent-ledger.md]
import fs from "node:fs";
import path from "node:path";
import { mdTable, parseArgs, readJsonl, writeFile } from "./lib/common.mjs";

const args = parseArgs(process.argv.slice(2));
if (!args.out) throw new Error("--out is required");
const rows = readJsonl(path.join(args.out, "results.jsonl")).filter(r => r.id);
const meta = fs.existsSync(path.join(args.out, "run-meta.json")) ? JSON.parse(fs.readFileSync(path.join(args.out, "run-meta.json"), "utf8")) : {};

// Ledger: markdown table rows "| field_or_path | decision | ... |" (decision: intended|bug|next-phase)
const ledger = new Map();
if (args.ledger && fs.existsSync(args.ledger)) {
  for (const line of fs.readFileSync(args.ledger, "utf8").split("\n")) {
    const cells = line.split("|").map(c => c.trim());
    if (cells.length > 3 && /^(intended|bug|next-phase)$/.test(cells[2])) ledger.set(cells[1].replace(/`/g, ""), cells[2]);
  }
}

const attempts = new Map();
const latest = new Map();
for (const r of rows) {
  const key = `${r.id}@${r.viewport}`;
  attempts.set(key, (attempts.get(key) ?? 0) + 1);
  latest.set(key, r);
}
const finals = [...latest.values()];
const ids = new Set(finals.map(r => r.id));
const passed = finals.filter(r => r.passed);
const errored = finals.filter(r => r.error);
const retried = [...attempts].filter(([, n]) => n > 1).map(([k]) => k);

const stateByViewport = {};
for (const r of finals) {
  const vp = (stateByViewport[r.viewport] ??= {});
  vp[r.page_state ?? "error"] = (vp[r.page_state ?? "error"] ?? 0) + 1;
}

// Field mismatches grouped by field: distinct ids + examples.
const mismatch = new Map();
for (const r of finals)
  for (const f of r.fields || [])
    if (f.ok === false) {
      const m = mismatch.get(f.field) ?? { ids: new Set(), examples: [] };
      m.ids.add(r.id);
      if (m.examples.length < 3) m.examples.push(`${r.id}@${r.viewport}: 기대 "${f.expected}" / 화면 "${f.rendered ?? "(없음)"}" (${f.reason})`);
      mismatch.set(f.field, m);
    }

// Misread candidates grouped by code+field (DART audit table format).
const misread = new Map();
for (const r of finals)
  for (const c of r.misread || []) {
    const key = `${c.code}|${c.field ?? "-"}`;
    const m = misread.get(key) ?? { code: c.code, field: c.field, note: c.note ?? "", ids: new Set(), example: null };
    m.ids.add(r.id);
    m.example ??= `${r.id} · ${c.field}: ${c.text}`;
    misread.set(key, m);
  }

// Unrendered source values (D6).
const unrendered = new Map();
for (const r of finals)
  for (const p of [...(r.unrendered || []), ...(r.unmapped_screen_fields || []).map(f => `screen:${f}`)]) {
    const m = unrendered.get(p) ?? { ids: new Set() };
    m.ids.add(r.id);
    unrendered.set(p, m);
  }

const externalFailures = finals.filter(r => (r.failed_requests || []).some(f => f.external)).length;
const pageErrors = finals.filter(r => r.page_errors?.length);
const overflow = finals.filter(r => r.overflow);

const summary = {
  meta,
  denominator: {
    universe_size: meta.universe_size ?? null,
    ids_visited: ids.size,
    visits: finals.length,
    passed: passed.length,
    failed: finals.length - passed.length - errored.length,
    errored: errored.length,
    retried_visits: retried.length,
  },
  state_by_viewport: stateByViewport,
  mismatches: [...mismatch].map(([field, m]) => ({ field, ids: m.ids.size, examples: m.examples })),
  misread: [...misread.values()].map(m => ({ code: m.code, field: m.field, note: m.note, ids: m.ids.size, example: m.example })),
  unrendered: [...unrendered].map(([p, m]) => ({ path: p, ids: m.ids.size, ledger: ledger.get(p) ?? null })),
  page_errors: pageErrors.map(r => ({ id: r.id, viewport: r.viewport, errors: r.page_errors.slice(0, 2) })),
  overflow: overflow.map(r => `${r.id}@${r.viewport}`),
  visits_with_external_request_failures: externalFailures,
};

const d = summary.denominator;
const md = [
  `# DATA 검증 요약`,
  "",
  `- 수준: ${meta.level ?? "?"} · base: \`${meta.base ?? "?"}\` · viewport: ${(meta.viewports || []).join(", ")}`,
  `- 분모: universe ${d.universe_size ?? "?"} 중 ${d.ids_visited}개 id 방문, 최종 방문 ${d.visits}회 (id × viewport)`,
  `- 결과: 통과 ${d.passed} · 실패 ${d.failed} · 실행 오류 ${d.errored} · 재시도한 방문 ${d.retried_visits} (원본 실패 기록은 results.jsonl에 보존)`,
  d.universe_size && d.ids_visited < d.universe_size ? `- **표본 검증**: 전체 ${d.universe_size}개 중 ${d.ids_visited}개. 전수 검증 결과로 쓰지 않는다.` : "",
  "",
  "## 상태 분류 (D4)",
  "",
  mdTable(["viewport", ...new Set(Object.values(stateByViewport).flatMap(Object.keys))], Object.entries(stateByViewport).map(([vp, s]) => [vp, ...[...new Set(Object.values(stateByViewport).flatMap(Object.keys))].map(k => s[k] ?? 0)])),
  "",
  "## 설계 대비 불일치",
  "",
  summary.mismatches.length ? mdTable(["필드", "해당 종목 수", "예시"], summary.mismatches.map(m => [m.field, m.ids, m.examples.join("<br>")])) : "불일치 없음",
  "",
  "## 오해 소지 후보 (D5, 스크립트 탐지 — 문맥 판정 전)",
  "",
  "종목 수는 해당 표기가 실제로 발견된 회사 수이며 고유 사실 수가 아니다.",
  "",
  summary.misread.length ? mdTable(["코드", "필드", "해당 종목 수", "실제 발견 예시", "메모"], summary.misread.map(m => [m.code, m.field, m.ids, m.example, m.note])) : "후보 없음",
  "",
  "## 렌더링되지 않은 값 (D6)",
  "",
  summary.unrendered.length ? mdTable(["원천 경로 / 화면 필드", "해당 종목 수", "원장 결정"], summary.unrendered.map(u => [u.path, u.ids, u.ledger ?? "**확인 필요**"])) : "없음",
  "",
  "## 실행 오류·화면 오류",
  "",
  `- pageerror 방문: ${pageErrors.length}, 가로 넘침: ${overflow.length}, 외부 요청 실패가 있었던 방문: ${externalFailures} (기능 결함과 구분)`,
  ...errored.slice(0, 20).map(r => `- ${r.id}@${r.viewport}: ${r.error}`),
  "",
].filter(line => line !== undefined).join("\n");

writeFile(path.join(args.out, "data-summary.json"), summary);
writeFile(path.join(args.out, "data-summary.md"), md);
console.log(md);
