// Spec display rules -> expected screen string. Used by verify-data to compare
// "source value + documented display rule" against what the browser rendered.
// Rules follow the DART number display audit (2026-11-02): K/M/B/T abbreviation,
// ISO currency code prefix, 0 vs "—", no abbreviation for prices/ids/dates/percents.

const SCALE = { units: 1, ones: 1, thousands: 1e3, millions: 1e6, billions: 1e9, trillions: 1e12, "억": 1e8, "조": 1e12 };
const SUFFIXES = [
  [1e12, "T"],
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
];

export function scaleFactor(scale) {
  if (scale === undefined || scale === null || scale === "") return 1;
  if (typeof scale === "number") return scale;
  const key = String(scale).toLowerCase();
  if (key in SCALE) return SCALE[key];
  if (scale in SCALE) return SCALE[scale];
  return NaN; // unknown scale: caller must not guess (principle 2)
}

function trimZeros(text) {
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

export function abbreviate(value, maxDecimals) {
  const abs = Math.abs(value);
  for (const [base, suffix] of SUFFIXES) {
    if (abs >= base) {
      let scaled = value / base;
      let text = trimZeros(scaled.toFixed(maxDecimals));
      // Rounding can push 999.95K to "1000K"; promote to the next suffix.
      if (Math.abs(Number(text)) >= 1000 && suffix !== "T") {
        const bigger = SUFFIXES[SUFFIXES.findIndex(([, s]) => s === suffix) - 1];
        scaled = value / bigger[0];
        text = trimZeros(scaled.toFixed(maxDecimals));
        return `${text}${bigger[1]}`;
      }
      return `${text}${suffix}`;
    }
  }
  return trimZeros(value.toFixed(maxDecimals));
}

function grouped(value, maxDecimals) {
  return value.toLocaleString("en-US", { maximumFractionDigits: maxDecimals, minimumFractionDigits: 0 });
}

/**
 * @param raw      source value (number|string|null|undefined)
 * @param display  { kind, unit_label, currency, scale, max_decimals, abbreviate, undisclosed, zero, date_format, labels, join }
 * @param extra    { scale, currency } resolved from source paths (override display)
 * @returns { expected: string|null, state: "present"|"zero"|"undisclosed"|"unknown_scale"|"raw" }
 */
export function expectedText(raw, display = {}, extra = {}) {
  const kind = display.kind || "text";
  const undisclosed = display.undisclosed ?? "—";
  if (raw === null || raw === undefined || raw === "" || (Array.isArray(raw) && !raw.length)) return { expected: undisclosed, state: "undisclosed" };
  // Arrays render joined (e.g. share-class tickers "VITSX · VSMPX"); labels map enum codes ("equity" → "Equity").
  if (Array.isArray(raw)) return { expected: raw.map(v => display.labels?.[v] ?? v).join(display.join ?? ", "), state: "raw" };
  if (display.labels && String(raw) in display.labels) return { expected: display.labels[String(raw)], state: "raw" };
  if (kind === "date" && display.date_format) return { expected: formatDate(raw, display.date_format), state: "raw" };
  if (["text", "id", "date", "raw"].includes(kind)) return { expected: String(raw), state: "raw" };

  const num = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, ""));
  if (!Number.isFinite(num)) return { expected: String(raw), state: "raw" };
  if (num === 0) return { expected: display.zero ?? "0", state: "zero" };

  const factor = scaleFactor(extra.scale ?? display.scale);
  if (!Number.isFinite(factor)) return { expected: null, state: "unknown_scale" };
  const value = num * factor;
  const unit = display.unit_label ? ` ${display.unit_label}` : "";

  switch (kind) {
    case "count": {
      const decimals = display.max_decimals ?? 1;
      const body = display.abbreviate === false ? grouped(value, 0) : abbreviate(value, decimals);
      return { expected: `${body}${unit}`, state: "present" };
    }
    case "amount": {
      const decimals = display.max_decimals ?? 2;
      const currency = extra.currency ?? display.currency;
      const body = display.abbreviate === false ? grouped(value, decimals) : abbreviate(value, decimals);
      return { expected: `${currency ? `${currency} ` : ""}${body}${unit}`, state: "present" };
    }
    case "price": {
      const decimals = display.max_decimals ?? 2;
      const currency = extra.currency ?? display.currency;
      return { expected: `${currency ? `${currency} ` : ""}${grouped(value, decimals)}${unit}`, state: "present" };
    }
    case "percent": {
      const decimals = display.max_decimals ?? 1;
      const pct = display.ratio ? value * 100 : value;
      return { expected: `${trimZeros(pct.toFixed(decimals))}%`, state: "present" };
    }
    default:
      return { expected: String(raw), state: "raw" };
  }
}

/** Date display per design: "iso" (2026-04-28), "long" (April 28, 2026), "short" (Apr 28, 2026). UTC, en-US. */
function formatDate(raw, format) {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(raw)) ? `${raw}T00:00:00Z` : raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  if (format === "iso") return d.toISOString().slice(0, 10);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", day: "numeric", month: format === "short" ? "short" : "long" }).format(d);
}

export const normalize = text =>
  String(text ?? "")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function matches(expected, rendered, mode = "contains") {
  const e = normalize(expected);
  const r = normalize(rendered);
  if (mode === "exact") return e === r;
  return r.includes(e);
}

/** Text-level misread candidates (deterministic). LLM judges context afterwards. */
export function misreadCandidates(text, display = {}) {
  const t = normalize(text);
  const out = [];
  const kind = display.kind || "text";
  const exempt = ["price", "id", "date", "percent", "raw"].includes(kind) || display.abbreviate === false;
  if (!exempt && /\b\d{1,3}(,\d{3})+\b/.test(t)) out.push({ code: "M01", note: "1,000 이상 값이 축약되지 않음" });
  if (kind === "amount" && !/\b[A-Z]{3}\b|[$₩€¥£]/.test(t) && !/^—$/.test(t)) out.push({ code: "M02", note: "금액에 통화 표기 없음" });
  if (/[억조]/.test(t) && /\d(\.\d+)?\s?[BT]\b/.test(t)) out.push({ code: "M03", note: "억·조와 B·T 혼용" });
  if (/\d(\.\d+)?[KMBT]\+/.test(t)) out.push({ code: "M05", note: "축약값에 + 표기" });
  if (["price", "id", "date"].includes(kind) && /\d(\.\d+)?[KMBT]\b/.test(t)) out.push({ code: "M09", note: "축약 금지 값이 축약됨" });
  return out;
}
