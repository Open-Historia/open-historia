// Run: node --test src/runtime/forces/conditions.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { attackOf, defenceOf } from "./combat.js";
import { groundOf, guardLeft, legsLeft, paceOfType, punchLeft, tireDay } from "./conditions.js";
import { ADVANCE_KM, GROUND_DEFENCE_MOST, MARCH_KM, STILL_EDGE, TIRED_ADVANCE, TIRED_ATTACK, TIRED_DEFEND, TIRED_MARCH, TIRED_REST, TIRED_REST_CUT, TIRED_REST_DUG } from "./constants.js";
import { kmBetween, offsetBy } from "./globe.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];
const of = (run, formation) => run.troops.find((troop) => troop.id === formation.id);
const TYPES = [
  { id: "plain", name: "Plain", pathfindingSpeed: 1 },
  { id: "hills", name: "Hills", pathfindingSpeed: 0.5 },
  { id: "mountains", name: "Mountains", pathfindingSpeed: 0.1 },
  { id: "road", name: "Road", pathfindingSpeed: 3 },
  { id: "glacier", name: "Glacier", pathfindingSpeed: 1, passable: false },
];

test("terrain everywhere: a region's type sets its going and its worth to a defender, as the old engine read it", () => {
  assert.equal(paceOfType(TYPES[0]), 1);
  assert.equal(paceOfType(TYPES[1]), 0.5);
  assert.equal(paceOfType(TYPES[2]), 0.2, "held to the slowest a front can live with");
  assert.equal(paceOfType(TYPES[3]), 2, "and the fastest");
  assert.equal(paceOfType(TYPES[4]), 0, "and not entered at all");
  const world = worldOf({ layout: ["ABBBB"], legend });
  ["plain", "hills", "mountains", "glacier"].forEach((type, col) => (world.atlas.regions[world.region(0, col + 1)].typeId = type));
  const ground = groundOf(world.atlas, { levels: new Float64Array(world.atlas.regions.length), types: TYPES });
  const at = (col) => world.region(0, col);
  assert.equal(ground.pace[at(0)], 1, "a region of no type is ordinary ground");
  assert.equal(ground.defence[at(1)], 1);
  assert.equal(ground.pace[at(2)], 0.5);
  assert.equal(ground.defence[at(2)], 1 + 0.5 * 1.25);
  assert.equal(ground.defence[at(3)], GROUND_DEFENCE_MOST, "the slowest ground is worth twice as much, and no more");
  assert.equal(ground.barred[at(4)], 1);
  // The scenario's hard ground over it slows it the more, and adds to it, to the same most.
  const levels = new Float64Array(world.atlas.regions.length);
  levels[at(2)] = 4;
  levels[at(3)] = 9;
  const hard = groundOf(world.atlas, { levels, types: TYPES });
  assert.ok(Math.abs(hard.pace[at(2)] - 0.5 / 1.6) < 1e-12);
  assert.ok(Math.abs(hard.defence[at(2)] - 1.625 * 1.2) < 1e-12);
  assert.equal(hard.defence[at(3)], GROUND_DEFENCE_MOST);
});

test("terrain everywhere: with no terrain areas at all (the scenario's terrain switch off) hills slow a march and help a defender", () => {
  const march = (type) => {
    // (Before the railway: on foot.)
    const world = worldOf({ layout: ["AAA"], legend, step: 1, era: 0 });
    world.atlas.regions[world.region(0, 1)].typeId = type;
    const troop = world.stand("Aland", 0, 1, { east: -0.4 });
    world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 1, 0.45) });
    const run = world.begin({ regionTypes: TYPES });
    const from = [of(run, troop).lng, of(run, troop).lat];
    run.step();
    return kmBetween(from[0], from[1], of(run, troop).lng, of(run, troop).lat);
  };
  const plain = march("plain");
  const hills = march("hills");
  assert.ok(plain > MARCH_KM.infantry[0] * 0.8, `a day's march on the plain (${plain.toFixed(1)} km)`);
  assert.ok(Math.abs(hills / plain - 0.5) < 0.1, `half that in the hills (${hills.toFixed(1)} km)`);
  // And ground no unit enters is gone round, never into.
  const world = worldOf({ layout: ["AAA", "AAA"], legend, step: 1 });
  world.atlas.regions[world.region(0, 1)].typeId = "glacier";
  const troop = world.stand("Aland", 0, 0);
  world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 2) });
  const run = world.begin({ regionTypes: TYPES });
  for (let day = 0; day < 12; day += 1) {
    run.step();
    assert.notEqual(of(run, troop).region, world.region(0, 1), `day ${day}: never on the glacier`);
  }
  assert.ok(kmBetween(of(run, troop).lng, of(run, troop).lat, ...world.place(0, 2)) < 3, "and got there round it");
  // A defender standing in the hills is the harder to hurt.
  const hilly = worldOf({ layout: ["AB"], legend, wars: atWar });
  hilly.atlas.regions[hilly.region(0, 1)].typeId = "hills";
  const base = { toughness: 1, kind: "infantry", stock: 10, works: 0, lineLevel: 0, mode: "defend", front: null };
  const inHills = defenceOf(hilly.begin({ regionTypes: TYPES }), { ...base, region: hilly.region(0, 1) }, true);
  const onPlain = defenceOf(hilly.begin({ regionTypes: TYPES }), { ...base, region: hilly.region(0, 0) }, true);
  assert.ok(Math.abs(inHills / onPlain - 1.625) < 1e-9);
});

