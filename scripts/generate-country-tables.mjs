/*! Open Historia — client country tables © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Emits the tables the client needs to talk about countries by name,
// derived from server/country-names.json:
//
//   src/runtime/generated/countryNames.js   code -> name
//   src/runtime/generated/nameToAlpha2.js   name -> ISO alpha-2 (flags)
//   src/runtime/generated/countrySearchNames.js  code -> multilingual search aliases
//
// countryNames exists here, universal and committed, because the map editor runs
// in BOTH builds and needs code -> name to stamp an owner when it loads the seed.
// The seed carries a `country` string of its own, but it is the wrong source: it
// says "México" where everything else says "Mexico", and truncates "United States
// Minor Outlying Isl" at 32 characters. Trusting it forks a second country that
// no palette, flag or tag will ever match. The web store's owner resolution
// (src/runtime/web/models.js) reads this same file; it used to import a second,
// gitignored copy that seed-web-defaults.mjs wrote.
//
// nameToAlpha2 is the flag half: flags resolve through alpha-2, and the only route
// there used to be the ISO3 code.
//
// Flags are keyed on alpha-2 (flagcdn.com URLs and regional-indicator emoji both
// derive from it), and the only route to alpha-2 used to be the GID_0 code. Once
// owner is "Russia" rather than "RUS", every flag call site hands this a name, so
// without this table every country on the map loses its flag.
//
// It imports the REAL gidToAlpha2 rather than reimplementing the lookup. That is
// deliberate: gidToAlpha2 consults TWO indirection tables — DISPUTED_TERRITORY_PARENT
// (Z01..Z09 -> claimant) and SPECIAL_TERRITORY_PARENT (XAD -> GBR, ZNC -> TUR) —
// and a reimplementation that forgot the second would silently drop Akrotiri and
// Dhekelia and Northern Cyprus. Importing it means this table cannot drift from
// the thing it mirrors.
//
// Run whenever server/country-names.json changes. The output IS committed — a
// fresh clone must build without running this first, and an import of a
// gitignored generated file is exactly how "Could not resolve
// './generated/fallbackColors.js'" reached users once already.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { LANGUAGES, SHIPPED_PACK_LANGUAGES } from "../src/runtime/i18n.js";
import OFFICIAL_NAMES from "../src/runtime/generated/officialCountryAliases.js";
import url from "node:url";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "server", "country-names.json");
const OUT_DIR = path.join(ROOT, "src", "runtime", "generated");
const OUT = path.join(OUT_DIR, "nameToAlpha2.js");
const OUT_NAMES = path.join(OUT_DIR, "countryNames.js");

// Bootstrap: countryFlags.js imports the very table we are about to write, so it
// has to exist before we can import countryFlags to build it. Stub it if missing.
// Generating against an empty stub is still correct — the name path just misses
// and every lookup falls through to the code path, which is all this needs.
if (!existsSync(OUT)) {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(OUT, "/* AUTO-GENERATED — bootstrap stub. */\nexport default {};\n", "utf8");
}
const { gidToAlpha2, listBuiltInFlags } = await import(url.pathToFileURL(path.join(ROOT, "src", "runtime", "countryFlags.js")).href);

const registry = JSON.parse(readFileSync(SRC, "utf8"));

// name -> alpha2, plus every code that produced it, so a conflict can be reported
// with the codes that caused it rather than just a count.
const byName = new Map();
for (const [code, name] of Object.entries(registry)) {
  const key = String(name || "").trim().toLowerCase();
  if (!key) continue;
  const alpha2 = gidToAlpha2(code);
  if (!alpha2) continue; // e.g. XCA "Caspian Sea" has no flag — it has none today either
  const entry = byName.get(key) ?? { alpha2s: new Set(), codes: [] };
  entry.alpha2s.add(alpha2);
  entry.codes.push(code);
  byName.set(key, entry);
}

// A name that resolves to two different flags would make this table a coin flip.
// It cannot happen today — the only names shared by several codes are India,
// China and Pakistan, whose disputed Z0x codes all resolve to the claimant's own
// alpha2 — but assert it rather than trust it, so a future country-names.json
// change fails the build instead of shipping the wrong flag.
const conflicts = [...byName.entries()].filter(([, e]) => e.alpha2s.size > 1);
if (conflicts.length) {
  for (const [name, e] of conflicts) {
    console.error(`  ${name}: ${[...e.alpha2s].join(", ")} (from ${e.codes.join(", ")})`);
  }
  throw new Error(`${conflicts.length} country name(s) resolve to more than one flag — see above.`);
}

