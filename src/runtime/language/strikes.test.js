/*! Open Historia — a mod's strikes on armies and fleets: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/strikes.test.js
//
// A mod's strike on armies and fleets is an order written into the world's forces through the
// engine's door (forces/strikeOrders.js), and the next run of the war carries it out by its own rules.

import test from "node:test";
import assert from "node:assert/strict";

import { applyProgramActions } from "./actions.js";
import { worldOf } from "../forces/testKit.js";
import { blankMod, modWorldChanges, normalizeMod } from "./mods.js";
import { parseProgramText } from "./text.js";

const legend = { A: "Aland", B: "Borduria" };
const modSource = { kind: "mod", name: "Rocket Mod", modId: "rockets" };

// A war's test map, and the world a mod's program sees of it: the forces, and the regions by name.
const setUp = () => {
  const war = worldOf({ layout: ["AABB", "AABB", "~~~~"], legend, step: 1 });
  const catalog = [];
  for (let row = 0; row < 2; row += 1) for (let col = 0; col < 4; col += 1) catalog.push({ id: war.id(row, col), name: `Square ${row}${col}`, country: legend[war.id(row, col)[0]] });
  return { war, catalog };
};
const act = (war, catalog, actions) => {
  const result = applyProgramActions({
    world: { countryStats: { Aland: {}, Borduria: {} }, forces: war.forces, units: [] },
    context: { round: 3, date: "d0", regionCatalog: catalog },
    actions: actions.map((entry, at) => ({ key: `k${at}`, source: modSource, ...entry })),
  });
  war.forces = result.world.forces;
  return result;
};
const lostBy = (result, owner) => result.losses.find((entry) => entry.owner === owner)?.strength ?? 0;

test("a mod's strike is queued in the forces, changes nothing until time passes, and the next run carries it out", () => {
  const { war, catalog } = setUp();
  const army = war.stand("Borduria", 0, 2);
  const fleet = war.fleet("Borduria", 2, 2);
  const [lng, lat] = war.place(1, 2);
  const done = act(war, catalog, [{ op: "damageUnitsNear", args: { lat, lon: lng, km: 200, by: 30 } }]);
  assert.deepEqual(done.refused, []);
  // (Queued, not applied: the army and the fleet are as they were until the run.)
  assert.equal(war.forces.formations.find((entry) => entry.id === army.id).strength, 100);
  assert.equal(war.forces.strikes.length, 1);
  assert.equal(war.forces.strikes[0].ref, "Rocket Mod");
  const result = war.run(1);
  assert.ok(lostBy(result, "Borduria") >= 30, "the army was struck");
  assert.ok(result.fleet(fleet.id).strength < 100, "and the fleet");
  assert.equal(result.forces.strikes, undefined);
});

test("strikeForces names a unit, a region or a country, and hits armies, fleets or both", () => {
  const { war, catalog } = setUp();
  const inRegion = war.stand("Borduria", 0, 2);
  const elsewhere = war.stand("Borduria", 1, 3, { name: "Iron Guard" });
  const fleet = war.fleet("Borduria", 2, 2);
  const done = act(war, catalog, [
    { op: "strikeForces", args: { target: "Square 02", hits: "armies", by: 20 } },
    { op: "strikeForces", args: { target: "unit: Iron Guard", hits: "armies", by: 15, striker: "Aland" } },
    { op: "strikeForces", args: { target: "country: Borduria", hits: "fleets", by: 50, days: 0 } },
  ]);
  assert.deepEqual(done.refused, []);
  assert.equal(war.forces.strikes.length, 3);
  const result = war.run(1);
  assert.ok(result.at(inRegion.id).strength < 100);
  assert.ok(result.at(elsewhere.id).strength < 100);
  assert.ok(result.fleet(fleet.id).strength < 100);
  assert.ok(result.log.filter((entry) => entry.k === "strike" && entry.ref === "Rocket Mod").length === 3);
});

test("a mod's invalid strikes are refused with their reasons, and past the cap no more wait", () => {
  const { war, catalog } = setUp();
  war.stand("Borduria", 0, 2);
  const refusals = act(war, catalog, [
    { op: "strikeForces", args: { target: "Square 02", hits: "submarines", by: 20 } },
    { op: "strikeForces", args: { target: "Square 02", hits: "armies", by: 0 } },
    { op: "strikeForces", args: { target: "Atlantis", hits: "armies", by: 20 } },
    { op: "strikeForces", args: { target: "Square 02", hits: "armies", by: 20, striker: "Nowhere" } },
    { op: "strikeForces", args: { target: "country: Aland", hits: "armies", by: 20 } },
    { op: "damageUnitsNear", args: { lat: 0, lon: -140, km: 100, by: 40 } },
  ]).refused.map((entry) => entry.reason);
  assert.deepEqual(refusals, ["no-such-kind", "no-change", "no-target", "no-country", "no-units", "no-units"]);
  assert.equal(war.forces.strikes, undefined, "none of them waits");
  const many = act(war, catalog, Array.from({ length: 30 }, () => ({ op: "strikeForces", args: { target: "country: Borduria", hits: "armies", by: 1 } })));
  assert.equal(war.forces.strikes.length, 24);
  assert.equal(many.refused.filter((entry) => entry.reason === "too-many-strikes").length, 6);
});

test("a strike is a world change: a mod that strikes earns no global achievements", () => {
  const parsed = parseProgramText('when turn {\n  strikeForces("country: Borduria", "both", 20)\n}', { kind: "mod" });
  assert.equal(parsed.ok, true, parsed.error?.message);
  const checked = normalizeMod({ ...blankMod({ name: "Rockets", author: "Ada" }), programs: [{ id: "p0", name: "Fire", program: parsed.program }] });
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  assert.deepEqual(modWorldChanges(checked.mod), { writes: ["strikeForces"], aiRules: false, blocksGlobal: true });
});
