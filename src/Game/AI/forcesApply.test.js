// Run: node --test src/Game/AI/forcesApply.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { applyTurnForces, forcesLiveBlock, forcesMapKeyOf, forcesOn, forecastTurnForces, rehearseForces, withTurnForces } from "./forcesApply.js";
import { runTurnForces } from "./forcesTurn.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria", { startedDate: "1941-06-01" })];

const fought = async () => {
  const kit = worldOf({ layout: ["ABB", "ABB"], legend, wars: atWar });
  const troops = [kit.stand("Aland", 0, 0, { north: 0.1 }), kit.stand("Aland", 0, 0, { north: -0.1 })];
  kit.stand("Borduria", 1, 2);
  kit.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 1)] });
  const cities = [{ name: "Brod", lng: kit.place(0, 1)[0], lat: kit.place(0, 1)[1], population: 400000, capital: true }];
  const readers = { controllerOf: (id) => kit.map.owners.get(id) ?? "", sovereignOf: (id) => kit.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 0, militaryOf: () => null };
  const world = { forces: kit.forces, wars: atWar, fortifications: [], unitTypes: [] };
  const result = await runTurnForces({ world, atlas: kit.atlas, cities, readers, fromDate: "1941-06-22", toDate: "1941-07-22", seed: "s", era: 2, players: ["Aland", "Borduria"] });
  return { kit, cities, readers, world, result };
};

test("the engine is off unless it has been switched on for this browser, and then nothing here runs or reads anything", async () => {
  assert.equal(forcesOn(), false);
  assert.equal(await forecastTurnForces({ world: {}, game: { gameDate: "1941-06-22" } }), null);
  assert.equal(await applyTurnForces({ baseWorld: {}, baseGame: { gameDate: "1941-06-22" }, events: [{ id: "e1" }] }), null);
  assert.equal(await rehearseForces({ world: {}, game: {} }), null);
});

