/*! Open Historia — forces: the war in the air, and the troops carried by sea and air (tests) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/air.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { AIR_INTERDICT, AIR_SUPPORT, launchWings } from "./airWar.js";
import { airlift, airliftMost, storyBomb, yearOf } from "./air.js";
import { carryOutStoryOrder } from "./storyOrders.js";
import { forceOrderLine, readForceOrder } from "../forceOrders.js";
import { normalizeUnitTypes } from "../unitTypes.js";
import { setTypes } from "../unitTypeSets.js";
import { war, worldOf } from "./testKit.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";

const legend = { A: "Aland", B: "Borduria", I: "Isla" };
const land = () => ["AAAABBBB", "AAAABBBB", "AAAABBBB"];
const strait = () => ["AA~~~~~~~~II", "AA~~~~~~~~II", "AA~~~~~~~~II"];
const hit = (hits, power, reach = 0) => ({ hits, power, reach });
const mission = (kind, to) => ({ kind, to, by: "player", state: "standing" });
// The types of a test: a fighter, a bomber, a flak battery, a carrier and its air group, a plain warship.
const types = normalizeUnitTypes([
  { name: "Fighter", base: "air", role: "fighter", range: 600, weapons: [hit("aircraft", 1.2), hit("troops", 0.3)], sees: { aircraft: 150, ships: 100 } },
  { name: "Bomber", base: "air", role: "bomber", range: 900, weapons: [hit("troops", 1), hit("bases", 1)], sees: { ships: 100 } },
  { name: "Torpedo bomber", base: "air", role: "strike", range: 600, weapons: [hit("ships", 1.6)], sees: { ships: 300 } },
  { name: "Deck strike", base: "air", role: "strike", range: 500, basing: "deck", weapons: [hit("ships", 1.6), hit("troops", 0.6)], sees: { ships: 300 } },
  { name: "Airlifter", base: "air", role: "transport", range: 2000, carries: { what: "troops", count: 3 } },
  { name: "Flak", base: "garrison", weapons: [hit("aircraft", 2, 20)], ground: 0 },
  { name: "Cruiser", base: "naval", role: "capital", pace: 500, share: 1, weapons: [hit("ships", 1, 150)], sees: { ships: 300 } },
  { name: "Carrier", base: "naval", role: "carrier", pace: 500, weapons: [hit("aircraft", 0.5, 20)], sees: { ships: 300, aircraft: 150 }, carries: { what: "aircraft", count: 2 } },
]);
const id = (name) => types.find((type) => type.name === name).id;
const input = (more = {}) => ({ arms: false, unitTypes: types, ...more });

test("changes of supply keep orders and positions, reach all three services, and apply to new wings", t => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const soldier = world.stand("Aland", 0, 0);
  world.stand("Isla", 1, 10);
  world.order({ owner: "Aland", kind: "take", units: [soldier.id], regions: [world.id(1, 1)] });
  world.fleet("Aland", 0, 2, { unitType: id("Cruiser") });
  world.wing("Aland", 0, 0, { unitType: id("Fighter") });
  let factor = 1;
  const run = world.begin(input({ qualityOf: () => factor, seaWorthOf: () => .9 * factor, airOf: () => .8 * factor }));
  t.after(() => run.release());
  const land = run.troops[0], ship = run.fleets[0];
  const order = [land.orderId, land.lng, land.lat, land.strength, land.stock];
  assert.ok(order[0]);
  assert.deepEqual(carryOutStoryOrder(run, `raise~Aland~1~${world.id(1, 1)}~Bomber`), { done: true, laid: 1 });
  for (const scale of [.8, .8, 1, .95, 1]) {
    factor = scale;
    run.refreshReadiness(new Set(["aland"]));
    if (run.hangars.length) {
      run.day = run.hangars[0].began + run.hangars[0].days;
      launchWings(run);
    }
    assert.equal(run.wings.length, 2);
    assert.deepEqual([land.quality, ship.quality, ...run.wings.map(wing => wing.quality)], [scale, .9 * scale, .8 * scale, .8 * scale]);
    assert.deepEqual([land.orderId, land.lng, land.lat, land.strength, land.stock], order);
    assert.equal(run.troops[1].quality, 1);
  }
});

// Aland's two formations attack Borduria's two, with what flies over them.
const attack = (days, wings = []) => {
  const world = worldOf({ layout: ["AAAABBBB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const attackers = [world.stand("Aland", 0, 2), world.stand("Aland", 0, 3)];
  const defenders = [world.stand("Borduria", 0, 4), world.stand("Borduria", 0, 5)];
  world.order({ owner: "Aland", kind: "take", units: attackers.map((troop) => troop.id), regions: [world.id(0, 7)] });
  for (const [owner, col, kind, to] of wings) world.wing(owner, 0, col, { unitType: id(kind), kind: kind === "Bomber" ? "bomber" : "fighter", mission: mission("support", world.place(0, to)) });
  const result = world.run(days, input({ players: ["Aland", "Borduria"] }));
  const left = (troops) => troops.reduce((sum, troop) => sum + (result.at(troop.id)?.strength ?? 0), 0);
  return { world, result, attackers: left(attackers), defenders: left(defenders) };
};

test("the side that holds the sky over its army fights the harder: its enemy loses more and it less, and the same war is the same war", () => {
  const bare = attack(12);
  const winged = attack(12, [["Aland", 1, "Fighter", 3], ["Aland", 0, "Fighter", 3]]);
  assert.ok(winged.defenders < bare.defenders, `Borduria kept ${winged.defenders} under Aland's sky, ${bare.defenders} under none`);
  assert.ok(winged.attackers >= bare.attackers, `Aland kept ${winged.attackers} with its wings, ${bare.attackers} without`);
  assert.ok(winged.result.forces.paths.some((path) => path.k === "support" && path.o === "Aland"), "its missions are drawn as paths");
  assert.deepEqual(attack(12, [["Aland", 1, "Fighter", 3], ["Aland", 0, "Fighter", 3]]).result.forces.wings, winged.result.forces.wings);
});

test("a path is drawn for an attack or a fight that happened, never for a routine flight: at peace nothing is drawn, and a patrol that meets nobody draws none", () => {
  const flown = (wars) => {
    const world = worldOf({ layout: land(), legend, step: 1, wars });
    for (const row of [0, 1, 2]) world.stand("Borduria", row, 5);
    world.wing("Aland", 1, 1, { unitType: id("Fighter"), mission: mission("patrol", world.place(1, 3)) });
    world.wing("Aland", 0, 1, { unitType: id("Bomber"), kind: "bomber", mission: mission("strike", world.place(0, 5)) });
    world.wing("Aland", 2, 1, { unitType: id("Fighter"), mission: mission("support", world.place(2, 5)) });
    return world.run(3, input({ players: ["Aland", "Borduria"] })).forces.paths;
  };
  assert.deepEqual(flown([]), [], "at peace: no strike, no support, no patrol drawn");
  const atWar = flown([war("Aland", "Borduria")]);
  assert.ok(atWar.some((path) => path.k === "strike") && atWar.some((path) => path.k === "support"), "at war the strike and the support are drawn");
  assert.ok(!atWar.some((path) => path.k === "patrol"), "a patrol over its own ground that met no enemy is not");
});

test("close support and interdiction are by superiority and cover, never more than their most", () => {
  const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  for (const row of [0, 1, 2]) world.stand("Aland", row, 3);
  for (const row of [0, 1, 2]) world.stand("Borduria", row, 4);
  world.wing("Aland", 1, 1, { unitType: id("Fighter"), mission: mission("support", world.place(1, 3)) });
  world.wing("Aland", 1, 1, { unitType: id("Fighter"), mission: mission("interdict", world.place(1, 4)) });
  const run = world.begin(input({ players: ["Aland", "Borduria"] }));
  run.step();
  const own = run.troops.filter((troop) => troop.owner === "Aland" && troop.airPunch > 1);
  const theirs = run.troops.filter((troop) => troop.owner === "Borduria" && troop.airLegs < 1);
  assert.ok(own.length > 0 && theirs.length > 0, "Aland holds the sky over its troops, and slows Borduria's");
  for (const troop of own) assert.ok(troop.airPunch <= 1 + AIR_SUPPORT + 1e-9);
  for (const troop of theirs) assert.ok(troop.airLegs >= 1 - AIR_INTERDICT - 1e-9);
});

test("fighters on patrol over a target set on the bombers that come, and flak fires on them: what gets through hits less", () => {
  const raid = ({ fighters = 0, flak = false } = {}) => {
    const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
    const target = world.stand("Borduria", 1, 6);
    if (flak) world.stand("Borduria", 1, 6, { unitType: id("Flak"), kind: "garrison" });
    const bomber = world.wing("Aland", 1, 0, { unitType: id("Bomber"), kind: "bomber", mission: mission("strike", world.place(1, 6)) });
    for (let at = 0; at < fighters; at += 1) world.wing("Borduria", 1, 7, { unitType: id("Fighter"), mission: mission("patrol", world.place(1, 6)) });
    const result = world.run(3, input({ players: ["Aland", "Borduria"] }));
    return { target: 100 - (result.at(target.id)?.strength ?? 0), bomber: result.forces.wings.find((wing) => wing.id === bomber.id)?.strength ?? 0 };
  };
  const open = raid();
  const defended = raid({ fighters: 2 });
  const flak = raid({ flak: true });
  assert.ok(open.target > 0, "unopposed, the bombs fell");
  assert.ok(defended.bomber < open.bomber && defended.target < open.target, `under fighters the bomber kept ${defended.bomber} and did ${defended.target}`);
  assert.ok(flak.bomber < open.bomber, "the flak hurt it");
});

// CUTTING SUPPLY (airWar.js): a wing sent to cut supply sets back the enemy's line through the region it is sent to.
const cut = ({ fighters = 0, at = [1, 6], days = 1, once = false, weather = null } = {}) => {
  const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  world.stand("Aland", 1, 3);
  const front = world.stand("Borduria", 1, 4);
  const bomber = world.wing("Aland", 1, 0, { unitType: id("Bomber"), kind: "bomber", mission: { ...mission("supply", world.place(...at)), ...(once ? { once: true } : {}) } });
  for (let k = 0; k < fighters; k += 1) world.wing("Borduria", 1, 7, { unitType: id("Fighter"), mission: mission("patrol", world.place(...at)) });
  const run = world.begin(input({ players: ["Aland", "Borduria"] }));
  if (weather) run.weatherAt = weather;
  const levels = [];
  for (let day = 0; day < days; day += 1) {
    run.step();
    levels.push(run.level[world.region(...at)]);
  }
  return { world, run, levels, front, bomber };
};

test("a wing sent to cut supply sets back the enemy's line in the region it is sent to, and the strike is drawn as a path to it", () => {
  const { run, levels, bomber } = cut();
  assert.ok(levels[0] < 1, `the line was set back to ${levels[0]}`);
  const path = run.airPaths.find((entry) => entry.k === "supply");
  assert.ok(path && path.o === "Aland" && path.v === "Borduria" && path.r === "hit" && path.by === bomber.id, "drawn from its base to the line, a hit");
  assert.ok(run.wings.find((wing) => wing.id === bomber.id).ready < 100 || run.day > 0, "it flew");
  // The same war is the same war.
  assert.deepEqual(cut().levels, levels);
});

test("a cut line is laid again by its holder, day by day, once nobody strikes it", () => {
  const { levels } = cut({ once: true, days: 10 });
  assert.ok(levels[0] < 1, "cut on the first day");
  for (let day = 1; day < levels.length; day += 1) assert.ok(levels[day] >= levels[day - 1], `day ${day}: ${levels[day]} after ${levels[day - 1]}`);
  assert.equal(levels.at(-1), 1, "laid in full again");
});

test("a cut line holds back the supply of those it fed: troops in a region whose line feeds nobody are fed the less", () => {
  const fedIn = (strike) => {
    const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
    world.stand("Aland", 1, 1);
    const troop = world.stand("Borduria", 1, 6);
    world.wing("Aland", 1, 0, { unitType: id("Bomber"), kind: "bomber", mission: mission(strike ? "supply" : "patrol", world.place(1, 6)) });
    world.wing("Aland", 1, 0, { unitType: id("Bomber"), kind: "bomber", mission: mission(strike ? "supply" : "patrol", world.place(1, 6)) });
    const run = world.begin(input({ players: ["Aland", "Borduria"] }));
    run.step();
    run.step();
    return run.troops.find((entry) => entry.id === troop.id).feed;
  };
  const plain = fedIn(false);
  const struck = fedIn(true);
  assert.ok(struck < plain, `fed ${struck} on a cut line, ${plain} on a whole one`);
});

test("cutting supply pays as any strike: his fighters set on the bombers and less gets through; weather that grounds them grounds them", () => {
  const open = cut();
  const defended = cut({ fighters: 2 });
  assert.ok(defended.levels[0] > open.levels[0], `under his fighters the line kept ${defended.levels[0]}, unopposed ${open.levels[0]}`);
  const grounded = cut({ weather: () => ({ air: 0 }) });
  assert.equal(grounded.levels[0], 1);
  assert.equal(grounded.run.airPaths.length, 0);
});

test("only an enemy's line is cut: on its own side's ground the strike falls on nothing, and nothing is drawn", () => {
  const own = cut({ at: [1, 2] });
  assert.equal(own.levels[0], 1);
  assert.ok(!own.run.airPaths.some((path) => path.k === "supply"));
});

test("a wing with nothing to bomb a line with cannot cut supply", async () => {
  const { cutsSupply } = await import("./airWar.js");
  const { armsReader } = await import("./arms.js");
  const arms = armsReader(types);
  assert.equal(cutsSupply(arms.of(id("Torpedo bomber"))), false);
  assert.equal(cutsSupply(arms.of(id("Bomber"))), true);
});

test("the story may send wings to cut supply, as an air line's aim", () => {
  const order = readForceOrder("air~Aland~2~region: Bx~supply");
  assert.equal(order?.aim, "supply");
});

test("weather that grounds aircraft grounds them: nobody flies, nobody holds the sky", () => {
  const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  world.stand("Aland", 1, 3);
  world.stand("Borduria", 1, 4);
  world.wing("Aland", 1, 1, { unitType: id("Bomber"), kind: "bomber", mission: mission("strike", world.place(1, 4)) });
  const run = world.begin(input({ players: ["Aland", "Borduria"] }));
  run.weatherAt = () => ({ air: 0 });
  run.step();
  assert.ok(run.troops.every((troop) => troop.airPunch === 1 && troop.airLegs === 1));
  assert.equal(run.airPaths.length, 0);
});

test("a strike on an airfield sets back the wings on it; a field taken sends its wings to their side's nearest, and with none they are lost", () => {
  const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  const field = world.place(1, 6);
  const theirs = world.wing("Borduria", 1, 6, { unitType: id("Fighter"), base: field, mission: { kind: "grounded", by: "player" } });
  world.wing("Aland", 1, 1, { unitType: id("Bomber"), kind: "bomber", mission: mission("strike", field) });
  const result = world.run(2, input({ players: ["Aland", "Borduria"] }));
  assert.ok(result.forces.wings.find((wing) => wing.id === theirs.id).ready < 100, "its readiness fell");

  const probe = worldOf({ layout: land(), legend, step: 1 });
  const lost = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")], control: Object.fromEntries([0, 1, 2].flatMap((row) => [4, 5, 6, 7].map((col) => [probe.id(row, col), "Aland"]))) });
  const homeless = lost.wing("Borduria", 1, 6, { unitType: id("Fighter"), mission: { kind: "grounded", by: "player" } });
  const after = lost.run(1, input({ players: ["Aland", "Borduria"] }));
  assert.equal(after.forces.wings.find((wing) => wing.id === homeless.id), undefined, "Borduria holds no airfield: its wing is lost");
  assert.ok(after.log.some((entry) => entry.k === "wing lost"));
});

test("aircraft strike only ships their side has found, and a carrier's air group flies from wherever the carrier lies", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const target = world.fleet("Isla", 1, 7, { unitType: id("Cruiser"), kind: "capital", port: world.place(1, 9) });
  world.wing("Aland", 1, 1, { unitType: id("Torpedo bomber"), kind: "strike", mission: mission("ships", world.place(1, 7)) });
  const struck = world.run(2, input({ players: ["Aland", "Isla"] }));
  assert.ok(struck.fleet(target.id).strength < 100, "found by the bomber's own eyes over the place, the cruiser was hit");
  assert.ok(struck.forces.paths.some((path) => path.k === "ships" && path.r === "hit"));

  const far = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const unseen = far.fleet("Isla", 1, 8, { unitType: id("Cruiser"), kind: "capital", port: far.place(1, 9) });
  far.wing("Aland", 1, 1, { unitType: id("Torpedo bomber"), kind: "strike", mission: mission("ships", far.place(1, 2)) });
  assert.equal(far.run(2, input({ players: ["Aland", "Isla"] })).fleet(unseen.id).strength, 100, "a fleet nobody found is not struck");

  const sea = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const carrier = sea.fleet("Aland", 1, 6, { unitType: id("Carrier"), kind: "carrier", port: sea.place(1, 1) });
  const prey = sea.fleet("Isla", 1, 8, { unitType: id("Cruiser"), kind: "capital", port: sea.place(1, 9) });
  const group = sea.wing("Aland", 1, 0, { unitType: id("Deck strike"), kind: "strike", deck: carrier.id, mission: mission("ships", sea.place(1, 8)) });
  const result = sea.run(2, input({ players: ["Aland", "Isla"] }));
  assert.ok(result.fleet(prey.id).strength < 100, "beyond its range of the coast, but not of its carrier");
  assert.ok(result.forces.paths.some((path) => path.by === group.id && path.f[0] > sea.place(1, 4)[0]), "its path runs from the carrier");
});

test("an F-22 in a scenario of galleys works: what can fly is the scenario's to say, and it strikes the galleys", () => {
  const galleys = setTypes("oar-and-ram");
  const raptor = normalizeUnitTypes([{ name: "F-22 Raptor", base: "air", role: "fighter", range: 2000, weapons: [hit("aircraft", 3), hit("ships", 1.2)], sees: { aircraft: 400, ships: 300 }, seen: "low" }]);
  const all = [...galleys, ...raptor];
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")], date: "-0480-09-20" });
  const trireme = world.fleet("Isla", 1, 7, { unitType: all.find((type) => type.role === "capital").id, kind: "capital", port: world.place(1, 9) });
  world.wing("Aland", 1, 0, { unitType: raptor[0].id, mission: mission("ships", world.place(1, 7)) });
  const result = world.run(3, { arms: false, unitTypes: all, players: ["Aland", "Isla"] });
  assert.ok((result.fleet(trireme.id)?.strength ?? 0) < 100, "the galley was struck from the air");
});

test("a formation crosses the sea only carried: with no ships to spare it waits at the quay, with transports it sails", () => {
  const voyage = (more, fleets = 0) => {
    const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
    const troops = [world.stand("Aland", 0, 1), world.stand("Aland", 2, 1)];
    world.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [world.id(1, 10)] });
    for (let at = 0; at < fleets; at += 1) world.fleet("Aland", 1, 1, { kind: "transports" });
    const result = world.run(12, more);
    return troops.map((troop) => result.at(troop.id)).filter((troop) => troop && troop.lng > world.place(1, 5)[0]).length;
  };
  assert.equal(voyage({ navies: true }), 0);
  assert.equal(voyage({ navies: true }, 1), 2);
  assert.equal(voyage({}), 2);
  assert.equal(voyage({ seaWorthOf: () => 0 }), 0);
});

test("a formation at the quay of a country with no ships at all is stuck there, and its order is given up saying why", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const troops = [world.stand("Aland", 0, 1), world.stand("Aland", 2, 1)];
  const order = world.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [world.id(1, 10)] });
  const result = world.run(12, { navies: true, players: ["Aland"] });
  const given = result.order(order.id);
  assert.equal(given.state, "stopped");
  assert.equal(given.reason, ORDER_REASON_TEXTS.noShips);
});

test("troops at sea are caught by the enemy's aircraft that reach and find them, the more by those sent against shipping, the less with cover", () => {
  const crossing = (wings) => {
    const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
    const troops = [world.stand("Aland", 0, 1), world.stand("Aland", 1, 1), world.stand("Aland", 2, 1)];
    world.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [world.id(1, 10)] });
    for (const [owner, kind] of wings) world.wing(owner, 1, owner === "Isla" ? 11 : 0, { unitType: id("Torpedo bomber"), kind: "strike", mission: mission(kind, world.place(1, 6)) });
    const result = world.run(12, input({ players: ["Aland", "Isla"] }));
    return { lost: troops.reduce((sum, troop) => sum + 100 - (result.at(troop.id)?.strength ?? 0), 0), caught: result.log.filter((entry) => entry.k === "intercepted").length };
  };
  const none = crossing([]);
  const hunters = crossing([["Isla", "ships"], ["Isla", "ships"]]);
  const covered = crossing([["Isla", "ships"], ["Isla", "ships"], ["Aland", "patrol"], ["Aland", "patrol"]]);
  assert.equal(none.caught, 0);
  assert.ok(hunters.lost > none.lost, `hunted they lost ${hunters.lost}`);
  assert.ok(covered.lost <= hunters.lost, `covered lost ${covered.lost}, uncovered ${hunters.lost}`);
});

test("formations are flown by the wings that carry troops, so many at a time, and land where they were sent", () => {
  const flight = (lifters) => {
    const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
    const troops = [0, 1, 2, 0].map((row, at) => world.stand("Aland", row, at === 3 ? 1 : 0));
    for (let at = 0; at < lifters; at += 1) world.wing("Aland", 1, 0, { unitType: id("Airlifter"), kind: "transport" });
    const run = world.begin(input({ players: ["Aland", "Isla"] }));
    const place = { region: world.region(1, 10), at: world.place(1, 10) };
    const sent = airlift(run, "Aland", run.troops.filter((troop) => troop.owner === "Aland"), place);
    const most = airliftMost(run, "Aland");
    for (let day = 0; day < 4; day += 1) run.step();
    const result = run.result();
    const landed = troops.filter((troop) => result.forces.formations.find((row) => row.id === troop.id)?.lng > world.place(1, 8)[0]).length;
    return { sent, landed, most };
  };
  const none = flight(0);
  assert.equal(none.sent.flown.length, 0);
  assert.match(none.sent.reason, /no aircraft/);
  const one = flight(1);
  assert.equal(one.most, 3);
  assert.equal(one.sent.flown.length, 3);
  assert.equal(one.landed, 3);
  assert.equal(yearOf("-0500-01-01"), -500);
});

test("the story's air lines send a country's wings of the type it names to the mission it says, move them, and fly its formations", () => {
  assert.deepEqual(readForceOrder("air~Aland~all~region: B0-5~strike"), { op: "air", country: "Aland", count: 0, aim: "strike", place: "region: B0-5" });
  assert.deepEqual(readForceOrder("air~Aland~2~region: B0-5~ships~Torpedo bomber"), { op: "air", country: "Aland", count: 2, aim: "ships", place: "region: B0-5", kind: "Torpedo bomber" });
  assert.equal(forceOrderLine(readForceOrder("air~Aland~2~~grounded")), "air~Aland~2~~grounded");
  assert.equal(readForceOrder("fleet~Aland~all~region: B0-5~bombard").aim, "bombard");
  const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  world.stand("Aland", 1, 0);
  world.stand("Aland", 0, 0);
  world.stand("Borduria", 1, 6);
  const bomber = world.wing("Aland", 1, 1, { unitType: id("Bomber"), kind: "bomber" });
  const fighter = world.wing("Aland", 1, 1, { unitType: id("Fighter") });
  world.wing("Aland", 1, 1, { unitType: id("Airlifter"), kind: "transport" });
  const run = world.begin(input());
  const target = `${world.id(1, 6)}`;
  const told = carryOutStoryOrder(run, `air~Aland~all~${target}~strike~Bomber`);
  assert.equal(told.done, true, JSON.stringify(told));
  assert.equal(run.wings.find((wing) => wing.id === bomber.id).mission.kind, "strike");
  assert.equal(run.wings.find((wing) => wing.id === fighter.id).mission, null, "only the type it named");
  assert.equal(carryOutStoryOrder(run, `air~Aland~all~${target}~strike~Zeppelin`).done, false);
  assert.equal(carryOutStoryOrder(run, `air~Borduria~all~${target}~support`).done, false, "Borduria has no air force");
  const moved = carryOutStoryOrder(run, `air~Aland~1~${world.id(0, 3)}~base~Fighter`);
  assert.equal(moved.done, true);
  assert.ok(run.wings.find((wing) => wing.id === fighter.id).baseLng > world.place(0, 2)[0], "moved to the airfield nearest there");
  // A raise may name an air type: aircraft laid down, ready when their type's days are done.
  assert.deepEqual(carryOutStoryOrder(run, `raise~Aland~2~${world.id(1, 1)}~Bomber`), { done: true, laid: 2 });
  assert.equal(run.hangars.length, 2);
  const flown = carryOutStoryOrder(run, `airlift~Aland~1~${world.id(1, 5)}`);
  assert.equal(flown.done, true);
  for (let day = 0; day < 3; day += 1) run.step();
  assert.ok(run.troops.some((troop) => troop.owner === "Aland" && troop.region === world.region(1, 5)), "the flown formation landed");
});

test("a country nobody plays gives its wings missions from one look at the war: its fighters hold the sky over its front, its bombers strike", () => {
  const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  for (const row of [0, 1, 2]) world.stand("Aland", row, 3);
  for (const row of [0, 1, 2]) world.stand("Borduria", row, 4);
  world.wing("Aland", 1, 0, { unitType: id("Fighter") });
  world.wing("Aland", 1, 0, { unitType: id("Bomber"), kind: "bomber" });
  const played = world.wing("Aland", 1, 0, { unitType: id("Bomber"), kind: "bomber", mission: { kind: "grounded", by: "player" } });
  const run = world.begin(input());
  run.step();
  const kinds = run.wings.filter((wing) => wing.id !== played.id).map((wing) => wing.mission?.kind).sort();
  assert.ok(kinds.every(Boolean), `every wing has a mission: ${kinds}`);
  assert.ok(kinds.some((kind) => kind === "patrol" || kind === "support"));
  assert.equal(run.wings.find((wing) => wing.id === played.id).mission.kind, "grounded", "a player's order stands");
});

test("a fleet sent to hunt goes after the enemy's troops at sea, and cuts them up", () => {
  const voyage = (hunting) => {
    const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
    const troops = [world.stand("Aland", 0, 1), world.stand("Aland", 2, 1)];
    world.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [world.id(1, 10)] });
    const hunter = world.fleet("Isla", 0, 9, { kind: "escorts" });
    world.forces.fleets.find((entry) => entry.id === hunter.id).order = hunting
      ? { kind: "hunt", to: world.place(1, 6), by: "player", state: "standing" }
      : { kind: "port", by: "player", state: "standing" };
    const result = world.run(12);
    return troops.reduce((sum, troop) => sum + 100 - (result.at(troop.id)?.strength ?? 0), 0);
  };
  assert.ok(voyage(true) > voyage(false));
});

test("the designer's airfields: one added where there is no town, a town's taken away, and an air unit put on a ship's deck goes aboard its carrier", async () => {
  const { airfieldsOf, wingsFromUnits } = await import("./airForces.js");
  const { withFleets } = await import("./state.js");
  const world = worldOf({ layout: land(), legend, step: 1 });
  const holderOf = (region) => world.map.owners.get(world.atlas.regions[region].id);
  const cities = [{ name: "Westport", lng: 20.3, lat: 51.6, population: 9 }, { name: "Midtown", lng: 22.5, lat: 51.5, population: 5 }];
  const marks = [{ lng: 21.5, lat: 50.5 }, { lng: 22.5, lat: 51.5, off: true }];
  const fields = airfieldsOf(world.atlas, "Aland", { cities, holderOf, marks });
  assert.deepEqual(fields, [[21.5, 50.5], [20.3, 51.6]], "the designer's field first, Westport's, and none at Midtown");
  // An air unit on a ship's deck, carried over onto the carrier that ship is now.
  const [forces] = withFleets(world.forces, [{ owner: "Aland", kind: "carrier", unitType: id("Carrier"), lng: 19.5, lat: 50.5, port: [19.5, 50.5] }]);
  const units = [{ id: "ship", type: "naval", ownerCode: "Aland", lng: 19.6, lat: 50.5, strength: 100 }, { id: "group", type: "air", ownerCode: "Aland", unitType: id("Deck strike"), lng: 19.6, lat: 50.5, strength: 80, deck: "ship", name: "Deck group" }];
  const [next, count] = wingsFromUnits(forces, { atlas: world.atlas, units, cities, holderOf, unitTypes: types, marks });
  assert.equal(count, 1);
  assert.equal(next.wings[0].deck, next.fleets[0].id, "aboard the carrier");
  // In a run the designer's marks are the airfields too: a wing whose field is taken goes to the added one.
  const run = world.begin({ ...input({ players: ["Aland", "Borduria"] }), airfields: marks });
  assert.deepEqual((await import("./airWar.js")).nearestAirfield(run, "Aland", [21.4, 50.4]), [21.5, 50.5]);
});

test("an event's strike is flown that day only: the mission is done that evening and the wing is its staff's again", () => {
  const world = worldOf({ layout: ["AAABBB", "AAABBB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const wing = world.wing("Aland", 0, 0, { unitType: id("Bomber"), kind: "bomber" });
  for (let at = 0; at < 4; at += 1) world.stand("Borduria", at % 2, 4 + (at % 2));
  const run = world.begin(input({ players: ["Aland", "Borduria"] }));
  assert.equal(storyBomb(run, { owner: "Aland", place: { at: world.place(0, 4) }, count: 1 }), true);
  const flown = [];
  for (let day = 0; day < 6; day += 1) {
    run.step();
    const now = run.wings.find((entry) => entry.id === wing.id);
    if (now.flew) flown.push(day);
    assert.notEqual(now.mission?.state, "standing", `day ${day}: the strike stands no more`);
  }
  assert.deepEqual(flown, [0], "flown on its day");
  const result = run.result();
  assert.deepEqual((result.forces.paths ?? []).filter((path) => path.k === "strike").map((path) => path.d), [0]);
  const kept = result.forces.wings.find((entry) => entry.id === wing.id);
  assert.equal(kept.mission.state, "done");
  assert.ok(kept.ready > 90, `rested since: ${kept.ready}`);
});

test("an airlift takes up only formations within reach of a transport wing's base, to a place within its reach, and the wing flies the sortie", () => {
  const lifter = normalizeUnitTypes([{ name: "Short lifter", base: "air", role: "transport", range: 600, carries: { what: "troops", count: 3 } }]);
  // Aland's lifter at the far west of a long land; its formations at the east end of it; Borduria far over the sea.
  const world = worldOf({ layout: ["AAAAAAAAAA" + "~".repeat(28) + "BB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const wing = world.wing("Aland", 0, 0, { unitType: lifter[0].id, kind: "transport" });
  const far = world.stand("Aland", 0, 9);
  const near = world.stand("Aland", 0, 2);
  const run = world.begin({ arms: false, unitTypes: lifter, players: ["Aland", "Borduria"] });
  const overSea = { region: world.region(0, 39), at: world.place(0, 39) };
  const refused = airlift(run, "Aland", run.troops.filter((troop) => troop.id === far.id), overSea);
  assert.equal(refused.flown.length, 0, "2,000 km over the sea is beyond its reach");
  assert.match(refused.reason, /within reach/);
  const inland = { region: world.region(0, 5), at: world.place(0, 5) };
  assert.equal(airlift(run, "Aland", run.troops.filter((troop) => troop.id === far.id), inland).flown.length, 0, "nor are formations beyond its reach taken up");
  const sent = airlift(run, "Aland", run.troops.filter((troop) => troop.id === near.id), inland);
  assert.equal(sent.flown.length, 1);
  run.step();
  const flown = run.wings.find((entry) => entry.id === wing.id);
  assert.ok(flown.ready < 100, `the wing flew a sortie: ready ${flown.ready}`);
  assert.equal(run.troops.find((troop) => troop.id === near.id).region, world.region(0, 5));
});

test("an aircraft type based anywhere lies where it is sent on its side's own ground; one based at airfields at the field nearest", () => {
  const drones = normalizeUnitTypes([
    { name: "Drone", base: "air", role: "strike", range: 600, basing: "anywhere", weapons: [hit("troops", 0.5)] },
    { name: "Plane", base: "air", role: "strike", range: 600, weapons: [hit("troops", 0.5)] },
  ]);
  const world = worldOf({ layout: ["AAAABBBB"], legend, step: 1, wars: [war("Aland", "Borduria")], cities: [{ name: "Town", lng: 20.5, lat: 51.5, population: 50000, capital: true }] });
  const drone = world.wing("Aland", 0, 0, { unitType: drones[0].id, kind: "strike" });
  const plane = world.wing("Aland", 0, 0, { unitType: drones[1].id, kind: "strike" });
  const run = world.begin({ arms: false, unitTypes: drones, players: ["Aland", "Borduria"] });
  const field = world.place(0, 3, 0.3, 0.2);
  assert.equal(run.rebaseWing(run.wings.find((wing) => wing.id === drone.id), { to: field }), true);
  assert.deepEqual([run.wings.find((wing) => wing.id === drone.id).baseLng, run.wings.find((wing) => wing.id === drone.id).baseLat], field);
  assert.equal(run.rebaseWing(run.wings.find((wing) => wing.id === plane.id), { to: field }), true);
  assert.notDeepEqual([run.wings.find((wing) => wing.id === plane.id).baseLng, run.wings.find((wing) => wing.id === plane.id).baseLat], field, "the plane goes to an airfield");
  assert.equal(run.rebaseWing(run.wings.find((wing) => wing.id === drone.id), { to: world.place(0, 6) }), true);
  assert.ok(run.wings.find((wing) => wing.id === drone.id).baseLng < world.place(0, 4)[0], "never on the enemy's ground");
});

test("a hidden aircraft type is found and fought only by what finds the hidden: the fighters and flak that set on a plain bomber let it through", () => {
  const stealthy = normalizeUnitTypes([
    { name: "Fighter", base: "air", role: "fighter", range: 600, weapons: [hit("aircraft", 1.2)], sees: { aircraft: 150 } },
    { name: "Bomber", base: "air", role: "bomber", range: 900, weapons: [hit("troops", 1)] },
    { name: "Stealth bomber", base: "air", role: "bomber", range: 900, seen: "hidden", weapons: [hit("troops", 1)] },
    { name: "Hunter", base: "air", role: "fighter", range: 600, weapons: [hit("aircraft", 1.2)], sees: { aircraft: 150, submarines: 150 } },
    { name: "Flak", base: "garrison", weapons: [hit("aircraft", 2, 20)], ground: 0 },
  ]);
  const of = (name) => stealthy.find((type) => type.name === name).id;
  const raid = (kind, defender) => {
    const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
    world.stand("Borduria", 1, 6);
    world.stand("Borduria", 1, 6, { unitType: of("Flak"), kind: "garrison" });
    const bomber = world.wing("Aland", 1, 0, { unitType: of(kind), kind: "bomber", mission: mission("strike", world.place(1, 6)) });
    for (let at = 0; at < 2; at += 1) world.wing("Borduria", 1, 7, { unitType: of(defender), mission: mission("patrol", world.place(1, 6)) });
    const result = world.run(3, { arms: false, unitTypes: stealthy, players: ["Aland", "Borduria"] });
    return result.forces.wings.find((wing) => wing.id === bomber.id)?.strength ?? 0;
  };
  const plain = raid("Bomber", "Fighter");
  const hidden = raid("Stealth bomber", "Fighter");
  const hunted = raid("Stealth bomber", "Hunter");
  assert.ok(plain < 100, `the plain bomber is hurt: ${plain}`);
  assert.equal(hidden, 100, "the hidden one is not found, nor fired on");
  assert.ok(hunted < 100, `by fighters that find the hidden it is: ${hunted}`);
});

test("troops at sea are caught only by wings free to go after them that find them: one busy striking elsewhere does not, and one sent from its base flies a sortie", () => {
  const crossing = (kind) => {
    const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
    const troops = [world.stand("Aland", 0, 1), world.stand("Aland", 1, 1), world.stand("Aland", 2, 1)];
    world.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [world.id(1, 10)] });
    world.stand("Aland", 2, 0);
    const wings = [0, 1, 2].map(() => world.wing("Isla", 1, 11, { unitType: id("Torpedo bomber"), kind: "strike", ...(kind ? { mission: mission(kind, kind === "strike" ? world.place(2, 0) : world.place(1, 6)) } : {}) }));
    const run = world.begin(input({ players: ["Aland", "Isla"] }));
    let ready = 100;
    for (let day = 0; day < 12; day += 1) {
      run.step();
      for (const wing of wings) ready = Math.min(ready, run.wings.find((entry) => entry.id === wing.id)?.ready ?? 100);
    }
    return { caught: run.result().log.filter((entry) => entry.k === "intercepted").length, ready };
  };
  const hunting = crossing("ships");
  const idle = crossing(null);
  const busy = crossing("strike");
  const grounded = crossing("grounded");
  assert.ok(hunting.caught > 0, "sent against shipping it catches them");
  assert.ok(idle.ready < 100, `idle at its base it goes after them, and flies a sortie for it: ready ${idle.ready}`);
  assert.equal(grounded.caught, 0, "stood down it catches nothing");
  assert.ok(busy.caught < hunting.caught, `busy striking elsewhere it catches less: ${busy.caught} against ${hunting.caught}`);
});

test("a wing the designer put on a named carrier boards that very ship, though the old list's ships are no longer the world's units", async () => {
  const { beginForces } = await import("./begin.js");
  const world = worldOf({ layout: strait(), legend, step: 1 });
  const holderOf = (region) => world.map.owners.get(world.atlas.regions[region].id) ?? "";
  const [west, east] = [world.place(0, 3), world.place(2, 8)];
  // (The fleets are the old list's, kept apart from the world's units as it is read: gameState.js formerUnits.)
  const formerUnits = [
    { id: "ark", name: "Ark Royal", type: "naval", unitType: id("Carrier"), ownerCode: "Aland", lng: west[0], lat: west[1], strength: 100 },
    { id: "eagle", name: "Eagle", type: "naval", unitType: id("Carrier"), ownerCode: "Aland", lng: east[0], lat: east[1], strength: 100 },
  ];
  // Put on the Ark Royal's deck, though it was drawn beside the Eagle.
  const units = [{ id: "group", type: "air", ownerCode: "Aland", unitType: id("Deck strike"), lng: east[0], lat: east[1], strength: 80, deck: "ark", name: "Deck group" }];
  const { forces } = beginForces({ world: { formerUnits, units, unitTypes: types }, atlas: world.atlas, holderOf, weightOf: () => 1, navies: true, air: true, unitTypes: types });
  const group = forces.wings.find((wing) => wing.name === "Deck group");
  assert.equal(forces.fleets.find((fleet) => fleet.id === group.deck)?.name, "Ark Royal");
  // Carried over on a later turn, its fleets made already: the carrier nearest where that ship lay.
  const { wingsFromUnits } = await import("./airForces.js");
  const [later] = wingsFromUnits({ ...forces, wings: [] }, { atlas: world.atlas, units, ships: formerUnits, holderOf, unitTypes: types });
  assert.equal(later.fleets.find((fleet) => fleet.id === later.wings[0].deck)?.name, "Ark Royal");
});

test("a multi-day lift does not land in a country flown over when the game reloads", () => {
  const lifters = normalizeUnitTypes([{ name: "Transport", base: "air", role: "transport", range: 600, carries: { what: "troops", count: 3 } }]);
  const world = worldOf({ layout: ["AAAAAABBBBAAAAA"], legend, step: 1 });
  const wing = world.wing("Aland", 0, 5, { unitType: lifters[0].id, kind: "transport" });
  const unit = world.stand("Aland", 0, 0, { mode: "conquer" });
  const opts = { arms: false, unitTypes: lifters, players: ["Aland", "Borduria"] };
  const run = world.begin(opts);
  const target = { region: world.region(0, 12), at: world.place(0, 12) };
  assert.equal(airlift(run, "Aland", run.troops, target).flown.length, 1);
  run.step();
  world.forces = JSON.parse(JSON.stringify(run.result().forces));
  const resumed = world.begin(opts);
  const f = resumed.troops.find(row => row.id === unit.id);
  assert.equal(f.state, "flying");
  assert.equal(f.region, -1);
  assert.equal(f.flight?.wing, wing.id);
  assert.equal(resumed.holders.holder(resumed.atlas.regionAt(f.lng, f.lat)), "Borduria");
  resumed.step();
  assert.equal(f.region, target.region);
  assert.deepEqual(resumed.result().incursions, []);
});

test("lost and obsolete airlift orders return home without landing in a neutral country", () => {
  const lifters = normalizeUnitTypes([{ name: "Transport", base: "air", role: "transport", range: 600, carries: { what: "troops", count: 3 } }]);
  const world = worldOf({ layout: ["AAAABBBBII"], legend });
  const wing = owner => world.wing(owner, 0, owner === "Aland" ? 2 : 5, { unitType: lifters[0].id, kind: "transport" });
  const home = wing("Aland"), foreign = wing("Borduria");
  const route = { wing: home.id, destination: world.id(0, 8), to: world.place(0, 8) };
  // No destination (an older save), revoked landing rights, wrong wing, and mismatched coordinates.
  for (const airRoute of [undefined, route, { ...route, wing: foreign.id }, { ...route, destination: world.id(0, 0) }]) {
    world.stand("Aland", 0, 4, { state: "flying", mode: "conquer", airRoute });
  }
  const opts = { arms: false, unitTypes: lifters, players: Object.values(legend) };
  const without = world.begin(opts);
  for (const troop of without.troops) {
    assert.equal(troop.region, -1);
    assert.equal(without.holders.holder(troop.flight.region), "Aland");
    assert.notEqual(troop.flight.wing, foreign.id);
  }
  without.step();
  for (const troop of without.troops) assert.equal(without.holders.holder(troop.region), "Aland");
  assert.deepEqual(without.result().incursions, []);
  const allowed = world.begin({ ...opts, access: (owner, host) => owner === "Aland" && host === "Isla" });
  assert.equal(allowed.troops[1].flight.region, world.region(0, 8));
});
