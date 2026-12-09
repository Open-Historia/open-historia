// Run: node --test src/Game/AI/forcesTurnCore.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { buildAtlas } from "../../runtime/forces/atlas.js";
import { createForcesRun } from "../../runtime/forces/run.js";
import { withWings } from "../../runtime/forces/state.js";
import { sizeOf } from "../../runtime/forces/copy.js";
import { applyTurn, checkpointEveryOf, forecastTurn, forgetForecast, watchedWorld, worldPrintOf } from "./forcesTurnCore.js";
import { answerTurn } from "./forcesTurnWorkerCore.js";
import { forcesInput, forcesPlanOf, groundFidelityOf, resumeDayOf } from "./forcesTurn.js";
import { FULL_FIDELITY, TRIAL_FIDELITY } from "../../runtime/forces/constants.js";

const legend = { A: "Aland", B: "Borduria" };
const FROM = "1941-06-22";
const TO = "1941-07-12";
const DAYS = 20;

// Two countries at war, each led by its staff (nobody plays), Aland's troops sent to take Borduria's ground.
const setup = () => {
  const kit = worldOf({ layout: ["AAABBB", "AAABBB", "AAABBB"], legend, wars: [war("Aland", "Borduria", { startedDate: FROM })] });
  const troops = [0, 1, 2].flatMap((row) => [kit.stand("Aland", row, 2, { north: 0.1 }), kit.stand("Aland", row, 1)]);
  for (const row of [0, 1, 2]) kit.stand("Borduria", row, 3);
  kit.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(1, 3), kit.id(1, 4)] });
  const cities = [{ name: "Brod", lng: kit.place(1, 4)[0], lat: kit.place(1, 4)[1], population: 400000, capital: true }];
  const world = { forces: kit.forces, wars: [war("Aland", "Borduria", { startedDate: FROM })], fortifications: [], unitTypes: [], countryStats: {} };
  const game = { gameDate: FROM, round: 1 };
  const front = { baseOwners: kit.map.owners, map: { key: "kit", cities } };
  return { kit, world, game, front, regions: kit.map.regions };
};

const same = (result) => JSON.stringify({ ...result, forces: { ...result.forces } });
const turn = (setup, extra = {}) => ({ world: setup.world, game: setup.game, campaignId: "c", toDate: TO, requestedDays: DAYS, front: setup.front, atlas: setup.kit.atlas, mapKey: "kit", players: [], ...extra });
const applied = (setup, extra = {}) => turn(setup, { round: 2, ...extra });

// The applied run gone on with from the forecast, and the same applied run fought whole.
const bothWays = async (extra) => {
  const kit = setup();
  forgetForecast();
  await forecastTurn(turn(kit, { toDate: extra.toDate ?? TO, requestedDays: extra.requestedDays ?? DAYS }));
  const resumed = await applyTurn(applied(kit, extra));
  forgetForecast();
  const whole = await applyTurn(applied(kit, extra));
  assert.equal(whole.resumedFrom, null);
  assert.equal(same(resumed.result), same(whole.result));
  return resumed;
};

test("a run checkpointed on a morning goes on from it as it would have gone, and the checkpoint may be gone on from again", () => {
  const kit = setup();
  const inputOf = () => forcesInput({ world: kit.world, atlas: kit.kit.atlas, cities: kit.front.map.cities, readers: { controllerOf: (id) => kit.kit.map.owners.get(id) ?? "", sovereignOf: (id) => kit.kit.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 1, militaryOf: () => null }, fromDate: FROM, toDate: TO, seed: "s", era: 2, players: [], drawFills: true, recordTracks: true });
  const whole = createForcesRun(inputOf());
  let checkpoint = null;
  for (let day = 0; day < DAYS; day += 1) {
    if (day === 7) checkpoint = whole.checkpoint();
    whole.step();
  }
  for (const time of [1, 2]) {
    const resumed = createForcesRun(inputOf(), checkpoint);
    assert.equal(resumed.day, 7, `time ${time}`);
    for (let day = 7; day < DAYS; day += 1) resumed.step();
    assert.equal(same(resumed.result()), same(whole.result()), `time ${time}`);
  }
});

test("where the story changes nothing the applied war is the forecast's war, and no day is fought again", async () => {
  const resumed = await bothWays({});
  assert.equal(resumed.resumedFrom, DAYS);
  assert.equal(resumed.days, 0);
});

test("where the story changes the war on day 10 the applied run goes on from the last checkpoint on or before it, and comes to the same war as fought whole", async () => {
  const resumed = await bothWays({ events: [{ id: "e1", date: "1941-07-02", impacts: { forces: ["raise~Borduria~2"] } }] });
  // (Checkpointed as often as costs the least: a few days before at most.)
  assert.equal(checkpointEveryOf(DAYS), "auto");
  assert.ok(resumed.resumedFrom > 0 && resumed.resumedFrom <= 10, `resumed from ${resumed.resumedFrom}`);
  assert.equal(resumed.days, DAYS - resumed.resumedFrom);
});

