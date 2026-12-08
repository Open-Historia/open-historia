// Run: node --test src/Game/AI/forcesTheatres.test.js
// A world at war in two places at once fights each war in a theatre of its own (runtime/forces/theatres.js): on this
// thread one after another, or on cores of their own (forcesTheatreWorkerNode.js, as the turn's worker makes them in
// the browser), and the war is the same to the byte however it is fought; the applied run goes on from each theatre's
// own checkpoint, and is the war fought whole.
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { createNodeTheatrePool } from "../../runtime/forces/theatrePoolNode.js";
import { applyTurn, forecastTurn, forgetForecast, rehearseTurn } from "./forcesTurnCore.js";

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

test("two wars a sea apart are fought each in a theatre of its own, and the war is the same on this thread as on two cores or three", async () => {
  const kit = setup();
  forgetForecast();
  const here = await forecastTurn(turn(kit));
  assert.ok(here && here.days === DAYS);
  // Both wars were fought: each side's troops took ground of the other's.
  const flipped = new Set(here.result.flips.map((flip) => flip.to));
  const painted = JSON.stringify(here.result.forces.tree);
  assert.ok(flipped.has("Aland") || painted.includes("Aland"), "Aland took ground");
  assert.ok(flipped.has("Carpathia") || painted.includes("Carpathia"), "Carpathia took ground");
  for (const size of [2, 3]) {
    const pool = poolOf(kit, size);
    try {
      forgetForecast();
      const days = [];
      const away = await forecastTurn({ ...turn(kit), pool, data: dataOf(turn(kit)), key: "kit", onDay: (day) => days.push(day) });
      assert.equal(same(away.result), same(here.result), `on ${size} cores`);
      assert.equal(away.block, here.block);
      assert.ok(days.length > 0 && days.at(-1) === DAYS && days.every((day, at) => at === 0 || day > days[at - 1]), "the days told go forward to the last");
    } finally {
      pool.close();
    }
  }
  const rehearsed = await rehearseTurn({ ...turn(kit), days: DAYS });
  const pool = poolOf(kit, 2);
  try {
    const rehearsedAway = await rehearseTurn({ ...turn(kit), days: DAYS, pool, data: dataOf({ ...turn(kit), days: DAYS }), key: "kit" });
    assert.equal(same(rehearsedAway.result), same(rehearsed.result));
  } finally {
    pool.close();
  }
});

test("the applied run goes on from each theatre's own checkpoint: a war the story changes on day 6 is fought again from then, the other not at all, and both come to the war fought whole", async () => {
  const kit = setup();
  const events = [{ id: "e1", date: "1941-06-28", impacts: { forces: ["raise~Dalmatia~3"] } }];
  for (const size of [0, 2]) {
    const pool = size > 0 ? poolOf(kit, size) : null;
    const away = (args) => (pool ? { ...args, pool, data: dataOf(args), key: "kit" } : args);
    try {
      forgetForecast();
      await forecastTurn(away(turn(kit)));
      const resumed = await applyTurn(away(applied(kit, { events })));
      forgetForecast();
      const whole = await applyTurn(away(applied(kit, { events })));
      assert.equal(whole.resumedFrom, null);
      assert.equal(same(resumed.result), same(whole.result), size > 0 ? `on ${size} cores` : "on this thread");
      // (Aland and Borduria's theatre went on from its last morning: nothing of it was fought again. Carpathia and
      // Dalmatia's from a morning no later than the story's day.)
      const of = (key) => resumed.theatres.find((entry) => (entry.keys ?? []).includes(key));
      assert.equal(of("aland").resumedFrom, DAYS);
      assert.ok(of("carpathia").resumedFrom !== null && of("carpathia").resumedFrom <= 6, `went on from ${of("carpathia").resumedFrom}`);
      assert.equal(resumed.resumedFrom, of("carpathia").resumedFrom);
    } finally {
      pool?.close();
    }
  }
});
