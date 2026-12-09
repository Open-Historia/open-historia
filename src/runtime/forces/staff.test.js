// Run: node --test src/runtime/forces/staff.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { FORMATIONS_PER_OWNER_MOST, MEN_PER_FORMATION } from "./constants.js";
import { kmBetween } from "./globe.js";
import { BASE_SIZE, FORMATIONS_PER_POINT, FORMATIONS_PER_POINT_FIRST, armyAtHome, armySizeOf, baseGap, calledUp, kindsOf, shareOut, standingSizeOf, stationPlace, stationsOf } from "./muster.js";
import { createStaff, judgedPosture, mobilise as mobiliseOf, strengthOdds } from "./staff.js";
import { scenarioStances } from "./scenarioFronts.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria", N: "Neutralia" };
const atWar = [war("Aland", "Borduria")];

test("a staff does not look again at the start of every turn: when it last looked is kept with the world", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend, wars: atWar });
  kit.stand("Aland", 0, 0);
  kit.stand("Borduria", 0, 2);
  const looks = [];
  const staff = () => createStaff({ command: (run, owner) => looks.push(`${owner} ${run.dateOf(run.day)}`) });
  // The first turn: ten days, "d0" to "d9". The next begins on the tenth: "e0" is "d10".
  const first = kit.begin({ staff: staff() });
  for (let day = 0; day < 10; day += 1) first.step();
  assert.deepEqual(looks.filter((entry) => entry.startsWith("Aland")), ["Aland d0", "Aland d5"]);
  const saved = first.result().forces;
  assert.ok(saved.staffs.some((entry) => entry.owner === "Aland" && entry.looked === "d5" && entry.foes === "borduria"), "kept: when, and whom it fought");
  kit.forces = saved;
  looks.length = 0;
  const daysSince = (date) => (date.startsWith("d") ? 10 - Number(date.slice(1)) : -Number(date.slice(1)));
  const next = kit.begin({ staff: staff(), dateOf: (day) => `e${day}`, daysSince });
  for (let day = 0; day < 6; day += 1) next.step();
  assert.deepEqual(looks.filter((entry) => entry.startsWith("Aland")), ["Aland e0", "Aland e5"], "on its own days, not again on the turn's first: d10 is e0");
  // A war its country is in that changes is looked at the same day.
  kit.forces = next.result().forces;
  looks.length = 0;
  const later = kit.begin({ staff: staff(), dateOf: (day) => `f${day}`, daysSince: (date) => (date.startsWith("e") ? 6 - Number(date.slice(1)) : -Number(date.slice(1))), wars: [] });
  later.step();
  assert.deepEqual(looks, [], "at peace, nobody looks");
  later.setWars(atWar);
  later.step();
  assert.ok(looks.includes("Aland f1"), "a war begun is looked at the day it begins");
});