test("a forecast's checkpoints share the ground tree's pages that did not change, are taken as far apart as costs the least, and past what they may hold every other is let go", async () => {
  // (A pager's copies of a large typed array keep it in pages; a page as it was the last copy's is that very page.)
  const { pager, copier } = await import("../../runtime/forces/copy.js");
  const pages = pager();
  const big = Int32Array.from({ length: 100000 }, (_, at) => at);
  const one = pages([])({ big });
  big[50000] = -1;
  const two = pages([])({ big });
  assert.equal(two.big.pages.filter((page, at) => page === one.big.pages[at]).length, one.big.pages.length - 1);
  assert.equal(copier()(two).big[50000], -1);
  assert.equal(copier()(one).big[50000], 50000, "a copy is never changed once made");
  assert.ok(copier()(two).big instanceof Int32Array);
  const kit = setup();
  const inputOf = () => forcesInput({ world: kit.world, atlas: kit.kit.atlas, cities: kit.front.map.cities, readers: { controllerOf: (id) => kit.kit.map.owners.get(id) ?? "", sovereignOf: (id) => kit.kit.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 1, militaryOf: () => null }, fromDate: FROM, toDate: TO, seed: "s", era: 2, players: [], drawFills: true, recordTracks: true });
  const run = createForcesRun(inputOf());
  const first = run.checkpoint();
  run.step();
  const after = run.checkpoint();
  assert.ok(after.bytes > 0, "a checkpoint tells what it made");
  // (Each is gone on from as the war fought whole: the first and the one after a day.)
  const whole = createForcesRun(inputOf());
  for (let day = 0; day < DAYS; day += 1) whole.step();
  for (const [made, day] of [[first, 0], [after, 1]]) {
    const resumed = createForcesRun(inputOf(), made);
    assert.equal(resumed.day, day);
    while (resumed.day < DAYS) resumed.step();
    assert.equal(same(resumed.result()), same(whole.result()), `from day ${day}`);
  }
  // As far apart as costs the least: a checkpoint a tenth of a day's cost, a month's war, every second morning.
  const { checkpointGap, runTurnForces } = await import("./forcesTurn.js");
  assert.deepEqual([checkpointGap(30, 0), checkpointGap(30, 0.1), checkpointGap(30, 0.04), checkpointGap(30, 1), checkpointGap(1, 0.1)], [1, 2, 2, 8, 1]);
  const args = { world: kit.world, atlas: kit.kit.atlas, cities: kit.front.map.cities, readers: { controllerOf: (id) => kit.kit.map.owners.get(id) ?? "", sovereignOf: (id) => kit.kit.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 1, militaryOf: () => null }, fromDate: FROM, toDate: TO, seed: "s", era: 2, players: [] };
  const all = await runTurnForces({ ...args, checkpointEvery: 1 });
  assert.deepEqual(all.checkpoints.map((entry) => entry.day), Array.from({ length: DAYS }, (_, at) => at + 1));
  const few = await runTurnForces({ ...args, checkpointEvery: 1, checkpointBytes: all.peak / 3 });
  const days = few.checkpoints.map((entry) => entry.day);
  assert.ok(days.length < DAYS && days.at(-1) === DAYS && days.slice(0, -1).every((day) => day % 2 === 0), days.join(","));
  assert.ok(few.peak <= all.peak);
  // (Which mornings are checkpointed changes nothing of the war.)
  const auto = await runTurnForces({ ...args, checkpointEvery: "auto" });
  assert.equal(auto.checkpoints[0].day, 1);
  assert.equal(auto.checkpoints.at(-1).day, DAYS);
  const { checkpoints: _all, peak: _a, ...allWar } = all;
  const { checkpoints: _auto, peak: _b, ...autoWar } = auto;
  assert.equal(same(autoWar), same(allWar));
});

// What the checkpoints hold is all of each, the engine's run's and the turn's (what is counted beside it): counted by the
// engine's alone, they held more than the budget they were given.
test("a turn's checkpoints are held to their budget whole, the turn's part of each with the engine's", async () => {
  const kit = setup();
  const { runTurnForces } = await import("./forcesTurn.js");
  const args = { world: kit.world, atlas: kit.kit.atlas, cities: kit.front.map.cities, readers: { controllerOf: (id) => kit.kit.map.owners.get(id) ?? "", sovereignOf: (id) => kit.kit.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 1, militaryOf: () => null }, fromDate: FROM, toDate: TO, seed: "s", era: 2, players: [] };
  const all = await runTurnForces({ ...args, checkpointEvery: 1 });
  const turnBytes = all.checkpoints.reduce((sum, entry) => sum + sizeOf([entry.checkpoint.turn]), 0);
  const engineBytes = all.checkpoints.reduce((sum, entry) => sum + entry.checkpoint.engine.bytes, 0);
  assert.ok(turnBytes > 0, "the turn keeps something of its own");
  assert.equal(all.peak, engineBytes + turnBytes, "none let go, the most held is all of every one");
});

