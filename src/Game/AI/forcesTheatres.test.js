// Run: node --test src/Game/AI/forcesTheatres.test.js
// A world at war in two places at once fights each war in a theatre of its own (runtime/forces/theatres.js), on
// cores of their own (forcesTheatreWorkerNode.js, as the turn's worker makes them in the browser), where two at least
// can be fought at once; else it is the one run, as before. The war is the same to the byte on any number of cores;
// the applied run is fought as its forecast was, goes on from each theatre's own checkpoint, and is the war fought whole.
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { createNodeTheatrePool } from "../../runtime/forces/theatrePoolNode.js";
import { applyTurn, forecastTurn, forgetForecast, rehearseTurn } from "./forcesTurnCore.js";
import { answerTurn } from "./forcesTurnWorkerCore.js";
import { buildAtlas } from "../../runtime/forces/atlas.js";

const legend = { A: "Aland", B: "Borduria", C: "Carpathia", D: "Dalmatia" };
const FROM = "1941-06-22";
const TO = "1941-07-04";
const DAYS = 12;

// Two wars an open sea apart, each country with a few dozen formations (each theatre more than THEATRE_LEAST), the
// first of each war sent to take the other's ground.
const setup = () => {
  const wars = [war("Aland", "Borduria", { startedDate: FROM }), war("Carpathia", "Dalmatia", { startedDate: FROM })];
  const kit = worldOf({ layout: ["AAABBB~~~~CCCDDD", "AAABBB~~~~CCCDDD", "AAABBB~~~~CCCDDD"], legend, wars });
  const sent = { Aland: [], Carpathia: [] };
  for (const [owner, cols] of [["Aland", [0, 1, 2]], ["Borduria", [3, 4, 5]], ["Carpathia", [10, 11, 12]], ["Dalmatia", [13, 14, 15]]]) {
    for (const row of [0, 1, 2]) {
      for (const col of cols) {
        for (const north of [-0.3, 0, 0.3]) {
          for (const east of [-0.2, 0.2]) {
            const troop = kit.stand(owner, row, col, { north, east });
            if (sent[owner] && col === cols[2]) sent[owner].push(troop.id);
          }
        }
      }
    }
  }
  kit.order({ owner: "Aland", kind: "take", units: sent.Aland, regions: [kit.id(1, 3), kit.id(1, 4)] });
  kit.order({ owner: "Carpathia", kind: "take", units: sent.Carpathia, regions: [kit.id(1, 13), kit.id(1, 14)] });
  const cities = [{ name: "Brod", lng: kit.place(1, 4)[0], lat: kit.place(1, 4)[1], population: 400000, capital: true }, { name: "Dubrava", lng: kit.place(1, 14)[0], lat: kit.place(1, 14)[1], population: 300000, capital: true }];
  const world = { forces: kit.forces, wars, fortifications: [], unitTypes: [], countryStats: {} };
  const game = { gameDate: FROM, round: 1 };
  const front = { baseOwners: kit.map.owners, map: { key: "kit", cities } };
  return { kit, world, game, front, regions: kit.map.regions };
};

const same = (result) => JSON.stringify({ ...result, forces: { ...result.forces }, dateOf: undefined });
const turn = (setup, extra = {}) => ({ world: setup.world, game: setup.game, campaignId: "c", toDate: TO, requestedDays: DAYS, front: setup.front, atlas: setup.kit.atlas, mapKey: "kit", players: [], ...extra });
const applied = (setup, extra = {}) => turn(setup, { round: 2, ...extra });
// What a core is sent of a turn: its data, the map aside.
const dataOf = (args) => {
  const { atlas: _atlas, ...rest } = args;
  return structuredClone(rest);
};
const poolOf = (setup, size) => createNodeTheatrePool({ size, url: new URL("./forcesTheatreWorkerNode.js", import.meta.url), map: { key: "kit", regions: setup.regions, options: {} }, idleMs: 0 });

// Fought on so many cores (0: none, the land war's worker alone).
const fightOn = async (kit, size, doing) => {
  const pool = size > 0 ? poolOf(kit, size) : null;
  try {
    return await doing((args) => (pool ? { ...args, pool, data: dataOf(args), key: "kit" } : args));
  } finally {
    pool?.close();
  }
};