test("a staff judges its stance by whether its country began the war and how its strength stands: the side that began it attacks at even strength, the other wherever it would not", () => {
  // (Lower than the old engine's 1.25 and 1.5, which had its probes between: "lower the attack threshold, the game
  // should be engaging", the owner, 2026-12-01.)
  const stanceWith = ({ aland, borduria, began = "Aland", capitalLost = false, coming = 0, theirsComing = 0 }) => {
    const wars = [began === "Aland" ? war("Aland", "Borduria") : war("Borduria", "Aland")];
    const kit = worldOf({ layout: ["AAAABBBB"], legend, wars, step: 0.5, control: capitalLost ? { "A0-0": "Borduria" } : {}, cities: [{ name: "Acity", lng: 20.25, lat: 51.75, population: 1e6, capital: true }] });
    for (let at = 0; at < aland; at += 1) kit.stand("Aland", 0, 1 + (at % 3), { north: (at % 7) * 0.05 - 0.15 });
    for (let at = 0; at < borduria; at += 1) kit.stand("Borduria", 0, 5 + (at % 3), { north: (at % 7) * 0.05 - 0.15 });
    const run = kit.begin();
    // (Men called up and still coming in, as a call-up stands the day after it was made: run.js callUp.)
    if (coming > 0) run.callups.push({ owner: "Aland", since: "d0", want: coming, raised: 0, began: 0 });
    if (theirsComing > 0) run.callups.push({ owner: "Borduria", since: "d0", want: theirsComing, raised: 0, began: 0 });
    return judgedPosture(run, "Aland");
  };
  assert.equal(stanceWith({ aland: 10, borduria: 10 }), "attack", "began it, even: attacks");
  assert.equal(stanceWith({ aland: 9, borduria: 10 }), "defend", "began it, 0.9 to 1: holds");
  assert.equal(stanceWith({ aland: 10, borduria: 10, began: "Borduria" }), "defend", "had it begun on it, even: holds");
  assert.equal(stanceWith({ aland: 11, borduria: 10, began: "Borduria" }), "attack", "and 1.1 to 1, where the other would hold: attacks");
  assert.equal(stanceWith({ aland: 4, borduria: 10 }), "defend", "outmatched, it holds whoever began it");
  assert.equal(stanceWith({ aland: 8, borduria: 10, began: "Borduria", capitalLost: true }), "attack", "its capital lost, it goes for it at 0.7 and better");
  // Those called up and still on their way count, its own and the enemy's.
  assert.equal(stanceWith({ aland: 6, borduria: 10, coming: 5 }), "attack", "six under arms and five coming against ten: attacks");
  assert.equal(stanceWith({ aland: 10, borduria: 6, theirsComing: 6 }), "defend", "ten against six and six of his coming: holds");
  // No band of even wars where both hold: in every war between these strengths one of the two sides may attack.
  for (const [aland, borduria] of [[9, 10], [10, 11], [10, 12], [11, 10], [5, 6], [6, 5], [10, 10]]) {
    const theirs = stanceWith({ aland: borduria, borduria: aland, began: "Borduria" });
    assert.ok(stanceWith({ aland, borduria }) === "attack" || theirs === "attack", `${aland} against ${borduria}: one side attacks`);
  }
});

test("a staff's odds are the fight's, not a headcount: troops too worn or starved to press count for nothing in attack, and a troop type's figures count", () => {
  const oddsWith = ({ worn = false, unitTypes = [], type = "" }) => {
    const kit = worldOf({ layout: ["AAAABBBB"], legend, wars: atWar, step: 0.5 });
    for (let at = 0; at < 4; at += 1) kit.stand("Aland", 0, 1, { north: at * 0.05, strength: worn ? 60 : 100, stock: worn ? 0 : 10 });
    kit.stand("Borduria", 0, 6, { ...(type ? { unitType: type } : {}) });
    const run = kit.begin({ unitTypes });
    return { aland: strengthOdds(run, "Aland"), borduria: strengthOdds(run, "Borduria"), posture: judgedPosture(run, "Aland") };
  };
  const plain = oddsWith({});
  assert.ok(Math.abs(plain.aland - 4) < 1e-9 && Math.abs(plain.borduria - 1 / 4) < 1e-9, `four ordinary against one: 4 to 1 (${plain.aland})`);
  const worn = oddsWith({ worn: true });
  assert.equal(worn.aland, 0, "worn below where an attack is pressed and out of supply, it can attack nobody");
  assert.equal(worn.posture, "defend");
  assert.equal(worn.borduria, Infinity);
  const knights = oddsWith({ unitTypes: [{ id: "knights", name: "Knights", base: "infantry", attack: 10, toughness: 10 }], type: "knights" });
  assert.ok(knights.aland < 0.5 && knights.posture === "defend", `one formation of ten times the attack and toughness outweighs four: ${knights.aland}`);
});

test("a staff fights in what the story told it, else the stance the scenario gave it, else its own judgement; the staff keeps none of them itself", () => {
  const kit = worldOf({ layout: ["AAABBB"], legend, wars: atWar, step: 0.5 });
  kit.stand("Aland", 0, 1);
  kit.stand("Aland", 0, 1, { north: 0.2 });
  kit.stand("Borduria", 0, 4);
  const stances = scenarioStances([{ sides: [["Aland"], ["Borduria"]], stance: ["dig in", "advance"] }]);
  assert.deepEqual([stances("aland"), stances("Borduria"), stances("Cisland")], ["defend", "attack", ""]);
  const seen = [];
  let told = "";
  let scenario = stances;
  const run = kit.begin({ staff: createStaff({ postureOf: () => told, stanceOf: (name) => scenario(name), command: (_, owner, posture) => owner === "Aland" && seen.push(posture) }) });
  for (let day = 0; day < 6; day += 1) run.step();
  told = "attack";
  for (let day = 6; day < 11; day += 1) run.step();
  told = "";
  for (let day = 11; day < 16; day += 1) run.step();
  scenario = () => "";
  for (let day = 16; day < 21; day += 1) run.step();
  // (Aland, two formations against one, began the war: it judges it can attack.)
  assert.deepEqual(seen, ["defend", "defend", "attack", "defend", "attack"], "the scenario's, the story's over it, the scenario's again, then its own judgement");
  assert.equal(Object.hasOwn(run.result().forces.staffs.find((entry) => entry.owner === "Aland"), "stance"), false, "what stands is the world's postures, kept by the turn: not a second record");
});

