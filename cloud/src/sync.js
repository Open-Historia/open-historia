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
// R2 writes are bounded per account and per day (uploadChunks): R2 bills
// writes past its free allowance. What R2 holds is itself the record of which
// chunks exist (a HEAD, a class B read, of which the free plan has ten
// million a month): a D1 row per chunk would spend the far scarcer D1 writes.
//
// Batch framing, both ways: repeated [u8 id length][id, ASCII][u32 little-endian byte count][bytes].

import { FrameError, decodeFrames as decodeWire, encodeFrames } from "../../src/account/wire.js";
import { fail, json, readJson } from "./http.js";
import { nowSeconds } from "./accounts.js";

export const CHUNK_ID = /^[A-Za-z0-9_-]{24}$/;
const ITEM_ID = /^[0-9a-f]{32}$/;
const MAX_CHUNK_BYTES = 6 * 1024 * 1024;
const MAX_BATCH_CHUNKS = 64;
const MAX_BATCH_BYTES = 24 * 1024 * 1024;
const MAX_COMMIT_ITEMS = 200;
const MAX_ITEM_CHUNKS = 20_000;
const MAX_META = 64 * 1024;
const INDEX_PAGE = 500;
const GC_GRACE_SECONDS = 24 * 3600;
// An account is looked at by the cron at most this often: the two looks a
// chunk needs are a day apart anyway, and each look lists the account's R2.
const GC_EVERY_SECONDS = 6 * 3600;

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

// The account's sync row, made at its first upload or commit, and only for an
// account that exists: a deleted account's other devices cannot bring it back
// (with its R2 objects) after the cron has purged it.
const ensureSyncUser = async (db, account) => {
  await db.prepare("INSERT OR IGNORE INTO sync_users (account_id) SELECT ?1 WHERE EXISTS (SELECT 1 FROM accounts WHERE id = ?1)").bind(account).run();
  const user = await db.prepare("SELECT rev, used_bytes FROM sync_users WHERE account_id = ?").bind(account).first();
  if (!user) fail(401, "deleted", "This account no longer exists.");
  return user;
};

const utcDay = (seconds = nowSeconds()) => new Date(seconds * 1000).toISOString().slice(0, 10);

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
    items,
  });
};

// Which of `ids` R2 holds for the account: a HEAD each, all at once.
const heldInR2 = async (env, account, ids) => {
  const found = await Promise.all([...new Set(ids)].map(async (id) => ((await env.BLOBS.head(chunkKey(account, id))) ? id : null)));
  return new Set(found.filter(Boolean));
};

