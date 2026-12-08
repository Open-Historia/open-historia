// Run: node --test src/runtime/forces/pockets.test.js
//
// Ground nearly shut in, pockets, and closing on them: the old engine's squeezed ground, its pockets' ten days, its
// troops drawn in from all round, and its staffs' answer to a spearhead (fronts/closing.js, supply.js, staff.js).
import test from "node:test";
import assert from "node:assert/strict";
import { POCKET_ATTACK, POCKET_DAYS } from "./constants.js";
import { attackOf } from "./combat.js";
import { createStaff } from "./staff.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];
const at = (run, formation) => run.troops.find((troop) => troop.id === formation.id);
// A staff that gives nothing at its looks: what happens is what its staff does between them.
const quiet = () => createStaff({ command: () => {} });

// Aland's country in the east; a piece of its land shut in by Borduria's in the west.
const pocketWorld = () => {
  const kit = worldOf({ layout: ["BBBAA", "BABAA", "BBBAA"], legend, wars: atWar, step: 0.5, era: 2 });
  const shut = kit.stand("Aland", 1, 1, { mode: "defend" });
  return { kit, shut };
};

test("a formation shut in a pocket fights at a share of itself, wastes, and gives itself up after its days where the enemy is at hand", () => {
  const { kit, shut } = pocketWorld();
  kit.stand("Borduria", 1, 0, { mode: "defend" });
  const run = kit.begin();
  run.step();
  const troop = at(run, shut);
  assert.equal(troop.cornered, "pocket");
  assert.equal(troop.state, "cut-off", "told as cut off");
  const whole = { ...troop, cornered: "" };
  assert.ok(Math.abs(attackOf(troop) - POCKET_ATTACK * attackOf(whole)) < 1e-9, "it attacks at a share of itself");
  const before = troop.strength;
  run.step();
  assert.ok(troop.strength <= before - 2 + 1e-9, "and wastes");
  for (let day = 2; day < POCKET_DAYS + 1 && !troop.gone; day += 1) run.step();
  assert.equal(troop.gone, true);
  assert.equal(troop.fate, "surrendered", "it gives itself up after its days");
  // Its days in the pocket are kept from turn to turn.
  const again = pocketWorld();
  again.kit.stand("Borduria", 1, 0, { mode: "defend" });
  const first = again.kit.begin();
  for (let day = 0; day < 4; day += 1) first.step();
  const kept = first.result().forces.formations.find((formation) => formation.id === again.shut.id);
  assert.equal(kept.pocket, 4);
});

test("a formation whose ground is nearly shut in is squeezed: cut off in all but name, and it wastes", () => {
  // Aland's ground reaches west as a tongue into Borduria's, one region broad: its tip is squeezed.
  const kit = worldOf({ layout: ["BBBBA", "BAAAA", "BBBBA"], legend, wars: atWar, step: 0.3, era: 2 });
  const tip = kit.stand("Aland", 1, 1, { mode: "defend" });
  const home = kit.stand("Aland", 1, 4, { mode: "defend" });
  kit.stand("Borduria", 0, 1, { mode: "defend" });
  const run = kit.begin();
  run.step();
  assert.equal(at(run, tip).cornered, "squeezed");
  assert.equal(at(run, home).cornered, "", "its country is not");
  assert.ok(at(run, tip).strength < 100, "it wastes");
});

test("the staff of a country nobody plays draws its formations in on a pocket from round it, each from a way of its own", () => {
  const { kit, shut } = pocketWorld();
  // (Two shut in: it takes more than two to have the odds on them.)
  kit.stand("Aland", 1, 1, { mode: "defend", north: 0.2 });
  const west = kit.stand("Borduria", 1, 0, { mode: "defend" });
  const north = kit.stand("Borduria", 0, 1, { mode: "defend" });
  const south = kit.stand("Borduria", 2, 1, { mode: "defend" });
  const twin = kit.stand("Borduria", 0, 1, { mode: "defend", north: 0.3 });
  const run = kit.begin({ staff: quiet(), players: [] });
  run.step();
  const closing = run.orders.find((order) => order.owner === "Borduria" && order.kind === "attack");
  assert.ok(closing, "an order to close on it");
  assert.equal(closing.by, "staff");
  assert.deepEqual(closing.regions, [kit.id(1, 1)], "where it stands");
  const sent = new Set(closing.units);
  for (const formation of [west, north, south]) assert.ok(sent.has(formation.id), `${formation.id} sent, from its own side of it`);
  assert.ok(!sent.has(twin.id), "not two from one way");
  // A played country's formations are his.
  const played = pocketWorld();
  played.kit.stand("Borduria", 1, 0, { mode: "defend" });
  const his = played.kit.begin({ staff: quiet(), players: ["Borduria"] });
  his.step();
  assert.equal(his.orders.length, 0, "a played country's formations are never sent");
  void shut;
});

test("a spearhead on a country's own land is answered the day its staff sees it, between its looks, by those not outmatched", () => {
  const kit = worldOf({ layout: ["BBBBB", "BBBBB", "BBBBB", "AAAAA"], legend, wars: atWar, step: 0.5, era: 2 });
  const head = kit.stand("Aland", 1, 2, { mode: "defend" });
  const answering = [kit.stand("Borduria", 1, 1, { mode: "defend" }), kit.stand("Borduria", 1, 3, { mode: "defend" }), kit.stand("Borduria", 0, 2, { mode: "defend" })];
  const run = kit.begin({ staff: quiet(), players: [] });
  run.step();
  const counter = run.orders.find((order) => order.owner === "Borduria" && order.kind === "attack");
  assert.ok(counter, "a counter-attack");
  assert.deepEqual(counter.regions, [kit.id(1, 2)], "on the spearhead");
  assert.deepEqual([...counter.units].sort(), answering.map((formation) => formation.id).sort());
  assert.ok(run.log.some((entry) => entry.k === "counter" && entry.on === "Aland"));
  void head;
});
