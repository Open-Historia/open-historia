// Run: node --test src/runtime/forces/combat.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ATTACK_COST, FIGHT_LOSS, LUCK, ODDS_MOST } from "./constants.js";
import { dayLosses } from "./combat.js";
import { offsetBy } from "./globe.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];
const of = (run, formation) => run.troops.find((troop) => troop.id === formation.id);

// A defender of Borduria standing its ground in the open (no works yet) in the middle of its square, and attackers of
// Aland already in contact with it, `km` off it in the ways given (degrees clockwise from north, as east and north
// shares), all attacking it. One day fought: what each lost.
const contact = ({ ways = [[-1, 0]], km = 10, mode = "defend", days = 1, kind = "infantry" } = {}) => {
  const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar });
  const [lng, lat] = world.place(0, 1);
  const defender = world.stand("Borduria", 0, 1, { mode });
  world.order({ owner: "Borduria", kind: "hold", units: [defender.id], stand: true });
  const attackers = ways.map(([east, north]) => {
    const length = Math.sqrt(east * east + north * north);
    const [x, y] = offsetBy(lng, lat, (east / length) * km, (north / length) * km, world.atlas.measure);
    return world.stand("Aland", 0, 1, { lng: x, lat: y, mode: "attack", kind });
  });
  world.order({ owner: "Aland", kind: "attack", units: attackers.map((troop) => troop.id), regions: [world.id(0, 1)] });
  const run = world.begin();
  for (let day = 0; day < days; day += 1) run.step();
  return { run, defender: of(run, defender), attackers: attackers.map((troop) => of(run, troop)) };
};

test("a day's fight goes by the square root of the odds: the one pressed by them, those pressing it half again the other way", () => {
  const even = dayLosses(1);
  assert.equal(even.hurt, FIGHT_LOSS);
  assert.equal(even.cost, FIGHT_LOSS * ATTACK_COST);
  const three = dayLosses(3);
  assert.ok(Math.abs(three.hurt - FIGHT_LOSS * Math.sqrt(3)) < 1e-9);
  assert.ok(Math.abs(three.cost - FIGHT_LOSS * ATTACK_COST / Math.sqrt(3)) < 1e-9);
  // Past the odds that tell, more tells nothing.
  assert.equal(dayLosses(ODDS_MOST * 4).hurt, dayLosses(ODDS_MOST).hurt);
  assert.equal(dayLosses(1 / (ODDS_MOST * 4)).cost, dayLosses(1 / ODDS_MOST).cost);
});

test("one against one standing its ground: a few points a day, not the old engine's three to five times", () => {
  const { defender, attackers } = contact();
  const lostByDefender = 100 - defender.strength;
  const lostByAttacker = 100 - attackers[0].strength;
  // (A defender standing its ground with the defender's edge, no works: odds of 1 to 1.25 against it.)
  const { hurt, cost } = dayLosses(1 / 1.25);
  assert.ok(Math.abs(lostByDefender - hurt) <= hurt * LUCK + 1e-9, `the defender loses ${lostByDefender.toFixed(2)} (about ${hurt.toFixed(2)})`);
  assert.ok(Math.abs(lostByAttacker - cost) <= cost * LUCK + 1e-9, `the attacker loses ${lostByAttacker.toFixed(2)} (about ${cost.toFixed(2)})`);
  assert.ok(lostByDefender < 2.5 && lostByAttacker < 4, "a day costs a few points, not the 2 and 4 of before at evens behind field works, nor more");
});

// A defender dug in (field works) fought from the west for a day, its front so set; the next day a second attacker
// joins from where it is told (east and north shares of a way from the defender, `km` off). What the defender lost on
// the second day.
const turned = ([east, north], km = 10) => {
  const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar });
  const [lng, lat] = world.place(0, 1);
  const defender = world.stand("Borduria", 0, 1, { mode: "defend", works: 2 });
  world.order({ owner: "Borduria", kind: "hold", units: [defender.id], stand: true });
  const [ax, ay] = offsetBy(lng, lat, -10, 0, world.atlas.measure);
  const first = world.stand("Aland", 0, 1, { lng: ax, lat: ay, mode: "attack" });
  world.order({ owner: "Aland", kind: "attack", units: [first.id], regions: [world.id(0, 1)] });
  const run = world.begin();
  run.step();
  const length = Math.sqrt(east * east + north * north);
  const [bx, by] = offsetBy(lng, lat, (east / length) * km, (north / length) * km, world.atlas.measure);
  const second = run.raise({ owner: "Aland", kind: "infantry", strength: 100, stock: 10, lng: bx, lat: by, mode: "attack" });
  run.give({ owner: "Aland", kind: "attack", units: [second.id], regions: [world.id(0, 1)] });
  const before = of(run, defender).strength;
  run.step();
  const after = of(run, defender);
  return { lost: before - after.strength, front: after.front, second: of(run, second) };
};

