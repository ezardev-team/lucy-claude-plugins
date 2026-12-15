#!/usr/bin/env node
// D3–D6: visit every id × viewport in a real browser, compare rendered field text with
// "source value + spec display rule" from field-map.json, classify page state, collect
// misread candidates and source values that never reach the screen. Observation only:
// no request is modified. Appends one JSON line per visit (resumable checkpoint).
//
//   node verify-data.mjs --field-map field-map.json --universe universe.json \
//     --base http://localhost:3100 --out reports/uiux-qa/<run>/ \
//     [--level quick|standard|full] [--sample 30] [--ids 005930,000270] \
//     [--viewports 1440x1000,390x844] [--concurrency 3] [--cookie "..."] [--rerun-failed] [--screenshots]
import fs from "node:fs";
import path from "node:path";
import {
  appendJsonl, cookiesFor, fill, getPath, list, loadPlaywright, parseArgs, parseViewports, pool, readJson, readJsonl, spreadSample,
} from "./lib/common.mjs";
import { expectedText, matches, misreadCandidates, normalize } from "./lib/display.mjs";

const args = parseArgs(process.argv.slice(2), {
  flags: ["rerun-failed", "screenshots"],
  defaults: { base: "http://localhost:3000", cookie: process.env.QA_COOKIE ?? "", level: "standard", concurrency: "3", "settle-ms": "300" },
});
if (!args["field-map"] || !args.out) throw new Error("--field-map and --out are required");
const map = readJson(args["field-map"]);
const outDir = args.out;
const resultsFile = path.join(outDir, "results.jsonl");
const shotDir = path.join(outDir, "screens");

// ---- target selection -------------------------------------------------------
let ids = list(args.ids);
if (!ids.length) {
  if (!args.universe) throw new Error("--universe or --ids is required");
  ids = readJson(args.universe).ids;
}
const universeSize = ids.length;
const levelSample = { quick: 3, standard: 30, full: 0 }[args.level];
if (levelSample === undefined) throw new Error("--level must be quick|standard|full");
const sampleSize = args.sample ? Number(args.sample) : levelSample;
const seeds = list(map.edge_case_ids); // always included: large values, FX, absent data, Korean text...
ids = [...new Set([...seeds, ...spreadSample(ids, sampleSize)])];
const viewports = parseViewports(args.viewports, args.level === "quick" ? "1440x1000" : map.viewports || "1440x1000,390x844");

// ---- resume -----------------------------------------------------------------
const latest = new Map();
for (const row of readJsonl(resultsFile)) if (row.id) latest.set(`${row.id}@${row.viewport}`, row);
const isDone = row => row && !row.error && (!args["rerun-failed"] || row.fields?.every(f => f.ok !== false));
const jobs = ids.flatMap(id => viewports.map(vp => ({ id, vp })))
  .filter(({ id, vp }) => !isDone(latest.get(`${id}@${vp.label}`)));

const sourceCache = new Map();
async function loadSources(request, id) {
  if (sourceCache.has(id)) return sourceCache.get(id);
  const out = {};
  for (const [name, template] of Object.entries(map.sources || {})) {
    const url = args.base + fill(template, { id });
    try {
      const res = await request.get(url, { headers: { accept: "application/json" }, timeout: 60000 });
      out[name] = { status: res.status(), body: res.ok() ? await res.json() : null };
    } catch (error) {
      out[name] = { status: "error", error: error.message, body: null };
    }
  }
  sourceCache.set(id, out);
  return out;
}

function classify(sources) {
  for (const rule of map.states || []) {
    const src = sources[rule.source];
    if (!src) continue;
    const value = getPath(src.body, rule.path);
    const hit =
      (rule.test === "http_error" && src.status !== 200) ||
      (rule.test === "missing" && value === undefined) ||
      (rule.test === "null" && value === null) ||
      (rule.test === "empty" && (value === undefined || value === null || (Array.isArray(value) && !value.length) || value === "")) ||
      (rule.test === "equals" && value === rule.value) ||
      (rule.test === "truthy" && Boolean(value));
    if (hit) return rule.name;
  }
  return "present";
}

/** Leaf paths with a non-empty value under the given root (for D6). */
function leafPaths(value, prefix, out = []) {
  if (value === null || value === undefined || value === "") return out;
  if (Array.isArray(value)) {
    if (value.length) leafPaths(value[0], `${prefix}[0]`, out);
    return out;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value)) leafPaths(v, prefix ? `${prefix}.${k}` : k, out);
    return out;
  }
  out.push(prefix);
  return out;
}

