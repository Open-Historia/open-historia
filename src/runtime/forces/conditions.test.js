// Run: node --test src/runtime/forces/conditions.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { attackOf, defenceOf } from "./combat.js";
import { CALM, createSkies, frozenOn, groundOf, guardLeft, iceOf, legsLeft, paceOfType, punchLeft, skyOn, tireDay, weatherLossOf } from "./conditions.js";
import { addGameDays } from "../gameDates.js";
import { normalizeClimateZones } from "../warGeography.js";
import { ADVANCE_KM, ATTRITION_WEATHER, GROUND_DEFENCE_MOST, ICE_SPEED, MARCH_KM, STILL_EDGE, THAW_LOSS, TIRED_ADVANCE, TIRED_ATTACK, TIRED_DEFEND, TIRED_MARCH, TIRED_REST, TIRED_REST_CUT, TIRED_REST_DUG } from "./constants.js";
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

// A climate zone over the whole of the small test map, whose one season the year round brings this weather and does this.
const zoneOf = (weather, effects = {}) => normalizeClimateZones([{ id: "steppe", name: "Steppe", rings: [[[18, 49], [26, 49], [26, 54], [18, 54], [18, 49]]], blendKm: 0, transitionDays: 0, seasons: [{ name: "Long winter", start: "01-01", end: "12-31", weather: { [weather]: 1 }, effects }] }]);
const DATES = (day) => `1941-${day < 31 ? `01-${String(day + 1).padStart(2, "0")}` : "02-01"}`;

test("weather: each region's day is its zone's weather, drawn from the campaign's seed, the same on every machine; none with no seed", () => {
  const world = worldOf({ layout: ["AAA"], legend, step: 1 });
  const skies = createSkies(world.atlas, { seed: "campaign", zones: zoneOf("blizzard", { cold: 0.5 }) });
  const sky = skyOn(skies, world.region(0, 1), "1941-01-10");
  assert.equal(sky.state, "blizzard");
  assert.equal(sky.pace, 0.3);
  assert.equal(sky.attack, 0.7);
  assert.equal(sky.cold, 1.5, "a blizzard's cold and the zone's winter's");
  assert.equal(sky.air, 0, "and nothing flies");
  assert.equal(createSkies(world.atlas, { seed: "", zones: zoneOf("blizzard") }), null);
  assert.equal(skyOn(null, 0, "1941-01-10"), CALM);
  // Outside every zone, the world's own weather by latitude, in squares of five degrees: the same for the same seed and day.
  const open = createSkies(world.atlas, { seed: "campaign", zones: [] });
  const states = Array.from({ length: 60 }, (_, day) => skyOn(open, 0, `1941-${String(1 + Math.floor(day / 28)).padStart(2, "0")}-${String(1 + (day % 28)).padStart(2, "0")}`).state);
  const again = createSkies(world.atlas, { seed: "campaign", zones: [] });
  assert.deepEqual(Array.from({ length: 60 }, (_, day) => skyOn(again, 0, `1941-${String(1 + Math.floor(day / 28)).padStart(2, "0")}-${String(1 + (day % 28)).padStart(2, "0")}`).state), states);
  assert.ok(states.includes("clear") && new Set(states).size > 1, `a continental winter's skies: ${[...new Set(states)]}`);
  assert.equal(skyOn(open, 0, "1941-01-10").freezes, true, "a continental winter freezes the water");
  assert.equal(skyOn(open, 0, "1941-07-10").freezes, false);
});

// A zone the designer reshapes, point for point, holds the regions now inside it: the map is kept the whole sitting.
test("weather: a climate zone moved without a point more or less holds the regions it now covers", () => {
  const world = worldOf({ layout: ["AAAA"], legend, step: 1 });
  const zone = (west, east) => normalizeClimateZones([{ id: "steppe", name: "Steppe", rings: [[[west, 49], [east, 49], [east, 54], [west, 54], [west, 49]]], blendKm: 0, transitionDays: 0, seasons: [{ name: "Long winter", start: "01-01", end: "12-31", weather: { blizzard: 1 }, effects: {} }] }]);
  const [west] = world.atlas.regions[world.region(0, 0)].at;
  const [east] = world.atlas.regions[world.region(0, 3)].at;
  const first = createSkies(world.atlas, { seed: "campaign", zones: zone(west - 0.1, west + 0.1) });
  assert.equal(first.zoneOf[world.region(0, 0)], 0);
  assert.equal(first.zoneOf[world.region(0, 3)], -1);
  const moved = createSkies(world.atlas, { seed: "campaign", zones: zone(east - 0.1, east + 0.1) });
  assert.equal(moved.zoneOf[world.region(0, 0)], -1, "the region it left");
  assert.equal(moved.zoneOf[world.region(0, 3)], 0, "the region it now covers");
});

