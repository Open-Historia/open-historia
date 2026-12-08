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
