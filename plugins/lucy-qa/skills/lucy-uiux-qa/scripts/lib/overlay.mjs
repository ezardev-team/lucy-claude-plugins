#!/usr/bin/env node
// Skill overlay resolver (skill-kit). Merges a generic skill's defaults with the target repo's
// overlay so that the repo wins on the same key and the same rule id. Node 18+, no dependencies.
// This file is copied verbatim into every skill that supports overlays; lint-skill.mjs checks
// that the copies stay byte-identical to plugins/skill-kit/skills/ezar-skill-creator/lib/overlay.mjs.
//
//   node overlay.mjs --skill-dir <skill dir> [--repo <repo root>] [--out effective.json]
//
// Generic side (in the marketplace):
//   <skill-dir>/skill.json             { "scope": "generic+overlay", "plugin": "<plugin>" }
//   <skill-dir>/defaults/config.json   generic defaults
//   <skill-dir>/defaults/rules.json    [{ "id": "...", ... }]
//   <skill-dir>/overlay.schema.json    { "schema_version": 1, "keys": { "a.b": "number", "c": "object", "d.*": "any" }, "rules": true }
// Repo side (in the target repo, committed):
//   .agents/skill-overlays/<plugin>/<skill dir name>/overlay.json
//     { "schema_version": 1, "config": {...}, "rules": { "disable": [id], "replace": { id: {...} }, "add": [{ "id": ... }] } }
//   .agents/skill-overlays/<plugin>/<skill dir name>/notes.md   repo context; wins over SKILL.md prose on conflict
//
// Merge: objects deep-merge (repo wins per key), arrays and scalars are replaced, {"$append": [...]}
// appends to the default array. Keys not declared in the schema are errors, never silently ignored.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const OVERLAY_LIB_VERSION = 1;
const RESERVED = new Set(["rules", "disabled_rules", "_overlay"]);
const TYPES = new Set(["string", "number", "boolean", "array", "object", "any"]);

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const typeOf = v => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback);
const show = v => (v === undefined ? "(없음)" : JSON.stringify(v).slice(0, 80));

/** Declared type for a key path, or null. "a.*" covers any direct child of a; "object"/"any" cover their subtree. */
function declaredType(keys, parts) {
  for (let i = 1; i <= parts.length; i++) {
    for (const k of [parts.slice(0, i).join("."), [...parts.slice(0, i - 1), "*"].join(".")]) {
      const t = keys[k];
      if (!t) continue;
      if (i === parts.length) return t;
      if (t === "object" || t === "any") return "any";
    }
  }
  return null;
}

export function repoRootOf(cwd = process.cwd()) {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return cwd;
  }
}

export function overlayDirFor(repoRoot, plugin, skill) {
  return path.join(repoRoot, ".agents", "skill-overlays", plugin, skill);
}

/**
 * @returns {{ effective: object, report: object, errors: string[] }}
 *   effective = merged config + rules (active) + disabled_rules + _overlay (provenance)
 */