test("weather: a blizzard slows a march to a third and blunts an attack, mud slows it, and the cold wears troops out in it", () => {
  // (Aland at war, its formation in the field: at peace, or in its base, it is under a roof.)
  const march = (weather, wars = atWar) => {
    const world = worldOf({ layout: ["AAA"], legend, step: 1, era: 0, wars });
    const troop = world.stand("Aland", 0, 1, { east: -0.4 });
    world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 1, 0.45) });
    const run = world.begin({ dateOf: DATES, weather: weather ? { seed: "campaign", zones: zoneOf(weather) } : null });
    const from = [of(run, troop).lng, of(run, troop).lat];
    run.step();
    return { km: kmBetween(from[0], from[1], of(run, troop).lng, of(run, troop).lat), run, troop: of(run, troop) };
  };
  const clear = march(null);
  const blizzard = march("blizzard");
  const mud = march("mud");
  assert.ok(Math.abs(blizzard.km / clear.km - 0.3) < 0.06, `in a blizzard ${blizzard.km.toFixed(1)} km of ${clear.km.toFixed(1)}`);
  assert.ok(Math.abs(mud.km / clear.km - 0.45) < 0.08, `in mud ${mud.km.toFixed(1)} km`);
  assert.equal(blizzard.run.grounded(blizzard.troop.region), true, "aircraft are grounded in it");
  assert.equal(clear.run.grounded(clear.troop.region), false);
  // A blizzard's cold: ATTRITION_WEATHER a day, a little more for the march's tiredness, to a formation in supply.
  const lost = 100 - blizzard.troop.strength;
  assert.ok(lost > ATTRITION_WEATHER && lost < ATTRITION_WEATHER * 1.2, `the cold took ${lost.toFixed(3)}`);
  assert.deepEqual(blizzard.run.result().attrition.map((entry) => entry.owner), ["Aland"]);
  assert.deepEqual(clear.run.result().attrition, []);
  assert.equal(march("blizzard", []).troop.strength, 100, "at peace, nothing");
  // What the cold takes: the more spent, the less dug in, the more short of supply.
  const cold = { ...CALM, cold: 1 };
  const loss = (given) => weatherLossOf({ region: 0, tired: 0, works: 0, feed: 1, ...given }, cold);
  assert.equal(loss({}), ATTRITION_WEATHER);
  assert.equal(loss({ tired: 1 }), ATTRITION_WEATHER * 2);
  assert.ok(Math.abs(loss({ works: 1 }) - ATTRITION_WEATHER * 0.6) < 1e-12);
  assert.equal(loss({ feed: 0 }), ATTRITION_WEATHER * 2);
  assert.equal(loss({ region: -1 }), 0, "at sea, the fleets' weather");
  assert.equal(weatherLossOf({ region: 0, tired: 0, works: 0, feed: 1 }, CALM), 0);
  // And it blunts an attack: the odds a blow comes at are its weather's share of what they would be.
  const fight = (weather) => {
    const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar });
    const [lng, lat] = world.place(0, 1);
    const defender = world.stand("Borduria", 0, 1, { mode: "defend" });
    world.order({ owner: "Borduria", kind: "hold", units: [defender.id], stand: true });
    const [x, y] = offsetBy(lng, lat, -10, 0, world.atlas.measure);
    const attacker = world.stand("Aland", 0, 1, { lng: x, lat: y, mode: "attack" });
    world.order({ owner: "Aland", kind: "attack", units: [attacker.id], regions: [world.id(0, 1)] });
    const run = world.begin({ dateOf: DATES, weather: weather ? { seed: "campaign", zones: zoneOf(weather) } : null });
    run.step();
    return of(run, defender).odds;
  };
  assert.ok(Math.abs(fight("blizzard") / fight(null) - 0.7) < 1e-9);
});

// A lake three squares across and three down in Aland's land, which the scenario lets freeze; the way round it by
// land goes down past its foot. An Aland formation on its west shore sent to the east shore, from a date.
const LAKE = { id: "lake", box: [20.5, 50.5, 22, 52] };
const lakeSide = (from, { freezing = [LAKE], days = 40 } = {}) => {
  const world = worldOf({ layout: ["A~~~A", "A~~~A", "A~~~A", "AAAAA"], legend, step: 0.5, era: 0 });
  const troop = world.stand("Aland", 0, 0);
  world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 4) });
  const run = world.begin({ dateOf: (day) => addGameDays(from, day), weather: { seed: "campaign", zones: [], freezing } });
  let arrived = -1;
  let thawed = -1;
  for (let day = 0; day < days && arrived < 0; day += 1) {
    run.step();
    if (thawed < 0 && run.log.some((entry) => entry.k === "thaw")) thawed = day;
    if (kmBetween(of(run, troop).lng, of(run, troop).lat, ...world.place(0, 4)) < 3) arrived = day;
  }
  return { run, troop: of(run, troop), arrived, thawed, world };
};