test("a staff calls men up by need: all it can field the day its war begins, then once a month as much as is at stake", () => {
  const table = [1];
  const setUp = ({ capitalNear = false } = {}) => {
    const kit = worldOf({ layout: ["AAAAAAB", "AAAAAAB"], legend, wars: atWar, step: 0.5, cities: [{ name: "Acity", lng: kit0.place(0, capitalNear ? 5 : 0)[0], lat: kit0.place(0, 0)[1], population: 1e6, capital: true }] });
    kit.stand("Aland", 1, 0);
    kit.stand("Aland", 1, 1);
    kit.stand("Borduria", 0, 6, { mode: "defend" });
    return kit.begin({ armySizeOf: (owner) => (owner === "Aland" ? 10 : 2), musterOf: () => ({ table }), staff: createStaff({ command: (run, owner) => mobiliseOf(run, owner) }) });
  };
  const kit0 = worldOf({ layout: ["AAAAAAB", "AAAAAAB"], legend, step: 0.5 });
  const under = (run) => run.troops.filter((troop) => !troop.gone && troop.owner === "Aland").length;
  const run = setUp();
  run.step();
  assert.equal(under(run), 10, "the day its war begins, all it can field");
  // Three are lost: a look within the month calls up nobody, as it did at every look.
  for (const troop of run.troops.filter((entry) => entry.owner === "Aland").slice(0, 3)) run.finish(troop, "destroyed");
  for (let day = 1; day < 29; day += 1) run.step();
  assert.equal(under(run), 7, "nobody more within the month");
  for (let day = 29; day < 31; day += 1) run.step();
  assert.equal(under(run), 9, "a month on, thin: STAFF_CALL_UP_THIN of all it can field");
  // Its capital within reach of the enemy: half of all it can field more, past it if need be, to one and a half times it.
  const near = setUp({ capitalNear: true });
  near.step();
  for (let day = 1; day < 31; day += 1) near.step();
  assert.equal(under(near), 15, "its heart at stake, past all it can field in peace");
});

test("a country's army: what it can field, what it keeps in peace, and of which kinds", () => {
  assert.equal(armySizeOf(24), 576);
  assert.equal(standingSizeOf(24), 144);
  assert.equal(armySizeOf(0.1), 2);
  assert.equal(standingSizeOf(0.1), 1);
  // Four times the formations they were (and so four times the men: a formation is as many as ever), at war and in peace.
  for (const weight of [2, 2.5, 8, 24, 60]) {
    assert.equal(armySizeOf(weight) / armySizeOf(weight, FORMATIONS_PER_POINT_FIRST), FORMATIONS_PER_POINT / FORMATIONS_PER_POINT_FIRST);
    assert.ok(Math.abs(standingSizeOf(weight) / standingSizeOf(weight, FORMATIONS_PER_POINT_FIRST) - 4) < 0.6, `standing at weight ${weight}`);
  }
  assert.equal(FORMATIONS_PER_POINT / FORMATIONS_PER_POINT_FIRST, 4);
  // No country fields more than the most one may.
  assert.equal(armySizeOf(1000), FORMATIONS_PER_OWNER_MOST);
  const kinds = kindsOf(20, 2);
  assert.equal(kinds.length, 20);
  assert.equal(kinds.filter((kind) => kind === "armor").length, 2);
  assert.equal(kinds.filter((kind) => kind === "artillery").length, 3);
  // A horde nearly all horse.
  assert.equal(kindsOf(10, 0, { armour: 0.9, artillery: 0 }).filter((kind) => kind === "armor").length, 9);
  assert.deepEqual(shareOut(10, [3, 1, 1]), [6, 2, 2]);
  assert.deepEqual(shareOut(2, [1, 1, 1]), [1, 1, 0]);
  assert.equal(shareOut(7, [5, 2, 9]).reduce((sum, value) => sum + value, 0), 7);
});

