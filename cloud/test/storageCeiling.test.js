/*! Open Historia — a ceiling on what sync stores for everyone: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/storageCeiling.test.js
//
// R2's free storage is 10 GB for everyone together, and R2 bills past it. So
// besides each account's own space there is a ceiling on the whole
// (OH_SYNC_TOTAL_GB): once reached, new uploads are refused with words that
// say so, and nothing else stops working.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readConfig } from "../src/config.js";
import { runScheduled } from "../src/index.js";
import { packKey } from "../src/sync.js";
import { fakeEnv } from "./fakeCloud.js";
import { call, commitWithPack, itemAt, makeAccount, packId, packSize, putPack } from "./helpers.js";

const item = (n) => n.toString(16).padStart(32, "0");
// A ceiling of about 215 KB (0.0002 GB), far under an account's own megabyte.
const CEILING = Math.floor(0.0002 * 1024 * 1024 * 1024);
const small = () => fakeEnv({ OH_SYNC_TOTAL_GB: "0.0002" });
const from = (address) => ({ headers: { "CF-Connecting-IP": address } });
const total = (env) => env.DB.sqlite.prepare("SELECT value, mark FROM cloud_totals WHERE name = 'stored'").get();

test("the defaults keep storage inside R2's free 10 GB, and an account's share fits thousands of accounts", () => {
  const config = readConfig({});
  assert.equal(config.syncTotalBytes, 8 * 1024 ** 3);
  assert.ok(config.syncTotalBytes < 10 * 1000 ** 3 * 0.9, "at least a tenth of the free allowance is left for everything else");
  assert.equal(config.syncQuotaBytes, 25 * 1024 * 1024);
  // The owner raises either with one setting.
  const paid = readConfig({ OH_SYNC_TOTAL_GB: "500", OH_SYNC_QUOTA_MB: "200" });
  assert.equal(paid.syncTotalBytes, 500 * 1024 ** 3);
  assert.equal(paid.syncQuotaBytes, 200 * 1024 * 1024);
});

test("the database has a ceiling too: a sync that would grow everyone's rows past it is refused, and nothing else is", async () => {
  // About 105 KB of rows for everyone (0.1 MB); an account's own bound is 512 KB.
  const env = fakeEnv({ OH_SYNC_TOTAL_INDEX_MB: "0.1" });
  assert.equal(readConfig({}).syncTotalIndexBytes, 300 * 1024 * 1024, "300 MB by default, of a free database's 500");
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  await putPack(env, ada.token, 1, [1]);
  await putPack(env, bo.token, 2, [2], from("198.51.100.7"));
  const meta = "A".repeat(60_000);
  const commit = (account, id, pack, address = "203.0.113.9") => call(env, "POST", "/v1/sync/commit", { token: account.token, body: { items: [itemAt(item(id), 0, [pack], pack, { meta })] }, ...from(address) });
  assert.equal((await commit(ada, 1, 1)).data.results[0].ok, true);
  await runScheduled(env, { at: Date.now() });
  assert.ok(env.DB.sqlite.prepare("SELECT value FROM cloud_totals WHERE name = 'index'").get().value >= 60_000);
  const writes = env.DB.writes;
  const over = await commit(bo, 2, 2, "198.51.100.7");
  assert.equal(over.status, 507);
  assert.equal(over.data.error, "storage-full");
  assert.equal(env.DB.writes, writes, "refused before anything was written");
  // A deletion (the rows shrink) and everything that is not sync still go through.
  assert.equal((await call(env, "POST", "/v1/stats", { token: bo.token, body: { turns: 2 }, ...from("198.51.100.7") })).data.kept.turns, 2);
  const row = env.DB.sqlite.prepare("SELECT rev FROM sync_items").get();
  assert.equal((await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { items: [{ id: item(1), baseRev: row.rev, deleted: true }] } })).data.results[0].ok, true);
  await runScheduled(env, { at: Date.now() });
  assert.equal((await commit(bo, 2, 2, "198.51.100.7")).data.results[0].ok, true, "there is room again");
});

test("past the ceiling a new upload is refused, in words, having stored and counted nothing", async () => {
  const env = small();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  assert.equal((await putPack(env, ada.token, 1, [1], { size: 150_000 })).status, 200);
  const before = { ...env.BLOBS.ops };
  const over = await putPack(env, bo.token, 2, [2], { size: 100_000, ...from("198.51.100.7") });
  assert.equal(over.status, 507);
  assert.equal(over.data.error, "storage-full");
  assert.match(over.data.message, /full for now, for everyone/);
  assert.equal(over.data.ceiling, CEILING);
  assert.equal(over.data.stored, packSize(1, 150_000));
  // (One look whether the account holds it already: a pack sent again is answered.)
  assert.deepEqual({ a: env.BLOBS.ops.a - before.a, b: env.BLOBS.ops.b - before.b }, { a: 0, b: 1 }, "nothing was written");
  assert.equal(env.DB.sqlite.prepare("SELECT COALESCE(SUM(used_bytes), 0) AS n FROM sync_users").get().n, packSize(1, 150_000));
  // The same for a commit that carries its pack: no object, no item.
  const carried = await commitWithPack(env, bo.token, [itemAt(item(1), 0, [3], 3)], 3, [3], { size: 100_000, ...from("198.51.100.7") });
  assert.equal(carried.status, 507);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_items").get().n, 0);
  assert.ok(!env.BLOBS.objects.has(packKey(bo.id, packId(3))));
  // What still fits is taken.
  assert.equal((await putPack(env, bo.token, 4, [4], { size: 40_000, ...from("198.51.100.7") })).status, 200);
});

test("with sync storage full, everything that is not an upload keeps working", async () => {
  const env = small();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const made = await commitWithPack(env, ada.token, [itemAt(item(1), 0, [1], 1)], 1, [1], { size: 200_000 });
  assert.equal(made.data.results[0].ok, true);
  await runScheduled(env);
  assert.equal((await putPack(env, ada.token, 2, [2], { size: 50_000 })).status, 507, "full");
  // Receiving what the account holds, and commits that add nothing to storage.
  assert.equal((await call(env, "GET", "/v1/sync/index?since=0", { token: ada.token })).data.items.length, 1);
  assert.equal((await call(env, "POST", "/v1/sync/packs/get", { token: ada.token, body: { ids: [packId(1)] } })).status, 200);
  const moved = await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { items: [itemAt(item(2), 0, [1], 1)] } });
  assert.equal(moved.data.results[0].ok, true, "a second item made of chunks already stored");
  // A pack sent again (its answer was lost) is still answered: it is there.
  const resent = await putPack(env, ada.token, 1, [1], { size: 200_000 });
  assert.deepEqual([resent.status, resent.data.stored], [200, 0]);
  // Stats, achievements, the leaderboard, a profile, the account and the lobby listing.
  assert.equal((await call(env, "POST", "/v1/stats", { token: ada.token, body: { turns: 3, outputTokens: 900 } })).data.kept.turns, 3);
  assert.equal((await call(env, "POST", "/v1/profile/achievements", { token: ada.token, body: { unlocked: [{ key: "global:first", title: "First steps", at: "2026-12-07T10:00:00Z" }], progress: [], globalTotal: 30 } })).status, 200);
  assert.equal((await call(env, "PATCH", "/v1/account", { token: ada.token, body: { listed: true } })).status, 200);
  await runScheduled(env);
  const board = await call(env, "GET", "/v1/leaderboard");
  assert.equal(board.status, 200);
  assert.equal(board.data.boards.turns[0]?.name, "Ada");
  assert.equal((await call(env, "GET", `/v1/profiles/${ada.id}`)).data.achievements.unlocked.length, 1);
  assert.equal((await call(env, "GET", "/v1/account", { token: ada.token })).status, 200);
  assert.notEqual((await call(env, "GET", "/v1/lobby/rooms", { token: ada.token })).status, 507);
  // And someone new can still sign up and sign in.
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  assert.equal((await call(env, "POST", "/v1/auth/refresh", { body: { refresh: bo.refresh } })).status, 200);
});

test("the cron counts what is stored; between counts the day's uploads are added, and space freed is space again", async () => {
  const env = small();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  const made = await commitWithPack(env, ada.token, [itemAt(item(1), 0, [1], 1)], 1, [1], { size: 150_000 });
  const start = Date.now();
  await runScheduled(env, { at: start });
  assert.deepEqual({ ...total(env) }, { value: packSize(1, 150_000), mark: packSize(1, 150_000) });
  // Since the count: one upload that fits, and one that would pass the ceiling.
  assert.equal((await commitWithPack(env, bo.token, [itemAt(item(2), 0, [2], 2)], 2, [2], { size: 40_000, ...from("198.51.100.7") })).data.results[0].ok, true);
  assert.equal((await putPack(env, bo.token, 3, [3], { size: 40_000, ...from("198.51.100.7") })).status, 507);
  // An upload that failed to be new (already held) is not counted against it.
  assert.equal((await putPack(env, bo.token, 2, [2], { size: 40_000, ...from("198.51.100.7") })).data.stored, 0);
  assert.equal(env.DB.sqlite.prepare("SELECT bytes FROM cloud_spend WHERE scope = 'all'").get().bytes, packSize(1, 150_000) + packSize(1, 40_000));
  // Ada deletes her game; two looks of the cron a day apart collect its pack.
  await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { items: [{ id: item(1), baseRev: made.data.results[0].rev, deleted: true }] } });
  env.BLOBS.ageAll(`u/${ada.id}/`, 3 * 86_400);
  await runScheduled(env, { at: start + 7 * 3_600_000 });
  await runScheduled(env, { at: start + 32 * 3_600_000 });
  assert.ok(!env.BLOBS.objects.has(packKey(ada.id, packId(1))));
  // (Counted at the hour the next upload comes in.)
  await runScheduled(env, { at: Date.now() });
  assert.equal(total(env).value, packSize(1, 40_000));
  assert.equal((await putPack(env, bo.token, 3, [3], { size: 100_000, ...from("198.51.100.7") })).status, 200, "there is room again");
});