test("STILL_EDGE: one that did not advance yesterday, made no attack and went nowhere, stands the stronger today", () => {
  const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar });
  const [lng, lat] = world.place(0, 1);
  const defender = world.stand("Borduria", 0, 1, { mode: "defend" });
  world.order({ owner: "Borduria", kind: "hold", units: [defender.id], stand: true });
  const [x, y] = offsetBy(lng, lat, -10, 0, world.atlas.measure);
  const attacker = world.stand("Aland", 0, 1, { lng: x, lat: y, mode: "attack" });
  world.order({ owner: "Aland", kind: "attack", units: [attacker.id], regions: [world.id(0, 1)] });
  const run = world.begin();
  run.step();
  assert.equal(of(run, defender).rested, true, "the defender only stood and fought");
  assert.equal(of(run, attacker).rested, false, "the attacker pressed its attack");
  // What the edge comes to: the odds against it are less by it, what the attacker brings (as it was in the morning)
  // against what it stood with.
  const morning = { attacker: { ...of(run, attacker) }, defender: { ...of(run, defender) } };
  run.step();
  const brings = attackOf(morning.attacker);
  const stands = (morning.defender.strength / 100) * defenceOf(run, morning.defender, true, morning.attacker);
  assert.ok(Math.abs(of(run, defender).odds - brings / (stands * (1 + STILL_EDGE))) < 1e-9, `odds ${of(run, defender).odds.toFixed(3)} against ${(brings / (stands * (1 + STILL_EDGE))).toFixed(3)}`);
});

test("tiredness: marching, attacking and defending tire a formation each its own amount, and rest freshens it, the faster dug in and the slower short of supply", () => {
  const day = (given, advancing = false) => {
    const troop = { kind: "infantry", tired: 0.5, fought: false, pressed: 0, moved: 0, forced: false, feed: 1, stock: 10, works: 0, ...given };
    tireDay(troop, 2, advancing);
    return Math.round((troop.tired - 0.5) * 1e6) / 1e6;
  };
  const full = MARCH_KM.infantry[2];
  assert.equal(day({ moved: full }), TIRED_MARCH, "a full day's march on the road");
  assert.equal(day({ moved: full / 2 }), TIRED_MARCH / 2, "half of one");
  assert.equal(day({ moved: full * 5 }), TIRED_MARCH, "by rail no more than a day's march on foot");
  assert.equal(day({ moved: ADVANCE_KM.infantry[2] }, true), TIRED_ADVANCE, "a full day's advance with the enemy about");
  assert.equal(day({ moved: ADVANCE_KM.infantry[2] / 2 }, true), TIRED_ADVANCE / 2);
  assert.equal(day({ fought: true, pressed: 1 }), TIRED_ATTACK, "a day pressing an attack");
  assert.equal(day({ fought: true }), TIRED_DEFEND, "a day only attacked");
  assert.ok(TIRED_ADVANCE > TIRED_ATTACK && TIRED_ATTACK > TIRED_DEFEND && TIRED_DEFEND > TIRED_MARCH);
  assert.equal(day({}), -TIRED_REST, "a day's rest in supply");
  assert.equal(day({ works: 1 }), Math.round(-TIRED_REST * TIRED_REST_DUG * 1e6) / 1e6, "dug in, the faster");
  assert.equal(day({ stock: 1.5 }), -TIRED_REST * 0.5, "short of supply, the slower");
  assert.equal(day({ feed: 0 }), -TIRED_REST * TIRED_REST_CUT, "cut off, hardly at all");
});

test("tiredness cuts attack, defence and pace: a spent formation hits a third less hard, stands a seventh less well and goes two fifths slower", () => {
  assert.equal(punchLeft(0), 1);
  assert.equal(punchLeft(1), 0.65);
  assert.equal(guardLeft(1), 0.85);
  assert.equal(legsLeft(1), 0.6);
  assert.equal(punchLeft(2), 0.65, "never past spent");
  const world = worldOf({ layout: ["AB"], legend, wars: atWar });
  const run = world.begin();
  const troop = { strength: 100, attack: 1, quality: 1, kind: "infantry", stock: 10, toughness: 1, works: 0, lineLevel: 0, mode: "defend", region: world.region(0, 1), front: null };
  assert.equal(attackOf({ ...troop, tired: 1 }) / attackOf({ ...troop, tired: 0 }), 0.65);
  assert.ok(Math.abs(defenceOf(run, { ...troop, tired: 1 }, true) / defenceOf(run, { ...troop, tired: 0 }, true) - 0.85) < 1e-12);
});
