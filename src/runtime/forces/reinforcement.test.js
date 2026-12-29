// Run: node --test src/runtime/forces/reinforcement.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { applyForcesOp, cleanForcesOp } from "./ops.js";
import { normalizeForces, withFormations } from "./state.js";
import { worldOf } from "./testKit.js";

const setup = () => {
  const kit = worldOf({
    layout: ["AAAB"], legend: { A: "Aland", B: "Borduria" },
    cities: [{ name: "Acity", lng: 20.25, lat: 51.75, population: 1e6, capital: true }],
  });
  const army = (owner, col) => kit.army({ owner, units: [kit.stand(owner, 0, col).id] }).id;
  const first = army("Aland", 2);
  const second = army("Aland", 1);
  const other = army("Borduria", 3);
  const toggle = (id, enabled, player = "ALAND") => {
    const { forces, error } = applyForcesOp(kit.forces, { op: "reinforce", army: id, enabled }, { player });
    assert.equal(error, undefined);
    kit.forces = forces;
  };
  return { kit, first, second, other, toggle };
};

test("a reinforcement destination is exclusive per country and only its owner can change it", () => {
  const { kit, first, second, other, toggle } = setup();
  const receiving = () => kit.forces.armies.filter((army) => army.reinforce).map((army) => army.id);
  const op = { op: "reinforce", army: first, enabled: true };
  assert.deepEqual(cleanForcesOp({ ...op, owner: "Borduria", units: ["f1"] }), op);
  assert.equal(cleanForcesOp({ ...op, enabled: "false" }), null);
  assert.equal(cleanForcesOp({ ...op, army: "" }), null);
  assert.ok(applyForcesOp(kit.forces, op, { player: "Borduria" }).error);
  const before = kit.forces;
  toggle(first, true);
  toggle(other, true, "Borduria");
  assert.deepEqual(receiving(), [first, other]);
  toggle(second, true);
  toggle(first, false);
  assert.deepEqual(receiving(), [second, other]);
  assert.deepEqual(kit.forces.formations, before.formations);
  assert.ok(before.armies.every((army) => !army.reinforce));
  toggle(second, false);
  assert.deepEqual(receiving(), [other]);
});

test("new formations join their country's selected army, keeping explicit assignments and place of muster", () => {
  const { kit, first, second, toggle } = setup();
  toggle(first, true);
  const unit = { owner: "Aland", lng: 20.25, lat: 51.75, kind: "infantry", strength: 100 };
  const [, added] = withFormations(kit.forces, [unit, { ...unit, army: second }, { ...unit, owner: "Borduria" }]);
  assert.deepEqual(added.map((formation) => formation.army), [first, second, ""]);
  assert.equal(kit.stand("Aland", 0, 0).army, first);
  const run = kit.begin({ armySizeOf: () => 20, musterOf: () => ({ table: [0, 1] }) });
  run.callUp("Aland", 2);
  const previous = new Set(run.troops.map((troop) => troop.id));
  for (let day = 0; day < 4; day += 1) run.step();
  const saved = normalizeForces(JSON.parse(JSON.stringify(run.result().forces)));
  const raised = saved.formations.filter((troop) => !previous.has(troop.id));
  assert.equal(raised.length, 2);
  assert.ok(raised.every((troop) => troop.army === first && troop.order === "" && kit.atlas.regionAt(troop.lng, troop.lat) === kit.region(0, 0)));
  assert.equal(saved.armies.find((army) => army.id === first).reinforce, true);
  kit.forces = applyForcesOp(saved, { op: "disperse", army: first }, { player: "Aland" }).forces;
  assert.equal(kit.stand("Aland", 0, 0).army, "");
});
