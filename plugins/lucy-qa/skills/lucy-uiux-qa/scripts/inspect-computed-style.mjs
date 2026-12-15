#!/usr/bin/env node
// U5–U7 browser layer: what the browser actually resolved, not what the code says.
// Per route × viewport: H1 count, typography role classes vs computed style, off-scale font
// sizes, text contrast against the effective background, token backgrounds that resolved
// to transparent, horizontal overflow, small touch targets, pageerror. axe lives in audit-a11y.mjs.
//
//   node inspect-computed-style.mjs --profile <run>/effective-profile.json --base http://localhost:3100 \
//     --routes /pricing,/data/sec_filings/funds_etfs --out reports/uiux-qa/<run>/ \
//     [--viewports 1440x1000,390x844] [--cookie "..."] [--ready main]
import path from "node:path";
import { cookiesFor, list, loadPlaywright, mdTable, parseArgs, parseViewports, readJson, runInfo, waitForStable, writeFile } from "./lib/common.mjs";

const args = parseArgs(process.argv.slice(2), {
  defaults: { base: "http://localhost:3000", cookie: process.env.QA_COOKIE ?? "", "settle-ms": "800" },
});
if (!args.profile || !args.out) throw new Error("--profile and --out are required");
const profile = readJson(args.profile);
const routes = list(args.routes);
if (!routes.length) throw new Error("--routes is required");
const viewports = parseViewports(args.viewports, "1440x1000,390x844");

