/*! Shared scalar and composition normalization; usable by the packaged server. */
import { DEFAULT_STAT_INDEX_KEYS, MAX_STAT_INDICES, STAT_INDEX_KEY_PATTERN, readCompositionValue, assertCompositionPatch } from "./statIndexDefinitions.js";
const clean = value => String(value ?? "").trim();
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const INDEX_KEYS = DEFAULT_STAT_INDEX_KEYS;

const MAX_CUSTOM_STATS_VALUES = 60;
export const normalizeCustomCountryStats = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  assertCompositionPatch({},value);
  const out = {};
  for (const [rawKey, rawValue] of Object.entries(value)) {
    const key = clean(rawKey);
    if (!/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(key)) continue;
    const composition=readCompositionValue(rawValue);
    if(composition)out[key]=composition;
    else {
      const number = parseStatNumber(rawValue);
      if (!Number.isFinite(number)) continue;
      out[key] = Math.max(-1e18, Math.min(1e18, number));
    }
    if (Object.keys(out).length >= MAX_CUSTOM_STATS_VALUES) break;
  }
  return Object.keys(out).length ? out : undefined;
};

// A figure as the sheet keeps it: a number in base units (dollars, people,
// percent), as every schema asks for it. Text is read only when it IS a plain
// number ("48500000000", "-3.5", "1.2e12"): what an old save or a line of the
// game's own format ("~" rows) holds. Never by English scale words, and never
// by guessing what a comma means: "1.2 trillion" was read, "1,2 billion" was
// read as 12 and so was "1,2 milliard", and "1,2 Billionen" not at all.
// Anything else is no figure.
const PLAIN_NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;

export const parseStatNumber = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  // (The minus sign as typeset, U+2212, is a minus.)
  const text = value.trim().replace(/^−/, "-");
  if (!PLAIN_NUMBER.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
};

// A percent field may carry its own unit, the sign "%", which says nothing
// in any language that the field does not.
const percentText = (value) => (typeof value === "string" ? value.trim().replace(/\s*%$/, "") : value);

export const normalizePercent = (value) => {
  const parsed = parseStatNumber(percentText(value));
  return parsed == null ? null : clamp(parsed, 0, 100);
};

export const normalizeSignedPercent = (value) => {
  const parsed = parseStatNumber(percentText(value));
  return parsed == null ? null : clamp(parsed, -1000, 1000);
};

export const normalizeCountryStatIndices = (value, { allowedKeys = INDEX_KEYS } = {}) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const allowed = Array.isArray(allowedKeys)
    ? new Set(allowedKeys.map((key) => clean(key)).filter((key) => STAT_INDEX_KEY_PATTERN.test(key)))
    : null;
  const out = {};
  for (const [key, raw] of Object.entries(value)) {
    if (Object.keys(out).length >= MAX_STAT_INDICES) break;
    if (!STAT_INDEX_KEY_PATTERN.test(key) || (allowed && !allowed.has(key))) continue;
    const normalized = normalizePercent(raw);
    if (normalized != null) out[key] = Math.round(normalized);
  }
  return Object.keys(out).length ? out : undefined;
};

export const normalizeIndexKeys = (value) => {
  if (!Array.isArray(value)) return undefined;
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    const key = clean(raw);
    const token = key.toLowerCase();
    if (!STAT_INDEX_KEY_PATTERN.test(key) || seen.has(token)) continue;
    seen.add(token);
    out.push(key);
    if (out.length >= MAX_STAT_INDICES) break;
  }
  return out.length ? out : undefined;
};

// Whole-polity GDP/capita is arithmetic, never an independent AI reading.
// Component-backed sheets use aggregateTerritorialEconomy; this handles old
// and nonterritorial sheets where GDP and population exist without components.
export const withDerivedWholeGdpPerCapita = (sheet) => {
  const population = parseStatNumber(sheet?.population?.total);
  const gdp = parseStatNumber(sheet?.economy?.gdp);
  if (!(population > 0) || !Number.isFinite(gdp) || gdp < 0) return sheet;
  return {
    ...sheet,
    economy: { ...sheet.economy, gdpPerCapita: Math.round((gdp / population) * 100) / 100 },
  };
};