// The forecast's checkpoints serve the applied run of its turn once: then they are let go, not held through the next
// turn's reading.
test("once the applied run has gone on from the forecast, the forecast's checkpoints are let go", async () => {
  const kit = setup();
  forgetForecast();
  await forecastTurn(turn(kit));
  const first = await applyTurn(applied(kit));
  assert.equal(first.resumedFrom, DAYS);
  const again = await applyTurn(applied(kit));
  assert.equal(again.resumedFrom, null);
  assert.equal(same(again.result), same(first.result));
});

test("a war the ledger ends on day 10 is the same war gone on with as fought whole", async () => {
  const ended = [{ ...war("Aland", "Borduria", { startedDate: FROM }), status: "ended", endedDate: "1941-07-02" }];
  const resumed = await bothWays({ warsAfter: ended });
  assert.ok(resumed.resumedFrom > 0 && resumed.resumedFrom <= 10);
});

test("a change on day 1 goes on from the second morning; ground the story hands over (told before the first day) is fought whole: no checkpoint is kept of the first morning", async () => {
  const early = await bothWays({ events: [{ id: "e1", date: "1941-06-23", impacts: { forces: ["raise~Borduria~2"] } }] });
  assert.equal(early.resumedFrom, 1);
  const kit = setup();
  const scripted = await bothWays({ events: [{ id: "e2", date: "1941-07-02", impacts: { regionControlOps: [{ op: "control", regionId: kit.kit.id(1, 3), toCode: "Aland" }] } }] });
  assert.equal(scripted.resumedFrom, null);
});

test("a season's skip works its ground out in full detail, as a short one does, and is gone on with as exactly", async () => {
  // (Every skip, whatever its length, in full; only the commanders' copies of the war work it out coarsely.)
  for (const days of [1, 14, 15, 50, 365]) assert.equal(groundFidelityOf(days), FULL_FIDELITY, `${days} days`);
  assert.notEqual(groundFidelityOf(50), TRIAL_FIDELITY);
  // (The resumed run comes to the same war as the whole run fought: bothWays.)
  const resumed = await bothWays({ toDate: "1941-08-11", requestedDays: 50, events: [{ id: "e1", date: "1941-07-22", impacts: { forces: ["raise~Borduria~2"] } }] });
  assert.ok(resumed.resumedFrom > 0 && resumed.resumedFrom <= 30);
  assert.equal(resumed.result.days, 50);
});

test("a world that is not the same in every field the forecast read is fought whole", async () => {
  const kit = setup();
  forgetForecast();
  await forecastTurn(turn(kit));
  const other = await applyTurn(applied(kit, { world: { ...kit.world, countryStats: { Aland: { population: { total: 9 } } } } }));
  assert.equal(other.resumedFrom, null);
  // (A field it never read may differ.)
  forgetForecast();
  await forecastTurn(turn(kit));
  const unread = await applyTurn(applied(kit, { world: { ...kit.world, chatter: "anything" } }));
  assert.equal(unread.resumedFrom, DAYS);
});

test("the first changed day: a date, a moment, the end of either, and the script", () => {
  const plan = (extra) => forcesPlanOf({ fromDate: FROM, toDate: TO, ...extra });
  assert.equal(resumeDayOf(plan({}), plan({})), DAYS);
  assert.equal(resumeDayOf(plan({}), plan({ toDate: "1941-07-02" })), 10);
  assert.equal(resumeDayOf(plan({}), plan({ events: [{ date: "1941-06-27", impacts: { forces: ["posture~Aland~defend"] } }] })), 5);
  assert.equal(resumeDayOf(plan({}), plan({ events: [{ date: "1941-07-05", impacts: { regionControlOps: [{ op: "control", regionId: "r", toCode: "Aland" }] } }] })), 0);
  assert.equal(resumeDayOf(plan({}), plan({ fromDate: "1941-06-23" })), 0);
});

test("a world watched as it is read: the fields asked of it make its print", () => {
  const { world, read } = watchedWorld({ a: 1, b: { c: 2 }, d: 3 });
  assert.equal(world.a + world.b.c, 3);
  assert.deepEqual([...read].sort(), ["a", "b"]);
  assert.equal(worldPrintOf({ a: 1, b: { c: 2 }, d: 3 }, read), worldPrintOf({ a: 1, b: { c: 2 }, d: 4 }, read));
  assert.notEqual(worldPrintOf({ a: 1, b: { c: 2 } }, read), worldPrintOf({ a: 1, b: { c: 5 } }, read));
});

