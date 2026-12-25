// Run: node --test src/runtime/forces/joint.test.js
// The three arms together: a landing with its transports, escort, bombardment and air cover ordered as one; troops
// dropped from the air under a fighter escort; a carrier-age invasion; and the whole war, with all three in play, the
// same on every run and gone on with exactly from a checkpoint.
import test from "node:test";
import assert from "node:assert/strict";
import { applyForcesOp } from "./ops.js";
import { createForcesRun } from "./run.js";
import { THEATRE_KM } from "./jointStaff.js";
import { kmBetween } from "./globe.js";
import { setTypes } from "../unitTypeSets.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", I: "Isla" };
const strait = () => ["AA~~~~~~~~II", "AA~~~~~~~~II", "AA~~~~~~~~II"];
const carrierAge = setTypes("carrier-age");
const of = (name) => carrierAge.find((type) => type.name === name);

// Aland's carrier-age invasion force off its coast, Isla's defenders, and the orders of one joint landing.
const invasion = () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const troops = [world.stand("Aland", 0, 1), world.stand("Aland", 1, 1), world.stand("Aland", 2, 1)];
  // (Isla holds the beach itself.)
  const defender = world.stand("Isla", 1, 10, { east: -0.4 });
  const port = world.place(1, 2);
  const lift = [world.fleet("Aland", 1, 2, { unitType: of("Landing ships").id, kind: "transport", port }), world.fleet("Aland", 0, 2, { unitType: of("Landing ships").id, kind: "transport", port })];
  const battleship = world.fleet("Aland", 2, 2, { unitType: of("Battleship").id, kind: "capital", port });
  const escort = world.fleet("Aland", 1, 2, { unitType: of("Destroyers").id, kind: "escort", port, north: 0.1 });
  const carrier = world.fleet("Aland", 2, 2, { unitType: of("Aircraft carrier").id, kind: "carrier", port, north: -0.1 });
  const group = world.wing("Aland", 2, 0, { unitType: of("Carrier air group").id, kind: "strike", deck: carrier.id });
  const fighters = world.wing("Aland", 1, 0, { unitType: of("Fighter wing").id });
  const beach = world.place(1, 10);
  const sent = applyForcesOp(world.forces, { op: "landing", units: troops.map((troop) => troop.id), region: world.id(1, 10), fleets: [escort.id], at: beach, bombard: [battleship.id], cover: [fighters.id, group.id] }, { player: "Aland", date: "d0", unitTypes: carrierAge });
  return { world, sent, troops, defender, lift, battleship, escort, carrier, group, fighters };
};

test("a landing is ordered as one: transports carry, an escort covers, a battleship shells the beach and the wings hold the sky over it", () => {
  const { sent, lift, battleship, escort, fighters, group } = invasion();
  assert.ok(!sent.error, sent.error);
  const fleet = (id) => sent.forces.fleets.find((entry) => entry.id === id);
  assert.ok(lift.some((ship) => fleet(ship.id).order?.kind === "transport"));
  assert.equal(fleet(escort.id).order.kind, "escort");
  assert.equal(fleet(battleship.id).order.kind, "bombard");
  for (const wing of [fighters, group]) assert.equal(sent.forces.wings.find((entry) => entry.id === wing.id).mission.kind, "patrol");
});

test("a carrier-age amphibious invasion: the beach is shelled and struck, the troops go ashore, are fed over the beach and wear the defender down", () => {
  const fight = (joint) => {
    const { world, sent, troops, defender } = invasion();
    world.forces = joint ? sent.forces : applyForcesOp(world.forces, { op: "landing", units: troops.map((troop) => troop.id), region: world.id(1, 10) }, { player: "Aland", date: "d0", unitTypes: carrierAge }).forces;
    const result = world.run(30, { arms: false, unitTypes: carrierAge, players: ["Aland", "Isla"], navies: true });
    return { result, troops, defender: result.at(defender.id)?.strength ?? 0 };
  };
  const alone = fight(false);
  const joint = fight(true);
  assert.ok(joint.result.seas.log.some((entry) => entry.k === "landing" && entry.owner === "Aland"), "they came ashore from the landing ships");
  assert.ok(joint.result.forces.paths.some((path) => path.k === "bombard" && path.o === "Aland" && path.r === "hit"), "the battleship shelled the beach");
  // The blow falls together: no shell and no cover before the day before the landing ships come to the beach.
  const landed = joint.result.seas.log.find((entry) => entry.k === "landing" && entry.owner === "Aland").day;
  const first = Math.min(...joint.result.forces.paths.filter((path) => path.o === "Aland" && (path.k === "bombard" || path.k === "patrol")).map((path) => path.d));
  assert.ok(first >= landed - 1, `support began on day ${first}, the landing on day ${landed}`);
  assert.ok(joint.troops.every((troop) => joint.result.at(troop.id)), "fed over the beach while their side holds the water, the invaders stand");
  assert.ok(joint.defender < alone.defender, `shelled and struck, the defender kept ${joint.defender}; against a landing alone ${alone.defender}`);
});

