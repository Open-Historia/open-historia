/*! Open Historia — the sync store under races, abuse and the cron: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/syncSafety.test.js
// review-2026-12-03/accounts-cloud.md I1 (the server's half), I2 and I5. Real
// D1 answers each call after a round trip; `latencyMs` on the stand-in does
// the same, so requests in flight together interleave the way they would.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runScheduled } from "../src/index.js";
import { packKey } from "../src/sync.js";
import { fakeEnv, fakeLimiter } from "./fakeCloud.js";
import { call, itemAt, makeAccount, packId, packSize, putPack } from "./helpers.js";

const item = (n) => n.toString(16).padStart(32, "0");
const commit = (env, token, items) => call(env, "POST", "/v1/sync/commit", { token, body: { items } });
const packsOf = (env, account) => [...env.BLOBS.objects.keys()].filter((key) => key.startsWith(`u/${account.id}/p/`));

test("I2: uploads sent together never pass the quota between them", async () => {
  const env = fakeEnv({ OH_SYNC_QUOTA_MB: "1" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  env.DB.latencyMs = 5;
  const answers = await Promise.all(Array.from({ length: 8 }, (_, index) => putPack(env, ada.token, 100 + index, [100 + index], { size: 600 * 1024 })));
  env.DB.latencyMs = 0;
  assert.equal(answers.filter((answer) => answer.status === 200).length, 1, answers.map((answer) => answer.status).join());
  assert.ok(answers.filter((answer) => answer.status !== 200).every((answer) => answer.data.error === "quota"));
  const used = await env.DB.prepare("SELECT used_bytes FROM sync_users WHERE account_id = ?").bind(ada.id).first("used_bytes");
  assert.ok(used <= 1024 * 1024, `used ${used}`);
  // What R2 holds is what was counted.
  assert.equal(packsOf(env, ada).length, 1);
});

test("I2: a pack the account already holds is neither written again nor counted again", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await putPack(env, ada.token, 1, [1, 2], { size: 100 });
  const writes = env.BLOBS.ops.a;
  const d1Writes = env.DB.writes;
  const again = await putPack(env, ada.token, 1, [1, 2], { size: 100 });
  assert.equal(again.status, 200);
  assert.equal(again.data.stored, 0);
  assert.equal(env.BLOBS.ops.a - writes, 0, "not written again");
  assert.equal(again.data.used, packSize(2, 100));
  // Three rows for the day's count, three to give back what the held pack was charged.
  assert.ok(env.DB.writes - d1Writes <= 6, `an upload costs a fixed few D1 rows (${env.DB.writes - d1Writes})`);
  const fresh = env.DB.writes;
  await putPack(env, ada.token, 2, [4, 5, 6, 7, 8]);
  assert.equal(env.DB.writes - fresh, 3, "three when the pack is new, however many chunks it holds");
  // A full account can still be sent what it holds (an upload sent again).
  const full = fakeEnv({ OH_SYNC_QUOTA_MB: "1" });
  const bo = await makeAccount(full, { email: "bo@example.test", name: "Bob", fill: 9 });
  assert.equal((await putPack(full, bo.token, 1, [1], { size: 900_000 })).status, 200);
  const resent = await putPack(full, bo.token, 1, [1], { size: 900_000 });
  assert.equal(resent.status, 200);
  assert.equal(resent.data.stored, 0);
  assert.equal(await full.DB.prepare("SELECT used_bytes FROM sync_users WHERE account_id = ?").bind(bo.id).first("used_bytes"), packSize(1, 900_000));
});

test("I2: R2 writes are bounded per account and for everyone, per day, and a refusal says when the day turns", async () => {
  const env = fakeEnv({ OH_SYNC_PUTS_PER_DAY: "6", OH_SYNC_PUTS_PER_DAY_TOTAL: "64" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  for (let pack = 1; pack <= 6; pack += 1) assert.equal((await putPack(env, ada.token, pack, [pack])).status, 200);
  const over = await putPack(env, ada.token, 7, [7]);
  assert.equal(over.status, 429);
  assert.equal(over.data.error, "sync-daily-limit");
  // When to press Sync again: the next 00:00 UTC.
  const midnight = (Math.floor(Date.now() / 86_400_000) + 1) * 86_400;
  assert.ok(Math.abs(over.data.retryAt - midnight) <= 86_400 && over.data.retryAt % 86_400 === 0 && over.data.retryAt > Date.now() / 1000);
  // Bob has his own share, but everyone together has 64 (budget.test.js has the rest).
  assert.equal((await putPack(env, bo.token, 200, [200], { headers: { "CF-Connecting-IP": "198.51.100.77" } })).status, 200);
  await env.DB.prepare("UPDATE cloud_spend SET puts = 64 WHERE scope = 'all'").run();
  const full = await putPack(env, bo.token, 300, [300], { headers: { "CF-Connecting-IP": "198.51.100.77" } });
  assert.equal(full.status, 503);
  assert.equal(full.data.error, "sync-busy");
  assert.ok(full.data.retryAt > Date.now() / 1000);
  // Refused uploads wrote nothing and counted nothing.
  assert.equal(packsOf(env, bo).length, 1);
});

test("I2: signed-in writes are limited per account", async () => {
  const env = fakeEnv({ WRITE_LIMITER: fakeLimiter(2) });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const statuses = [];
  for (let index = 0; index < 4; index += 1) statuses.push((await putPack(env, ada.token, index + 1, [index + 1])).status);
  assert.deepEqual(statuses, [200, 200, 429, 429]);
  assert.equal((await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 1 } })).status, 429);
  // Reading is not limited by it.
  assert.equal((await call(env, "GET", "/v1/sync/index", { token: ada.token })).status, 200);
});

test("I1: a commit pointing at a pack the account does not hold is refused for that item, with the missing ids", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await putPack(env, ada.token, 1, [1]);
  const answer = await commit(env, ada.token, [
    { ...itemAt(item(1), 0, [1, 2], 1), packs: [packId(1), packId(2)], counts: [1, 1], at: [0, 1] },
    itemAt(item(2), 0, [1], 1),
  ]);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.data.results[0], { id: item(1), missing: [packId(2)] });
  assert.equal(answer.data.results[1].ok, true);
  const index = await call(env, "GET", "/v1/sync/index?since=0", { token: ada.token });
  assert.deepEqual(index.data.items.map((row) => row.id), [item(2)]);
});

test("I1: an unreferenced pack is deleted only after a full day of being unreferenced; a commit meanwhile keeps it", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  for (const pack of [1, 2, 3]) await putPack(env, ada.token, pack, [pack], { size: 100 });
  const whole = { ...itemAt(item(1), 0, [1, 2, 3], 1), packs: [packId(1), packId(2), packId(3)], counts: [1, 1, 1], at: [0, 1, 2] };
  const made = await commit(env, ada.token, [whole]);
  // Uploaded days ago; then the item is deleted (another device).
  env.BLOBS.ageAll(`u/${ada.id}/p/`, 3 * 86_400);
  await commit(env, ada.token, [{ id: item(1), baseRev: made.data.results[0].rev, deleted: true }]);
  const day = 86_400_000;
  const start = Date.now();
  await runScheduled(env, { at: start });
  assert.equal(packsOf(env, ada).length, 3, "the first look only marks them");
  // A device that changed the item meanwhile revives it, pointing at packs 1 and 2.
  const revived = await commit(env, ada.token, [{ ...itemAt(item(1), made.data.results[0].rev + 1, [1, 2], 1), packs: [packId(1), packId(2)], counts: [1, 1], at: [0, 1] }]);
  assert.equal(revived.data.results[0].ok, true);
  const outcome = await runScheduled(env, { at: start + day + 60_000 });
  assert.equal(outcome.garbage, 1, "only pack 3 went");
  assert.ok(env.BLOBS.objects.has(packKey(ada.id, packId(1))));
  assert.ok(env.BLOBS.objects.has(packKey(ada.id, packId(2))));
  assert.ok(!env.BLOBS.objects.has(packKey(ada.id, packId(3))));
  const used = await env.DB.prepare("SELECT used_bytes FROM sync_users WHERE account_id = ?").bind(ada.id).first("used_bytes");
  assert.equal(used, 2 * packSize(1, 100));
  // A commit that still points at the collected pack is told it is missing.
  const late = await commit(env, ada.token, [itemAt(item(2), 0, [3], 3)]);
  assert.deepEqual(late.data.results[0], { id: item(2), missing: [packId(3)] });
});

test("I5: a pull during a commit never answers a revision past a row it did not return", async () => {
  for (const delay of [0, 4, 8, 12, 16, 24, 32]) {
    const env = fakeEnv();
    const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
    await putPack(env, ada.token, 1, [1]);
    env.DB.latencyMs = 4;
    env.DB.batchLatencyMs = 40;
    const committing = commit(env, ada.token, [itemAt(item(1), 0, [1], 1)]);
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
  await putPack(env, ada.token, 1, [1]);
  env.DB.latencyMs = 3;
  env.DB.batchLatencyMs = 25;
  await Promise.all(Array.from({ length: 6 }, (_, index) => commit(env, ada.token, [itemAt(item(index + 1), 0, [1], 1)])));
  env.DB.latencyMs = 0;
  env.DB.batchLatencyMs = 0;
  const index = await call(env, "GET", "/v1/sync/index?since=0", { token: ada.token });
  const revs = index.data.items.map((row) => row.rev);
  assert.equal(new Set(revs).size, 6, `revisions ${revs.join()}`);
  assert.equal(index.data.rev, Math.max(...revs));
});