export function resolveOverlay({ skillDir, repoRoot }) {
  const errors = [];
  const meta = readJson(path.join(skillDir, "skill.json"), null);
  if (!meta?.plugin) errors.push(`skill.json에 plugin이 없습니다: ${skillDir}`);
  const skill = path.basename(path.resolve(skillDir));
  const defaults = readJson(path.join(skillDir, "defaults", "config.json"), {});
  const defaultRules = readJson(path.join(skillDir, "defaults", "rules.json"), []);
  const schema = readJson(path.join(skillDir, "overlay.schema.json"), null);
  if (!schema) errors.push(`overlay.schema.json이 없습니다: ${skillDir}`);
  const keys = schema?.keys ?? {};
  for (const [k, t] of Object.entries(keys)) {
    if (!TYPES.has(t)) errors.push(`스키마 키 ${k}의 타입 ${t}는 지원하지 않습니다 (${[...TYPES].join("|")})`);
    if (RESERVED.has(k.split(".")[0])) errors.push(`스키마 키 ${k}는 예약어(${[...RESERVED].join(", ")})를 씁니다`);
  }

  const dir = meta?.plugin ? overlayDirFor(repoRoot, meta.plugin, skill) : null;
  const overlayFile = dir && path.join(dir, "overlay.json");
  const notesFile = dir && path.join(dir, "notes.md");
  let overlay = null;
  if (overlayFile && fs.existsSync(overlayFile)) {
    try {
      overlay = JSON.parse(fs.readFileSync(overlayFile, "utf8"));
    } catch (error) {
      errors.push(`overlay.json을 읽을 수 없습니다: ${error.message}`);
    }
  }
  if (overlay && schema && overlay.schema_version !== schema.schema_version)
    errors.push(`overlay schema_version ${overlay.schema_version}이 스킬 스키마 ${schema.schema_version}와 다릅니다`);

  const report = { overridden: [], appended: [], disabled: [], replaced: [], added: [] };

  function merge(base, over, parts) {
    const out = isObj(base) ? { ...base } : {};
    for (const [k, v] of Object.entries(over)) {
      const p = [...parts, k];
      const key = p.join(".");
      if (parts.length === 0 && RESERVED.has(k)) {
        errors.push(`config.${key}는 예약어라 덮어쓸 수 없습니다`);
        continue;
      }
      const t = declaredType(keys, p);
      if (isObj(v) && "$append" in v) {
        if (t !== "array" && t !== "any") errors.push(`config.${key}: 스키마에 배열로 선언되지 않아 $append를 쓸 수 없습니다`);
        else if (!Array.isArray(v.$append)) errors.push(`config.${key}: $append 값은 배열이어야 합니다`);
        else {
          out[k] = [...(Array.isArray(out[k]) ? out[k] : []), ...v.$append];
          report.appended.push({ key, added: v.$append });
        }
        continue;
      }
      if (isObj(v) && (t === null || t === "object" || t === "any")) {
        if (t === null && !Object.keys(keys).some(d => d.startsWith(`${key}.`))) {
          errors.push(`config.${key}: 스키마에 없는 키입니다`);
          continue;
        }
        out[k] = merge(out[k], v, p);
        continue;
      }
      if (!t) {
        errors.push(`config.${key}: 스키마에 없는 키입니다`);
        continue;
      }
      if (t !== "any" && typeOf(v) !== t && !(v === null && t !== "object")) {
        errors.push(`config.${key}: ${t}이어야 하는데 ${typeOf(v)}입니다`);
        continue;
      }
      report.overridden.push({ key, value: v, default: getPath(defaults, p) });
      out[k] = v;
    }
    return out;
  }

  const config = overlay?.config ? merge(defaults, overlay.config, []) : { ...defaults };

  const rules = new Map();
  for (const r of defaultRules) {
    if (!r?.id) errors.push("defaults/rules.json에 id 없는 규칙이 있습니다");
    else if (rules.has(r.id)) errors.push(`defaults/rules.json 규칙 id ${r.id}가 중복입니다`);
    else rules.set(r.id, { ...r, source: "default" });
  }
  const ops = overlay?.rules ?? {};
  const hasOps = (ops.disable?.length ?? 0) + Object.keys(ops.replace ?? {}).length + (ops.add?.length ?? 0) > 0;
  if (hasOps && schema && schema.rules !== true) errors.push("이 스킬은 규칙 오버레이를 허용하지 않습니다 (schema.rules != true)");
  else {
    for (const id of ops.disable ?? []) {
      if (!rules.has(id)) errors.push(`rules.disable: 없는 규칙 id ${id}`);
      else {
        rules.get(id).disabled = true;
        report.disabled.push(id);
      }
    }
    for (const [id, patch] of Object.entries(ops.replace ?? {})) {
      if (!rules.has(id)) errors.push(`rules.replace: 없는 규칙 id ${id}`);
      else {
        rules.set(id, { ...rules.get(id), ...patch, id, source: "repo" });
        report.replaced.push(id);
      }
    }
    for (const r of ops.add ?? []) {
      if (!r?.id) errors.push("rules.add: id 없는 규칙이 있습니다");
      else if (rules.has(r.id)) errors.push(`rules.add: ${r.id}는 이미 있는 규칙 id입니다 (바꾸려면 replace)`);
      else {
        rules.set(r.id, { ...r, source: "repo" });
        report.added.push(r.id);
      }
    }
  }

  const all = [...rules.values()];
  const effective = {
    ...config,
    rules: all.filter(r => !r.disabled),
    disabled_rules: all.filter(r => r.disabled).map(r => r.id),
    _overlay: {
      lib_version: OVERLAY_LIB_VERSION,
      plugin: meta?.plugin ?? null,
      skill,
      repo_root: repoRoot,
      overlay_path: overlay ? overlayFile : null,
      notes_path: notesFile && fs.existsSync(notesFile) ? notesFile : null,
      ...report,
    },
  };
  return { effective, report, errors };
}

function getPath(obj, parts) {
  return parts.reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

export function summarize(effective) {
  const o = effective._overlay;
  const lines = [];
  if (!o.overlay_path) {
    lines.push(`적용 오버레이: 없음 (범용 기본값만 사용) — 찾은 위치 .agents/skill-overlays/${o.plugin}/${o.skill}/`);
  } else {
    lines.push(`적용 오버레이: ${path.relative(o.repo_root, path.dirname(o.overlay_path)) || o.overlay_path}`);
    lines.push(`  덮어쓴 키 ${o.overridden.length} · 덧붙인 배열 ${o.appended.length} · 비활성 규칙 ${o.disabled.length} · 대체 규칙 ${o.replaced.length} · 추가 규칙 ${o.added.length}`);
    // Keys under the same top-level parent collapse into one line when there are more than 3.
    const groups = new Map();
    for (const x of o.overridden) {
      const top = x.key.split(".")[0];
      groups.set(top, [...(groups.get(top) ?? []), x]);
    }
    for (const [top, xs] of groups) {
      if (xs.length > 3) lines.push(`  ${top}.* 키 ${xs.length}개  [repo]`);
      else for (const x of xs) lines.push(`  ${x.key} = ${show(x.value)}  [repo] (기본 ${show(x.default)})`);
    }
    for (const x of o.appended) lines.push(`  ${x.key} += ${show(x.added)}  [repo]`);
    if (o.disabled.length) lines.push(`  비활성 규칙: ${o.disabled.join(", ")}`);
    if (o.replaced.length) lines.push(`  대체 규칙: ${o.replaced.join(", ")}`);
    if (o.added.length) lines.push(`  추가 규칙: ${o.added.join(", ")}`);
  }
  if (o.notes_path) lines.push(`  notes: ${path.relative(o.repo_root, o.notes_path)} — SKILL.md 본문과 충돌하면 이 문서를 따른다`);
  return lines.join("\n");
}

// CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const arg = name => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const skillDir = path.resolve(arg("skill-dir") ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".."));
  const repoRoot = path.resolve(arg("repo") ?? repoRootOf());
  const { effective, errors } = resolveOverlay({ skillDir, repoRoot });
  if (errors.length) {
    console.error(`오버레이 오류 ${errors.length}건 — 병합하지 않았습니다:\n${errors.map(e => `  - ${e}`).join("\n")}`);
    process.exit(1);
  }
  const out = arg("out");
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, `${JSON.stringify(effective, null, 2)}\n`);
  }
  console.log(summarize(effective));
  if (!out) console.log(JSON.stringify(effective, null, 2));
}
