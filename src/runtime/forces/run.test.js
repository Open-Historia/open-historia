// Run: node --test src/runtime/forces/run.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { BREAK_AT, FRONTAGE, LINE_DAYS, POCKET_DAYS, STOCK_DAYS, SURRENDER_DAYS, UNMANNED_SHARE } from "./constants.js";
import { kmBetween } from "./globe.js";
import { normalizeForces } from "./state.js";
import { war, worldOf } from "./testKit.js";
import { createStaff } from "./staff.js";
import { createForcesRun } from "./run.js";
import { sizeOf } from "./copy.js";
import v8 from "node:v8";

const legend = { A: "Aland", B: "Borduria", C: "Cisland", N: "Neutralia" };
const atWar = [war("Aland", "Borduria")];
// The first day on which something is true of a run, stepping it up to `most` days (-1 when never).
const firstDay = (run, most, isSo) => {
  for (let day = 0; day < most; day += 1) {
    run.step();
    if (isSo(run)) return day;
  }
  return -1;
};
const troopOf = (run, formation) => run.troops.find((troop) => troop.id === formation.id);

test("moving is not taking: troops that march through an enemy's region leave it his", () => {
  const world = worldOf({ layout: ["ABB"], legend, wars: atWar });
  const troop = world.stand("Aland", 0, 0);
  const order = world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 2) });
  const result = world.run(30);
  const there = result.at(troop.id);
  assert.ok(kmBetween(there.lng, there.lat, ...world.place(0, 2)) < 3, "it got there");
  assert.equal(result.holder(0, 1), "Borduria");
  assert.equal(result.holder(0, 2), "Borduria");
  assert.deepEqual(result.flips, []);
  assert.equal(result.order(order.id).state, "done");
  assert.equal(result.order(order.id).reason, "arrived");
});

test("a region changes hands when troops told to take it have occupied it, and is theirs from that day", () => {
  const world = worldOf({ layout: ["ABB"], legend, wars: atWar });
  const troop = world.stand("Aland", 0, 0);
  const order = world.order({ owner: "Aland", kind: "take", units: [troop.id], regions: [world.id(0, 1)] });
  const result = world.run(30);
  assert.equal(result.holder(0, 1), "Aland");
  assert.equal(result.holder(0, 2), "Borduria", "the region beyond was not named and is not taken");
  assert.equal(result.flips.length, 1);
  assert.deepEqual({ kind: result.flips[0].kind, from: result.flips[0].from, to: result.flips[0].to, regionId: result.flips[0].regionId }, { kind: "control", from: "Borduria", to: "Aland", regionId: world.id(0, 1) });
  assert.deepEqual(result.flips[0].by, [troop.id]);
  assert.equal(result.order(order.id).state, "done");
  assert.ok(result.log.some((entry) => entry.k === "taken" && entry.to === "Aland"));
});

test("a big region takes longer to occupy, and more troops take it sooner", () => {
  const taken = (count) => {
    const world = worldOf({ layout: ["AB"], legend, step: 2, wars: atWar });
    // (From their own side of the border: what they take begins where they cross it.)
    const troops = Array.from({ length: count }, (_, index) => world.stand("Aland", 0, 0, { east: 0.45, north: (index - count / 2) * 0.05 }));
    world.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [world.id(0, 1)] });
    return firstDay(world.begin(), 240, (run) => run.holders.holder(world.region(0, 1)) === "Aland");
  };
  // (What is taken is what is walked over: a few formations walk a region as large as a country over and over,
  // and one alone outruns what can be brought up to it before it is done.)
  const two = taken(2);
  const six = taken(6);
  assert.ok(two >= 15, `two formations need many days for 30,000 square kilometres (${two})`);
  assert.ok(six > 1 && six < two / 2, `six take it much sooner (${six} against ${two})`);
});

test("ground of a country it is not at war with is taken when the order says so: an incursion, and no war", () => {
  // "annexing a region or taking territory shouldnt by default start war" (the owner, 2026-11-26): it used to be
  // stopped, "not at war with Neutralia".
  const world = worldOf({ layout: ["AN"], legend });
  const troop = world.stand("Aland", 0, 0);
  const order = world.order({ owner: "Aland", kind: "take", units: [troop.id], regions: [world.id(0, 1)] });
  const result = world.run(40);
  assert.equal(result.holder(0, 1), "Aland");
  assert.equal(result.order(order.id).state, "done");
  assert.deepEqual(result.incursions.map((entry) => [entry.by, entry.on, entry.taken]), [["Aland", "Neutralia", ["Neutralia 0-1"]]]);
  assert.deepEqual(result.run.wars, []);
});

test("troops keep off ground they have no leave to enter, unless told to trespass, and then it is told", () => {
  const march = (trespass, access = null) => {
    const world = worldOf({ layout: ["AN"], legend, access });
    const troop = world.stand("Aland", 0, 0);
    const order = world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 1), trespass });
    const result = world.run(15);
    return { result, there: result.at(troop.id), order: result.order(order.id), world };
  };
  const barred = march(false);
  assert.equal(barred.order.state, "stopped");
  assert.match(barred.order.reason, /no way to where it was sent/);
  assert.equal(barred.result.incidents.length, 0);
  const trespasser = march(true);
  assert.equal(trespasser.order.state, "done");
  assert.deepEqual(trespasser.result.incidents.map((entry) => [entry.owner, entry.on]), [["Aland", "Neutralia"]]);
  // With leave (a base in an ally's country) it is no trespass at all.
  const guest = march(false, (owner, host) => owner === "Aland" && host === "Neutralia");
  assert.equal(guest.order.state, "done");
  assert.equal(guest.result.incidents.length, 0);
});

