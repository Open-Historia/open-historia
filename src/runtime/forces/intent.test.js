// Run: node --test src/runtime/forces/intent.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { buildBriefing } from "./briefing.js";
import { CONTACT_KM, LINK_KM, TRIAL_FIDELITY } from "./constants.js";
import { offsetBy } from "./globe.js";
import { corridorKm, detourKm, intentMorning, keepToIntent, nearestOnWay, ringClosed, strays } from "./intent.js";
import { war, worldOf } from "./testKit.js";

// "make troop movements work more like in the old war engine where they can work together coherently and the path
// you tell them to take is a suggestion for the general direction but they can detour to do things along the way
// like attacking an enemy on the way or encircling them" (the owner, 2026-11-27).

const legend = { A: "Aland", B: "Borduria", C: "Cisland" };
const atWar = [war("Aland", "Borduria")];
const ERA = 2;
// Squares half a degree a side near the equator: some 55 km each way.
const NORTH = 10;
const of = (run, id) => run.troops.find((troop) => troop.id === id);
// How far north (+) or south (-) of a latitude a formation stands, in km.
const northOf = (troop, lat) => (troop.lat - lat) * 111.2;
// No id of a formation, an order or a region in what a player is told.
const noIds = (texts) => texts.every((text) => !/\b[fo]\d+\b/.test(text) && !/\b[ABC]\d+-\d+\b/.test(text));

// Four formations of Aland going east along the middle row (`shift` km north of its middle), from its own ground into
// Borduria's, by a way drawn; a Borduria formation of its own standing `off` km north of the way, in the second square.
const beside = ({ by = "player", mode = "attack", foe = { strength: 32 }, stand = true, off = 25, shift = 0, layout = ["ABBBBBBB", "ABBBBBBB", "ABBBBBBB"], foeAt = [1, 1], access = null } = {}) => {
  const kit = worldOf({ layout, legend, wars: atWar, north: NORTH, era: ERA, access });
  const m = kit.atlas.measure;
  const [sx, middle] = kit.place(1, 0);
  const sy = offsetBy(sx, middle, 0, shift, m)[1];
  const group = [0, 1, 2, 3].map((index) => {
    const [lng, lat] = offsetBy(sx, sy, 0, (index - 1.5) * 4, m);
    return kit.stand("Aland", 1, 0, { lng, lat, mode });
  });
  const near = kit.place(...foeAt);
  const [fx, fy] = offsetBy(near[0], sy, 0, off, m);
  const foes = (Array.isArray(foe) ? foe : [foe]).map((given, index) => kit.stand("Borduria", 1, 1, { lng: offsetBy(fx, fy, index * 6, 0, m)[0], lat: fy, mode: "defend", ...given }));
  if (stand) kit.order({ owner: "Borduria", by: "staff", kind: "hold", units: foes.map((troop) => troop.id), stand: true });
  const order = kit.order({ owner: "Aland", by, kind: "move", units: group.map((troop) => troop.id), via: [[kit.place(1, 2)[0], sy]], to: [kit.place(1, 6)[0], sy] });
  return { kit, group, foes, order, axis: sy };
};

test("a ring round enemy ground is closed when nearly all the ways out of it meet its enemy's ground, and open where they do not", () => {
  const ringed = worldOf({ layout: ["AAA", "ABA", "AAA"], legend, wars: atWar, step: 0.5 });
  const open = worldOf({ layout: Array.from({ length: 9 }, () => "AAABBBBBBBB"), legend, wars: atWar, step: 0.5 });
  assert.equal(ringClosed(ringed.begin(), "Aland", ringed.place(1, 1)), true);
  assert.equal(ringClosed(open.begin(), "Aland", open.place(4, 3)), false);
});