test("the war fought in the worker, sent as data, is the war fought on the page; and the worker's checkpoints serve its applied run", async () => {
  const kit = setup();
  const events = [{ id: "e1", date: "1941-07-02", impacts: { forces: ["raise~Borduria~2"] } }];
  forgetForecast();
  const forecastHere = await forecastTurn(turn(kit));
  const appliedHere = await applyTurn(applied(kit, { events }));
  forgetForecast();
  const state = { atlases: new Map(), aborted: new Set() };
  const replies = [];
  const ports = { state, buildAtlas, post: (reply) => replies.push(structuredClone(reply)) };
  const data = (args) => {
    const { atlas: _atlas, ...rest } = args;
    return structuredClone(rest);
  };
  await answerTurn(structuredClone({ kind: "forecast", id: 1, key: "kit", args: data(turn(kit)) }), ports);
  assert.equal(replies.at(-1).kind, "failed");
  assert.equal(replies.at(-1).map, true);
  await answerTurn(structuredClone({ kind: "map", key: "kit", regions: kit.regions, options: {} }), ports);
  await answerTurn(structuredClone({ kind: "forecast", id: 2, key: "kit", args: data(turn(kit)) }), ports);
  const forecastAway = replies.at(-1);
  assert.equal(forecastAway.kind, "done");
  assert.deepEqual(replies.filter((reply) => reply.kind === "day" && reply.id === 2).map((reply) => reply.day), Array.from({ length: DAYS }, (_, at) => at + 1));
  assert.equal(same(forecastAway.value.result), same(forecastHere.result));
  assert.equal(forecastAway.value.block, forecastHere.block);
  // (The date of each of its days comes back with it, as data: the war log dates what it tells by a day's number by it.)
  assert.deepEqual(forecastAway.value.result.dates, Array.from({ length: DAYS + 1 }, (_, day) => forecastHere.result.dates[day]));
  assert.equal(forecastAway.value.result.dates[0], FROM);
  await answerTurn(structuredClone({ kind: "apply", id: 3, key: "kit", args: data(applied(kit, { events })) }), ports);
  const appliedAway = replies.at(-1);
  assert.equal(appliedAway.kind, "done");
  // (Gone on with from the forecast too, whichever morning: which mornings are checkpointed is timed as it goes.)
  assert.ok(appliedAway.value.resumedFrom > 0 && (appliedHere.resumedFrom > 0) === (appliedAway.value.resumedFrom > 0));
  assert.equal(same(appliedAway.value.result), same(appliedHere.result));
  // Called off: stopped at the end of its day.
  state.aborted.add(4);
  await answerTurn(structuredClone({ kind: "forecast", id: 4, key: "kit", args: data(turn(kit)) }), ports);
  assert.equal(replies.at(-1).kind, "failed");
  assert.equal(replies.at(-1).aborted, true);
});