test("troops dropped from the air: flown by the wings that carry them to the ground clicked, and taking it", () => {
  const world = worldOf({ layout: ["AAAAIIII", "AAAAIIII"], legend, step: 1, wars: [war("Aland", "Isla")] });
  const paratroops = [world.stand("Aland", 0, 0), world.stand("Aland", 1, 0)];
  world.wing("Aland", 0, 1, { unitType: of("Transport aircraft").id, kind: "transport" });
  const escort = world.wing("Aland", 1, 1, { unitType: of("Fighter wing").id });
  const drop = world.place(0, 7);
  const sent = applyForcesOp(world.forces, { op: "airborne", units: paratroops.map((troop) => troop.id), region: world.id(0, 7), at: drop, cover: [escort.id] }, { player: "Aland", date: "d0", unitTypes: carrierAge });
  assert.ok(!sent.error, sent.error);
  assert.equal(sent.forces.drops.length, 1);
  world.forces = sent.forces;
  const result = world.run(4, { arms: false, unitTypes: carrierAge, players: ["Aland", "Isla"] });
  assert.equal(result.forces.drops.length, 0, "flown, the drop is done");
  assert.ok(paratroops.some((troop) => result.at(troop.id)?.lng > world.place(0, 6)[0]), "they landed where they were sent");
  // (Sent to hold the sky over the drop; with no enemy in that sky it fought nobody, and no path is drawn for it.)
  assert.deepEqual([result.forces.wings.find((wing) => wing.id === escort.id).mission?.kind, result.forces.wings.find((wing) => wing.id === escort.id).mission?.to], ["patrol", drop], "their escort held the sky over the drop");
  assert.ok(!result.forces.paths.some((path) => path.by === escort.id), "a patrol that met nobody draws no path");
  assert.equal(applyForcesOp(world.forces, { op: "airborne", units: [paratroops[0].id], region: world.id(0, 7), at: drop }, { player: "Isla", date: "d0", unitTypes: carrierAge }).error, "None of your formations was picked out.");
});

test("with fleets, wings and armies in play the war is the same every time, and a run gone on with from a checkpoint is the run fought whole", () => {
  const { world, sent } = invasion();
  world.forces = sent.forces;
  const input = () => world.input({ arms: false, unitTypes: carrierAge, navies: true });
  const whole = createForcesRun(input());
  let checkpoint = null;
  for (let day = 0; day < 16; day += 1) {
    if (day === 6) checkpoint = whole.checkpoint();
    whole.step();
  }
  const result = whole.result();
  assert.ok(result.forces.paths.length > 0 && result.forces.wings.length > 0);
  const again = createForcesRun(input());
  for (let day = 0; day < 16; day += 1) again.step();
  assert.equal(JSON.stringify(again.result().forces), JSON.stringify(result.forces), "the same war twice");
  const resumed = createForcesRun(input(), checkpoint);
  for (let day = 6; day < 16; day += 1) resumed.step();
  assert.equal(JSON.stringify(resumed.result().forces), JSON.stringify(result.forces), "gone on with from day 6");
});

