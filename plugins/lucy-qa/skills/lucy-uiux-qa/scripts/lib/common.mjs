// Shared helpers for lucy-uiux-qa scripts. Node 18+, no npm dependencies.
// Playwright is loaded from PLAYWRIGHT_MODULE (absolute path to a playwright package dir)
// or from normal resolution (e.g. NODE_PATH=$(npm root -g)). It is never added to the app repo.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);

export async function loadPlaywright() {
  const target = process.env.PLAYWRIGHT_MODULE || "playwright";
  try {
    return require(target);
  } catch (error) {
    throw new Error(
      `Playwright not found (${target}). Set PLAYWRIGHT_MODULE=/abs/path/to/node_modules/playwright ` +
        `or install once outside the app repo: npm i -g playwright && npx playwright install chromium, ` +
        `then run with NODE_PATH=$(npm root -g). Cause: ${error.message}`,
    );
  }
}

/** Parse --key value / --flag arguments. Repeated keys become arrays. */
export function parseArgs(argv, { flags = [], defaults = {} } = {}) {
  const args = { ...defaults };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`Unexpected argument: ${token}`);
    const key = token.slice(2);
    if (flags.includes(key)) {
      args[key] = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined) throw new Error(`Missing value for --${key}`);
    if (key in args && Array.isArray(args[key])) args[key] = [...args[key], value];
    else args[key] = value;
  }
  return args;
}

export function list(value) {
  if (value === undefined || value === null || value === "") return [];
  if (Array.isArray(value)) return value.flatMap(list);
  return String(value).split(",").map(s => s.trim()).filter(Boolean);
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
}

export function appendJsonl(file, row) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(row) + "\n");
}

export function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        return { corrupt_line: index + 1 };
      }
    });
}

/** Viewports: "1440x1000,390x844" -> [{width,height,label}] */
export function parseViewports(value, fallback = "1440x1000,390x844") {
  return list(value || fallback).map(v => {
    const [width, height] = v.split("x").map(Number);
    if (!width || !height) throw new Error(`Bad viewport: ${v}`);
    return { width, height, label: `${width}` };
  });
}

/** Cookie header string -> Playwright cookies for the base URL host. */
export function cookiesFor(base, cookieHeader) {
  if (!cookieHeader) return [];
  const { hostname } = new URL(base);
  return cookieHeader
    .split(";")
    .map(p => p.trim())
    .filter(Boolean)
    .map(pair => {
      const [name, ...rest] = pair.split("=");
      return { name: name.trim(), value: rest.join("=").trim(), domain: hostname, path: "/" };
    });
}

/** Dot/bracket path lookup: "a.b[0].c". Returns undefined when any segment is missing. */
export function getPath(obj, p) {
  if (!p) return obj;
  const parts = String(p).replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean);
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function fill(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? encodeURIComponent(vars[k]) : `{${k}}`));
}

export const quantile = (sorted, p) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] : NaN;

export const median = values => {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN;
};

export const ms = v => (Number.isFinite(v) ? v.toFixed(0) : "-");

export function mdTable(headers, rows) {
  const esc = v => String(v ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map(r => `| ${r.map(esc).join(" | ")} |`),
  ].join("\n");
}

export function runInfo(extra = {}) {
  return { measured_at: new Date().toISOString(), node: process.version, ...extra };
}

/** Run async jobs with bounded concurrency. */
export async function pool(items, concurrency, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (next < items.length) {
      const index = next++;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

/** Deterministic spread sample: picks n items evenly across the list (keeps order). */
export function spreadSample(items, n) {
  if (!n || n >= items.length) return items;
  const step = items.length / n;
  return Array.from({ length: n }, (_, i) => items[Math.floor(i * step)]);
}

/**
 * Scroll the whole page once so viewport-lazy sections (IntersectionObserver) load, then return to top.
 * Uses wheel events like a user: some layouts scroll <body> instead of the window. Stops when the
 * page bottom is in view or the position stops changing.
 */
// Waits for late client data: network idle, then a quiet DOM. Returns false if either wait timed out.
export async function waitForStable(page, { quietMs = 500, timeoutMs = 10000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const idle = await page.waitForLoadState("networkidle", { timeout: timeoutMs }).then(() => true, () => false);
  const quiet = await page.evaluate(({ quietMs, remainingMs }) => new Promise(resolve => {
    let timer;
    const finish = value => { observer.disconnect(); clearTimeout(timer); clearTimeout(limit); resolve(value); };
    const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => finish(true), quietMs); });
    const limit = setTimeout(() => finish(false), remainingMs);
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    timer = setTimeout(() => finish(true), quietMs);
  }), { quietMs, remainingMs: Math.max(quietMs + 100, deadline - Date.now()) });
  return idle && quiet;
}

export async function scrollThrough(page, { step = 900, pauseMs = 300, max = 60 } = {}) {
  const bottom = () => page.evaluate(() => Math.round(document.body.getBoundingClientRect().bottom));
  let last = await bottom();
  for (let i = 0; i < max; i++) {
    await page.mouse.wheel(0, step);
    await page.waitForTimeout(pauseMs);
    const now = await bottom();
    const inView = await page.evaluate(() => document.body.getBoundingClientRect().bottom <= innerHeight + 2);
    if (inView || now === last) break;
    last = now;
  }
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.scrollingElement?.scrollTo(0, 0);
    document.body.scrollTo?.(0, 0);
  });
}
