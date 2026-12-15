#!/usr/bin/env node
// P1, P3, P4: page-level timing per cache layer.
//   browser-cold : new browser context per run (empty HTTP/JS cache, empty query cache)
//   browser-warm : same context, one warm-up visit, then measured visits (HTTP/JS cache warm)
//   query-warm   : SPA re-entry — load route, click an internal link away, go back; measures
//                  time to ready and whether a busy skeleton re-appeared (client query cache)
// Metrics: TTFB, FCP, LCP, CLS, ready (data selector visible), transfer bytes, Server-Timing
// of the document, and (P4) fetched JSON bytes/leaf values vs rendered [data-qa-field] count.
//
//   node measure-web.mjs --base http://localhost:3100 --routes /data/x,/data/y --ready "[data-qa-field]" \
//     --out reports/uiux-qa/<run>/ [--devices mobile,desktop] [--runs 3] \
//     [--modes browser-cold,browser-warm,query-warm] [--api-pattern "/api/"] [--leave-selector "header a[href='/pricing']"]
import path from "node:path";
import { cookiesFor, list, loadPlaywright, mdTable, median, ms, parseArgs, runInfo, writeFile } from "./lib/common.mjs";

const args = parseArgs(process.argv.slice(2), {
  defaults: { base: "http://localhost:3000", runs: "3", devices: "mobile,desktop", modes: "browser-cold,browser-warm,query-warm", cookie: process.env.QA_COOKIE ?? "", "observe-ms": "1500", "busy-selector": '[role="status"][aria-busy="true"]' },
});
const routes = list(args.routes);
if (!routes.length || !args.out) throw new Error("--routes and --out are required");
const runs = Number(args.runs);
const modes = list(args.modes);
const apiPattern = args["api-pattern"] ? new RegExp(args["api-pattern"]) : null;

const playwright = await loadPlaywright();
const DEVICES = { mobile: playwright.devices["Pixel 7"], desktop: { viewport: { width: 1440, height: 1000 } } };

const INIT = () => {
  window.__qa = { lcp: 0, cls: 0, fcp: NaN, busySeen: false };
  new PerformanceObserver(l => { for (const e of l.getEntries()) window.__qa.lcp = Math.max(window.__qa.lcp, e.startTime); }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__qa.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.name === "first-contentful-paint") window.__qa.fcp = e.startTime; }).observe({ type: "paint", buffered: true });
};

async function collect(page, startedAt) {
  return page.evaluate(([observeMs, startedAt]) => new Promise(resolve => setTimeout(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const resources = performance.getEntriesByType("resource");
    resolve({
      ttfb: nav ? nav.responseStart - nav.requestStart : NaN,
      fcp: window.__qa.fcp,
      lcp: window.__qa.lcp || NaN,
      cls: +window.__qa.cls.toFixed(4),
      ready: startedAt === null ? NaN : startedAt,
      bytes: (nav?.transferSize ?? 0) + resources.reduce((s, r) => s + (r.transferSize ?? 0), 0),
      server_timing: nav?.serverTiming?.map(t => `${t.name}=${Math.round(t.duration)}`).join(" ") ?? "",
      qa_fields: document.querySelectorAll("[data-qa-field]").length,
    });
  }, observeMs)), [Number(args["observe-ms"]), startedAt]);
}

function trackApi(page) {
  const stats = { responses: 0, bytes: 0, leaves: 0, urls: {} };
  if (!apiPattern) return stats;
  const count = v => (v === null || typeof v !== "object" ? 1 : Object.values(v).reduce((s, x) => s + count(x), 0));
  page.on("response", async r => {
    if (!apiPattern.test(r.url()) || !(r.headers()["content-type"] ?? "").includes("json")) return;
    try {
      const body = await r.body();
      stats.responses++;
      stats.bytes += body.byteLength;
      stats.leaves += count(JSON.parse(body.toString("utf8")));
      const u = new URL(r.url());
      const key = (u.pathname + u.search).slice(0, 140);
      stats.urls[key] = (stats.urls[key] ?? 0) + body.byteLength;
    } catch { /* body unavailable for redirects */ }
  });
  return stats;
}

async function waitReady(page) {
  if (!args.ready) return NaN;
  await page.locator(args.ready).first().waitFor({ timeout: 60000 });
  return page.evaluate(() => performance.now());
}