test("a defender attacked three to one is worn down, breaks and falls back; each attacker loses less", () => {
  const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar });
  const defender = world.stand("Borduria", 0, 1);
  world.order({ owner: "Borduria", kind: "hold", units: [defender.id] });
  const attackers = [-1, 0, 1].map((row) => world.stand("Aland", 0, 0, { north: row * 0.2 }));
  world.order({ owner: "Aland", kind: "attack", units: attackers.map((troop) => troop.id), regions: [world.id(0, 1)] });
  const run = world.begin();
  const broke = firstDay(run, 120, () => troopOf(run, defender).out || troopOf(run, defender).gone);
  // (Dug in the days its attackers took to come up, made good a little by its reserves, against attackers who tire
  // after a few weeks of attacking and, a month into the enemy's ground, run short of what they carry: at a day's
  // fight's cost, constants.js FIGHT_LOSS, a single wave breaks it in some three months, not the six weeks it did at
  // two and a half times that. Caught holding with its attackers on it, it breaks in about two: the next test.
  // combat.js, conditions.js, supply.js)
  assert.ok(broke > 8 && broke < 110, `it holds for a while and then breaks (${broke})`);
  const weakest = Math.min(...attackers.map((troop) => troopOf(run, troop).strength));
  assert.ok(weakest > BREAK_AT, `the attackers are still standing: none of them broke (${weakest})`);
  const result = run.result();
  // An attack takes no ground: a battle fought to beat an army.
  assert.deepEqual(result.flips, []);
  // (Fought over some three months, with days between when its tired attackers drew breath: one battle or a few, all
  // at the one place, taken together.)
  assert.ok(result.battles.length >= 1 && result.battles.every((battle) => battle.regionId === world.id(0, 1)), `${result.battles.length} battles`);
  const sides = {};
  for (const battle of result.battles) {
    for (const side of battle.sides) {
      const was = sides[side.owner] ?? { owner: side.owner, attacked: false, lost: 0, formations: 0 };
      sides[side.owner] = { ...was, attacked: was.attacked || side.attacked, lost: was.lost + side.lost, formations: Math.max(was.formations, side.formations) };
    }
  }
  assert.equal(sides.Aland.attacked, true);
  assert.equal(sides.Borduria.attacked, false);
  // Each of the three loses less than the one they broke. (Between them they pay more than it lost: it had dug in the
  // days they took to come up, and a defender standing behind works makes those that press it pay, as the old engine
  // had it, combat.js; the more so the longer it holds, its attackers tired and short of supply.)
  assert.ok(sides.Borduria.lost > sides.Aland.lost / sides.Aland.formations, `${sides.Borduria.lost} against ${sides.Aland.lost} among three`);
  assert.ok(sides.Aland.lost < 2.5 * sides.Borduria.lost, `${sides.Aland.lost} among three against ${sides.Borduria.lost}`);
});

test("more attackers than can come at one defender do not break it sooner", () => {
  const breaks = (count) => {
    const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: atWar });
    const defender = world.stand("Borduria", 0, 1);
    world.order({ owner: "Borduria", kind: "hold", units: [defender.id] });
    const attackers = Array.from({ length: count }, (_, index) => world.stand("Aland", 0, 1, { east: -0.3, north: (index - (count - 1) / 2) * 0.03 }));
    world.order({ owner: "Aland", kind: "attack", units: attackers.map((troop) => troop.id), regions: [world.id(0, 1)] });
    const run = world.begin();
    return firstDay(run, 80, () => troopOf(run, defender).out || troopOf(run, defender).gone);
  };
  const atFrontage = breaks(FRONTAGE);
  const mass = breaks(FRONTAGE * 3);
  // (Three on one holding its ground break it in about two months: constants.js FIGHT_LOSS, BREAK_AT.)
  assert.ok(atFrontage > 0 && atFrontage <= 65 && mass > 0, `three break it in ${atFrontage} days`);
  // (Over a fight of two months the luck of who comes at it first moves it a few days: within a tenth.)
  assert.ok(Math.abs(mass - atFrontage) <= Math.max(2, 0.1 * atFrontage), `nine break it in ${mass} days, three in ${atFrontage}`);
  const one = breaks(1);
  assert.ok(one === -1 || one > atFrontage * 2, `one alone does not, or far later (${one})`);
});

test("a formation that has dug in holds longer than one caught on the march", () => {
  const breaks = (kind, restDays) => {
    const world = worldOf({ layout: ["ABB"], legend, step: 1, wars: [] });
    const defender = world.stand("Borduria", 0, 1);
    world.order({ owner: "Borduria", kind, units: [defender.id] });
    const attackers = [-1, 0, 1].map((row) => world.stand("Aland", 0, 1, { east: -0.3, north: row * 0.03 }));
    const run = world.begin({ access: () => true });
    for (let day = 0; day < restDays; day += 1) run.step();
    run.setWars(atWar);
    run.give({ owner: "Aland", kind: "attack", units: attackers.map((troop) => troop.id), regions: [world.id(0, 1)] });
    return firstDay(run, 120, () => troopOf(run, defender).out || troopOf(run, defender).gone);
  };
  const fresh = breaks("hold", 0);
  const dug = breaks("dig", 12);
  assert.ok(fresh > 0 && dug > fresh * 1.2, `dug in it lasts ${dug} days, not ${fresh}`);
});

