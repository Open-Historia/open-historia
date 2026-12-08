import test from "node:test";
import assert from "node:assert/strict";

import {
  expandWholeCountryTransfer,
  wholeCountrySourceToken,
} from "./territoryTransferScope.js";

const catalog = [
  { id: "fra-mainland", name: "France" },
  { id: "fra-overseas", name: "Guangzhouwan" },
  { id: "ger-mainland", name: "Germany" },
];

const ownerById = {
  "fra-mainland": "french republic",
  "fra-overseas": "french republic",
  "ger-mainland": "german empire",
};

const options = {
  catalog,
  resolveOwnerName: (value) => String(value ?? "").trim(),
  canonicalOwnerKey: (value) => String(value ?? "").trim().toLowerCase(),
  ownerKeyOf: (regionId) => ownerById[regionId] || "",
};

test("whole-country scope is owned by fromCode, not a stray regionId", () => {
  const transfer = {
    fromCode: "French Republic",
    toCode: "German Empire",
    regionId: "Guangzhouwan",
    regionName: "Guangzhouwan",
    wholeCountry: true,
  };

  assert.equal(wholeCountrySourceToken(transfer), "French Republic");
  assert.deepEqual(
    expandWholeCountryTransfer(transfer, options).map((entry) => entry.regionId),
    ["fra-mainland", "fra-overseas"],
  );
});

test("legacy whole-country payloads may still use the polity name in regionId when fromCode is absent", () => {
  const expanded = expandWholeCountryTransfer({
    toCode: "German Empire",
    regionId: "French Republic",
    wholeCountry: true,
  }, options);

  assert.deepEqual(expanded.map((entry) => entry.regionId), ["fra-mainland", "fra-overseas"]);
  assert.ok(expanded.every((entry) => entry.wholeCountry === undefined));
});

test("whole-country expansion excludes regions already controlled by the destination", () => {
  const expanded = expandWholeCountryTransfer({
    fromCode: "French Republic",
    toCode: "French Republic",
    regionId: "French Republic",
    wholeCountry: true,
  }, options);

  assert.deepEqual(expanded, []);
});

test("an unknown losing polity does not fall back to one coincidentally named province", () => {
  const expanded = expandWholeCountryTransfer({
    fromCode: "Unknown Polity",
    toCode: "German Empire",
    regionId: "Guangzhouwan",
    wholeCountry: true,
  }, options);

  assert.deepEqual(expanded, []);
});

// A region held in parts (runtime/dividedRegions.js): the French Republic also holds 40% of the German Empire's
// "ger-mainland". All of France is its own regions and that part alone, never the German region.
test("whole-country scope takes the country's parts of others' regions as parts", () => {
  const partsOf = (name) => (name === "French Republic" ? [{ region: catalog[2], holder: "French Republic" }] : []);
  const transfer = { fromCode: "French Republic", toCode: "German Empire", wholeCountry: true };
  const expanded = expandWholeCountryTransfer(transfer, { ...options, partsOf });
  assert.deepEqual(expanded.map((entry) => [entry.regionId, entry.__partHolder ?? ""]), [["fra-mainland", ""], ["fra-overseas", ""], ["ger-mainland", "French Republic"]]);
  assert.equal(expanded[2].fromCode, "French Republic");
  assert.equal(expanded[2].wholeCountry, undefined);
  // Without parts, as before; and nothing of a country to itself.
  assert.deepEqual(expandWholeCountryTransfer(transfer, options).map((entry) => entry.regionId), ["fra-mainland", "fra-overseas"]);
  assert.deepEqual(expandWholeCountryTransfer({ fromCode: "French Republic", toCode: "French Republic", wholeCountry: true }, { ...options, partsOf }), []);
});
