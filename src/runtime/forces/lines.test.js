// Run: node --test src/runtime/forces/lines.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { CONTACT_KM, LINE_GAP, LINK_KM, SEEK_KM, TAKE_KM } from "./constants.js";
import { kmBetween, localKm, localKmAround } from "./globe.js";
import { createGround } from "./ground.js";
import { hullOf, linksAmong } from "./lines.js";
import { PARTS } from "./taking.js";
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
    // (The line where its two stand as the run ends: a line slides a little toward the fighting along it, front.js.)
    const now = holders.map((holder) => troopOf(run, holder));
    return { run, here: troopOf(run, attacker), holders: now, line: Math.min(...now.map((holder) => holder.lng)) };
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

test("conquering troops paint the ground they walk over, each by itself: two far apart leave the ground between them", () => {
  // "make it draw it dynamically like it did before" (the owner, 2026-11-15): what is taken is what the troops'
  // ways went over. Two that go forward abreast within a line's reach of each other (LINK_KM) are a line, and the
  // ground between them is theirs as the line goes forward ("the US's taken ground in Mexico comes out as separate
  // long fingers", the owner, 2026-11-28: taking.js sweepLines); two farther apart than that are two columns, and
  // the ground between them, broader than a neck bridges, is the enemy's.
  const two = (apart) => {
    const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
    const north = apart / 2 / 222.4;
    const troops = [north, -north].map((off) => kit.stand("Aland", 0, 0, { east: 0.45, north: off, mode: "conquer" }));
    troops.forEach((troop, index) => kit.order({ owner: "Aland", kind: "move", units: [troop.id], to: kit.place(0, 1, 0.2, index === 0 ? north : -north) }));
    const run = kit.begin();
    steps(run, 4);
    return { kit, run, troops, here: troopOf(run, troops[0]), middle: kit.place(0, 1)[1] };
  };
  const line = two(40);
  assert.ok(LINE_GAP * TAKE_KM[2] < 40 && 40 < LINK_KM[2]);
  assert.equal(line.run.ground.holderAt(line.here.lng - 0.15, line.middle), "Aland", "the ground between two of a line is theirs");
  const { kit, run, here, middle } = two(80);
  assert.ok(80 > LINK_KM[2]);
  assert.equal(run.ground.holderAt(here.lng - 0.15, here.lat), "Aland", "the ground its way went over is its own");
  assert.equal(run.ground.holderAt(here.lng - 0.15, middle), "Borduria", "the ground between two columns is not");
  // What each part of a formation walked over is its own: a body of men, not one stamp. Its ground is painted along
  // its way, from where it set out to where it is, a column as broad as its parts go abreast.
  const start = kit.place(0, 0, 0.45, 40 / 2 / 222.4)[0];
  for (let lng = start + 0.1; lng < here.lng - 0.05; lng += 0.1) assert.equal(run.ground.holderAt(lng, here.lat), "Aland", `along its way at ${lng.toFixed(2)}`);
  assert.ok(PARTS >= 2);
  // Each evening what the day changed is kept for the map to play (ground.js days): the four days the troops went.
  const days = run.result().forces.days;
  assert.equal(days.d.length, 4);
  assert.ok(days.d.some((day) => day[kit.id(0, 1)]?.h?.length > 0), "the days it painted the region are kept");
  // Kept by the world and read again, it is the same ground.
  kit.forces = run.result().forces;
  assert.equal(kit.begin().ground.holderAt(here.lng - 0.15, here.lat), "Aland");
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
  assert.deepEqual(quiet.run.result().forces.tree.regions, {});
  // Attacking, and under no order, it goes for the enemy within reach and fights him. No ground changes hands.
  const fight = meet("attack");
  assert.ok(34 < SEEK_KM[2]);
  assert.ok(fight.defender.strength < 100 && fight.troop.strength < 100);
  assert.deepEqual(fight.run.result().forces.tree.regions, {});
  assert.equal(fight.run.flips.length, 0);
});

test("a column takes the strip it walks and no more; the ground it went by is the enemy's until it is cut off", () => {
  // Aland in the north, Borduria south of it. A formation goes east through Borduria, 22 km south of the border.
  const kit = worldOf({ layout: ["AAA", "BBB"], legend, step: 1, wars: atWar });
  const troop = kit.stand("Aland", 1, 0, { north: 0.3, mode: "conquer" });
  kit.order({ owner: "Aland", kind: "move", units: [troop.id], to: kit.place(1, 2, 0, 0.3) });
  const run = kit.begin();
  steps(run, 9);
  const here = troopOf(run, troop);
  assert.ok(here.lng > kit.place(1, 1, 0.3)[0], "it has gone by the middle region");
  // (Its way crosses each border where that suits its course: somewhere near the line it set out along.)
  assert.ok([0.2, 0.25, 0.3, 0.35, 0.4].some((north) => run.ground.holderAt(...kit.place(1, 1, 0, north)) === "Aland"), "its way is its own");
  // Alone it paints half the breadth a line does, and nobody walked the ground between its way and the border:
  // that is still open to the rest of Borduria's ground behind it, so it is no pocket.
  assert.ok(0.2 * 111 > 1.3 * TAKE_KM[2] * 0.5 + 3);
  assert.equal(run.ground.holderAt(...kit.place(1, 1, 0, 0.47)), "Borduria", "the strip between it and the border is not its own");
  assert.equal(run.ground.holderAt(...kit.place(1, 1, 0, -0.2)), "Borduria", "nor the ground beyond its way");
});