test("a staff's group turns aside on errands as a player's does, in the war; in a copy of it trying a plan, it does not", () => {
  const { kit, group } = beside({ by: "staff" });
  const run = kit.begin({ players: [] });
  let widest = 0;
  for (let day = 0; day < 22; day += 1) {
    run.step();
    for (const troop of group) widest = Math.max(widest, northOf(of(run, troop.id), beside().axis));
  }
  assert.ok(widest > CONTACT_KM[ERA], `in the war some left the way for him (${widest.toFixed(1)} km)`);
  const copy = beside({ by: "staff" }).kit.begin({ players: [], fidelity: TRIAL_FIDELITY });
  for (let day = 0; day < 8; day += 1) copy.step();
  assert.ok(copy.troops.every((troop) => !troop.detour), "in a copy, none on an errand");
});

test("a group of a player's order turns aside to destroy a weak enemy beside its way, and goes back to its way after", () => {
  const { kit, group, foes, order, axis } = beside();
  const run = kit.begin({ players: ["Aland"] });
  let widest = 0;
  // (A fight it is at grips in is seen out: two of them wear a third of a formation, standing to the last, down to
  // nothing in some four weeks, at a day's fight's cost. combat.js dayLosses)
  for (let day = 0; day < 40; day += 1) {
    run.step();
    for (const troop of group) widest = Math.max(widest, northOf(of(run, troop.id), axis));
  }
  assert.equal(of(run, foes[0].id).gone, true, "the weak formation beside the way is destroyed");
  assert.ok(widest > CONTACT_KM[ERA], `some left the way for him (${widest.toFixed(1)} km)`);
  for (const troop of group) assert.ok(Math.abs(northOf(of(run, troop.id), axis)) < 6, `and every one is back on the way (${northOf(of(run, troop.id), axis).toFixed(1)} km)`);
  const told = run.orders.find((entry) => entry.id === order.id).notes.map((entry) => entry.text);
  assert.ok(told.some((text) => text.startsWith("Pressed Borduria's formation")), `why is written on the order (${told})`);
  assert.ok(told.some((text) => text.startsWith("Destroyed Borduria's formation")), "and what came of it");
  assert.ok(noIds(told), `by names, never ids (${told})`);

  // The same order given by the story is followed to the letter: the group walks past him.
  const control = beside({ by: "story" });
  const literal = control.kit.begin({ players: ["Aland"] });
  for (let day = 0; day < 40; day += 1) literal.step();
  assert.equal(of(literal, control.foes[0].id).gone, false);
  assert.ok(of(literal, control.foes[0].id).strength >= 32, "untouched");
});

test("it leaves a strong enemy beside its way alone: the odds are not there", () => {
  const strong = [0, 1, 2].map(() => ({ strength: 100, works: 2 }));
  const { kit, group, foes, order, axis } = beside({ foe: strong });
  const run = kit.begin({ players: ["Aland"] });
  for (let day = 0; day < 15; day += 1) {
    run.step();
    for (const troop of group) assert.ok(northOf(of(run, troop.id), axis) < CONTACT_KM[ERA] - 5, "nobody turns toward them");
  }
  for (const foe of foes) assert.equal(of(run, foe.id).strength, 100);
  assert.ok(!(run.orders.find((entry) => entry.id === order.id).notes ?? []).some((entry) => entry.text.startsWith("Pressed")));
});

test("a group that is defending goes where it is sent: it chases nobody", () => {
  const { kit, group, foes, order, axis } = beside({ mode: "defend" });
  const run = kit.begin({ players: ["Aland"] });
  for (let day = 0; day < 20; day += 1) {
    run.step();
    for (const troop of group) assert.ok(Math.abs(northOf(of(run, troop.id), axis)) < 10, "nobody leaves the way");
  }
  assert.equal(of(run, foes[0].id).gone, false);
  assert.equal(run.orders.find((entry) => entry.id === order.id).notes, undefined, "and there is nothing to tell");
});

