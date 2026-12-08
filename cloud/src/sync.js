/*! Open Historia — the encrypted sync store: an index in D1, chunks in R2 © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The server cannot read anything it stores here. A device cuts each of its
// items (a game, a scenario, a Workshop project, its settings, its AI keys,
// its achievements) into content-defined chunks, compresses and seals each
// one (src/account/sync/), and names it by an HMAC the server cannot compute.
// What the server sees: opaque item ids, a revision per item, how big each
// item is, the list of chunk ids each item is made of, and sealed bytes.
//
//   GET  /v1/sync/index?since=<rev>   what changed since that revision
//   POST /v1/sync/chunks              upload chunks (a binary batch, below)
//   POST /v1/sync/chunks/get          download chunks by id (the same framing)
//   POST /v1/sync/commit              point items at new chunk lists, each
//                                     only if nobody changed it since the
//                                     revision the device last saw
//
// Cheap by design (the owner's budget is the free plan): a sync is a handful
// of requests whatever it holds; a chunk the account already has is never
// uploaded again (the device knows every id in the index); R2 has no egress
// fee; D1 holds one small row per item, written only when the item changed.
// Chunks nothing points at any more are deleted by the hourly cron, a day after
// they stop being referenced (so an upload is never collected before the
// commit that names it, and a commit never points at a collected chunk).
//
// Everything a request here costs is counted BEFORE it is made, per account,
// per network address and for everyone together, per UTC day (budget.js): R2
// writes and listings, R2 reads, and the rows written here. A request past
// a bound is refused having cost one database read. And each request does a
// bounded amount of work: at most MAX_BATCH_CHUNKS chunks an upload or a
// download, MAX_COMMIT_ITEMS items and MAX_COMMIT_CHUNKS new chunks a commit.
//
// What R2 holds is itself the record of which chunks exist: a D1 row per
// chunk would spend the far scarcer D1 writes. A commit that adds a few chunks
// asks R2 about each (a HEAD, a class B read); one that adds many lists the
// account's chunks instead (a class A operation per thousand), so no request
// makes more than a few dozen calls.
//
// Batch framing, both ways: repeated [u8 id length][id, ASCII][u32 little-endian byte count][bytes].

import { FrameError, decodeFrames as decodeWire, encodeFrames } from "../../src/account/wire.js";
import { SPEND_ROWS, refund, spend } from "./budget.js";
import { HttpError, bytes as bytesAnswer, fail, json, readJson } from "./http.js";
import { cleanDevice, nowSeconds } from "./accounts.js";

export const CHUNK_ID = /^[A-Za-z0-9_-]{24}$/;
const ITEM_ID = /^[0-9a-f]{32}$/;
const MAX_CHUNK_BYTES = 6 * 1024 * 1024;
const MAX_BATCH_CHUNKS = 64;
const MAX_BATCH_BYTES = 24 * 1024 * 1024;
// A commit: each item is a statement, and Cloudflare's free plan allows a
// Worker 50 database queries a request (D1's limits page). With the session
// check, the day's count and the commit's own, 24 items stay inside it.
export const MAX_COMMIT_ITEMS = 24;
export const MAX_COMMIT_BYTES = 1024 * 1024;
// The new chunks one commit may name, and so the chunks one item may have:
// an item must fit in a commit of its own.
export const MAX_COMMIT_CHUNKS = 2048;
const MAX_ITEM_CHUNKS = MAX_COMMIT_CHUNKS;
// A sealed description: its part list names every chunk (36 characters each).
const MAX_META = 128 * 1024;
// What a row of sync_items takes in the database besides its chunk list and
// description (ids, the device's label, the index entry).
const ROW_BYTES = 200;
// A commit asks R2 about each chunk it adds while they are few; past this
// many (or ten per page a listing would take: class B operations are ten
// times as plentiful as class A) it lists the account's chunks instead.
const MAX_COMMIT_HEADS = 100;
const LIST_PAGE = 1000;
const INDEX_PAGE = 500;
const GC_GRACE_SECONDS = 24 * 3600;
// An account is looked at by the cron at most this often: the two looks a
// chunk needs are a day apart anyway, and each look lists the account's R2.
const GC_EVERY_SECONDS = 6 * 3600;
// A deleted item's row tells the other devices it is gone. A device away
// longer than this keeps its copy (and pushes it as a new item if it changes).
const TOMBSTONE_SECONDS = 90 * 86_400;
const TOMBSTONES_A_RUN = 500;

export const chunkKey = (account, id) => `u/${account}/c/${id}`;

// The framing is the device's own (src/account/wire.js): one copy for both.
export { encodeFrames };

// A batch as the Worker reads one: framing errors answered as HTTP errors,
// and every id a chunk id.
export const decodeFrames = (buffer, { maxEntries = MAX_BATCH_CHUNKS, maxEntry = MAX_CHUNK_BYTES } = {}) => {
  let entries;
  try {
    entries = decodeWire(buffer, { maxEntries, maxEntry });
  } catch (error) {
    if (!(error instanceof FrameError)) throw error;
    if (error.code === "too-many") fail(413, "too-many", `At most ${maxEntries} chunks a request.`);
    fail(400, "bad-frame", "A chunk is too large or cut short.");
  }
  for (const { id } of entries) if (!CHUNK_ID.test(id)) fail(400, "bad-chunk-id", "A chunk id is malformed.");
  return entries;
};

const rowOut = (row) => ({
  id: row.item_id,
  rev: row.rev,
  deleted: Boolean(row.deleted),
  size: row.size,
  chunks: JSON.parse(row.chunks || "[]"),
  meta: row.meta || "",
  device: row.device || "",
  updatedAt: row.updated_at,
});

// GET /v1/sync/index?since=<rev>
// The account's revision and the rows past `since` are read in one batch,
// which D1 runs as one transaction, as a commit writes its revision and its
// rows: so the revision answered never counts a row this answer does not
// carry, and a device that stores it never skips that row.
export const syncIndex = async (request, env, config, auth, url) => {
  const since = Math.max(0, Math.trunc(Number(url.searchParams.get("since")) || 0));
  const [userAnswer, rowsAnswer] = await env.DB.batch([
    env.DB.prepare("SELECT rev, used_bytes FROM sync_users WHERE account_id = ?").bind(auth.sub),
    env.DB.prepare("SELECT * FROM sync_items WHERE account_id = ? AND rev > ? ORDER BY rev LIMIT ?").bind(auth.sub, since, INDEX_PAGE + 1),
  ]);
  const user = userAnswer?.results?.[0] ?? { rev: 0, used_bytes: 0 };
  const rows = rowsAnswer?.results || [];
  const more = rows.length > INDEX_PAGE;
  const items = rows.slice(0, INDEX_PAGE).map(rowOut);
  return json({
    rev: more ? items.at(-1).rev : Math.max(since, Number(user.rev || 0)),
    more,
    used: Number(user.used_bytes || 0),
    quota: config.syncQuotaBytes,
    maxItem: config.syncMaxItemBytes,
    // What one commit may carry: the device cuts its commits to fit.
    commit: { items: MAX_COMMIT_ITEMS, chunks: MAX_COMMIT_CHUNKS, bytes: MAX_COMMIT_BYTES },
    items,
  });
};

// Which of `ids` R2 holds for the account: a HEAD each, all at once. The
// caller has paid for them (budget.js) and keeps `ids` few.
const heldByHead = async (env, account, ids) => {
  const found = await Promise.all(ids.map(async (id) => ((await env.BLOBS.head(chunkKey(account, id))) ? id : null)));
  return new Set(found.filter(Boolean));
};

// The same from a listing of the account's chunks, for many ids: at most
// `pages` pages (the caller has paid for them), stopping once all are found.
const heldByListing = async (env, account, ids, pages) => {
  const wanted = new Set(ids);
  const found = new Set();
  let cursor;
  for (let page = 0; page < pages && found.size < wanted.size; page += 1) {
    const listed = await env.BLOBS.list({ prefix: `u/${account}/c/`, cursor, limit: LIST_PAGE });
    for (const object of listed.objects || []) {
      const id = object.key.slice(object.key.lastIndexOf("/") + 1);
      if (wanted.has(id)) found.add(id);
    }
    if (!listed.truncated) break;
    cursor = listed.cursor;
  }
  return found;
};

const pagesFor = (chunks) => Math.max(1, Math.ceil(Number(chunks || 0) / LIST_PAGE));

// A JSON list of ids, read from a column that may be empty or damaged.
const idsIn = (text) => {
  try {
    const value = JSON.parse(text || "[]");
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
};

// POST /v1/sync/chunks: stores each chunk the account does not hold yet.
//   - The day's writes and reads are spent first (budget.js), for the account,
//     its address and everyone: 429 "sync-daily-limit" (the account's day),
//     429 "sync-daily-limit-network" (the address's), 503 "sync-busy"
//     (everyone's). Nothing has been asked of R2 by then.
//   - A chunk R2 already holds for the account is skipped: neither written
//     again nor counted again (what was spent for it is given back).
//   - The space is RESERVED in a conditional update before anything is
//     written, so uploads sent together cannot pass the quota between them;
//     413 "quota" says the numbers.
// Three D1 rows written per upload, however many chunks it carries (three
// more when the account already held some of them).
export const uploadChunks = async (request, env, config, auth) => {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BATCH_BYTES) fail(413, "too-large", "Upload in smaller batches.");
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > MAX_BATCH_BYTES) fail(413, "too-large", "Upload in smaller batches.");
  const entries = [...new Map(decodeFrames(body).map((entry) => [entry.id, entry])).values()];
  const db = env.DB;
  const ids = entries.map((entry) => entry.id);
  const sizes = new Map(entries.map((entry) => [entry.id, entry.bytes.byteLength]));
  const sum = (list) => list.reduce((total, id) => total + sizes.get(id), 0);
  // A chunk the cron's last look deleted, uploaded again, is a chunk again.
  const cost = { puts: entries.length, reads: entries.length, rows: SPEND_ROWS, gcDue: true, undoom: JSON.stringify(ids) };
  // The space is taken with the day's count, as if every chunk were new. An
  // account too full for that may still hold some of these chunks already (an
  // upload sent again): then the space is taken after R2 has said which.
  let receipt;
  let spaceTaken = true;
  try {
    receipt = await spend(env, config, request, auth.sub, { ...cost, bytes: sum(ids), chunks: entries.length });
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 413) throw error;
    spaceTaken = false;
    receipt = await spend(env, config, request, auth.sub, { ...cost, rows: SPEND_ROWS + 1 });
  }
  const held = await heldByHead(env, auth.sub, ids);
  const fresh = entries.filter((entry) => !held.has(entry.id));
  const incoming = sum(fresh.map((entry) => entry.id));
  let used = receipt.used;
  if (spaceTaken) {
    if (held.size) await refund(env, receipt, { puts: held.size, bytes: sum([...held]), chunks: held.size });
    used -= sum([...held]);
  } else {
    if (held.size) await refund(env, receipt, { puts: held.size });
    const reserved = fresh.length ? await db.prepare(
      `UPDATE sync_users SET used_bytes = used_bytes + ?1, chunks = chunks + ?2
       WHERE account_id = ?3 AND used_bytes + ?1 <= ?4 AND chunks + ?2 <= ?5 RETURNING used_bytes`,
    ).bind(incoming, fresh.length, auth.sub, config.syncQuotaBytes, config.syncMaxChunks).first() : { used_bytes: used };
    if (!reserved) {
      await refund(env, receipt, { puts: fresh.length });
      const now = await db.prepare("SELECT used_bytes FROM sync_users WHERE account_id = ?").bind(auth.sub).first();
      const full = Number(now?.used_bytes || 0);
      if (full + incoming > config.syncQuotaBytes) {
        fail(413, "quota", "Your synced things have reached the space your account has.", { used: full, quota: config.syncQuotaBytes });
      }
      fail(413, "too-many-items", "Your account holds as many synced things as it can. Delete some old games or scenarios, then sync again.");
    }
    used = Number(reserved.used_bytes);
  }
  if (!fresh.length) return json({ stored: 0, used, quota: config.syncQuotaBytes });
  try {
    await Promise.all(fresh.map((entry) => env.BLOBS.put(chunkKey(auth.sub, entry.id), entry.bytes)));
  } catch (error) {
    await refund(env, receipt, { puts: fresh.length, bytes: incoming, chunks: fresh.length }).catch(() => {});
    throw error;
  }
  return json({ stored: fresh.length, used, quota: config.syncQuotaBytes });
};

// POST /v1/sync/chunks/get { ids } → the chunks found, framed; a missing one is left out.
// Each is an R2 read, counted like every other (budget.js).
export const downloadChunks = async (request, env, config, auth) => {
  const body = await readJson(request, 16 * 1024);
  const ids = Array.isArray(body.ids) ? body.ids : [];
  if (!ids.length || ids.length > MAX_BATCH_CHUNKS || !ids.every((id) => typeof id === "string" && CHUNK_ID.test(id))) {
    fail(400, "bad-ids", `Ask for 1 to ${MAX_BATCH_CHUNKS} chunk ids.`);
  }
  const wanted = [...new Set(ids)];
  await spend(env, config, request, auth.sub, { reads: wanted.length, rows: SPEND_ROWS });
  const found = await Promise.all(wanted.map(async (id) => {
    const object = await env.BLOBS.get(chunkKey(auth.sub, id));
    return object ? { id, bytes: new Uint8Array(await object.arrayBuffer()) } : null;
  }));
  return bytesAnswer(encodeFrames(found.filter(Boolean)));
};

const checkItem = (item, config) => {
  if (!item || typeof item !== "object" || !ITEM_ID.test(String(item.id))) fail(400, "bad-item", "An item id is malformed.");
  const baseRev = Number(item.baseRev);
  if (!Number.isInteger(baseRev) || baseRev < 0) fail(400, "bad-item", "baseRev is a whole number.");
  const deleted = item.deleted === true;
  const chunks = deleted ? [] : item.chunks;
  if (!Array.isArray(chunks) || chunks.length > MAX_ITEM_CHUNKS || !chunks.every((id) => typeof id === "string" && CHUNK_ID.test(id))) {
    fail(400, "bad-item", "An item's chunk list is malformed.");
  }
  // Nothing real is empty: an item with no chunks would be a row that cost
  // no upload at all.
  if (!deleted && !chunks.length) fail(400, "bad-item", "An item has no chunks.");
  const size = deleted ? 0 : Number(item.size);
  if (!Number.isInteger(size) || size < 0) fail(400, "bad-item", "An item's size is a whole number.");
  if (size > config.syncMaxItemBytes) {
    fail(413, "item-too-large", "One of your things is larger than one item may be.", { item: item.id, size, maxItem: config.syncMaxItemBytes });
  }
  const meta = deleted ? "" : String(item.meta ?? "");
  if (meta.length > MAX_META || !/^[A-Za-z0-9_-]*$/.test(meta)) fail(400, "bad-item", "An item's description is malformed.");
  const unique = [...new Set(chunks)];
  return { id: item.id, baseRev, deleted, chunks: unique, chunksText: JSON.stringify(unique), size, meta };
};

// What a row takes in the database: the bound on an account's index counts this.
const rowBytes = (chunksLength, metaLength) => ROW_BYTES + chunksLength + metaLength;

// POST /v1/sync/commit { device, items: [{ id, baseRev, deleted?, size, chunks, meta }] }
// Each item is written only if
//   - its revision is still baseRev (0: it must not exist yet); otherwise it
//     is a conflict, answered with the current row, and the device keeps
//     both copies (src/account/sync/engine.js). A device whose earlier commit
//     was applied but never answered finds its own chunk list in that row;
//   - and every chunk it adds to the item is in R2, and was not just deleted
//     by the cron (gc_doomed); otherwise it is answered
//     { id, missing: [chunk ids] }, and the device uploads them and commits
//     again. Nothing points at a chunk the cron has collected.
// Bounded, and paid for before anything is asked of R2 (budget.js): at most
// MAX_COMMIT_ITEMS items and MAX_COMMIT_CHUNKS new chunks; the rows it writes
// and the R2 calls that check its chunks count against the day; and what the
// rows take in the database (chunk lists and descriptions) counts against
// the account's index space (413 "too-many-items").
// The revision's bump (which also takes the added chunks off the cron's
// candidates) and the rows are one batch, which D1 runs as one transaction:
// a pull sees all of a commit or none of it, and revisions are written in
// the order they were given.
export const commitItems = async (request, env, config, auth) => {
  const body = await readJson(request, MAX_COMMIT_BYTES);
  const list = Array.isArray(body.items) ? body.items : [];
  if (!list.length || list.length > MAX_COMMIT_ITEMS) fail(400, "bad-commit", `Commit 1 to ${MAX_COMMIT_ITEMS} items.`);
  const items = list.map((item) => checkItem(item, config));
  if (new Set(items.map((item) => item.id)).size !== items.length) fail(400, "bad-commit", "An item appears twice.");
  const device = cleanDevice(body.device, "");
  const db = env.DB;
  const ids = JSON.stringify(items.map((item) => item.id));
  // The chunks each item ADDS (those its current row does not point at yet):
  // only those need checking.
  const { results: before } = await db.prepare(
    "SELECT item_id, deleted, chunks, LENGTH(COALESCE(meta, '')) AS meta_bytes FROM sync_items WHERE account_id = ? AND item_id IN (SELECT value FROM json_each(?))",
  ).bind(auth.sub, ids).all();
  const rows = new Map((before || []).map((row) => [row.item_id, row]));
  const had = new Map((before || []).map((row) => [row.item_id, new Set(row.deleted ? [] : idsIn(row.chunks))]));
  const added = new Map(items.map((item) => [item.id, item.chunks.filter((id) => !had.get(item.id)?.has(id))]));
  const adding = [...new Set([...added.values()].flat())];
  if (adding.length > MAX_COMMIT_CHUNKS) fail(413, "commit-too-large", "That is too much to save in one step. Update the game, then sync again.");
  // What each item's row would take, less what it takes now.
  const growth = new Map(items.map((item) => {
    const row = rows.get(item.id);
    return [item.id, rowBytes(item.chunksText.length, item.meta.length) - (row ? rowBytes(String(row.chunks || "").length, Number(row.meta_bytes || 0)) : 0)];
  }));
  const growing = [...growth.values()].reduce((sum, bytes) => sum + bytes, 0);
  let listing = 0;
  const receipt = await spend(env, config, request, auth.sub, (user) => {
    const pages = pagesFor(user.chunks);
    listing = adding.length > Math.min(MAX_COMMIT_HEADS, pages * 10) ? pages : 0;
    return {
      rows: SPEND_ROWS + 1 + 2 * items.length,
      reads: listing ? 0 : adding.length,
      puts: listing,
      index: growing,
    };
  });
  const present = !adding.length ? new Set() : listing ? await heldByListing(env, auth.sub, adding, listing) : await heldByHead(env, auth.sub, adding);
  const results = new Array(items.length);
  const writing = [];
  for (const [index, item] of items.entries()) {
    const absent = added.get(item.id).filter((id) => !present.has(id));
    if (absent.length) results[index] = { id: item.id, missing: absent };
    else writing.push(index);
  }
  let top = 0;
  if (writing.length) {
    const count = writing.length;
    const now = nowSeconds();
    // Chunks may be left unreferenced by a replacement or a deletion: the cron looks.
    const replacing = writing.some((index) => items[index].baseRev > 0 || items[index].deleted);
    const addedAll = JSON.stringify([...new Set(writing.flatMap((index) => added.get(items[index].id)))]);
    const statements = [
      db.prepare(
        `UPDATE sync_users SET rev = rev + ?1, gc_due = CASE WHEN ?2 THEN 1 ELSE gc_due END,
           gc_candidates = CASE WHEN gc_candidates IS NULL THEN NULL
             ELSE (SELECT json_group_object(key, value) FROM json_each(gc_candidates) WHERE key NOT IN (SELECT value FROM json_each(?4))) END
         WHERE account_id = ?3 RETURNING rev`,
      ).bind(count, replacing ? 1 : 0, auth.sub, addedAll),
    ];
    for (const [position, index] of writing.entries()) {
      const item = items[index];
      // ?1 account, ?2 the chunks it adds: written only if none was just collected.
      const fresh = "NOT EXISTS (SELECT 1 FROM json_each(?2) j WHERE j.value IN (SELECT value FROM json_each(COALESCE((SELECT gc_doomed FROM sync_users WHERE account_id = ?1), '[]'))))";
      const rev = "(SELECT rev FROM sync_users WHERE account_id = ?1) - ?4";
      const values = [auth.sub, JSON.stringify(added.get(item.id)), item.id, count - 1 - position, item.deleted ? 1 : 0, item.size, item.chunksText, item.meta, device, now];
      if (item.baseRev === 0) {
        // baseRev 0: the item must not exist yet, not even as a deletion.
        statements.push(db.prepare(
          `INSERT INTO sync_items (account_id, item_id, rev, deleted, size, chunks, meta, device, updated_at)
           SELECT ?1, ?3, ${rev}, ?5, ?6, ?7, ?8, ?9, ?10 WHERE ${fresh}
           ON CONFLICT(account_id, item_id) DO NOTHING`,
        ).bind(...values));
      } else {
        statements.push(db.prepare(
          `UPDATE sync_items SET rev = ${rev}, deleted = ?5, size = ?6, chunks = ?7, meta = ?8, device = ?9, updated_at = ?10
           WHERE account_id = ?1 AND item_id = ?3 AND rev = ?11 AND ${fresh}`,
        ).bind(...values, item.baseRev));
      }
    }
    // The rows as they stand once written, and what the cron just collected:
    // what a refused item is answered with.
    statements.push(db.prepare("SELECT * FROM sync_items WHERE account_id = ? AND item_id IN (SELECT value FROM json_each(?))").bind(auth.sub, ids));
    statements.push(db.prepare("SELECT gc_doomed FROM sync_users WHERE account_id = ?").bind(auth.sub));
    const outcomes = await db.batch(statements);
    top = Number(outcomes[0]?.results?.[0]?.rev ?? 0);
    const current = new Map((outcomes.at(-2)?.results || []).map((row) => [row.item_id, row]));
    const doomed = new Set(idsIn(outcomes.at(-1)?.results?.[0]?.gc_doomed));
    for (const [position, index] of writing.entries()) {
      const item = items[index];
      if (outcomes[1 + position]?.meta?.changes) {
        results[index] = { id: item.id, ok: true, rev: top - (count - 1 - position) };
        continue;
      }
      const row = current.get(item.id) ?? null;
      const collected = added.get(item.id).filter((id) => doomed.has(id));
      const stillBase = item.baseRev === 0 ? !row : row && Number(row.rev) === item.baseRev;
      results[index] = stillBase && collected.length
        ? { id: item.id, missing: collected }
        : { id: item.id, conflict: true, current: row ? rowOut(row) : null };
    }
  }
  // The index space was spent for every item: what was not written gives its
  // part back (or takes it back, for a deletion that was refused).
  const unwritten = items.reduce((sum, item, index) => sum + (results[index]?.ok ? 0 : growth.get(item.id)), 0);
  if (unwritten) {
    await db.prepare("UPDATE sync_users SET index_bytes = MAX(0, index_bytes - ?1) WHERE account_id = ?2").bind(unwritten, receipt.account).run();
  }
  return json({ rev: top, results });
};

// --- The cron's housekeeping ------------------------------------------------------------

// Every page of a listing, to `onPage`; how many pages it took.
const listAll = async (bucket, prefix, onPage) => {
  let cursor;
  let pages = 0;
  do {
    const page = await bucket.list({ prefix, cursor, limit: LIST_PAGE });
    pages += 1;
    await onPage(page.objects || []);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return pages;
};

// The cron works inside two bounds of the free plan (index.js runScheduled):
// 50 database queries a run, so each step here is a fixed few queries or a
// capped number of accounts; and R2's listings (class A operations), of which
// the cron may use `pages.left` more today.

// What an account's rows take in the database, counted again from the rows
// (a commit keeps the count as it goes: commitItems).
const INDEX_BYTES_OF = `(SELECT COALESCE(SUM(${ROW_BYTES} + LENGTH(chunks) + LENGTH(COALESCE(meta, ''))), 0) FROM sync_items WHERE sync_items.account_id = sync_users.account_id)`;

// Rows of items deleted long ago: every device that was going to hear of the
// deletion has, and the rows would otherwise be kept (and counted) for ever.
// A bounded number each run, and the accounts' index space counted again:
// two queries, however many rows and accounts.
export const pruneTombstones = async (env, { now = nowSeconds(), rows = TOMBSTONES_A_RUN } = {}) => {
  const db = env.DB;
  const { results } = await db.prepare(
    `DELETE FROM sync_items WHERE rowid IN (SELECT rowid FROM sync_items WHERE deleted = 1 AND updated_at < ? LIMIT ?) RETURNING account_id`,
  ).bind(now - TOMBSTONE_SECONDS, rows).all();
  if (!results?.length) return 0;
  const accounts = [...new Set(results.map((row) => row.account_id))];
  await db.prepare(`UPDATE sync_users SET index_bytes = ${INDEX_BYTES_OF} WHERE account_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(accounts)).run();
  return results.length;
};

// Chunks no live item points at are collected in two looks at least a day
// apart. A look lists the account's chunks in R2 (counting its use again from
// them) and notes each unreferenced one with when it was first found so
// (gc_candidates); a chunk found so a full day earlier, and uploaded a day
// ago or more (an upload waiting for its commit is never taken), is deleted.
// The same look counts the account's chunks and its rows' space again.
// A commit takes the chunks it adds off the candidates in its own
// transaction, and the deletion is decided in one statement that keeps only
// candidates still unreferenced and still candidates at that moment; the ids
// deleted are kept (gc_doomed) until the next look, so a commit that checked
// one just before is refused (missing) rather than pointing at it. One row
// written per account looked at.
// Two queries an account looked at, and the account looked at longest ago first.
export const collectGarbage = async (env, { accounts = 4, now = nowSeconds(), pages = { left: Infinity } } = {}) => {
  const db = env.DB;
  const { results } = await db.prepare("SELECT account_id, rev, gc_candidates, chunks FROM sync_users WHERE gc_due = 1 AND gc_at <= ? ORDER BY gc_at LIMIT ?")
    .bind(now - GC_EVERY_SECONDS, accounts).all();
  let deleted = 0;
  for (const { account_id: account, rev, gc_candidates: saved, chunks } of results || []) {
    // The day's listings are spent: the rest wait for tomorrow's.
    if (pages.left < pagesFor(chunks)) break;
    const { results: live } = await db.prepare("SELECT DISTINCT j.value AS id FROM sync_items i, json_each(i.chunks) j WHERE i.account_id = ? AND i.deleted = 0")
      .bind(account).all();
    const referenced = new Set((live || []).map((row) => row.id));
    let previous = {};
    try {
      previous = JSON.parse(saved || "{}") || {};
    } catch {
      previous = {};
    }
    const candidates = {};
    const doom = [];
    const sizes = new Map();
    let used = 0;
    let held = 0;
    pages.left -= await listAll(env.BLOBS, `u/${account}/c/`, async (objects) => {
      for (const object of objects) {
        const id = object.key.slice(object.key.lastIndexOf("/") + 1);
        used += object.size;
        held += 1;
        sizes.set(id, object.size);
        if (referenced.has(id)) continue;
        const first = Number(previous[id]) || now;
        const uploaded = Math.floor(new Date(object.uploaded).getTime() / 1000);
        if (now - first >= GC_GRACE_SECONDS && now - uploaded >= GC_GRACE_SECONDS) doom.push(id);
        else candidates[id] = first;
      }
    });
    const planned = doom.reduce((sum, id) => sum + (sizes.get(id) || 0), 0);
    const answer = await db.prepare(
      `UPDATE sync_users SET
         gc_doomed = (SELECT json_group_array(d.value) FROM json_each(?2) d
           WHERE d.value IN (SELECT key FROM json_each(COALESCE(sync_users.gc_candidates, '{}')))
             AND d.value NOT IN (SELECT j.value FROM sync_items i, json_each(i.chunks) j WHERE i.account_id = ?1 AND i.deleted = 0)),
         gc_candidates = ?3, used_bytes = ?4, gc_at = ?5,
         gc_due = CASE WHEN ?6 OR rev != ?7 THEN 1 ELSE 0 END,
         chunks = ?8, index_bytes = ${INDEX_BYTES_OF}
       WHERE account_id = ?1 RETURNING gc_doomed`,
    ).bind(account, JSON.stringify(doom), JSON.stringify(candidates), Math.max(0, used - planned), now, Object.keys(candidates).length ? 1 : 0, rev, Math.max(0, held - doom.length)).first();
    const doomed = idsIn(answer?.gc_doomed).map((id) => chunkKey(account, id));
    for (let at = 0; at < doomed.length; at += 1000) await env.BLOBS.delete(doomed.slice(at, at + 1000));
    deleted += doomed.length;
  }
  return deleted;
};

// A deleted account's chunks, emptied out of R2.
// Fifteen accounts an hour: what the privacy policy's "within the hour" needs
// for all but a wave of deletions, which then takes the hours after. Two
// queries, however many accounts.
export const purgeDeleted = async (env, { accounts = 15, pages = { left: Infinity } } = {}) => {
  const { results } = await env.DB.prepare("SELECT account_id FROM purge_queue ORDER BY queued_at LIMIT ?").bind(accounts).all();
  let deleted = 0;
  const done = [];
  for (const { account_id: account } of results || []) {
    if (pages.left < 1) break;
    pages.left -= await listAll(env.BLOBS, `u/${account}/`, async (objects) => {
      if (!objects.length) return;
      await env.BLOBS.delete(objects.map((object) => object.key));
      deleted += objects.length;
    });
    done.push(account);
  }
  if (done.length) await env.DB.prepare("DELETE FROM purge_queue WHERE account_id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(done)).run();
  return deleted;
};
