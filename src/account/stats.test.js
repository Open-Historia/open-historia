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
