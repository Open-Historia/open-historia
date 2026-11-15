// Run: node --test src/runtime/forces/lines.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { CONTACT_KM, LINK_KM, SEEK_KM, TAKE_KM } from "./constants.js";
import { kmBetween } from "./globe.js";
import { hullOf } from "./lines.js";
import { applyForcesOp } from "./ops.js";
import { MODES, modeFitsOrder, modeForOrder, modeOf, normalizeForces } from "./state.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];
const troopOf = (run, formation) => run.troops.find((troop) => troop.id === formation.id);
const steps = (run, days) => {
  for (let day = 0; day < days; day += 1) run.step();
};
const linked = (run, one, other) => run.links.some((link) => (link.a.id === one.id && link.b.id === other.id) || (link.a.id === other.id && link.b.id === one.id));

test("a formation is in one mode, and an order that only makes sense in one puts it there", () => {
  assert.deepEqual([...MODES], ["ease", "station", "defend", "attack", "conquer"]);
  assert.equal(modeOf({}), "ease");
  assert.equal(modeOf({ mode: "nonsense" }), "ease");
  assert.equal(modeForOrder("take", "ease"), "conquer");
  assert.equal(modeForOrder("attack", "ease"), "attack");
  assert.equal(modeForOrder("attack", "conquer"), "conquer", "one that is conquering goes on conquering as it attacks");
  assert.equal(modeForOrder("hold", "attack"), "defend");
  assert.equal(modeForOrder("hold", "station"), "station", "stationed troops told to hold keep their base");
  assert.equal(modeForOrder("move", "conquer"), "conquer", "a move changes nothing of what they are doing");
  assert.ok(modeFitsOrder("conquer", "take") && !modeFitsOrder("defend", "take") && modeFitsOrder("ease", "move"));
  // At ease is not written into the record; any other mode is, and is read back.
  const kit = worldOf({ layout: ["AB"], legend });
  const idle = kit.stand("Aland", 0, 0);
  const taker = kit.stand("Aland", 0, 0, { north: 0.1, mode: "conquer" });
  assert.equal("mode" in idle, false);
  assert.equal(taker.mode, "conquer");
  assert.equal(normalizeForces(JSON.parse(JSON.stringify(kit.forces))).formations[1].mode, "conquer");
});

test("the war room's op puts formations in a mode, and one whose mode no longer fits its order leaves it", () => {
  const kit = worldOf({ layout: ["AB"], legend, wars: atWar });
  const troops = [kit.stand("Aland", 0, 0), kit.stand("Aland", 0, 0, { north: 0.1 })];
  const theirs = kit.stand("Borduria", 0, 1);
  const ordered = applyForcesOp(kit.forces, { op: "order", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 1)] }, { player: "Aland", date: "d0" });
  assert.ok(ordered.order);
  assert.deepEqual(ordered.forces.formations.filter((formation) => formation.owner === "Aland").map((formation) => formation.mode), ["conquer", "conquer"], "to take is to conquer");
  // One of them is told to defend: it stops conquering, and so leaves the order to take. The other goes on.
  const changed = applyForcesOp(ordered.forces, { op: "mode", units: [troops[0].id], mode: "defend" }, { player: "Aland", date: "d1" });
  assert.equal(changed.changed, 1);
  const [first, second] = changed.forces.formations;
  assert.deepEqual([first.mode, first.order, second.mode, second.order], ["defend", "", "conquer", ordered.order.id]);
  assert.equal(changed.forces.orders.find((order) => order.id === ordered.order.id).state, "standing");
  // Both told so, the order is called off.
  const all = applyForcesOp(changed.forces, { op: "mode", units: troops.map((troop) => troop.id), mode: "ease" }, { player: "Aland", date: "d2" });
  assert.equal(all.forces.orders.find((order) => order.id === ordered.order.id).state, "stopped");
  assert.equal("mode" in all.forces.formations[0], false);
  // Nobody puts another country's troops in a mode, and a mode that is none is no op.
  assert.match(applyForcesOp(kit.forces, { op: "mode", units: [theirs.id], mode: "conquer" }, { player: "Aland" }).error, /None of your formations/);
  assert.match(applyForcesOp(kit.forces, { op: "mode", units: [troops[0].id], mode: "berserk" }, { player: "Aland" }).error, /Nothing was asked/);
  // An order may name a line to form up along in place of one place; an order to take names regions.
  const along = applyForcesOp(kit.forces, { op: "order", kind: "move", units: [troops[0].id], path: [[20.1, 51.9], [20.1, 51.9], [20.3, 51.6]] }, { player: "Aland", date: "d0" });
  assert.deepEqual(along.order.path, [[20.1, 51.9], [20.3, 51.6]], "a place told twice running is told once");
  assert.match(applyForcesOp(kit.forces, { op: "order", kind: "take", units: [troops[0].id], to: [20.6, 51.7] }, { player: "Aland" }).error, /needs ground to take/);
  assert.equal(applyForcesOp(kit.forces, { op: "order", kind: "hold", units: [troops[0].id] }, { player: "Aland", by: "general" }).order.by, "general");
});