test("any number of parties: each formation fights its own enemies and nobody else", () => {
  // Aland is at war with Borduria and with Cisland. Borduria and Cisland are at peace with each other.
  const world = worldOf({ layout: ["BAC"], legend, wars: [war("Aland", "Borduria"), war("Aland", "Cisland")] });
  const middle = world.stand("Aland", 0, 1);
  world.order({ owner: "Aland", kind: "hold", units: [middle.id] });
  const west = world.stand("Borduria", 0, 1, { east: -0.2 });
  const east = world.stand("Cisland", 0, 1, { east: 0.2 });
  world.order({ owner: "Borduria", kind: "attack", units: [west.id], target: "Aland" });
  world.order({ owner: "Cisland", kind: "attack", units: [east.id], target: "Aland" });
  const result = world.run(10);
  const sides = result.battles[0].sides.map((side) => side.owner).sort();
  assert.deepEqual(sides, ["Aland", "Borduria", "Cisland"]);
  // The one in the middle was hit by both; each of the others only by it.
  assert.ok(result.at(middle.id).strength < result.at(west.id).strength);
  assert.ok(result.at(middle.id).strength < result.at(east.id).strength);
  // Borduria and Cisland stand eight kilometres apart on Aland's ground and never fight each other.
  const world2 = worldOf({ layout: ["BAC"], legend, wars: [war("Aland", "Borduria"), war("Aland", "Cisland")] });
  const b = world2.stand("Borduria", 0, 1, { east: -0.05 });
  const c = world2.stand("Cisland", 0, 1, { east: 0.05 });
  world2.order({ owner: "Borduria", kind: "attack", units: [b.id], to: world2.place(0, 1) });
  const quiet = world2.run(10);
  assert.equal(quiet.battles.length, 0);
  assert.equal(quiet.at(b.id).strength, 100);
  assert.equal(quiet.at(c.id).strength, 100);
  // Unless one is told to go for the other's troops: that is an incursion (parties.js), and they fight, at war with
  // nobody for it.
  const world3 = worldOf({ layout: ["BAC"], legend, wars: [war("Aland", "Borduria"), war("Aland", "Cisland")] });
  const b3 = world3.stand("Borduria", 0, 1, { east: -0.05 });
  world3.stand("Cisland", 0, 1, { east: 0.05 });
  world3.order({ owner: "Borduria", kind: "attack", units: [b3.id], target: "Cisland" });
  const clash = world3.run(10);
  assert.ok(clash.battles.length > 0);
  assert.deepEqual(clash.incursions.map((entry) => [entry.by, entry.on]), [["Borduria", "Cisland"]]);
  assert.equal(clash.run.relations.atWar("Cisland") && clash.run.relations.enemiesOf("Cisland").includes("borduria"), false);
});

test("troops based in a country's land take it from inside the day war breaks out", () => {
  const world = worldOf({ layout: ["ABB"], legend, wars: [], access: (owner, host) => owner === "Aland" && host === "Borduria" });
  // Aland's formations sit deep in Borduria as guests, with nobody of Borduria's near.
  const guests = [world.stand("Aland", 0, 2, { north: 0.1 }), world.stand("Aland", 0, 2, { north: -0.1 })];
  const run = world.begin({
    onDay: (current, day) => {
      if (day !== 5) return;
      current.setWars(atWar);
      current.give({ owner: "Aland", kind: "take", units: guests.map((troop) => troop.id), regions: [world.id(0, 2)] });
    },
  });
  for (let day = 0; day < 5; day += 1) run.step();
  assert.equal(run.holders.holder(world.region(0, 2)), "Borduria");
  assert.equal(run.incidents.length, 0, "guests are no trespassers");
  const fell = firstDay(run, 12, () => run.holders.holder(world.region(0, 2)) === "Aland");
  assert.ok(fell >= 0, "the region they stood in is theirs within days");
  assert.equal(run.holders.holder(world.region(0, 1)), "Borduria", "the region between is still Borduria's: the blow fell from inside");
});

test("an advance outruns its supply: the line is laid slower than troops can go", () => {
  // Six regions of Borduria in a row, each about 140 km across, nobody defending them.
  const world = worldOf({ layout: ["ABBBBBB"], legend, step: 2, wars: atWar });
  const tanks = [0.1, -0.1].map((north) => world.stand("Aland", 0, 0, { kind: "armor", east: 0.45, north }));
  world.order({ owner: "Aland", kind: "move", units: tanks.map((troop) => troop.id), to: world.place(0, 6), pace: "forced" });
  const run = world.begin();
  const dry = firstDay(run, 120, () => tanks.every((troop) => troopOf(run, troop).stock <= 0));
  assert.ok(dry > STOCK_DAYS[2] * 0.5 && dry < 60, `moving without taking, it lives on what it carries and runs dry (${dry})`);
  const reached = troopOf(run, tanks[0]).lng;
  for (let day = 0; day < 30; day += 1) run.step();
  assert.ok(troopOf(run, tanks[0]).lng - reached < 0.2, "with nothing left it goes no farther forward");
  assert.ok(run.orders[0].state === "stopped" && /no supply/.test(run.orders[0].reason), run.orders[0].reason);
});

test("ground taken has no supply line until one is laid through it, region by region", () => {
  // (Neutral ground all round: no region of the war has a coast to bring a line in by.)
  const world = worldOf({ layout: ["NNNNNN", "NABBBN", "NNNNNN"], legend, step: 2, wars: atWar });
  const troops = [-0.2, -0.1, 0, 0.1, 0.2].map((north) => world.stand("Aland", 1, 1, { east: 0.45, north }));
  world.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [world.id(1, 2), world.id(1, 3), world.id(1, 4)] });
  const run = world.begin();
  const first = firstDay(run, 60, () => run.holders.holder(world.region(1, 2)) === "Aland");
  assert.ok(first >= 0);
  assert.equal(run.level[world.region(1, 2)] < 0.2, true, "the day it is taken its line is hardly begun");
  const laid = first + 1 + firstDay(run, 80, () => run.level[world.region(1, 2)] >= 1);
  // A region 140 km across at ten kilometres a day is two weeks' laying.
  assert.ok(laid - first >= 10 && laid - first <= 20, `${laid - first} days to lay the line through it`);
  // And the next region's line cannot be begun before this one's is done.
  const next = world.region(1, 3);
  const ahead = run.holders.holder(next) === "Aland" ? run.level[next] < 1 : (run.ground.sharesOf(next).get("aland")?.share ?? 0) > 0;
  assert.ok(ahead, "the troops are taking ground a region ahead of their line");
  const stored = run.result().forces.lines;
  assert.ok(Object.keys(stored).every((id) => stored[id] < 1));
});

