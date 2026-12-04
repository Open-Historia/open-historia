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
// writes past its free allowance.
//
// Batch framing, both ways: repeated [u8 id length][id, ASCII][u32 little-endian byte count][bytes].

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

export const chunkKey = (account, id) => `u/${account}/c/${id}`;

export const encodeFrames = (entries) => {
  let total = 0;
  for (const { id, bytes } of entries) total += 1 + id.length + 4 + bytes.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let at = 0;
  for (const { id, bytes } of entries) {
    out[at] = id.length;
    at += 1;
    for (let index = 0; index < id.length; index += 1) out[at + index] = id.charCodeAt(index);
    at += id.length;
    view.setUint32(at, bytes.byteLength, true);
    at += 4;
    out.set(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), at);
    at += bytes.byteLength;
  }
  return out;
};

export const decodeFrames = (buffer, { maxEntries = MAX_BATCH_CHUNKS, maxEntry = MAX_CHUNK_BYTES } = {}) => {
  const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const entries = [];
  let at = 0;
  while (at < data.length) {
    if (entries.length >= maxEntries) fail(413, "too-many", `At most ${maxEntries} chunks a request.`);
    const idLength = data[at];
    at += 1;
    if (at + idLength + 4 > data.length) fail(400, "bad-frame", "A chunk frame is cut short.");
    const id = String.fromCharCode(...data.subarray(at, at + idLength));
    at += idLength;
    const length = view.getUint32(at, true);
    at += 4;
    if (!CHUNK_ID.test(id)) fail(400, "bad-chunk-id", "A chunk id is malformed.");
    if (length > maxEntry || at + length > data.length) fail(400, "bad-frame", "A chunk is too large or cut short.");
    entries.push({ id, bytes: data.subarray(at, at + length) });
    at += length;
  }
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

// Gives back what an upload reserved, when its writes to R2 failed.
const release = (db, account, day, bytes, puts) => db.batch([
  db.prepare("UPDATE sync_users SET used_bytes = MAX(0, used_bytes - ?1), puts = MAX(0, puts - ?2) WHERE account_id = ?3 AND put_day = ?4").bind(bytes, puts, account, day),
  db.prepare("UPDATE cloud_budget SET puts = MAX(0, puts - ?1) WHERE day = ?2").bind(puts, day),
]);

// POST /v1/sync/chunks: stores each chunk the account does not hold yet.
//   - A chunk it holds (sync_chunks) is skipped: neither written to R2 again
//     nor counted again.
//   - The space and the day's writes are RESERVED in one conditional update
//     before anything is written, so uploads sent together cannot pass the
//     quota between them; 413 "quota" says the numbers.
//   - R2 writes are bounded per account and for everyone together, per UTC
//     day (OH_SYNC_PUTS_PER_DAY, OH_SYNC_PUTS_PER_DAY_TOTAL): R2 bills writes
//     past its free allowance. 429 "sync-daily-limit", 503 "sync-busy".
// The chunk's row is written only once R2 holds it, so a row always means
// the object exists (a commit may point at it, and an upload skip it).
export const uploadChunks = async (request, env, config, auth) => {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BATCH_BYTES) fail(413, "too-large", "Upload in smaller batches.");
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > MAX_BATCH_BYTES) fail(413, "too-large", "Upload in smaller batches.");
  const entries = [...new Map(decodeFrames(body).map((entry) => [entry.id, entry])).values()];
  const db = env.DB;
  const user = await ensureSyncUser(db, auth.sub);
  const { results: heldRows } = await db.prepare("SELECT chunk_id FROM sync_chunks WHERE account_id = ? AND chunk_id IN (SELECT value FROM json_each(?))")
    .bind(auth.sub, JSON.stringify(entries.map((entry) => entry.id))).all();
  const held = new Set((heldRows || []).map((row) => row.chunk_id));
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
  const reserved = await db.prepare(
    `UPDATE sync_users SET used_bytes = used_bytes + ?1, gc_due = 1,
       puts = CASE WHEN put_day = ?2 THEN puts + ?3 ELSE ?3 END, put_day = ?2
     WHERE account_id = ?4 AND used_bytes + ?1 <= ?5 AND (put_day IS NOT ?2 OR puts + ?3 <= ?6)
     RETURNING used_bytes`,
  ).bind(incoming, day, puts, auth.sub, config.syncQuotaBytes, config.syncPutsPerDay).first();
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
  await db.prepare(
    `INSERT OR IGNORE INTO sync_chunks (account_id, chunk_id, size, uploaded_at)
     SELECT ?1, json_extract(value, '$.id'), json_extract(value, '$.size'), ?2 FROM json_each(?3)`,
  ).bind(auth.sub, nowSeconds(), JSON.stringify(fresh.map((entry) => ({ id: entry.id, size: entry.bytes.byteLength })))).run();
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