test("formations of one side within reach of each other are a line; at ease they are not, and one between two takes their place", () => {
  // Squares some 34 km across: neighbours' middles are within reach, those two apart (69 km) are not.
  const kit = worldOf({ layout: ["AAAB"], legend, wars: atWar });
  const west = kit.stand("Aland", 0, 0, { mode: "defend" });
  const east = kit.stand("Aland", 0, 1, { mode: "defend" });
  const far = kit.stand("Aland", 0, 2, { mode: "defend" });
  const idle = kit.stand("Aland", 0, 1, { north: 0.4 });
  const run = kit.begin();
  run.step();
  assert.ok(kmBetween(west.lng, west.lat, east.lng, east.lat) < LINK_KM[2]);
  assert.ok(linked(run, west, east) && linked(run, east, far));
  assert.equal(linked(run, west, far), false, "the middle one stands between them: the line runs through it");
  assert.equal(run.links.some((link) => link.a.id === idle.id || link.b.id === idle.id), false, "troops at ease hold no line");
  // In peace nobody stands in a line.
  const peace = worldOf({ layout: ["AAAB"], legend });
  peace.stand("Aland", 0, 0, { mode: "defend" });
  peace.stand("Aland", 0, 1, { mode: "defend" });
  const quiet = peace.begin();
  quiet.step();
  assert.equal(quiet.links.length, 0);
});

test("nobody walks between two linked formations: he is stopped at the line and fights; through a gap he goes", () => {
  const passed = (apart) => {
    // Borduria's two stand north and south of the way the attacker takes, `apart` kilometres from each other.
    const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
    const north = apart / 2 / 222;
    const holders = [north, -north].map((offset) => kit.stand("Borduria", 0, 1, { east: -0.3, north: offset, mode: "defend" }));
    const attacker = kit.stand("Aland", 0, 0, { east: 0.45, mode: "attack" });
    kit.order({ owner: "Aland", kind: "move", units: [attacker.id], to: kit.place(0, 1, 0.3) });
    const run = kit.begin();
    steps(run, 12);
    return { run, here: troopOf(run, attacker), holders: holders.map((holder) => troopOf(run, holder)), line: holders[0].lng };
  };
  // Forty kilometres apart they are a line, and each is more than the distance of contact from his way.
  const barred = passed(40);
  assert.ok(40 / 2 > CONTACT_KM[2] && 40 < LINK_KM[2]);
  assert.ok(barred.here.lng < barred.line, "he never got past the line between them");
  assert.ok(barred.holders.some((holder) => holder.strength < 100), "and fought one of the two that hold it");
  assert.ok(barred.here.strength < 100);
  // Eighty apart they are not: the way between them is open.
  const open = passed(80);
  assert.ok(80 > LINK_KM[2]);
  assert.ok(open.here.lng > open.line, "through the gap he goes");
  assert.ok(open.holders.every((holder) => holder.strength === 100));
});

