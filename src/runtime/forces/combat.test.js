// Run: node --test src/runtime/forces/combat.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ADVANCE_KM, ATTACK_COST, FIGHT_LOSS, GIVE_FROM_ODDS, GIVE_GAIN, GIVE_SOFTNESS, LUCK, ODDS_LEAST, ODDS_MOST, REPLACE_IN_FIGHT } from "./constants.js";
import { kmBetween, offsetBy } from "./globe.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];
const of = (run, formation) => run.troops.find((troop) => troop.id === formation.id);

// A defender of Borduria standing its ground in the open (no works yet) in the middle of its square, and attackers of
// Aland already in contact with it, `km` off it in the ways given (degrees clockwise from north, as east and north
// shares), all attacking it. One day fought: what each lost. (With no men left to make good what a fight costs, but
// where `more` gives the run some: REPLACE_IN_FIGHT.)
const contact = ({ ways = [[-1, 0]], km = 10, mode = "defend", days = 1, kind = "infantry", more = { menLeft: () => 0 } } = {}) => {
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
  const run = world.begin(more);
  for (let day = 0; day < days; day += 1) run.step();
  return { run, defender: of(run, defender), attackers: attackers.map((troop) => of(run, troop)) };
};

test("reserves make good a little of a formation in a fight where supply reaches it, by the difficulty's mend, and none of one cut off", () => {
  const none = contact();
  const some = contact({ more: {} });
  const hard = contact({ more: { edgeOf: (owner) => (owner === "Borduria" ? { mend: 2 } : null) } });
  const made = (result) => result.defender.strength - none.defender.strength;
  assert.ok(Math.abs(made(some) - REPLACE_IN_FIGHT) < 1e-9, `made good ${made(some)}`);
  assert.ok(Math.abs(made(hard) - 2 * REPLACE_IN_FIGHT) < 1e-9, `on a harder difficulty, twice that (${made(hard)})`);
  assert.ok(Math.abs(some.attackers[0].strength - none.attackers[0].strength - REPLACE_IN_FIGHT * some.attackers[0].feed) < 1e-9, "the attacker's too, by what supply reaches it");
  // Its men are counted as drawn.
  assert.ok(some.run.result().drawn.some((entry) => entry.owner === "Borduria" && entry.men > 0));
  // Cut off (a Borduria formation deep in Aland's ground, nothing reaching it), none.
  const cutOff = (more) => {
    const world = worldOf({ layout: ["AAB"], legend, step: 1, wars: atWar });
    const [lng, lat] = world.place(0, 0);
    const pocket = world.stand("Borduria", 0, 0, { mode: "defend" });
    world.order({ owner: "Borduria", kind: "hold", units: [pocket.id], stand: true });
    const [x, y] = offsetBy(lng, lat, -10, 0, world.atlas.measure);
    const attacker = world.stand("Aland", 0, 0, { lng: x, lat: y, mode: "attack" });
    world.order({ owner: "Aland", kind: "attack", units: [attacker.id], regions: [world.id(0, 0)] });
    const run = world.begin(more);
    run.step();
    return of(run, pocket);
  };
  const cut = cutOff({});
  assert.equal(cut.feed, 0);
  assert.equal(cut.strength, cutOff({ menLeft: () => 0 }).strength, "with no supply reaching it nothing is made good");
});

// What a day's fight at these odds costs, as the engine's core works it out (fight.rs day_losses; its own tests hold it to
// the square root of the odds): the one pressed by the odds against it, those pressing it half again the other way.
const dayLosses = (odds) => {
  const held = (value) => (value < ODDS_LEAST ? ODDS_LEAST : value > ODDS_MOST ? ODDS_MOST : value);
  return { hurt: FIGHT_LOSS * Math.sqrt(held(odds)), cost: FIGHT_LOSS * ATTACK_COST * Math.sqrt(held(1 / odds)) };
};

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