// The chunks of a list (bound as JSON) that the account does not hold.
const MISSING_CHUNKS = "SELECT j.value AS id FROM json_each(?2) j WHERE NOT EXISTS (SELECT 1 FROM sync_chunks c WHERE c.account_id = ?1 AND c.chunk_id = j.value)";

// POST /v1/sync/commit { device, items: [{ id, baseRev, deleted?, size, chunks, meta }] }
// Each item is written only if
//   - its revision is still baseRev (0: it must not exist yet); otherwise it
//     is a conflict, answered with the current row, and the device keeps
//     both copies (src/account/sync/engine.js);
//   - and the account holds every chunk it points at; otherwise it is
//     answered { id, missing: [chunk ids] }, and the device uploads them and
//     commits again. Nothing points at a chunk the cron has collected.
// The revision's bump, the rows, and the clearing of the cron's marks on the
// chunks they point at are one batch, which D1 runs as one transaction: a
// pull sees all of a commit or none of it, revisions are written in the order
// they were given, and the cron never deletes a chunk a commit just took.
export const commitItems = async (request, env, config, auth) => {
  const body = await readJson(request, 8 * 1024 * 1024);
  const list = Array.isArray(body.items) ? body.items : [];
  if (!list.length || list.length > MAX_COMMIT_ITEMS) fail(400, "bad-commit", `Commit 1 to ${MAX_COMMIT_ITEMS} items.`);
  const items = list.map((item) => checkItem(item, config));
  if (new Set(items.map((item) => item.id)).size !== items.length) fail(400, "bad-commit", "An item appears twice.");
  const device = String(body.device ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 60);
  const db = env.DB;
  await ensureSyncUser(db, auth.sub);
  const count = items.length;
  const now = nowSeconds();
  // Chunks may be left unreferenced by a replacement or a deletion: the cron looks.
  const replacing = items.some((item) => item.baseRev > 0 || item.deleted);
  const statements = [
    db.prepare("UPDATE sync_users SET rev = rev + ?1, gc_due = CASE WHEN ?2 THEN 1 ELSE gc_due END WHERE account_id = ?3 RETURNING rev").bind(count, replacing ? 1 : 0, auth.sub),
  ];
  const writes = [];
  for (const [index, item] of items.entries()) {
    const chunks = JSON.stringify(item.chunks);
    // ?1 account, ?2 chunk list: the row is written only if none is missing.
    const held = `NOT EXISTS (${MISSING_CHUNKS})`;
    const rev = "(SELECT rev FROM sync_users WHERE account_id = ?1) - ?4";
    const offset = count - 1 - index;
    writes.push(statements.length);
    if (item.baseRev === 0) {
      // baseRev 0: the item must not exist yet, not even as a deletion.
      statements.push(db.prepare(
        `INSERT INTO sync_items (account_id, item_id, rev, deleted, size, chunks, meta, device, updated_at)
         SELECT ?1, ?3, ${rev}, ?5, ?6, ?2, ?7, ?8, ?9 WHERE ${held}
         ON CONFLICT(account_id, item_id) DO NOTHING`,
      ).bind(auth.sub, chunks, item.id, offset, item.deleted ? 1 : 0, item.size, item.meta, device, now));
    } else {
      statements.push(db.prepare(
        `UPDATE sync_items SET rev = ${rev}, deleted = ?5, size = ?6, chunks = ?2, meta = ?7, device = ?8, updated_at = ?9
         WHERE account_id = ?1 AND item_id = ?3 AND rev = ?10 AND ${held}`,
      ).bind(auth.sub, chunks, item.id, offset, item.deleted ? 1 : 0, item.size, item.meta, device, now, item.baseRev));
    }
    if (item.chunks.length) {
      statements.push(db.prepare("UPDATE sync_chunks SET orphan_at = NULL WHERE account_id = ?1 AND orphan_at IS NOT NULL AND chunk_id IN (SELECT value FROM json_each(?2))")
        .bind(auth.sub, chunks));
    }
  }
  // The rows as they stand once written: what a refused item is answered with.
  statements.push(db.prepare("SELECT * FROM sync_items WHERE account_id = ? AND item_id IN (SELECT value FROM json_each(?))")
    .bind(auth.sub, JSON.stringify(items.map((item) => item.id))));
  const outcomes = await db.batch(statements);
  const top = Number(outcomes[0]?.results?.[0]?.rev ?? 0);
  const current = new Map((outcomes.at(-1)?.results || []).map((row) => [row.item_id, row]));
  const results = [];
  for (const [index, item] of items.entries()) {
    if (outcomes[writes[index]]?.meta?.changes) {
      results.push({ id: item.id, ok: true, rev: top - (count - 1 - index) });
      continue;
    }
    const row = current.get(item.id) ?? null;
    const stillBase = item.baseRev === 0 ? !row : row && Number(row.rev) === item.baseRev;
    if (stillBase && item.chunks.length) {
      const { results: missing } = await db.prepare(MISSING_CHUNKS).bind(auth.sub, JSON.stringify(item.chunks)).all();
      if (missing?.length) {
        results.push({ id: item.id, missing: missing.map((entry) => entry.id) });
        continue;
      }
    }
    results.push({ id: item.id, conflict: true, current: row ? rowOut(row) : null });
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

// The chunks the account's live items point at, for the statements below.
const REFERENCED = "SELECT j.value FROM sync_items i, json_each(i.chunks) j WHERE i.account_id = ?1 AND i.deleted = 0";

// Chunks no live item points at are collected in two looks at least a day
// apart: the first marks each (orphan_at), a later one deletes those still
// unreferenced a full day after their mark (and a day after their upload, so
// an upload waiting for its commit is never taken). A commit clears the mark
// of every chunk it points at, in its own transaction, so it never points at
// a chunk this deletes. The account's use is then counted from what is left.
export const collectGarbage = async (env, { accounts = 10, now = nowSeconds() } = {}) => {
  const db = env.DB;
  const { results } = await db.prepare("SELECT account_id FROM sync_users WHERE gc_due = 1 LIMIT ?").bind(accounts).all();
  let deleted = 0;
  for (const { account_id: account } of results || []) {
    const cutoff = now - GC_GRACE_SECONDS;
    const outcomes = await db.batch([
      db.prepare(`UPDATE sync_chunks SET orphan_at = NULL WHERE account_id = ?1 AND orphan_at IS NOT NULL AND chunk_id IN (${REFERENCED})`).bind(account),
      db.prepare(`UPDATE sync_chunks SET orphan_at = ?2 WHERE account_id = ?1 AND orphan_at IS NULL AND chunk_id NOT IN (${REFERENCED})`).bind(account, now),
      db.prepare(`DELETE FROM sync_chunks WHERE account_id = ?1 AND orphan_at <= ?2 AND uploaded_at <= ?2 AND chunk_id NOT IN (${REFERENCED}) RETURNING chunk_id`).bind(account, cutoff),
      db.prepare(
        `UPDATE sync_users SET used_bytes = (SELECT COALESCE(SUM(size), 0) FROM sync_chunks WHERE account_id = ?1),
           gc_due = EXISTS (SELECT 1 FROM sync_chunks WHERE account_id = ?1 AND orphan_at IS NOT NULL)
         WHERE account_id = ?1`,
      ).bind(account),
    ]);
    const doomed = (outcomes[2]?.results || []).map((row) => chunkKey(account, row.chunk_id));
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
