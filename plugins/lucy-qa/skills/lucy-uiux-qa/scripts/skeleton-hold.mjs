#!/usr/bin/env node
// P5–P6 capture device: hold Next.js streamed Suspense reveals ($RC calls) inside this QA
// browser only, screenshot the skeleton, release the same server response, screenshot the
// loaded page, and compare container boxes between the two. Server code, API data and
// timings are untouched. These frames are NOT natural CLS measurements.
//
//   node skeleton-hold.mjs --base http://localhost:3100 --routes ipo=/data/sec_filings/ipo_tracker,/pricing \
//     --out reports/uiux-qa/<run>/ [--viewports 1440x1000,390x1000] [--hold all|last] [--hydrate] \
//     [--boxes "main,h1,table,[data-qa-section]"] [--phase after] [--cookie "..."]
//
// --hold all (default) blocks hydration JS so React cannot bypass the held reveals.
// --hydrate keeps JS (useful with --hold last for client-side placeholders).
import path from "node:path";
import { cookiesFor, list, loadPlaywright, mdTable, parseArgs, parseViewports, runInfo, writeFile, scrollThrough } from "./lib/common.mjs";

const args = parseArgs(process.argv.slice(2), {
  flags: ["hydrate"],
  defaults: { base: "http://localhost:3000", hold: "all", phase: "after", cookie: process.env.QA_COOKIE ?? "", boxes: "main,h1,nav[aria-label='Breadcrumb' i],table,[data-qa-section]", "busy-selector": '[role="status"][aria-busy="true"]' },
});
if (!args.routes || !args.out) throw new Error("--routes and --out are required");
const routes = list(args.routes).map((r, i) => {
  const [key, p] = r.includes("=") ? r.split("=") : [r.replace(/[^\w]+/g, "_").replace(/^_|_$/g, "") || `route${i}`, r];
  return { key, path: p };
});
const viewports = parseViewports(args.viewports, "1440x1000,390x1000");
const boxSelectors = list(args.boxes);
const busy = args["busy-selector"];

async function boxes(page) {
  return page.evaluate(selectors => {
    const out = {};
    for (const s of selectors) {
      const el = [...document.querySelectorAll(s)].find(e => e.getBoundingClientRect().height > 0);
      if (el) {
        const r = el.getBoundingClientRect();
        out[s] = { x: Math.round(r.x), y: Math.round(r.y + scrollY), w: Math.round(r.width), h: Math.round(r.height) };
      }
    }
    return out;
  }, boxSelectors);
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const rows = [];
try {
  for (const vp of viewports) {
    for (const route of routes) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion: "reduce" });
      await context.addCookies(cookiesFor(args.base, args.cookie));
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", e => pageErrors.push(e.message));
      let held = 0;
      if (!args.hydrate) await page.route("**/_next/**/*.js*", r => r.abort());
      await page.route(`${args.base}/**`, async r => {
        if (!r.request().isNavigationRequest()) return r.continue();
        const response = await r.fetch();
        let body = await response.text();
        const calls = [...body.matchAll(/\$RC\("(B:[^"]+)","(S:[^"]+)"\)/g)];
        const lastIndex = calls.at(-1)?.index;
        body = body.replace(/\$RC\("(B:[^"]+)","(S:[^"]+)"\)/g, (match, b, s, offset) => {
          if (args.hold === "last" && offset !== lastIndex) return match;
          held++;
          return `(window.__heldSuspense??=[]).push([${JSON.stringify(b)},${JSON.stringify(s)}])`;
        });
        await r.fulfill({ response, body });
      });
      const row = { key: route.key, path: route.path, viewport: vp.label, phase: args.phase };
      const stem = `${route.key}__${args.phase}`;
      try {
        await page.goto(args.base + route.path, { waitUntil: "load", timeout: 60000 });
        row.held = held;
        await page.locator(`${busy}:visible`).first().waitFor({ timeout: 10000 }).catch(() => (row.no_visible_busy_status = true));
        row.visible_busy_status = await page.locator(`${busy}:visible`).count();
        row.skeleton_overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        row.skeleton_boxes = await boxes(page);
        row.skeleton_text = (await page.locator("body").innerText()).slice(0, 400);
        row.skeleton_screenshot = path.join("screens", `${stem}-held__${vp.label}.png`);
        await page.screenshot({ path: path.join(args.out, row.skeleton_screenshot), fullPage: true });

        await page.evaluate(() => {
          for (const call of window.__heldSuspense ?? []) window.$RC?.(...call);
          window.__heldSuspense = [];
        });
        await page.waitForTimeout(800);
        // With JS, the "loaded" side is a fresh unheld load of the same route: releasing held reveals
        // by hand does not reliably resume client sections. Scroll once (viewport-lazy sections), then
        // wait until no busy status is visible. Without JS, client sections never load, so the
        // remaining busy status on the released page is expected and not judged.
        let target = page;
        if (args.hydrate) {
          target = await context.newPage();
          const t0 = Date.now();
          await target.goto(args.base + route.path, { waitUntil: "load", timeout: 60000 });
          await scrollThrough(target);
          await target.waitForFunction(sel => ![...document.querySelectorAll(sel)].some(e => e.getClientRects().length), busy, { timeout: 15000 }).catch(() => (row.loaded_busy_timeout = true));
          row.loaded_wait_ms = Date.now() - t0;
        }
        row.loaded_busy_status = await target.locator(`${busy}:visible`).count();
        row.loaded_overflow = await target.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        row.loaded_boxes = await boxes(target);
        row.loaded_screenshot = path.join("screens", `${stem}-loaded__${vp.label}.png`);
        await target.screenshot({ path: path.join(args.out, row.loaded_screenshot), fullPage: true });
        row.box_delta = Object.fromEntries(
          Object.keys({ ...row.skeleton_boxes, ...row.loaded_boxes }).map(s => {
            const a = row.skeleton_boxes[s];
            const b = row.loaded_boxes[s];
            if (!a || !b) return [s, { only_in: a ? "skeleton" : "loaded" }];
            return [s, { dx: b.x - a.x, dy: b.y - a.y, dw: b.w - a.w, dh: b.h - a.h }];
          }),
        );
      } catch (error) {
        row.error = error.message.slice(0, 300);
      }
      row.page_errors = pageErrors.slice(0, 5);
      rows.push(row);
      process.stderr.write(`[skeleton-hold] ${route.key} @${vp.label} held=${held}\n`);
      await context.close();
    }
  }
} finally {
  await browser.close();
}