function inspect({ typography, extraSizes, contrast, targets, mobileBreakpoint }) {
  const px = v => parseFloat(v);
  const isVisible = el => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0;
  };
  const sel = el => {
    const id = el.id ? `#${el.id}` : "";
    const cls = typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    return `${el.tagName.toLowerCase()}${id}${cls === "." ? "" : cls}`.slice(0, 120);
  };
  const parse = c => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const lum = ({ r, g, b }) => {
    const f = v => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const blend = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  });
  const effectiveBg = el => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage && s.backgroundImage !== "none") return null; // gradient/image: cannot compute
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 1) break;
      }
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) bg = blend(layer, bg);
    return bg;
  };
  const mobile = innerWidth < mobileBreakpoint;
  const out = { h1: [], role_mismatch: [], off_scale: {}, contrast_fail: [], transparent_token_bg: [], small_targets: [], contrast_checked: 0 };

  out.h1 = [...document.querySelectorAll("h1")].filter(isVisible).map(h => h.innerText.trim().slice(0, 80));

  // Role classes vs computed style
  for (const [role, spec] of Object.entries(typography)) {
    const expectedPx = spec.size_rem ? spec.size_rem * px(getComputedStyle(document.documentElement).fontSize) : mobile ? spec.size_px_mobile : spec.size_px_desktop;
    for (const el of document.getElementsByClassName(role)) {
      if (!isVisible(el)) continue;
      const s = getComputedStyle(el);
      const size = px(s.fontSize);
      const lh = s.lineHeight === "normal" ? null : +(px(s.lineHeight) / size).toFixed(2);
      const issues = [];
      if (expectedPx && Math.abs(size - expectedPx) > 0.5) issues.push(`size ${size}px≠${expectedPx}px`);
      if (spec.line_height && lh && Math.abs(lh - spec.line_height) > 0.03) issues.push(`line-height ${lh}≠${spec.line_height}`);
      if (spec.weight && Number(s.fontWeight) !== spec.weight) issues.push(`weight ${s.fontWeight}≠${spec.weight}`);
      if (issues.length && out.role_mismatch.length < 40) out.role_mismatch.push({ role, el: sel(el), text: el.innerText.trim().slice(0, 50), issues });
    }
  }

  // Font sizes in use and text contrast
  const allowed = new Set(extraSizes);
  for (const spec of Object.values(typography)) {
    if (spec.size_rem) allowed.add(+(spec.size_rem * 16).toFixed(2));
    if (spec.size_px_desktop) allowed.add(spec.size_px_desktop);
    if (spec.size_px_mobile) allowed.add(spec.size_px_mobile);
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.textContent.trim() ? 1 : 2) });
  const seen = new Set();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!el || seen.has(el) || !isVisible(el) || el.closest("[aria-hidden='true'],svg,canvas,script,style,noscript")) continue;
    seen.add(el);
    const s = getComputedStyle(el);
    const size = +px(s.fontSize).toFixed(2);
    if (!allowed.has(size)) {
      const k = `${size}px`;
      out.off_scale[k] ??= { count: 0, sample: `${sel(el)} "${el.innerText.trim().slice(0, 40)}"` };
      out.off_scale[k].count++;
    }
    const fg = parse(s.color);
    const bg = effectiveBg(el);
    if (!fg || !bg) continue;
    const ratio = (() => {
      const f = blend(fg, bg);
      const [a, b] = [lum(f), lum(bg)].sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05);
    })();
    out.contrast_checked++;
    const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
    const need = large ? contrast.large : contrast.normal;
    const disabled = el.closest("[disabled],[aria-disabled='true']");
    if (ratio < need && !disabled && out.contrast_fail.length < 60)
      out.contrast_fail.push({ el: sel(el), text: el.innerText.trim().slice(0, 40), ratio: +ratio.toFixed(2), need, color: s.color, size });
  }

  // Elements that request a token background but resolved to transparent (phantom token)
  for (const el of document.querySelectorAll("[class*='bg-']")) {
    if (!isVisible(el)) continue;
    const classes = (typeof el.className === "string" ? el.className : "").split(/\s+/).filter(c => /^bg-/.test(c) && !/^bg-(transparent|none|clip|cover|contain|center|no-repeat|gradient|linear|radial|fixed|local|scroll)/.test(c));
    if (!classes.length) continue;
    const s = getComputedStyle(el);
    if (s.backgroundColor === "rgba(0, 0, 0, 0)" && s.backgroundImage === "none" && out.transparent_token_bg.length < 40)
      out.transparent_token_bg.push({ el: sel(el), classes });
  }

  // Touch targets (mobile only)
  if (mobile) {
    for (const el of document.querySelectorAll("a[href],button,[role='button'],input:not([type='hidden']),select,textarea,[role='tab'],[role='radio'],[role='checkbox']")) {
      if (!isVisible(el) || el.closest("p,li > p")) continue; // inline links inside text are exempt
      const r = el.getBoundingClientRect();
      // A positioned ::before/::after that takes pointer events is part of the hit area.
      let hitWidth = r.width;
      let hitHeight = r.height;
      if (getComputedStyle(el).position !== "static") {
        for (const pseudo of ["::before", "::after"]) {
          const p = getComputedStyle(el, pseudo);
          if (p.content === "none" || p.display === "none" || p.pointerEvents === "none" || !["absolute", "fixed"].includes(p.position)) continue;
          hitWidth = Math.max(hitWidth, parseFloat(p.width) || 0);
          hitHeight = Math.max(hitHeight, parseFloat(p.height) || 0);
        }
      }
      const small = Math.min(hitWidth, hitHeight);
      if (small < targets.mobile && out.small_targets.length < 60)
        out.small_targets.push({ el: sel(el), text: (el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 30), w: Math.round(hitWidth), h: Math.round(hitHeight), below_minimum: small < targets.minimum });
    }
  }
  out.overflow = document.documentElement.scrollWidth > innerWidth;
  return out;
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const vp of viewports) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion: "reduce" });
    await context.addCookies(cookiesFor(args.base, args.cookie));
    for (const route of routes) {
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", e => pageErrors.push(e.message));
      const row = { route, viewport: vp.label };
      try {
        const res = await page.goto(args.base + route, { waitUntil: "load", timeout: 60000 });
        row.http = res?.status();
        if (args.ready) await page.locator(args.ready).first().waitFor({ timeout: 30000 });
        await page.waitForTimeout(Number(args["settle-ms"]));
        row.stable = await waitForStable(page);
        Object.assign(
          row,
          await page.evaluate(inspect, {
            typography: profile.typography ?? {},
            extraSizes: profile.extra_font_sizes_px ?? [],
            contrast: profile.contrast ?? { normal: 4.5, large: 3 },
            targets: profile.target_size_px ?? { mobile: 44, minimum: 24 },
            mobileBreakpoint: profile.mobile_breakpoint_px ?? 768,
          }),
        );
        row.screenshot = path.join("screens", `${route.replaceAll("/", "_") || "_root"}__page__${vp.label}.png`);
        await page.screenshot({ path: path.join(args.out, row.screenshot), fullPage: true });
      } catch (error) {
        row.error = error.message.slice(0, 300);
      }
      row.page_errors = pageErrors;
      results.push(row);
      process.stderr.write(`[computed-style] ${route} @${vp.label} ${row.error ? "ERROR" : "ok"}\n`);
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser.close();
}

