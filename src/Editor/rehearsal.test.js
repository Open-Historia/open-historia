// Run: node --test src/Editor/rehearsal.test.js
import test from "node:test";
import assert from "node:assert/strict";
import clipping from "polygon-clipping";
import { previewAtlasOf, previewMapOf, previewWarsOf, previewWorldOf, warPreviewContextOf } from "./warPreview.js";
import { previewDocumentOf } from "./warPreviewDoc.js";
import { createReplay, forcesOnDay, pretendPairsOf, rehearsalFrameOf, rehearsalStartOf, rehearsalSummaryOf, runRehearsal } from "./rehearsal.js";
import { answerPreview, createPreviewState } from "./warPreviewWorkerCore.js";
import { rehearseTurn } from "../Game/AI/forcesTurnCore.js";
import { waysOf } from "../Game/Map/forcesMarchReplay.js";

// A map of square regions a degree wide, each letter a region of that country, "." open sea:
//   AAABBB
//   AAABBB
//   AAA.CC
const LAYOUT = ["AAABBB", "AAABBB", "AAA.CC"];
const OWNERS = { A: "Aland", B: "Borduria", C: "Cisland" };
const WEST = 10;
const NORTH = 50;
const regionsOf = () => {
  const features = [];
  LAYOUT.forEach((line, row) => [...line].forEach((letter, column) => {
    if (!OWNERS[letter]) return;
    const id = `r${row}${column}`;
    const west = WEST + column;
    const north = NORTH - row;
    features.push({ type: "Feature", id, geometry: { type: "Polygon", coordinates: [[[west, north], [west + 1, north], [west + 1, north - 1], [west, north - 1], [west, north]]] }, properties: { id, owner: OWNERS[letter], name: `Region ${row}${column}`, typeId: "land" } });
  }));
  return { type: "FeatureCollection", features };
};
const city = (name, row, column, population = 300000, tags = ["city"]) => ({ id: `c-${name}`, name, coord: [WEST + column + 0.5, NORTH - row - 0.5], population, tags });
const docOf = () => ({
  metadata: { name: "Test", kind: "import-world", startDate: "1916-02-21" },
  polities: { Aland: { name: "Aland" }, Borduria: { name: "Borduria" }, Cisland: { name: "Cisland" } },
  groups: {},
  types: [{ id: "land", name: "Land" }],
  features: [city("Alton", 0, 0, 900000, ["city", "capital"]), city("Ast", 2, 1), city("Bord", 0, 5, 500000, ["city", "capital"]), city("Bry", 1, 4), city("Cis", 2, 5)],
  units: [],
  warSettings: { mechanics: { weather: false } },
  terrainAreas: [],
  fortifications: [],
  climateZones: [],
  freezingRegions: [],
  relations: [],
  relationEdits: [],
  puppets: [],
});
const FRONT = { name: "The Line", sides: [["Aland"], ["Borduria"]], war: true, troops: [6, 2], stance: ["advance", "hold"] };
const stagesOf = (world = {}) => {
  const context = warPreviewContextOf(world, { gameDate: "1916-02-21" });
  const seed = previewWorldOf({ doc: previewDocumentOf(docOf()), regions: regionsOf(), context });
  const map = previewMapOf(seed);
  const atlas = previewAtlasOf(map, "test");
  return { seed, map, atlas, wars: previewWarsOf(context), context };
};

test("pretend pairs: two different countries, each pair once, whichever way round", () => {
  assert.deepEqual(pretendPairsOf([["Aland", "Borduria"], ["Borduria", "Aland"], ["Aland", "aland"], ["", "Cisland"], ["Aland", "Cisland"]]), [["Aland", "Borduria"], ["Aland", "Cisland"]]);
});

test("the start: the scenario's pre-history and fronts write its wars as a new game does, and a pretend war is the rehearsal's alone", () => {
  const prehistory = {
    events: [{ id: "e1", date: "1915-08-01", title: "Borduria and Cisland fall out", description: "x" }],
    updates: { warUpdates: [{ id: "war-b-c", op: "start", actors: ["Borduria"], opponents: ["Cisland"], eventIds: [], eventIndexes: [0] }] },
  };
  const stages = stagesOf({ scenarioFronts: [FRONT], prehistory });
  const seedBefore = JSON.stringify(stages.seed.world);
  const start = rehearsalStartOf({ ...stages, pretend: [["Aland", "Cisland"], ["Borduria", "Aland"]] });
  const sides = start.wars.map((war) => [war.sideA.join(), war.sideB.join(), war.pretend]);
  assert.ok(sides.some(([a, b, pretend]) => a === "Borduria" && b === "Cisland" && !pretend), `the pre-history's war: ${JSON.stringify(sides)}`);
  assert.ok(sides.some(([a, b, pretend]) => a === "Aland" && b === "Borduria" && !pretend), "the front's war");
  assert.ok(sides.some(([a, b, pretend]) => a === "Aland" && b === "Cisland" && pretend), "the pretend war");
  assert.equal(sides.filter(([a, b]) => [a, b].sort().join() === "Aland,Borduria").length, 1, "a pair already at war is not put at war twice");
  assert.deepEqual(start.world.scenarioFronts, [], "the fronts are stood up, as the game clears them");
  assert.ok(start.world.forces.formations.length > 0);
  assert.equal(start.world.prehistory, undefined, "the record has done its work");
  assert.equal(JSON.stringify(stages.seed.world), seedBefore, "nothing of the scenario is changed");
  assert.ok(!stages.context.world.wars, "and no pretend war reaches what the scenario keeps");
});

