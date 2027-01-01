/*! Open Historia — display names for map regions. AGPL-3.0-or-later. */
import regions from "./generated/regionIndex.js";
import englishCities from "./generated/cityAliases.js";
import { hasShippedPack } from "./i18n.js";
import countryNames from "./generated/countryNames.js";
import { listBuiltInFlags } from "./countryFlags.js";
import { isPlaceholderRegionName, resolveRegionName } from "./regionNameFixes.js";

const index = new Map(regions.map(([id], i) => [id, i]));
const tables = new Map();
const cities = new Map();
const pending = new Map();
const listeners = new Set();
export const hasRegionLabels = language => language === "en" || tables.has(language);
export function onRegionLabels(notify) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

// A late response for the previous language must never change the new one.
// English and the map's original spellings are always available offline.
export function loadRegionLabels(language) {
  if (hasRegionLabels(language)) return Promise.resolve(true);
  if (!/^[a-z]{2}$/u.test(language)) return Promise.resolve(false);
  if (!pending.has(language)) {
    const task = Promise.all([
      import(`./generated/regionLabels/${language}.js`),
      hasShippedPack(language) ? null : import(`./generated/cityLabels/${language}.js`).catch(() => null),
    ]).then(([{ default: labels }, localCities]) => {
      if (labels.length !== regions.length) return false;
      tables.set(language, labels);
      if (localCities) cities.set(language, localCities.default);
      for (const notify of listeners) notify();
      return true;
    }, () => false).finally(() => pending.delete(language));
    pending.set(language, task);
  }
  return pending.get(language);
}

// Never feed these alternative spellings to the general dictionary.
// A place like Reading can also be the title of a button. The point must
// match both the original city name and its location to four decimals.
function cityAt(table, { name, lng, lat }) {
  const row = table?.[name];
  return Array.isArray(row) && Math.abs(row[0] - lng) <= .000051 && Math.abs(row[1] - lat) <= .000051
    ? row.slice(2) : [];
}

export function cityAliases(city, language) {
  return [...cityAt(englishCities, city), ...cityAt(cities.get(language), city)];
}

// A single local spelling can fill a missing label. Multiple spellings
// remain search aliases only. Existing translations and authored renames win.
export function localCitySpelling(city, language) {
  const labels = cityAt(cities.get(language), city);
  return labels.length === 1 ? labels[0] : "";
}

// MapLibre label expressions match a name, not a point. Only add the
// local spelling if no other point shares that name on this map.
export function addLocalCitySpellings(translations, points, names, language) {
  if (!cities.has(language)) return;
  const seen = new Set(), unique = new Map();
  for (const [i, feature] of points.entries()) {
    const name = names[i];
    if (!name || translations.has(name)) continue;
    if (seen.has(name)) {
      unique.delete(name);
      continue;
    }
    seen.add(name);
    const [lng, lat] = feature?.geometry?.coordinates ?? [];
    const spelling = localCitySpelling({ name, lng, lat }, language);
    if (spelling) unique.set(name, spelling);
  }
  for (const [name, spelling] of unique) translations.set(name, spelling);
}

// In an interface without a full language pack, a country's label might
// still be loading. Only look up the country itself, never a flag parent.
const countryTables = new Map();
const equivalents = {
  "East Timor": "TLS", "DR Congo": "COD", "Czech Republic": "CZE", "Cape Verde": "CPV",
  "Ivory Coast": "CIV", "São Tomé and Príncipe": "STP",
};
export function localCountrySpelling(country, language) {
  if (!language || language === "en" || hasShippedPack(language)) return "";
  if (!countryTables.has(language)) {
    const names = new Map();
    try {
      const labels = new Intl.DisplayNames(language, { type: "region", fallback: "none" });
      const regions = new Map(listBuiltInFlags().map(({ code, alpha2 }) => [code, labels.of(alpha2.toUpperCase())]));
      for (const [code, name] of Object.entries(countryNames)) {
        if (regions.get(code)) names.set(name, regions.get(code));
      }
      for (const [name, code] of Object.entries(equivalents)) names.set(name, regions.get(code));
    } catch { /* The original name is available even without locale data. */ }
    countryTables.set(language, names);
  }
  return countryTables.get(language).get(country) || "";
}

// Keep user-defined names verbatim. Check both fields: other maps can use
// the same IDs and two regions in the same country may have the same name.
export function regionNames(id, name, { language, renames, translate } = {}) {
  const original = isPlaceholderRegionName(name) ? resolveRegionName(id, name) : String(name).trim();
  const raw = renames ? resolveRegionName(id, original, renames) : original;
  const i = index.get(id);
  const known = i != null && regions[i][1] === original;
  const english = known ? regions[i][2] : "";
  const translated = known && (language === "en" ? english : tables.get(language)?.[i]);
  const variants = Array.isArray(translated) ? translated : null;
  const local = variants?.[0] || translated || translate?.(original) || original;
  const label = raw !== original ? raw : local;
  return { label, original, raw, local, english, variants };
}

export const regionAliases = ({ label, original, raw, local, english, variants }) =>
  [...new Set([label, original, raw, local, english, ...(variants ?? [])].filter(Boolean))];

// Accent folding leaves vowel marks in scripts that use combining letters.
export const regionKey = value => String(value ?? "").trim().toLowerCase().normalize("NFD")
  .replace(/[\u0300-\u036f]/gu, "").replace(/["'’‘`ʼ]/gu, "").replace(/[\s‐‑–—-]+/gu, " ");

// Cessions from older saves normally carry the map spelling. Only use
// it as a lookup when there is exactly one match. A duplicate carries
// its ID, so even identical translations can be told apart by location.
const indices = new WeakMap();
export function regionReferenceIndex(catalog) {
  if (!Array.isArray(catalog)) return null;
  if (!indices.has(catalog)) {
    const rows = new Map();
    for (const row of catalog) rows.set(row.name, rows.has(row.name) ? null : row);
    for (const row of catalog) rows.set(row.id, row);
    indices.set(catalog, rows);
  }
  return indices.get(catalog);
}
