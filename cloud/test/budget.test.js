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
import { MAX_COMMIT_ITEMS, MAX_COMMIT_PACKS, MAX_GET_PACKS, MAX_ITEM_PACKS, MAX_PACK_CHUNKS } from "../src/sync.js";
import { fakeEnv } from "./fakeCloud.js";
import { call, commitWithPack, itemAt, makeAccount, packSize, putPack } from "./helpers.js";

const hex = (bytes) => randomBytes(bytes).toString("hex");
// A chunk id, or a pack id (both are 24 letters).
const cid = () => randomBytes(18).toString("base64url");
const from = (address) => ({ "CF-Connecting-IP": address });
// One pack of `chunks` chunks, under a new id (or `pack`).
const upload = (env, account, { address = "203.0.113.9", size = 10, chunks = 1, pack = cid() } = {}) =>
  putPack(env, account.token, pack, Array.from({ length: chunks }, cid), { size, headers: from(address) });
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
// A pack the account holds, and an item made of one chunk of it.
const heldPack = async (env, account) => {
  const pack = cid();
  const chunk = cid();
  assert.equal((await putPack(env, account.token, pack, [chunk])).status, 200);
  return { pack, chunk, item: (extra = {}) => itemAt(hex(16), 0, [chunk], pack, extra) };
};

// --- I1 -----------------------------------------------------------------------------------

test("I1: an item that is not deleted and has no chunks is refused: no upload, no row", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const items = Array.from({ length: 20 }, () => ({ id: hex(16), baseRev: 0, size: 0, chunks: [], packs: [], counts: [], at: [], meta: "A".repeat(1000) }));
  const answer = await commit(env, ada, items);
  assert.equal(answer.status, 400);
  assert.equal(answer.data.error, "bad-item");
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_items").get().n, 0);
});

test("I1: what an account's items take in the database is counted, and bounded", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const held = await heldPack(env, ada);
  const meta = "A".repeat(100_000);
  let written = 0;
  let refused = null;
  // Every item points at the one pack the account holds: only the index grows.
  for (let round = 0; round < 6 && !refused; round += 1) {
    const answer = await commit(env, ada, Array.from({ length: 4 }, () => held.item({ meta })));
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
  const held = await heldPack(env, ada);
  const batch = () => Array.from({ length: 20 }, () => held.item());
  for (let round = 0; round < 4; round += 1) assert.equal((await commit(env, ada, batch())).status, 200);
  const writes = env.DB.writes;
  const over = await commit(env, ada, batch());
  assert.equal(over.status, 429);
  assert.equal(over.data.error, "sync-daily-limit");
  assert.equal(env.DB.writes, writes, "a refused commit writes no row");
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_items").get().n, 80);
  // Another account, from another address, is not affected.
  assert.equal((await upload(env, bo, { address: "198.51.100.4" })).status, 200);
});

test("I1: deleted rows older than ninety days are removed by the cron, and the space they took is given back", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const held = await heldPack(env, ada);
  const made = await commit(env, ada, [held.item(), held.item()]);
  const ids = made.data.results.map((result) => result.id);
  await commit(env, ada, [{ id: ids[0], baseRev: made.data.results[0].rev, deleted: true }]);
  // The daily step runs in the cron's 03:00 UTC run.
  const three = new Date().setUTCHours(3, 0, 0, 0);
  await runScheduled(env, { at: three + 30 * 86_400_000 });
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_items").get().n, 2, "a recent deletion is still told to the other devices");
  await runScheduled(env, { at: three + 92 * 86_400_000 });
  assert.deepEqual(env.DB.sqlite.prepare("SELECT item_id FROM sync_items").all().map((row) => row.item_id), [ids[1]]);
  const live = env.DB.sqlite.prepare("SELECT 200 + LENGTH(chunks) + LENGTH(packs) + LENGTH(places) + LENGTH(meta) AS n FROM sync_items").get().n;
  assert.equal(usage(env, ada).index_bytes, live);
});

// --- I2 -----------------------------------------------------------------------------------

test("I2: a commit naming more new packs than one commit may is refused before any R2 call", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const before = { ...env.BLOBS.ops };
  const writes = env.DB.writes;
  const spread = (packs) => {
    const ids = Array.from({ length: packs }, cid);
    return { id: hex(16), baseRev: 0, size: 1, chunks: ids.map(cid), packs: ids, counts: ids.map(() => 1), at: ids.map((_, index) => index), meta: "" };
  };
  const answer = await commit(env, ada, Array.from({ length: 3 }, () => spread(Math.ceil((MAX_COMMIT_PACKS + 1) / 3))));
  assert.equal(answer.status, 413);
  assert.equal(answer.data.error, "commit-too-large");
  assert.deepEqual(env.BLOBS.ops, before, "R2 was not asked");
  assert.equal(env.DB.writes, writes);
  // One item spread over more packs than an item may be is no item at all.
  assert.equal((await commit(env, ada, [spread(MAX_ITEM_PACKS + 1)])).status, 400);
  // Nor is a pack of more chunks than a pack may hold.
  assert.equal((await upload(env, ada, { chunks: MAX_PACK_CHUNKS + 1, size: 1 })).status, 413);
  assert.deepEqual(env.BLOBS.ops, before);
});

