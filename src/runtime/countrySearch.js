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
    const labels = [...(SEARCH_NAMES[id] ?? []), ...(common[id] ?? [])];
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
export const matchesCountrySearch = (query, name, code) => {
  const needle = fold(query);
  if (!needle || fold(name).includes(needle) || fold(code).includes(needle)) return true;
  if (fold(lookupLabel(name)).includes(needle)) return true;
  if (/^[a-z]$/.test(needle)) return false;
  return countrySearchAliases(name, code).some(label =>
    label.startsWith(needle) || (needle.length >= 3 && label.includes(" " + needle)));
};