async function measureLoad(context, route) {
  const page = await context.newPage();
  const api = trackApi(page);
  await page.goto(args.base + route, { waitUntil: "load", timeout: 90000 });
  const ready = await waitReady(page).catch(() => NaN);
  const metrics = await collect(page, ready);
  await page.close();
  const api_top = Object.entries(api.urls ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
  return { ...metrics, api_bytes: api.bytes, api_leaves: api.leaves, api_responses: api.responses, api_top };
}

async function measureReentry(context, route) {
  const page = await context.newPage();
  await page.goto(args.base + route, { waitUntil: "load", timeout: 90000 });
  await waitReady(page).catch(() => {});
  const leave = args["leave-selector"]
    ? page.locator(`${args["leave-selector"]} >> visible=true`).first()
    : page.locator(`a[href^="/"]:not([href="${route}"]):visible`).first();
  const href = await leave.getAttribute("href");
  await leave.click();
  await page.waitForURL(u => !u.pathname.endsWith(route), { timeout: 30000 });
  await page.waitForTimeout(500);
  // Same document after SPA navigation: watch for a busy skeleton while going back.
  await page.evaluate(sel => {
    window.__qaBusy = false;
    const check = () => { if (document.querySelector(sel)) window.__qaBusy = true; };
    window.__qaObserver = new MutationObserver(check);
    window.__qaObserver.observe(document.body, { subtree: true, childList: true, attributes: true });
  }, args["busy-selector"]);
  const t0 = Date.now();
  await page.goBack({ waitUntil: "commit" });
  let readyMs = NaN;
  if (args.ready) {
    await page.locator(args.ready).first().waitFor({ timeout: 60000 }).catch(() => {});
    readyMs = Date.now() - t0;
  }
  await page.waitForTimeout(Number(args["observe-ms"]));
  const busy = await page.evaluate(() => window.__qaBusy ?? null).catch(() => null); // null = full reload happened
  await page.close();
  return { reentry_ready: readyMs, skeleton_reappeared: busy, via: href };
}

const browser = await playwright.chromium.launch({ headless: true });
const results = [];
try {
  for (const deviceName of list(args.devices)) {
    const device = DEVICES[deviceName];
    if (!device) throw new Error(`Unknown device ${deviceName}`);
    const newContext = async () => {
      const c = await browser.newContext({ ...device });
      await c.addCookies(cookiesFor(args.base, args.cookie));
      await c.addInitScript(INIT);
      return c;
    };
    for (const route of routes) {
      for (const mode of modes) {
        const samples = [];
        if (mode === "browser-cold") {
          for (let i = 0; i < runs; i++) {
            const c = await newContext();
            samples.push(await measureLoad(c, route).catch(e => ({ error: e.message })));
            await c.close();
          }
        } else if (mode === "browser-warm") {
          const c = await newContext();
          await measureLoad(c, route).catch(() => {});
          for (let i = 0; i < runs; i++) samples.push(await measureLoad(c, route).catch(e => ({ error: e.message })));
          await c.close();
        } else if (mode === "query-warm") {
          const c = await newContext();
          for (let i = 0; i < runs; i++) samples.push(await measureReentry(c, route).catch(e => ({ error: e.message })));
          await c.close();
        } else throw new Error(`Unknown mode ${mode}`);
        const pick = k => median(samples.map(s => s[k]));
        results.push({
          device: deviceName, route, mode, runs, errors: samples.filter(s => s.error).map(s => s.error.replace(/\x1b\[\d+m/g, "").split("\n")[0].slice(0, 200)),
          ttfb: pick("ttfb"), fcp: pick("fcp"), lcp: pick("lcp"), cls: pick("cls"), ready: pick("ready"), bytes: pick("bytes"),
          server_timing: samples.find(s => s.server_timing)?.server_timing ?? "",
          api_bytes: pick("api_bytes"), api_leaves: pick("api_leaves"), qa_fields: pick("qa_fields"), api_top: samples.find(s => s.api_top?.length)?.api_top ?? [],
          reentry_ready: pick("reentry_ready"), skeleton_reappeared: samples.map(s => s.skeleton_reappeared).filter(v => v !== undefined),
        });
        process.stderr.write(`[measure-web] ${deviceName} ${mode} ${route}\n`);
      }
    }
  }
} finally {
  await browser.close();
}

const loads = results.filter(r => r.mode !== "query-warm");
const reentries = results.filter(r => r.mode === "query-warm");
const md = [
  "# 웹 성능 (캐시 계층별)",
  "",
  `- base: \`${args.base}\` · ${runs}회 중앙값 · 측정 ${new Date().toISOString()} · ready 기준: ${args.ready ? `\`${args.ready}\`` : "미지정"}`,
  "- browser-cold: 매 회 새 context / browser-warm: 같은 context 예열 후 / query-warm: SPA 내부 이동 후 뒤로 가기 재진입.",
  `- CLS는 load 후 ${args["observe-ms"]}ms 관찰값이다. 서버 종류(dev/prod build)와 서버 캐시 상태를 리포트에 함께 적고, 운영 성능 보장으로 해석하지 않는다.`,
  "",
  "## 로드",
  "",
  mdTable(
    ["device", "route", "mode", "TTFB", "FCP", "LCP", "ready", "CLS", "transfer bytes", "doc Server-Timing", "API JSON bytes / 값 수", "렌더된 qa-field", "오류"],
    loads.map(r => [r.device, r.route, r.mode, ms(r.ttfb), ms(r.fcp), ms(r.lcp), ms(r.ready), Number.isFinite(r.cls) ? r.cls : "-", Number.isFinite(r.bytes) ? Math.round(r.bytes) : "-", r.server_timing, apiPattern ? `${ms(r.api_bytes)} / ${ms(r.api_leaves)}` : "미측정", ms(r.qa_fields), r.errors.length]),
  ),
  "",
  "## SPA 재진입 (query-warm)",
  "",
  reentries.length
    ? mdTable(["device", "route", "재진입 ready ms", "스켈레톤 재노출", "오류"], reentries.map(r => [r.device, r.route, ms(r.reentry_ready), r.skeleton_reappeared.map(v => (v === null ? "전체 새로고침" : v ? "예" : "아니오")).join(", "), r.errors.length]))
    : "미측정",
  "",
  ...(apiPattern ? loads.filter(r => r.api_top.length && r.mode === "browser-cold").flatMap(r => [`- API 응답 상위 (${r.device} ${r.route}): ${r.api_top.map(([u, b]) => `\`${u}\` ${Math.round(b / 1024)}KB`).join(", ")}`]) : []),
  "",
  apiPattern ? "API 값 수 대비 렌더된 qa-field 수는 overfetch 근사치다. 서버 컴포넌트가 서버에서 가져오는 데이터는 브라우저에서 보이지 않으므로 Server-Timing으로만 본다." : "",
  "",
].join("\n");
writeFile(path.join(args.out, "perf-web.json"), { ...runInfo({ base: args.base, runs }), results });
writeFile(path.join(args.out, "perf-web.md"), md);
console.log(md);