test("nobody on an errand goes farther from its way than its corridor, nor walks more than its budget, chasing one that runs", () => {
  // He is not told to stand: worn down, he breaks and falls back, north, away from the way.
  const { kit, group } = beside({ stand: false, foe: { strength: 36 }, off: 22 });
  const run = kit.begin({ players: ["Aland"] });
  const corridor = corridorKm(ERA);
  const budget = detourKm(ERA);
  let errands = 0;
  let farthest = 0;
  for (let day = 0; day < 25; day += 1) {
    run.step();
    for (const { id } of group) {
      const troop = of(run, id);
      if (!troop.detour) continue;
      errands += 1;
      const off = nearestOnWay(run.atlas.measure, troop.detour.way, troop.lng, troop.lat).km;
      farthest = Math.max(farthest, off);
      assert.ok(off <= corridor + 0.01, `within its corridor (${off.toFixed(1)} of ${corridor} km)`);
      assert.ok(troop.detour.km + troop.moved <= budget + 0.01, `within its budget (${(troop.detour.km + troop.moved).toFixed(1)} of ${budget} km)`);
    }
  }
  assert.ok(errands > 0, "there was an errand to watch");
  assert.ok(farthest > CONTACT_KM[ERA], `and it went off its way (${farthest.toFixed(1)} km)`);
});

test("it never goes after an enemy onto a third country's ground it has no leave to be on", () => {
  // The way runs along the top of Borduria, 13 km below Cisland; a weak Borduria formation stands 12 km into Cisland.
  const layout = ["ACCCCCCC", "ABBBBBBB", "ABBBBBBB"];
  const watch = (access) => {
    const { kit, group, foes, order } = beside({ layout, off: 25, shift: 15, access });
    const run = kit.begin({ players: ["Aland"] });
    assert.equal(run.holders.holder(run.atlas.regionAt(foes[0].lng, foes[0].lat)), "Cisland");
    let entered = false;
    for (let day = 0; day < 15; day += 1) {
      run.step();
      for (const { id } of group) if (run.holders.holder(of(run, id).region) === "Cisland") entered = true;
    }
    return { entered, foe: of(run, foes[0].id), notes: (run.orders.find((entry) => entry.id === order.id).notes ?? []).map((entry) => entry.text) };
  };
  const barred = watch(null);
  assert.equal(barred.entered, false, "nobody of Aland's sets foot in Cisland");
  assert.ok(barred.foe.strength >= 32, "and he is left alone there");
  assert.ok(!barred.notes.some((text) => text.startsWith("Pressed")));
  // Where Cisland lets Aland's troops onto its ground, he is gone for there like anywhere else.
  const allowed = watch((owner, host) => owner === "Aland" && host === "Cisland");
  assert.ok(allowed.notes.some((text) => text.startsWith("Pressed")), `(${allowed.notes})`);
  assert.equal(allowed.entered, true);
});