const fmt = d => (d.only_in ? `${d.only_in}에만 있음` : `x${d.dx >= 0 ? "+" : ""}${d.dx} y${d.dy >= 0 ? "+" : ""}${d.dy} w${d.dw >= 0 ? "+" : ""}${d.dw}`);
const md = [
  "# 스켈레톤 ↔ 실제 화면 (reveal 보류 캡처)",
  "",
  `- base: \`${args.base}\` · hold=${args.hold} · hydration ${args.hydrate ? "허용 (완료 = 보류 없이 새로 연 같은 화면, 끝까지 스크롤 후 가시 busy status가 사라질 때까지 최대 15초)" : "차단 (클라이언트 데이터 섹션은 로드되지 않으므로 완료 쪽 busy status는 판정에 쓰지 않는다)"} · phase=${args.phase}`,
  "- 이 캡처는 로딩 화면 재현 장치이며 자연 네트워크의 CLS 측정이 아니다. held=0이면 스트리밍 경계가 없거나 Next 내부 형식이 바뀐 것이므로 결과를 성공으로 세지 않는다.",
  "- 기준: held ≥ 1, 보류 중 가시 busy status 정확히 1개, 넘침 없음, 주요 컨테이너의 x·w 차이 0 (y·h는 데이터 길이에 따라 달라질 수 있음).",
  "",
  mdTable(
    ["route", "vp", "held", "busy status (보류/완료)", "넘침 (보류/완료)", "박스 차이 (스켈레톤→실제)", "오류"],
    rows.map(r => [r.key, r.viewport, r.held ?? "-", `${r.visible_busy_status ?? "-"} / ${r.loaded_busy_status ?? "-"}`, `${r.skeleton_overflow ? "예" : "아니오"} / ${r.loaded_overflow ? "예" : "아니오"}`, Object.entries(r.box_delta ?? {}).map(([s, d]) => `\`${s}\` ${fmt(d)}`).join("<br>"), r.error ?? (r.page_errors.length ? `pageerror ${r.page_errors.length}` : "")]),
  ),
  "",
].join("\n");
writeFile(path.join(args.out, `skeleton-${args.phase}.json`), { ...runInfo({ base: args.base, hold: args.hold, hydrate: !!args.hydrate }), rows });
writeFile(path.join(args.out, `skeleton-${args.phase}.md`), md);
console.log(md);