test("ground cut off with nobody on it falls to the enemy round it; held by a formation it stands", () => {
  const cut = (garrisoned, occupied = true) => {
    const kit = worldOf({ layout: ["AB"], legend, step: 2, wars: atWar });
    const corner = kit.place(0, 1, 0.42, 0.42);
    if (garrisoned) kit.stand("Borduria", 0, 1, { east: 0.42, north: 0.42, mode: "defend" });
    // Aland has taken a broad band across the region's north-east corner, from its north edge to its east
    // edge, and one of its formations stands on it.
    if (occupied) kit.stand("Aland", 0, 1, { east: 0.3, north: 0.3, mode: "conquer" });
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
  // "why is it using circles like that at all" (the owner, 2026-11-15): what fell is the ground the ring closed round,
  // leaf by leaf, and no shape is made up for it. The evening keeps those leaves marked as fallen in a pocket (the map
  // closes them in: forcesFilling.js), the band's and its formation's as painted.
  assert.deepEqual(empty.run.filled.map((pocket) => [pocket.from, pocket.to]), [["Borduria", "Aland"]]);
  const day = empty.run.result().forces.days.d[0][empty.kit.id(0, 1)];
  assert.ok(day.f?.some((flag, at) => at % 2 === 0 && flag === 1), "the leaves that fell are marked so");
  assert.ok(day.f?.some((flag, at) => at % 2 === 0 && flag === 0), "and those painted are not");
  assert.deepEqual([...new Set(empty.run.result().forces.days.names)].filter(Boolean).sort(), ["Aland", "Borduria"]);
  // Between the strokes it reaches as far as the corner did; it never reaches past the band into the body.
  assert.equal(empty.run.ground.holderAt(...empty.kit.place(0, 1, 0.47, 0.47)), "Aland");
  assert.equal(empty.run.ground.holderAt(...empty.kit.place(0, 1, 0.05, 0.05)), "Borduria");
  // And read back from the world it is the same.
  const again = createGround(empty.kit.atlas, empty.run.holders, empty.run.ground.write());
  for (const place of [empty.corner, empty.kit.place(0, 1, 0.47, 0.47), empty.kit.place(0, 1, -0.2, -0.2)]) assert.equal(again.holderAt(...place), empty.run.ground.holderAt(...place));
  const held = cut(true);
  assert.equal(held.run.ground.holderAt(...held.corner), "Borduria");
  assert.equal(held.run.log.some((entry) => entry.k === "pocket"), false);
  // And what an invader took and left with nobody on it, joined to nothing of his, goes back to its holder.
  const left = cut(false, false);
  assert.equal(left.run.ground.holderAt(...left.kit.place(0, 1, 0.3, 0.3)), "Borduria");
  assert.equal(left.run.ground.holderAt(...left.corner), "Borduria");
  assert.ok(left.run.log.some((entry) => entry.k === "pocket" && entry.from === "Aland" && entry.to === "Borduria"));
});

test("ground surrounded by conquering troops, with nobody of the enemy's in it, fills in at once: regions and all, and the map is told", () => {
  // "make it so if you surround an area and there are no enemy troops in it it just fills it in with a nice
  // animation in conqour mode" (the owner, 2026-11-15). Borduria's middle region, with Aland's ground all round
  // it: Aland's land to the west, ground Aland has taken of the regions north, east and south of it.
  const legend3 = { A: "Aland", B: "Borduria", C: "Cisland" };
  const ring = (mode, guarded = false) => {
    const kit = worldOf({ layout: ["BBB", "ABB", "BBB"], legend: legend3, wars: atWar });
    // Borduria's seat is far off, in the north-east: the middle region is no part of it.
    const cities = [{ name: "Brod", lng: kit.place(0, 2)[0], lat: kit.place(0, 2)[1], population: 500000, capital: true }];
    for (const [row, col] of [[0, 0], [0, 1], [2, 0], [2, 1], [1, 2]]) kit.stand("Aland", row, col, { mode });
    if (guarded) kit.stand("Borduria", 1, 1, { mode: "defend" });
    const run = kit.begin({ cities });
    // What lies round the middle region on the north, the east and the south is Aland's, taken.
    for (const [row, col] of [[0, 0], [0, 1], [0, 2], [2, 0], [2, 1], [2, 2], [1, 2]]) {
      const [lng, lat] = kit.place(row, col);
      if (row === 0 && col === 2) continue;
      run.ground.claim("Aland", [lng, lat], [lng, lat], 200, [kit.region(row, col)]);
    }
    run.step();
    return { kit, run };
  };
  const closed = ring("conquer");
  assert.equal(closed.run.holders.holder(closed.kit.region(1, 1)), "Aland", "the region surrounded is Aland's that day");
  const filled = closed.run.result().forces.filled;
  assert.ok(filled.some((entry) => entry.regions.includes(closed.kit.id(1, 1)) && entry.whole.includes(closed.kit.id(1, 1)) && entry.from === "Borduria" && entry.to === "Aland"), JSON.stringify(filled));
  assert.equal(closed.run.holders.holder(closed.kit.region(0, 2)), "Borduria", "its seat is no pocket: the country is fought for region by region");
  // With a formation of Borduria's in it, it is a pocket to be fought for: it stands.
  assert.equal(ring("conquer", true).run.holders.holder(closed.kit.region(1, 1)), "Borduria");
  // A ring of troops standing at ease takes nothing.
  assert.equal(ring("ease").run.holders.holder(closed.kit.region(1, 1)), "Borduria");
});

test("sent to one place, conquering formations go abreast and arrive as a line, each at its own place in it; along a drawn line they spread down it", () => {
  // "make sure all troops move independantly and dynamically" (the owner, 2026-11-15): each has its own place, a
  // little off the even one, and its own pace, so none goes in step with another.
  const kit = worldOf({ layout: ["AB"], legend, step: 2, wars: atWar });
  const troops = [0.02, 0, -0.02].map((north) => kit.stand("Aland", 0, 0, { east: 0.3, north, mode: "conquer" }));
  const order = kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: kit.place(0, 1, -0.2) });
  const result = kit.run(14);
  const at = troops.map((troop) => result.at(troop.id));
  assert.equal(result.order(order.id).state, "done");
  // Going east, they stand north to south about a line's spacing apart, never on one another, and kept the order
  // they set out in.
  const gap = LINE_GAP * TAKE_KM[2];
  const gaps = [kmBetween(at[0].lng, at[0].lat, at[1].lng, at[1].lat), kmBetween(at[1].lng, at[1].lat, at[2].lng, at[2].lat)];
  assert.ok(gaps.every((km) => km > 0.35 * gap && km < 1.7 * gap), `${gaps}`);
  assert.ok(gaps[0] !== gaps[1], "and not as if by a ruler");
  assert.ok(at[0].lat > at[1].lat && at[1].lat > at[2].lat);
  assert.ok(at.every((formation) => kmBetween(formation.lng, formation.lat, at[1].lng, formation.lat) < gap), "abreast, give or take");
  assert.ok(Math.abs(result.order(order.id).bearing - 90) < 3, "the way they faced is kept with the order");
  // Formations told to hold along a line drawn from north to south stand down it, in the order they already
  // stood, each near its share of it.
  const front = worldOf({ layout: ["AB"], legend, step: 2 });
  const line = [front.place(0, 0, 0.4, 0.3), front.place(0, 0, 0.4, -0.3)];
  const three = [-0.25, 0.25, 0].map((north) => front.stand("Aland", 0, 0, { north }));
  front.order({ owner: "Aland", kind: "hold", units: three.map((troop) => troop.id), path: line });
  const held = front.run(12);
  const lats = three.map((troop) => held.at(troop.id).lat);
  const [top, bottom] = [line[0][1], line[1][1]];
  const share = (bottom - top) / 3;
  assert.ok(lats[1] > lats[2] && lats[2] > lats[0], `${lats}`);
  assert.ok(Math.abs(lats[1] - (top + share / 2)) < 0.45 * Math.abs(share) && Math.abs(lats[2] - (top + bottom) / 2) < 0.45 * Math.abs(share) && Math.abs(lats[0] - (bottom - share / 2)) < 0.45 * Math.abs(share), `${lats}`);
  assert.ok(three.every((troop) => held.at(troop.id).mode === "defend"), "to hold is to defend");
});