test("a staff keeps its fleets within reach of its own war, coasts and lanes: an enemy an ocean away is not gone looking for", () => {
  // Aland, whose staff commands its navy, at war with Isla, whose fleet and convoy lie off its own coast: a narrow sea
  // away, and an ocean away.
  const sail = (width) => {
    const row = `AA${"~".repeat(width)}II`;
    const world = worldOf({ layout: [row, row, row], legend, step: 1, wars: [war("Aland", "Isla")] });
    const port = world.place(1, 2);
    const line = [0, 1, 2].map((at) => world.fleet("Aland", at, 2, { unitType: of("Battleship").id, kind: "capital", port }));
    const theirs = world.place(1, width + 1);
    world.fleet("Isla", 1, width + 1, { unitType: of("Destroyers").id, kind: "escort", port: theirs });
    world.fleet("Isla", 0, width + 1, { unitType: of("Landing ships").id, kind: "transport", port: theirs });
    const result = world.run(12, { arms: false, unitTypes: carrierAge, players: ["Isla"] });
    return line.map((ship) => kmBetween(port[0], port[1], result.fleet(ship.id).lng, result.fleet(ship.id).lat, world.input().atlas.measure));
  };
  const narrow = sail(8);
  assert.ok(Math.max(...narrow) > 300, `across a narrow sea it goes after him: ${narrow.map(Math.round)} km out`);
  const ocean = sail(30);
  assert.ok(ocean.every((far) => far <= THEATRE_KM), `an ocean away it keeps within its theatre: ${ocean.map(Math.round)} km out`);
});

test("nor round a continent: an enemy's coast across a strip of land, by sea only the long way round, is not gone after", () => {
  // Aland's north sea and Isla's south sea, a strip of Aland between them, joined only at the far west end.
  const W = 30;
  const layout = ["A".repeat(W), "A" + "~".repeat(W - 2) + "A", "A~" + "A".repeat(W - 2), "A~" + "A".repeat(W - 2), "A" + "~".repeat(W - 4) + "IIA", "A" + "~".repeat(W - 4) + "IIA", "A".repeat(W)];
  const capital = (name, row, col) => ({ name, lng: 20 + col + 0.5, lat: 52 - row - 0.5, population: 1e6, capital: true });
  const world = worldOf({ layout, legend, step: 1, wars: [war("Aland", "Isla")], cities: [capital("Acity", 2, W - 3), capital("Icity", 5, W - 3)] });
  const port = world.place(1, W - 3);
  const line = [0, 1, 2].map((n) => world.fleet("Aland", 1, W - 3 - n, { unitType: of("Battleship").id, kind: "capital", port }));
  world.fleet("Isla", 4, W - 4, { unitType: of("Destroyers").id, kind: "escort", port: world.place(4, W - 4) });
  // (And its own troops at sea on the other sea, which it cannot reach but the long way: not escorted.)
  const escort = world.fleet("Aland", 1, W - 6, { unitType: of("Destroyers").id, kind: "escort", port });
  world.stand("Aland", 4, W - 8);
  const first = world.begin({ arms: false, unitTypes: carrierAge, players: ["Isla"] });
  first.step();
  assert.notEqual(first.fleets.find((ship) => ship.id === escort.id).order?.kind, "escort", "its troops on the other sea are not escorted the long way round");
  const result = world.run(6, { arms: false, unitTypes: carrierAge, players: ["Isla"] });
  const measure = world.input().atlas.measure;
  for (const ship of line) {
    const now = result.fleet(ship.id);
    assert.ok(!["attack", "escort", "hunt"].includes(now.order?.kind), `not sent the long way round: ${now.order?.kind}`);
    assert.ok(kmBetween(port[0], port[1], now.lng, now.lat, measure) < 300, `it keeps to its own sea: ${now.lng}, ${now.lat}`);
  }
});

