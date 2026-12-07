/*! Open Historia — the day's budget of the sync store: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/budget.test.js
// review-2026-12-07/accounts.md I1 (the database's writes and space), I2 (the
// work one commit may ask for, and R2 reads) and I3 (a few accounts stopping
// sync for everyone), and their part of M7.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { ADDRESS_SHARE, RESERVE_SHARE } from "../src/budget.js";
import { runScheduled } from "../src/index.js";
import { MAX_COMMIT_CHUNKS, encodeFrames } from "../src/sync.js";
import { fakeEnv } from "./fakeCloud.js";
import { call, makeAccount } from "./helpers.js";

const hex = (bytes) => randomBytes(bytes).toString("hex");
const cid = () => randomBytes(18).toString("base64url");
const frames = (ids, size = 10) => encodeFrames(ids.map((id) => ({ id, bytes: new Uint8Array(size).fill(3) })));
const from = (address) => ({ "CF-Connecting-IP": address });
const upload = (env, account, ids, { address = "203.0.113.9", size = 10 } = {}) =>
  call(env, "POST", "/v1/sync/chunks", { token: account.token, body: frames(ids, size), headers: from(address) });
const commit = (env, account, items, { address = "203.0.113.9" } = {}) =>
  call(env, "POST", "/v1/sync/commit", { token: account.token, body: { device: "Test", items }, headers: from(address) });
const people = async (env, count) => {
  const out = [];
  for (let index = 0; index < count; index += 1) {
    out.push(await makeAccount(env, { email: `p${index}@example.test`, name: `Player ${["Ash", "Birch", "Cedar", "Dune", "Elm", "Fern", "Gorse", "Heath", "Jade", "Kelp", "Moss", "Reed"][index]}`, fill: index + 1 }));
  }
  return out;
};
const usage = (env, account) => env.DB.sqlite.prepare("SELECT * FROM sync_users WHERE account_id = ?").get(account.id);

// --- I1 -----------------------------------------------------------------------------------

test("I1: an item that is not deleted and has no chunks is refused: no upload, no row", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const items = Array.from({ length: 50 }, () => ({ id: hex(16), baseRev: 0, size: 0, chunks: [], meta: "A".repeat(1000) }));
  const answer = await commit(env, ada, items);
  assert.equal(answer.status, 400);
  assert.equal(answer.data.error, "bad-item");
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_items").get().n, 0);
});

test("I1: what an account's items take in the database is counted, and bounded", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const chunk = cid();
  assert.equal((await upload(env, ada, [chunk])).status, 200);
  const meta = "A".repeat(100_000);
  let written = 0;
  let refused = null;
  // Every item points at the one chunk the account holds: only the index grows.
  for (let round = 0; round < 6 && !refused; round += 1) {
    const answer = await commit(env, ada, Array.from({ length: 4 }, () => ({ id: hex(16), baseRev: 0, size: 10, chunks: [chunk], meta })));
    if (answer.status === 200) written += answer.data.results.filter((result) => result.ok).length;
    else refused = answer;
  }
  assert.ok(refused, "the index stops growing");
  assert.equal(refused.status, 413);
  assert.equal(refused.data.error, "too-many-items");
  const stored = env.DB.sqlite.prepare("SELECT COUNT(*) AS n, SUM(LENGTH(meta)) AS bytes FROM sync_items").get();
  assert.equal(stored.n, written);
  assert.ok(stored.bytes <= 1024 * 1024, `the descriptions kept (${stored.bytes} bytes) stay inside the account's megabyte`);
  assert.ok(usage(env, ada).index_bytes >= stored.bytes, "and are counted");
  // Deleting gives the space back, and the cron's look counts it again from the rows.
  const rows = env.DB.sqlite.prepare("SELECT item_id, rev FROM sync_items").all();
  const gone = await commit(env, ada, rows.map((row) => ({ id: row.item_id, baseRev: row.rev, deleted: true })));
  assert.equal(gone.status, 200);
  assert.ok(usage(env, ada).index_bytes < 10_000);
});

test("I1: the rows one account writes in a day are bounded, and a refused commit writes nothing", async () => {
  const env = fakeEnv({ OH_SYNC_ROWS_PER_DAY: "200" });
  const [ada, bo] = await people(env, 2);
  const chunk = cid();
  await upload(env, ada, [chunk]);
  const batch = () => Array.from({ length: 40 }, () => ({ id: hex(16), baseRev: 0, size: 10, chunks: [chunk], meta: "AAAA" }));
  assert.equal((await commit(env, ada, batch())).status, 200);
  assert.equal((await commit(env, ada, batch())).status, 200);
  const writes = env.DB.writes;
  const over = await commit(env, ada, batch());
  assert.equal(over.status, 429);
  assert.equal(over.data.error, "sync-daily-limit");
  assert.equal(env.DB.writes, writes, "a refused commit writes no row");
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_items").get().n, 80);
  // Another account, from another address, is not affected.
  const other = cid();
  assert.equal((await upload(env, bo, [other], { address: "198.51.100.4" })).status, 200);
});

test("I1: deleted rows older than ninety days are removed by the cron, and the space they took is given back", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const chunk = cid();
  await upload(env, ada, [chunk]);
  const ids = [hex(16), hex(16)];
  const made = await commit(env, ada, ids.map((id) => ({ id, baseRev: 0, size: 10, chunks: [chunk], meta: "AAAA" })));
  await commit(env, ada, [{ id: ids[0], baseRev: made.data.results[0].rev, deleted: true }]);
  // The daily step runs in the cron's 03:00 UTC run.
  const three = new Date().setUTCHours(3, 0, 0, 0);
  await runScheduled(env, { at: three + 30 * 86_400_000 });
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_items").get().n, 2, "a recent deletion is still told to the other devices");
  await runScheduled(env, { at: three + 92 * 86_400_000 });
  assert.deepEqual(env.DB.sqlite.prepare("SELECT item_id FROM sync_items").all().map((row) => row.item_id), [ids[1]]);
  const live = env.DB.sqlite.prepare("SELECT 200 + LENGTH(chunks) + LENGTH(meta) AS n FROM sync_items").get().n;
  assert.equal(usage(env, ada).index_bytes, live);
});

// --- I2 -----------------------------------------------------------------------------------

test("I2: a commit naming more new chunks than one commit may is refused before any R2 call", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const before = { ...env.BLOBS.ops };
  const writes = env.DB.writes;
  const items = Array.from({ length: 3 }, () => ({ id: hex(16), baseRev: 0, size: 1, chunks: Array.from({ length: MAX_COMMIT_CHUNKS / 2 }, cid), meta: "" }));
  const answer = await commit(env, ada, items);
  assert.equal(answer.status, 413);
  assert.equal(answer.data.error, "commit-too-large");
  assert.deepEqual(env.BLOBS.ops, before, "R2 was not asked");
  assert.equal(env.DB.writes, writes);
  // One item past the bound is no item at all.
  const one = await commit(env, ada, [{ id: hex(16), baseRev: 0, size: 1, chunks: Array.from({ length: MAX_COMMIT_CHUNKS + 1 }, cid), meta: "" }]);
  assert.equal(one.status, 400);
});

test("I2: a large commit is checked against a listing of the account's chunks, not a HEAD for each", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const ids = Array.from({ length: 640 }, cid);
  for (let at = 0; at < ids.length; at += 64) assert.equal((await upload(env, ada, ids.slice(at, at + 64))).status, 200);
  const before = { ...env.BLOBS.ops };
  const absent = cid();
  const answer = await commit(env, ada, [
    { id: hex(16), baseRev: 0, size: 6400, chunks: ids, meta: "AAAA" },
    { id: hex(16), baseRev: 0, size: 10, chunks: [ids[0], absent], meta: "AAAA" },
  ]);
  assert.equal(answer.status, 200);
  assert.equal(answer.data.results[0].ok, true);
  assert.deepEqual(answer.data.results[1].missing, [absent]);
  assert.equal(env.BLOBS.ops.b - before.b, 0, "no HEAD");
  assert.equal(env.BLOBS.ops.a - before.a, 1, "one page of the listing");
  // A small commit still asks about its few chunks one by one.
  const few = Array.from({ length: 3 }, cid);
  await upload(env, ada, few);
  const mark = { ...env.BLOBS.ops };
  assert.equal((await commit(env, ada, [{ id: hex(16), baseRev: 0, size: 30, chunks: few, meta: "AAAA" }])).data.results[0].ok, true);
  assert.deepEqual({ a: env.BLOBS.ops.a - mark.a, b: env.BLOBS.ops.b - mark.b }, { a: 0, b: 3 });
});

test("I2: R2 reads are counted per account and day; past the bound a request costs no R2 call", async () => {
  const env = fakeEnv({ OH_SYNC_READS_PER_DAY: "95" });
  const [ada] = await people(env, 1);
  const ids = Array.from({ length: 30 }, cid);
  assert.equal((await upload(env, ada, ids)).status, 200); // 30 HEADs
  const get = () => call(env, "POST", "/v1/sync/chunks/get", { token: ada.token, body: { ids } });
  assert.equal((await get()).status, 200); // 60
  assert.equal((await get()).status, 200); // 90
  assert.equal(usage(env, ada).reads, 90);
  const before = { ...env.BLOBS.ops };
  const over = await get();
  assert.equal(over.status, 429);
  assert.equal(over.data.error, "sync-daily-limit");
  // Made-up chunk ids in a commit and another upload: refused the same way, with no R2 call.
  assert.equal((await commit(env, ada, [{ id: hex(16), baseRev: 0, size: 1, chunks: Array.from({ length: 10 }, cid), meta: "" }])).status, 429);
  assert.equal((await upload(env, ada, Array.from({ length: 20 }, cid))).status, 429);
  assert.deepEqual(env.BLOBS.ops, before, "R2 was not asked");
  // The next UTC day starts a new count.
  env.DB.sqlite.prepare("UPDATE sync_users SET put_day = '2000-01-01'").run();
  assert.equal((await get()).status, 200);
  assert.equal(usage(env, ada).reads, 30);
});

// --- I3 -----------------------------------------------------------------------------------

test("I3: eight accounts uploading all they may do not stop anyone else's sync", async () => {
  const env = fakeEnv({ OH_SYNC_PUTS_PER_DAY: "128", OH_SYNC_PUTS_PER_DAY_TOTAL: "4000" });
  const accounts = await people(env, 9);
  for (const [index, account] of accounts.slice(0, 8).entries()) {
    let last = null;
    for (let request = 0; request < 6; request += 1) {
      last = await upload(env, account, Array.from({ length: 64 }, cid), { address: `198.51.100.${index + 1}`, size: 1 });
      if (last.status !== 200) break;
    }
    assert.equal(last.status, 429, "each is stopped at its own share");
    assert.equal(last.data.error, "sync-daily-limit");
    assert.ok(usage(env, account).puts <= 128);
  }
  const honest = await upload(env, accounts[8], Array.from({ length: 64 }, cid), { address: "192.0.2.77", size: 1000 });
  assert.equal(honest.status, 200);
  assert.equal(honest.data.stored, 64);
});

test("I3: accounts behind one address share that address's day", async () => {
  const env = fakeEnv({ OH_SYNC_PUTS_PER_DAY: "128", OH_SYNC_PUTS_PER_DAY_TOTAL: "4000" });
  const accounts = await people(env, 5);
  let stored = 0;
  let refused = null;
  for (const account of accounts.slice(0, 4)) {
    for (let request = 0; request < 2 && !refused; request += 1) {
      const answer = await upload(env, account, Array.from({ length: 64 }, cid), { address: "198.51.100.20" });
      if (answer.status === 200) stored += answer.data.stored;
      else refused = answer;
    }
  }
  assert.equal(stored, 128 * ADDRESS_SHARE, "the address's share, whatever the number of accounts");
  assert.equal(refused.status, 429);
  assert.equal(refused.data.error, "sync-daily-limit-network");
  // The same accounts' own shares are untouched elsewhere, and so is everyone else.
  assert.equal((await upload(env, accounts[3], Array.from({ length: 64 }, cid), { address: "192.0.2.5" })).status, 200);
  assert.equal((await upload(env, accounts[4], Array.from({ length: 64 }, cid), { address: "192.0.2.6" })).status, 200);
  // What the address is counted under names nobody.
  const scopes = env.DB.sqlite.prepare("SELECT scope FROM cloud_spend").all().map((row) => row.scope);
  assert.ok(scopes.every((scope) => !scope.includes("198.51.100") && !scope.includes("192.0.2")));
});

test("I3: past half of the day's total, each account keeps a fifth of its share, so the rest goes round", async () => {
  const env = fakeEnv({ OH_SYNC_PUTS_PER_DAY: "320", OH_SYNC_PUTS_PER_DAY_TOTAL: "1280" });
  const accounts = await people(env, 12);
  // Two heavy accounts take their whole share each: half of the total.
  for (const [index, account] of accounts.slice(0, 2).entries()) {
    for (let request = 0; request < 5; request += 1) assert.equal((await upload(env, account, Array.from({ length: 64 }, cid), { address: `198.51.100.${index + 1}` })).status, 200);
  }
  // A third heavy one is now held to a fifth of a share.
  const third = accounts[2];
  assert.equal((await upload(env, third, Array.from({ length: 64 }, cid), { address: "198.51.100.3" })).status, 200);
  const held = await upload(env, third, Array.from({ length: 64 }, cid), { address: "198.51.100.3" });
  assert.equal(held.status, 429);
  assert.equal(usage(env, third).puts, 320 * RESERVE_SHARE);
  // And the remaining half serves many ordinary days, not two more heavy ones.
  let served = 0;
  for (const [index, account] of accounts.slice(3).entries()) {
    const answer = await upload(env, account, Array.from({ length: 64 }, cid), { address: `192.0.2.${index + 1}` });
    if (answer.status === 200) served += 1;
  }
  assert.equal(served, 9);
  // The total, once reached, says so, and nothing is written to R2 for it.
  const late = await makeAccount(env, { email: "late@example.test", name: "Late comer", fill: 40 });
  const before = env.BLOBS.ops.a;
  const full = await upload(env, late, Array.from({ length: 64 }, cid), { address: "192.0.2.200" });
  assert.equal(full.status, 503);
  assert.equal(full.data.error, "sync-busy");
  assert.equal(env.BLOBS.ops.a, before);
});

test("I3: an upload the account already holds is neither stored nor counted twice", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const ids = Array.from({ length: 10 }, cid);
  assert.equal((await upload(env, ada, ids)).data.stored, 10);
  const again = await upload(env, ada, ids);
  assert.equal(again.status, 200);
  assert.equal(again.data.stored, 0);
  const row = usage(env, ada);
  assert.equal(row.puts, 10);
  assert.equal(row.used_bytes, 100);
  assert.equal(row.chunks, 10);
  assert.equal(env.DB.sqlite.prepare("SELECT puts FROM cloud_spend WHERE scope = 'all'").get().puts, 10);
});

test("N5: the cron forgets the counts of days gone by", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  await upload(env, ada, [cid()]);
  assert.ok(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM cloud_spend").get().n >= 2);
  await runScheduled(env, { at: Date.now() + 4 * 86_400_000 });
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM cloud_spend").get().n, 0);
});
