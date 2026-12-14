#!/usr/bin/env node
// U1–U6 static layer: scan changed files for design-system rule violations,
// duplicate-component candidates and static accessibility rules (A2/A3). Regex/heuristic based (not an AST): every finding is a
// candidate the LLM review must confirm by reading the code. No dependencies.
//
//   node scan-ui-static.mjs --repo /path/to/repo --profile <run>/effective-profile.json \
//     [--base origin/master] [--files a.tsx,b.tsx] [--all] --out reports/uiux-qa/<run>/
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { list, mdTable, parseArgs, readJson, writeFile } from "./lib/common.mjs";

const args = parseArgs(process.argv.slice(2), { flags: ["all"], defaults: { base: "origin/master" } });
if (!args.repo || !args.profile || !args.out) throw new Error("--repo, --profile and --out are required");
const repo = path.resolve(args.repo);
const profile = readJson(args.profile);
const exts = profile.extensions ?? [".ts", ".tsx", ".css"];
const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).split("\n").filter(Boolean);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".next", ".git"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(path.relative(repo, full));
  }
  return out;
}

// ---- U1 inventory --------------------------------------------------------------
let files = list(args.files);
if (!files.length) {
  if (args.all) files = profile.source_roots.flatMap(r => walk(path.join(repo, r)));
  else {
    const changed = new Set([
      ...git("diff", "--name-only", "--diff-filter=AMR", `${args.base}...HEAD`),
      ...git("diff", "--name-only", "--diff-filter=AMR"),
      ...git("ls-files", "--others", "--exclude-standard"),
    ]);
    files = [...changed];
  }
}
files = files.filter(f => exts.includes(path.extname(f)) && fs.existsSync(path.join(repo, f)) && !/__tests__|\.test\.|\.spec\.|\.stories\./.test(f));
const newFiles = new Set(args.all || args.files ? [] : git("diff", "--name-only", "--diff-filter=A", `${args.base}...HEAD`).concat(git("ls-files", "--others", "--exclude-standard")));