test("two wars a sea apart are fought each in a theatre of its own where two theatres can be fought at once, and the war is the same on two cores or three", async () => {
  const kit = setup();
  const forecast = (size) => fightOn(kit, size, async (away) => {
    forgetForecast();
    const days = [];
    const value = await forecastTurn({ ...away(turn(kit)), onDay: (day) => days.push(day) });
    assert.ok(days.length > 0 && days.at(-1) === DAYS && days.every((day, at) => at === 0 || day > days[at - 1]), "the days told go forward to the last");
    return value;
  });
  const two = await forecast(2);
  assert.ok(two && two.days === DAYS);
  // Both wars were fought: each side's troops took ground of the other's.
  const flipped = new Set(two.result.flips.map((flip) => flip.to));
  const painted = JSON.stringify(two.result.forces.tree);
  assert.ok(flipped.has("Aland") || painted.includes("Aland"), "Aland took ground");
  assert.ok(flipped.has("Carpathia") || painted.includes("Carpathia"), "Carpathia took ground");
  const three = await forecast(3);
  assert.equal(same(three.result), same(two.result));
  assert.equal(three.block, two.block);
  const rehearse = (size) => fightOn(kit, size, (away) => rehearseTurn(away({ ...turn(kit), days: DAYS })));
  assert.equal(same((await rehearse(3)).result), same((await rehearse(2)).result));
});

test("with fewer than two theatres to be fought at once (no cores, or one) the war is the one run, as before; the applied run is fought as its forecast was, whatever cores it has", async () => {
  const kit = setup();
  const events = [{ id: "e1", date: "1941-06-28", impacts: { forces: ["raise~Dalmatia~3"] } }];
  const applyAfter = (forecastSize, applySize) => fightOn(kit, forecastSize, async (first) => {
    forgetForecast();
    await forecastTurn(first(turn(kit)));
    return fightOn(kit, applySize, (then) => applyTurn(then(applied(kit, { events }))));
  });
  const fresh = (size) => fightOn(kit, size, (away) => {
    forgetForecast();
    return applyTurn(away(applied(kit, { events })));
  });
  // (No cores, or one: the one run. Two: in theatres.)
  const none = await fresh(0);
  const one = await fresh(1);
  const two = await fresh(2);
  assert.equal(none.theatres, undefined);
  assert.equal(one.theatres, undefined);
  assert.equal(same(one.result), same(none.result));
  assert.equal(two.theatres.length, 3);
  // (Fought in theatres, the ids are the theatres' own: another war than the one run's.)
  assert.notEqual(same(two.result), same(none.result));
  // A forecast fought in theatres is applied in theatres with no cores left, gone on with exactly; one fought as one run
  // is applied as one run on two cores.
  const keptTheatres = await applyAfter(2, 0);
  assert.equal(keptTheatres.theatres.length, 3);
  assert.equal(same(keptTheatres.result), same(two.result));
  const keptOne = await applyAfter(0, 2);
  assert.equal(keptOne.theatres, undefined);
  assert.ok(keptOne.resumedFrom > 0);
  assert.equal(same(keptOne.result), same(none.result));
});

test("the applied run goes on from each theatre's own checkpoint: a war the story changes on day 6 is fought again from then, the other not at all, and both come to the war fought whole", async () => {
  const kit = setup();
  const events = [{ id: "e1", date: "1941-06-28", impacts: { forces: ["raise~Dalmatia~3"] } }];
  await fightOn(kit, 2, async (away) => {
    forgetForecast();
    await forecastTurn(away(turn(kit)));
    const resumed = await applyTurn(away(applied(kit, { events })));
    forgetForecast();
    const whole = await applyTurn(away(applied(kit, { events })));
    assert.equal(whole.resumedFrom, null);
    assert.equal(same(resumed.result), same(whole.result));
    // (Aland and Borduria's theatre went on from its last morning: nothing of it was fought again. Carpathia and
    // Dalmatia's from a morning no later than the story's day.)
    const of = (key) => resumed.theatres.find((entry) => (entry.keys ?? []).includes(key));
    assert.equal(of("aland").resumedFrom, DAYS);
    assert.ok(of("carpathia").resumedFrom !== null && of("carpathia").resumedFrom <= 6, `went on from ${of("carpathia").resumedFrom}`);
    assert.equal(resumed.resumedFrom, of("carpathia").resumedFrom);
  });
});