test("troops cut off from their country give themselves up to the enemy at hand, after a pocket's days", () => {
  // Aland's pocket: one region of its own with Borduria's ground all round it and no coast, and one of Borduria's watching it.
  const world = worldOf({ layout: ["BBB", "BAB", "BBB"], legend, wars: atWar, sovereign: {} });
  const pocket = world.stand("Aland", 1, 1);
  world.order({ owner: "Aland", kind: "hold", units: [pocket.id] });
  world.stand("Borduria", 1, 0);
  const run = world.begin({ sovereignOf: (id) => (id === world.id(1, 1) ? "Borduria" : world.map.owners.get(id)) });
  // A held pocket gives up after its days (pockets.js), before its stock is gone: as the old engine's did. (It lived on
  // its stock, and then ten days more.)
  const gone = firstDay(run, 60, () => troopOf(run, pocket).gone);
  assert.ok(gone >= POCKET_DAYS - 2 && gone <= POCKET_DAYS + 1, `it gives up after a pocket's days (${gone})`);
  assert.ok(gone < STOCK_DAYS[2] + SURRENDER_DAYS, "well before it would have starved");
  assert.equal(troopOf(run, pocket).fate, "surrendered");
  assert.equal(run.result().losses.find((entry) => entry.owner === "Aland").surrendered, 1);
  // With nobody of the enemy's near to give itself up to, it wastes away where it stands instead.
  const alone = worldOf({ layout: ["BBB", "BAB", "BBB"], legend, wars: atWar });
  const lost = alone.stand("Aland", 1, 1);
  const lonely = alone.begin({ sovereignOf: (id) => (id === alone.id(1, 1) ? "Borduria" : alone.map.owners.get(id)) });
  for (let day = 0; day < 45; day += 1) lonely.step();
  assert.equal(troopOf(lonely, lost).gone, false);
  assert.ok(troopOf(lonely, lost).strength < 80, `${troopOf(lonely, lost).strength}`);
});

test("on its own soil with its lines open a formation is always supplied", () => {
  const world = worldOf({ layout: ["AAA"], legend });
  const troop = world.stand("Aland", 0, 2, { stock: 2 });
  const result = world.run(10);
  assert.equal(result.at(troop.id).stock, STOCK_DAYS[2]);
});

const lineAcross = (world, level, extra = {}) => ({ id: "wall-1", name: "the Line", owner: "Borduria", level, points: [[world.place(0, 1)[0] - 0.05, 52.2], [world.place(0, 1)[0] - 0.05, 51.3]], breaches: [], wear: [], ...extra });

test("a fortified line bars an enemy until it is breached, and only at the breach", () => {
  const world = worldOf({ layout: ["ABB"], legend, wars: atWar });
  world.fortifications = [lineAcross(world, 5)];
  const troop = world.stand("Aland", 0, 0);
  // Only moving, at ease: it comes up to the line and stops.
  world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 2) });
  const result = world.run(40);
  assert.ok(result.at(troop.id).lng < world.place(0, 1)[0] - 0.05, "it never crossed");
  assert.deepEqual(result.fortifications[0].breaches, []);
  // Borduria's own troops cross it freely.
  const home = worldOf({ layout: ["ABB"], legend, wars: atWar });
  home.fortifications = [lineAcross(home, 5)];
  const own = home.stand("Borduria", 0, 2);
  home.order({ owner: "Borduria", kind: "move", units: [own.id], to: home.place(0, 0, 0.4) });
  assert.ok(home.run(40).at(own.id).lng < home.place(0, 1)[0] - 0.05);
});

test("an unmanned line falls in a share of the days it is told for; a manned one stands them; level ten never falls", () => {
  const breached = (level, { manned = false, attackers = FRONTAGE, days = 200 } = {}) => {
    const world = worldOf({ layout: ["ABB"], legend, wars: atWar });
    world.fortifications = [lineAcross(world, level)];
    if (manned) {
      const garrison = world.stand("Borduria", 0, 1, { east: 0.05 });
      world.order({ owner: "Borduria", kind: "man", units: [garrison.id], line: "wall-1" });
    }
    // (Attacking: they mean to pass, and assault what bars them.)
    const troops = Array.from({ length: attackers }, (_, index) => world.stand("Aland", 0, 0, { east: 0.3, north: (index - (attackers - 1) / 2) * 0.02, mode: "attack" }));
    world.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: world.place(0, 2) });
    const run = world.begin();
    return firstDay(run, days, () => run.lines[0].open.some((open) => open === 1));
  };
  const empty = breached(5);
  assert.ok(Math.abs(empty - LINE_DAYS[5] * UNMANNED_SHARE) <= 3, `an unmanned level 5 line: ${empty} days`);
  // Three times the attackers gain nothing: only so many can come at one stretch.
  assert.ok(Math.abs(breached(5, { attackers: FRONTAGE * 3 }) - empty) <= 1);
  const held = breached(5, { manned: true });
  assert.ok(held === -1 || held >= LINE_DAYS[5] - 1, `a manned one stands its days or outlasts its attackers (${held})`);
  // A level 9 line outlasts one wave of attackers: they tire and give up long before its year is out.
  const strong = breached(9, { days: 400 });
  assert.ok(strong === -1 || strong > empty * 3, `level 9 unmanned: ${strong} days against ${empty}`);
  assert.equal(breached(10, { days: 120 }), -1);
});

