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

test("three on one: the one pressed loses more than one alone would make it, and the three pay less between them than one alone", () => {
  const one = contact();
  const three = contact({ ways: [[-1, 0], [-1, 0.25], [-1, -0.25]] });
  const lost = (result) => 100 - result.defender.strength;
  const paid = (result) => result.attackers.reduce((sum, troop) => sum + (100 - troop.strength), 0);
  assert.ok(lost(three) > lost(one) * 1.4, `pressed by three it loses ${lost(three).toFixed(2)} against ${lost(one).toFixed(2)}`);
  assert.ok(paid(three) < paid(one), `the three pay ${paid(three).toFixed(2)} between them, one alone ${paid(one).toFixed(2)}`);
  assert.ok(lost(three) < FIGHT_LOSS * Math.sqrt(3) * (1 + LUCK) + 1e-9, "and no more than the square root of three to one comes to");
});