// Same defect on many nodes (chips in every row) is one finding: group by key, keep a count and one example.
function grouped(items = [], key, example) {
  const m = new Map();
  for (const it of items) {
    const k = key(it);
    if (!m.has(k)) m.set(k, [k, 0, example(it)]);
    m.get(k)[1]++;
  }
  return [...m.values()].sort((a, b) => b[1] - a[1]);
}

const md = [
  "# UI 브라우저 측정 (computed style)",
  "",
  `- base: \`${args.base}\` · viewport: ${viewports.map(v => `${v.width}x${v.height}`).join(", ")}`,
  "- 대비·터치 대상은 A11Y 모드에서도 이 결과를 쓴다. 자동 측정 통과는 WCAG 전체 준수를 뜻하지 않는다. HTTP 4xx/5xx 화면은 정상 UI 검사로 세지 않는다.",
  "",
  mdTable(
    ["route", "vp", "HTTP", "H1", "역할 불일치", "스케일 밖 크기", "대비 미달", "투명 토큰 배경", "작은 터치 대상", "넘침", "pageerror"],
    results.map(r => [r.route, r.viewport, r.http ?? r.error, r.h1?.length ?? "-", r.role_mismatch?.length ?? "-", Object.keys(r.off_scale ?? {}).join(" ") || 0, r.contrast_fail?.length ?? "-", r.transparent_token_bg?.length ?? "-", r.small_targets?.length ?? "-", r.overflow ? "예" : "아니오", r.page_errors.length]),
  ),
  "",
  ...results.flatMap(r => [
    `## ${r.route} @${r.viewport}`,
    "",
    r.h1 && r.h1.length !== 1 ? `- **H1 ${r.h1.length}개**: ${r.h1.join(" / ")}` : null,
    ...grouped(r.role_mismatch, m => `${m.role} — ${m.issues.join(", ")}`, m => `\`${m.el}\` "${m.text.replace(/\s+/g, " ").slice(0, 40)}"`).map(([k, n, ex]) => `- 역할 ${k}: ${n}곳 (예: ${ex})`),
    ...grouped(r.contrast_fail, c => `${c.ratio}:1 < ${c.need}:1 (${c.color})`, c => `\`${c.el}\` "${c.text}" ${c.size}px`).map(([k, n, ex]) => `- 대비 ${k}: ${n}곳 (예: ${ex})`),
    ...grouped(r.transparent_token_bg, t => t.classes.join(" "), t => `\`${t.el}\``).map(([k, n, ex]) => `- 토큰 배경이 투명으로 해석됨 ${k}: ${n}곳 (예: ${ex})`),
    ...(r.stable === false ? ["- 안정 대기 시간 초과: 네트워크나 DOM이 10초 안에 잠잠해지지 않았다. 늦게 뜨는 값이 빠졌을 수 있다."] : []),
    ...(r.small_targets ?? []).filter(t => t.below_minimum).slice(0, 15).map(t => `- 24px 미만 대상: \`${t.el}\` "${t.text}" ${t.w}×${t.h}`),
    "",
  ]),
].filter(line => line !== null).join("\n");
writeFile(path.join(args.out, "ui-computed.json"), { ...runInfo({ base: args.base }), results });
writeFile(path.join(args.out, "ui-computed.md"), md);
console.log(md);