// A defender of Borduria holding (not to the last) in the middle of its first square, and `count` of Aland's coming at it
// from the west, told to take Borduria's ground (`take`) or only to attack it. Days fought, until it breaks: how far
// it was driven back before, the most it gave in a day, and where its attackers got to.
const driven = ({ count = 3, take = true, days = 60, kind = "infantry", works = 0 } = {}) => {
  const world = worldOf({ layout: ["ABBB"], legend, step: 1, wars: atWar });
  // (Near the border, its attackers coming from their own ground beside it: a thrust from far inside the enemy's
  // ground, its supply starved down a corridor, is shut in a pocket, pockets.js.)
  const defender = world.stand("Borduria", 0, 1, { mode: "defend", works, east: -0.3 });
  world.order({ owner: "Borduria", kind: "hold", units: [defender.id] });
  // (In contact already, a little apart across its front.)
  const [lng, lat] = world.place(0, 1, -0.3);
  const attackers = Array.from({ length: count }, (_, index) => {
    const [x, y] = offsetBy(lng, lat, -10, (index - (count - 1) / 2) * 4, world.atlas.measure);
    return world.stand("Aland", 0, 1, { lng: x, lat: y, kind, mode: take ? "conquer" : "attack" });
  });
  world.order({ owner: "Aland", kind: take ? "take" : "attack", units: attackers.map((troop) => troop.id), regions: [world.id(0, 1)] });
  const run = world.begin();
  let most = 0;
  let broke = -1;
  let given = 0;
  let followed = 0;
  for (let day = 0; day < days; day += 1) {
    run.step();
    const troop = of(run, defender);
    if (troop.out || troop.gone) {
      broke = day;
      break;
    }
    // (Those that pressed it alone came on after it as far, today: farther than their own march took them.)
    if (troop.gave > 0) followed += attackers.filter((attacker) => of(run, attacker).fought && of(run, attacker).pressed === 1 && of(run, attacker).gave === 0 && of(run, attacker).moved >= troop.gave - 1e-9).length;
    most = Math.max(most, troop.gave);
    given += troop.gave;
  }
  return { broke, given, most, followed, run };
};

test("ground moved by the odds: driven back away from those pressing it, by its share of their advance", () => {
  // Three of Aland's due west of it, in contact, conquering: it is driven east.
  const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar });
  const [lng, lat] = world.place(0, 1);
  const defender = world.stand("Borduria", 0, 1, { mode: "defend" });
  world.order({ owner: "Borduria", kind: "hold", units: [defender.id] });
  const attackers = [-0.25, 0, 0.25].map((north) => {
    const [x, y] = offsetBy(lng, lat, -10, north * 10, world.atlas.measure);
    return world.stand("Aland", 0, 1, { lng: x, lat: y, mode: "conquer" });
  });
  world.order({ owner: "Aland", kind: "take", units: attackers.map((troop) => troop.id), regions: [world.id(0, 1)] });
  const run = world.begin({ menLeft: () => 0 });
  run.step();
  const troop = of(run, defender);
  const odds = troop.odds;
  const gain = (GIVE_GAIN * (odds - GIVE_FROM_ODDS)) / (odds + GIVE_SOFTNESS);
  assert.ok(troop.gave > 0, `odds of ${odds.toFixed(2)} against it`);
  assert.ok(troop.lng > lng, "east, away from them");
  assert.ok(Math.abs(kmBetween(lng, lat, troop.lng, troop.lat) - troop.gave) < 0.05);
  // At most its share of a day's advance of theirs, the less for their coming at it from a little apart.
  assert.ok(troop.gave <= gain * ADVANCE_KM.infantry[2] + 1e-9 && troop.gave > gain * ADVANCE_KM.infantry[2] * 0.9, `${troop.gave.toFixed(2)} km of ${(gain * ADVANCE_KM.infantry[2]).toFixed(2)}`);
});

test("ground moved by the odds: a defender pressed at long odds by those taking its ground gives ground in contact before it breaks, and they come on after it", () => {
  const { broke, given, most, followed } = driven();
  assert.ok(given > 5, `it was driven back ${given.toFixed(1)} km before it broke (day ${broke})`);
  assert.ok(most > 0.5 && most < 6, `a few kilometres a day at most (${most.toFixed(2)})`);
  assert.ok(followed > 0, "those that pressed it came on after it");
});

