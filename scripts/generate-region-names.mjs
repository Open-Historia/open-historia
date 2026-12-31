/*! Open Historia — Modern Day region names. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import JSZip from "jszip";
import { getUiLanguageOptions } from "../src/runtime/i18n.js";
import { resolveRegionName } from "../src/runtime/regionNameFixes.js";

// Use the archived release described in docs/region-search-data.md. This
// is an offline maintenance step, never a download at game startup.
const path = file => new URL(file, import.meta.url);
const archive = readFileSync(process.argv[2]);
assert.equal(createHash("sha256").update(archive).digest("hex"),
  "06c7c698d6fd8d67cefac15a0206b0109b00e0ef1636f86f84449fa959561f74", "Expected cldr-common-48.zip");
const zip = await JSZip.loadAsync(archive);
const { features } = JSON.parse(readFileSync(path("../server/seed/default/regions.geojson")));
const names = new Map(features.map(({ properties: { id, name } }) => [id, resolveRegionName(id, name)]));
const regions = readFileSync(path("region-subdivisions.txt"), "utf8").trimEnd().split(/\r?\n/u)
  .map(line => line.split("\t"));
const seen = new Set(), codes = new Set();
for (const [id, code, name] of regions) {
  assert.equal(names.get(id), name, "Changed map label " + id);
  assert(name && !seen.has(id), "Missing name or repeated region " + id);
  seen.add(id);
  for (const part of code.split("+")) {
    assert(!codes.has(part), "Repeated subdivision " + part);
    codes.add(part);
  }
}

// Keep the map's historical names. Spell out places whose administrative
// level can otherwise be mistaken for a second entry in the same list.
const preferred = {
  en: {
    bybr: "Brest Region", byho: "Gomel Region", byhr: "Grodno Region", byma: "Mogilev Region",
    byvi: "Vitebsk Region", bymi: "Minsk Region", cdbc: "Kongo Central", codc: "Bogotá",
    esmd: "Community of Madrid", esnc: "Navarre", esmc: "Region of Murcia",
    incg: "Chhattisgarh", inuk: "Uttarakhand", ints: "Telangana", mxcmx: "Mexico City",
    kz11: "Akmola", kz15: "Aktobe", kz19: "Almaty Region", kz23: "Atyrau", kz27: "West Kazakhstan",
    kz31: "Zhambyl", kz35: "Karaganda", kz39: "Kostanay", kz43: "Kyzylorda", kz47: "Mangystau",
    kz55: "Pavlodar", kz59: "North Kazakhstan", kz63: "East Kazakhstan",
    rual: "Altai Republic", rumos: "Moscow Oblast", ruyev: "Jewish Autonomous Oblast", ruud: "Udmurtia",
    ua05: "Vinnytsia Oblast", ua07: "Volyn Oblast", ua09: "Luhansk Oblast", ua12: "Dnipropetrovsk Oblast",
    ua14: "Donetsk Oblast", ua18: "Zhytomyr Oblast", ua21: "Zakarpattia Oblast", ua23: "Zaporizhzhia Oblast",
    ua26: "Ivano-Frankivsk Oblast", ua32: "Kyiv Oblast", ua35: "Kirovohrad Oblast", ua46: "Lviv Oblast",
    ua48: "Mykolaiv Oblast", ua51: "Odesa Oblast", ua53: "Poltava Oblast", ua56: "Rivne Oblast",
    ua59: "Sumy Oblast", ua61: "Ternopil Oblast", ua63: "Kharkiv Oblast", ua65: "Kherson Oblast",
    ua68: "Khmelnytskyi Oblast", ua71: "Cherkasy Oblast", ua74: "Chernihiv Oblast", usdc: "District of Columbia",
  },
  ru: {
    it23: "Валле-д’Аоста", it34: "Венето", esri: "Ла-Риоха", esmd: "Мадридское сообщество",
    esvc: "Валенсийское сообщество", usdc: "Округ Колумбия", uswa: "Штат Вашингтон",
    arb: "Провинция Буэнос-Айрес", mxmex: "Штат Мехико", ilz: "Северный округ", ilm: "Центральный округ",
  },
  uk: { usdc: "Округ Колумбія", uswa: "Штат Вашингтон", it34: "Венето" },
  da: { ua30: "Kyiv", ua32: "Kyiv oblast" },
  zh: { ua30: "基辅", usdc: "华盛顿哥伦比亚特区" },
};
const unescapeText = text => text.replace(/&amp;/gu, "&").replace(/&apos;/gu, "'")
  .replace(/&quot;/gu, '"').replace(/&lt;/gu, "<").replace(/&gt;/gu, ">")
  .replace(/[\s¹²³⁴⁵⁶⁷⁸⁹⁰†]+$/gu, "").normalize("NFC");

async function labels(language) {
  const values = new Map();
  const xml = await zip.file("common/subdivisions/" + language + ".xml").async("string");
  for (const [, attributes, item, value] of xml.matchAll(/<subdivision\b([^>]*\btype="([a-z0-9]+)"[^>]*)>([^<]*)<\/subdivision>/gu)) {
    if (!codes.has(item) || !value || /\balt=/u.test(attributes) || ["↑↑↑", "∅∅∅"].includes(value)) continue;
    const label = unescapeText(value);
    assert(label && !/&#?\w+;/u.test(label), "Invalid subdivision name " + item);
    values.set(item, label);
  }
  for (const [key, name] of Object.entries(preferred[language] ?? {})) {
    assert(codes.has(key), "Unused subdivision " + key);
    values.set(key, name);
  }
  const format = new Intl.ListFormat(language.replace("_", "-"));
  return regions.map(([, code]) => {
    const parts = code.split("+").map(part => values.get(part));
    return parts.every(Boolean) ? format.format(parts) : null;
  });
}

// CLDR subdivision names in zh contain a mix of both scripts. Use the
// release's one-character conversions (checked against ICU for this list)
// for display. Keep the supplied spellings and zh-Hant for searches.
async function chinese() {
  const xml = await zip.file("common/transforms/Simplified-Traditional.xml").async("string");
  const han = new Map(Array.from(xml.matchAll(/^(\p{Script=Han})\s*[↔←]\s*(\p{Script=Han})\s*;/gmu),
    ([, simplified, traditional]) => [traditional, simplified]));
  assert(han.size > 2900, "Chinese character mappings missing");
  const simplify = name => [...name].map(c => han.get(c) || c).join("");
  const names = await labels("zh");
  const traditional = await labels("zh_Hant");
  return names.map((value, i) => {
    const source = value || traditional[i];
    if (!source) return null;
    const simple = simplify(source);
    const display = regions[i][1] === "esan" ? "安达卢西亚" : simple;
    const variants = new Set([display, simple, source, traditional[i]].filter(Boolean));
    return variants.size === 1 ? display : [...variants];
  });
}

const folder = "../src/runtime/generated/regionLabels/";
mkdirSync(path(folder), { recursive: true });
function write(code, list) {
  // All languages use the same order. Only one extra table loads per device.
  const chunks = [];
  for (let i = 0; i < list.length; i += 12) chunks.push("  " + JSON.stringify(list.slice(i, i + 12)).slice(1, -1));
  writeFileSync(path(code === "en" ? "../src/runtime/generated/regionIndex.js" : folder + code + ".js"),
    "// Generated by scripts/generate-region-names.mjs. Unicode license in docs/region-search-data.md.\n"
    + "export default [\n" + chunks.join(",\n") + ",\n];\n");
}
const english = await labels("en");
assert(english.every(Boolean), "Unrecognised subdivision code");
write("en", regions.map(([id, , name], i) => [id, name, english[i]]));
for (const { code } of getUiLanguageOptions()) {
  if (code !== "en") write(code, code === "zh" ? await chinese() : await labels(code));
}