test("with the difficulty, standing postures, a Board's operation and a player's own command in play, the war fought in the worker is the war fought on the page, and gone on with from its checkpoints exactly", async () => {
  const kit = setup();
  // (Formations of Aland's under no order, for its Board's operation to send.)
  for (const row of [0, 1, 2]) kit.kit.stand("Aland", row, 0);
  kit.world.forces = kit.kit.forces;
  // Borduria is played: Aland fights a person, and Hard gives it its edge.
  const game = { ...kit.game, difficulty: "hard", country: "Borduria" };
  // A posture the story gave in a turn before stands (state.js postures), and Aland's Board has an operation under way.
  const world = { ...kit.world, forces: { ...kit.world.forces, postures: [{ owner: "Aland", posture: "all-out", since: FROM }] } };
  const operations = [{ id: "op-north", owner: "Aland", name: "Northern push", focus: kit.kit.place(0, 4), approach: "advance" }];
  // The story leans on Aland's staff on day 10, pulls its troops back from a region, and the player's own order is
  // carried out as the player's command (the event resolves the player's order of that id).
  const events = [
    { id: "e1", date: "1941-07-02", impacts: { forces: ["posture~Aland~defend", `withdraw~Aland~region: ${kit.kit.atlas.regions[kit.kit.atlas.indexOf.get(kit.kit.id(1, 3))].name}`] } },
    { id: "e2", date: "1941-07-04", impacts: { actionIds: ["a1"], forces: ["raise~Borduria~2"] } },
  ];
  const players = ["Borduria"];
  const common = { world, game, players, espionage: false, operations };
  const owners = { a1: "Borduria" };
  forgetForecast();
  const forecastHere = await forecastTurn(turn(kit, { ...common, player: "Borduria" }));
  const appliedHere = await applyTurn(applied(kit, { ...common, events, orderOwners: (id) => owners[id] ?? "" }));
  forgetForecast();
  const wholeHere = await applyTurn(applied(kit, { ...common, events, orderOwners: (id) => owners[id] ?? "" }));
  assert.equal(wholeHere.resumedFrom, null);
  assert.ok(appliedHere.resumedFrom > 0 && appliedHere.resumedFrom <= 10, `resumed from ${appliedHere.resumedFrom}`);
  assert.equal(same(appliedHere.result), same(wholeHere.result), "gone on with from a checkpoint, the very war fought whole");
  // What was in play reached the run: the operation was sent, the posture stands as the story left it.
  assert.deepEqual(appliedHere.result.forces.sent, ["op-north"]);
  // (Its orders are the forecast's, which the applied run went on from: in the applied one, the story's withdrawal on
  // day 10 pulls the operation's formations back, one order each, and the closed orders a world keeps, the latest
  // CLOSED_ORDERS_KEPT, may be those alone.)
  assert.ok(forecastHere.result.forces.orders.some((order) => order.operation === "op-north"));
  assert.ok(appliedHere.result.forces.postures.some((entry) => entry.owner === "Aland" && entry.posture === "defend"));
  assert.ok(appliedHere.result.storyOrders.some((entry) => entry.player === true), "the player's own command");

  // The same, sent to the worker as data (the owners of the orders as a table).
  forgetForecast();
  const state = { atlases: new Map(), aborted: new Set() };
  const replies = [];
  const ports = { state, buildAtlas, post: (reply) => replies.push(structuredClone(reply)) };
  const data = (args) => {
    const { atlas: _atlas, ...rest } = args;
    return structuredClone(rest);
  };
  await answerTurn(structuredClone({ kind: "map", key: "kit", regions: kit.regions, options: {} }), ports);
  await answerTurn({ kind: "forecast", id: 1, key: "kit", args: data(turn(kit, { ...common, player: "Borduria" })) }, ports);
  const forecastAway = replies.at(-1);
  assert.equal(forecastAway.kind, "done", forecastAway.error);
  assert.equal(same(forecastAway.value.result), same(forecastHere.result));
  assert.equal(forecastAway.value.block, forecastHere.block);
  assert.deepEqual(forecastAway.value.reading, structuredClone(forecastHere.reading));
  await answerTurn({ kind: "apply", id: 2, key: "kit", args: data(applied(kit, { ...common, events, orderOwners: owners })) }, ports);
  const appliedAway = replies.at(-1);
  assert.equal(appliedAway.kind, "done", appliedAway.error);
  // (Gone on with from the forecast too, whichever morning: which mornings are checkpointed is timed as it goes.)
  assert.ok(appliedAway.value.resumedFrom > 0 && (appliedHere.resumedFrom > 0) === (appliedAway.value.resumedFrom > 0));
  assert.equal(same(appliedAway.value.result), same(appliedHere.result));

  // The difficulty, or the Boards' operations, other than the forecast's: nothing is gone on with.
  forgetForecast();
  await forecastTurn(turn(kit, { ...common }));
  assert.equal((await applyTurn(applied(kit, { ...common, game: { ...game, difficulty: "easy" } }))).resumedFrom, null);
  forgetForecast();
  await forecastTurn(turn(kit, { ...common }));
  assert.equal((await applyTurn(applied(kit, { ...common, operations: [] }))).resumedFrom, null);
});

// ---- the war at sea and in the air, through the same doors --------------------------------------------------------

// Aland fights Borduria on land and Isla across the Narrow Sea: Aland's fleets blockade Isla and Isla's lies in its own
// waters, Aland's air wings fly over the land war, and the world records a blockade of Isla's coast as the period begins.
const seaLegend = { A: "Aland", B: "Borduria", I: "Isla" };
const seaSetup = () => {
  const wars = [war("Aland", "Borduria", { startedDate: FROM }), { ...war("Aland", "Isla", { startedDate: FROM }), id: "w-isla" }];
  const kit = worldOf({ layout: ["AABB~~~~II", "AABB~~~~II", "AA~~~~~~II"], legend: seaLegend, step: 1, wars });
  const troops = [kit.stand("Aland", 0, 1), kit.stand("Aland", 1, 1), kit.stand("Aland", 1, 0)];
  kit.stand("Borduria", 0, 2);
  kit.stand("Borduria", 1, 3);
  kit.stand("Isla", 1, 9);
  kit.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 3), kit.id(1, 3)] });
  const blockaders = [kit.fleet("Aland", 2, 3), kit.fleet("Aland", 2, 4, { kind: "escorts" })];
  for (const fleet of blockaders) kit.forces.fleets.find((entry) => entry.id === fleet.id).order = { kind: "blockade", against: "Isla", by: "player", state: "standing" };
  kit.fleet("Isla", 1, 7, { port: kit.place(1, 9) });
  const [lng, lat] = kit.place(1, 0);
  const world = {
    // (Aland's air force: two wings at its airfield, of its fighters: runtime/forces/wings.js.)
    forces: { ...withWings(kit.forces, [{ owner: "Aland", kind: "fighter", name: "1st Air Wing", base: [lng, lat], strength: 100 }, { owner: "Aland", kind: "fighter", name: "2nd Air Wing", base: [lng + 0.3, lat], strength: 100 }])[0], airs: ["Aland", "Borduria", "Isla"] },
    wars,
    fortifications: [],
    unitTypes: [],
    countryStats: {},
    // A blockade the world records.
    blockades: [{ country: "Isla", by: ["Aland"], pressure: 0.6, covered: 0.9, days: 10, since: "1941-06-12" }],
    seas: [{ name: "Narrow Sea", point: kit.place(1, 5) }],
  };
  const game = { gameDate: FROM, round: 1 };
  const front = { baseOwners: kit.map.owners, map: { key: "sea-kit", cities: [] } };
  return { kit, world, game, front, regions: kit.map.regions };
};
const seaTurn = (setup, extra = {}) => ({ world: setup.world, game: setup.game, campaignId: "c", toDate: TO, requestedDays: DAYS, front: setup.front, atlas: setup.kit.atlas, mapKey: "sea-kit", players: [], navies: true, air: true, ...extra });
const seaApplied = (setup, extra = {}) => seaTurn(setup, { round: 2, ...extra });