test("ground moved by the odds: against those that only attack it stands its ground, and at even odds or worse nothing moves", () => {
  const attacked = driven({ take: false });
  assert.ok(Math.abs(attacked.given) < 0.5, `it stands where it stood (${attacked.given.toFixed(2)} km) and fights it out`);
  assert.ok(attacked.broke > 0, "until it breaks");
  // One against one dug in: the odds are against the attacker, and the defender gives nothing.
  const even = driven({ count: 1, works: 2, days: 20 });
  assert.equal(even.most, 0);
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

test("a blow of no weight is no blow: a sky that stops the fighting makes no fight and no NaN, and the formation's other losses stand", () => {
  const world = worldOf({ layout: ["AAB"], legend, step: 1, wars: atWar });
  const [lng, lat] = world.place(0, 2);
  const defender = world.stand("Borduria", 0, 2, { mode: "defend" });
  world.order({ owner: "Borduria", kind: "hold", units: [defender.id], stand: true });
  // One attacker in a region whose sky stops all fighting, and one in the defender's own region, where it does not.
  const [wx, wy] = offsetBy(lng, lat, -8, 0, world.atlas.measure);
  const stopped = world.stand("Aland", 0, 2, { lng: wx, lat: wy, mode: "attack" });
  const [ex, ey] = offsetBy(lng, lat, 0, 8, world.atlas.measure);
  const fighting = world.stand("Aland", 0, 2, { lng: ex, lat: ey, mode: "attack" });
  const run = world.begin({ menLeft: () => 0 });
  const truce = world.region(0, 1);
  const sky = run.sky;
  // (Its region moved into the truce's: it stands just over the border, where the sky says attack 0.)
  run.sky = (region) => ({ ...sky(region), attack: region === truce ? 0 : sky(region).attack });
  of(run, stopped).region = truce;
  run.step();
  const held = of(run, defender);
  assert.ok(Number.isFinite(held.strength) && held.strength < 100, `the defender lost what the other attacker struck: ${held.strength}`);
  for (const battle of run.result().battles ?? []) for (const side of battle.sides) assert.ok(Number.isFinite(side.lost), `a battle's loss is a number: ${JSON.stringify(side)}`);
  // Where nobody may strike at all, nobody fought.
  const calm = worldOf({ layout: ["AAB"], legend, step: 1, wars: atWar });
  const still = calm.stand("Borduria", 0, 2, { mode: "defend" });
  const [cx, cy] = offsetBy(lng, lat, -8, 0, calm.atlas.measure);
  calm.stand("Aland", 0, 2, { lng: cx, lat: cy, mode: "attack" });
  const quiet = calm.begin({ menLeft: () => 0 });
  const calmSky = quiet.sky;
  quiet.sky = (region) => ({ ...calmSky(region), attack: 0 });
  quiet.step();
  assert.equal(of(quiet, still).fought, false);
  assert.equal(of(quiet, still).strength, 100);
  assert.deepEqual(quiet.result().battles ?? [], []);
});

test("a battle's loss is what was really lost: a formation in several fights in one day loses in them what it had, no more and no less", () => {
  const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar });
  const [lng, lat] = world.place(0, 1);
  // (Just above where one worn down is gone: GONE_AT. What is left of it then is lost with it.)
  const defender = world.stand("Borduria", 0, 1, { mode: "defend", strength: 9 });
  world.order({ owner: "Borduria", kind: "hold", units: [defender.id], stand: true });
  const attackers = [[-1, 0], [0, 1], [0, -1], [1, 0]].map(([east, north]) => {
    const [x, y] = offsetBy(lng, lat, east * 8, north * 8, world.atlas.measure);
    return world.stand("Aland", 0, 1, { lng: x, lat: y, mode: "attack" });
  });
  world.order({ owner: "Aland", kind: "attack", units: attackers.map((troop) => troop.id), regions: [world.id(0, 1)] });
  const run = world.begin({ menLeft: () => 0 });
  run.step();
  const result = run.result();
  const inBattles = (result.battles ?? []).flatMap((battle) => battle.sides).filter((side) => side.owner === "Borduria").reduce((sum, side) => sum + side.lost, 0);
  const lost = run.losses.get("borduria")?.strength ?? 0;
  assert.ok(lost > 0 && lost <= 9 + 1e-9, `it lost ${lost} of the 9 it had`);
  assert.ok(Math.abs(inBattles - lost) < 0.01 + 1e-9, `the battles count ${inBattles}, the run ${lost}`);
});