test("a breach lets troops through there, and is sealed again by the line's own side once the enemy is off it", () => {
  const world = worldOf({ layout: ["ABB"], legend, wars: atWar });
  // A line 100 km long with its fourth stretch already broken.
  world.fortifications = [lineAcross(world, 5, { breaches: [[30, 40]] })];
  const run = world.begin();
  assert.equal(run.lines[0].open[3], 1);
  // A garrison standing on the breach, with nobody attacking, mends it.
  const mender = run.raise({ owner: "Borduria", kind: "infantry", strength: 100, stock: 10, lng: world.place(0, 1)[0] - 0.02, lat: 51.89 });
  assert.ok(mender);
  const sealed = firstDay(run, 60, () => run.lines[0].open[3] === 0);
  assert.ok(sealed > 0 && sealed < LINE_DAYS[5], `sealed in ${sealed} days`);
  assert.ok(run.log.some((entry) => entry.k === "sealed"));
});

test("a line's stretches on ground its enemy takes stand no longer", () => {
  const world = worldOf({ layout: ["ABB"], legend, wars: atWar });
  // The line runs down the middle of Borduria's first region; Aland's guests start behind it.
  world.fortifications = [{ id: "wall-1", name: "the Line", owner: "Borduria", level: 5, points: [[world.place(0, 1)[0], 51.99], [world.place(0, 1)[0], 51.51]], breaches: [], wear: [] }];
  const behind = world.stand("Aland", 0, 1, { east: 0.3 });
  world.order({ owner: "Aland", kind: "take", units: [behind.id], regions: [world.id(0, 1)] });
  // (Alone it paints a column's strip at a time: it takes the region in a fortnight or so.)
  const result = world.run(20);
  assert.equal(result.holder(0, 1), "Aland");
  assert.ok(result.fortifications[0].breaches.length > 0);
});

test("a country fighting beside the lawful owner gives a liberated region back to it", () => {
  // Borduria holds a region that is lawfully Cisland's. Aland, Cisland's partner in the war, takes it.
  const world = worldOf({ layout: ["ABC"], legend, wars: [war(["Aland", "Cisland"], "Borduria")] });
  const troop = world.stand("Aland", 0, 0);
  world.order({ owner: "Aland", kind: "take", units: [troop.id], regions: [world.id(0, 1)] });
  const result = world.run(20, { sovereignOf: (id) => (id === world.id(0, 1) ? "Cisland" : world.map.owners.get(id)) });
  assert.equal(result.holder(0, 1), "Cisland");
  assert.deepEqual(result.flips.map((flip) => [flip.kind, flip.from, flip.to]), [["control", "Borduria", "Cisland"]]);
});

test("a group holds an area without owning the land, and a country takes it back from one", () => {
  // The Rebels, at war with Aland, hold an area of Aland's own land.
  const groups = {};
  const world = worldOf({ layout: ["AA"], legend, wars: [war("Aland", "Rebels")], groups, groupOwners: { Rebels: "" } });
  groups[world.id(0, 1)] = "Rebels";
  const troop = world.stand("Aland", 0, 0);
  world.order({ owner: "Aland", kind: "take", units: [troop.id], regions: [world.id(0, 1)] });
  const result = world.run(20);
  assert.equal(result.holder(0, 1), "Aland");
  assert.deepEqual(result.flips.map((flip) => [flip.kind, flip.from, flip.to]), [["groupRelease", "Rebels", "Aland"]]);
  // And the Rebels, taking a region of Aland's, take it into their area: the land stays Aland's.
  // (Two bands of them: nothing supplies a rising, and one alone paints too narrow a strip to cover a region
  // before what it carries runs out.)
  const rising = worldOf({ layout: ["AA"], legend, wars: [war("Aland", "Rebels")], groupOwners: { Rebels: "" } });
  const bands = [0.15, -0.15].map((north) => rising.stand("Rebels", 0, 1, { north }));
  rising.order({ owner: "Rebels", kind: "take", units: bands.map((band) => band.id), regions: [rising.id(0, 1)] });
  const risen = rising.run(20);
  assert.equal(risen.holder(0, 1), "Rebels");
  assert.equal(risen.run.holders.land(rising.region(0, 1)), "Aland");
  assert.deepEqual(risen.flips.map((flip) => [flip.kind, flip.from, flip.to]), [["groupTake", "Aland", "Rebels"]]);
});

test("by rail across its own country in days, on foot where there is none", () => {
  const cross = (era) => {
    const world = worldOf({ layout: ["AAAAAAAAAA"], legend, step: 1, era });
    const troop = world.stand("Aland", 0, 0);
    world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 9) });
    const run = world.begin();
    return firstDay(run, 120, () => run.orders[0].state === "done");
  };
  const rail = cross(2);
  const foot = cross(1);
  assert.ok(rail <= 3, `about 620 km by rail: ${rail} days`);
  assert.ok(foot >= 18, `on foot: ${foot} days`);
});

test("an order knows what became of it, and a later order takes its formations", () => {
  const world = worldOf({ layout: ["AAA"], legend });
  const troops = [world.stand("Aland", 0, 0), world.stand("Aland", 0, 0, { north: 0.1 })];
  const idle = world.stand("Aland", 0, 1);
  const based = world.stand("Aland", 0, 1, { north: 0.2, mode: "station" });
  const first = world.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: world.place(0, 2) });
  const second = world.order({ owner: "Aland", kind: "hold", units: [troops[1].id] });
  assert.equal(world.forces.orders.find((order) => order.id === first.id).state, "standing", "one of its formations still follows it");
  const third = world.order({ owner: "Aland", kind: "dig", units: [troops[0].id] });
  assert.equal(world.forces.orders.find((order) => order.id === first.id).state, "stopped");
  assert.match(world.forces.orders.find((order) => order.id === first.id).reason, /superseded/);
  const result = world.run(12);
  // To hold is to defend: both dig as deep as field works go. One at ease digs nothing; one stationed builds a base.
  assert.equal(result.at(troops[0].id).works, 2);
  assert.equal(result.at(troops[1].id).works, 2);
  assert.equal(result.at(troops[1].id).mode, "defend");
  assert.equal(result.at(idle.id).works, 0);
  assert.equal(result.at(idle.id).mode, undefined, "at ease is not written into the record");
  assert.equal(result.at(based.id).works, 3);
  assert.equal(result.order(second.id).state, "standing");
  assert.equal(result.order(third.id).state, "standing");
  // Ids are never used twice, whatever is removed.
  const next = normalizeForces(result.forces).next;
  assert.ok(next > Number(third.id.slice(1)));
});