test("a coast is shut in one place: by a blockade the world records, whatever fleets are about, and else by who commands the water", () => {
  const kit = seaSetup().kit;
  const coast = kit.region(1, 9);
  const run = kit.begin({ seaOpen: (owner) => owner !== "Isla" });
  run.step();
  assert.equal(run.seaOpenAt("Isla", coast), false, "the recorded blockade shuts Isla's sea");
  assert.equal(run.seaOpenAt("Aland", kit.region(2, 1)), true, "and nobody else's");
  const open = kit.begin({});
  open.step();
  assert.equal(typeof open.seaOpenAt, "function");
  // (Without the record, it is the fleets' command of the water alone that decides: naval.test.js.)
});

test("with fleets, a recorded blockade and air wings in play, a run checkpointed on a morning goes on from it as it would have gone", () => {
  const setup = seaSetup();
  const readers = { controllerOf: (id) => setup.kit.map.owners.get(id) ?? "", sovereignOf: (id) => setup.kit.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 1, militaryOf: () => null };
  const inputOf = () => forcesInput({ world: setup.world, atlas: setup.kit.atlas, cities: [], readers, fromDate: FROM, toDate: TO, seed: "s", era: 2, players: [], drawFills: true, recordTracks: true, seaOpen: (owner) => owner !== "Isla", seaWorthOf: () => 1, seas: setup.world.seas, navies: true, air: true });
  const whole = createForcesRun(inputOf());
  let checkpoint = null;
  for (let day = 0; day < DAYS; day += 1) {
    if (day === 7) checkpoint = whole.checkpoint();
    whole.step();
  }
  const result = whole.result();
  assert.ok(result.forces.fleets.length > 0, "the fleets are kept");
  assert.ok(result.air, "the wings flew");
  for (const time of [1, 2]) {
    const resumed = createForcesRun(inputOf(), checkpoint);
    assert.equal(resumed.day, 7, `time ${time}`);
    for (let day = 7; day < DAYS; day += 1) resumed.step();
    assert.equal(same(resumed.result()), same(result), `time ${time}`);
  }
});

