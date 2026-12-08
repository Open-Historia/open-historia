/*! Open Historia — turns and tokens reach the leaderboard once each: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/stats.test.js
// review-2026-12-03/accounts-cloud.md M2: a batch whose answer was lost is
// sent again under the same id, and the server counts it once.
import assert from "node:assert/strict";
import { test } from "node:test";

const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => (memory.has(key) ? memory.get(key) : null),
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: (key) => memory.delete(key),
  clear: () => memory.clear(),
};

const { handleRequest } = await import("../../cloud/src/index.js");
const { cloudFetch, fakeCtx, fakeEnv } = await import("../../cloud/test/fakeCloud.js");
const session = await import("./session.js");
const stats = await import("./stats.js");

test("M2: a batch whose answer was lost is sent again as the same batch, and counted once", async () => {
  memory.set(session.CLOUD_URL_KEY, "https://api.example.test");
  const env = fakeEnv();
  const worker = cloudFetch(handleRequest, env, fakeCtx());
  let loseNext = false;
  session.__setAccountTestHooks({
    fetch: async (input, init) => {
      const response = await worker(input, init);
      if (loseNext && String(input).endsWith("/v1/stats")) {
        loseNext = false;
        throw new TypeError("the answer was lost");
      }
      return response;
    },
    lock: (name, task) => task(),
  });
  session.__resetAccountForTests();
  await session.signUp({ email: "lu@example.test", password: "a password", displayName: "Luca" });
  for (let index = 0; index < 4; index += 1) stats.countTurn();
  loseNext = true;
  await stats.flushStats();
  // Counted on the server, but this device never heard: it sends it again.
  stats.countTurn();
  await stats.flushStats();
  await stats.flushStats();
  const account = session.getAccountState().account.id;
  assert.equal(await env.DB.prepare("SELECT turns FROM stats WHERE account_id = ?").bind(account).first("turns"), 5);
});

test("counts wait on the device and go up as one batch at most every four hours; sooner only when the player asks", async () => {
  memory.clear();
  memory.set(session.CLOUD_URL_KEY, "https://api.example.test");
  const env = fakeEnv();
  const worker = cloudFetch(handleRequest, env, fakeCtx());
  const sent = [];
  session.__setAccountTestHooks({
    fetch: async (input, init) => {
      if (/\/v1\/(stats|profile\/achievements)$/.test(String(input))) sent.push(String(input).split("/v1/")[1]);
      return worker(input, init);
    },
    lock: (name, task) => task(),
  });
  session.__resetAccountForTests();
  await session.signUp({ email: "mo@example.test", password: "a password", displayName: "Moana" });
  const account = session.getAccountState().account.id;
  const turnsOnServer = async () => (await env.DB.prepare("SELECT turns FROM stats WHERE account_id = ?").bind(account).first("turns")) ?? 0;
  let clock = Date.UTC(2026, 11, 7, 9, 0);
  stats.__setStatsTestHooks({ now: () => clock });
  const idle = () => new Promise((resolve) => setTimeout(resolve, 20));
  // The first turn of the device's first session goes up (nothing was ever sent).
  stats.countTurn();
  await idle();
  assert.deepEqual(sent, ["stats"]);
  assert.equal(await turnsOnServer(), 1);
  // Two hours of play: thirty turns, the game put away a dozen times. Nothing is sent.
  for (let index = 0; index < 30; index += 1) {
    clock += 4 * 60_000;
    stats.countTurn();
    stats.countOutputTokens(900);
    if (index % 3 === 0) await stats.sendStats();
  }
  await idle();
  assert.deepEqual(sent, ["stats"], "one request in two hours of play");
  assert.equal(await turnsOnServer(), 1);
  // Past four hours, the next turn takes everything that waited, as one batch.
  clock += 3 * 3600_000;
  stats.countTurn();
  await idle();
  assert.deepEqual(sent, ["stats", "stats"]);
  assert.equal(await turnsOnServer(), 32);
  assert.equal(await env.DB.prepare("SELECT output_tokens FROM stats WHERE account_id = ?").bind(account).first("output_tokens"), 27_000);
  // The player presses Sync or opens the leaderboard a minute later: not yet
  // (ten minutes); a quarter of an hour later: sent, though four hours have not passed.
  stats.countTurn();
  clock += 60_000;
  await stats.sendStats({ asked: true });
  assert.equal(sent.length, 2);
  clock += 15 * 60_000;
  await stats.sendStats({ asked: true });
  assert.deepEqual(sent, ["stats", "stats", "stats"]);
  assert.equal(await turnsOnServer(), 33);
  // With nothing waiting, asking sends nothing.
  clock += 5 * 3600_000;
  await stats.sendStats({ asked: true });
  await stats.sendStats();
  assert.equal(sent.length, 3);
  stats.__setStatsTestHooks();
});

test("achievements are reported when they changed, and a new account's empty list is not", () => {
  const none = { unlocked: [], progress: [], globalTotal: 40 };
  const one = { unlocked: [{ key: "global:first-skip", title: "Time Marches On", at: "2026-12-07T10:00:00.000Z" }], progress: [], globalTotal: 40 };
  assert.equal(stats.worthPublishing(none, "a1:10:x", ""), false, "nothing unlocked, nothing ever sent: no request");
  assert.equal(stats.worthPublishing(one, "a1:90:y", ""), true, "the first unlock is sent");
  assert.equal(stats.worthPublishing(one, "a1:90:y", "a1:90:y"), false, "the same again is not");
  assert.equal(stats.worthPublishing({ ...one, progress: [{ key: "global:skips", value: 3, target: 10 }] }, "a1:140:z", "a1:90:y"), true);
  assert.equal(stats.worthPublishing(none, "a2:10:x", "a1:90:y"), false, "another account on this device: what was sent was not its own");
});

test("M4: a profile with more achievements than one report may carry sends its newest", async () => {
  const { fitPublicAchievements, PUBLIC_ACHIEVEMENTS_BYTES } = await import("./stats.js");
  const row = (index) => ({ key: `scenario:great-war:a${index}`, title: `Achievement ${index}`, description: "x".repeat(200), icon: "crown", at: `2026-12-01T10:00:${String(index % 60).padStart(2, "0")}.000Z`, scenario: "The Great War" });
  const small = { unlocked: [row(1), row(2)], progress: [], globalTotal: 40 };
  assert.equal(fitPublicAchievements(small), small, "one that fits is sent as it is");
  const large = { unlocked: Array.from({ length: 2000 }, (_, index) => row(index)), progress: [], globalTotal: 40 };
  const fitted = fitPublicAchievements(large);
  assert.ok(new TextEncoder().encode(JSON.stringify(fitted)).length <= PUBLIC_ACHIEVEMENTS_BYTES);
  assert.ok(fitted.unlocked.length > 200, `${fitted.unlocked.length} kept`);
  assert.deepEqual(fitted.unlocked[0], large.unlocked[0], "the newest come first and stay");
  assert.equal(fitted.globalTotal, 40);
});