const table = {};
for (const [key, e] of [...byName.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  table[key] = [...e.alpha2s][0];
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
  OUT,
  `/* AUTO-GENERATED by scripts/generate-country-tables.mjs — do not edit. */\n`
    + `// Country name (lowercased) -> ISO 3166-1 alpha-2. See the generator for why\n`
    + `// this is derived from country-names.json rather than hand-written.\n`
    + `export default ${JSON.stringify(table, null, 2)};\n`,
  "utf8",
);

writeFileSync(
  OUT_NAMES,
  `/* AUTO-GENERATED by scripts/generate-country-tables.mjs — do not edit. */\n`
    + `// GADM GID_0 code -> country name. The client's copy of server/country-names.json.\n`
    + `// Read by the map editor to name an owner from the seed's gid0 — see the\n`
    + `// generator for why the seed's own \`country\` field is not the source.\n`
    + `export default ${JSON.stringify(registry, null, 2)};\n`,
  "utf8",
);

const merged = [...byName.values()].filter((e) => e.codes.length > 1).length;
console.log(
  `countryNames.js: ${Object.keys(registry).length} codes → ${path.relative(ROOT, OUT_NAMES)}`,
);
console.log(
  `nameToAlpha2.js: ${Object.keys(table).length} names from ${Object.keys(registry).length} codes`
    + ` (${merged} name(s) shared by several codes, each resolving to one flag) → ${path.relative(ROOT, OUT)}`,
);

// Extract only country labels, never whole language packs. Include locales
// offered for chat without a shipped interface and both Chinese scripts.
// These are search terms only. Flag parents are not country synonyms.
const names = new Map();
const add = (code, label) => {
  if (!code || typeof label !== "string" || !label.trim()) return;
  if (!names.has(code)) names.set(code, new Set());
  names.get(code).add(label.trim());
};
for (const [code, name] of Object.entries(registry)) add(code, name);
for (const language of SHIPPED_PACK_LANGUAGES) {
  const pack = JSON.parse(readFileSync(path.join(ROOT, "public", "lang", language + ".json"), "utf8"));
  for (const [code, name] of Object.entries(registry)) add(code, pack[name]);
  for (const [english, translated] of Object.entries(pack)) add(OFFICIAL_NAMES[english.toLowerCase()], translated);
}
const locales = [...LANGUAGES.map(({code}) => code), "zh-Hant"];
const flags = listBuiltInFlags();
for (const locale of Intl.DisplayNames.supportedLocalesOf(locales)) {
  const regions = new Intl.DisplayNames(locale, { type: "region", fallback: "none" });
  for (const {code, alpha2} of flags) add(code, regions.of(alpha2.toUpperCase()));
}
// Also include a country's local name when its language isn't selectable
// in the game (for example Қазақстан). Use the likely region of each
// supported two-letter locale, not flag parents or guessed territories.
const byRegion = new Map(flags.map(({ code, alpha2 }) => [alpha2.toUpperCase(), code]));
const alphabet = [..."abcdefghijklmnopqrstuvwxyz"];
const pairs = alphabet.flatMap(a => alphabet.map(b => a + b));
for (const locale of Intl.DisplayNames.supportedLocalesOf(pairs)) {
  const region = new Intl.Locale(locale).maximize().region;
  if (!byRegion.has(region)) continue;
  const local = new Intl.DisplayNames(locale, { type: "region", fallback: "none" });
  add(byRegion.get(region), local.of(region));
}
const rows = [...names].sort(([a], [b]) => a.localeCompare(b))
  .map(([code, labels]) => '  ' + JSON.stringify(code) + ': ' + JSON.stringify([...labels]) + ',');
writeFileSync(path.join(OUT_DIR, "countrySearchNames.js"),
  '/* AUTO-GENERATED by scripts/generate-country-tables.mjs — do not edit. */\n// Includes Unicode CLDR data. See docs/country-search-data.md for the Unicode-3.0 notice.\nexport default {\n' + rows.join('\n') + '\n};\n');