test("an army stands at home in its own towns, the capital first, and never along a border", () => {
  const world = worldOf({ layout: ["AAAB"], legend, step: 1 });
  const cities = [
    { name: "Alba", lng: world.place(0, 0)[0], lat: world.place(0, 0)[1], population: 800000, capital: true },
    { name: "Mid", lng: world.place(0, 1)[0], lat: world.place(0, 1)[1], population: 300000 },
    { name: "Brod", lng: world.place(0, 3)[0], lat: world.place(0, 3)[1], population: 900000, capital: true },
  ];
  const holderOf = (region) => world.map.owners.get(world.atlas.regions[region].id);
  const stations = stationsOf(world.atlas, "Aland", { cities, holderOf });
  assert.deepEqual(stations.map((station) => station.name), ["Alba", "Mid"]);
  const army = armyAtHome(world.atlas, "Aland", 9, { stations, era: 2 });
  assert.equal(army.length, 9);
  const near = (name) => army.filter((formation) => kmBetween(formation.lng, formation.lat, cities.find((city) => city.name === name).lng, cities.find((city) => city.name === name).lat) < 40).length;
  assert.ok(near("Alba") > near("Mid"));
  assert.equal(near("Alba") + near("Mid"), 9);
  // The region at the border, which has no town, has nobody in it.
  assert.equal(army.filter((formation) => world.atlas.regionAt(formation.lng, formation.lat) === world.region(0, 2)).length, 0);
  // Every formation stands on its own country's ground.
  assert.ok(army.every((formation) => holderOf(world.atlas.regionAt(formation.lng, formation.lat)) === "Aland"));
  // A country with no town on the map stands its army in the middle of its largest regions.
  assert.equal(stationsOf(world.atlas, "Aland", { cities: [], holderOf }).length, 3);
});

test("a base stands on the golden spiral round its station: no two on one place, each on its owner's ground", () => {
  // A base of a big country's army (its whole army in peace, at its dozen towns, some fifty a base) stands
  // within forty kilometres of its station: one mark on the map from afar (Game/Map/forcesFeatures.js BASE_NEAR_KM).
  const world = worldOf({ layout: ["A"], legend, step: 4 });
  const middle = world.atlas.regions[world.region(0, 0)].at;
  const station = { lng: middle[0], lat: middle[1], region: world.region(0, 0) };
  for (const era of [0, 1, 2, 3]) {
    const places = Array.from({ length: 100 }, (_, index) => stationPlace(world.atlas, station, index, era));
    assert.deepEqual(places[0], [station.lng, station.lat], "the first on the station");
    // Each on the spiral (globe.js spiralStep): the n-th as far out as the square root of n steps.
    const step = baseGap(era) / Math.sqrt(Math.PI);
    for (const index of [1, 2, 10, 50, 99]) {
      const km = kmBetween(places[index][0], places[index][1], station.lng, station.lat);
      assert.ok(Math.abs(km - step * Math.sqrt(index)) < 0.02 * step * Math.sqrt(index) + 0.01, `era ${era}: place ${index} at ${km.toFixed(2)} km`);
    }
    let far = 0;
    let nearest = Infinity;
    for (let one = 0; one < places.length; one += 1) {
      far = Math.max(far, kmBetween(places[one][0], places[one][1], station.lng, station.lat));
      for (let other = one + 1; other < places.length; other += 1) nearest = Math.min(nearest, kmBetween(places[one][0], places[one][1], places[other][0], places[other][1]));
    }
    assert.ok(far <= 40, `era ${era}: ${far.toFixed(1)} km`);
    assert.ok(nearest >= 0.97 * step, `era ${era}: none nearer another than a step of the spiral (${nearest.toFixed(2)} km)`);
  }
  // The same station, the same places, every time.
  assert.deepEqual(stationPlace(world.atlas, station, 37, 2), stationPlace(world.atlas, station, 37, 2));
  // A body of BASE_SIZE a base: an army four times as large stands in as many bases as one a quarter of it did at four.
  assert.equal(BASE_SIZE, 16);
});