test("ground given goes over the ground: never across a strait, nor through a third country's strip, and those after it neither", () => {
  // West to east: Aland | Borduria West | a gap (sea, or a strip of neutral Cland) | Borduria East.
  for (const neutral of [false, true]) {
    const box = (x1, x2) => ({ type: "Polygon", coordinates: [[[x1, 52], [x2, 52], [x2, 51.5], [x1, 51.5], [x1, 52]]] });
    const regions = [
      { id: "A", name: "Aland", geometry: box(19.5, 20.0) },
      { id: "BW", name: "Borduria West", geometry: box(20.0, 20.3) },
      ...(neutral ? [{ id: "C", name: "Cland strip", geometry: box(20.3, 20.36) }] : []),
      { id: "BE", name: "Borduria East", geometry: box(20.36, 20.9) },
    ];
    const map = { regions, owners: new Map([["A", "Aland"], ["BW", "Borduria"], ["C", "Cland"], ["BE", "Borduria"]]), idAt: () => "", centreOf: () => [0, 0] };
    // (Lancers of attack 10: the odds against the defender are long, and it gives ground every day.)
    const types = [{ id: "lancers", name: "Lancers", base: "infantry", speed: 1, attack: 10, toughness: 1 }];
    const world = worldOf({ map, legend: {}, wars: atWar, era: 2 });
    const defender = world.stand("Borduria", 0, 0, { lng: 20.29, lat: 51.75, mode: "defend" });
    const attackers = [0, 1, 2].map((at) => world.stand("Aland", 0, 0, { lng: 20.2, lat: 51.72 + at * 0.03, unitType: "lancers", mode: "conquer" }));
    const run = world.begin({ unitTypes: types });
    const west = run.atlas.indexOf.get("BW");
    for (let day = 0; day < 4; day += 1) {
      run.step();
      for (const troop of [defender, ...attackers].map((formation) => of(run, formation))) {
        assert.ok(troop.lng < 20.3 && troop.region === west, `${neutral ? "strip" : "sea"}, day ${day}: ${troop.id} is at ${troop.lng.toFixed(3)} in ${run.atlas.regions[troop.region]?.id}`);
      }
    }
    assert.deepEqual(run.incidents, []);
  }
});

const modernContact = (n, { quality = 1, attacking = false, strength = 100 } = {}) => {
  const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar, era: 3 });
  const raider = world.stand("Aland", 0, 1, { mode: "attack", strength });
  const others = Array.from({ length: n }, (_, i) =>
    world.stand("Borduria", 0, 1, { east: .03 + i / 500, mode: attacking ? "attack" : "defend" }));
  world.order({ owner: "Aland", kind: "attack", units: [raider.id], regions: [world.id(0, 1)] });
  world.order({ owner: "Borduria", kind: attacking ? "attack" : "hold",
    units: others.map(t => t.id), regions: [world.id(0, 1)], stand: true });
  const run = world.begin({ menLeft: () => 0, qualityOf: name => name === "Borduria" ? quality : 1 });
  run.step();
  const result = run.result();
  const lost = run.losses.get("borduria")?.strength ?? 0;
  const reports = result.battles.flatMap(b => b.sides).filter(s => s.owner === "Borduria").reduce((sum, s) => sum + s.lost, 0);
  assert.ok(lost > 0 && Math.abs(reports - lost) < .02, JSON.stringify({ lost, reports }));
  return { lost, pairs: of(run, raider).pairs };
};

test("a modern formation cannot inflict a fresh minimum casualty toll on every opposing division", () => {
  const three = modernContact(3);
  const crowd = modernContact(30);
  assert.ok(crowd.pairs >= 20, "many units were in contact");
  assert.ok(crowd.lost <= three.lost * 1.25, JSON.stringify({ three, crowd }));
  assert.ok(modernContact(30, { strength: 72 }).lost < crowd.lost);
});

test("modern equipment and reserves reduce losses on either side while contact still costs strength", () => {
  for (const attacking of [false, true]) {
    const standard = modernContact(12, { attacking });
    const strong = modernContact(12, { quality: 1.7, attacking });
    assert.ok(strong.lost < standard.lost * .8, JSON.stringify({ strong, standard }));
  }
});