test("the same world, orders and seed give the same days, and the first days of a long run are a short run", () => {
  const build = () => {
    const world = worldOf({ layout: ["AABB", "AABB"], legend, step: 1, wars: atWar, seed: "campaign|7|1941-06-22" });
    const defenders = [world.stand("Borduria", 0, 2), world.stand("Borduria", 1, 2)];
    world.order({ owner: "Borduria", kind: "hold", units: defenders.map((troop) => troop.id) });
    const attackers = [0, 1].flatMap((row) => [-0.2, 0, 0.2].map((north) => world.stand("Aland", row, 1, { north })));
    world.order({ owner: "Aland", kind: "take", units: attackers.map((troop) => troop.id), regions: [world.id(0, 2), world.id(1, 2)] });
    return world;
  };
  const long = build().run(40);
  const again = build().run(40);
  assert.deepEqual(long.forces, again.forces);
  assert.deepEqual(long.log, again.log);
  const short = build().run(15);
  assert.deepEqual(long.log.filter((entry) => entry.day < 15), short.log);
  // Another seed is another fortune.
  const other = worldOf({ layout: ["AABB", "AABB"], legend, step: 1, wars: atWar, seed: "campaign|8|1941-06-22" });
  const d = other.stand("Borduria", 0, 2);
  const a = other.stand("Aland", 0, 2, { east: -0.1 });
  other.order({ owner: "Aland", kind: "attack", units: [a.id], target: "Borduria" });
  const same = worldOf({ layout: ["AABB", "AABB"], legend, step: 1, wars: atWar, seed: "campaign|9|1941-06-22" });
  const d2 = same.stand("Borduria", 0, 2);
  const a2 = same.stand("Aland", 0, 2, { east: -0.1 });
  same.order({ owner: "Aland", kind: "attack", units: [a2.id], target: "Borduria" });
  assert.notEqual(other.run(5).at(d.id).strength, same.run(5).at(d2.id).strength);
});

test("men asked for while a call-up is still coming in come in on their own days, not the next morning", () => {
  const kit = worldOf({ layout: ["AAAA", "AAAA"], legend, cities: [{ name: "Acity", lng: 20.75, lat: 51.75, population: 1e6, capital: true }] });
  kit.stand("Aland", 0, 0);
  const table = Array.from({ length: 60 }, (_, day) => Math.min(1, day / 60));
  const run = kit.begin({ armySizeOf: () => 500, musterOf: () => ({ table }) });
  const count = () => run.troops.filter((troop) => !troop.gone).length;
  run.callUp("Aland", 60);
  for (let day = 0; day < 45; day += 1) run.step();
  const before = count();
  run.callUp("Aland", 40);
  run.step();
  assert.ok(count() - before <= 2, `a day after asking for 40 more, ${count() - before} came`);
  assert.deepEqual(run.callups.map((callup) => callup.want), [60, 40], "two call-ups, each with its own days");
  const kept = normalizeForces(run.result().forces).callups;
  assert.equal(kept.length, 2, "and both are kept");
});

test("an order or a mode given in the run finds a country's formations however its name is written, as the story and the staffs write it", () => {
  const kit = worldOf({ layout: ["AAB"], legend, wars: atWar });
  const troop = kit.stand("Aland", 0, 0);
  const run = kit.begin();
  const order = run.give({ owner: "aland", by: "story", kind: "hold", units: [troop.id] });
  assert.ok(order, "an order given as the story spells the name");
  assert.equal(order.owner, "Aland", "kept under the name its formations carry");
  assert.equal(run.setMode(" ALAND ", [troop.id], "attack"), 1, "and a mode set the same way");
});

test("a war ended or stilled by a ceasefire is no incursion: those on the other's ground stand, defending, and their orders against him are given up", () => {
  for (const status of ["ended", "ceasefire"]) {
    const kit = worldOf({ layout: ["AABB"], legend, wars: atWar });
    const taker = kit.stand("Aland", 0, 2, { mode: "conquer" });
    const sent = kit.stand("Aland", 0, 1, { mode: "conquer" });
    kit.stand("Borduria", 0, 3, { mode: "defend" });
    const order = kit.order({ owner: "Aland", kind: "take", units: [sent.id], regions: [kit.id(0, 3)] });
    const run = kit.begin();
    run.step();
    run.setWars([war("Aland", "Borduria", { status })]);
    run.step();
    run.step();
    assert.deepEqual([...run.incursionPairs], [], `${status}: no incursion made`);
    assert.equal(run.relations.hostile("Aland", "Borduria"), false, `${status}: nobody fights on`);
    assert.deepEqual([troopOf(run, taker).mode, troopOf(run, sent).mode], ["defend", "defend"], `${status}: both stand, defending`);
    const closed = run.orders.find((entry) => entry.id === order.id);
    assert.deepEqual([closed.state, closed.reason], ["stopped", "the war it was given for is over"]);
  }
});