test("a base at a town on the coast or a border passes over the places of its spiral off its owner's ground, and stacks none on the town", () => {
  // Aland's town at the corner of its region, with the sea to the north and west and Borduria to the east.
  const world = worldOf({ layout: ["~~~", "~AB", "~AA"], legend, step: 0.4 });
  const holderOf = (region) => world.map.owners.get(world.atlas.regions[region].id);
  const [lng, lat] = world.place(1, 1, -0.45, 0.45);
  const town = { name: "Port", lng, lat, population: 900000, capital: true };
  const stations = stationsOf(world.atlas, "Aland", { cities: [town], holderOf });
  const army = armyAtHome(world.atlas, "Aland", 200, { stations, era: 2, holderOf });
  assert.equal(army.length, 200);
  const spots = new Set(army.map((formation) => `${formation.lng.toFixed(5)},${formation.lat.toFixed(5)}`));
  assert.equal(spots.size, 200, "no two on one place");
  assert.ok(army.every((formation) => holderOf(world.atlas.regionAt(formation.lng, formation.lat)) === "Aland"), "every one on Aland's own ground: none in the sea, none in Borduria");
  assert.equal(army.filter((formation) => formation.lng === town.lng && formation.lat === town.lat).length, 1, "one on the town itself");
  // A town on an island too small to hold its base at the base's spacing: its formations stand closer, on the
  // island, and still none on another's place.
  const isle = worldOf({ layout: ["~~~", "~A~", "~~~"], legend, step: 0.01 });
  const islandTown = { name: "Isle", lng: isle.place(1, 1)[0], lat: isle.place(1, 1)[1], population: 50000, capital: true };
  const isleHolder = (region) => isle.map.owners.get(isle.atlas.regions[region].id);
  const garrison = armyAtHome(isle.atlas, "Aland", 50, { stations: stationsOf(isle.atlas, "Aland", { cities: [islandTown], holderOf: isleHolder }), era: 2, holderOf: isleHolder });
  assert.equal(new Set(garrison.map((formation) => `${formation.lng},${formation.lat}`)).size, 50, "fifty places on a little island");
  assert.ok(garrison.every((formation) => isle.atlas.regionAt(formation.lng, formation.lat) >= 0), "all of them on it");
  // Without its owner's other ground to spread onto it keeps to the station's own region.
  const kept = armyAtHome(world.atlas, "Aland", 60, { stations, era: 2 });
  assert.ok(kept.every((formation) => world.atlas.regionAt(formation.lng, formation.lat) === stations[0].region));
  assert.equal(new Set(kept.map((formation) => `${formation.lng},${formation.lat}`)).size, 60);
});

test("what a country may still call up is never more than its people can give, less what it has drawn on them", () => {
  const world = worldOf({ layout: ["AA"], legend });
  world.stand("Aland", 0, 0);
  // Its weight would field forty; its people can give the men of six formations.
  const run = world.begin({ armySizeOf: () => 41, menLeft: () => 6 * MEN_PER_FORMATION[2], musterOf: () => ({ table: [1] }) });
  assert.equal(run.reserveOf("Aland"), 6);
  assert.equal(run.callUp("Aland", 40), 6);
  assert.equal(run.reserveOf("Aland"), 0, "those coming are counted");
  run.step();
  assert.equal(run.troops.filter((troop) => !troop.gone).length, 7);
  assert.equal(run.reserveOf("Aland"), 0, "those drawn on are counted");
  // The story's call-up past the army kept in peace (storyOrders.js) draws on the same people.
  assert.equal(run.callUp("Aland", Infinity, { beyond: true }), 0);
});