test("I2: a commit asks R2 once for each pack it adds, however many chunks they hold", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const pack = cid();
  const chunks = Array.from({ length: 640 }, cid);
  assert.equal((await putPack(env, ada.token, pack, chunks)).status, 200);
  const before = { ...env.BLOBS.ops };
  const answer = await commit(env, ada, [itemAt(hex(16), 0, chunks, pack), itemAt(hex(16), 0, chunks.slice(0, 3), pack, { count: 640 })]);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.data.results.map((result) => result.ok), [true, true]);
  assert.deepEqual({ a: env.BLOBS.ops.a - before.a, b: env.BLOBS.ops.b - before.b }, { a: 0, b: 1 }, "one HEAD, no listing");
  // An item that only moves between chunks of packs it already points at asks R2 nothing.
  const row = env.DB.sqlite.prepare("SELECT item_id, rev FROM sync_items LIMIT 1").get();
  const mark = { ...env.BLOBS.ops };
  assert.equal((await commit(env, ada, [itemAt(row.item_id, row.rev, chunks.slice(5, 9), pack, { count: 640 })])).data.results[0].ok, true);
  assert.deepEqual(env.BLOBS.ops, mark);
});

test("I2: R2 reads are counted per account and day; past the bound a request costs no R2 call", async () => {
  const env = fakeEnv({ OH_SYNC_READS_PER_DAY: "12" });
  const [ada] = await people(env, 1);
  const ids = Array.from({ length: MAX_GET_PACKS }, cid);
  for (const pack of ids) assert.equal((await upload(env, ada, { pack })).status, 200); // a HEAD each: 4
  const get = () => call(env, "POST", "/v1/sync/packs/get", { token: ada.token, body: { ids } });
  assert.equal((await get()).status, 200); // 8
  assert.equal((await get()).status, 200); // 12
  assert.equal(usage(env, ada).reads, 12);
  const before = { ...env.BLOBS.ops };
  const over = await get();
  assert.equal(over.status, 429);
  assert.equal(over.data.error, "sync-daily-limit");
  // A made-up pack in a commit and another upload: refused the same way, with no R2 call.
  assert.equal((await commit(env, ada, [itemAt(hex(16), 0, [cid()], cid())])).status, 429);
  assert.equal((await upload(env, ada)).status, 429);
  assert.deepEqual(env.BLOBS.ops, before, "R2 was not asked");
  // The next UTC day starts a new count.
  env.DB.sqlite.prepare("UPDATE sync_users SET put_day = '2000-01-01'").run();
  assert.equal((await get()).status, 200);
  assert.equal(usage(env, ada).reads, 4);
});

// --- I3 -----------------------------------------------------------------------------------

test("I3: eight accounts uploading all they may do not stop anyone else's sync", async () => {
  const env = fakeEnv({ OH_SYNC_PUTS_PER_DAY: "8", OH_SYNC_PUTS_PER_DAY_TOTAL: "400" });
  const accounts = await people(env, 9);
  for (const [index, account] of accounts.slice(0, 8).entries()) {
    let last = null;
    for (let request = 0; request < 12; request += 1) {
      last = await upload(env, account, { address: `198.51.100.${index + 1}`, size: 1 });
      if (last.status !== 200) break;
    }
    assert.equal(last.status, 429, "each is stopped at its own share");
    assert.equal(last.data.error, "sync-daily-limit");
    assert.equal(usage(env, account).puts, 8);
  }
  const honest = await upload(env, accounts[8], { address: "192.0.2.77", size: 1000, chunks: 64 });
  assert.equal(honest.status, 200);
  assert.equal(honest.data.stored, 1);
});

