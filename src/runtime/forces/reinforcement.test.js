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

const save = forces => normalizeForces(JSON.parse(JSON.stringify(forces)));
const context = { player: "Aland", fieldable: 20, date: "d0" };
const muster = kit => {
  const run = kit.begin({ players: ["Aland"], armySizeOf: () => 20, musterOf: () => ({ table: [0, 1] }) });
  for (let day = 0; day < 3; day++) run.step();
  kit.forces = save(run.result().forces);
  run.release();
};

test("a receiver selected after muster collects only unassigned automatic recruits and sends them from home", () => {
  const { kit, first, second, toggle } = setup();
  const order = kit.order({ owner: "Aland", kind: "hold", army: first, to: kit.place(0, 2) });
  const loose = kit.stand("Aland", 0, 0).id;
  const before = kit.forces.formations.length;
  for (const destination of ["", "reserve", second]) {
    const next = applyForcesOp(kit.forces, { op: "callup", count: 2, destination }, context);
    assert.equal(next.called, 2);
    kit.forces = save(next.forces);
  }
  assert.equal(kit.forces.callups.length, 3);
  muster(kit);
  const added = kit.forces.formations.slice(before);
  assert.equal(added.length, 6);
  assert.equal(added.filter(f => f.awaiting).length, 2);
  assert.ok(!JSON.stringify(kit.forces.callups).includes("destination"));
  const home = new Map(added.map(f => [f.id, f.lng]));
  toggle(first, true);
  kit.forces = save(kit.forces);
  const received = kit.forces.formations.slice(before);
  assert.ok(received.every(f => !f.awaiting && f.lng === home.get(f.id)));
  assert.equal(received.filter(f => f.army === first && f.order === order.id).length, 2);
  assert.equal(received.filter(f => f.army === second && !f.order).length, 2);
  assert.equal(received.filter(f => !f.army && !f.order).length, 2);
  assert.ok(!kit.forces.formations.find(f => f.id === loose).army);
  const march = kit.run(1, { players: ["Aland"] });
  for (const f of received.filter(f => f.army === first)) assert.ok(march.at(f.id).lng > f.lng);
  toggle(second, true);
  assert.equal(kit.forces.formations.slice(before).filter(f => f.army === first).length, 2);
});

test("explicit destinations are owner checked, persist across switches and never fall through on disbandment", () => {
  const { kit, first, second, other, toggle } = setup();
  const call = destination => applyForcesOp(kit.forces, { op: "callup", count: 1, destination }, context);
  assert.ok(call(other).error);
  assert.ok(call({ army: first }).error);
  toggle(first, true);
  kit.forces = call(first).forces;
  kit.forces = call("").forces;
  kit.forces = call("reserve").forces;
  toggle(second, true);
  kit.forces = save(applyForcesOp(kit.forces, { op: "disperse", army: first }, context).forces);
  muster(kit);
  const raised = kit.forces.formations.slice(3);
  assert.deepEqual(raised.map(f => f.army), ["", second, ""]);
  assert.ok(raised.every(f => !f.awaiting));
});

test("two same-day towns remain separate and a recruit with personal orders stays behind", () => {
  const { kit, first, toggle } = setup();
  const old = kit.forces.formations.length;
  for (const near of [kit.place(0, 1), kit.place(0, 2)]) {
    kit.forces = save(applyForcesOp(kit.forces, { op: "callup", count: 1, near }, context).forces);
  }
  assert.equal(kit.forces.callups.length, 2);
  muster(kit);
  const id = kit.forces.formations[old].id;
  const order = kit.order({ kind: "dig", owner: "Aland", units: [id] });
  toggle(first, true);
  const [picked, other] = kit.forces.formations.slice(old);
  assert.equal(picked.order, order.id);
  assert.equal(picked.army, "");
  assert.equal(other.army, first);
  assert.ok(!picked.awaiting);
});

test("an older split front recovers its later posting, without pulling a personal reserve or reviving a partial command", () => {
  const { kit, first } = setup();
  const members = [0, 0, 1, 2].map(col => kit.stand("Aland", 0, col, { army: first }).id);
  const slots = Object.fromEntries(members.map(id => [id, kit.place(0, 2)]));
  const line = kit.order({ owner: "Aland", issued: "2016-01-01", kind: "hold", units: members,
    slots, shape: "border", shapeAt: "Borduria" });
  const push = kit.order({ owner: "Aland", issued: "2016-01-04", kind: "hold", units: members.slice(0, 3),
    slots, shape: "border", shapeAt: "Borduria" });
  const fresh = kit.stand("Aland", 0, 0, { mode: "station", army: first }).id;
  const guard = kit.stand("Aland", 0, 0, { mode: "station", army: first, kind: "garrison" }).id;
  const file = JSON.parse(JSON.stringify(kit.forces));
  file.armies.find(a => a.id === first).reinforce = true;
  const run = () => {
    kit.forces = save(file);
    const replay = kit.begin({ players: ["Aland"] });
    const output = save(replay.result().forces);
    replay.release();
    return id => output.formations.find(f => f.id === id);
  };
  const lookup = run();
  assert.equal(lookup(fresh).order, push.id);
  assert.equal(lookup(guard).order, "");
  assert.equal(lookup(members.at(-1)).order, line.id);
  file.orders.at(-1).frontSelection = true;
  assert.equal(run()(fresh).order, "");
  delete file.orders.at(-1).frontSelection;
  file.orders.at(-1).shapeAt = "Cisland";
  assert.equal(run()(fresh).order, "");
});

test("rally validates the exact current order, army, owner and idle units at commit", () => {
  const { kit, first, second } = setup();
  const order = kit.order({ owner: "Aland", army: first, kind: "hold", to: kit.place(0, 2) });
  const [a, b] = [0, 1].map(col => kit.stand("Aland", 0, col).id);
  const without = save({ ...kit.forces, formations: kit.forces.formations.map(f =>
    f.id === a || f.id === b ? { ...f, army: first } : f) });
  const rally = { op: "rally", army: first, order: order.id, units: [a, b] };
  const issue = extra => applyForcesOp(without, { ...rally, ...extra }, context);
  assert.ok(issue({ army: second }).error);
  assert.ok(issue({ order: "wrong" }).error);
  assert.ok(issue({ units: [a, order.units[0]] }).error);
  const moved = issue().forces;
  assert.ok(moved.formations.slice(-2).every(f => f.order === order.id));
  assert.ok(applyForcesOp(moved, rally, context).error);
  assert.equal(without.formations.at(-1).order, "");
});