// ---- defined tokens --------------------------------------------------------------
const cssFiles = profile.source_roots.flatMap(r => walk(path.join(repo, r))).filter(f => f.endsWith(".css"));
const definedVars = new Set();
for (const f of cssFiles) for (const m of fs.readFileSync(path.join(repo, f), "utf8").matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) definedVars.add(m[1]);
for (const v of profile.runtime_vars ?? []) definedVars.add(v);
// Variables defined from JS/TS: next/font `variable: "--font-x"`, inline style objects, setProperty.
for (const f of profile.source_roots.flatMap(r => walk(path.join(repo, r))).filter(f => /\.(ts|tsx)$/.test(f))) {
  const t = fs.readFileSync(path.join(repo, f), "utf8");
  for (const m of t.matchAll(/(?:variable:\s*|setProperty\(\s*)["'`](--[a-zA-Z0-9_-]+)|["'](--[a-zA-Z0-9_-]+)["']\s*:/g)) definedVars.add(m[1] ?? m[2]);
}
const colorTokens = new Set([...definedVars].filter(v => v.startsWith("--color-")).map(v => v.slice(8)));
const textTokens = new Set([...definedVars].filter(v => v.startsWith("--text-") && !v.includes("--", 2)).map(v => v.slice(7)));

// Tailwind v4 default theme namespaces: defined by the framework, not by project CSS.
// Also runtime vars set by Radix (--radix-*) and dynamic names built in template strings (ending in "-").
const TAILWIND_THEME_VAR = /^--radix-|-$|^--(spacing|leading-|tracking-|text-(xs|sm|base|lg|\d?xl)(--|$)|font-(weight-|sans|serif|mono)|radius-|shadow-|inset-shadow-|drop-shadow-|ease-|animate-|blur-|perspective-|aspect-|breakpoint-|container-|default-|tw-|color-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)\b)/;
const TW_PALETTE = /^(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}$/;
const TW_KEYWORDS = new Set(["white", "black", "transparent", "current", "inherit", "none"]);
const TEXT_NON_COLOR = /^(xs|sm|base|lg|[2-9]?xl|left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip)$/;
const BORDER_NON_COLOR = /^([0-9]+|x|y|t|b|l|r|s|e|solid|dashed|dotted|double|hidden|none|collapse|separate|spacing.*|[xytblrse]-[0-9]+|[xytblrse]-\[.*|[xytblrse])$/;

const allowedRaw = (profile.raw_color_allowed ?? []).map(p => new RegExp(p));
const isSkeletonFile = f => (profile.skeleton_files ?? ["skeleton"]).some(p => f.toLowerCase().includes(p));
const uiDir = profile.ui_dir;

const findings = [];
const seen = new Set();
// Effective profile from overlay.mjs: rules the repo disabled are skipped, and a severity the repo
// replaced (source "repo") wins over the script default. Plain profiles without these keys behave as before.
const disabledRules = new Set(profile.disabled_rules ?? []);
const repoRules = new Map((profile.rules ?? []).filter(r => r.source === "repo").map(r => [r.id, r]));
const add = (file, line, rule, severity, message, snippet) => {
  if (disabledRules.has(rule)) return;
  severity = repoRules.get(rule)?.severity ?? severity;
  const detail = rule === "U4-raw-color" ? "" : rule === "U4-undefined-var" ? message.match(/--[\w-]+/)?.[0] : snippet;
  const key = `${file}:${line}:${rule}:${detail}`;
  if (seen.has(key)) return;
  seen.add(key);
  findings.push({ file, line, rule, severity, message, snippet: snippet?.trim().slice(0, 160) });
};

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

function classTokens(text) {
  const tokens = [];
  for (const m of text.matchAll(/className\s*=\s*(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\}|\{([^}]*)\})/g)) {
    const body = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
    for (const s of body.matchAll(/["'`]([^"'`]*)["'`]/g)) tokens.push(...s[1].split(/\s+/).map(t => ({ t, i: m.index })));
    if (m[1] ?? m[2] ?? m[3]) tokens.push(...(m[1] ?? m[2] ?? m[3]).split(/\s+/).map(t => ({ t, i: m.index })));
  }
  for (const m of text.matchAll(/\b(?:cn|cva|clsx|twMerge)\(([\s\S]*?)\)/g))
    for (const s of m[1].matchAll(/["'`]([^"'`]*)["'`]/g)) tokens.push(...s[1].split(/\s+/).map(t => ({ t, i: m.index })));
  return tokens.filter(x => x.t);
}

for (const file of files) {
  const text = fs.readFileSync(path.join(repo, file), "utf8");
  const isCss = file.endsWith(".css");
  const inUi = uiDir && file.startsWith(uiDir);

  // U4 raw colors
  if (!allowedRaw.some(r => r.test(file))) {
    for (const m of text.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\(/g)) {
      const lineText = text.split("\n")[lineOf(text, m.index) - 1];
      if (/^\s*(\/\/|\*|\/\*)/.test(lineText) || /href=|url\(|#[0-9a-f]{3,8}"?\s*\/\/\s*qa-allow/.test(lineText)) continue;
      if (isCss && /^\s*--[\w-]+\s*:/.test(lineText) && (profile.token_definition_files ?? []).includes(file)) continue;
      add(file, lineOf(text, m.index), "U4-raw-color", "P1", "원시 색상 값. 역할 토큰을 사용", lineText);
    }
  }
  // U4 undefined CSS variables (phantom tokens)
  for (const m of text.matchAll(/var\((--[a-zA-Z0-9_-]+)/g))
    if (!definedVars.has(m[1]) && !TAILWIND_THEME_VAR.test(m[1])) add(file, lineOf(text, m.index), "U4-undefined-var", "P1", `정의되지 않은 CSS 변수 ${m[1]} (투명/기본값으로 렌더될 수 있음)`, m[0]);

  if (!isCss) {
    // U4/U5 utility classes
    for (const { t, i } of classTokens(text)) {
      const bare = t
        .replace(/^[^\w[!(&-]+|["'`}{,;]+$/g, "")
        .replace(/\)+$/, m => m.slice(0, Math.max(0, (t.match(/\(/g) ?? []).length - (t.match(/\)/g) ?? []).length + m.length)))
        .split(":")
        .pop()
        .replace(/^!|!$/g, "")
        .split("/")[0]
        .replace(/^(border|divide)-[xytblrse]-(?=[a-z])/, "$1-");
      if (TAILWIND_THEME_VAR.test(bare.match(/\((--[\w-]+)\)/)?.[1] ?? "")) continue;
      const cm = bare.match(/^(bg|text|border|ring|outline|fill|stroke|from|via|to|divide|placeholder|decoration|accent|caret)-(.+)$/);
      const shorthandVar = bare.match(/^[a-z-]+-\((--[\w-]+)\)$/); // Tailwind v4 text-(--x)
      if (shorthandVar) {
        if (!definedVars.has(shorthandVar[1]) && !TAILWIND_THEME_VAR.test(shorthandVar[1])) add(file, lineOf(text, i), "U4-undefined-var", "P1", `정의되지 않은 변수 ${shorthandVar[1]}`, t);
        continue;
      }
      if (cm && !cm[2].startsWith("[")) {
        const [, prefix, value] = cm;
        if (prefix === "text" && (TEXT_NON_COLOR.test(value) || textTokens.has(value))) continue;
        if (["border", "divide", "outline", "ring"].includes(prefix) && (BORDER_NON_COLOR.test(value) || /^offset/.test(value))) continue;
        if (prefix === "bg" && /^(clip|origin|fixed|local|scroll|repeat|no-repeat|cover|contain|auto|center|top|bottom|left|right|gradient|linear|radial|conic|none|blend)/.test(value)) continue;
        if (prefix === "decoration" && /^(solid|double|dotted|dashed|wavy|auto|from-font|clone|slice|\d)/.test(value)) continue;
        if (TW_KEYWORDS.has(value) || colorTokens.has(value)) continue;
        if (TW_PALETTE.test(value)) add(file, lineOf(text, i), "U4-palette-class", "P2", `Tailwind 기본 팔레트 ${t}. 역할 토큰 우선`, t);
        else if (!/^(opacity|\d)/.test(value)) add(file, lineOf(text, i), "U4-unknown-token-class", "P1", `정의된 --color-* 토큰이 없는 클래스 ${t}`, t);
      }
      if (/^(text|leading|tracking|font)-\[[\d.]+(px|rem|em)?\]$/.test(bare)) add(file, lineOf(text, i), "U5-arbitrary-type", "P1", `임의 타이포 값 ${t}. 타이포 역할 사용`, t);
      if (/^(bg|text|border|fill|stroke|ring)-\[(#|rgb|hsl)/.test(bare)) add(file, lineOf(text, i), "U4-raw-color", "P1", `임의 색상 값 ${t}`, t);
      if (/^(bg|text|border)-\[var\(--/.test(bare)) {
        const v = bare.match(/var\((--[\w-]+)/)[1];
        if (!definedVars.has(v) && !TAILWIND_THEME_VAR.test(v)) add(file, lineOf(text, i), "U4-undefined-var", "P1", `정의되지 않은 변수 ${v}`, t);
      }
      if (/^(p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-\[\d+px\]$/.test(bare)) add(file, lineOf(text, i), "U6-arbitrary-spacing", "P2", `임의 간격 ${t}. 4px 계열 스케일 사용`, t);
      if (bare === "animate-pulse" && !isSkeletonFile(file)) add(file, lineOf(text, i), "P6-direct-pulse", "P1", "직접 animate-pulse. 공통 Skeleton 사용", t);
    }
    for (const m of text.matchAll(/fontSize\s*:\s*["'`]?[\d.]+/g)) add(file, lineOf(text, m.index), "U5-inline-font-size", "P2", "인라인 fontSize", m[0]);

    // U2 primitives
    for (const m of text.matchAll(/from\s+["']([^"']+)["']/g)) {
      const mod = m[1];
      if ((profile.banned_imports ?? []).some(b => mod === b || mod.startsWith(b))) add(file, lineOf(text, m.index), "U2-banned-import", "P1", `금지된 UI 라이브러리 ${mod}`, m[0]);
      if (!inUi && profile.ui_wrappers?.[mod]) add(file, lineOf(text, m.index), "U2-bypass-wrapper", "P2", `${mod} 직접 사용. ${profile.ui_wrappers[mod]} 래퍼 우선`, m[0]);
    }
    if (/<(Tabs|TabsList|TabsTrigger)\b/.test(text) && !/<TabsContent\b|Tabs\.Content|TabsPrimitive\.Content/.test(text) && !inUi)
      add(file, lineOf(text, text.search(/<Tabs/)), "U2-tabs-without-panel", "P1", "Tabs에 대응 패널 없음. 결과를 바꾸는 필터면 ToggleGroup", "<Tabs ...>");
    for (const m of text.matchAll(/<button\b(?![^>]*\btype=)[^>]*>/g)) add(file, lineOf(text, m.index), "U2-button-no-type", "P2", "native button에 type 없음", m[0]);
    if (/<form\b|onSubmit=/.test(text) && /<Button\b/.test(text) && !/type=["']submit["']/.test(text))
      add(file, lineOf(text, text.search(/<form\b|onSubmit=/)), "U2-submit-type", "P1", "폼에 type=\"submit\" 버튼 없음 (Button 기본 type은 button)", "");
    if (!inUi && /aria-label=["']breadcrumb["']/i.test(text)) add(file, lineOf(text, text.search(/aria-label=["']breadcrumb/i)), "U3-duplicate-breadcrumb", "P1", "Breadcrumb 직접 구현. ui/breadcrumb 사용", "");
    if (!inUi && /<table\b/.test(text)) add(file, lineOf(text, text.search(/<table\b/)), "U3-raw-table", "P2", "raw <table>. ui/table 사용 검토", "");
    if (/\/page\.tsx$/.test(file) && (text.match(/<h1\b/g) ?? []).length > 1) add(file, 1, "U5-multiple-h1", "P1", "page.tsx에 h1 2개 이상", "");

    // A2/A3 accessibility (static layer; the browser layer is audit-a11y.mjs)
    const lines = text.split("\n");
    const inComment = i => /^\s*(\/\/|\*|\/\*|\{\/\*)/.test(lines[lineOf(text, i) - 1]);
    const a11y = (re, fn) => {
      for (const m of text.matchAll(re)) if (!inComment(m.index)) fn(m);
    };
    a11y(/<(img|Image)\b(?![^>]*\balt=)[^>]*>/g, m => add(file, lineOf(text, m.index), "A2-img-no-alt", "P1", "alt 없는 이미지. 장식이면 alt=\"\"", m[0]));
    a11y(/<(button|Button)\b([^>]*)>\s*<([A-Z]\w*)\b[^>]*\/>\s*<\/\1>/g, m => {
      if (!/aria-label|aria-labelledby|title=/.test(m[2])) add(file, lineOf(text, m.index), "A2-icon-button-no-label", "P1", `아이콘만 있는 버튼에 aria-label 없음 (<${m[3]} />)`, m[0]);
    });
    a11y(/<(div|span|li|td|tr|p|section|article)\b([^>]*?)\bonClick=/g, m => {
      if (!/\brole=/.test(m[2]) || !/onKeyDown|onKeyUp/.test(text.slice(m.index, m.index + 400))) add(file, lineOf(text, m.index), "A3-click-non-interactive", "P1", `<${m[1]} onClick>: 키보드로 쓸 수 없음. button/Link 또는 role+tabIndex+키 처리`, m[0]);
    });
    // Skipped when the profile declares an unlayered global :focus-visible rule that overrides
    // outline-none; audit-a11y.mjs A3 then decides from the rendered focus style.
    if (!profile.a11y?.global_focus_rule) a11y(/(?:^|[\s"'`])(?:focus:)?outline-none\b/gm, m => {
      const ln = lineOf(text, m.index);
      // Look ±4 lines (cva/cn arrays). tabIndex={-1} targets receive programmatic focus only;
      // data-[highlighted] is Radix's roving-focus indicator for menu/select items.
      const near = lines.slice(Math.max(0, ln - 5), ln + 4).join("\n");
      if (!/focus-visible:|focus:ring|focus:border|focus-within:|data-\[highlighted\]|tabIndex=\{-1\}/.test(near)) add(file, ln, "A3-outline-none", "P1", "outline-none 후 대체 포커스 표시 없음 (앞뒤 4줄 기준)", lines[ln - 1]);
    });
    a11y(/tab[iI]ndex=\{?["']?([1-9]\d*)/g, m => add(file, lineOf(text, m.index), "A3-positive-tabindex", "P2", `양수 tabIndex ${m[1]}. 문서 순서를 바꿈`, m[0]));
    if (!inUi && /role=["']status["'][^>]*aria-busy/.test(text) && /skeleton/i.test(text)) add(file, lineOf(text, text.search(/role=["']status/)), "P6-status-ownership", "P2", "스켈레톤 status 직접 선언. 상위·공통 컴포넌트와 중복 안내 여부 확인", "");
  }
}

// ---- U3 duplicate component candidates -----------------------------------------------
function signature(file) {
  const text = fs.readFileSync(path.join(repo, file), "utf8");
  const names = [...text.matchAll(/export\s+(?:default\s+)?(?:function|const)\s+([A-Z]\w*)/g)].map(m => m[1]);
  const props = new Set();
  for (const m of text.matchAll(/(?:interface|type)\s+\w*Props\b[^{]*\{([\s\S]*?)\n\}/g))
    for (const p of m[1].matchAll(/^\s*(\w+)\??\s*:/gm)) props.add(p[1]);
  for (const m of text.matchAll(/(?:function\s+[A-Z]\w*|=)\s*\(\s*\{([^}]*)\}/g))
    for (const p of m[1].split(",")) {
      const name = p.trim().split(/[=:\s]/)[0].replace("...", "");
      if (name) props.add(name);
    }
  const tags = new Set([...text.matchAll(/<([A-Za-z][\w.]*)/g)].map(m => m[1]));
  const classes = new Set(classTokens(text).map(x => x.t.split(":").pop()));
  const words = new Set(names.concat(path.basename(file, path.extname(file))).flatMap(n => n.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[\s_-]+/)).filter(w => w.length > 2));
  return { file, names, props, tags, classes, words, importsUi: uiDir ? text.includes(uiDir.replace(/^src\//, "@/")) || text.includes("components/ui") : false };
}
const jaccard = (a, b, min = 1) => {
  if (a.size < min || b.size < min) return 0; // tiny sets (one <span>) are not evidence
  if (!a.size && !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
};

const duplicates = [];
if (uiDir && fs.existsSync(path.join(repo, uiDir))) {
  const catalog = fs.readdirSync(path.join(repo, uiDir)).filter(f => f.endsWith(".tsx")).map(f => signature(path.join(uiDir, f)));
  const candidates = files.filter(f => f.endsWith(".tsx") && !f.startsWith(uiDir) && !/\/(page|layout|loading|error|not-found)\.tsx$/.test(f));
  for (const file of candidates) {
    const sig = signature(file);
    if (!sig.names.length) continue;
    const scored = catalog
      .map(c => {
        const s = { name: jaccard(sig.words, c.words), props: jaccard(sig.props, c.props, 2), jsx: jaccard(sig.tags, c.tags, 3), style: jaccard(sig.classes, c.classes, 3) };
        return { ui: c.file, score: +(0.2 * s.name + 0.3 * s.props + 0.25 * s.jsx + 0.25 * s.style).toFixed(2), signals: s };
      })
      // Require a structural signal (props or JSX) so shared utility classes alone do not match.
      .filter(x => x.score >= (profile.duplicate_threshold ?? 0.4) && Math.max(x.signals.props, x.signals.jsx) >= 0.4)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    if (scored.length) duplicates.push({ file, components: sig.names, is_new: newFiles.has(file), imports_ui: sig.importsUi, candidates: scored });
  }
}

const summary = { repo, base: args.base, files_scanned: files.length, findings, duplicates, counts: findings.reduce((m, f) => ((m[f.rule] = (m[f.rule] ?? 0) + 1), m), {}) };
const md = [
  "# UI 정적 스캔 (후보 — 코드 확인 후 판정)",
  "",
  `- 대상: ${files.length}개 파일 (${args.all ? "전체" : args.files ? "지정" : `${args.base}...HEAD + 작업 트리`})`,
  `- 정의된 CSS 변수 ${definedVars.size}개, --color-* 토큰 ${colorTokens.size}개 기준`,
  "",
  "## 규칙별 건수",
  "",
  mdTable(["규칙", "건수"], Object.entries(summary.counts).sort()),
  "",
  "## 발견 목록",
  "",
  findings.length ? mdTable(["심각도", "규칙", "위치", "내용", "코드"], findings.map(f => [f.severity, f.rule, `${f.file}:${f.line}`, f.message, f.snippet ? `\`${f.snippet}\`` : ""])) : "없음",
  "",
  "## 중복 컴포넌트 후보 (U3)",
  "",
  duplicates.length
    ? mdTable(["신규/변경 파일", "컴포넌트", "ui import", "후보 (점수: 이름/props/JSX/스타일)"], duplicates.map(d => [d.file + (d.is_new ? " (신규)" : ""), d.components.join(", "), d.imports_ui ? "예" : "아니오", d.candidates.map(c => `${path.basename(c.ui)} ${c.score} (${c.signals.name.toFixed(2)}/${c.signals.props.toFixed(2)}/${c.signals.jsx.toFixed(2)}/${c.signals.style.toFixed(2)})`).join("<br>")]))
    : "후보 없음",
  "",
].join("\n");
writeFile(path.join(args.out, "ui-static.json"), summary);
writeFile(path.join(args.out, "ui-static.md"), md);
console.log(md);
