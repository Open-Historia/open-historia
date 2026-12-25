/*! Open Historia — region vocabulary tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/regionVocab.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  buildRegionOwnershipText,
  buildUnruledBordersText,
  hasUnruledLand,
  ownerRoster,
  regionTouchingMap,
  regionTouchingMapSliced,
  regionOwnerName,
  FOCUS_INTRO,
  ROSTER_INTRO,
} from "./regionVocab.js";
import { landShares } from "../../runtime/dividedRegions.js";

const CATALOG = [
  { id: "FRA.1_1", name: "Bourgogne", country: "France", countryCode: "FRA" },
  { id: "FRA.2_1", name: "Bretagne", country: "France", countryCode: "FRA" },
  { id: "DEU.1_1", name: "Bayern", country: "Germany", countryCode: "DEU" },
  { id: "DEU.2_1", name: "Ostpreußen", country: "Germany", countryCode: "DEU" },
  { id: "DEU.3_1", name: "Sachsen", country: "Germany", countryCode: "DEU" },
];
// Split a rendered result into its two sections for targeted assertions.
const sections = (text) => {
  const fi = text.indexOf(FOCUS_INTRO);
  const ri = text.indexOf(ROSTER_INTRO);
  return {
    focus: fi >= 0 ? text.slice(fi, ri >= 0 ? ri : undefined) : "",
    roster: ri >= 0 ? text.slice(ri) : "",
  };
};

// ---- Group A: regionOwnerName (owners are FULL COUNTRY NAMES) ----------------------------------------------

test("A1 override wins over base country", () => {
  assert.equal(regionOwnerName(CATALOG[2], { "DEU.1_1": "FRA" }), "France");
});
test("A2 falls back to the base country NAME with no override", () => {
  assert.equal(regionOwnerName(CATALOG[0], {}), "France");
});
test("A3 falls back to country NAME when countryCode is absent", () => {
  assert.equal(regionOwnerName({ id: "X", name: "X", country: "Freedonia" }, {}), "Freedonia");
});
test("A4 empty overrides object → base owner", () => {
  assert.equal(regionOwnerName(CATALOG[1], {}), "France");
});
test("A5 null overrides → base owner, no throw", () => {
  assert.equal(regionOwnerName(CATALOG[1], null), "France");
});
test("A6 undefined region → empty string, no throw", () => {
  assert.equal(regionOwnerName(undefined, {}), "");
});
test("A7 whitespace override is trimmed", () => {
  assert.equal(regionOwnerName(CATALOG[0], { "FRA.1_1": "  SOV  " }), "SOV");
});
test("A8 empty-string override falls through to base", () => {
  assert.equal(regionOwnerName(CATALOG[0], { "FRA.1_1": "   " }), "France");
});

test("A9 a legacy CODE override is canonicalised to the full country name", () => {
  assert.equal(regionOwnerName(CATALOG[2], { "DEU.1_1": "ESP" }), "Spain");
});

// ---- Group B: grouping / stock map -----------------------------------------

test("B1 stock map (no overrides) groups every owner — the core gap", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France", "Germany"] });
  assert.match(text, /- France \[2 regions\]:/);
  assert.match(text, /- Germany \[3 regions\]:/);
});
test("B2 counts are correct per owner", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["Germany"] });
  assert.match(text, /- Germany \[3 regions\]/);
});
test("B3 regions render by name, and no id is shown", () => {
  // A model shown "Hamhung (4441)" wrote it back as the region and lost four
  // transfers to it (a 45-skip test, 2026-10-09): the list is names alone.
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"] });
  assert.match(text, /- France \[2 regions\]: Bourgogne, Bretagne/);
  assert.equal(text.includes("FRA.1_1"), false);
  assert.equal(/\(FRA\./.test(text), false);
  assert.match(text, /write it as "region: <name>"/);
});
test("B3b a caller that is no model's prompt may still ask for the ids", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"], regionIds: true });
  assert.match(text, /Bourgogne/);
  assert.match(text, /Bretagne \(FRA\.2_1\)/);
});
test("B4 a region appears exactly once", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France", "Germany"] });
  assert.equal(text.split("Bayern").length - 1, 1);
});
test("B5 an override moves a region into the new owner's group and updates counts", () => {
  const text = buildRegionOwnershipText(CATALOG, { "DEU.1_1": "FRA" }, { focusCodes: ["France", "Germany"] });
  assert.match(sections(text).focus, /- France \[3 regions\]:[^\n]*Bayern/);
  assert.match(sections(text).focus, /- Germany \[2 regions\]:/);
});
test("B6 multiple overrides all apply", () => {
  const text = buildRegionOwnershipText(CATALOG, { "DEU.1_1": "FRA", "DEU.2_1": "FRA" }, { focusCodes: ["France"] });
  assert.match(text, /- France \[4 regions\]/);
});
test("B7 all-unowned catalog → safe line", () => {
  const text = buildRegionOwnershipText([{ id: "z", name: "Z" }], {});
  assert.match(text, /No region ownership could be determined/);
});
test("B8 deterministic — same input twice yields identical output", () => {
  const a = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"] });
  const b = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"] });
  assert.equal(a, b);
});

// ---- Group C: focus section ------------------------------------------------

test("C1 focus codes get full region lists", () => {
  const { focus } = sections(buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"] }));
  assert.match(focus, /- France \[2 regions\]: Bourgogne, Bretagne/);
});
test("C2 focus order is preserved", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["Germany", "France"] });
  assert.ok(text.indexOf("- Germany") < text.indexOf("- France"));
});
test("C3 focus matching is case-insensitive", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["france"] });
  assert.match(sections(text).focus, /- France \[2 regions\]/);
});
test("C4 a focus code absent from the map is skipped gracefully", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["ZZZ", "France"] });
  assert.match(sections(text).focus, /- France \[2 regions\]/);
  assert.doesNotMatch(text, /ZZZ/);
});
test("C5 focus powers are excluded from the roster (no duplication)", () => {
  const { roster } = sections(buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"] }));
  assert.doesNotMatch(roster, /- France /);
});
test("C6 FOCUS_INTRO is present when there is a focus set", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"] });
  assert.ok(text.includes(FOCUS_INTRO));
});
test("C7 no focus set → no FOCUS_INTRO, roster only", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: [] });
  assert.ok(!text.includes(FOCUS_INTRO));
  assert.ok(text.includes(ROSTER_INTRO));
});
test("C8 ownerCap truncates a focus group with a visible (+N more)", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["Germany"], ownerCap: 1 });
  assert.match(text, /- Germany \[3 regions\]: Bayern, \(\+2 more\)/);
});
test("C9 focusTotalCap drops an unfittable focus power down into the roster", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France", "Germany"], focusTotalCap: 2, ownerCap: 40 });
  assert.match(sections(text).focus, /- France \[2 regions\]/);
  assert.match(sections(text).roster, /- Germany — 3 regions/);
  assert.doesNotMatch(sections(text).roster, /Bayern/); // roster carries no province names
});
test("C10 focus header shows the polity display name", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"], polityNames: { france: "French Republic" } });
  assert.match(text, /- France \(French Republic\) \[2 regions\]/);
});
test("C11 focus region list preserves catalog order within a group", () => {
  const { focus } = sections(buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["Germany"] }));
  assert.ok(focus.indexOf("Bayern") < focus.indexOf("Ostpreußen"));
  assert.ok(focus.indexOf("Ostpreußen") < focus.indexOf("Sachsen"));
});
test("C12 focus region with an empty id renders name-only", () => {
  const cat = [{ id: "", name: "Nowhere", countryCode: "FRA" }];
  const text = buildRegionOwnershipText(cat, {}, { focusCodes: ["France"] });
  assert.match(text, /- France \[1 region\]: Nowhere\b/);
  assert.doesNotMatch(text, /Nowhere \(/);
});

// ---- Group D: roster section -----------------------------------------------

test("D1 roster lists a non-focus owner as `CODE — N regions`", () => {
  const { roster } = sections(buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"] }));
  assert.match(roster, /- Germany — 3 regions/);
});
test("D2 roster carries NO province names", () => {
  const { roster } = sections(buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"] }));
  assert.doesNotMatch(roster, /Bayern|Sachsen|Ostpreußen/);
});
test("D3 roster is sorted by region count descending", () => {
  const cat = [
    { id: "A.1", name: "a1", countryCode: "AAA" },
    { id: "B.1", name: "b1", countryCode: "BBB" },
    { id: "B.2", name: "b2", countryCode: "BBB" },
    { id: "C.1", name: "c1", countryCode: "CCC" },
    { id: "C.2", name: "c2", countryCode: "CCC" },
    { id: "C.3", name: "c3", countryCode: "CCC" },
  ];
  const { roster } = sections(buildRegionOwnershipText(cat, {}, { focusCodes: [] }));
  assert.ok(roster.indexOf("- CCC") < roster.indexOf("- BBB"));
  assert.ok(roster.indexOf("- BBB") < roster.indexOf("- AAA"));
});
test("D4 roster ties break by code ascending", () => {
  const cat = [
    { id: "B.1", name: "b", countryCode: "BBB" },
    { id: "A.1", name: "a", countryCode: "AAA" },
  ];
  const { roster } = sections(buildRegionOwnershipText(cat, {}, { focusCodes: [] }));
  assert.ok(roster.indexOf("- AAA") < roster.indexOf("- BBB"));
});
test("D5 rosterCap truncates with a (+K more) marker", () => {
  const cat = Array.from({ length: 5 }, (_, i) => ({ id: `C${i}.1`, name: `r${i}`, countryCode: `C${i}` }));
  const text = buildRegionOwnershipText(cat, {}, { focusCodes: [], rosterCap: 2 });
  assert.match(text, /\(\+3 more powers not listed for brevity\.\)/);
});
test("D6 ROSTER_INTRO present when the roster is non-empty", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"] });
  assert.ok(text.includes(ROSTER_INTRO));
});
test("D7 every owner in focus → no roster section", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France", "Germany"] });
  assert.ok(!text.includes(ROSTER_INTRO));
});
test("D8 roster header shows a display name that differs from the owner", () => {
  const { roster } = sections(buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"], polityNames: { germany: "German Empire" } }));
  assert.match(roster, /- Germany \(German Empire\) — 3 regions/);
});
test("D9 singular '1 region' in the roster", () => {
  const cat = [
    { id: "A.1", name: "a", countryCode: "AAA" },
    { id: "B.1", name: "b", countryCode: "BBB" },
  ];
  const { roster } = sections(buildRegionOwnershipText(cat, {}, { focusCodes: ["AAA"] }));
  assert.match(roster, /- BBB — 1 region\b/);
});
test("D10 rosterOmitted count is exact", () => {
  const cat = Array.from({ length: 4 }, (_, i) => ({ id: `C${i}.1`, name: `r${i}`, countryCode: `C${i}` }));
  const text = buildRegionOwnershipText(cat, {}, { focusCodes: [], rosterCap: 1 });
  assert.match(text, /\(\+3 more powers not listed/);
});

// ---- Group E: polityNames / formatting -------------------------------------

test("E1 polityNames keyed by lowercase owner name", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"], polityNames: { france: "Kingdom of France" } });
  assert.match(text, /- France \(Kingdom of France\)/);
});
test("E2 polityNames keyed by original-case label", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"], polityNames: { France: "Kingdom of France" } });
  assert.match(text, /- France \(Kingdom of France\)/);
});
test("E3 display name equal to the code (any case) is not repeated", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"], polityNames: { fra: "fra" } });
  assert.doesNotMatch(text, /- France \(fra\)/);
  assert.match(text, /- France \[2 regions\]/);
});
test("E4 singular '1 region' vs plural in the focus section", () => {
  const cat = [{ id: "A.1", name: "solo", countryCode: "AAA" }];
  const text = buildRegionOwnershipText(cat, {}, { focusCodes: ["AAA"] });
  assert.match(text, /- AAA \[1 region\]:/);
});
test("E5 diacritics in region names are preserved verbatim", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["Germany"] });
  assert.match(text, /Ostpreußen/);
});
test("E6 a region with an empty name falls back to its id", () => {
  const cat = [{ id: "FRA.9_1", name: "", countryCode: "FRA" }];
  const text = buildRegionOwnershipText(cat, {}, { focusCodes: ["France"] });
  assert.match(text, /- France \[1 region\]: FRA\.9_1$/m);
});

// ---- Group F: bounds / safety / robustness ---------------------------------

test("F1 empty catalog → safe line, never throws", () => {
  assert.match(buildRegionOwnershipText([], {}), /No region catalog is available/);
});
test("F2 null catalog → safe line, never throws", () => {
  assert.match(buildRegionOwnershipText(null, null), /No region catalog is available/);
});
test("F3 undefined options → does not throw and still groups", () => {
  const text = buildRegionOwnershipText(CATALOG, {});
  assert.match(text, /- (France|Germany) —/); // no focus → all owners in the roster
});
test("F4 large catalog respects focusTotalCap and ownerCap", () => {
  const big = [];
  for (let c = 0; c < 40; c += 1) {
    for (let r = 0; r < 40; r += 1) big.push({ id: `C${c}.${r}`, name: `r${c}_${r}`, countryCode: `C${c}` });
  }
  const focusCodes = Array.from({ length: 40 }, (_, c) => `C${c}`);
  const text = buildRegionOwnershipText(big, {}, { focusCodes, ownerCap: 10, focusTotalCap: 100, rosterCap: 80 });
  // No focus group lists more than ownerCap regions.
  for (const line of text.split("\n")) {
    if (!line.includes("]: ")) continue;
    const listed = (line.match(/\(C\d+\.\d+\)/g) || []).length;
    assert.ok(listed <= 10, `a focus group listed ${listed} > ownerCap`);
  }
  // Total focus regions emitted is bounded by focusTotalCap.
  const totalFocusRegions = (text.slice(0, text.indexOf(ROSTER_INTRO)).match(/\(C\d+\.\d+\)/g) || []).length;
  assert.ok(totalFocusRegions <= 100, `emitted ${totalFocusRegions} > focusTotalCap`);
});
test("F5 focusCodes empty array → roster only", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: [] });
  assert.ok(!text.includes(FOCUS_INTRO));
  assert.match(text, /- France — 2 regions/);
});
test("F6 null overrides still groups by base country", () => {
  const text = buildRegionOwnershipText(CATALOG, null, { focusCodes: ["France"] });
  assert.match(text, /- France \[2 regions\]/);
});
test("F7 whitespace-padded owner codes group together", () => {
  const cat = [
    { id: "A.1", name: "a1", countryCode: " AAA " },
    { id: "A.2", name: "a2", countryCode: "AAA" },
  ];
  const text = buildRegionOwnershipText(cat, {}, { focusCodes: ["AAA"] });
  assert.match(text, /- AAA \[2 regions\]/);
});
test("F8 a fully-blank region row (no name, no id, no owner) is skipped", () => {
  const cat = [{ id: "", name: "", country: "", countryCode: "" }, ...CATALOG];
  const text = buildRegionOwnershipText(cat, {}, { focusCodes: ["France", "Germany"] });
  assert.match(text, /- France \[2 regions\]/); // unchanged; blank row contributed nothing
});
test("F9 duplicate region ids under different owners are each grouped", () => {
  const cat = [
    { id: "DUP", name: "Georgia", countryCode: "USA" },
    { id: "DUP", name: "Georgia", countryCode: "GEO" },
  ];
  const { roster } = sections(buildRegionOwnershipText(cat, {}, { focusCodes: [] }));
  assert.match(roster, /- Georgia — 1 region/);
  assert.match(roster, /- United States — 1 region/);
});
test("F10 override to a brand-new owner code creates that group", () => {
  const text = buildRegionOwnershipText(CATALOG, { "FRA.1_1": "SOV" }, { focusCodes: ["SOV"] });
  assert.match(text, /- SOV \[1 region\]: Bourgogne/);
});
test("F11 same content, different call → structurally identical (no hidden state)", () => {
  const opts = { focusCodes: ["France"], polityNames: { fra: "France" } };
  assert.equal(
    buildRegionOwnershipText(CATALOG, {}, opts),
    buildRegionOwnershipText(CATALOG.slice(), { ...{} }, { ...opts, focusCodes: ["France"] }),
  );
});
test("F12 non-array focusCodes is treated as empty (no throw)", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: "France" });
  assert.ok(!text.includes(FOCUS_INTRO));
});

test("with the region lists behind lookups, the vocabulary is powers and counts only", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["france"], focusTotalCap: 0 });
  assert.equal(text.includes(FOCUS_INTRO), false, "no region list at all");
  assert.equal(text.includes(ROSTER_INTRO), true);
  assert.match(text, /- France — \d+ regions?/);
  assert.equal(/Bourgogne/.test(text), false, "no region names");
});

test("a conversation gets names without ids under its own headers", () => {
  const text = buildRegionOwnershipText(CATALOG, {}, {
    focusCodes: ["France"],
    regionIds: false,
    focusIntro: "Regions held by the powers in this conversation:",
    rosterIntro: "Every other power, with how many regions it holds:",
  });
  assert.match(text, /^Regions held by the powers in this conversation:\n- France \[2 regions\]: Bourgogne, Bretagne$/m);
  assert.match(text, /Every other power, with how many regions it holds:\n- Germany — 3 regions/);
  assert.equal(text.includes("FRA.1_1"), false, "no ids");
  assert.equal(text.includes(FOCUS_INTRO) || text.includes(ROSTER_INTRO), false, "no jump instructions");
});

// ---- Territories: named, with a size, never region by region ---------------------------------------------
//
// A 45-skip test (2026-10-09): the United States holds 285 regions of the
// built-in map, the list showed the first 120 by the alphabet, and "Puerto
// Rico" was not among them, so its independence moved "British Virgin
// Islands". A territory is now said by its own name after the power's regions,
// whatever the cap cuts, and "country: <its name>" is all of it.
const WITH_TERRITORIES = [
  { id: "1", name: "Atlanta", country: "United States", countryCode: "USA" },
  { id: "2", name: "Boston", country: "United States", countryCode: "USA" },
  { id: "3", name: "Chicago", country: "United States", countryCode: "USA" },
  { id: "760", name: "Puerto Rico", country: "United States", countryCode: "PRI" },
  { id: "614", name: "Guam", country: "United States", countryCode: "GUM" },
  { id: "50", name: "Copenhagen", country: "Denmark", countryCode: "DNK" },
  { id: "4709", name: "Nuuk", country: "Denmark", countryCode: "GRL" },
  { id: "4710", name: "Sermersooq", country: "Denmark", countryCode: "GRL" },
  { id: "60", name: "Kerch", country: "Russia", countryCode: "UKR" },
  { id: "70", name: "Moscow", country: "Russia", countryCode: "RUS" },
  { id: "61", name: "Kyiv", country: "Ukraine", countryCode: "UKR" },
];

test("T1 a power's territories follow its regions, by name and size", () => {
  const text = buildRegionOwnershipText(WITH_TERRITORIES, {}, { focusCodes: ["United States", "Denmark"] });
  assert.match(text, /^- United States \[5 regions\]: Atlanta, Boston, Chicago; territories: Guam \(1 region\), Puerto Rico \(1 region\)$/m);
  assert.match(text, /^- Denmark \[3 regions\]: Copenhagen; territories: Greenland \(2 regions\)$/m);
  assert.equal(/Nuuk|Sermersooq/.test(text), false, "a territory's regions are not listed");
  assert.ok(FOCUS_INTRO.includes("\"country: <its name>\""), "the intro says how a territory is written");
});

test("T2 a territory is shown however short the cap cuts the list", () => {
  const text = buildRegionOwnershipText(WITH_TERRITORIES, {}, { focusCodes: ["United States"], ownerCap: 1 });
  assert.match(text, /^- United States \[5 regions\]: Atlanta, \(\+2 more\); territories: Guam \(1 region\), Puerto Rico \(1 region\)$/m);
});

test("T3 the roster names a power's territories too", () => {
  const text = buildRegionOwnershipText(WITH_TERRITORIES, {}, { focusCodes: [] });
  assert.match(text, /^- Denmark — 3 regions; territories: Greenland \(2 regions\)$/m);
  assert.match(text, /^- United States — 5 regions; territories: Guam \(1 region\), Puerto Rico \(1 region\)$/m);
});

test("T4 land of a country that is on the map is listed by its regions, not as a territory", () => {
  const text = buildRegionOwnershipText(WITH_TERRITORIES, {}, { focusCodes: ["Russia"] });
  assert.match(text, /^- Russia \[2 regions\]: Kerch, Moscow$/m);
});

test("T5 a country the game keeps a record of is nobody's territory, land or no land", () => {
  // Ukraine conquered whole: its record stays, and so do its regions' names.
  const text = buildRegionOwnershipText(WITH_TERRITORIES, { 61: "Russia" }, { focusCodes: ["Russia"], polityNames: { ukraine: "Ukraine" } });
  assert.match(text, /^- Russia \[3 regions\]: Kerch, Moscow, Kyiv$/m);
  // With no record of it, it is an area like any other.
  const forgotten = buildRegionOwnershipText(WITH_TERRITORIES, { 61: "Russia" }, { focusCodes: ["Russia"] });
  assert.match(forgotten, /^- Russia \[3 regions\]: Moscow; territories: Ukraine \(2 regions\)$/m);
});

test("T6 a power the map names differently from its regions' country has no territory of itself", () => {
  const catalog = [
    { id: "80", name: "Brno", country: "Czech Republic", countryCode: "CZE" },
    { id: "81", name: "Ostrava", country: "Czech Republic", countryCode: "CZE" },
  ];
  const text = buildRegionOwnershipText(catalog, {}, { focusCodes: ["Czech Republic"] });
  assert.match(text, /^- Czech Republic \[2 regions\]: Brno, Ostrava$/m);
});

test("a power that is listed is listed whole: no limit of 120 regions a power", () => {
  // The United States holds 285 regions on the built-in world. Its list used to
  // stop at the 120th by the alphabet, and a region past it could not be named.
  const big = Array.from({ length: 285 }, (_, index) => ({ id: `USA.${index}`, name: `Region ${String(index).padStart(3, "0")}`, countryCode: "USA" }));
  const text = buildRegionOwnershipText(big, {}, { focusCodes: ["United States"] });
  assert.match(text, /Region 000/);
  assert.match(text, /Region 284/);
  assert.equal(text.includes("more)"), false, "nothing is left out of a listed power");
});

// A hand-drawn world with wild land between its realms (a fantasy scenario,
// 2026-10-28): "Try to take Rustmoor Coast" failed because the unruled region
// next door was named nowhere in the prompt.
const box = (w, s, e, n) => [[w, s], [e, n]];
const WILD = [
  { id: "a", name: "Corvale", bounds: box(0, 0, 10, 10) },
  { id: "b", name: "Rustmoor Coast", typeId: "coastal", bounds: box(10, 0, 20, 10) },
  { id: "c", name: "Tollgard", bounds: box(0, -10, 10, 0), adjacencies: ["a"] },
  { id: "d", name: "Far Moor", bounds: box(50, 50, 60, 60) },
  { id: "e", name: "The Pale Sea", typeId: "ocean", bounds: box(-10, 0, 0, 10) },
];

test("unruled land is listed beside the powers it borders, water and the far wild left out", () => {
  const text = buildUnruledBordersText(WILD, { a: "Brightdale" }, { waterTypes: new Set(["ocean"]) });
  assert.match(text, /^Land no power rules \(3 regions\)/);
  assert.match(text, /^- Brightdale: Rustmoor Coast, Tollgard$/m, "by touching boxes, and by the map's own adjacency");
  assert.equal(text.includes("Far Moor"), false, "a region touching no power is not anybody's neighbour");
  assert.equal(text.includes("Pale Sea"), false, "water is not land to take");
});

test("a world with no unruled land says nothing", () => {
  assert.equal(buildUnruledBordersText(CATALOG, {}), "");
  assert.equal(buildUnruledBordersText(WILD, { a: "Brightdale", b: "Brightdale", c: "Brightdale", d: "Larkmere" }, { waterTypes: new Set(["ocean"]) }), "");
});

test("a power's unruled neighbours are capped, and the cut says how many", () => {
  const many = [{ id: "home", name: "Home", bounds: box(0, 0, 100, 100) },
    ...Array.from({ length: 5 }, (_, i) => ({ id: `w${i}`, name: `Wild ${i}`, bounds: box(100, i, 110, i + 1) }))];
  const text = buildUnruledBordersText(many, { home: "Brightdale" }, { perOwnerCap: 3 });
  assert.match(text, /^- Brightdale: Wild 0, Wild 1, Wild 2, \(\+2 more\)$/m);
});

// The map's own shapes: a square per region, on a grid of unit cells.
const cell = (id, name, x, y, extra = {}) => ({
  type: "Feature",
  properties: { id, name, ...extra },
  geometry: { type: "Polygon", coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]] },
});
// Brightdale's coast (0,0) | The Narrow Sea (1,0) | Isle of Skerry (2,0), and
// Brackmoor (0,1) north of the coast, all on one grid; Far Isle (5,5) alone.
const ISLES = [
  cell("home", "Corvale", 0, 0),
  cell("sea", "The Narrow Sea", 1, 0, { typeId: "ocean" }),
  cell("isle", "Isle of Skerry", 2, 0),
  cell("moor", "Brackmoor", 0, 1),
  cell("far", "Far Isle", 5, 5),
];
const ISLE_ROWS = ISLES.map((f) => ({ id: f.properties.id, name: f.properties.name, typeId: f.properties.typeId, bounds: box(...f.geometry.coordinates[0][0], ...f.geometry.coordinates[0][2]) }));

test("regions that share an edge touch; a corner or a gap does not", () => {
  const touching = regionTouchingMap([...ISLES, cell("corner", "Corner", 1, 1)]);
  assert.deepEqual([...touching.get("home")].sort(), ["moor", "sea"]);
  assert.deepEqual([...touching.get("sea")].sort(), ["corner", "home", "isle"]);
  assert.equal(touching.get("far"), undefined);
  assert.equal(touching.get("corner").has("home"), false, "a shared corner is not a border");
});

test("wild land one sea away from a power's coast is listed as across that sea; no further", () => {
  const text = buildUnruledBordersText(ISLE_ROWS, { home: "Brightdale" }, { waterTypes: new Set(["ocean"]), touching: regionTouchingMap(ISLES) });
  assert.match(text, /^- Brightdale: Brackmoor; by sea: Isle of Skerry \(across The Narrow Sea\)$/m);
  assert.equal(text.includes("Far Isle"), false, "an island no sea joins to a power is nobody's neighbour");
});

test("a sea's box joins nothing: only its shared borders do", () => {
  // A sea whose box covers the whole grid, drawn as a strip that touches only Corvale.
  const strip = { type: "Feature", properties: { id: "sea", name: "The Narrow Sea", typeId: "ocean" }, geometry: { type: "Polygon", coordinates: [[[0, 0], [0, -1], [6, -1], [6, 0], [1, 0], [0, 0]]] } };
  const shapes = [ISLES[0], strip, ISLES[2], ISLES[4]];
  const rows = [...ISLE_ROWS.filter((r) => r.id !== "moor").map((r) => (r.id === "sea" ? { ...r, bounds: box(0, -1, 6, 6) } : r))];
  const text = buildUnruledBordersText(rows, { home: "Brightdale" }, { waterTypes: new Set(["ocean"]), touching: regionTouchingMap(shapes) });
  assert.equal(text.includes("Far Isle"), false);
  assert.equal(text.includes("Isle of Skerry"), false, "the strip runs past the isle's foot without sharing its edge");
});

test("worked out a slice at a time, the borders are the same, and the page gets to draw", async () => {
  const shapes = [...ISLES, cell("corner", "Corner", 1, 1)];
  const whole = regionTouchingMap([...shapes]);
  let turns = 0;
  const realNow = performance.now;
  let clock = 0;
  performance.now = () => { clock += 5; return clock; };
  try {
    const sliced = await regionTouchingMapSliced(shapes, { between: async () => { turns += 1; } });
    assert.deepEqual([...sliced].map(([id, others]) => [id, [...others].sort()]), [...whole].map(([id, others]) => [id, [...others].sort()]));
  } finally {
    performance.now = realNow;
  }
  assert.ok(turns > 0, "it let the page draw");
  assert.equal(regionTouchingMap(shapes), await regionTouchingMapSliced(shapes), "the two keep one answer");
  assert.deepEqual([...await regionTouchingMapSliced(null)], []);
});

test("a working out that fails is not handed out again", async () => {
  const shapes = [...ISLES];
  const realNow = performance.now;
  let clock = 0;
  performance.now = () => { clock += 5; return clock; };
  try {
    await assert.rejects(regionTouchingMapSliced(shapes, { between: async () => { throw new Error("stopped"); } }), /stopped/);
  } finally {
    performance.now = realNow;
  }
  assert.ok((await regionTouchingMapSliced(shapes)).has("home"));
});

test("two prompts asking at once share one working out", async () => {
  const shapes = [...ISLES];
  const [a, b] = await Promise.all([regionTouchingMapSliced(shapes), regionTouchingMapSliced(shapes)]);
  assert.equal(a, b);
});

test("unruled land is land nobody holds, and water is not land", () => {
  const rows = [{ id: "home", name: "Home" }, { id: "wild", name: "Wild" }, { id: "sea", name: "Sea", typeId: "ocean" }];
  const waterTypes = new Set(["ocean"]);
  assert.equal(hasUnruledLand(rows, { home: "Brightdale" }, { waterTypes }), true);
  assert.equal(hasUnruledLand(rows, { home: "Brightdale", wild: "Brightdale" }, { waterTypes }), false);
  assert.equal(hasUnruledLand(null, {}), false);
});

test("a prompt keeps a map's borders by its address, and never parses the regions file on the page first", () => {
  const prompt = fs.readFileSync(new URL("./promptContext.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(prompt, /const regionBordersOfThisMap = \(\) => \{\n {2}const url = JSON_URLS\.regionsGeojson;\n {2}if \(regionBorders\.url === url && regionBorders\.work\) return regionBorders\.work;/);
  assert.match(prompt, /regionBordersInWorker\(url\)\s*\.catch\(\(\) => regionBordersOnThisThread\(url\)\)/);
  // Every prompt for the map waits on the worker: one that never answers is given up on.
  assert.match(prompt, /timer = setTimeout\(\(\) => finish\(reject, new Error\("The borders worker did not answer\."\)\), BORDERS_WORKER_MS\);/);
  assert.match(prompt, /hasUnruledLand\(regionRows, world\.regionOwnershipOverrides, \{ waterTypes \}\)\n\s+\? await regionBordersOfThisMap\(\)/);
  assert.equal(prompt.includes("regionTouchingMap("), false, "the unsliced one would stop the map for two seconds");
});

test("the map's shared borders are worked out only when some land is unruled", () => {
  let asked = 0;
  const touching = () => { asked += 1; return regionTouchingMap(ISLES); };
  assert.equal(buildUnruledBordersText(CATALOG, {}, { touching }), "");
  assert.equal(asked, 0);
  assert.match(buildUnruledBordersText(ISLE_ROWS, { home: "Brightdale" }, { waterTypes: new Set(["ocean"]), touching }), /by sea: Isle of Skerry/);
  assert.equal(asked, 1);
});

// A region held in parts (runtime/dividedRegions.js): Germany's troops hold 40% of Bretagne, which stays in France's
// list as the name a model copies; each counts as much of it as it holds, and a power with only parts has land.
test("a region held in parts counts for each holder by its share, the part listed under the power that holds it", () => {
  const world = { forces: { shares: { "FRA.2_1": { France: 0.6, Germany: 0.25, Belgium: 0.15 } }, bases: { "FRA.2_1": "France" } } };
  const land = landShares(world);
  const text = buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France", "Germany", "Belgium"], land });
  assert.match(text, /- France \[1\.6 regions\]: Bourgogne, Bretagne/);
  assert.match(text, /- Germany \[3\.3 regions\]: Bayern, Ostpreußen, Sachsen; and parts of Bretagne \(25%\)/);
  assert.match(text, /- Belgium \[0\.2 regions\]: parts of Bretagne \(15%\)/);
  const roster = ownerRoster(CATALOG, {}, { land });
  assert.deepEqual(roster.map((power) => [power.label, power.regions]), [["Germany", 3.3], ["France", 1.6], ["Belgium", 0.2]]);
  assert.match(roster.find((power) => power.label === "Belgium").line, /FRA\.2_1:15/);
  // No region held in parts: as it always was.
  assert.deepEqual(ownerRoster(CATALOG, {}, { land: landShares({}) }).map((power) => power.regions), [3, 2]);
  assert.match(buildRegionOwnershipText(CATALOG, {}, { focusCodes: ["France"] }), /- France \[2 regions\]: Bourgogne, Bretagne\n/);
});