test("a navy on two waters is commanded as two: each fleet keeps to its own water and its own port, never the capital's on the other", () => {
  // Aland's capital lies by a lake in the north; its fleet lies on the sea in the south, which Isla's coast is on.
  const W = 10;
  const layout = ["A".repeat(W), "A" + "~".repeat(W - 2) + "A", "A".repeat(W), "~".repeat(W), "IIII" + "~".repeat(W - 4)];
  const world = worldOf({ layout, legend, step: 1, wars: [war("Aland", "Isla")], cities: [{ name: "Acity", lng: 25.5, lat: 51.5, population: 1e6, capital: true }, { name: "Icity", lng: 21.5, lat: 47.5, population: 1e6, capital: true }] });
  const port = world.place(3, 6);
  const fleet = world.fleet("Aland", 3, 7, { unitType: of("Battleship").id, kind: "capital", port });
  const run = world.begin({ arms: false, unitTypes: carrierAge, players: ["Isla"] });
  for (let day = 0; day < 6; day += 1) run.step();
  const ship = run.fleets.find((entry) => entry.id === fleet.id);
  assert.ok(ship.order, "it was given an order");
  assert.notEqual(ship.order.state, "stopped", `${ship.order.kind}: ${ship.order.reason ?? ""}`);
  const southSea = 52 - 3;
  assert.ok(ship.lat < southSea, `it lies on its own sea: ${ship.lat}`);
  if (ship.order.to) assert.ok(ship.order.to[1] < southSea, `and is sent nowhere on the lake: ${ship.order.to}`);
});

test("a blockade keeps its station on the water it is on: never off the enemy's lake shore nearest it", () => {
  // Isla's lake lies nearer Aland's fleet as the crow flies than Isla's coast on the sea.
  const W = 12;
  const layout = ["I".repeat(W), "I" + "~".repeat(W - 2) + "I", "I".repeat(W), "A".repeat(W - 2) + "II", "~".repeat(W)];
  const world = worldOf({ layout, legend, step: 1, wars: [war("Aland", "Isla")] });
  const fleet = world.fleet("Aland", 4, 4, { unitType: of("Battleship").id, kind: "capital", port: world.place(4, 4) });
  world.forces.fleets.find((entry) => entry.id === fleet.id).order = { kind: "blockade", against: "Isla", by: "player", state: "standing" };
  const run = world.begin({ arms: false, unitTypes: carrierAge, players: ["Aland", "Isla"] });
  for (let day = 0; day < 3; day += 1) run.step();
  const ship = run.fleets.find((entry) => entry.id === fleet.id);
  assert.notEqual(ship.order.state, "stopped", ship.order.reason ?? "");
  const onLake = (place) => place[0] > 21 && place[0] < 20 + W - 1 && place[1] > 49.9 && place[1] < 51.1;
  assert.ok(ship.order.to && !onLake(ship.order.to), `off Isla's coast on the sea: ${ship.order.to}`);
  assert.ok(!onLake([ship.lng, ship.lat]));
});

test("where the scenario carries no troops by air (its air transport switch off), a drop is refused, and so is the story's airlift", () => {
  const world = worldOf({ layout: ["AAAAIIII", "AAAAIIII"], legend, step: 1, wars: [war("Aland", "Isla")] });
  const paratroops = [world.stand("Aland", 0, 0), world.stand("Aland", 1, 0)];
  world.wing("Aland", 0, 1, { unitType: of("Transport aircraft").id, kind: "transport" });
  const drop = world.place(0, 7);
  world.forces = applyForcesOp(world.forces, { op: "airborne", units: paratroops.map((troop) => troop.id), region: world.id(0, 7), at: drop }, { player: "Aland", date: "d0", unitTypes: carrierAge }).forces;
  const flown = world.run(4, { arms: false, unitTypes: carrierAge, players: ["Aland", "Isla"] });
  assert.ok(paratroops.some((troop) => flown.at(troop.id)?.lng > world.place(0, 6)[0]), "on, they are flown");
  const off = world.run(4, { arms: false, unitTypes: carrierAge, players: ["Aland", "Isla"], airTransport: false });
  assert.equal(off.forces.drops.length, 0, "the drop is done with");
  assert.ok(paratroops.every((troop) => off.at(troop.id)?.lng < world.place(0, 2)[0]), "nobody was flown");
  assert.ok(off.run.log.some((entry) => entry.k === "drop refused" && entry.why === "the scenario carries no troops by air"));
  // The story's airlift goes by the same door.
  const run = world.begin({ arms: false, unitTypes: carrierAge, airTransport: false });
  assert.deepEqual(run.flyTo("Aland", { troops: run.troops.filter((troop) => troop.owner === "Aland"), place: { region: world.region(0, 7), at: drop } }), { done: false, reason: "the scenario carries no troops by air" });
});