test("a time skip's story is told the period as the engine fought it: what changed hands, the fighting, the losses, and how the war stands", async () => {
  const { kit, cities, readers, world, result } = await fought();
  const block = forcesLiveBlock({ fromDate: "1941-06-22", toDate: "1941-07-22", days: 30, result }, { world, atlas: kit.atlas, cities, readers, player: "Aland" });
  const lines = block.split("\n");
  assert.equal(lines[0], "[Forces]");
  // What the player's own troops did comes first (forcesNews.js); then how the land war is fought.
  assert.equal(lines[1], "What Aland's troops do in this period, by its own orders:");
  const intro = lines.find((line) => line.startsWith("The land war is fought by the game itself"));
  // The story is the author: it is told how the days go by themselves, and that what it says instead is made to happen.
  assert.match(intro,/Below is how the days from 1941-06-22 to 1941-07-22 go if you say nothing more of the fighting: tell them that way\./);
  assert.match(intro,/You are the author: where the story needs the ground to be otherwise by a date, say what is to be so, and where it needs an army raised, sent, held back or lost, say so, as \[Directing the War\] tells: the armies make it so\. You place no troop yourself\./);
  assert.match(intro,/Only troops that are conquering take ground/);
  assert.match(intro,/a border runs wherever they have pushed it/);
  assert.match(block, /Towns taken: 1941-06-2\d Brod \(a capital\), taken from Borduria by Aland\./);
  assert.match(block, /Regions wholly taken: 1941-06-2\d Borduria 0-1, from Borduria by Aland\./);
  // How the war stands, with the period's change of hands in it: Borduria has lost a region, and its capital with
  // it, and part of what lies beyond (troops that are conquering take the ground they walk over, whatever region
  // it is in: how much of which is the engine's to say).
  assert.match(block, /- Borduria holds [123] of the 4 regions of its own land(?: and part of [12] more)?; Aland holds 1(?: and part of [12])?; its capital Brod is held by Aland\./);
  assert.match(block, /- Aland holds all 2 regions of its own land; it holds 1(?: and part of [12])? of Borduria's\./);
  assert.match(intro,/the ground they walk over as they go forward/);
  assert.match(block, /Aland's army as the period ends: 2 formations at \d+% strength/);
  assert.equal(forcesLiveBlock(null), "");
});

test("a world the forces engine has fought a turn for keeps its forces and lets go what the old engine kept of the same armies", async () => {
  const { result } = await fought();
  const before = { battlefields: [{ name: "Aland - Borduria front" }], units: [{ id: "wing", type: "air" }], formerUnits: [{ id: "u1", type: "infantry" }, { id: "fleet", type: "naval" }], startingForces: { formations: [{ id: "f1", owner: "Aland", lng: 20, lat: 50 }] }, fortifications: [], wars: atWar };
  const after = withTurnForces(before, result);
  assert.equal(after.forces, result.forces);
  assert.deepEqual(after.battlefields, []);
  assert.deepEqual(after.formerUnits, [], "carried over");
  assert.equal(after.startingForces, null, "the forces its scenario's author placed are the engine's own now");
  assert.deepEqual(after.units.map((unit) => unit.id), ["wing"]);
  assert.equal(withTurnForces(before, null), before);
});

test("a time skip calls the forces engine where it calls the old one: before its story, when applying it, and in its prompt", () => {
  const source = readFileSync(fileURLToPath(new URL("./gameplay.js", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  const at = (text) => {
    const index = source.indexOf(text);
    assert.ok(index >= 0, `gameplay.js no longer has: ${text}`);
    return index;
  };
  // The opening roster counts casualties before its war log or country names change.
  assert.ok(at("const turnFronts = await applyTurnFronts({") < at("const turnForces = await applyTurnForces({"));
  assert.ok(at("const turnForces = await applyTurnForces({") < at("...(turnForces ? { forces: turnForces.forces, battlefields: [], fortifications: turnForces.fortifications, formerUnits: withTurnForces(baseWorld, turnForces).formerUnits, startingForces: null } : null),"));
  assert.ok(at("...withPeaceBorders(withFrontManpower(baseWorld, turnForces), turnForces?.peaceBorders)") <
    at("forcesWarLog: logForcesWars(baseWorld?.forcesWarLog"));
  // Fought before the story is asked for, and told in its prompt.
  assert.ok(at("const foughtBefore = await forecastTurnFronts({") < at("const forcesForecast = await forecastTurnForces({"));
  at("if (variables.forcesForecast?.block) blocks.push(variables.forcesForecast.block);");
});

// One key of a map as the engine reads it, its waters with it, everywhere it is kept: the worker's maps were kept by the
// map's own key alone, so water changed in a sitting reached the page's map and never the worker's.
test("the engine's map is told apart by its waters too, and that one key is the one every map of it is kept by", () => {
  const front = { map: { key: "europe" } };
  const plain = forcesMapKeyOf(front, {});
  assert.equal(plain, "europe");
  const marked = forcesMapKeyOf(front, { warSettings: { seaMarks: [{ lng: 10, lat: 50, km: 20, water: true }] } });
  const moved = forcesMapKeyOf(front, { warSettings: { seaMarks: [{ lng: 11, lat: 50, km: 20, water: true }] } });
  const lake = forcesMapKeyOf(front, { regionTypes: [{ id: "lake", name: "Lake", water: true }] });
  assert.equal(new Set([plain, marked, moved, lake]).size, 4, "a water marked, moved, or a type made water: another map");
  assert.equal(forcesMapKeyOf(front, { warSettings: { seaMarks: [{ lng: 10, lat: 50, km: 20, water: true }] } }), marked, "the same water, the same map");
  // (The page's maps, the worker's, and what the forecast is matched by, all by it: no map kept by the map's own key.)
  const source = readFileSync(fileURLToPath(new URL("./forcesApply.js", import.meta.url)), "utf8");
  assert.deepEqual(source.match(/clean\(front\??\.map\?\.key\)/g), ["clean(front?.map?.key)"], "the map's own key is read in forcesMapKeyOf alone");
});