async function visit(browser, { id, vp }, attempt) {
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion: "reduce" });
  await context.addCookies(cookiesFor(args.base, args.cookie));
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  const origin = new URL(args.base).origin;
  page.on("pageerror", e => pageErrors.push(e.message));
  page.on("console", m => m.type() === "error" && consoleErrors.push(m.text().slice(0, 300)));
  page.on("response", r => {
    if (r.status() >= 400) failedRequests.push({ url: r.url().slice(0, 200), status: r.status(), external: !r.url().startsWith(origin) });
  });
  const row = { ts: new Date().toISOString(), id, viewport: vp.label, attempt };
  try {
    const url = args.base + fill(map.route, { id });
    const res = await page.goto(url, { waitUntil: "load", timeout: 90000 });
    row.url = url.replace(args.base, "");
    row.http = res?.status();
    row.final_url = page.url().replace(args.base, "");
    if (map.ready) await page.locator(map.ready).first().waitFor({ timeout: 30000 }).catch(() => (row.ready_timeout = true));
    await page.waitForTimeout(Number(args["settle-ms"]));

    const sources = await loadSources(context.request, id);
    row.source_status = Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, v.status]));
    row.page_state = classify(sources);
    row.screen_state = await page.locator("[data-qa-state]").first().getAttribute("data-qa-state").catch(() => null);

    row.fields = [];
    row.misread = [];
    const mapped = new Set();
    for (const field of map.fields) {
      const src = sources[field.source];
      const raw = src ? getPath(src.body, field.path) : undefined;
      if (field.path) mapped.add(`${field.source}:${field.path}`);
      const extra = {
        scale: field.scale_path ? getPath(src?.body, field.scale_path) : undefined,
        currency: field.currency_path ? getPath(src?.body, field.currency_path) : undefined,
      };
      const { expected, state } = expectedText(raw, field.display, extra);
      const locator = page.locator(`${field.locator}:visible`);
      const count = await locator.count();
      const rendered = count ? normalize(await locator.first().innerText()) : null;
      const result = { field: field.field, raw: typeof raw === "object" ? "[object]" : raw, expected, rendered, value_state: state, found: count > 0 };
      if (state === "unknown_scale") {
        result.ok = null;
        result.reason = "원천 배율 불명확(M04) — 추정하지 않음";
        row.misread.push({ code: "M04", field: field.field, text: rendered });
      } else if (!count) {
        const hiddenOk = field.hidden_when?.includes(row.page_state) || (state === "undisclosed" && field.display?.undisclosed === "hide");
        result.ok = hiddenOk ? true : false;
        result.reason = hiddenOk ? `정책상 숨김(${row.page_state})` : "화면에서 필드를 찾지 못함";
      } else {
        result.ok = matches(expected, rendered, field.match);
        if (!result.ok) {
          result.reason = "기댓값 불일치";
          const zeroDash = (expected === "0" && /—|-|N\/A/.test(rendered)) || (/^—$/.test(expected) && /\b0\b/.test(rendered));
          if (zeroDash) row.misread.push({ code: "M06", field: field.field, text: rendered, expected });
        }
        for (const c of misreadCandidates(rendered, field.display)) row.misread.push({ ...c, field: field.field, text: rendered });
      }
      row.fields.push(result);
    }

    // D6: source values with no mapped field, and screen fields missing from the map.
    row.unrendered = [];
    for (const scan of map.unrendered_scan || []) {
      const src = sources[scan.source];
      const root = getPath(src?.body, scan.path);
      for (const leaf of leafPaths(root, scan.path)) {
        const generic = leaf.replace(/\[\d+\]/g, "[0]");
        const ignored = (scan.ignore || []).some(prefix => generic.startsWith(prefix));
        const covered = [...mapped].some(m => m === `${scan.source}:${generic}` || `${scan.source}:${generic}`.startsWith(`${m}.`) || `${scan.source}:${generic}`.startsWith(`${m}[`));
        if (!ignored && !covered) row.unrendered.push(`${scan.source}:${generic}`);
      }
    }
    const known = new Set(map.fields.map(f => f.field));
    row.unmapped_screen_fields = (await page.locator("[data-qa-field]").evaluateAll(els => els.map(e => e.getAttribute("data-qa-field"))))
      .filter(name => !known.has(name));

    row.overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    row.page_errors = pageErrors;
    row.console_errors = consoleErrors.slice(0, 10);
    row.failed_requests = failedRequests.slice(0, 20);
    row.passed = row.http < 400 && !pageErrors.length && !row.overflow && row.fields.every(f => f.ok !== false);
    if (args.screenshots || !row.passed) {
      fs.mkdirSync(shotDir, { recursive: true });
      row.screenshot = path.join("screens", `${id}__page__${vp.label}.png`);
      await page.screenshot({ path: path.join(outDir, row.screenshot), fullPage: true }).catch(() => delete row.screenshot);
    }
  } catch (error) {
    row.error = error.message.slice(0, 500);
  } finally {
    await context.close();
  }
  return row;
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
let done = 0;
try {
  await pool(jobs, Number(args.concurrency), async job => {
    let row;
    for (let attempt = 1; attempt <= 3; attempt++) {
      row = await visit(browser, job, attempt);
      appendJsonl(resultsFile, row); // failed attempts stay in the log (principle 5)
      const upstream5xx = row.error || (row.http >= 500) || Object.values(row.source_status || {}).some(s => s === "error" || s >= 500);
      if (!upstream5xx) break;
      await new Promise(r => setTimeout(r, 1000 * attempt));
    }
    done++;
    if (done % 25 === 0 || done === jobs.length) process.stderr.write(`[verify-data] ${done}/${jobs.length}\n`);
  });
} finally {
  await browser.close();
}
fs.writeFileSync(
  path.join(outDir, "run-meta.json"),
  JSON.stringify({ base: args.base, level: args.level, universe_size: universeSize, selected_ids: ids.length, viewports: viewports.map(v => `${v.width}x${v.height}`), jobs_this_run: jobs.length, finished_at: new Date().toISOString(), field_map: args["field-map"] }, null, 2),
);
console.log(`[verify-data] wrote ${resultsFile}. Next: node report-data.mjs --out ${outDir}`);