test("a group conquering past ground it has nearly surrounded closes the ring, and the pocket falls", () => {
  // Aland holds the top row and the left column. Its four formations go east through Borduria some 60 km below the
  // top row: what they take leaves a strip of Borduria's between it and the top row, shut at its west end by Aland's
  // own column and open to the east.
  const make = (by) => {
    const kit = worldOf({ layout: ["AAAAAAAAAA", "ABBBBBBBBB", "ABBBBBBBBB", "ABBBBBBBBB"], legend, wars: atWar, north: NORTH, era: ERA });
    const m = kit.atlas.measure;
    const [sx] = kit.place(1, 0);
    const y = offsetBy(sx, 9.5, 0, -60, m)[1];
    const group = [0, 1, 2, 3].map((index) => kit.stand("Aland", 1, 0, { lng: sx, lat: offsetBy(sx, y, 0, (index - 1.5) * 6, m)[1], mode: "conquer" }));
    const order = kit.order({ owner: "Aland", by, kind: "move", units: group.map((troop) => troop.id), to: [kit.place(1, 4)[0], y] });
    const run = kit.begin({ players: ["Aland"] });
    for (let day = 0; day < 22; day += 1) run.step();
    return { kit, run, order };
  };
  const shares = ({ kit, run }) => [1, 2, 3, 4].map((col) => run.ground.shareOf(kit.region(1, col), (name) => name === "Aland"));
  // (The strip itself: just below the top row, along the middle of the way.)
  const strip = ({ kit, run }) => [2, 3, 4].map((col) => run.ground.holderAt(...kit.place(1, col, 0, 0.4)));
  const intent = make("player");
  const literal = make("story");
  const closed = shares(intent);
  assert.ok(closed.every((share) => share > 0.97), `the strip is Aland's (${closed.map((share) => share.toFixed(2))})`);
  // (Ground the group's own ways shut in between them falls whatever the order: closeNarrow, taking.js. The strip
  // between it and the top row is open to the east.)
  assert.deepEqual(strip(literal), ["Borduria", "Borduria", "Borduria"], "and followed to the letter the order leaves it Borduria's");
  assert.ok(intent.run.filled.length > literal.run.filled.length, "the pocket fell for being surrounded");
  const order = intent.run.orders.find((entry) => entry.id === intent.order.id);
  assert.ok(order.notes.some((entry) => entry.text.startsWith("Closing the ring round")), `told (${order.notes.map((entry) => entry.text)})`);
  assert.equal(order.state, "done", "and the order still ends where it ends");
});

test("only a formation closing a ring may stray past its corridor, and only until the ring is sealed or its errand ends", () => {
  // The ring of the test before: Aland's group conquering east some 60 km below its top row.
  const make = () => {
    const kit = worldOf({ layout: ["AAAAAAAAAA", "ABBBBBBBBB", "ABBBBBBBBB", "ABBBBBBBBB"], legend, wars: atWar, north: NORTH, era: ERA });
    const m = kit.atlas.measure;
    const [sx] = kit.place(1, 0);
    const y = offsetBy(sx, 9.5, 0, -60, m)[1];
    const group = [0, 1, 2, 3].map((index) => kit.stand("Aland", 1, 0, { lng: sx, lat: offsetBy(sx, y, 0, (index - 1.5) * 6, m)[1], mode: "conquer" }));
    kit.order({ owner: "Aland", by: "player", kind: "move", units: group.map((troop) => troop.id), to: [kit.place(1, 4)[0], y] });
    return { kit, run: kit.begin({ players: ["Aland"] }) };
  };
  const corridor = corridorKm(ERA);
  // (Out to its corridor's edge, or past it: a place past the edge is drawn back to it, and where it then stands is a
  // hair either side of the edge. Its outer parts alone painting as it goes, taking.js PARTS, the closer that walks
  // out to it stood 4e-6 km short of it.)
  const EDGE_KM = 1e-3;
  // Followed day by day: those sent to close a ring, whether one went past its corridor on that errand (and the day it
  // was), and how each errand ended.
  const { run } = make();
  const closing = new Set();
  const done = new Set();
  let sentOn = -1;
  for (let day = 0; day < 22; day += 1) {
    run.step();
    for (const troop of run.troops) {
      if (strays(troop)) {
        closing.add(troop);
        if (sentOn < 0 && nearestOnWay(run.atlas.measure, troop.detour.way, troop.lng, troop.lat).km > corridor - EDGE_KM) sentOn = run.day;
      } else if (closing.has(troop)) done.add(troop);
    }
  }
  assert.ok(closing.size > 0, "some are sent to close the ring");
  assert.ok(sentOn >= 0, "one walks past its corridor to seal it");
  assert.equal(done.size, closing.size, "and once the ring is sealed or its errand ends, none is let stray any more");
  for (const troop of closing) assert.equal(strays(troop), false);
  // The same war again to the day one was past its corridor: any other errand that far off its way is given up the next
  // morning; the closer's own, still walking and the ring not sealed, is not.
  const { kit, run: again } = make();
  while (again.day < sentOn) again.step();
  const troop = again.troops.find((each) => strays(each) && nearestOnWay(again.atlas.measure, each.detour.way, each.lng, each.lat).km > corridor - EDGE_KM);
  assert.ok(troop);
  const ring = troop.detour;
  const far = offsetBy(troop.lng, troop.lat, 0, corridor + 15, again.atlas.measure);
  [troop.lng, troop.lat] = far;
  troop.moved = 10;
  troop.detour = { ...ring, kind: "aid", crossing: undefined };
  intentMorning(again);
  assert.equal(troop.detour, null, "an errand past its corridor is given up");
  // (Its way across still Borduria's: not sealed.)
  troop.detour = { ...ring, day: again.day, crossing: [kit.place(2, 6), kit.place(2, 7)] };
  intentMorning(again);
  assert.equal(troop.detour?.kind, "ring", "a ring still being closed is not");
});