// A JSON list of ids, read from a column that may be empty or damaged.
const idsIn = (text) => {
  try {
    const value = JSON.parse(text || "[]");
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
};

// Gives back what an upload reserved, when its writes to R2 failed.
const release = (db, account, day, bytes, puts) => db.batch([
  db.prepare("UPDATE sync_users SET used_bytes = MAX(0, used_bytes - ?1), puts = MAX(0, puts - ?2) WHERE account_id = ?3 AND put_day = ?4").bind(bytes, puts, account, day),
  db.prepare("UPDATE cloud_budget SET puts = MAX(0, puts - ?1) WHERE day = ?2").bind(puts, day),
]);

// POST /v1/sync/chunks: stores each chunk the account does not hold yet.
//   - A chunk R2 already holds for the account is skipped: neither written
//     again nor counted again.
//   - The space and the day's writes are RESERVED in one conditional update
//     before anything is written, so uploads sent together cannot pass the
//     quota between them; 413 "quota" says the numbers.
//   - R2 writes are bounded per account and for everyone together, per UTC
//     day (OH_SYNC_PUTS_PER_DAY, OH_SYNC_PUTS_PER_DAY_TOTAL): R2 bills writes
//     past its free allowance. 429 "sync-daily-limit", 503 "sync-busy".
// Two D1 rows written per upload, however many chunks it carries.
export const uploadChunks = async (request, env, config, auth) => {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BATCH_BYTES) fail(413, "too-large", "Upload in smaller batches.");
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > MAX_BATCH_BYTES) fail(413, "too-large", "Upload in smaller batches.");
  const entries = [...new Map(decodeFrames(body).map((entry) => [entry.id, entry])).values()];
  const db = env.DB;
  const user = await ensureSyncUser(db, auth.sub);
  const held = await heldInR2(env, auth.sub, entries.map((entry) => entry.id));
  const fresh = entries.filter((entry) => !held.has(entry.id));
  if (!fresh.length) return json({ stored: 0, used: Number(user.used_bytes || 0), quota: config.syncQuotaBytes });
  const incoming = fresh.reduce((sum, entry) => sum + entry.bytes.byteLength, 0);
  const puts = fresh.length;
  const day = utcDay();
  const budget = await db.prepare(
    `INSERT INTO cloud_budget (day, puts) VALUES (?1, ?2)
     ON CONFLICT(day) DO UPDATE SET puts = puts + excluded.puts WHERE puts + excluded.puts <= ?3 RETURNING puts`,
  ).bind(day, puts, config.syncPutsPerDayTotal).first();
  if (!budget || Number(budget.puts) > config.syncPutsPerDayTotal) {
    if (budget) await db.prepare("UPDATE cloud_budget SET puts = MAX(0, puts - ?1) WHERE day = ?2").bind(puts, day).run();
    fail(503, "sync-busy", "Sync has done all it can for today. It goes on by itself tomorrow; nothing on this device is lost.");
  }
  // A chunk the cron's last look deleted, uploaded again, is a chunk again.
  const reserved = await db.prepare(
    `UPDATE sync_users SET used_bytes = used_bytes + ?1, gc_due = 1,
       puts = CASE WHEN put_day = ?2 THEN puts + ?3 ELSE ?3 END, put_day = ?2,
       gc_doomed = CASE WHEN gc_doomed IS NULL THEN NULL
         ELSE (SELECT json_group_array(value) FROM json_each(gc_doomed) WHERE value NOT IN (SELECT value FROM json_each(?7))) END
     WHERE account_id = ?4 AND used_bytes + ?1 <= ?5 AND (put_day IS NOT ?2 OR puts + ?3 <= ?6)
     RETURNING used_bytes`,
  ).bind(incoming, day, puts, auth.sub, config.syncQuotaBytes, config.syncPutsPerDay, JSON.stringify(fresh.map((entry) => entry.id))).first();
  if (!reserved) {
    await db.prepare("UPDATE cloud_budget SET puts = MAX(0, puts - ?1) WHERE day = ?2").bind(puts, day).run();
    const now = await db.prepare("SELECT used_bytes FROM sync_users WHERE account_id = ?").bind(auth.sub).first();
    const used = Number(now?.used_bytes || 0);
    if (used + incoming > config.syncQuotaBytes) {
      fail(413, "quota", "Your synced things have reached the space your account has.", { used, quota: config.syncQuotaBytes });
    }
    fail(429, "sync-daily-limit", "This account has synced as much as it can today. Sync goes on by itself tomorrow; nothing on this device is lost.");
  }
  try {
    await Promise.all(fresh.map((entry) => env.BLOBS.put(chunkKey(auth.sub, entry.id), entry.bytes)));
  } catch (error) {
    await release(db, auth.sub, day, incoming, puts).catch(() => {});
    throw error;
  }
  return json({ stored: fresh.length, used: Number(reserved.used_bytes), quota: config.syncQuotaBytes });
};

// POST /v1/sync/chunks/get { ids } → the chunks found, framed; a missing one is left out.
export const downloadChunks = async (request, env, config, auth) => {
  const body = await readJson(request, 16 * 1024);
  const ids = Array.isArray(body.ids) ? body.ids : [];
  if (!ids.length || ids.length > MAX_BATCH_CHUNKS || !ids.every((id) => typeof id === "string" && CHUNK_ID.test(id))) {
    fail(400, "bad-ids", `Ask for 1 to ${MAX_BATCH_CHUNKS} chunk ids.`);
  }
  const found = await Promise.all([...new Set(ids)].map(async (id) => {
    const object = await env.BLOBS.get(chunkKey(auth.sub, id));
    return object ? { id, bytes: new Uint8Array(await object.arrayBuffer()) } : null;
  }));
  return new Response(encodeFrames(found.filter(Boolean)), {
    headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" },
  });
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
  const size = deleted ? 0 : Number(item.size);
  if (!Number.isInteger(size) || size < 0) fail(400, "bad-item", "An item's size is a whole number.");
  if (size > config.syncMaxItemBytes) {
    fail(413, "item-too-large", "One of your things is larger than one item may be.", { item: item.id, size, maxItem: config.syncMaxItemBytes });
  }
  const meta = deleted ? "" : String(item.meta ?? "");
  if (meta.length > MAX_META || !/^[A-Za-z0-9_-]*$/.test(meta)) fail(400, "bad-item", "An item's description is malformed.");
  return { id: item.id, baseRev, deleted, chunks: [...new Set(chunks)], size, meta };
};