test("I3: accounts behind one address share that address's day", async () => {
  const env = fakeEnv({ OH_SYNC_PUTS_PER_DAY: "8", OH_SYNC_PUTS_PER_DAY_TOTAL: "400" });
  const accounts = await people(env, 5);
  let stored = 0;
  let refused = null;
  for (const account of accounts.slice(0, 4)) {
    for (let request = 0; request < 8 && !refused; request += 1) {
      const answer = await upload(env, account, { address: "198.51.100.20" });
      if (answer.status === 200) stored += answer.data.stored;
      else refused = answer;
    }
  }
  assert.equal(stored, 8 * ADDRESS_SHARE, "the address's share, whatever the number of accounts");
  assert.equal(refused.status, 429);
  assert.equal(refused.data.error, "sync-daily-limit-network");
  // The same accounts' own shares are untouched elsewhere, and so is everyone else.
  assert.equal((await upload(env, accounts[3], { address: "192.0.2.5" })).status, 200);
  assert.equal((await upload(env, accounts[4], { address: "192.0.2.6" })).status, 200);
  // What the address is counted under names nobody.
  const scopes = env.DB.sqlite.prepare("SELECT scope FROM cloud_spend").all().map((row) => row.scope);
  assert.ok(scopes.every((scope) => !scope.includes("198.51.100") && !scope.includes("192.0.2")));
});

test("I3: past half of the day's total, each account keeps a fifth of its share, so the rest goes round", async () => {
  const env = fakeEnv({ OH_SYNC_PUTS_PER_DAY: "40", OH_SYNC_PUTS_PER_DAY_TOTAL: "160" });
  const accounts = await people(env, 12);
  // Two heavy accounts take their whole share each: half of the total.
  for (const [index, account] of accounts.slice(0, 2).entries()) {
    for (let request = 0; request < 40; request += 1) assert.equal((await upload(env, account, { address: `198.51.100.${index + 1}` })).status, 200);
  }
  // A third heavy one is now held to a fifth of a share.
  const third = accounts[2];
  let last = null;
  for (let request = 0; request < 40; request += 1) {
    last = await upload(env, third, { address: "198.51.100.3" });
    if (last.status !== 200) break;
  }
  assert.equal(last.status, 429);
  assert.equal(usage(env, third).puts, 40 * RESERVE_SHARE);
  // And the remaining half serves many ordinary days, not two more heavy ones.
  let served = 0;
  for (const [index, account] of accounts.slice(3).entries()) {
    for (let request = 0; request < 8; request += 1) {
      const answer = await upload(env, account, { address: `192.0.2.${index + 1}` });
      if (answer.status === 200) served += 1;
    }
  }
  assert.equal(served, 9 * 8, "nine more accounts, each a fifth of a share");
  // The total, once reached, says so, and nothing is written to R2 for it.
  const late = await makeAccount(env, { email: "late@example.test", name: "Late comer", fill: 40 });
  const before = env.BLOBS.ops.a;
  const full = await upload(env, late, { address: "192.0.2.200" });
  assert.equal(full.status, 503);
  assert.equal(full.data.error, "sync-busy");
  assert.equal(env.BLOBS.ops.a, before);
});

test("I3: an upload the account already holds is neither stored nor counted twice", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  const pack = cid();
  const chunks = Array.from({ length: 10 }, cid);
  assert.equal((await putPack(env, ada.token, pack, chunks)).data.stored, 1);
  const again = await putPack(env, ada.token, pack, chunks);
  assert.equal(again.status, 200);
  assert.equal(again.data.stored, 0);
  const row = usage(env, ada);
  assert.equal(row.puts, 1);
  assert.equal(row.used_bytes, packSize(10));
  assert.equal(row.chunks, 1);
  const all = env.DB.sqlite.prepare("SELECT puts, bytes FROM cloud_spend WHERE scope = 'all'").get();
  assert.deepEqual({ ...all }, { puts: 1, bytes: packSize(10) });
});

