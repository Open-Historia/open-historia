/*! Open Historia — reinforcements follow the army's last standing order. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { applyForcesOp, atWarWith } from "./ops.js";
import { applyArmyChange, applyArmyRoster, armyFields, armyRosterDraft } from "./armyCheat.js";
import { forcesForViewer, normalizeForces, withFormations } from "./state.js";
import { war, worldOf } from "./testKit.js";

const owner = "Aland", foe = "Borduria", date = "2016-01-03";
const game = { country: owner, gameDate: date };
const save = forces => normalizeForces(JSON.parse(JSON.stringify(forces)));
const setup = () => {
  const kit = worldOf({ layout: ["AAAAAB", "AAAAAB"], legend: { A: owner, B: foe },
    cities: [{ name: "Home", lng: 20.25, lat: 51.75, population: 1e6, capital: true }] });
  const units = [0, 1].map(row => kit.stand(owner, row, 2).id);
  const army = kit.army({ owner, units }).id;
  const at = id => kit.forces.formations.find(f => f.id === id);
  const get = id => kit.forces.orders.find(o => o.id === id);
  const apply = op => {
    const result = applyForcesOp(kit.forces, op, { player: owner, date, atWar: atWarWith(kit.wars, owner) });
    assert.ok(!result.error, result.error);
    kit.forces = result.forces;
    return result;
  };
  const enlist = (...units) => apply({ op: "army", army, units });
  const auto = () => apply({ op: "reinforce", army, enabled: true });
  const stand = fields => kit.stand(owner, 0, 0, fields).id;
  return { kit, army, units, at, get, apply, enlist, auto, stand };
};

test("a full map selection gives the army a command, a newer individual order cannot replace it", () => {
  const { kit, units, army, apply, get, at, stand, enlist } = setup();
  const first = kit.order({ owner, kind: "dig", army });
  const next = kit.order({ owner, kind: "hold", units, to: kit.place(0, 4) });
  const personal = kit.order({ owner, kind: "move", units: units.slice(0, 1), to: kit.place(1, 0) });
  kit.forces = save(kit.forces);
  const id = stand();
  const before = kit.forces;
  enlist(id);
  assert.equal(get(first.id).state, "stopped");
  assert.equal(at(id).order, next.id);
  assert.equal(at(id).mode, "defend");
  assert.equal(at(id).lng, kit.place(0, 0)[0], "no teleport");
  assert.equal(at(units[0]).order, personal.id);
  assert.equal(get(next.id).units.filter(key => key === id).length, 1);
  assert.equal(before.orders.find(o => o.id === next.id).units.length, 2);
  assert.equal(kit.run(1, { players: [owner] }).at(id).lng > at(id).lng, true);
  apply({ op: "cancel", order: next.id });
  const later = stand();
  enlist(later);
  assert.equal(at(later).order, "");
  assert.equal(forcesForViewer(kit.forces, foe).orders.length, 0);
});

test("express orders and whole-army selections survive old saves, not loose or mixed assignments", () => {
  const { kit, army, units, apply, stand, enlist, at } = setup();
  const shared = kit.order({ owner, units, kind: "hold", to: kit.place(1, 2) });
  const legacy = () => {
    const file = JSON.parse(JSON.stringify(kit.forces));
    for (const order of file.orders) delete order.commands;
    kit.forces = normalizeForces(file);
  };
  legacy();
  const id = stand();
  enlist(id);
  assert.equal(at(id).order, shared.id);
  apply({ op: "cancel", order: shared.id });
  kit.order({ owner, kind: "dig", units: [units[1]] });
  legacy();
  const late = stand();
  enlist(late);
  assert.equal(at(late).order, "");
  const explicit = kit.order({ owner, army, kind: "hold" });
  legacy();
  const last = stand();
  enlist(last);
  assert.equal(at(last).order, explicit.id);
  const finished = JSON.parse(JSON.stringify(kit.forces));
  finished.orders.find(o => o.id === explicit.id).state = "done";
  kit.forces = normalizeForces(finished);
  const more = stand();
  enlist(more);
  assert.equal(at(more).order, "");
});

test("transfers replace the previous common order, preserve personal orders and never make an old order live again", () => {
  const { kit, army, stand, enlist, at, get } = setup();
  const incoming = [stand(), stand(), stand()];
  const previous = kit.army({ owner, units: incoming }).id;
  const prior = kit.order({ owner, army: previous, kind: "dig" });
  const own = kit.order({ owner, units: [incoming[0]], kind: "move", to: kit.place(1, 4) });
  const hold = kit.order({ owner, army, kind: "hold", to: kit.place(0, 3) });
  enlist(...incoming);
  assert.equal(at(incoming[0]).order, own.id);
  assert.equal(at(incoming[1]).order, hold.id);
  assert.equal(at(incoming[2]).order, hold.id);
  assert.equal(get(prior.id).state, "stopped");
  assert.equal(kit.forces.armies.some(a => a.id === previous), false);
  assert.deepEqual(get(hold.id).units.slice(-2), incoming.slice(1));
});

test("creating a detachment from an army command carries its orders and adding a unit by cheats uses the latest command", () => {
  const { kit, army, units, stand, at } = setup();
  const active = kit.order({ owner, army, kind: "hold" });
  const recruit = stand();
  const child = kit.army({ owner, units: [units[1], recruit] });
  assert.equal(at(recruit).order, active.id);
  const edit = stand();
  const spare = stand();
  const draft = armyRosterDraft(kit.forces, owner, child.id);
  const newer = kit.order({ owner, army: child.id, kind: "dig" });
  const world = applyArmyRoster({ forces: kit.forces }, game, { ...draft, reinforce: true, units: [...draft.units, edit] });
  kit.forces = save(world.forces);
  assert.equal(at(edit).order, newer.id);
  assert.equal(at(units[0]).order, active.id);
  const before = at(spare);
  const copied = applyArmyChange({ forces: kit.forces }, game, { before, op: "copy", fields: armyFields(before),
    expectedCount: kit.forces.formations.length }, true);
  const latest = save(copied.forces).formations.at(-1);
  assert.equal(latest.army, child.id);
  assert.equal(latest.order, newer.id);
});

test("manual deployment and batches use balanced approved front positions, leaving incumbent assignments unchanged", () => {
  const { kit, units, auto, army } = setup();
  auto();
  const slots = Object.fromEntries(units.map((id, i) => [id, kit.place(i, 4)]));
  const order = kit.order({ owner, kind: "hold", slots, units, shape: "border", shapeAt: foe });
  const base = { owner, lng: 20.25, lat: 51.75 };
  const [next, additions] = withFormations(kit.forces, [base, base, { ...base, army, kind: "garrison" },
    { ...base, state: "at-sea" }, { ...base, owner: foe, army }]);
  assert.deepEqual(additions.map(f => f.order), [order.id, order.id, "", "", ""]);
  const updated = save(next).orders.find(o => o.id === order.id);
  assert.deepEqual(additions.slice(0, 2).map(f => updated.slots[f.id]), Object.values(slots));
  assert.deepEqual(order.slots, slots);
  assert.deepEqual(kit.forces.orders.at(-1), order);
});

test("new troops start their own front approach at home, never copy progress or attack after a ceasefire", () => {
  const { kit, units, get, at, enlist, stand, apply } = setup();
  apply({ op: "mode", units, mode: "conquer" });
  const slots = Object.fromEntries(units.map((id, i) => [id, kit.place(i, 5)]));
  const arrows = Object.fromEntries(units.map((id, i) => [id, [kit.place(i, 2), kit.place(i, 4), slots[id]]]));
  const order = kit.order({ owner, kind: "move", slots, units, shape: "border", shapeAt: foe, arrows,
    passed: { [units[0]]: 1 } });
  kit.wars = [war(owner, foe)];
  const id = stand();
  enlist(id);
  assert.equal(at(id).order, order.id);
  assert.equal(at(id).mode, "conquer");
  assert.deepEqual(get(order.id).arrows[id], [kit.place(0, 0), kit.place(0, 4), slots[units[0]]]);
  assert.equal(get(order.id).passed[id], undefined);
  apply({ op: "mode", units: [...units, id], mode: "defend" });
  const held = stand();
  enlist(held);
  assert.equal(at(held).order, order.id);
  assert.equal(at(held).mode, "defend");
  for (const status of ["ceasefire", "ended"]) {
    kit.wars = [war(owner, foe, { status })];
    const other = stand();
    enlist(other);
    assert.equal(at(other).order, "");
    assert.notEqual(at(other).mode, "conquer");
  }
});

test("a newly mustered unit takes up its active order in the same run and keeps it after a save", () => {
  const { kit, auto, army } = setup();
  auto();
  const order = kit.order({ owner, army, kind: "hold", to: kit.place(0, 4) });
  const run = kit.begin({ players: [owner], armySizeOf: () => 20, musterOf: () => ({ table: [0, 1] }) });
  run.callUp(owner, 2);
  for (let day = 0; day < 3; day++) run.step();
  const fresh = run.troops.slice(2);
  assert.equal(fresh.length, 2);
  assert.ok(fresh.every(t => t.orderId === order.id && t.lng > 20.25));
  const saved = save(run.result().forces);
  assert.deepEqual(saved.orders.find(o => o.id === order.id).units.slice(-2), fresh.map(t => t.id));
  assert.ok(saved.formations.slice(2).every(t => t.order === order.id));
  assert.equal(order.units.length, 2);
});

test("a staff, scripted or pending operation is never borrowed for a reinforcement", () => {
  for (const options of [{ by: "staff" }, { by: "story" }, { operation: "op" }, { trespass: true }]) {
    const { kit, auto, army, stand, at } = setup();
    auto();
    kit.order({ owner, army, kind: "hold", ...options });
    const incoming = stand();
    assert.equal(at(incoming).order, "");
  }
  const { kit, army, stand, enlist, at } = setup();
  kit.order({ owner, army, kind: "hold" });
  const id = stand();
  kit.forces = normalizeForces({ ...kit.forces, parts: [{ owner, units: [id], order: { kind: "hold" } }] });
  enlist(id);
  assert.equal(at(id).order, "");
});

test("selecting a previous active front no longer picks transferred divisions or their arrows", () => {
  const { kit, army, stand, enlist, get, at } = setup();
  const members = [stand(), stand()];
  const second = kit.army({ owner, units: members }).id;
  const slots = Object.fromEntries(members.map((id, i) => [id, kit.place(i, 3)]));
  const other = kit.order({ owner, army: second, kind: "hold", slots, shape: "border", shapeAt: foe });
  const here = kit.order({ owner, army, kind: "dig" });
  enlist(members[0]);
  assert.equal(at(members[0]).order, here.id);
  assert.deepEqual(get(other.id).units, [members[1]]);
  assert.deepEqual(get(other.id).slots, { [members[1]]: slots[members[1]] });
  assert.equal(get(other.id).state, "standing");
});

test("cancelling a march never revives a prior army order still held by a garrison", () => {
  const { kit, army, stand, enlist, apply, at } = setup();
  const guard = stand({ kind: "garrison" });
  enlist(guard);
  const prior = kit.order({ owner, army, kind: "dig" });
  const march = kit.order({ owner, army, kind: "move", to: kit.place(0, 3) });
  apply({ op: "cancel", order: march.id });
  kit.forces = save(kit.forces);
  const fresh = stand();
  enlist(fresh);
  assert.equal(at(fresh).order, "");
  assert.equal(at(guard).order, prior.id);
});

test("a loose division cannot carry a previous conquest stance into a peaceful march", () => {
  const { kit, army, stand, enlist, at } = setup();
  const order = kit.order({ owner, army, kind: "move", to: kit.place(0, 4) });
  const loose = stand({ mode: "conquer" });
  enlist(loose);
  assert.equal(at(loose).order, order.id);
  assert.equal(at(loose).mode, "defend");
});

test("a separate war never authorizes sending new recruits on a neutral incursion", () => {
  const { kit, army, stand, enlist, at } = setup();
  kit.wars = [war(owner, "Other")];
  kit.order({ owner, army, kind: "take", against: [foe] });
  const loose = stand();
  enlist(loose);
  assert.equal(at(loose).order, "");
});