test("with fleets, a recorded blockade and air wings in play, the war fought in the worker is the war fought on the page, and gone on with from its checkpoints exactly; a naval story line is a change from its day", async () => {
  const setup = seaSetup();
  // The story sends Aland's fleets against Isla's on day 10, and its wings to strike in Borduria on day 12.
  const events = [
    { id: "e1", date: "1941-07-02", impacts: { forces: ["fleet~Aland~all~sea: Narrow Sea~attack"] } },
    { id: "e2", date: "1941-07-04", impacts: { forces: [`air~Aland~all~region: ${setup.kit.atlas.regions[setup.kit.region(1, 3)].name}~strike`] } },
  ];
  forgetForecast();
  const forecastHere = await forecastTurn(seaTurn(setup));
  const appliedHere = await applyTurn(seaApplied(setup, { events }));
  forgetForecast();
  const wholeHere = await applyTurn(seaApplied(setup, { events }));
  assert.equal(wholeHere.resumedFrom, null);
  assert.ok(appliedHere.resumedFrom > 0 && appliedHere.resumedFrom <= 10, `resumed from ${appliedHere.resumedFrom}`);
  assert.equal(same(appliedHere.result), same(wholeHere.result), "gone on with from a checkpoint, the very war fought whole");
  // What was in play reached the run: the fleets, the story's fleet line, the wings, and the [Forces] block tells the sea.
  assert.ok(appliedHere.result.forces.fleets.length > 0);
  assert.ok(appliedHere.result.storyOrders.some((entry) => entry.line.startsWith("fleet~Aland") && entry.done), "the story's fleet line was carried out: " + JSON.stringify(appliedHere.result.storyOrders));
  assert.ok(appliedHere.result.air, "the wings flew");
  assert.match(forecastHere.block, /Fleets at sea as the period ends: /);
  assert.ok(forecastHere.block.length <= 14000);
  // A story line at sea on a day is a change from that day: nothing of the forecast is gone on with past it. (The
  // first morning after the first is always checkpointed: a line on day 1 goes on from that morning, and no further.)
  forgetForecast();
  await forecastTurn(seaTurn(setup));
  const early = await applyTurn(seaApplied(setup, { events: [{ id: "e3", date: "1941-06-23", impacts: { forces: ["fleet~Aland~all~sea: Narrow Sea~attack"] } }] }));
  assert.equal(early.resumedFrom, 1);
  // Navies or aircraft other than the forecast's: nothing is gone on with.
  forgetForecast();
  await forecastTurn(seaTurn(setup));
  assert.equal((await applyTurn(seaApplied(setup, { air: false }))).resumedFrom, null);

  // The same, sent to the worker as data.
  forgetForecast();
  const state = { atlases: new Map(), aborted: new Set() };
  const replies = [];
  const ports = { state, buildAtlas, post: (reply) => replies.push(structuredClone(reply)) };
  const data = (args) => {
    const { atlas: _atlas, ...rest } = args;
    return structuredClone(rest);
  };
  await answerTurn(structuredClone({ kind: "map", key: "sea-kit", regions: setup.regions, options: {} }), ports);
  await answerTurn({ kind: "forecast", id: 1, key: "sea-kit", args: data(seaTurn(setup)) }, ports);
  const forecastAway = replies.at(-1);
  assert.equal(forecastAway.kind, "done", forecastAway.error);
  assert.equal(same(forecastAway.value.result), same(forecastHere.result));
  assert.equal(forecastAway.value.block, forecastHere.block);
  await answerTurn({ kind: "apply", id: 2, key: "sea-kit", args: data(seaApplied(setup, { events })) }, ports);
  const appliedAway = replies.at(-1);
  assert.equal(appliedAway.kind, "done", appliedAway.error);
  // (Gone on with from the forecast too, whichever morning: which mornings are checkpointed is timed as it goes.)
  assert.ok(appliedAway.value.resumedFrom > 0 && (appliedHere.resumedFrom > 0) === (appliedAway.value.resumedFrom > 0));
  assert.equal(same(appliedAway.value.result), same(appliedHere.result));
});

// A winter's war with everything in play at once: the weather (a winter of blizzards and snow over the whole map: the
// troops are worn by the cold and the aircraft grounded on its worst days), Borduria's formation shut in a pocket on its
// own ground, every formation tiring as it marches and fights, the fleets at sea, a blockade, and air wings.
const WINTER_FROM = "1941-12-10";
const WINTER_TO = "1941-12-30";
const winterSetup = () => {
  const wars = [war("Aland", "Borduria", { startedDate: WINTER_FROM }), { ...war("Aland", "Isla", { startedDate: WINTER_FROM }), id: "w-isla" }];
  // (Borduria's square in the middle of the second row is wholly Aland's ground round it: a pocket.)
  const kit = worldOf({ layout: ["AABB~~~~II", "ABAB~~~~II", "AA~~~~~~II"], legend: seaLegend, step: 1, wars });
  const troops = [kit.stand("Aland", 0, 1), kit.stand("Aland", 1, 2), kit.stand("Aland", 1, 0)];
  kit.stand("Borduria", 0, 2);
  kit.stand("Borduria", 1, 3);
  const pocketed = kit.stand("Borduria", 1, 1, { stock: 2 });
  kit.stand("Isla", 1, 9);
  kit.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 2), kit.id(1, 3)] });
  const blockaders = [kit.fleet("Aland", 2, 3), kit.fleet("Aland", 2, 4, { kind: "escorts" })];
  for (const fleet of blockaders) kit.forces.fleets.find((entry) => entry.id === fleet.id).order = { kind: "blockade", against: "Isla", by: "player", state: "standing" };
  kit.fleet("Isla", 1, 7, { port: kit.place(1, 9) });
  const [lng, lat] = kit.place(2, 0);
  const world = {
    forces: { ...withWings(kit.forces, [{ owner: "Aland", kind: "fighter", name: "1st Air Wing", base: [lng, lat], strength: 100 }, { owner: "Aland", kind: "fighter", name: "2nd Air Wing", base: [lng + 0.3, lat], strength: 100 }])[0], airs: ["Aland", "Borduria", "Isla"] },
    wars,
    fortifications: [],
    unitTypes: [],
    countryStats: {},
    blockades: [{ country: "Isla", by: ["Aland"], pressure: 0.6, covered: 0.9, days: 10, since: "1941-11-30" }],
    seas: [{ name: "Narrow Sea", point: kit.place(1, 5) }],
    climateZones: [{
      id: "plain",
      name: "The Plain",
      rings: [[[19, 48], [31, 48], [31, 53], [19, 53], [19, 48]]],
      seasons: [{ name: "Winter", kind: "winter", start: "12-01", end: "02-28", weather: { blizzard: 35, snow: 35, frost: 30 }, effects: { cold: 1 } }],
    }],
  };
  const game = { gameDate: WINTER_FROM, round: 1 };
  const front = { baseOwners: kit.map.owners, map: { key: "winter-kit", cities: [] } };
  return { kit, world, game, front, regions: kit.map.regions, pocketed };
};
const winterTurn = (setup, extra = {}) => ({ world: setup.world, game: setup.game, campaignId: "c", toDate: WINTER_TO, requestedDays: DAYS, front: setup.front, atlas: setup.kit.atlas, mapKey: "winter-kit", players: [], navies: true, air: true, ...extra });
const winterApplied = (setup, extra = {}) => winterTurn(setup, { round: 2, ...extra });