test("N5: the cron forgets the counts of days gone by", async () => {
  const env = fakeEnv();
  const [ada] = await people(env, 1);
  await upload(env, ada);
  assert.ok(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM cloud_spend").get().n >= 2);
  const today = new Date().toISOString().slice(0, 10);
  await runScheduled(env, { at: Date.now() + 4 * 86_400_000 });
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM cloud_spend WHERE day = ?").get(today).n, 0);
});

// --- The free plan's 50 database queries a request, and a run of the cron ----------------------

test("no request of the sync store, at its largest, makes more than 50 database queries", async () => {
  const env = fakeEnv({ OH_SYNC_QUOTA_MB: "50" });
  const [ada] = await people(env, 1);
  const pack = cid();
  const chunks = Array.from({ length: 64 }, cid);
  let mark = env.DB.queries;
  assert.equal((await putPack(env, ada.token, pack, chunks)).status, 200);
  assert.ok(env.DB.queries - mark <= 50, `an upload: ${env.DB.queries - mark}`);
  mark = env.DB.queries;
  assert.equal((await putPack(env, ada.token, pack, chunks)).status, 200);
  assert.ok(env.DB.queries - mark <= 50, `an upload of a pack already held: ${env.DB.queries - mark}`);
  mark = env.DB.queries;
  const most = await commit(env, ada, Array.from({ length: MAX_COMMIT_ITEMS }, (_, index) => itemAt(hex(16), 0, [chunks[index]], index % 2 ? pack : cid(), { count: 64 })));
  assert.equal(most.status, 200);
  assert.ok(most.data.results.some((result) => result.ok) && most.data.results.some((result) => result.missing));
  assert.ok(env.DB.queries - mark <= 43, `a commit of ${MAX_COMMIT_ITEMS} items, some refused: ${env.DB.queries - mark} (room is left for a spend that has to look again)`);
  // The same with its pack, every item written: the largest request there is.
  mark = env.DB.queries;
  const carried = cid();
  const fresh = Array.from({ length: MAX_COMMIT_ITEMS }, cid);
  const full = await commitWithPack(env, ada.token, fresh.map((chunk) => itemAt(hex(16), 0, [chunk], carried, { count: fresh.length })), carried, fresh);
  assert.equal(full.status, 200);
  assert.ok(full.data.results.every((result) => result.ok));
  assert.ok(env.DB.queries - mark <= 43, `a commit of ${MAX_COMMIT_ITEMS} items with its pack: ${env.DB.queries - mark}`);
  mark = env.DB.queries;
  assert.equal((await call(env, "POST", "/v1/sync/packs/get", { token: ada.token, body: { ids: [pack, carried] } })).status, 200);
  assert.ok(env.DB.queries - mark <= 50);
  // One item more than a commit may carry is refused before anything is read.
  assert.equal((await commit(env, ada, Array.from({ length: MAX_COMMIT_ITEMS + 1 }, () => itemAt(hex(16), 0, [chunks[0]], pack)))).status, 400);
});

test("a run of the cron, with far more to do than one run takes, makes at most 50 database queries, and gets through it over the runs", async () => {
  const env = fakeEnv();
  const accounts = [];
  for (let index = 0; index < 40; index += 1) accounts.push(await makeAccount(env, { email: `c${index}@example.test`, name: `Crowd ${index.toString(36).toUpperCase()}x${index}`, fill: index + 1 }));
  for (const [index, account] of accounts.entries()) {
    // Each has uploaded (a look of the cron is due), has a profile, and changes it.
    assert.equal((await upload(env, account, { address: `198.51.100.${index + 1}` })).status, 200);
    await call(env, "POST", "/v1/stats", { token: account.token, body: { turns: 1 } });
    await call(env, "POST", "/v1/stats", { token: account.token, body: { turns: 1 } });
  }
  // Twenty of them delete their accounts.
  for (const account of accounts.slice(20)) assert.equal((await call(env, "DELETE", "/v1/account", { token: account.token, body: { confirm: "delete", authKey: account.authKey } })).status, 200);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM profiles WHERE stale = 1").get().n, 20);
  const three = new Date().setUTCHours(3, 7, 0, 0) + 86_400_000;
  let mark = env.DB.queries;
  const hourly = await runScheduled(env, { at: three });
  assert.ok(env.DB.queries - mark <= 50, `the hourly run at 03:00: ${env.DB.queries - mark}`);
  assert.ok(Object.values(hourly).every((value) => !String(value).startsWith("failed")), JSON.stringify(hourly));
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM profiles WHERE stale = 1").get().n, 0, "every profile that waited is written");
  // The hourly run counted what sync stores for everyone.
  assert.equal(env.DB.sqlite.prepare("SELECT value FROM cloud_totals WHERE name = 'stored'").get().value, env.DB.sqlite.prepare("SELECT SUM(used_bytes) AS n FROM sync_users").get().n);
  mark = env.DB.queries;
  await runScheduled(env, { at: three + 20 * 60_000, light: true });
  assert.ok(env.DB.queries - mark <= 50, `a light run: ${env.DB.queries - mark}`);
  // Deleted accounts' packs: fifteen an hourly run, the rest the next.
  await runScheduled(env, { at: three + 3_600_000 });
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM purge_queue").get().n, 0);
  assert.equal([...env.BLOBS.objects.keys()].filter((key) => key.includes("/p/")).length, 20, "only the remaining accounts' packs are left");
  // Every remaining account has been looked at by now: four in each hourly run, sixteen in the light one.
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_users WHERE gc_at > 0").get().n, 20);
  // The cron's listings are counted, under their own name.
  assert.ok(env.DB.sqlite.prepare("SELECT SUM(puts) AS n FROM cloud_spend WHERE scope = 'cron'").get().n >= 40);
});