test("its formations go to the help of one of their own that the enemy attacks", () => {
  // Three in a row across the way, 16 km apart, each to its own place east; a Borduria formation that is attacking
  // comes at the northern one.
  const make = (by) => {
    const kit = worldOf({ layout: ["ABBBBBBB", "ABBBBBBB", "ABBBBBBB"], legend, wars: atWar, north: NORTH, era: ERA });
    const m = kit.atlas.measure;
    const [sx, sy] = kit.place(1, 0);
    const group = [1, 0, -1].map((row) => {
      const [lng, lat] = offsetBy(sx, sy, 10, row * 16, m);
      return kit.stand("Aland", 1, 0, { lng, lat, mode: "attack" });
    });
    const slots = Object.fromEntries(group.map((troop) => [troop.id, [kit.place(1, 5)[0], troop.lat]]));
    kit.order({ owner: "Aland", by, kind: "move", units: group.map((troop) => troop.id), slots });
    const [ax, ay] = offsetBy(group[0].lng, group[0].lat, 4, 11, m);
    const attacker = kit.stand("Borduria", 1, 0, { lng: ax, lat: ay, mode: "attack", kind: "armor" });
    const run = kit.begin({ players: ["Aland"] });
    let came = Infinity;
    for (let day = 0; day < 6; day += 1) {
      run.step();
      const enemy = of(run, attacker.id);
      const middle = of(run, group[1].id);
      if (!enemy.gone) came = Math.min(came, Math.hypot((middle.lng - enemy.lng) * 109.6, (middle.lat - enemy.lat) * 111.2));
    }
    return { run, came, order: run.orders.find((entry) => entry.owner === "Aland") };
  };
  const helped = make("player");
  const alone = make("story");
  assert.ok(helped.came <= CONTACT_KM[ERA] + 1, `the one beside it comes up to the attacker (${helped.came.toFixed(1)} km)`);
  assert.ok(alone.came > CONTACT_KM[ERA] + 3, `followed to the letter it walks on by (${alone.came.toFixed(1)} km)`);
  assert.ok(helped.order.notes.some((entry) => entry.text.startsWith("Went to the aid of")), "told");
});

