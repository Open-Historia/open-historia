/*! Open Historia — the encrypted sync store: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/sync.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import { runScheduled } from "../src/index.js";
import { decodeFrames, encodeFrames } from "../src/sync.js";
import { fakeEnv } from "./fakeCloud.js";
import { call, makeAccount } from "./helpers.js";

const chunkId = (n) => `chunk${String(n).padStart(19, "0")}`;
const item = (n) => n.toString(16).padStart(32, "0");
const bytes = (size, fill = 7) => new Uint8Array(size).fill(fill);
// A commit points only at chunks the account holds: uploaded first.
const holds = (env, token, ids) => call(env, "POST", "/v1/sync/chunks", { token, body: encodeFrames(ids.map((n) => ({ id: chunkId(n), bytes: bytes(10, n) }))) });

test("frames carry chunks both ways", () => {
  const entries = [{ id: chunkId(1), bytes: bytes(10) }, { id: chunkId(2), bytes: bytes(0) }];
  const decoded = decodeFrames(encodeFrames(entries));
  assert.deepEqual(decoded.map((entry) => entry.id), [chunkId(1), chunkId(2)]);
  assert.equal(decoded[0].bytes.length, 10);
  assert.throws(() => decodeFrames(encodeFrames([{ id: "../../etc", bytes: bytes(1) }])));
});

test("chunks upload, download by id, and only for their own account", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const bo = await makeAccount(env, { email: "bo@example.test", name: "Bob", fill: 9 });
  const upload = await call(env, "POST", "/v1/sync/chunks", { token: ada.token, body: encodeFrames([{ id: chunkId(1), bytes: bytes(100) }, { id: chunkId(2), bytes: bytes(50, 3) }]) });
  assert.equal(upload.status, 200);
  assert.equal(upload.data.used, 150);
  const got = await call(env, "POST", "/v1/sync/chunks/get", { token: ada.token, body: { ids: [chunkId(2), chunkId(9)] } });
  const frames = decodeFrames(got.data);
  assert.equal(frames.length, 1, "a missing chunk is left out");
  assert.equal(frames[0].id, chunkId(2));
  assert.deepEqual(frames[0].bytes, bytes(50, 3));
  const other = await call(env, "POST", "/v1/sync/chunks/get", { token: bo.token, body: { ids: [chunkId(2)] } });
  assert.equal(decodeFrames(other.data).length, 0, "another account cannot read them");
  assert.equal((await call(env, "POST", "/v1/sync/chunks", { body: encodeFrames([{ id: chunkId(3), bytes: bytes(1) }]) })).status, 401);
});

test("an upload past the quota is refused with the numbers", async () => {
  const env = fakeEnv({ OH_SYNC_QUOTA_MB: "1" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const big = await call(env, "POST", "/v1/sync/chunks", { token: ada.token, body: encodeFrames([{ id: chunkId(1), bytes: bytes(900_000) }]) });
  assert.equal(big.status, 200);
  const over = await call(env, "POST", "/v1/sync/chunks", { token: ada.token, body: encodeFrames([{ id: chunkId(2), bytes: bytes(200_000) }]) });
  assert.equal(over.status, 413);
  assert.equal(over.data.error, "quota");
  assert.equal(over.data.used, 900_000);
  assert.equal(over.data.quota, 1024 * 1024);
});

test("commits are compare-and-set per item; a stale one is a conflict with the current row", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await holds(env, ada.token, [1, 2, 3]);
  const first = await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { device: "Desktop", items: [{ id: item(1), baseRev: 0, size: 10, chunks: [chunkId(1)], meta: "sealed1" }] } });
  assert.equal(first.status, 200);
  assert.equal(first.data.results[0].ok, true);
  const rev1 = first.data.results[0].rev;
  // A second device that never saw the item tries to create it too: conflict.
  const twin = await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { device: "Phone", items: [{ id: item(1), baseRev: 0, size: 11, chunks: [chunkId(2)], meta: "sealed2" }] } });
  assert.equal(twin.data.results[0].conflict, true);
  assert.equal(twin.data.results[0].current.meta, "sealed1");
  assert.equal(twin.data.results[0].current.device, "Desktop");
  // From the right base it goes through.
  const next = await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { device: "Phone", items: [{ id: item(1), baseRev: rev1, size: 11, chunks: [chunkId(2)], meta: "sealed2" }] } });
  assert.equal(next.data.results[0].ok, true);
  // The old base is stale now.
  const stale = await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { items: [{ id: item(1), baseRev: rev1, size: 1, chunks: [chunkId(3)], meta: "x" }] } });
  assert.equal(stale.data.results[0].conflict, true);
  // A deletion is a tombstone.
  const gone = await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { items: [{ id: item(1), baseRev: next.data.results[0].rev, deleted: true }] } });
  assert.equal(gone.data.results[0].ok, true);
  const index = await call(env, "GET", "/v1/sync/index?since=0", { token: ada.token });
  assert.equal(index.data.items.length, 1);
  assert.equal(index.data.items[0].deleted, true);
  assert.deepEqual(index.data.items[0].chunks, []);
});

test("the index lists only what changed since a revision", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await holds(env, ada.token, [1, 2, 3]);
  const one = await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { items: [{ id: item(1), baseRev: 0, size: 1, chunks: [chunkId(1)], meta: "a" }, { id: item(2), baseRev: 0, size: 1, chunks: [chunkId(2)], meta: "b" }] } });
  const since = one.data.rev;
  await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { items: [{ id: item(3), baseRev: 0, size: 1, chunks: [chunkId(3)], meta: "c" }] } });
  const all = await call(env, "GET", "/v1/sync/index?since=0", { token: ada.token });
  assert.equal(all.data.items.length, 3);
  const later = await call(env, "GET", `/v1/sync/index?since=${since}`, { token: ada.token });
  assert.deepEqual(later.data.items.map((entry) => entry.id), [item(3)]);
  assert.equal(later.data.rev, all.data.rev);
});

test("an item larger than one item may be is refused before anything is written", async () => {
  const env = fakeEnv({ OH_SYNC_MAX_ITEM_MB: "1" });
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  const big = await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { items: [{ id: item(1), baseRev: 0, size: 2 * 1024 * 1024, chunks: [chunkId(1)], meta: "a" }] } });
  assert.equal(big.status, 413);
  assert.equal(big.data.error, "item-too-large");
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_items").first("n"), 0);
});

test("the cron deletes chunks nothing points at, a day after it first finds them so, and recounts use", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await call(env, "POST", "/v1/sync/chunks", { token: ada.token, body: encodeFrames([1, 2, 3].map((n) => ({ id: chunkId(n), bytes: bytes(100) }))) });
  await call(env, "POST", "/v1/sync/commit", { token: ada.token, body: { items: [{ id: item(1), baseRev: 0, size: 1, chunks: [chunkId(1)], meta: "a" }] } });
  // Chunk 2 is old and unreferenced; chunk 3 is unreferenced but just uploaded.
  await env.DB.prepare("UPDATE sync_chunks SET uploaded_at = uploaded_at - 2 * 86400 WHERE chunk_id != ?").bind(chunkId(3)).run();
  // Chunk 3 was uploaded just before the second look.
  await env.DB.prepare("UPDATE sync_chunks SET uploaded_at = uploaded_at + 86400 WHERE chunk_id = ?").bind(chunkId(3)).run();
  const start = Date.now();
  assert.equal((await runScheduled(env, { at: start })).garbage, 0, "the first look marks");
  const outcome = await runScheduled(env, { at: start + 86_400_000 + 60_000 });
  assert.equal(outcome.garbage, 1);
  assert.ok(env.BLOBS.objects.has(`u/${ada.id}/c/${chunkId(1)}`));
  assert.ok(!env.BLOBS.objects.has(`u/${ada.id}/c/${chunkId(2)}`));
  assert.ok(env.BLOBS.objects.has(`u/${ada.id}/c/${chunkId(3)}`), "a young chunk waits for its commit");
  const user = await env.DB.prepare("SELECT used_bytes, gc_due FROM sync_users WHERE account_id = ?").bind(ada.id).first();
  assert.equal(user.used_bytes, 200);
  assert.equal(user.gc_due, 1, "looked at again while a chunk is unreferenced");
});

test("a deleted account's chunks are emptied out by the cron", async () => {
  const env = fakeEnv();
  const ada = await makeAccount(env, { email: "ada@example.test", name: "Ada" });
  await call(env, "POST", "/v1/sync/chunks", { token: ada.token, body: encodeFrames([1, 2].map((n) => ({ id: chunkId(n), bytes: bytes(10) }))) });
  const deleted = await call(env, "DELETE", "/v1/account", { token: ada.token, body: { confirm: "delete", authKey: ada.authKey } });
  assert.equal(deleted.status, 200);
  await runScheduled(env);
  assert.equal([...env.BLOBS.objects.keys()].filter((key) => key.startsWith(`u/${ada.id}/`)).length, 0);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM purge_queue").first("n"), 0);
});