// POST /v1/sync/commit { device, items: [{ id, baseRev, deleted?, size, chunks, meta }] }
// Each item is written only if
//   - its revision is still baseRev (0: it must not exist yet); otherwise it
//     is a conflict, answered with the current row, and the device keeps
//     both copies (src/account/sync/engine.js);
//   - and every chunk it adds to the item is in R2 (a HEAD each), and was not
//     just deleted by the cron (gc_doomed); otherwise it is answered
//     { id, missing: [chunk ids] }, and the device uploads them and commits
//     again. Nothing points at a chunk the cron has collected.
// The revision's bump (which also takes the added chunks off the cron's
// candidates) and the rows are one batch, which D1 runs as one transaction:
// a pull sees all of a commit or none of it, and revisions are written in
// the order they were given.
export const commitItems = async (request, env, config, auth) => {
  const body = await readJson(request, 8 * 1024 * 1024);
  const list = Array.isArray(body.items) ? body.items : [];
  if (!list.length || list.length > MAX_COMMIT_ITEMS) fail(400, "bad-commit", `Commit 1 to ${MAX_COMMIT_ITEMS} items.`);
  const items = list.map((item) => checkItem(item, config));
  if (new Set(items.map((item) => item.id)).size !== items.length) fail(400, "bad-commit", "An item appears twice.");
  const device = String(body.device ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 60);
  const db = env.DB;
  await ensureSyncUser(db, auth.sub);
  const ids = JSON.stringify(items.map((item) => item.id));
  // The chunks each item ADDS (those its current row does not point at yet):
  // only those need checking.
  const { results: before } = await db.prepare("SELECT item_id, deleted, chunks FROM sync_items WHERE account_id = ? AND item_id IN (SELECT value FROM json_each(?))")
    .bind(auth.sub, ids).all();
  const had = new Map((before || []).map((row) => [row.item_id, new Set(row.deleted ? [] : idsIn(row.chunks))]));
  const added = new Map(items.map((item) => [item.id, item.chunks.filter((id) => !had.get(item.id)?.has(id))]));
  const present = await heldInR2(env, auth.sub, [...added.values()].flat());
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
      const values = [auth.sub, JSON.stringify(added.get(item.id)), item.id, count - 1 - position, item.deleted ? 1 : 0, item.size, JSON.stringify(item.chunks), item.meta, device, now];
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
  return json({ rev: top, results });
};

// --- The cron's housekeeping ------------------------------------------------------------

const listAll = async (bucket, prefix, onPage) => {
  let cursor;
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    await onPage(page.objects || []);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
};

// Chunks no live item points at are collected in two looks at least a day
// apart. A look lists the account's chunks in R2 (counting its use again from
// them) and notes each unreferenced one with when it was first found so
// (gc_candidates); a chunk found so a full day earlier, and uploaded a day
// ago or more (an upload waiting for its commit is never taken), is deleted.
// A commit takes the chunks it adds off the candidates in its own
// transaction, and the deletion is decided in one statement that keeps only
// candidates still unreferenced and still candidates at that moment; the ids
// deleted are kept (gc_doomed) until the next look, so a commit that checked
// one just before is refused (missing) rather than pointing at it. One row
// written per account looked at.
export const collectGarbage = async (env, { accounts = 10, now = nowSeconds() } = {}) => {
  const db = env.DB;
  const { results } = await db.prepare("SELECT account_id, rev, gc_candidates FROM sync_users WHERE gc_due = 1 AND gc_at <= ? LIMIT ?")
    .bind(now - GC_EVERY_SECONDS, accounts).all();
  let deleted = 0;
  for (const { account_id: account, rev, gc_candidates: saved } of results || []) {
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
    await listAll(env.BLOBS, `u/${account}/c/`, async (objects) => {
      for (const object of objects) {
        const id = object.key.slice(object.key.lastIndexOf("/") + 1);
        used += object.size;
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
         gc_due = CASE WHEN ?6 OR rev != ?7 THEN 1 ELSE 0 END
       WHERE account_id = ?1 RETURNING gc_doomed`,
    ).bind(account, JSON.stringify(doom), JSON.stringify(candidates), Math.max(0, used - planned), now, Object.keys(candidates).length ? 1 : 0, rev).first();
    const doomed = idsIn(answer?.gc_doomed).map((id) => chunkKey(account, id));
    for (let at = 0; at < doomed.length; at += 1000) await env.BLOBS.delete(doomed.slice(at, at + 1000));
    deleted += doomed.length;
  }
  return deleted;
};

// A deleted account's chunks, emptied out of R2.
// Fifty accounts an hour: what the privacy policy's "within the hour" needs
// for all but a wave of deletions, which then takes the hours after.
export const purgeDeleted = async (env, { accounts = 50 } = {}) => {
  const { results } = await env.DB.prepare("SELECT account_id FROM purge_queue LIMIT ?").bind(accounts).all();
  let deleted = 0;
  for (const { account_id: account } of results || []) {
    await listAll(env.BLOBS, `u/${account}/`, async (objects) => {
      if (!objects.length) return;
      await env.BLOBS.delete(objects.map((object) => object.key));
      deleted += objects.length;
    });
    await env.DB.prepare("DELETE FROM purge_queue WHERE account_id = ?").bind(account).run();
  }
  return deleted;
};