test("ice: water the scenario lets freeze is crossed on foot in a winter that freezes it, at ICE_SPEED, where that is much the shorter way", () => {
  const world = worldOf({ layout: ["A~~~A", "A~~~A", "A~~~A", "AAAAA"], legend, step: 0.5 });
  const ice = iceOf(world.atlas, [LAKE]);
  const across = ice.crossings.find((crossing) => [crossing.a, crossing.b].includes(world.region(0, 0)) && [crossing.a, crossing.b].includes(world.region(0, 4)));
  assert.ok(across && across.km > 90 && across.km < 120, "from shore to shore over the water");
  const skies = createSkies(world.atlas, { seed: "campaign", zones: [] });
  assert.equal(frozenOn(skies, LAKE, "1941-01-15"), true, "a continental winter freezes it");
  assert.equal(frozenOn(skies, LAKE, "1941-07-15"), false);
  assert.equal(frozenOn(null, LAKE, "1941-01-15"), false, "and with no weather, nothing does");
  const winter = lakeSide("1941-01-05");
  const summer = lakeSide("1941-07-05");
  assert.ok(winter.arrived > 0 && summer.arrived > 0);
  assert.ok(winter.arrived < summer.arrived, `over the ice in ${winter.arrived} days, round it in ${summer.arrived}`);
  // On the ice it makes ICE_SPEED of its march: a hundred kilometres in about twelve days, on foot before 1500.
  assert.ok(winter.arrived >= Math.floor(across.km / (MARCH_KM.infantry[0] * ICE_SPEED * 1.15)), `${winter.arrived} days`);
  assert.ok(winter.troop.strength > 95, "worn a little by the winter's cold, and none lost to the ice");
  assert.ok(!winter.run.log.some((entry) => entry.k === "thaw"));
  // Water not marked as freezing is never crossed so.
  assert.equal(lakeSide("1941-01-05", { freezing: [] }).arrived, summer.arrived);
});

test("ice: one caught on it when it thaws gets back to the shore it set out from, and loses THAW_LOSS of itself", () => {
  // Set out a few days before the end of the winter: the spring comes while it is half way over.
  const caught = lakeSide("1941-02-24", { days: 6 });
  assert.ok(caught.thawed >= 0, "the ice thawed under it");
  assert.ok(Math.abs(caught.troop.strength - 100 * (1 - THAW_LOSS)) < 1, `it lost ${(100 - caught.troop.strength).toFixed(1)}`);
  assert.ok(caught.troop.lng < 20.6, "back on the west shore");
});

test("the attrition switch: off, a blizzard's cold wears nobody down, though it slows the march as ever", () => {
  const march = (more) => {
    const world = worldOf({ layout: ["AAA"], legend, step: 1, era: 0, wars: atWar });
    const troop = world.stand("Aland", 0, 1, { east: -0.4 });
    world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 1, 0.45) });
    const run = world.begin({ dateOf: DATES, weather: { seed: "campaign", zones: zoneOf("blizzard") }, ...more });
    run.step();
    return { run, troop: of(run, troop) };
  };
  const on = march({});
  assert.ok(on.troop.strength < 100);
  assert.deepEqual(march({ attrition: true }).troop, on.troop, "on is the switch's default");
  const off = march({ attrition: false });
  assert.equal(off.troop.strength, 100, "off, the cold took nothing");
  assert.deepEqual(off.run.result().attrition, []);
  assert.deepEqual([off.troop.lng, off.troop.lat, off.troop.tired], [on.troop.lng, on.troop.lat, on.troop.tired], "and it went as far, as tired");
});

test("modern field supplies protect personnel from exposure, not from weather delays", () => {
  const sky = { ...CALM, cold: 1, wear: .2 };
  const full = { region: 2, feed: .8, stock: 5, quality: 1, works: 0, tired: .2, strength: 100, moved: 5 };
  assert.equal(weatherLossOf(full, sky, 3), 0);
  assert.ok(weatherLossOf(full, sky, 2) > 0);
  const exposed = { ...full, feed: 0, stock: 0 };
  const basic = weatherLossOf(exposed, sky, 3);
  assert.ok(basic > 0);
  assert.ok(weatherLossOf({ ...exposed, quality: 1.8 }, sky, 3) < basic);
  assert.ok(weatherLossOf({ ...exposed, strength: 50 }, sky, 3) < basic);
  const tired = full.tired;
  tireDay(full, 3, true, sky);
  assert.ok(full.tired > tired + sky.wear);
});