test("a call-up comes in over the days its country's curve gives, never more than it has left to call", () => {
  const world = worldOf({ layout: ["AA"], legend });
  world.stand("Aland", 0, 0);
  // A tenth has come on the first day, half by the fifth, all by the tenth.
  const table = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
  const run = world.begin({ armySizeOf: () => 11, musterOf: () => ({ table }) });
  assert.equal(run.reserveOf("Aland"), 10);
  assert.equal(run.callUp("Aland", 40), 10, "it has ten more to call, whatever is asked");
  assert.equal(run.reserveOf("Aland"), 0);
  const under = () => run.troops.filter((troop) => !troop.gone).length;
  run.step();
  assert.equal(under(), 2);
  for (let day = 1; day < 5; day += 1) run.step();
  assert.equal(under(), 6);
  for (let day = 5; day < 12; day += 1) run.step();
  assert.equal(under(), 11);
  const result = run.result();
  assert.deepEqual(result.forces.callups, []);
  assert.equal(result.drawn.find((entry) => entry.owner === "Aland").men, 10 * MEN_PER_FORMATION[2]);
  // Half way through, what is still to come is kept with the world.
  const half = world.begin({ armySizeOf: () => 11, musterOf: () => ({ table }) });
  half.callUp("Aland", 10);
  for (let day = 0; day < 5; day += 1) half.step();
  assert.deepEqual(half.result().forces.callups, [{ owner: "Aland", since: "d0", want: 10, raised: 5 }]);
  assert.equal(calledUp(table, 3), 0.4);
  assert.equal(calledUp(null, 0), 1);
});

test("a staff does nothing in peace, and leaves a player's formations alone in war", () => {
  const world = worldOf({ layout: ["AAB"], legend });
  const ours = [world.stand("Aland", 0, 0), world.stand("Aland", 0, 0, { north: 0.1 })];
  const theirs = [world.stand("Borduria", 0, 2)];
  const peace = world.run(20, { staff: createStaff() });
  assert.equal(peace.forces.orders.length, 0);
  assert.ok(ours.every((troop) => peace.at(troop.id).lng === troop.lng));
  world.wars = atWar;
  const played = world.run(20, { staff: createStaff({ players: ["Aland"] }) });
  assert.ok(played.forces.orders.length > 0);
  assert.ok(played.forces.orders.every((order) => order.owner === "Borduria" && order.by === "staff"));
  assert.ok(ours.every((troop) => played.at(troop.id).order === ""));
  assert.ok(theirs.length === 1);
});

test("a staff defends its border, masses where the enemy is thin, and takes ground with it", () => {
  // Aland, three times Borduria's size, on a border three regions long.
  const world = worldOf({ layout: ["AAB", "AAB", "AAB"], legend, wars: atWar });
  for (let row = 0; row < 3; row += 1) for (const north of [-0.2, 0, 0.2]) world.stand("Aland", row, 0, { north });
  for (let row = 0; row < 3; row += 1) world.stand("Borduria", row, 2);
  const result = world.run(120, { staff: createStaff(), armySizeOf: () => 0 });
  const taken = result.flips.filter((flip) => flip.to === "Aland").length;
  assert.ok(taken >= 1, `the stronger takes ground (${taken} regions in 120 days)`);
  assert.equal(result.flips.filter((flip) => flip.to === "Borduria").length, 0, "the weaker does not: it has not the odds, and its staff does not throw it away");
  const kinds = new Set(result.forces.orders.map((order) => `${order.owner}:${order.kind}`));
  assert.ok(kinds.has("Aland:take"));
  assert.ok(kinds.has("Borduria:dig"));
  assert.ok(!kinds.has("Borduria:take"));
  // And the same again is the same.
  const again = world.run(120, { staff: createStaff(), armySizeOf: () => 0 });
  assert.deepEqual(again.flips, result.flips);
});

test("a staff at war calls up what its country has left, and throws intruders off its ground", () => {
  const world = worldOf({ layout: ["AAB"], legend, wars: atWar });
  world.stand("Aland", 0, 0);
  world.stand("Aland", 0, 0, { north: 0.1 });
  world.stand("Aland", 0, 0, { north: -0.1 });
  // One of Borduria's stands on Aland's ground, far from its own.
  const raider = world.stand("Borduria", 0, 0, { east: 0.3 });
  const run = world.begin({ staff: createStaff({ players: ["Borduria"] }), armySizeOf: (owner) => (owner === "Aland" ? 8 : 1), musterOf: () => ({ table: [1] }) });
  run.step();
  assert.equal(run.troops.filter((troop) => troop.owner === "Aland").length, 8, "all it had left to call has come");
  assert.ok(run.orders.some((order) => order.owner === "Aland" && order.kind === "attack"), "the raider is to be attacked");
  for (let day = 1; day < 40; day += 1) run.step();
  const there = run.troops.find((troop) => troop.id === raider.id);
  assert.ok(there.gone || there.out || there.strength < 60, "and is");
});