// (Over several wars' chances: waiting by how far ahead it stood in the morning, the armour went its whole day up to
// most of a link ahead and the day's march took it past the link, and on the old seed's chances it happened not to.
// intent.js holdTogether)
test("the group keeps its front: the fast do not run on ahead of the slow beside them", () => {
  // Armour and infantry by turns across the way, sent east abreast through Borduria's empty ground.
  const make = (by, seed) => {
    const kit = worldOf({ layout: ["ABBBBBBBBBBBBBB", "ABBBBBBBBBBBBBB", "ABBBBBBBBBBBBBB"], legend, wars: atWar, north: NORTH, era: ERA, seed });
    const m = kit.atlas.measure;
    const [sx, sy] = kit.place(1, 0);
    const group = [0, 1, 2, 3].map((index) => {
      const [lng, lat] = offsetBy(sx, sy, 10, (1.5 - index) * 14, m);
      return kit.stand("Aland", 1, 0, { lng, lat, mode: "conquer", kind: index % 2 === 0 ? "armor" : "infantry" });
    });
    kit.order({ owner: "Aland", by, kind: "move", units: group.map((troop) => troop.id), to: kit.place(1, 14) });
    const run = kit.begin({ players: ["Aland"] });
    // How far the first is ahead of the line as its slower part stands: the second from the back of four (one of
    // them may lag without the rest waiting for it, intent.js COHERE_BEHIND).
    let ahead = 0;
    for (let day = 0; day < 10; day += 1) {
      run.step();
      const easts = group.map(({ id }) => of(run, id).lng * 109.6).sort((one, other) => one - other);
      ahead = Math.max(ahead, easts[3] - easts[1]);
    }
    return ahead;
  };
  for (const seed of ["test", "one", "two", "three", "a", "b"]) {
    const together = make("player", seed);
    const apart = make("story", seed);
    // (Within a link of it, as a line is linked: lines.js.)
    assert.ok(together < LINK_KM[ERA], `${seed}: the line holds (the first ${together.toFixed(1)} km ahead; ${apart.toFixed(1)} followed to the letter)`);
    assert.ok(apart > LINK_KM[ERA] && apart > together + 25, `${seed}: followed to the letter the armour runs on (${apart.toFixed(1)} km ahead)`);
  }
});

test("why they turned aside is kept with the order from turn to turn, and a general is told it", () => {
  const { kit, group } = beside();
  const army = kit.army({ owner: "Aland", name: "First Army", general: "Gen. Varga", units: group.map((troop) => troop.id) });
  const result = kit.run(6, { players: ["Aland"] });
  const order = result.forces.orders.find((entry) => entry.owner === "Aland");
  assert.ok(order.notes.some((entry) => entry.date && entry.text.startsWith("Pressed Borduria's formation")), "the saved order keeps them");
  const input = kit.input();
  const briefing = buildBriefing({ atlas: kit.atlas, cities: [], era: ERA, forces: result.forces, wars: kit.wars, army, date: "d6", controllerOf: input.controllerOf, sovereignOf: input.sovereignOf, groupOf: input.groupOf, isGroup: input.isGroup, kinOf: input.kinOf });
  assert.match(briefing.text, /- Standing: .* On the way: Pressed Borduria's formation/);
});

test("the same world, orders and seed give the same days", () => {
  const once = () => {
    const { kit } = beside({ stand: false, foe: { strength: 36 }, off: 22 });
    const run = kit.begin({ players: ["Aland"] });
    for (let day = 0; day < 18; day += 1) run.step();
    const result = run.result();
    return JSON.stringify([result.forces, result.log, result.battles]);
  };
  assert.equal(once(), once());
});

test("an errand's place drawn back to the edge of its room is never left over the water", () => {
  // A coast running north and south: land to the west, the sea to the east. An errand along the coast, sent out to sea.
  const kit = worldOf({ layout: ["AA~~~~", "AA~~~~", "AA~~~~"], legend: { A: "Aland" }, step: 0.5 });
  const formation = kit.stand("Aland", 1, 1, { east: 0.3 });
  const run = kit.begin();
  const troop = run.troops[0];
  const way = [[troop.lng, troop.lat + 1], [troop.lng, troop.lat - 1]];
  troop.detour = { order: "o1", day: 0, km: 0, way, passing: {} };
  troop.task = { kind: "go", goal: kit.place(1, 5), region: -1, regions: null, prey: null, forced: false, trespass: false };
  keepToIntent(run);
  const [lng, lat] = troop.task.goal;
  assert.ok(run.atlas.regionAt(lng, lat) >= 0, `the place it is held to is on land (${lng.toFixed(3)}, ${lat.toFixed(3)}) for ${formation.id}`);
});