// A forecast whose theatres joined: the applied run begins with its theatres as they ended (their countries and their
// ids), so each finds its forecast's checkpoints by name. Planned afresh, the joined theatre's ids were others, no
// theatre found its checkpoints, and the whole war was fought again from the first morning.
test("after the forecast's theatres join, the applied run of an unchanged turn goes on from each theatre's last morning, and is the war fought whole", async () => {
  const kit = setup();
  // (A Borduria formation taking ground on Carpathia's shore: the two theatres reach into each other on the first day.)
  kit.kit.stand("Borduria", 1, 10, { mode: "conquer" });
  kit.world = { ...kit.world, forces: kit.kit.forces };
  await fightOn(kit, 2, async (away) => {
    forgetForecast();
    const forecast = await forecastTurn(away(turn(kit)));
    assert.ok(forecast);
    const resumed = await applyTurn(away(applied(kit)));
    assert.equal(resumed.theatres.length, 2, "one theatre of both wars, and the rest");
    assert.ok(resumed.theatres.some((entry) => ["borduria", "carpathia"].every((key) => (entry.keys ?? []).includes(key))), "the two wars joined");
    for (const entry of resumed.theatres) assert.equal(entry.resumedFrom, DAYS, `${JSON.stringify(entry.keys)} went on from ${entry.resumedFrom}`);
    forgetForecast();
    const whole = await applyTurn(away(applied(kit)));
    assert.equal(same(resumed.result), same(whole.result));
  });
});

// Called off in the land war's worker, a war fought in theatres on its own thread stops: every theatre's run hears the
// abort, not only the first to ask (it was let go as it was heard, and the other runs, sharing the pause, fought on to
// their last day after the war had been called off).
test("a war fought in theatres on the land war's worker's own thread, called off, stops in every theatre", async () => {
  const kit = setup();
  // (Both wars changed on the first day: every theatre of the applied run is fought from its first morning.)
  const events = [{ id: "e1", date: FROM, impacts: { forces: ["raise~Dalmatia~3", "raise~Borduria~3"] } }];
  const pool = poolOf(kit, 2);
  try {
    forgetForecast();
    const state = { atlases: new Map(), aborted: new Set() };
    const replies = [];
    let ports = null;
    const post = (reply) => {
      replies.push(reply);
      // (Called off as its first morning is told.)
      if (reply.kind === "day" && reply.id === 2 && !replies.some((entry) => entry.kind === "abort-sent")) {
        replies.push({ kind: "abort-sent" });
        answerTurn({ kind: "abort", id: 2 }, ports);
      }
    };
    ports = { state, buildAtlas, post, theatres: () => pool };
    await answerTurn({ kind: "map", key: "kit", regions: kit.regions, options: {} }, ports);
    await answerTurn({ kind: "forecast", id: 1, key: "kit", args: dataOf(turn(kit)) }, ports);
    assert.equal(replies.at(-1).kind, "done");
    // (The applied run with no cores now: its theatres fought on this thread, as the forecast's were fought in theatres.)
    ports = { ...ports, theatres: () => null };
    await answerTurn({ kind: "apply", id: 2, key: "kit", args: dataOf(applied(kit, { events })) }, ports);
    const failed = replies.findIndex((reply) => reply.id === 2 && reply.kind === "failed");
    assert.ok(failed >= 0 && replies[failed].aborted === true, "called off");
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(replies.slice(failed + 1).filter((reply) => reply.id === 2), [], "nothing of it fought on after it was called off");
    assert.equal(state.aborted.size, 0, "the abort let go once the war ended");
  } finally {
    pool.close();
    forgetForecast();
  }
});