test("on a world of two wars, a run gone on with from a checkpoint of any morning, sent as bytes, is the run fought whole", () => {
  // (Two fronts and their staffs: ground painted across borders, leaves a border runs through halved and joined, lines
  // drawn and measured. A run gone on with keeps none of what was asked of the ground before: what it asks again must be
  // what the whole run was told, and nothing the whole run kept between its looks may outlive them.)
  const both = { ...legend, D: "Dalmatia" };
  const build = () => {
    const world = worldOf({ layout: ["AAABBB", "AAABBB", "CCCDDD", "CCCDDD"], legend: both, step: 0.5, wars: [war("Aland", "Borduria"), war("Cisland", "Dalmatia")], seed: "two-fronts" });
    const side = (owner, rows, cols) => rows.flatMap((row) => cols.flatMap((col) => [-0.2, 0.2].map((north) => world.stand(owner, row, col, { north }).id)));
    world.order({ owner: "Aland", kind: "take", units: side("Aland", [0, 1], [2]), regions: [world.id(0, 3), world.id(1, 3), world.id(1, 4)] });
    side("Borduria", [0, 1], [3]);
    world.order({ owner: "Dalmatia", kind: "take", units: side("Dalmatia", [2, 3], [3]), regions: [world.id(2, 2), world.id(3, 2), world.id(3, 1)] });
    side("Cisland", [2, 3], [2]);
    return world;
  };
  const DAYS = 12;
  const world = build();
  const inputOf = () => world.input({ staff: createStaff(), armySizeOf: () => 0, recordTracks: true, drawFills: true });
  const whole = createForcesRun(inputOf());
  const mornings = [];
  // (What the ground tells of every region, its shares, whether anybody but its holder holds any and who holds each of
  // its places, as the run has asked it day after day, and as a run made from a checkpoint asks it the first time.)
  const told = (run) => JSON.stringify(run.atlas.regions.map((_, region) => [[...run.ground.sharesOf(region)], run.ground.has(region), run.ground.namesOf(region)]));
  for (let day = 0; day < DAYS; day += 1) {
    mornings.push(v8.serialize(whole.checkpoint()));
    assert.equal(told(createForcesRun(inputOf(), v8.deserialize(mornings[day]))), told(whole), `the ground as told on day ${day}`);
    whole.step();
  }
  const end = JSON.stringify(whole.result());
  assert.ok(whole.result().flips.length + whole.ground.regions().length > 0, "the wars moved ground");
  for (let day = 1; day < DAYS; day += 1) {
    const resumed = createForcesRun(inputOf(), v8.deserialize(mornings[day]));
    assert.equal(resumed.day, day);
    while (resumed.day < DAYS) resumed.step();
    assert.equal(JSON.stringify(resumed.result()), end, `gone on with from day ${day}`);
  }
});

// A checkpoint points at the run's histories, which only grow (the ground's days, the log, the flips, the battles that
// are over), with how far each had come: copied, one on day k held k days of them, and a skip's checkpoints days² of
// them. And a run gone on with from one, kept in memory while the run it was taken of went on growing them, takes only
// as much as there was.
test("a checkpoint copies none of the run's history, and a run gone on with from one in memory is the run fought whole", () => {
  const two = { A: "Aland", B: "Borduria" };
  const world = worldOf({ layout: ["AAAABBBB", "AAAABBBB", "AAAABBBB", "AAAABBBB"], legend: two, step: 0.5, wars: [war("Aland", "Borduria")], seed: "g" });
  const sent = [];
  for (let row = 0; row < 4; row += 1) for (const col of [2, 3]) for (const north of [-0.2, 0.2]) sent.push(world.stand("Aland", row, col, { north }).id);
  for (let row = 0; row < 4; row += 1) for (const north of [-0.2, 0.2]) world.stand("Borduria", row, 4, { north });
  // (And one weak formation of Borduria's caught among them, worn to nothing in its first days: a battle over, whatever
  // the war's own battles come to.)
  world.stand("Borduria", 0, 2, { strength: 12 });
  world.order({ owner: "Aland", kind: "take", units: sent, regions: [0, 1, 2, 3].flatMap((row) => [4, 5, 6, 7].map((col) => world.id(row, col))) });
  const DAYS = 30;
  const inputOf = () => world.input({ staff: createStaff(), armySizeOf: () => 0, recordTracks: true, drawFills: true });
  const whole = createForcesRun(inputOf());
  const mornings = [];
  // (What a checkpoint holds of the histories itself, past what it points at.)
  const history = (checkpoint) => sizeOf([checkpoint.ground.days, checkpoint.grown], checkpoint.shared);
  for (let day = 0; day < DAYS; day += 1) {
    mornings.push(whole.checkpoint());
    whole.step();
  }
  assert.ok(whole.ground.daysRaw().each.length === DAYS && whole.log.length > 0, "the run made history: days and a log");
  assert.equal(history(mornings.at(-1)), history(mornings[1]), "the last morning's checkpoint holds no more of the history than the first's");
  // (A battle over is pointed at as it is: it is never fought in again.)
  const over = whole.battles.filter((battle) => battle.to < DAYS - 2);
  assert.ok(over.length > 0 && over.every((battle) => mornings.at(-1).shared.includes(battle)), "battles over, pointed at");
  const end = JSON.stringify(whole.result());
  for (const day of [1, 12, 25]) {
    const resumed = createForcesRun(inputOf(), mornings[day]);
    while (resumed.day < DAYS) resumed.step();
    assert.equal(JSON.stringify(resumed.result()), end, `gone on with from day ${day}`);
  }
// (And again from one already gone on from: a checkpoint is never changed by the runs made from it.)
  const again = createForcesRun(inputOf(), mornings[3]);
  while (again.day < DAYS) again.step();
  assert.equal(JSON.stringify(again.result()), end);
});