test("a country at peace that an incursion is made on defends itself, and no more: it goes to war over nothing", () => {
  // "mexico didnt even react" (the owner, 2026-11-26): its staff looked only at its wars.
  const world = worldOf({ layout: ["AANNN"], legend });
  const raiders = [0, 1].map((index) => world.stand("Aland", 0, 1, { mode: "conquer", north: index * 0.1 }));
  world.order({ owner: "Aland", kind: "move", units: raiders.map((troop) => troop.id), to: world.place(0, 3) });
  for (const north of [-0.1, 0, 0.1]) world.stand("Neutralia", 0, 4, { mode: "station", north });
  const run = world.begin({ staff: createStaff({ players: ["Aland"] }), armySizeOf: () => 0 });
  run.step();
  assert.deepEqual(run.incursionsOn("Neutralia"), ["aland"]);
  assert.ok(run.orders.some((order) => order.owner === "Neutralia" && order.by === "staff"), "it looks the morning the incursion begins");
  for (let day = 1; day < 30; day += 1) run.step();
  const given = run.orders.filter((order) => order.owner === "Neutralia");
  assert.ok(given.some((order) => order.kind === "attack"), "those on its ground are thrown out");
  assert.ok(given.every((order) => order.kind === "attack" || order.kind === "dig" || order.kind === "hold"), given.map((order) => order.kind).join(", "));
  assert.ok(given.every((order) => order.regions.every((id) => run.holders.sovereign(run.atlas.indexOf.get(id)) === "Neutralia")), "only on its own ground");
  assert.ok(run.result().battles.some((battle) => battle.sides.some((side) => side.owner === "Neutralia") && battle.sides.some((side) => side.owner === "Aland")), "they fought");
  // Nothing of Aland's is taken for it, and no war comes of it here.
  const claims = run.ground.write().claims ?? {};
  assert.ok([0, 1].every((col) => run.holders.holder(world.region(0, col)) === "Aland" && !(claims[world.id(0, col)] ?? []).some((band) => band[0] === "Neutralia")));
  assert.equal(run.relations.atWar("Neutralia"), false);
  // Its pursuit onto Aland's ground is its defence: the only incursion is Aland's.
  assert.deepEqual([...run.incursionLog.values()].map((entry) => [entry.by, entry.on]), [["Aland", "Neutralia"]]);
});

test("a country at war that an incursion is also made on takes nothing of the one making it", () => {
  const world = worldOf({ layout: ["NNBAA"], legend: { ...legend, N: "Neutralia" }, wars: [war("Aland", "Borduria")] });
  // Borduria's own war is with Aland; Neutralia's troops come conquering onto Borduria's ground.
  for (let at = 0; at < 10; at += 1) world.stand("Borduria", 0, 2, { north: (at - 4.5) * 0.04 });
  const raider = world.stand("Neutralia", 0, 1, { mode: "conquer" });
  world.order({ owner: "Neutralia", kind: "move", units: [raider.id], to: world.place(0, 2, 0.3) });
  const run = world.begin({ staff: createStaff({ players: ["Neutralia", "Aland"] }), armySizeOf: () => 0 });
  run.step();
  assert.deepEqual(run.incursionsOn("Borduria"), ["neutralia"]);
  for (let day = 1; day < 20; day += 1) run.step();
  const taking = run.orders.filter((order) => order.owner === "Borduria" && order.kind === "take");
  assert.ok(taking.length > 0, "it goes on with its own war");
  assert.ok(taking.every((order) => order.regions.every((id) => run.holders.sovereign(run.atlas.indexOf.get(id)) !== "Neutralia")), "and goes onto Aland's ground for it, never Neutralia's");
});

test("a country at war with no formation on land still calls up its reserve, under the plain staff and the commander alike", async () => {
  const { createCommander } = await import("./planner.js");
  for (const command of [undefined, createCommander()]) {
    const kit = worldOf({ layout: ["AAAABBBB", "AAAABBBB"], legend, step: 1, wars: atWar });
    for (let at = 0; at < 6; at += 1) kit.stand("Aland", at % 2, at % 4);
    const run = kit.begin({ menLeft: () => 1e9, armySizeOf: () => 10, staff: createStaff(command ? { command } : {}) });
    for (let day = 0; day < 20; day += 1) run.step();
    assert.equal(run.troops.filter((troop) => !troop.gone && troop.owner === "Borduria").length, 10, command ? "the commander's" : "the plain staff's");
  }
});