test("the run: the real engine and the commander for so many days, the same every time; its days kept for the replay", async () => {
  const stages = stagesOf({ scenarioFronts: [FRONT] });
  const start = rehearsalStartOf(stages);
  const days = [];
  const done = await runRehearsal({ start, ...stages, days: 25, onDay: (day, total) => days.push([day, total]) });
  assert.equal(done.days, 25);
  assert.equal(done.dates.length, 26);
  assert.equal(done.dates[0], "1916-02-21");
  assert.deepEqual(days[days.length - 1], [25, 25]);
  assert.ok(done.result.battles.length > 0, "the front is fought on");
  const again = await runRehearsal({ start: rehearsalStartOf(stages), ...stages, days: 25 });
  assert.deepEqual(again.result.flips, done.result.flips, "the same war each time");
  assert.deepEqual(again.result.battles, done.result.battles);
  assert.equal(done.result.forces.tracks.n, 25, "the ways each formation went, for the replay");
  // Every pocket closed is counted by its day, those past what the world keeps too (forces/state.js FILLED_MOST).
  assert.equal(done.record.pocketsBy(25).length, done.result.forces.filled.length);
  assert.ok(done.record.pocketsBy(3).length <= done.record.pocketsBy(25).length);
  // The summary: each country by name, what it gained and lost by region name.
  const summary = rehearsalSummaryOf(done, start.setting);
  assert.ok(summary.length >= 2);
  for (const row of summary) {
    assert.ok(["Aland", "Borduria"].includes(row.owner), row.owner);
    for (const name of [...row.gained, ...row.lost]) assert.match(name, /^Region \d\d$/);
  }
  const aland = summary.find((row) => row.owner === "Aland");
  const borduria = summary.find((row) => row.owner === "Borduria");
  assert.deepEqual(aland.gained, borduria.lost, "ground gained is ground lost");
  assert.equal(aland.battles, borduria.battles);
  // By a day: never more than by the end.
  const early = rehearsalSummaryOf(done, start.setting, 3);
  const earlyAland = early.find((row) => row.owner === "Aland") ?? { battles: 0, gained: [] };
  assert.ok(earlyAland.battles <= aland.battles && earlyAland.gained.length <= aland.gained.length);
  assert.ok(early.every((row) => row.formationsLost <= (summary.find((other) => other.owner === row.owner)?.formationsLost ?? 0)));
});

test("each day's run is told to onDay with the engine's run, to be read (rehearseTurn)", async () => {
  const stages = stagesOf({ scenarioFronts: [FRONT] });
  const start = rehearsalStartOf(stages);
  const seen = [];
  await rehearseTurn({ world: start.world, game: start.game, campaignId: "x", days: 3, front: stages.map.front, atlas: stages.atlas, onDay: (day, days, run) => seen.push([day, days, Array.isArray(run?.troops)]) });
  assert.deepEqual(seen, [[1, 3, true], [2, 3, true], [3, 3, true]]);
});

test("called off between two days: the run stops there, whatever its length", async () => {
  const stages = stagesOf({ scenarioFronts: [FRONT] });
  const start = rehearsalStartOf(stages);
  let fought = 0;
  await assert.rejects(runRehearsal({
    start,
    ...stages,
    days: 100000,
    onDay: (day) => { fought = day; },
    pause: async () => {
      if (fought >= 4) throw Object.assign(new Error("off"), { aborted: true });
    },
  }), (error) => error.aborted === true);
  assert.equal(fought, 4);
});