test("a base's hundreds of formations make the lines of a grid, each with its neighbours, measured on one patch", () => {
  // localKmAround is localKm, to the last digit.
  for (const [lng, lat] of [[20.5, 51.5], [-179.9, 64], [37.6, 55.75]]) {
    const from = localKmAround(lng, lat);
    for (const [x, y] of [[20.9, 51.2], [179.95, 64.3], [37.2, 56.1]]) assert.deepEqual(from(x, y), localKm(x, y, lng, lat));
  }
  // A block of twenty by twenty, some five kilometres apart: each links to those beside it, across and corner to
  // corner (whose circle the other two corners only touch), and to none farther: all within reach, none between.
  const places = [];
  for (let row = 0; row < 20; row += 1) for (let column = 0; column < 20; column += 1) places.push({ lng: 30 + column * 0.075, lat: 50 + row * 0.045, at: places.length, row, column, owner: "Aland" });
  const links = linksAmong(places, { reach: 90, linked: () => true });
  assert.equal(links.length, 2 * 20 * 19 + 2 * 19 * 19);
  assert.ok(links.every((link) => Math.abs(link.a.row - link.b.row) <= 1 && Math.abs(link.a.column - link.b.column) <= 1));
  assert.ok(links.every((link) => link.km > 4 && link.km < 7.5), "measured along the globe");
});
