/*! Open Historia — annexation and armed forces. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { applyEventImpactsToWorld, normalizeWorldState } from "../gameState.js";
import { countryAnnexation } from "../gmAnnex.js";
import { normalizeForces, withOrder } from "./state.js";
import { regionCounts } from "./succession.js";

const owner = "Spain", heir = "Portugal";
const seed = JSON.parse(readFileSync(new URL("../../../server/seed/default/world.json", import.meta.url))).regionOwnershipOverrides;
const homeland = Object.keys(seed).filter(id => id.startsWith("ESP."));
const units = () => {
  const formations = [owner, owner, heir].map((owner, i) => ({ id: "f" + i, owner, lng: -5, lat: 41, kind: "infantry", strength: 70, army: "a" + (i < 2 ? 1 : 2) }));
  const armies = [owner, heir].map((owner, i) => ({ owner, id: "a" + (i + 1), name: "Group " + (i + 1), reinforce: true }));
  const fleets = [{ owner, kind: "escort", id: "s1", lat: 43, lng: -8, strength: 85 }];
  const wings = [{ owner, kind: "fighter", id: "w1", base: [-5, 41], strength: 90 }];
  return withOrder(normalizeForces({ formations, armies, fleets, wings, mustered: [owner, heir] }),
    { owner, by: "player", kind: "move", units: ["f0", "f1"], to: [-4, 41] }, { date: "2016-01-02" })[0];
};

test("a whole country with a single heir transfers its field forces once, with no inherited attack orders", () => {
  const world = { forces: units(), polityOverrides: { Spain: { code: owner, name: owner }, Portugal: { code: heir, name: heir } },
    regionOwnershipOverrides: { "ESP.1_1": owner }, regionSovereigntyOverrides: {} };
  const { impacts } = countryAnnexation(world, [], owner, heir);
  impacts.polityChanges = [{ code: owner, operation: "dissolve" }];
  const after = applyEventImpactsToWorld({ world, preservePolityKeys: true,
    events: [{ id: "whole", date: "2016-01-02", title: "Union", impacts }] }).world;
  const { forces } = normalizeWorldState(JSON.parse(JSON.stringify(after)));
  assert.equal(after.polityOverrides[owner].status, "dissolved");
  assert.equal(forces.formations.length, 3);
  assert.equal(forces.formations[0].strength, 70);
  assert.equal(forces.fleets.length, 1);
  assert.equal(forces.wings.length, 1);
  assert.equal(forces.armies.length, 2);
  assert.equal(forces.armies.filter(a => a.reinforce).length, 1);
  for (const k of ["formations", "armies", "fleets", "wings"]) assert.ok(forces[k].every(u => u.owner === heir));
  assert.equal(forces.orders.length, 0);
  assert.equal(forces.formations[0].order, "");
});

test("old subject armies transfer only on a complete uncontested annexation, never after occupation", () => {
  const counts = {};
  for (const id of Object.keys(seed).filter(k => k.includes("."))) {
    const prefix = id.split(".")[0];
    counts[prefix] = (counts[prefix] ?? 0) + 1;
  }
  assert.deepEqual(regionCounts, counts);
  const from = units();
  const world = { forces: from, builtInMap: "modern-day-world-2026-10-v1",
    puppets: [{ puppet: owner, overlord: heir, status: "active" }],
    regionOwnershipOverrides: Object.fromEntries(homeland.map(id => [id, heir])) };
  const read = changes => normalizeWorldState({ ...world, ...changes }).forces;
  const transferred = read({});
  assert.equal(transferred.formations.filter(u => u.owner === heir).length, 3);
  assert.ok(transferred.mustered.includes(owner));
  assert.deepEqual(read({ forces: transferred }), transferred);
  for (const changes of [{ puppets: [] }, { regionSovereigntyOverrides: { [homeland[0]]: owner } },
    { regionOwnershipOverrides: { [homeland[0]]: heir } }, { wars: [{ status: "active", sideA: [owner], sideB: [heir] }] },
    { regionOwnershipOverrides: { ...world.regionOwnershipOverrides, [homeland[0]]: "France" } }])
    assert.equal(read(changes).formations.filter(u => u.owner === owner).length, 2);
});
