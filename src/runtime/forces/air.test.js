/*! Open Historia — forces: the air over the war, and the troops carried by sea and air (tests) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";

import { AIR_INTERDICT, AIR_SUPPORT, airStaff, airlift, airliftMost, yearOf } from "./air.js";
import { carryOutStoryOrder } from "./storyOrders.js";
import { forceOrderLine, readForceOrder } from "../forceOrders.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria", I: "Isla" };
const land = () => ["AAAABBBB", "AAAABBBB", "AAAABBBB"];
const strait = () => ["AA~~~~~~~~II", "AA~~~~~~~~II", "AA~~~~~~~~II"];

// Aland's two formations attack Borduria's two, over so many days, with what flies over them.
const attack = (days, more = {}) => {
  // (One row of ground: the way on goes through the defenders.)
  const world = worldOf({ layout: ["AAAABBBB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const attackers = [world.stand("Aland", 0, 2), world.stand("Aland", 0, 3)];
  const defenders = [world.stand("Borduria", 0, 4), world.stand("Borduria", 0, 5)];
  world.order({ owner: "Aland", kind: "take", units: attackers.map((troop) => troop.id), regions: [world.id(0, 7)] });
  const wings = (more.wings ?? []).map(([owner, row, col, extra = {}], at) => {
    const [lng, lat] = world.place(row, col);
    return { id: `w${at}`, owner, lng, lat, strength: 100, by: "player", ...extra };
  });
  const result = world.run(days, { ...more, wings });
  const left = (troops) => troops.reduce((sum, troop) => sum + (result.at(troop.id)?.strength ?? 0), 0);
  return { world, result, attackers: left(attackers), defenders: left(defenders) };
};

test("the side that holds the sky fights the harder: its enemy loses more and it less, and the sky is told", () => {
  const bare = attack(12);
  const winged = attack(12, { wings: [["Aland", 0, 1], ["Aland", 0, 0]] });
  assert.ok(winged.defenders < bare.defenders, `Borduria kept ${winged.defenders} under Aland's sky, ${bare.defenders} under none`);
  assert.ok(winged.attackers >= bare.attackers, `Aland kept ${winged.attackers} with its wings, ${bare.attackers} without`);
  // Where it flew, and that its wings were worn by it.
  assert.ok(winged.result.air.over.some((entry) => entry.owner === "Aland" && entry.wings === 2));
  assert.ok(winged.result.air.wings.every((change) => change.strength < 100));
  assert.equal(bare.result.air, null);
  // The same war twice is the same war.
  assert.deepEqual(attack(12, { wings: [["Aland", 0, 1], ["Aland", 0, 0]] }).result.air, winged.result.air);
});

test("close support and interdiction are by superiority and cover: a lone wing over many troops does little", () => {
  const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  for (const row of [0, 1, 2]) world.stand("Aland", row, 3);
  for (const row of [0, 1, 2]) world.stand("Borduria", row, 4);
  const [lng, lat] = world.place(1, 1);
  const run = world.begin({ wings: [{ id: "w", owner: "Aland", lng, lat, strength: 100, by: "player" }] });
  run.step();
  const own = run.troops.filter((troop) => troop.owner === "Aland" && troop.airPunch > 1);
  const theirs = run.troops.filter((troop) => troop.owner === "Borduria" && troop.airLegs < 1);
  assert.ok(own.length > 0 && theirs.length > 0, "Aland holds the sky over its troops, and slows Borduria's");
  for (const troop of own) assert.ok(troop.airPunch <= 1 + AIR_SUPPORT + 1e-9);
  for (const troop of theirs) assert.ok(troop.airLegs >= 1 - AIR_INTERDICT - 1e-9);
});

test("wings sent to strike go for the enemy's troops below, though nobody fights on the ground", () => {
  const quiet = (mission) => {
    const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
    const mine = world.stand("Aland", 1, 3);
    const theirs = world.stand("Borduria", 1, 4);
    const [lng, lat] = world.place(1, 1);
    const result = world.run(6, { wings: [{ id: "w", owner: "Aland", lng, lat, strength: 100, mission, by: "player" }] });
    return { mine: result.at(mine.id)?.strength ?? 0, theirs: result.at(theirs.id)?.strength ?? 0 };
  };
  const support = quiet("support");
  const strike = quiet("strike");
  assert.ok(strike.theirs < support.theirs, `struck Borduria kept ${strike.theirs}, supported against ${support.theirs}`);
});

test("weather that grounds aircraft grounds them: nobody holds the sky", () => {
  const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  world.stand("Aland", 1, 3);
  world.stand("Borduria", 1, 4);
  const [lng, lat] = world.place(1, 1);
  const run = world.begin({ wings: [{ id: "w", owner: "Aland", lng, lat, strength: 100, mission: "strike" }] });
  run.weatherAt = () => ({ air: 0 });
  run.step();
  assert.ok(run.troops.every((troop) => troop.airPunch === 1 && troop.airLegs === 1));
  assert.equal(run.result().air, null);
});

test("an air strike's bombs fall on the formations where they fall, either side's, the less on those dug in, and are noted", () => {
  const world = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  const open = world.stand("Borduria", 1, 5);
  const dug = world.stand("Borduria", 1, 6, { works: 3 });
  const far = world.stand("Borduria", 0, 7);
  const bombs = [open, dug].map((troop, at) => ({ ref: `s${at}`, owner: "Aland", lng: troop.lng, lat: troop.lat, km: 20, hit: 20, day: 0 }));
  const result = world.run(1, { bombs });
  const lost = (troop) => 100 - (result.at(troop.id)?.strength ?? 0);
  assert.ok(lost(open) > lost(dug) && lost(dug) > 0, `open lost ${lost(open)}, dug in ${lost(dug)}`);
  assert.equal(lost(far), 0);
  assert.deepEqual(result.air.strikes.map((note) => [note.ref, note.hits[0].country, note.hits[0].n]), [["s0", "Borduria", 1], ["s1", "Borduria", 1]]);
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
  // The game keeps navies: Aland has no transports, and sails nobody.
  assert.equal(voyage({ navies: true }), 0);
  // Its transports lift them.
  assert.equal(voyage({ navies: true }, 1), 2);
  // No navies kept: its merchant shipping does, while it has any navy at all.
  assert.equal(voyage({}), 2);
  assert.equal(voyage({ seaWorthOf: () => 0 }), 0);
});

test("troops at sea are caught by the enemy's aircraft within reach, the more by those sent to hunt, the less with cover", () => {
  const crossing = (wings) => {
    const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
    const troops = [world.stand("Aland", 0, 1), world.stand("Aland", 1, 1), world.stand("Aland", 2, 1)];
    world.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [world.id(1, 10)] });
    const given = wings.map(([owner, mission], at) => {
      const [lng, lat] = world.place(1, owner === "Isla" ? 11 : 0);
      return { id: `w${at}`, owner, lng, lat, strength: 100, mission, by: "player" };
    });
    const result = world.run(12, { wings: given });
    return { lost: troops.reduce((sum, troop) => sum + 100 - (result.at(troop.id)?.strength ?? 0), 0), caught: result.log.filter((entry) => entry.k === "intercepted").length };
  };
  const none = crossing([]);
  const patrol = crossing([["Isla", "support"]]);
  const hunters = crossing([["Isla", "hunt"], ["Isla", "hunt"]]);
  const covered = crossing([["Isla", "hunt"], ["Isla", "hunt"], ["Aland", "support"], ["Aland", "support"]]);
  assert.equal(none.caught, 0);
  assert.ok(hunters.caught >= patrol.caught && hunters.lost > none.lost, `hunted ${hunters.caught} times, losing ${hunters.lost}`);
  assert.ok(covered.lost <= hunters.lost, `covered lost ${covered.lost}, uncovered ${hunters.lost}`);
});

test("formations are flown from the year aircraft first carried troops, a few at a time, and land where they were sent", () => {
  const flight = (date) => {
    const world = worldOf({ layout: strait(), legend, step: 1, era: 3, wars: [war("Aland", "Isla")] });
    const troops = [0, 1, 2].map((row) => world.stand("Aland", row, 0));
    const run = world.begin({ date });
    const place = { region: world.region(1, 10), at: world.place(1, 10) };
    const sent = airlift(run, "Aland", run.troops.filter((troop) => troop.owner === "Aland"), place);
    for (let day = 0; day < 4; day += 1) run.step();
    const result = run.result();
    const landed = troops.filter((troop) => result.forces.formations.find((row) => row.id === troop.id)?.lng > world.place(1, 8)[0]).length;
    return { sent, landed, most: airliftMost(run, "Aland") };
  };
  const before = flight("1920-05-01");
  assert.equal(before.sent.flown.length, 0);
  assert.match(before.sent.reason, /no aircraft/);
  const after = flight("1970-05-01");
  assert.equal(after.most, 6);
  assert.equal(after.sent.flown.length, 3);
  assert.equal(after.landed, 3);
  assert.equal(yearOf("-0500-01-01"), -500);
});

test("a country nobody plays sends its wings: to hunt the enemy's troops at sea within reach, to strike where it outweighs his air, else to support", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  world.stand("Aland", 1, 1);
  const [lng, lat] = world.place(1, 11);
  const run = world.begin({ wings: [{ id: "i1", owner: "Isla", lng, lat, strength: 100 }, { id: "a1", owner: "Aland", lng: world.place(1, 0)[0], lat: world.place(1, 0)[1], strength: 100 }] });
  airStaff(run);
  // (Each outweighs nobody twice over: they support.)
  assert.deepEqual(run.wings.map((wing) => wing.mission), ["support", "support"]);
  // Aland's troops put to sea: Isla's wing goes after them.
  const troop = run.troops.find((entry) => entry.owner === "Aland");
  troop.region = -1;
  troop.lng = world.place(1, 6)[0];
  airStaff(run);
  assert.equal(run.wings.find((wing) => wing.id === "i1").mission, "hunt");
  // A player's wing is its player's.
  const mine = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] }).begin({ wings: [{ id: "p", owner: "Isla", lng, lat, strength: 100, mission: "grounded", by: "player" }] });
  airStaff(mine);
  assert.equal(mine.wings[0].mission, "grounded");
});

test("the story's air lines send a country's wings, or its air arm, and fly its formations; a fleet line hunts convoys", () => {
  assert.deepEqual(readForceOrder("air~Aland~all~region: B0-5~strike"), { op: "air", country: "Aland", count: 0, aim: "strike", place: "region: B0-5" });
  assert.deepEqual(readForceOrder("airlift~Aland~2~region: B0-5"), { op: "airlift", country: "Aland", count: 2, place: "region: B0-5" });
  assert.equal(forceOrderLine(readForceOrder("air~Aland~2~hunt")), "air~Aland~2~hunt");
  assert.equal(readForceOrder("airlift~Aland~2"), null);
  assert.equal(readForceOrder("fleet~Aland~all~sea: North Sea~hunt").aim, "hunt");
  const world = worldOf({ layout: land(), legend, step: 1, era: 3, wars: [war("Aland", "Borduria")] });
  world.stand("Aland", 1, 0);
  world.stand("Aland", 0, 0);
  world.stand("Borduria", 1, 6);
  const [lng, lat] = world.place(1, 1);
  const run = world.begin({ date: "1950-01-01", wings: [{ id: "w", owner: "Aland", lng, lat, strength: 100 }] });
  const target = `${world.id(1, 6)}`;
  const sent = carryOutStoryOrder(run, `air~Aland~all~${target}~strike`);
  assert.equal(sent.done, true);
  assert.equal(run.wings[0].mission, "strike");
  assert.equal(run.wings[0].by, "story");
  // Borduria has no wings: its air arm is sent.
  assert.deepEqual(carryOutStoryOrder(run, `air~Borduria~all~${target}~support`), { done: true, wings: 0, arm: true });
  const flown = carryOutStoryOrder(run, `airlift~Aland~1~${world.id(1, 5)}`);
  assert.equal(flown.done, true);
  assert.equal(run.troops.filter((troop) => troop.flight).length, 1);
  for (let day = 0; day < 3; day += 1) run.step();
  assert.ok(run.troops.some((troop) => troop.owner === "Aland" && troop.region === world.region(1, 5)), "the flown formation landed");
  // Before aircraft carried troops, none is flown.
  const early = worldOf({ layout: land(), legend, step: 1, wars: [war("Aland", "Borduria")] });
  early.stand("Aland", 1, 0);
  assert.equal(carryOutStoryOrder(early.begin({ date: "1900-01-01" }), `airlift~Aland~1~${early.id(1, 5)}`).done, false);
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
  const idle = voyage(false);
  const hunted = voyage(true);
  assert.ok(hunted > idle, `hunted they lost ${hunted}, left alone ${idle}`);
});
