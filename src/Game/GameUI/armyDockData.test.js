/*! Open Historia — field commands. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { applyForcesOp } from "../../runtime/forces/ops.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import { armiesOf } from "./forcesRoomData.js";
import { armyFor, nextArmyName, rosterMatches, splitGroup, toggleGroup } from "./armyDockData.js";

const player = "Aland";
test("forming, splitting and rejoining two armies leaves their orders, strengths and positions alone", () => {
  const kit = worldOf({ layout: ["AAAAB"], legend: { A: player, B: "Borduria" } });
  const units = [0,1,2,3].map(col => kit.stand(player, 0, col, { kind: col % 2 ? "armor" : "infantry" }));
  const their = kit.stand("Borduria", 0, 4);
  const old = kit.order({ owner: player, by: "player", kind: "dig", units: [units[2].id] });
  const unitsOf = forces => forces.formations.map(row => [row.id, row.lng, row.lat, row.strength, row.order]);
  const before = unitsOf(kit.forces);
  const first = applyForcesOp(kit.forces, { op: "army", name: "Army 1", units: units.map(u => u.id) }, { player });
  const { armies } = armiesOf(first.forces, player);
  assert.equal(armies[0].count, 4);
  const half = splitGroup(units);
  assert.equal(half.length, 2);
  assert.equal(new Set(units.filter(u => half.includes(u.id)).map(f => f.kind)).size, 2);
  const second = applyForcesOp(first.forces, { op: "army", name: nextArmyName(armies, "Army"), units: half }, { player });
  assert.equal(second.army.name, "Army 2");
  const byId = new Map(second.forces.formations.map(u => [u.id, u]));
  assert.equal(armyFor(half, byId), second.army.id);
  assert.equal(armyFor(units.map(u => u.id), byId), "");
  const merged = applyForcesOp(second.forces, { op: "army", army: first.army.id, units: half }, { player });
  const groups = armiesOf(merged.forces, player);
  assert.equal(groups.armies.length, 1);
  assert.equal(groups.armies[0].count, 4);
  assert.equal(groups.armies[0].ids.includes(their.id), false);
  assert.deepEqual(groups.armies[0].orders, [old.id]);
  assert.deepEqual(unitsOf(merged.forces), before);
});

test("adding a group never duplicates a division and clearing a filtered group preserves the others", () => {
  const selected = toggleGroup(["a", "b"], ["b", "c"], true);
  assert.deepEqual(selected, ["a", "b", "c"]);
  assert.deepEqual(toggleGroup(selected, ["b", "c"], true), ["a"]);
  assert.deepEqual(toggleGroup(selected, ["c"], false), ["c"]);
});

test("roster filters search localized names, army names and unassigned troops without selecting occupied units as free", () => {
  const units = [
    { name: "Стража", type: "Пехота", group: "Север", unit: { id: "f1", army: "a1", strength: 79 } },
    { name: "Резерв", type: "Танки", group: "Юг", unit: { id: "f2", army: "a2", strength: 85, order: "o1" } },
    { name: "守备队", type: "守卫", group: "", unit: { id: "f3", army: "", strength: 80, kind: "garrison" } },
  ];
  assert.deepEqual(rosterMatches(units, "free", ""), [units[0]]);
  assert.deepEqual(rosterMatches(units, "all", "юг"), [units[1]]);
  assert.deepEqual(rosterMatches(units, "a1", "ПЕХ"), [units[0]]);
  assert.deepEqual(rosterMatches(units, "", "守备"), [units[2]]);
});
