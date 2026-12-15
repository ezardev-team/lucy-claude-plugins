#!/usr/bin/env node
// Self-test: runs every script against a local fixture with planted defects and checks that
// each defect is reported. Use after install or after changing a script.
//
//   PLAYWRIGHT_MODULE=/abs/path/node_modules/playwright node scripts/selftest/selftest.mjs [--keep]
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { start } from "./fixture-server.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const scripts = path.resolve(here, "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "lucy-uiux-qa-selftest-"));
const server = await start();
const base = `http://127.0.0.1:${server.address().port}`;
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};
// Async on purpose: the fixture server lives in this process and must keep serving.
const run = (script, args) => promisify(execFile)(process.execPath, [path.join(scripts, script), ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const json = file => JSON.parse(fs.readFileSync(path.join(work, file), "utf8"));
const write = (file, data) => {
  fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
  fs.writeFileSync(path.join(work, file), typeof data === "string" ? data : JSON.stringify(data, null, 2));
};

try {
  // D1 universe
  write("universe.config.json", {
    api: { url: "/api/list?offset={offset}&limit={limit}", limit: 2, items: "items", id: "code" },
    list: { url: "/list?page={page}", link: "a.co", id_pattern: "/company/(\\d{6})" },
  });
  await run("collect-universe.mjs", ["--config", path.join(work, "universe.config.json"), "--base", base, "--out", path.join(work, "universe.json")]);
  const universe = json("universe.json");
  check("D1 universe collects all ids", universe.total_ids === 3, `${universe.total_ids} ids`);
  check("D1 unroutable list link reported", universe.list_vs_api_diffs.some(d => d.unroutable.length));

  // D3–D6 data verification
  write("field-map.json", {
    route: "/company/{id}",
    ready: "[data-qa-section]",
    sources: { company: "/api/company/{id}" },
    edge_case_ids: ["005930"],
    fields: [
      { field: "ownership.issued_shares", locator: '[data-qa-field="ownership.issued_shares"]', source: "company", path: "company.shares", display: { kind: "count", unit_label: "shares" } },
      { field: "workforce.employees", locator: '[data-qa-field="workforce.employees"]', source: "company", path: "company.employees", display: { kind: "count", unit_label: "people" } },
      { field: "insider.holding", locator: '[data-qa-field="insider.holding"]', source: "company", path: "company.insider", display: { kind: "count" } },
      { field: "debt.principal", locator: '[data-qa-field="debt.principal"]', source: "company", path: "company.debt.value", scale_path: "company.debt.scale", currency_path: "company.debt.unit", display: { kind: "amount" } },
      { field: "buyback.total", locator: '[data-qa-field="buyback.total"]', source: "company", path: "company.buyback", display: { kind: "count", unit_label: "shares" } },
    ],
    unrendered_scan: [{ source: "company", path: "company", ignore: ["company.name"] }],
  });
  const out = path.join(work, "data");
  await run("verify-data.mjs", ["--field-map", path.join(work, "field-map.json"), "--universe", path.join(work, "universe.json"), "--base", base, "--out", out, "--level", "full", "--viewports", "1280x900,390x844", "--concurrency", "2"]);
  await run("report-data.mjs", ["--out", out]);
  const s = json("data/data-summary.json");
  const field = f => s.mismatches.find(m => m.field === f);
  const code = c => s.misread.some(m => m.code === c);
  check("D3 all visits recorded", s.denominator.visits === 6, `${s.denominator.visits} visits`);
  check("D3 unabbreviated employees mismatch", field("workforce.employees")?.ids === 1);
  check("D3 issued shares match everywhere", !field("ownership.issued_shares"));
  check("D5 M01 unabbreviated number", code("M01"));
  check("D5 M06 null shown as 0", code("M06"));
  check("D5 M02 amount without currency", code("M02"));
  check("D5 M04 unknown scale flagged, not guessed", code("M04"));
  check("D6 unrendered source value", s.unrendered.some(u => u.path === "company:company.note"));

  // U static scan
  write("repo/src/app/globals.css", ":root{--color-surface:#111;--color-text-primary:#fff}");
  write("repo/src/components/ui/tag.tsx", 'export function Tag({ label, tone }: { label: string; tone: string }) { return <span className="rounded px-2 text-xs bg-surface">{label}</span>; }');
  write("repo/src/app/x/status_tag.tsx", [
    'import * as Tabs from "@radix-ui/react-tabs";',
    'export function StatusTag({ label, tone }: { label: string; tone: string }) {',
    '  return <div><Tabs.Root><TabsTrigger value="a">A</TabsTrigger></Tabs.Root>',
    '  <span className="rounded px-2 text-xs bg-surface text-text-ghost text-[13px] bg-[var(--surface)]" style={{ color: "#ff0000" }}>{label}</span>',
    '  <button onClick={() => {}}>go</button>',
    '  <img src="/a.png" /><button type="button"><XIcon /></button>',
    '  <div onClick={() => {}} className="outline-none" tabIndex={2}>x</div></div>;',
    "}",
  ].join("\n"));
  write("profile.json", { source_roots: ["src"], ui_dir: "src/components/ui", token_definition_files: ["src/app/globals.css"], ui_wrappers: { "@radix-ui/react-tabs": "src/components/ui/tabs.tsx" }, banned_imports: ["@radix-ui/themes"], duplicate_threshold: 0.3 });
  await run("scan-ui-static.mjs", ["--repo", path.join(work, "repo"), "--profile", path.join(work, "profile.json"), "--files", "src/app/x/status_tag.tsx", "--out", path.join(work, "ui")]);
  const ui = json("ui/ui-static.json");
  const rule = r => ui.findings.some(f => f.rule === r);
  check("U4 phantom token class", rule("U4-unknown-token-class"));
  check("U4 undefined var (transparent fallback)", rule("U4-undefined-var"));
  check("U4 raw color", rule("U4-raw-color"));
  check("U5 arbitrary type size", rule("U5-arbitrary-type"));
  check("U2 tabs without panel", rule("U2-tabs-without-panel"));
  check("U2 wrapper bypass", rule("U2-bypass-wrapper"));
  check("U2 button without type", rule("U2-button-no-type"));
  check("A2 static img without alt", rule("A2-img-no-alt"));
  check("A2 static icon-only button without label", rule("A2-icon-button-no-label"));
  check("A3 static clickable div", rule("A3-click-non-interactive"));
  check("A3 static outline-none without replacement", rule("A3-outline-none"));
  check("A3 static positive tabIndex", rule("A3-positive-tabindex"));
  check("U3 duplicate component candidate", ui.duplicates.some(d => d.candidates.some(c => c.ui.endsWith("tag.tsx"))));

  // Repo overlay: same scan through the effective profile; the repo disables a rule and raises a severity.
  write("repo/.agents/skill-overlays/lucy-qa/lucy-uiux-qa/overlay.json", {
    schema_version: 1,
    config: { ui_dir: "src/components/ui", token_definition_files: ["src/app/globals.css"], ui_wrappers: { "@radix-ui/react-tabs": "src/components/ui/tabs.tsx" }, banned_imports: ["@radix-ui/themes"], duplicate_threshold: 0.3 },
    rules: { disable: ["A3-outline-none"], replace: { "U2-bypass-wrapper": { severity: "P0" } } },
  });
  await run("lib/overlay.mjs", ["--skill-dir", path.resolve(scripts, ".."), "--repo", path.join(work, "repo"), "--out", path.join(work, "effective-profile.json")]);
  await run("scan-ui-static.mjs", ["--repo", path.join(work, "repo"), "--profile", path.join(work, "effective-profile.json"), "--files", "src/app/x/status_tag.tsx", "--out", path.join(work, "ui-overlay")]);
  const uo = json("ui-overlay/ui-static.json").findings;
  check("overlay: repo-disabled rule is skipped", !uo.some(f => f.rule === "A3-outline-none") && uo.some(f => f.rule === "U4-raw-color"));
  check("overlay: repo-replaced severity wins", uo.some(f => f.rule === "U2-bypass-wrapper" && f.severity === "P0"));

  // U browser layer
  write("profile-browser.json", { typography: { "page-title": { size_px_desktop: 48, size_px_mobile: 32, weight: 600 }, "text-label": { size_rem: 0.75, weight: 600 } }, extra_font_sizes_px: [16, 32, 48, 12] });
  await run("inspect-computed-style.mjs", ["--profile", path.join(work, "profile-browser.json"), "--base", base, "--routes", "/company/005930", "--viewports", "1280x900,390x844", "--out", path.join(work, "ui")]);
  const comp = json("ui/ui-computed.json").results;
  check("U5 role mismatch (text-label 13px)", comp.some(r => r.role_mismatch.some(m => m.role === "text-label")));
  check("U5 mobile page-title mismatch (48px on mobile)", comp.some(r => r.viewport === "390" && r.role_mismatch.some(m => m.role === "page-title")));
  check("U7 low contrast", comp.some(r => r.contrast_fail.some(c => c.text.includes("low contrast"))));
  check("U4 token bg resolved transparent", comp.some(r => r.transparent_token_bg.length));
  check("U7 small touch target on mobile", comp.some(r => r.viewport === "390" && r.small_targets.length));
  await run("inspect-computed-style.mjs", ["--profile", path.join(work, "profile-browser.json"), "--base", base, "--routes", "/late", "--viewports", "390x844", "--out", path.join(work, "ui-late")]);
  const late = json("ui-late/ui-computed.json").results[0];
  check("U7 counts a positioned ::before as hit area", late.small_targets.some(t => t.text === "small hit") && !late.small_targets.some(t => t.text === "wide hit"));
  check("U5 measures content rendered after a slow request", late.role_mismatch.some(m => m.role === "text-label"));

  // A browser layer
  const axeArgs = process.env.AXE_PATH ? ["--axe", process.env.AXE_PATH] : [];
  await run("audit-a11y.mjs", ["--base", base, "--routes", "/a11y", "--viewports", "1280x900", "--tab-limit", "40", "--out", path.join(work, "a11y"), ...axeArgs]);
  const ax = json("a11y/a11y.json").results[0];
  const st = ax.structure;
  const kb = ax.keyboard;
  check("A2 missing lang", st.lang === "");
  check("A2 heading level skip", st.heading_skips.some(h => h.to === "h3"));
  check("A2 image without alt", st.img_no_alt.length === 1);
  check("A2 unnamed icon button (labelled one not flagged)", st.unnamed_controls.length === 1 && st.unnamed_controls[0].html.includes("<svg"), JSON.stringify(st.unnamed_controls.map(c => c.el)));
  check("A2 unlabeled input (placeholder only)", st.unlabeled_fields.some(f => f.placeholder_only));
  check("A2 table without headers", st.tables_no_headers.length === 1);
  check("A2 focusable inside aria-hidden", st.hidden_focusable.length === 1);
  check("A3 positive tabindex", st.positive_tabindex.length === 1);
  check("A3 no skip link first", kb.skip_link_first === false);
  check("A3 focus indicator missing", kb.no_indicator.some(x => x.el.includes("nofocus")), JSON.stringify(kb.no_indicator));
  check("A3 focus obscured by fixed bar", kb.obscured.some(x => x.el.includes("covered")), JSON.stringify(kb.obscured));
  check("A3 keyboard trap", Boolean(kb.trap), JSON.stringify({ stops: kb.tab_stops, distinct: kb.distinct_stops }));
  check("A4 reflow overflow at 320px", ax.reflow?.overflow === true && ax.reflow.culprits.length > 0);
  check("A4 text spacing clipping", ax.text_spacing_clipped.some(x => x.text.includes("Fits before")));
  check("A4 infinite animation under reduced motion", ax.motion.some(x => x.includes("spin")));
  check("A5 busy status after load / skeleton exposed", st.busy_after_load === 1 && st.skeleton_exposed.length === 1);
  check("A6 placeholder glyph without accessible text", st.placeholder_no_text.some(x => x.qa_field === "insider.holding"));
  if (axeArgs.length) check("A1 axe violations reported", ax.axe.violations.some(v => v.id === "html-has-lang"));
  else console.log("SKIP  A1 axe (set AXE_PATH=/abs/path/axe.min.js)");

  // P API + web + skeleton
  write("endpoints.json", [{ name: "company", group: "detail", path: "/api/company/005930" }]);
  await run("measure-api.mjs", ["--base", base, "--endpoints", path.join(work, "endpoints.json"), "--runs", "5", "--out", path.join(work, "perf")]);
  const api = json("perf/perf-api.json").results;
  check("P2 both cache modes measured", api.length === 2 && api.every(r => Number.isFinite(r.p95)));
  check("P2 Server-Timing parsed", api[0].timing.grpc?.median_dur === 12);
  await run("measure-web.mjs", ["--base", base, "--routes", "/company/005930", "--ready", "[data-qa-section]", "--runs", "2", "--devices", "desktop", "--api-pattern", "/api/", "--leave-selector", "a[href='/about']", "--observe-ms", "300", "--out", path.join(work, "perf")]);
  const web = json("perf/perf-web.json").results;
  check("P3 load metrics", web.some(r => r.mode === "browser-cold" && Number.isFinite(r.ttfb) && Number.isFinite(r.ready)));
  check("P1 query-warm re-entry measured", web.some(r => r.mode === "query-warm" && r.skeleton_reappeared.length));
  await run("skeleton-hold.mjs", ["--base", base, "--routes", "co=/company/005930", "--viewports", "1280x900", "--hydrate", "--boxes", "main,h1", "--out", path.join(work, "perf")]);
  const sk = json("perf/skeleton-after.json").rows[0];
  check("P6 reveal held and released", sk.held === 1 && sk.visible_busy_status === 1 && sk.loaded_busy_status === 0, JSON.stringify({ held: sk.held, busy: sk.visible_busy_status, after: sk.loaded_busy_status }));
  check("P6 box delta computed", Boolean(sk.box_delta?.main));

  await run("build-gallery.mjs", ["--dirs", path.join(work, "perf/screens"), "--out", path.join(work, "gallery.html")]);
  check("Gallery built", fs.statSync(path.join(work, "gallery.html")).size > 1000);
} catch (error) {
  check("script execution", false, (error.stderr || error.message || "").toString().slice(0, 800));
} finally {
  server.close();
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed. Work dir: ${work}`);
if (!process.argv.includes("--keep") && !failed.length) fs.rmSync(work, { recursive: true, force: true });
process.exitCode = failed.length ? 1 : 0;