test("a day of it on the map: the counters where their ways had them, and the ground each side held, in its colour", async () => {
  const stages = stagesOf({ scenarioFronts: [FRONT] });
  const start = rehearsalStartOf(stages);
  const done = await runRehearsal({ start, ...stages, days: 25 });
  const replay = createReplay();
  const colorOf = (owner) => (owner === "Aland" ? "rgb(200, 0, 0)" : owner === "Borduria" ? "rgb(0, 0, 200)" : "rgb(120, 120, 120)");
  const first = rehearsalFrameOf({ rehearsal: done, replay, setting: start.setting, atlas: stages.atlas, clip: clipping, day: 0, colorOf });
  const last = rehearsalFrameOf({ rehearsal: done, replay, setting: start.setting, atlas: stages.atlas, clip: clipping, day: 25, colorOf });
  assert.equal(first.date, "1916-02-21");
  assert.equal(last.date, done.dates[25]);
  assert.ok(last.forces.counters.features.length > 0);
  for (const feature of last.ground.fills.features) assert.ok(["rgb(200, 0, 0)", "rgb(0, 0, 200)", "rgb(120, 120, 120)"].includes(feature.properties.rgb));
  if (done.result.flips.length > 0) assert.ok(last.ground.fills.features.some((feature) => feature.properties.rgb === "rgb(200, 0, 0)"), "Aland's ground taken");
  // A formation that went somewhere stands where its way had it on the day.
  const ways = waysOf(done.result.forces.tracks);
  const moved = done.result.forces.formations.find((formation) => ways.has(formation.id) && ways.get(formation.id)[0].day === 0);
  if (moved) {
    const way = ways.get(moved.id);
    const onFirst = forcesOnDay(done.result.forces, 0).formations.find((formation) => formation.id === moved.id);
    assert.deepEqual([onFirst.lng, onFirst.lat], [way[0].lng, way[0].lat]);
  }
  // The shapes are kept: drawn once for the same ground.
  const kept = replay.shapes.size;
  rehearsalFrameOf({ rehearsal: done, replay, setting: start.setting, atlas: stages.atlas, clip: clipping, day: 25, colorOf });
  assert.equal(replay.shapes.size, kept);
});

test("the worker: a saved scenario rehearsed a day at a time, told as it goes, called off on its word, and a day of it asked", async () => {
  const state = createPreviewState();
  const posted = [];
  const post = (reply) => posted.push(reply);
  const doc = previewWorldOf({ doc: previewDocumentOf(docOf()), regions: regionsOf(), context: warPreviewContextOf({ scenarioFronts: [FRONT] }, { gameDate: "1916-02-21" }) });
  const cities = doc.cities;
  const bytes = new TextEncoder().encode(JSON.stringify(regionsOf()));
  answerPreview({ kind: "seed", id: 1, world: doc.world, game: { gameDate: "1916-02-21" }, regions: bytes, cities, context: { features: null }, colors: { Aland: [200, 0, 0] } }, { state, post });
  assert.equal(posted.at(-1).kind, "seeded", posted.at(-1).error);
  answerPreview({ kind: "ask", id: 2, layer: "try" }, { state, post });
  const asked = posted.at(-1);
  assert.equal(asked.kind, "answer", asked.error);
  assert.deepEqual(asked.value.countries, ["Aland", "Borduria", "Cisland"]);
  assert.equal(asked.value.wars.length, 1);
  // Called off on its word: a second message while it runs.
  const going = answerPreview({ kind: "rehearse", id: 3, days: 100000, pretend: [["Aland", "Cisland"]] }, { state, post });
  await new Promise((resolve) => setTimeout(resolve, 30));
  answerPreview({ kind: "rehearsal-cancel", id: 3 }, { state, post });
  await going;
  assert.equal(posted.find((reply) => reply.kind === "rehearsal-begun").wars.filter((war) => war.pretend).length, 1);
  assert.equal(posted.at(-1).kind, "rehearsal-cancelled");
  assert.equal(state.rehearsal, null);
  // A whole one, and a day of it.
  await answerPreview({ kind: "rehearse", id: 4, days: 12 }, { state, post });
  const done = posted.at(-1);
  assert.equal(done.kind, "rehearsal-done", done.error);
  assert.equal(done.days, 12);
  assert.equal(done.from, "1916-02-21");
  assert.ok(posted.some((reply) => reply.kind === "rehearsal-progress" && reply.id === 4 && reply.day === 12));
  await answerPreview({ kind: "rehearsal-day", id: 4, day: 6, map: true }, { state, post });
  const day = posted.at(-1);
  assert.equal(day.kind, "rehearsal-day", day.error);
  assert.equal(day.day, 6);
  assert.ok(day.frame.forces.counters.features.length > 0);
  assert.ok(Array.isArray(day.summary));
  // Another's day is not answered; forgotten, none is.
  const count = posted.length;
  await answerPreview({ kind: "rehearsal-day", id: 3, day: 2 }, { state, post });
  answerPreview({ kind: "rehearsal-forget" }, { state, post });
  await answerPreview({ kind: "rehearsal-day", id: 4, day: 2 }, { state, post });
  assert.equal(posted.length, count);
  // A test fight.
  answerPreview({ kind: "fight", id: 5, params: { attackers: { kind: "armor", count: 3 }, defenders: { kind: "infantry", count: 2 }, days: 5 } }, { state, post });
  assert.equal(posted.at(-1).kind, "fight", posted.at(-1).error);
  assert.equal(posted.at(-1).value.strength[0].length, 6);
});
