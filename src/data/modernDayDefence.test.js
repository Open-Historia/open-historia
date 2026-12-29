/*! Open Historia — Modern Day defence tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { modernDayOpening } from "./modernDayDefence.js";
import { normalizeWorldState } from "../runtime/gameState.js";
import { callsForTurn, defendersOf, isBoundToDefend, openCallsFor } from "../runtime/alliances.js";
import { institutionsForMap } from "../runtime/diplomaticWorldSlices.js";
import { diplomaticViewFor } from "../Game/Map/useDiplomaticView.js";

const seed = JSON.parse(readFileSync(new URL("../../server/seed/default/world.json", import.meta.url), "utf8"));
const world = normalizeWorldState(seed);
const landed = [...new Set(Object.values(seed.regionOwnershipOverrides))].sort();
const organizations = Object.values(world.institutions.byId);
const mapData = { landed, institutions: institutionsForMap(world.institutions), agreements: world.agreements };
const allies = country => defendersOf(world, country).map(row => row.ally).sort();

test("the shipped Modern Day opening matches the builder and survives a save round trip", () => {
  const opening = modernDayOpening({ ...seed, institutions: undefined, agreements: [] });
  assert.deepEqual(seed.institutions, opening.institutions);
  assert.deepEqual(seed.agreements, opening.agreements);
  assert.equal(organizations.length, 31);
  assert.equal(world.agreements.length, 40);
  assert.deepEqual(world.institutions, opening.institutions);
  // Loading sorts the agreements. Compare by id to catch lost terms or reversed guarantees.
  const byId = rows => Object.fromEntries(rows.map(row => [row.id, row]));
  assert.deepEqual(byId(world.agreements), byId(opening.agreements));
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(world)));
  assert.deepEqual(loaded.institutions, world.institutions);
  assert.deepEqual(loaded.agreements, world.agreements);
});

test("the 202 map owners have no unknown, duplicate or self defence ties", () => {
  assert.equal(landed.length, 202);
  assert.deepEqual(landed, Object.keys(seed.polityOverrides).sort());
  const represented = new Set();
  for (const row of [...organizations, ...world.agreements]) {
    assert.equal(row.status, "active", row.id);
    const countries = row.parties ?? row.members.map(member => member.polity);
    assert.equal(new Set(countries).size, countries.length, row.id);
    for (const country of countries) {
      assert.ok(landed.includes(country), row.id + " " + country);
      represented.add(country);
    }
  }
  assert.deepEqual([...represented].sort(), landed);
  let protectedCount = 0;
  for (const country of landed) {
    const partners = allies(country);
    if (partners.length) protectedCount++;
    assert.equal(new Set(partners).size, partners.length, country);
    assert.ok(!partners.includes(country), country);
    assert.ok(partners.every(partner => landed.includes(partner)), country);
  }
  assert.equal(protectedCount, 136);
});

test("guarantees run from the guarantor to the beneficiary and mutual obligations run both ways", () => {
  const guarantees = world.agreements.filter(row => row.type === "guarantee");
  assert.deepEqual(guarantees.map(row => row.beneficiary).sort(), [
    "Cook Islands", "Japan", "Marshall Islands", "Micronesia", "Palau", "South Ossetia",
  ]);
  for (const { guarantor, beneficiary } of guarantees) {
    assert.equal(guarantor, ({ "South Ossetia": "Russia", "Cook Islands": "New Zealand" })[beneficiary] ?? "United States");
    assert.deepEqual(allies(beneficiary), [guarantor]);
    assert.equal(isBoundToDefend(world, beneficiary, guarantor), false);
  }
  for (const { type, parties: [a, b] } of world.agreements) {
    if (type !== "mutual_defense") continue;
    assert.ok(isBoundToDefend(world, a, b), a + " defends " + b);
    assert.ok(isBoundToDefend(world, b, a), b + " defends " + a);
  }
  assert.deepEqual(allies("New Zealand"), ["Australia"]);
  assert.deepEqual(allies("Philippines"), ["United States"]);
});

test("non-aligned countries, consultations and military cooperation do not trigger collective defence", () => {
  for (const country of ["Switzerland", "Austria", "Sweden", "Finland", "Turkmenistan", "Singapore", "Malaysia", "Syria"]) {
    assert.deepEqual(allies(country), [], country);
  }
  assert.equal(isBoundToDefend(world, "Syria", "Lebanon"), false);
  assert.equal(isBoundToDefend(world, "Uzbekistan", "Tajikistan"), false);
  assert.equal(isBoundToDefend(world, "Tajikistan", "Uzbekistan"), false);
});

test("an attack on Kazakhstan calls each CSTO partner once and the human player can decide", () => {
  const war = { id: "test-war", status: "active", sideA: ["Switzerland"], sideB: ["Kazakhstan"] };
  const { calls, joins, broken } = callsForTurn({
    world, wars: [war], began: [war.id], players: ["Russia"], honours: () => true, round: 1, date: "2016-01-02",
  });
  assert.deepEqual(calls.map(call => call.ally).sort(), ["Armenia", "Belarus", "Kyrgyzstan", "Russia", "Tajikistan"]);
  assert.deepEqual(joins.map(join => join.ally).sort(), ["Armenia", "Belarus", "Kyrgyzstan", "Tajikistan"]);
  assert.equal(calls.find(call => call.ally === "Armenia").via.title, "CSTO");
  assert.deepEqual(openCallsFor(calls, "Russia").map(call => call.defender), ["Kazakhstan"]);
  assert.deepEqual(broken, []);
});

test("the Blocs map lists every organization and paints each country's actual standing", () => {
  const ids = organizations.map(row => row.id).sort();
  for (const org of organizations) {
    const map = diplomaticViewFor({ ...mapData, view: "blocs", player: "Russia", institutionId: org.id });
    assert.deepEqual(map.institutions.map(row => row.id).sort(), ids);
    const statuses = new Map(org.members.map(row => [row.polity, row.status]));
    for (const country of landed) {
      const status = statuses.get(country) ?? "none";
      assert.equal(map.infoOf(country).category, status, org.shortName + " " + country);
      if (status === "member") assert.equal(map.areaOf(country), org.shortName);
      if (status === "none") assert.equal(map.areaOf(country), "");
    }
  }
});

test("the Relations map distinguishes military alliances, one-way guarantees and political ties", () => {
  const tie = (player, other) => diplomaticViewFor({ ...mapData, view: "relations", player }).infoOf(other);
  assert.equal(tie("Kazakhstan", "Armenia").why.institution, "CSTO");
  assert.equal(tie("Russia", "Kazakhstan").category, "alliance");
  assert.equal(tie("Algeria", "Burkina Faso").category, "alliance");
  assert.equal(tie("Russia", "Syria").category, "cooperation");
  assert.equal(tie("United States", "Israel").category, "cooperation");
  assert.equal(tie("New Zealand", "Cook Islands").category, "guarantee");
  assert.equal(tie("Sweden", "Finland").category, "friendly");
  for (const [a, b] of [["Japan", "United States"], ["United States", "Japan"]]) {
    const { category, why } = tie(a, b);
    assert.equal(category, "guarantee");
    assert.equal(why.guarantor, "United States");
    assert.equal(why.beneficiary, "Japan");
  }
});