test("flank and rear: a formation faces the enemy it fights, and one that comes round it later strikes its side or its rear", () => {
  const front = turned([-1, 0.3]);
  // (Beside it is past a right angle off its front: straight north of a formation facing west is still its front.)
  const side = turned([0.45, 1]);
  const rear = turned([1, 0]);
  // Its front is the way its first enemy came from, kept into the second day.
  assert.ok(front.front[0] < -0.9, `it faces west (${front.front.map((value) => value.toFixed(2))})`);
  // (Behind field works, against two at its front the odds are 1 to 1; with the second beside it, 1.6 to 1; behind it,
  // 2 to 1: by their square roots, a quarter and two fifths more lost.)
  assert.ok(side.lost > front.lost * 1.15, `struck in the flank it loses more (${side.lost.toFixed(2)} against ${front.lost.toFixed(2)})`);
  assert.ok(rear.lost > side.lost * 1.05, `and from behind more still (${rear.lost.toFixed(2)} against ${side.lost.toFixed(2)})`);
});

test("flank and rear: works count only against a blow at the front, and a side or rear blow cuts what the formation stands with", async () => {
  const { sideOf, defenceOf } = await import("./combat.js");
  const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar });
  const run = world.begin();
  const measure = world.atlas.measure;
  const [lng, lat] = world.place(0, 1);
  const troop = { lng, lat, front: [-1, 0], toughness: 1, kind: "infantry", stock: 10, works: 2, lineLevel: 0, mode: "defend", region: world.region(0, 1) };
  const at = (east, north) => {
    const [x, y] = offsetBy(lng, lat, east, north, measure);
    return { lng: x, lat: y };
  };
  assert.equal(sideOf(troop, at(-10, 0).lng, at(-10, 0).lat, measure), 1);
  assert.equal(sideOf(troop, at(-5, 9).lng, at(-5, 9).lat, measure), 1, "60 degrees off its front is still its front");
  assert.equal(sideOf(troop, at(0, 10).lng, at(0, 10).lat, measure), 1, "and so, just, is straight beside it");
  assert.equal(sideOf(troop, at(4, 10).lng, at(4, 10).lat, measure), 0.75);
  assert.equal(sideOf(troop, at(10, 0).lng, at(10, 0).lat, measure), 0.55);
  const fromFront = defenceOf(run, troop, true, at(-10, 0));
  const fromRear = defenceOf(run, troop, true, at(10, 0));
  // In front: the defender's edge and its works (field works, level 2). Behind: the edge alone, and the rear's share.
  assert.ok(Math.abs(fromFront - 1.25 * 1.6) < 1e-9);
  assert.ok(Math.abs(fromRear - 1.25 * 0.55) < 1e-9);
  // With no front (not yet in a fight) nothing is turned.
  assert.equal(defenceOf(run, { ...troop, front: null }, true, at(10, 0)), fromFront);
});

test("three on one: the one pressed loses more than one alone would make it, and the three pay less between them than one alone", () => {
  const one = contact();
  const three = contact({ ways: [[-1, 0], [-1, 0.25], [-1, -0.25]] });
  const lost = (result) => 100 - result.defender.strength;
  const paid = (result) => result.attackers.reduce((sum, troop) => sum + (100 - troop.strength), 0);
  assert.ok(lost(three) > lost(one) * 1.4, `pressed by three it loses ${lost(three).toFixed(2)} against ${lost(one).toFixed(2)}`);
  assert.ok(paid(three) < paid(one), `the three pay ${paid(three).toFixed(2)} between them, one alone ${paid(one).toFixed(2)}`);
  assert.ok(lost(three) < FIGHT_LOSS * Math.sqrt(3) * (1 + LUCK) + 1e-9, "and no more than the square root of three to one comes to");
});
