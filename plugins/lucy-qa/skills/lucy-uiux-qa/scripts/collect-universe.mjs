#!/usr/bin/env node
// D1: collect the full target universe (all tickers/CIKs) from the real list API and,
// optionally, cross-check the ids rendered on the real list pages.
//
//   node collect-universe.mjs --config universe.json --base http://localhost:3100 \
//     --out reports/uiux-qa/2026-11-17-kr/universe.json [--cookie "..."] [--max-pages 500]
//
// Config (see templates/universe.example.json):
//   api:  { url: "/api/...?offset={offset}&limit={limit}&page={page}", limit, page_start, items, id }
//   list: { url: "/route?page={page}", page_start, link, id_pattern }   (optional, needs Playwright)
import { cookiesFor, fill, getPath, loadPlaywright, parseArgs, readJson, runInfo, writeFile } from "./lib/common.mjs";

const args = parseArgs(process.argv.slice(2), {
  defaults: { base: "http://localhost:3000", cookie: process.env.QA_COOKIE ?? "", "max-pages": "1000" },
});
if (!args.config || !args.out) throw new Error("--config and --out are required");
const config = readJson(args.config);
const maxPages = Number(args["max-pages"]);
const headers = { accept: "application/json", ...(args.cookie ? { cookie: args.cookie } : {}) };

async function collectApi() {
  const { url, limit = 50, page_start = 1, items: itemsPath, id: idPath } = config.api;
  const pages = [];
  const failures = [];
  for (let i = 0; i < maxPages; i++) {
    const page = page_start + i;
    const target = args.base + fill(url, { offset: i * limit, limit, page });
    let body;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const res = await fetch(target, { headers });
      if (res.ok) {
        body = await res.json();
        break;
      }
      failures.push({ page, status: res.status, attempt });
      if (res.status < 500) break;
    }
    if (!body) throw new Error(`API page ${page} failed: ${JSON.stringify(failures.at(-1))}`);
    const items = getPath(body, itemsPath) ?? [];
    if (!Array.isArray(items)) throw new Error(`items path "${itemsPath}" is not an array on page ${page}`);
    if (items.length === 0) break;
    pages.push({ page, ids: items.map(item => String(getPath(item, idPath))) });
    process.stderr.write(`[universe] api page ${page}: ${items.length}\n`);
    if (items.length < limit) break;
  }
  return { pages, failures };
}

async function collectList(apiPages) {
  const { url, page_start = 1, link, id_pattern } = config.list;
  const pattern = new RegExp(id_pattern);
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies(cookiesFor(args.base, args.cookie));
  const page = await context.newPage();
  const diffs = [];
  const pages = [];
  try {
    for (let i = 0; i < apiPages.length; i++) {
      const number = page_start + i;
      const res = await page.goto(args.base + fill(url, { page: number }), { waitUntil: "networkidle", timeout: 60000 });
      const hrefs = await page.locator(`${link}:visible`).evaluateAll(as => as.map(a => a.getAttribute("href") || ""));
      const ids = [...new Set(hrefs.map(h => h.match(pattern)?.[1]).filter(Boolean))];
      const unroutable = hrefs.filter(h => !pattern.test(h));
      pages.push({ page: number, status: res?.status(), ids });
      const api = new Set(apiPages[i].ids);
      const screen = new Set(ids);
      const missingOnScreen = [...api].filter(id => !screen.has(id));
      const extraOnScreen = [...screen].filter(id => !api.has(id));
      if (missingOnScreen.length || extraOnScreen.length || unroutable.length)
        diffs.push({ page: number, missingOnScreen, extraOnScreen, unroutable: unroutable.slice(0, 20) });
      process.stderr.write(`[universe] list page ${number}: ${ids.length} ids\n`);
    }
  } finally {
    await browser.close();
  }
  return { pages, diffs };
}

const api = await collectApi();
const ids = [...new Set(api.pages.flatMap(p => p.ids))];
const duplicates = api.pages.flatMap(p => p.ids).length - ids.length;
const result = {
  ...runInfo({ base: args.base, config: args.config }),
  total_ids: ids.length,
  api_pages: api.pages.length,
  last_page_size: api.pages.at(-1)?.ids.length ?? 0,
  duplicate_ids_across_pages: duplicates,
  api_failures: api.failures,
  ids,
};
if (config.list) {
  const listResult = await collectList(api.pages);
  result.list_pages_checked = listResult.pages.length;
  result.list_vs_api_diffs = listResult.diffs;
}
writeFile(args.out, result);
console.log(
  JSON.stringify({ total_ids: result.total_ids, api_pages: result.api_pages, last_page_size: result.last_page_size, duplicates, list_diffs: result.list_vs_api_diffs?.length ?? "not_checked" }),
);
