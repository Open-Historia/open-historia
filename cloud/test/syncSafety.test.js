/*! Open Historia — the sync store under races, abuse and the cron: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/syncSafety.test.js
// review-2026-12-03/accounts-cloud.md I1 (the server's half), I2 and I5. Real
// D1 answers each call after a round trip; `latencyMs` on the stand-in does
// the same, so requests in flight together interleave the way they would.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runScheduled } from "../src/index.js";
import { encodeFrames } from "../src/sync.js";
import { fakeEnv, fakeLimiter } from "./fakeCloud.js";
import { call, makeAccount } from "./helpers.js";

const chunkId = (n) => `chunk${String(n).padStart(19, "0")}`;
const item = (n) => n.toString(16).padStart(32, "0");
const bytes = (size, fill = 7) => new Uint8Array(size).fill(fill);
const upload = (env, token, ids, size = 100) => call(env, "POST", "/v1/sync/chunks", { token, body: encodeFrames(ids.map((n) => ({ id: chunkId(n), bytes: bytes(size, n) }))) });
const commit = (env, token, items) => call(env, "POST", "/v1/sync/commit", { token, body: { items } });

test("I2: uploads sent together never pass the quota between them", async () => {
  const env = fakeEnv({ OH_SYNC_QUOTA_MB: "1" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  env.DB.latencyMs = 5;
  const answers = await Promise.all(Array.from({ length: 8 }, (_, index) => upload(env, ada.token, [100 + index], 600 * 1024)));
  env.DB.latencyMs = 0;
  assert.equal(answers.filter((answer) => answer.status === 200).length, 1, answers.map((answer) => answer.status).join());
  assert.ok(answers.filter((answer) => answer.status !== 200).every((answer) => answer.data.error === "quota"));
  const used = await env.DB.prepare("SELECT used_bytes FROM sync_users WHERE account_id = ?").bind(ada.id).first("used_bytes");
  assert.ok(used <= 1024 * 1024, `used ${used}`);
  // What R2 holds is what was counted.
  const stored = [...env.BLOBS.objects.keys()].filter((key) => key.startsWith(`u/${ada.id}/c/`)).length;
  assert.equal(stored, 1);
});

test("I2: a chunk the account already holds is neither written again nor counted again", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await upload(env, ada.token, [1, 2]);
  const writes = env.BLOBS.ops.a;
  const d1Writes = env.DB.writes;
  const again = await upload(env, ada.token, [1, 2, 3]);
  assert.equal(again.status, 200);
  assert.equal(env.BLOBS.ops.a - writes, 1, "only the new chunk was written");
  assert.equal(again.data.used, 300);
  // Three rows for the day's count, three to give back what the held chunks were charged, one for the space.
  assert.ok(env.DB.writes - d1Writes <= 7, `an upload costs a fixed few D1 rows, not one per chunk (${env.DB.writes - d1Writes})`);
  const fresh = env.DB.writes;
  await upload(env, ada.token, [4, 5, 6, 7, 8]);
  assert.equal(env.DB.writes - fresh, 4, "four when every chunk is new");
});

test("I2: R2 writes are bounded per account and for everyone, per day", async () => {
  const env = fakeEnv({ OH_SYNC_PUTS_PER_DAY: "64", OH_SYNC_PUTS_PER_DAY_TOTAL: "200" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  assert.equal((await upload(env, ada.token, Array.from({ length: 60 }, (_, index) => index + 1), 70)).status, 200);
  const over = await upload(env, ada.token, [61, 62, 63, 64, 65], 70);
  assert.equal(over.status, 429);
  assert.equal(over.data.error, "sync-daily-limit");
  // Bob has his own 64, but everyone together has 200 (budget.test.js has the rest).
  assert.equal((await upload(env, bo.token, Array.from({ length: 10 }, (_, index) => 200 + index), 70)).status, 200);
  await env.DB.prepare("UPDATE cloud_spend SET puts = 198 WHERE scope = 'all'").run();
  const full = await call(env, "POST", "/v1/sync/chunks", {
    token: bo.token,
    headers: { "CF-Connecting-IP": "198.51.100.77" },
    body: encodeFrames([300, 301, 302].map((n) => ({ id: chunkId(n), bytes: bytes(70, n) }))),
  });
  assert.equal(full.status, 503);
  assert.equal(full.data.error, "sync-busy");
  // Refused uploads wrote nothing and counted nothing.
  assert.equal([...env.BLOBS.objects.keys()].filter((key) => key.startsWith(`u/${bo.id}/c/`)).length, 10);
});

test("I2: signed-in writes are limited per account", async () => {
  const env = fakeEnv({ WRITE_LIMITER: fakeLimiter(2) });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const statuses = [];
  for (let index = 0; index < 4; index += 1) statuses.push((await upload(env, ada.token, [index + 1])).status);
  assert.deepEqual(statuses, [200, 200, 429, 429]);
  assert.equal((await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 1 } })).status, 429);
  // Reading is not limited by it.
  assert.equal((await call(env, "GET", "/v1/sync/index", { token: ada.token })).status, 200);
});

test("I1: a commit pointing at a chunk the account does not hold is refused for that item, with the missing ids", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await upload(env, ada.token, [1]);
  const answer = await commit(env, ada.token, [
    { id: item(1), baseRev: 0, size: 2, chunks: [chunkId(1), chunkId(2)], meta: "a" },
    { id: item(2), baseRev: 0, size: 1, chunks: [chunkId(1)], meta: "b" },
  ]);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.data.results[0], { id: item(1), missing: [chunkId(2)] });
  assert.equal(answer.data.results[1].ok, true);
  const index = await call(env, "GET", "/v1/sync/index?since=0", { token: ada.token });
  assert.deepEqual(index.data.items.map((row) => row.id), [item(2)]);
});

test("I1: an unreferenced chunk is deleted only after a full day of being unreferenced; a commit meanwhile keeps it", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await upload(env, ada.token, [1, 2, 3]);
  const made = await commit(env, ada.token, [{ id: item(1), baseRev: 0, size: 3, chunks: [chunkId(1), chunkId(2), chunkId(3)], meta: "a" }]);
  // Uploaded days ago; then the item is deleted (another device).
  env.BLOBS.ageAll(`u/${ada.id}/c/`, 3 * 86_400);
  await commit(env, ada.token, [{ id: item(1), baseRev: made.data.results[0].rev, deleted: true }]);
  const day = 86_400_000;
  const start = Date.now();
  await runScheduled(env, { at: start });
  assert.equal(env.BLOBS.objects.size >= 3, true, "the first look only marks them");
  // A device that changed the item meanwhile revives it, pointing at chunk 1 and 2.
  const revived = await commit(env, ada.token, [{ id: item(1), baseRev: made.data.results[0].rev + 1, size: 2, chunks: [chunkId(1), chunkId(2)], meta: "b" }]);
  assert.equal(revived.data.results[0].ok, true);
  const outcome = await runScheduled(env, { at: start + day + 60_000 });
  assert.equal(outcome.garbage, 1, "only chunk 3 went");
  assert.ok(env.BLOBS.objects.has(`u/${ada.id}/c/${chunkId(1)}`));
  assert.ok(env.BLOBS.objects.has(`u/${ada.id}/c/${chunkId(2)}`));
  assert.ok(!env.BLOBS.objects.has(`u/${ada.id}/c/${chunkId(3)}`));
  const used = await env.DB.prepare("SELECT used_bytes FROM sync_users WHERE account_id = ?").bind(ada.id).first("used_bytes");
  assert.equal(used, 200);
});

test("I5: a pull during a commit never answers a revision past a row it did not return", async () => {
  for (const delay of [0, 4, 8, 12, 16, 24, 32]) {
    const env = fakeEnv();
    const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
    await upload(env, ada.token, [1]);
    env.DB.latencyMs = 4;
    env.DB.batchLatencyMs = 40;
    const committing = commit(env, ada.token, [{ id: item(1), baseRev: 0, size: 1, chunks: [chunkId(1)], meta: "a" }]);
    await new Promise((resolve) => setTimeout(resolve, delay));
    const pulled = await call(env, "GET", "/v1/sync/index?since=0", { token: ada.token });
    await committing;
    env.DB.latencyMs = 0;
    env.DB.batchLatencyMs = 0;
    const seen = pulled.data.items.map((row) => row.id);
    const next = await call(env, "GET", `/v1/sync/index?since=${pulled.data.rev}`, { token: ada.token });
    const all = [...seen, ...next.data.items.map((row) => row.id)];
    assert.ok(all.includes(item(1)), `delay ${delay}: pulled rev ${pulled.data.rev} with ${seen.length} items, then ${next.data.items.length}`);
  }
});

test("I5: commits sent together get revisions in the order they are written", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await upload(env, ada.token, [1]);
  env.DB.latencyMs = 3;
  env.DB.batchLatencyMs = 25;
  await Promise.all(Array.from({ length: 6 }, (_, index) => commit(env, ada.token, [{ id: item(index + 1), baseRev: 0, size: 1, chunks: [chunkId(1)], meta: "a" }])));
  env.DB.latencyMs = 0;
  env.DB.batchLatencyMs = 0;
  const index = await call(env, "GET", "/v1/sync/index?since=0", { token: ada.token });
  const revs = index.data.items.map((row) => row.rev);
  assert.equal(new Set(revs).size, 6, `revisions ${revs.join()}`);
  assert.equal(index.data.rev, Math.max(...revs));
});
