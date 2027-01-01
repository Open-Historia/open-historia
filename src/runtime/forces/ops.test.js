/*! Open Historia — forces: what a player does with his army, as ops: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/ops.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { applyForcesOp, cleanForcesOp, reserveLeft } from "./ops.js";
import { emptyForces, withFormations } from "./state.js";
import { ORDER_REFUSAL_TEXTS } from "./orderWords.js";

const army = () => {
  const [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", kind: "infantry", lng: 1, lat: 1, strength: 100 },
    { owner: "Aland", kind: "armor", lng: 1.1, lat: 1, strength: 80 },
    { owner: "Aland", kind: "artillery", lng: 1.2, lat: 1, strength: 60 },
    { owner: "Borduria", kind: "infantry", lng: 5, lat: 1, strength: 100 },
  ]);
  return { forces, ids: made.map((formation) => formation.id) };
};
const context = { player: "aland", date: "1941-06-22", fieldable: 10 };

test("an op is cut to its own fields and sizes before a word of it is used", () => {
  assert.equal(cleanForcesOp(null), null);
  assert.equal(cleanForcesOp({ op: "explode" }), null);
  assert.equal(cleanForcesOp({ op: "order", kind: "teleport", units: ["f1"] }), null);
  assert.equal(cleanForcesOp({ op: "order", kind: "move", units: [] }), null, "an order is for somebody");
  assert.deepEqual(cleanForcesOp({ op: "order", kind: "move", units: ["f1", "f1", " f2 "], to: [10.5, 50.25], owner: "Borduria", extra: 1 }), {
    op: "order", kind: "move", units: ["f1", "f2"], to: [10.5, 50.25], regions: [], line: "", target: "", pace: "normal", trespass: false,
  });
  assert.equal(cleanForcesOp({ op: "order", kind: "move", units: ["f1"], to: [10, 95] }).to, undefined, "a place off the map is no place");
  assert.equal(cleanForcesOp({ op: "callup", count: 0 }), null);
  assert.deepEqual(cleanForcesOp({ op: "callup", count: 3.4 }), { op: "callup", count: 3 });
  assert.deepEqual(cleanForcesOp({ op: "callup", count: 2, near: [19.9, 50.06], units: ["f1"] }), { op: "callup", count: 2, near: [19.9, 50.06] }, "a call-up names a town, and no formations");
  // A way drawn with Move: the places on it in turn, and the place it ends at.
  assert.deepEqual(cleanForcesOp({ op: "order", kind: "move", units: ["f1"], to: [12, 50], via: [[10, 50], [11, 51], [12, 50]] }).via, [[10, 50], [11, 51]]);
  assert.equal(cleanForcesOp({ op: "order", kind: "move", units: ["f1"], via: [[10, 50], [11, 51]] }).via, undefined, "a way with no end is none");
  assert.deepEqual(cleanForcesOp({ op: "release", units: ["f1"] }), { op: "release", units: ["f1"] });
  assert.equal(cleanForcesOp({ op: "cancel" }), null);
});

test("an order is given to the asker's own formations, and to nobody else's whatever the op says", () => {
  const { forces, ids } = army();
  const result = applyForcesOp(forces, { op: "order", kind: "move", units: ids, to: [3, 1] }, context);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.order.units, ids.slice(0, 3), "Borduria's formation is not Aland's to order");
  assert.equal(result.order.owner, "Aland");
  assert.equal(result.order.by, "player");
  assert.equal(result.order.issued, "1941-06-22");
  assert.equal(result.order.state, "standing");
  assert.equal(result.forces.formations.find((formation) => formation.id === ids[3]).order, "");
  assert.ok(result.forces.formations.filter((formation) => formation.owner === "Aland").every((formation) => formation.order === result.order.id));
  // Nothing has moved: the engine puts the order to them when time next passes.
  assert.deepEqual(result.forces.formations.map((formation) => [formation.lng, formation.lat]), forces.formations.map((formation) => [formation.lng, formation.lat]));
  assert.equal(applyForcesOp(forces, { op: "order", kind: "move", units: [ids[3]], to: [3, 1] }, context).error, "None of your formations was picked out.");
});

test("an order that needs a place, ground or an enemy and is given none is refused with the reason", () => {
  const { forces, ids } = army();
  const units = ids.slice(0, 2);
  assert.equal(applyForcesOp(forces, { op: "order", kind: "move", units }, context).error, "That order needs a place to go to.");
  assert.equal(applyForcesOp(forces, { op: "order", kind: "withdraw", units }, context).error, "That order needs a place to go to.");
  assert.equal(applyForcesOp(forces, { op: "order", kind: "take", units }, context).error, "That order needs ground to take.");
  assert.equal(applyForcesOp(forces, { op: "order", kind: "attack", units }, context).error, "That order needs somebody to attack.");
  assert.equal(applyForcesOp(forces, { op: "order", kind: "man", units }, context).error, "That order needs a line to man.");
  // Holding and digging in are done where they stand.
  assert.equal(applyForcesOp(forces, { op: "order", kind: "hold", units }, context).order.kind, "hold");
  assert.equal(applyForcesOp(forces, { op: "order", kind: "dig", units }, context).order.kind, "dig");
  assert.deepEqual(applyForcesOp(forces, { op: "order", kind: "take", units, regions: ["r1", "r2"] }, context).order.regions, ["r1", "r2"]);
  assert.equal(applyForcesOp(forces, { op: "order", kind: "move", units, to: [3, 1], trespass: true }, context).order.trespass, true);
  assert.equal(applyForcesOp(forces, { op: "order", kind: "hold", units }, { ...context, player: "" }).error, "Nobody is in command.");
});

test("a later order takes formations from an earlier one, which is closed once nobody is under it", () => {
  const { forces, ids } = army();
  const first = applyForcesOp(forces, { op: "order", kind: "move", units: ids.slice(0, 2), to: [3, 1] }, context);
  const second = applyForcesOp(first.forces, { op: "order", kind: "hold", units: [ids[0]] }, context);
  assert.equal(second.forces.orders.find((order) => order.id === first.order.id).state, "standing", "one formation is still under it");
  const third = applyForcesOp(second.forces, { op: "order", kind: "dig", units: [ids[1]] }, { ...context, date: "1941-06-25" });
  const closed = third.forces.orders.find((order) => order.id === first.order.id);
  assert.equal(closed.state, "stopped");
  assert.equal(closed.reason, "superseded by a later order");
  assert.equal(closed.closed, "1941-06-25");
});

test("clearing a selection stops its attack while the rest keep their orders", () => {
  const { forces, ids } = army();
  const issued = applyForcesOp(forces, { op: "order", kind: "take", units: ids.slice(0, 3), regions: ["Hill"] }, context);
  const clear = { op: "release", units: [ids[0]], defend: true };
  assert.deepEqual(cleanForcesOp(clear), clear);
  const after = applyForcesOp(issued.forces, clear, context).forces;
  assert.equal(after.formations[0].order, "");
  assert.equal(after.formations[0].mode, "defend");
  assert.equal(after.formations[1].order, issued.order.id);
  assert.equal(after.formations[1].mode, "conquer");
  assert.equal(after.orders[0].state, "standing");
  assert.deepEqual(after.formations[3], forces.formations[3]);
});

test("formations released leave their order, and an order called off leaves its formations under none", () => {
  const { forces, ids } = army();
  const given = applyForcesOp(forces, { op: "order", kind: "move", units: ids.slice(0, 3), to: [3, 1] }, context);
  const released = applyForcesOp(given.forces, { op: "release", units: [ids[0]] }, context);
  assert.equal(released.forces.formations.find((formation) => formation.id === ids[0]).order, "");
  assert.equal(released.forces.orders.find((order) => order.id === given.order.id).state, "standing");
  const all = applyForcesOp(released.forces, { op: "release", units: ids.slice(1, 3) }, context);
  assert.equal(all.forces.orders.find((order) => order.id === given.order.id).reason, "called off");
  const off = applyForcesOp(given.forces, { op: "cancel", order: given.order.id }, context);
  assert.ok(off.forces.formations.every((formation) => formation.order === ""));
  assert.equal(off.forces.orders.find((order) => order.id === given.order.id).state, "stopped");
  assert.equal(applyForcesOp(off.forces, { op: "cancel", order: given.order.id }, context).error, "That order is not standing.");
  assert.equal(applyForcesOp(given.forces, { op: "cancel", order: given.order.id }, { ...context, player: "Borduria" }).error, "That order is not standing.", "another country's order is not there to call off");
});

test("an army is made of formations picked out, renamed, joined and broken up; and ordered as one", () => {
  const { forces, ids } = army();
  const made = applyForcesOp(forces, { op: "army", units: ids.slice(0, 2), name: "First Army", general: "von Bock" }, context);
  assert.equal(made.army.name, "First Army");
  assert.equal(made.army.general, "von Bock");
  assert.equal(made.forces.formations.filter((formation) => formation.army === made.army.id).length, 2);
  const renamed = applyForcesOp(made.forces, { op: "army", army: made.army.id, units: [ids[2]], name: "Army of the North" }, context);
  const army1 = renamed.forces.armies.find((entry) => entry.id === made.army.id);
  assert.equal(army1.name, "Army of the North");
  assert.equal(army1.general, "von Bock", "what is not named again stays");
  assert.equal(renamed.forces.formations.filter((formation) => formation.army === made.army.id).length, 3, "the one picked out joined it");
  const ordered = applyForcesOp(renamed.forces, { op: "order", kind: "hold", army: made.army.id }, context);
  assert.equal(ordered.order.units.length, 3, "an order for an army is for all of it");
  const broken = applyForcesOp(renamed.forces, { op: "disperse", army: made.army.id }, context);
  assert.equal(broken.forces.armies.length, 0);
  assert.equal(broken.forces.formations.length, 4, "its formations stay");
  assert.ok(broken.forces.formations.every((formation) => formation.army === ""));
  assert.equal(applyForcesOp(made.forces, { op: "disperse", army: made.army.id }, { ...context, player: "Borduria" }).error, "That army is not yours.");
});

test("a country calls up no more than it has left to call: all it can field, less those under arms and those coming", () => {
  const { forces } = army();
  assert.equal(reserveLeft(forces, "Aland", 10), 7);
  const called = applyForcesOp(forces, { op: "callup", count: 4 }, context);
  assert.equal(called.called, 4);
  assert.deepEqual(called.forces.callups, [{ owner: "Aland", since: "1941-06-22", want: 4, raised: 0 }]);
  assert.equal(reserveLeft(called.forces, "Aland", 10), 3);
  const more = applyForcesOp(called.forces, { op: "callup", count: 50 }, { ...context, date: "1941-07-01" });
  assert.equal(more.called, 3, "held to what is left");
  assert.deepEqual(more.forces.callups, [{ owner: "Aland", since: "1941-06-22", want: 7, raised: 0 }], "one call-up a country, from its first day");
  assert.equal(applyForcesOp(more.forces, { op: "callup", count: 1 }, context).error, "Your country has nobody left to call up.");
  assert.equal(applyForcesOp(forces, { op: "callup", count: 1 }, { ...context, fieldable: 0 }).error, "Your country has nobody left to call up.");
  // A town named: those still to come form up nearest it. Nobody already under arms is moved or ordered.
  const near = applyForcesOp(forces, { op: "callup", count: 2, near: [1.5, 1.2] }, context);
  assert.deepEqual(near.forces.callups, [{ owner: "Aland", since: "1941-06-22", want: 2, raised: 0, near: [1.5, 1.2] }]);
  assert.deepEqual(near.forces.formations, forces.formations);
  assert.deepEqual(near.forces.orders, forces.orders);
});

test("formations stood down are no more, and an order left with nobody is closed", () => {
  const { forces, ids } = army();
  const given = applyForcesOp(forces, { op: "order", kind: "hold", units: [ids[0]] }, context);
  const stood = applyForcesOp(given.forces, { op: "standdown", units: [ids[0], ids[3]] }, context);
  assert.deepEqual(stood.forces.formations.map((formation) => formation.id), ids.slice(1), "Borduria's is not Aland's to stand down");
  assert.equal(stood.forces.orders.find((order) => order.id === given.order.id).reason, "its formations were stood down");
  const named = applyForcesOp(forces, { op: "name", unit: ids[1], name: "1st Panzer" }, context);
  assert.equal(named.forces.formations.find((formation) => formation.id === ids[1]).name, "1st Panzer");
  assert.equal(applyForcesOp(forces, { op: "name", unit: ids[3], name: "Mine now" }, context).error, "That formation is not yours.");
});

test("what does not march is given no order that sends it anywhere: a garrison alone is refused, among others left out, and may hold where it stands", () => {
  const [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", kind: "garrison", lng: 1, lat: 1, strength: 100 },
    { owner: "Aland", kind: "infantry", lng: 1.1, lat: 1, strength: 100 },
  ]);
  const [guard, foot] = made.map((formation) => formation.id);
  assert.equal(applyForcesOp(forces, { op: "order", kind: "move", units: [guard], to: [3, 1] }, context).error, ORDER_REFUSAL_TEXTS.garrison);
  const both = applyForcesOp(forces, { op: "order", kind: "take", units: [guard, foot], regions: ["X"] }, context);
  assert.deepEqual(both.order.units, [foot], "the garrison is left out of it");
  assert.equal(both.forces.formations.find((formation) => formation.id === guard).order, "");
  const held = applyForcesOp(forces, { op: "order", kind: "hold", units: [guard] }, context);
  assert.deepEqual(held.order.units, [guard], "holding where it stands sends it nowhere");
});

test("a player's call-up is held to the men his country's people can still give, as a run's is", async () => {
  const { MEN_PER_FORMATION } = await import("./constants.js");
  const { forces } = army();
  // Three formations under arms (240 of strength), and men for so many more.
  const men = (100 + 80 + 60) / 100 * MEN_PER_FORMATION[2] + 2.5 * MEN_PER_FORMATION[2];
  assert.equal(reserveLeft(forces, "Aland", 10, { men, era: 2 }), 2);
  assert.equal(reserveLeft(forces, "Aland", 10), 7, "where nobody counts the men, all it can field");
  const called = applyForcesOp(forces, { op: "callup", count: 5 }, { ...context, men, era: 2 });
  assert.equal(called.called, 2);
  assert.match(applyForcesOp(called.forces, { op: "callup", count: 1 }, { ...context, men, era: 2 }).error, /nobody left/);
});