test("a line that is conquering takes all the ground it passes over, as one shape", () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  // Forty kilometres apart, north and south of the middle parallel: farther than their own breadths reach.
  const troops = [0.09, -0.09].map((north) => kit.stand("Aland", 0, 0, { east: 0.45, north, mode: "conquer" }));
  troops.forEach((troop, index) => kit.order({ owner: "Aland", kind: "move", units: [troop.id], to: kit.place(0, 1, 0.2, index === 0 ? 0.09 : -0.09) }));
  const run = kit.begin();
  steps(run, 4);
  const here = troopOf(run, troops[0]);
  const [, middle] = kit.place(0, 1);
  assert.ok(2 * TAKE_KM[2] < 40);
  assert.equal(run.ground.holderAt(here.lng - 0.15, middle), "Aland", "the ground between their two ways is theirs");
  assert.equal(run.ground.holderAt(here.lng - 0.15, middle + 0.5), "Borduria", "the ground off to the side of the line is not");
  const rows = run.result().forces.claims[kit.id(0, 1)];
  assert.ok(rows.some((row) => row.length > 7), "what the line passed over is kept as the shape it is: its corners");
  // Kept by the world and read again, it is the same ground.
  kit.forces = run.result().forces;
  assert.equal(kit.begin().ground.holderAt(here.lng - 0.15, middle), "Aland");
});

test("the smallest shape round some places is told by its corners, going round", () => {
  const measure = { flat: false, scale: 111.32, factor: 1, metric: null };
  const square = hullOf([[20, 50], [20.5, 50.4], [21, 50], [21, 51], [20, 51]], measure);
  assert.equal(square.length, 4, "a place inside the others is no corner");
  assert.equal(hullOf([[20, 50], [20, 50]], measure).length, 1);
  assert.equal(hullOf([[20, 50], [20.5, 50], [21, 50]], measure).length, 2, "places in a line are a stretch");
});

test("at ease troops start no fight and take nothing; attacking they fight and take nothing", () => {
  const meet = (mode) => {
    const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
    const defender = kit.stand("Borduria", 0, 1, { east: -0.3, mode: "defend" });
    const troop = kit.stand("Aland", 0, 0, { east: 0.45, ...(mode === "ease" ? {} : { mode }) });
    if (mode === "ease") kit.order({ owner: "Aland", kind: "move", units: [troop.id], to: kit.place(0, 1, -0.3) });
    const run = kit.begin();
    steps(run, 10);
    return { run, troop: troopOf(run, troop), defender: troopOf(run, defender) };
  };
  const quiet = meet("ease");
  assert.ok(kmBetween(quiet.troop.lng, quiet.troop.lat, quiet.defender.lng, quiet.defender.lat) <= CONTACT_KM[2] + 1, "sent up to him, it halts in contact");
  assert.deepEqual([quiet.troop.strength, quiet.defender.strength], [100, 100], "and nobody fights");
  assert.deepEqual(quiet.run.result().forces.claims, {});
  // Attacking, and under no order, it goes for the enemy within reach and fights him. No ground changes hands.
  const fight = meet("attack");
  assert.ok(34 < SEEK_KM[2]);
  assert.ok(fight.defender.strength < 100 && fight.troop.strength < 100);
  assert.deepEqual(fight.run.result().forces.claims, {});
  assert.equal(fight.run.flips.length, 0);
});

test("a front is tied to the border behind it: no strip of the enemy's is left between them", () => {
  // Aland in the north, Borduria south of it. A formation goes east through Borduria, 22 km south of the border.
  const kit = worldOf({ layout: ["AAA", "BBB"], legend, step: 1, wars: atWar });
  const troop = kit.stand("Aland", 1, 0, { north: 0.3, mode: "conquer" });
  kit.order({ owner: "Aland", kind: "move", units: [troop.id], to: kit.place(1, 2, 0, 0.3) });
  const run = kit.begin();
  steps(run, 9);
  const here = troopOf(run, troop);
  assert.ok(here.lng > kit.place(1, 1, 0.3)[0], "it has gone by the middle region");
  // Its own breadth reaches no nearer the border than ten kilometres; the three by the border are taken with it.
  assert.ok(0.3 * 111 - TAKE_KM[2] > 3 * 2);
  assert.equal(run.ground.holderAt(...kit.place(1, 1, 0, 0.47)), "Aland");
  assert.equal(run.ground.holderAt(...kit.place(1, 1, 0, -0.2)), "Borduria", "the ground beyond its way is not");
});

