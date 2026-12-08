/*! Open Historia — the encrypted sync store: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/sync.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import { runScheduled } from "../src/index.js";
import { MAX_GET_PACKS, decodeFrames, encodeFrames, packKey } from "../src/sync.js";
import { fakeEnv } from "./fakeCloud.js";
import { call, chunkId, commitWithPack, itemAt, makeAccount, packBytes, packId, packSize, putPack } from "./helpers.js";

const item = (n) => n.toString(16).padStart(32, "0");
const bytes = (size, fill = 7) => new Uint8Array(size).fill(fill);
const commit = (env, token, items, device) => call(env, "POST", "/v1/sync/commit", { token, body: { ...(device ? { device } : {}), items } });

test("frames carry chunks both ways", () => {
  const entries = [{ id: chunkId(1), bytes: bytes(10) }, { id: chunkId(2), bytes: bytes(0) }];
  const decoded = decodeFrames(encodeFrames(entries));
  assert.deepEqual(decoded.map((entry) => entry.id), [chunkId(1), chunkId(2)]);
  assert.equal(decoded[0].bytes.length, 10);
  assert.throws(() => decodeFrames(encodeFrames([{ id: "../../etc", bytes: bytes(1) }])));
});

test("a pack uploads as one object, downloads by id, and only for its own account", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  const writes = env.BLOBS.ops.a;
  const upload = await putPack(env, ada.token, 1, [1, 2, 3], { size: 100 });
  assert.equal(upload.status, 200);
  assert.equal(upload.data.stored, 1);
  assert.equal(upload.data.used, packSize(3, 100));
  assert.equal(env.BLOBS.ops.a - writes, 1, "three chunks, one write");
  assert.ok(env.BLOBS.objects.has(packKey(ada.id, packId(1))));
  const got = await call(env, "POST", "/v1/sync/packs/get", { token: ada.token, body: { ids: [packId(1), packId(9)] } });
  const frames = decodeFrames(got.data);
  assert.deepEqual(frames.map((frame) => frame.id), [chunkId(1), chunkId(2), chunkId(3)], "a missing pack is left out");
  assert.deepEqual(frames[1].bytes, bytes(100, 2));
  const other = await call(env, "POST", "/v1/sync/packs/get", { token: bo.token, body: { ids: [packId(1)] } });
  assert.equal(decodeFrames(other.data).length, 0, "another account cannot read it");
  assert.equal((await call(env, "POST", `/v1/sync/pack/${packId(3)}`, { body: packBytes([4]) })).status, 401);
  // What is not a pack is refused: no chunks, a name that is not an id, a chunk id that is not one.
  assert.equal((await call(env, "POST", `/v1/sync/pack/${packId(4)}`, { token: ada.token, body: new Uint8Array(0) })).status, 400);
  assert.equal((await call(env, "POST", "/v1/sync/pack/..%2Fx", { token: ada.token, body: packBytes([4]) })).status, 404);
  assert.equal((await call(env, "POST", `/v1/sync/pack/${packId(4)}`, { token: ada.token, body: encodeFrames([{ id: "short", bytes: bytes(4) }]) })).status, 400);
});

test("several packs come down in one answer, one after another, and no more than a request may ask for", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  for (let pack = 1; pack <= MAX_GET_PACKS; pack += 1) await putPack(env, ada.token, pack, [pack * 10, pack * 10 + 1], { size: 5000 });
  const ids = Array.from({ length: MAX_GET_PACKS }, (_, index) => packId(index + 1));
  const reads = env.BLOBS.ops.b;
  const got = await call(env, "POST", "/v1/sync/packs/get", { token: ada.token, body: { ids } });
  assert.equal(got.status, 200);
  assert.equal(env.BLOBS.ops.b - reads, MAX_GET_PACKS, "one read a pack");
  assert.deepEqual(decodeFrames(got.data).map((frame) => frame.id), ids.flatMap((_, index) => [chunkId((index + 1) * 10), chunkId((index + 1) * 10 + 1)]));
  assert.equal((await call(env, "POST", "/v1/sync/packs/get", { token: ada.token, body: { ids: [...ids, packId(99)] } })).status, 400);
  assert.equal((await call(env, "POST", "/v1/sync/packs/get", { token: ada.token, body: { ids: [] } })).status, 400);
});

test("an upload past the quota is refused with the numbers", async () => {
  const env = fakeEnv({ OH_SYNC_QUOTA_MB: "1" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const big = await putPack(env, ada.token, 1, [1], { size: 900_000 });
  assert.equal(big.status, 200);
  const over = await putPack(env, ada.token, 2, [2], { size: 200_000 });
  assert.equal(over.status, 413);
  assert.equal(over.data.error, "quota");
  assert.equal(over.data.used, packSize(1, 900_000));
  assert.equal(over.data.quota, 1024 * 1024);
  assert.ok(!env.BLOBS.objects.has(packKey(ada.id, packId(2))));
});

test("commits are compare-and-set per item; a stale one is a conflict with the current row", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await putPack(env, ada.token, 1, [1, 2, 3]);
  const first = await commit(env, ada.token, [itemAt(item(1), 0, [1], 1, { count: 3, meta: "sealed1" })], "Desktop");
  assert.equal(first.status, 200);
  assert.equal(first.data.results[0].ok, true);
  const rev1 = first.data.results[0].rev;
  // A second device that never saw the item tries to create it too: conflict.
  const twin = await commit(env, ada.token, [itemAt(item(1), 0, [2], 1, { count: 3, meta: "sealed2" })], "Phone");
  assert.equal(twin.data.results[0].conflict, true);
  assert.equal(twin.data.results[0].current.meta, "sealed1");
  assert.equal(twin.data.results[0].current.device, "Desktop");
  // The current row says where its chunks are.
  assert.deepEqual(twin.data.results[0].current.chunks, [chunkId(1)]);
  assert.deepEqual(twin.data.results[0].current.packs, [packId(1)]);
  assert.deepEqual(twin.data.results[0].current.at, [0]);
  assert.deepEqual(twin.data.results[0].current.counts, [3]);
  // From the right base it goes through.
  const next = await commit(env, ada.token, [itemAt(item(1), rev1, [2], 1, { count: 3, meta: "sealed2" })], "Phone");
  assert.equal(next.data.results[0].ok, true);
  // The old base is stale now.
  const stale = await commit(env, ada.token, [itemAt(item(1), rev1, [3], 1, { count: 3, meta: "x" })]);
  assert.equal(stale.data.results[0].conflict, true);
  // A deletion is a tombstone.
  const gone = await commit(env, ada.token, [{ id: item(1), baseRev: next.data.results[0].rev, deleted: true }]);
  assert.equal(gone.data.results[0].ok, true);
  const index = await call(env, "GET", "/v1/sync/index?since=0", { token: ada.token });
  assert.equal(index.data.items.length, 1);
  assert.equal(index.data.items[0].deleted, true);
  assert.deepEqual(index.data.items[0].chunks, []);
  assert.deepEqual(index.data.items[0].packs, []);
});

test("an item says where every chunk is, or it is refused", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await putPack(env, ada.token, 1, [1, 2]);
  const good = itemAt(item(1), 0, [1, 2], 1);
  for (const bad of [
    { ...good, packs: [] },
    { ...good, at: [0] },
    { ...good, at: [0, 1] },
    { ...good, counts: [] },
    { ...good, counts: [0] },
    { ...good, packs: ["../../etc"] },
    { ...good, chunks: [chunkId(1), chunkId(1)] },
  ]) {
    const answer = await commit(env, ada.token, [bad]);
    assert.equal(answer.status, 400, JSON.stringify(bad));
    assert.equal(answer.data.error, "bad-item");
  }
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_items").first("n"), 0);
  assert.equal((await commit(env, ada.token, [good])).data.results[0].ok, true);
});

test("a commit carries the pack it needs: one request, one object written, a fixed few rows", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const before = { ...env.BLOBS.ops };
  const rows = env.DB.writes;
  const items = [itemAt(item(1), 0, [1, 2], 1, { count: 3 }), itemAt(item(2), 0, [3], 1, { count: 3 })];
  const answer = await commitWithPack(env, ada.token, items, 1, [1, 2, 3]);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.data.results.map((result) => result.ok), [true, true]);
  assert.deepEqual({ a: env.BLOBS.ops.a - before.a, b: env.BLOBS.ops.b - before.b }, { a: 1, b: 1 }, "one write, and the look that it was not there");
  assert.equal(env.DB.writes - rows, 7, "the account's row (this once), the day's three counts, the revision, and the two items");
  const later = env.DB.writes;
  assert.equal((await commitWithPack(env, ada.token, [itemAt(item(3), 0, [9], 2)], 2, [9])).data.results[0].ok, true);
  assert.equal(env.DB.writes - later, 5, "an ordinary sync of one changed thing: five statements that write");
  const user = await env.DB.prepare("SELECT used_bytes, chunks FROM sync_users WHERE account_id = ?").bind(ada.id).first();
  assert.deepEqual(user, { used_bytes: packSize(3) + packSize(1), chunks: 2 });
  // The same request again (its answer was lost): nothing is stored or counted
  // twice, and each item is answered with the row that already holds it.
  const again = await commitWithPack(env, ada.token, items, 1, [1, 2, 3]);
  assert.equal(again.status, 200);
  assert.equal(env.BLOBS.ops.a - before.a, 2);
  assert.deepEqual(again.data.results.map((result) => [result.conflict, result.current.chunks]), [[true, [chunkId(1), chunkId(2)]], [true, [chunkId(3)]]]);
  assert.equal(await env.DB.prepare("SELECT used_bytes FROM sync_users WHERE account_id = ?").bind(ada.id).first("used_bytes"), packSize(3) + packSize(1));
  // What is not two frames, or is not a pack, is refused.
  const one = await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: encodeFrames([{ id: "commit", bytes: new TextEncoder().encode("{}") }]) });
  assert.equal(one.status, 400);
});

test("a commit that carries a pack past the account's space stores nothing and writes no item", async () => {
  const env = fakeEnv({ OH_SYNC_QUOTA_MB: "1" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  assert.equal((await putPack(env, ada.token, 1, [1], { size: 900_000 })).status, 200);
  const over = await commitWithPack(env, ada.token, [itemAt(item(1), 0, [2], 2)], 2, [2], { size: 200_000 });
  assert.equal(over.status, 413);
  assert.equal(over.data.error, "quota");
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_items").first("n"), 0);
  assert.ok(!env.BLOBS.objects.has(packKey(ada.id, packId(2))));
  const user = await env.DB.prepare("SELECT used_bytes, index_bytes FROM sync_users WHERE account_id = ?").bind(ada.id).first();
  assert.deepEqual(user, { used_bytes: packSize(1, 900_000), index_bytes: 0 }, "what the refused commit reserved is given back");
});

test("the index lists only what changed since a revision", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await putPack(env, ada.token, 1, [1, 2, 3]);
  const one = await commit(env, ada.token, [itemAt(item(1), 0, [1], 1, { count: 3 }), itemAt(item(2), 0, [2], 1, { count: 3 })]);
  const since = one.data.rev;
  await commit(env, ada.token, [itemAt(item(3), 0, [3], 1, { count: 3 })]);
  const all = await call(env, "GET", "/v1/sync/index?since=0", { token: ada.token });
  assert.equal(all.data.items.length, 3);
  const later = await call(env, "GET", `/v1/sync/index?since=${since}`, { token: ada.token });
  assert.deepEqual(later.data.items.map((entry) => entry.id), [item(3)]);
  assert.equal(later.data.rev, all.data.rev);
});

test("an item larger than one item may be is refused before anything is written", async () => {
  const env = fakeEnv({ OH_SYNC_MAX_ITEM_MB: "1" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const big = await commit(env, ada.token, [itemAt(item(1), 0, [1], 1, { size: 2 * 1024 * 1024 })]);
  assert.equal(big.status, 413);
  assert.equal(big.data.error, "item-too-large");
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_items").first("n"), 0);
});

test("the cron deletes packs nothing points at, a day after it first finds them so, and recounts use", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  for (const pack of [1, 2, 3]) await putPack(env, ada.token, pack, [pack], { size: 100 });
  await commit(env, ada.token, [itemAt(item(1), 0, [1], 1)]);
  // Pack 2 is old and unreferenced; pack 3 is unreferenced but just uploaded.
  env.BLOBS.age(packKey(ada.id, packId(1)), 2 * 86_400);
  env.BLOBS.age(packKey(ada.id, packId(2)), 2 * 86_400);
  // Pack 3 was uploaded just before the second look.
  env.BLOBS.age(packKey(ada.id, packId(3)), -86_400);
  const start = Date.now();
  assert.equal((await runScheduled(env, { at: start })).garbage, 0, "the first look marks");
  const outcome = await runScheduled(env, { at: start + 86_400_000 + 60_000 });
  assert.equal(outcome.garbage, 1);
  assert.ok(env.BLOBS.objects.has(packKey(ada.id, packId(1))));
  assert.ok(!env.BLOBS.objects.has(packKey(ada.id, packId(2))));
  assert.ok(env.BLOBS.objects.has(packKey(ada.id, packId(3))), "a young pack waits for its commit");
  const user = await env.DB.prepare("SELECT used_bytes, chunks, gc_due FROM sync_users WHERE account_id = ?").bind(ada.id).first();
  assert.equal(user.used_bytes, 2 * packSize(1, 100));
  assert.equal(user.chunks, 2, "the packs the account holds are counted again too");
  assert.equal(user.gc_due, 1, "looked at again while a pack is unreferenced");
});

test("a deleted account's packs are emptied out by the cron", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await putPack(env, ada.token, 1, [1, 2]);
  await putPack(env, ada.token, 2, [3]);
  const deleted = await call(env, "DELETE", "/v1/account", { token: ada.token, body: { confirm: "delete", authKey: ada.authKey } });
  assert.equal(deleted.status, 200);
  await runScheduled(env);
  assert.equal([...env.BLOBS.objects.keys()].filter((key) => key.startsWith(`u/${ada.id}/`)).length, 0);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM purge_queue").first("n"), 0);
});