test("a broken formation's place to fall back to is kept while its refuge is the same place, gone on with from a checkpoint sent as bytes as in the run fought whole", () => {
  // (A refuge is a region's own middle, the map's: a checkpoint copies it, and a run gone on with, told the map's own
  // middle again, took it for another refuge and chose its place to fall back to anew. tasks.js samePlace)
  const world = worldOf({ layout: ["AABB", "AABB"], legend, step: 1, wars: atWar });
  const broken = world.stand("Aland", 0, 1, { east: 0.3 });
  for (const north of [-0.2, 0.2]) world.stand("Borduria", 0, 2, { east: -0.2, north });
  const home = world.region(1, 0);
  const tell = (run) => {
    const troop = run.troops.find((one) => one.id === broken.id);
    troop.out = true;
    troop.refuge = run.atlas.regions[home].at;
  };
  const whole = world.begin({ armySizeOf: () => 0 });
  tell(whole);
  whole.step();
  const resumed = createForcesRun(world.input({ armySizeOf: () => 0 }), v8.deserialize(v8.serialize(whole.checkpoint())));
  for (const run of [whole, resumed]) {
    tell(run);
    run.step();
  }
  const placeOf = (run) => run.troops.find((one) => one.id === broken.id).backTo.place;
  assert.deepEqual(placeOf(resumed), placeOf(whole));
  assert.equal(JSON.stringify(resumed.result()), JSON.stringify(whole.result()));
});

test("a call-up is a claim on men: what its people cannot give is given up and said, what is claimed is not spent on replacements, and nothing is counted that will not come", async () => {
  const { MEN_PER_FORMATION } = await import("./constants.js");
  const { strengthOdds } = await import("./staff.js");
  const world = worldOf({ layout: ["AAAABBBB"], legend: { A: "Aland", B: "Borduria" }, wars: [war("Aland", "Borduria")], era: 2 });
  for (let at = 0; at < 3; at += 1) world.stand("Aland", 0, 1, { north: (at - 1) * 0.12 });
  for (let at = 0; at < 6; at += 1) world.stand("Borduria", 0, 6, { north: ((at % 3) - 1) * 0.12, east: (Math.floor(at / 3) - 0.5) * 0.15 });
  // Its people can give two formations more, and it is asked for ten (as a player's call-up of an old save was).
  const run = world.begin({ armySizeOf: () => 50, menLeft: (owner) => (owner === "Aland" ? 2 * MEN_PER_FORMATION[2] : Infinity) });
  run.callups.push({ owner: "Aland", since: "d0", want: 10, raised: 0, began: 0 });
  run.step();
  assert.ok(run.log.some((entry) => entry.k === "call-up cut" && entry.owner === "Aland" && entry.count === 8 && entry.why === "people"), "the eight its people cannot give are given up, and said");
  assert.ok(run.callups.every((callup) => callup.want - callup.raised <= 2));
  for (let day = 0; day < 60; day += 1) run.step();
  assert.deepEqual(run.result().forces.callups, [], "it is over once its men have come");
  assert.equal(run.troops.filter((troop) => !troop.gone && troop.owner === "Aland").length, 5);
  assert.ok(strengthOdds(run, "Aland") < 1, `the odds are what stands, five against six: ${strengthOdds(run, "Aland")}`);
  // What a call-up has claimed is not spent on replacements meanwhile: one formation worn down, the claim still comes in whole.
  const worn = worldOf({ layout: ["AAAA"], legend: { A: "Aland" }, era: 2 });
  worn.stand("Aland", 0, 1, { strength: 50 });
  const quiet = worn.begin({ armySizeOf: () => 50, menLeft: () => 2 * MEN_PER_FORMATION[2] });
  assert.equal(quiet.callUp("Aland", 2), 2);
  for (let day = 0; day < 60; day += 1) quiet.step();
  assert.equal(quiet.troops.filter((troop) => !troop.gone).length, 3, "both called up came");
  assert.equal(quiet.troops[0].strength, 50, "and no man of theirs went to the worn one");
});

test("a call-up of a country with no ground left to form up on is given up, and said", () => {
  const world = worldOf({ layout: ["AB"], legend: { A: "Aland", B: "Borduria" }, wars: [war("Aland", "Borduria")], control: { "A0-0": "Borduria" } });
  world.stand("Aland", 0, 1);
  const run = world.begin({ armySizeOf: () => 50 });
  run.callups.push({ owner: "Aland", since: "d0", want: 4, raised: 0, began: 0 });
  run.step();
  assert.deepEqual(run.callups, []);
  assert.ok(run.log.some((entry) => entry.k === "call-up cut" && entry.why === "ground" && entry.count === 4));
});

test("the terrain level of each region is the hardest drawn area its inside place lies in (terrainOf, read by the Workshop's Ground tab too)", async () => {
  const { terrainOf } = await import("./run.js");
  const world = worldOf({ layout: ["AAAA"], legend: { A: "Aland" }, step: 1 });
  const at = (column) => world.atlas.regions[world.region(0, column)].at;
  const around = (column, pad = 0.4) => [[at(column)[0] - pad, at(column)[1] - pad], [at(column)[0] + pad, at(column)[1] - pad], [at(column)[0] + pad, at(column)[1] + pad], [at(column)[0] - pad, at(column)[1] + pad]];
  const levels = terrainOf(world.atlas, [{ level: 4, rings: [around(1)] }, { level: 7, rings: [around(1, 0.2)] }, { level: 0, rings: [around(2)] }]);
  assert.equal(levels.length, world.atlas.regions.length);
  assert.equal(levels[world.region(0, 0)], 0);
  assert.equal(levels[world.region(0, 1)], 7, "the hardest of the two");
  assert.equal(levels[world.region(0, 2)], 0, "level 0 is no hard ground");
});