test("ground cut off with nobody on it falls to the enemy round it; held by a formation it stands", () => {
  const cut = (garrisoned, occupied = true) => {
    const kit = worldOf({ layout: ["AB"], legend, step: 2, wars: atWar });
    const corner = kit.place(0, 1, 0.42, 0.42);
    if (garrisoned) kit.stand("Borduria", 0, 1, { east: 0.42, north: 0.42, mode: "defend" });
    // Aland has taken a broad band across the region's north-east corner, from its north edge to its east
    // edge, and one of its formations stands on it.
    if (occupied) kit.stand("Aland", 0, 1, { east: 0.3, north: 0.3 });
    const run = kit.begin();
    run.ground.claim("Aland", kit.place(0, 1, 0.1, 0.5), kit.place(0, 1, 0.5, 0.1), 18, [kit.region(0, 1)]);
    assert.equal(run.ground.holderAt(...corner), "Borduria", "the corner beyond the band is still Borduria's");
    run.step();
    return { run, corner, kit };
  };
  const empty = cut(false);
  assert.equal(empty.run.ground.holderAt(...empty.corner), "Aland");
  assert.ok(empty.run.log.some((entry) => entry.k === "pocket" && entry.from === "Borduria" && entry.to === "Aland"));
  assert.equal(empty.run.ground.holderAt(...empty.kit.place(0, 1, -0.2, -0.2)), "Borduria", "the body of the region is no pocket");
  const held = cut(true);
  assert.equal(held.run.ground.holderAt(...held.corner), "Borduria");
  assert.equal(held.run.log.some((entry) => entry.k === "pocket"), false);
  // And what an invader took and left with nobody on it, joined to nothing of his, goes back to its holder.
  const left = cut(false, false);
  assert.equal(left.run.ground.holderAt(...left.kit.place(0, 1, 0.3, 0.3)), "Borduria");
  assert.equal(left.run.ground.holderAt(...left.corner), "Borduria");
  assert.ok(left.run.log.some((entry) => entry.k === "pocket" && entry.from === "Aland" && entry.to === "Borduria"));
});

test("sent to one place, conquering formations go abreast and arrive as a line; along a drawn line they spread evenly", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2, wars: atWar });
  const troops = [0.02, 0, -0.02].map((north) => kit.stand("Aland", 0, 0, { east: 0.3, north, mode: "conquer" }));
  const order = kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: kit.place(0, 1, -0.2) });
  const result = kit.run(14);
  const at = troops.map((troop) => result.at(troop.id));
  assert.equal(result.order(order.id).state, "done");
  // Going east, they stand north to south a breadth apart, and kept the order they set out in.
  const gaps = [kmBetween(at[0].lng, at[0].lat, at[1].lng, at[1].lat), kmBetween(at[1].lng, at[1].lat, at[2].lng, at[2].lat)];
  assert.ok(gaps.every((gap) => Math.abs(gap - 2 * TAKE_KM[2]) < 3), `${gaps}`);
  assert.ok(at[0].lat > at[1].lat && at[1].lat > at[2].lat);
  assert.ok(at.every((formation) => Math.abs(formation.lng - at[1].lng) < 0.05));
  assert.ok(Math.abs(result.order(order.id).bearing - 90) < 3, "the way they faced is kept with the order");
  // Formations told to hold along a line drawn from north to south stand evenly down it, where each already was nearest.
  const front = worldOf({ layout: ["AB"], legend, step: 2 });
  const line = [front.place(0, 0, 0.4, 0.3), front.place(0, 0, 0.4, -0.3)];
  const three = [-0.25, 0.25, 0].map((north) => front.stand("Aland", 0, 0, { north }));
  front.order({ owner: "Aland", kind: "hold", units: three.map((troop) => troop.id), path: line });
  const held = front.run(12);
  const lats = three.map((troop) => held.at(troop.id).lat);
  const [top, bottom] = [line[0][1], line[1][1]];
  assert.ok(Math.abs(lats[1] - (top + (bottom - top) / 6)) < 0.03 && Math.abs(lats[2] - (top + bottom) / 2) < 0.03 && Math.abs(lats[0] - (top + (5 * (bottom - top)) / 6)) < 0.03, `${lats}`);
  assert.ok(three.every((troop) => held.at(troop.id).mode === "defend"), "to hold is to defend");
});