test("with the weather, a pocket, tiredness, fleets and air wings all in play, the war fought in the worker is the war fought on the page, and gone on with from its checkpoints it is the war fought whole", async () => {
  const setup = winterSetup();
  // The story tells Borduria to dig in on day 10: the applied war is a change from that day.
  const events = [{ id: "e1", date: "1941-12-20", impacts: { forces: ["posture~Borduria~defend"] } }];
  forgetForecast();
  const forecastHere = await forecastTurn(winterTurn(setup));
  const appliedHere = await applyTurn(winterApplied(setup, { events }));
  forgetForecast();
  const wholeHere = await applyTurn(winterApplied(setup, { events }));
  assert.equal(wholeHere.resumedFrom, null);
  assert.ok(appliedHere.resumedFrom > 0 && appliedHere.resumedFrom <= 10, `resumed from ${appliedHere.resumedFrom}`);
  assert.equal(same(appliedHere.result), same(wholeHere.result), "gone on with from a checkpoint, the very war fought whole");
  // Everything was in play: the cold wore the troops, the pocket gave up or wastes, they tired, the fleets sailed, the
  // wings flew.
  const result = appliedHere.result;
  assert.ok(result.attrition.some((entry) => entry.weather > 0 && entry.harshDays > 0 && entry.lost >= entry.weather), "the winter wore troops out, counted with what wears a country's war down");
  assert.ok(result.log.some((entry) => entry.k === "surrendered" && entry.owner === "Borduria") || result.forces.formations.some((formation) => formation.id === setup.pocketed.id && formation.pocket > 0), "Borduria's formation was shut in a pocket");
  assert.ok(result.forces.formations.some((formation) => formation.tired > 0), "the troops tired");
  assert.ok(result.forces.fleets.length > 0);
  assert.ok(result.air, "the wings flew");
  // The same, sent to the worker as data: the weather made there from the world, the campaign and the map's regions.
  forgetForecast();
  const state = { atlases: new Map(), aborted: new Set() };
  const replies = [];
  const ports = { state, buildAtlas, post: (reply) => replies.push(structuredClone(reply)) };
  const data = (args) => {
    const { atlas: _atlas, ...rest } = args;
    return structuredClone(rest);
  };
  await answerTurn(structuredClone({ kind: "map", key: "winter-kit", regions: setup.regions, options: {} }), ports);
  await answerTurn({ kind: "forecast", id: 1, key: "winter-kit", args: data(winterTurn(setup)) }, ports);
  const forecastAway = replies.at(-1);
  assert.equal(forecastAway.kind, "done", forecastAway.error);
  assert.equal(same(forecastAway.value.result), same(forecastHere.result));
  assert.equal(forecastAway.value.block, forecastHere.block);
  await answerTurn({ kind: "apply", id: 2, key: "winter-kit", args: data(winterApplied(setup, { events })) }, ports);
  const appliedAway = replies.at(-1);
  assert.equal(appliedAway.kind, "done", appliedAway.error);
  // (Gone on with from the forecast too, whichever morning: which mornings are checkpointed is timed as it goes.)
  assert.ok(appliedAway.value.resumedFrom > 0 && (appliedHere.resumedFrom > 0) === (appliedAway.value.resumedFrom > 0));
  assert.equal(same(appliedAway.value.result), same(appliedHere.result));
  // Another campaign's weather is another war: nothing of the forecast is gone on with.
  forgetForecast();
  await forecastTurn(winterTurn(setup));
  assert.equal((await applyTurn(winterApplied(setup, { campaignId: "another" }))).resumedFrom, null);
});
