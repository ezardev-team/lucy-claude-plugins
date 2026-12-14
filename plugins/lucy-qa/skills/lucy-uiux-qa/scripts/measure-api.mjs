#!/usr/bin/env node
// P1–P2: API latency per endpoint in server-cold and server-warm modes.
//   server-cold: every request sends the no-cache header (server must run with PERF_NOCACHE=1)
//   server-warm: one discarded warm-up request, then N measured requests
// Server-Timing (PERF_TRACE=1) is parsed per metric name (e.g. grpc/s3/app) and summarized.
//
//   node measure-api.mjs --base http://localhost:3100 --endpoints endpoints.json \
//     --out reports/uiux-qa/<run>/ [--runs 30] [--modes server-cold,server-warm] [--cookie "..."] \
//     [--nocache-header x-perf-nocache]
// endpoints.json: [{ "name": "fund detail", "group": "funds", "path": "/api/v1/pub/sec-series/fund?id=S000005931" }]
import path from "node:path";
import { list, mdTable, median, ms, parseArgs, quantile, readJson, runInfo, writeFile } from "./lib/common.mjs";

const args = parseArgs(process.argv.slice(2), {
  defaults: { base: "http://localhost:3000", runs: "30", modes: "server-cold,server-warm", cookie: process.env.QA_COOKIE ?? "", "nocache-header": "x-perf-nocache" },
});
if (!args.endpoints || !args.out) throw new Error("--endpoints and --out are required");
const endpoints = readJson(args.endpoints);
const runs = Number(args.runs);
const modes = list(args.modes);

function parseServerTiming(header) {
  const out = {};
  for (const part of (header ?? "").split(",")) {
    const [name, ...params] = part.trim().split(";");
    if (!name) continue;
    const dur = params.map(p => p.trim()).find(p => p.startsWith("dur="));
    const desc = params.map(p => p.trim()).find(p => p.startsWith("desc="));
    out[name] = { dur: dur ? Number(dur.slice(4)) : NaN, desc: desc ? desc.slice(5).replace(/^"|"$/g, "") : "" };
  }
  return out;
}

async function once(target, mode) {
  const headers = { accept: "application/json" };
  if (args.cookie) headers.cookie = args.cookie;
  if (mode === "server-cold") headers[args["nocache-header"]] = "1";
  const start = performance.now();
  try {
    const res = await fetch(args.base + target.path, { headers, redirect: "manual" });
    const body = new Uint8Array(await res.arrayBuffer());
    return { ms: performance.now() - start, status: res.status, bytes: body.byteLength, timing: parseServerTiming(res.headers.get("server-timing")), cache: res.headers.get("x-cache") ?? res.headers.get("cf-cache-status") ?? "" };
  } catch (error) {
    return { ms: performance.now() - start, status: "error", bytes: 0, timing: {}, error: error.message };
  }
}

const results = [];
for (const mode of modes) {
  if (!["server-cold", "server-warm"].includes(mode)) throw new Error(`Unknown mode ${mode}`);
  for (const target of endpoints) {
    if (mode === "server-warm") await once(target, mode);
    const samples = [];
    for (let i = 0; i < runs; i++) samples.push(await once(target, mode));
    const sorted = samples.map(s => s.ms).sort((a, b) => a - b);
    const names = [...new Set(samples.flatMap(s => Object.keys(s.timing)))];
    const timing = Object.fromEntries(names.map(n => [n, { median_dur: median(samples.map(s => s.timing[n]?.dur)), last_desc: samples.at(-1).timing[n]?.desc ?? "" }]));
    const statuses = samples.reduce((m, s) => ((m[s.status] = (m[s.status] ?? 0) + 1), m), {});
    results.push({ mode, ...target, runs, p50: quantile(sorted, 0.5), p95: quantile(sorted, 0.95), max: sorted.at(-1), bytes: median(samples.map(s => s.bytes)), statuses, timing });
    process.stderr.write(`[measure-api] ${mode} ${target.name}\n`);
  }
}

const timingNames = [...new Set(results.flatMap(r => Object.keys(r.timing)))];
const md = [
  "# API 지연 (server-cold / server-warm)",
  "",
  `- base: \`${args.base}\` · 엔드포인트당 ${runs}회 · 측정 ${new Date().toISOString()}`,
  `- server-cold는 \`${args["nocache-header"]}: 1\` 헤더로 인프로세스 캐시를 우회한다(서버에 해당 env가 켜져 있어야 의미가 있음). server-warm은 1회 예열 후 측정.`,
  "- Server-Timing 열은 지표별 중앙값(ms). 헤더가 없으면 '-' (PERF_TRACE 꺼짐).",
  "",
  mdTable(
    ["mode", "group", "request", "p50", "p95", "max", "body bytes", "statuses", ...timingNames.map(n => `${n} ms`)],
    results.map(r => [r.mode, r.group ?? "", r.name, ms(r.p50), ms(r.p95), ms(r.max), r.bytes, Object.entries(r.statuses).map(([k, v]) => `${k}×${v}`).join(" "), ...timingNames.map(n => ms(r.timing[n]?.median_dur))]),
  ),
  "",
].join("\n");
writeFile(path.join(args.out, "perf-api.json"), { ...runInfo({ base: args.base, runs }), results });
writeFile(path.join(args.out, "perf-api.md"), md);
console.log(md);
