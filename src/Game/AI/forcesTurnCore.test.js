// Run: node --test src/Game/AI/forcesTurnCore.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { buildAtlas } from "../../runtime/forces/atlas.js";
import { createForcesRun } from "../../runtime/forces/run.js";
import { applyTurn, checkpointEveryOf, forecastTurn, forgetForecast, watchedWorld, worldPrintOf } from "./forcesTurnCore.js";
import { answerTurn } from "./forcesTurnWorkerCore.js";
import { FULL_GROUND_DAYS_MOST, forcesInput, forcesPlanOf, groundFidelityOf, resumeDayOf } from "./forcesTurn.js";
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

const same = (result) => JSON.stringify({ ...result, forces: { ...result.forces }, dateOf: undefined });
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

test("where the story changes the war on day 10 the applied run goes on from the last checkpoint before it, and comes to the same war as fought whole", async () => {
  const resumed = await bothWays({ events: [{ id: "e1", date: "1941-07-02", impacts: { forces: ["raise~Borduria~2"] } }] });
  assert.ok(resumed.resumedFrom > 0 && resumed.resumedFrom <= 10, `resumed from ${resumed.resumedFrom}`);
  assert.equal(resumed.resumedFrom % checkpointEveryOf(DAYS), 0);
  assert.equal(resumed.days, DAYS - resumed.resumedFrom);
});

test("a war the ledger ends on day 10 is the same war gone on with as fought whole", async () => {
  const ended = [{ ...war("Aland", "Borduria", { startedDate: FROM }), status: "ended", endedDate: "1941-07-02" }];
  const resumed = await bothWays({ warsAfter: ended });
  assert.ok(resumed.resumedFrom > 0 && resumed.resumedFrom <= 10);
});

test("a change on day 1, or ground the story hands over (told before the first day), is fought whole: no checkpoint is kept of the first morning", async () => {
  const early = await bothWays({ events: [{ id: "e1", date: "1941-06-23", impacts: { forces: ["raise~Borduria~2"] } }] });
  assert.equal(early.resumedFrom, null);
  const kit = setup();
  const scripted = await bothWays({ events: [{ id: "e2", date: "1941-07-02", impacts: { regionControlOps: [{ op: "control", regionId: kit.kit.id(1, 3), toCode: "Aland" }] } }] });
  assert.equal(scripted.resumedFrom, null);
});

test("a season's skip works its ground out coarsely, the same on every machine, and is gone on with as exactly", async () => {
  assert.equal(groundFidelityOf(FULL_GROUND_DAYS_MOST), FULL_FIDELITY);
  assert.equal(groundFidelityOf(FULL_GROUND_DAYS_MOST + 1), TRIAL_FIDELITY);
  const resumed = await bothWays({ toDate: "1941-08-11", requestedDays: 50, events: [{ id: "e1", date: "1941-07-22", impacts: { forces: ["raise~Borduria~2"] } }] });
  assert.ok(resumed.resumedFrom > 0 && resumed.resumedFrom <= 30);
  assert.equal(resumed.result.days, 50);
  // (Nothing laid down each evening: the ground is its troops' bands.)
  assert.deepEqual(resumed.result.forces.gone ?? {}, {});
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
  await answerTurn(structuredClone({ kind: "apply", id: 3, key: "kit", args: data(applied(kit, { events })) }), ports);
  const appliedAway = replies.at(-1);
  assert.equal(appliedAway.kind, "done");
  assert.equal(appliedAway.value.resumedFrom, appliedHere.resumedFrom);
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
  // Borduria is played: Aland fights a person, and Hard gives it its edge and its thorough commander.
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
  assert.ok(appliedHere.result.forces.orders.some((order) => order.operation === "op-north"));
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
  assert.equal(appliedAway.value.resumedFrom, appliedHere.resumedFrom);
  assert.equal(same(appliedAway.value.result), same(appliedHere.result));

  // The difficulty, or the Boards' operations, other than the forecast's: nothing is gone on with.
  forgetForecast();
  await forecastTurn(turn(kit, { ...common }));
  assert.equal((await applyTurn(applied(kit, { ...common, game: { ...game, difficulty: "easy" } }))).resumedFrom, null);
  forgetForecast();
  await forecastTurn(turn(kit, { ...common }));
  assert.equal((await applyTurn(applied(kit, { ...common, operations: [] }))).resumedFrom, null);
});
