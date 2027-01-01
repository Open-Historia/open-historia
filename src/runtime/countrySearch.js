/*! Open Historia — multilingual country search (read-only aliases), AGPL-3.0-or-later (see LICENSE). */
import COUNTRY_NAMES from "./generated/countryNames.js";
import OFFICIAL_NAMES from "./generated/officialCountryAliases.js";
import SEARCH_NAMES from "./generated/countrySearchNames.js";
import { lookupLabel } from "./translator.js";

const common = {
  CIV: ["Elfenbenskysten"], TLS: ["Østtimor"], MKD: ["Nordmakedonien"], ABK: ["Abkhasien"],
  ARE: ["ОАЭ"], BLR: ["Белоруссия"], CHN: ["КНР", "Китайская Народная Республика", "中國", "中華人民共和國"],
  DEU: ["ФРГ"], GBR: ["Соединённое Королевство", "UK"], JPN: ["日本国"], KAZ: ["РК", "哈薩克斯坦"], KGZ: ["Кыргызстан"],
  MDA: ["Молдавия"], PRK: ["КНДР"], RUS: ["РФ"], TKM: ["Туркменистан"],
  USA: ["USA", "美國", "美国"], ZAF: ["Южная Африка"],
};

// Keep vowels and marks outside the combining diacritics block, e.g. in Hindi.
const fold = value => String(value ?? "").trim().toLowerCase().normalize("NFD")
  .replace(/[\u0300-\u036f]/gu, "").replace(/[’']/g, "").replace(/[\s‐‑–—-]+/gu, " ");

// Several disputed areas share the stock short name of China, India or
// Pakistan. A search may offer each visible row without resolving ownership.
const codeByName = new Map(Object.entries(COUNTRY_NAMES).map(([code, name]) => [fold(name), code]));
for (const [name, code] of Object.entries(OFFICIAL_NAMES)) codeByName.set(fold(name), code);
for (const code of Object.keys(SEARCH_NAMES)) codeByName.set(fold(code), code);

for (const [label, code] of Object.entries({ "ivory coast": "CIV", "east timor": "TLS", macedonia: "MKD", abkhazia: "ABK" })) {
  if (!codeByName.has(label)) codeByName.set(label, code);
}
const index = new Map();
const none = Object.freeze([]);
export const countrySearchAliases = (name, code) => {
  const id = codeByName.get(fold(code)) ?? codeByName.get(fold(name));
  if (id && !index.has(id)) {
    const labels = [id, ...(SEARCH_NAMES[id] ?? []), ...(common[id] ?? [])];
    index.set(id, Object.freeze([...new Set(labels.map(fold).filter(Boolean))]));
  }
  const names = index.get(id) ?? none;
  // A custom scenario may translate an invented country in its own pack.
  // Read only already-loaded labels. Typing never starts a translation.
  const displayed = fold(lookupLabel(name));
  return displayed && !names.includes(displayed) ? [displayed, ...names] : names;
};

// Search across languages independently of the interface. Limit partial
// matches for very short queries so every translated formal name does not
// overwhelm existing single-letter searches.
export const isExactCountryName = (query, name, code) => {
  const needle = fold(query);
  return !!needle && (fold(name) === needle || fold(code) === needle || countrySearchAliases(name, code).includes(needle));
};
const matchLevel = (needle, name, code) => {
  if (!needle) return 0;
  const labels = [fold(name), fold(code), fold(lookupLabel(name))];
  if (labels.includes(needle)) return 0;
  const aliases = /^[a-z]$/.test(needle) ? none : countrySearchAliases(name, code);
  if (aliases.includes(needle)) return 0;
  if (labels.some(label => label.startsWith(needle))) return 1;
  if (aliases.some(label => label.startsWith(needle))) return 2;
  const word = " " + needle;
  if (labels.some(label => label.includes(word))
    || (needle.length >= 3 && aliases.some(label => label.includes(word)))) return 3;
  return labels.some(label => label.includes(needle)) ? 4 : Infinity;
};

export const matchesCountrySearch = (query, name, code) => matchLevel(fold(query), name, code) < Infinity;

// Score before truncating a picker. The caller's order, including a country's
// original place in a world ranking, breaks ties. Never pick on the user's behalf.
export function orderedCountryMatches(rows, query, identify = row => row) {
  const needle = fold(query);
  if (!needle) return rows;
  const groups = [[], [], [], [], [], []];
  for (const row of rows) {
    const { name, code, aliases, include } = identify(row);
    let level = matchLevel(needle, name, code);
    if (level && Array.isArray(aliases)) {
      for (const alias of aliases) level = Math.min(level, matchLevel(needle, alias, code));
    }
    if (level < Infinity) groups[level].push(row);
    else if (include) groups[5].push(row);
  }
  return groups.flat();
}
