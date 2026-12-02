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
// commit that names it).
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

const syncUser = async (db, account) => {
  await db.prepare("INSERT OR IGNORE INTO sync_users (account_id) VALUES (?)").bind(account).run();
  return db.prepare("SELECT rev, used_bytes, gc_due FROM sync_users WHERE account_id = ?").bind(account).first();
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
export const syncIndex = async (request, env, config, auth, url) => {
  const since = Math.max(0, Math.trunc(Number(url.searchParams.get("since")) || 0));
  const user = await syncUser(env.DB, auth.sub);
  const { results } = await env.DB.prepare(
    "SELECT * FROM sync_items WHERE account_id = ? AND rev > ? ORDER BY rev LIMIT ?",
  ).bind(auth.sub, since, INDEX_PAGE + 1).all();
  const rows = results || [];
  const more = rows.length > INDEX_PAGE;
  const items = rows.slice(0, INDEX_PAGE).map(rowOut);
  return json({
    rev: more ? items.at(-1).rev : user.rev,
    more,
    used: Number(user.used_bytes || 0),
    quota: config.syncQuotaBytes,
    maxItem: config.syncMaxItemBytes,
    items,
  });
};

// POST /v1/sync/chunks: stores each chunk under the account. 413 "quota" when
// the account would go past its quota (the screen says so, with the numbers).
export const uploadChunks = async (request, env, config, auth) => {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BATCH_BYTES) fail(413, "too-large", "Upload in smaller batches.");
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > MAX_BATCH_BYTES) fail(413, "too-large", "Upload in smaller batches.");
  const entries = decodeFrames(body);
  const user = await syncUser(env.DB, auth.sub);
  const incoming = entries.reduce((sum, entry) => sum + entry.bytes.byteLength, 0);
  const used = Number(user.used_bytes || 0);
  if (used + incoming > config.syncQuotaBytes) {
    fail(413, "quota", "Your synced things have reached the space your account has.", { used, quota: config.syncQuotaBytes });
  }
  await Promise.all(entries.map((entry) => env.BLOBS.put(chunkKey(auth.sub, entry.id), entry.bytes)));
  // Counted on upload; the cron's collection recounts from what R2 holds, so a
  // chunk uploaded twice (an interrupted sync) is not counted twice for long.
  await env.DB.prepare("UPDATE sync_users SET used_bytes = used_bytes + ?, gc_due = 1 WHERE account_id = ?").bind(incoming, auth.sub).run();
  return json({ stored: entries.length, used: used + incoming, quota: config.syncQuotaBytes });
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
// Each item is written only if its revision is still baseRev (0: it must not
// exist yet); otherwise it is a conflict, answered with the current row, and
// the device keeps both copies (src/account/sync/engine.js).
export const commitItems = async (request, env, config, auth) => {
  const body = await readJson(request, 8 * 1024 * 1024);
  const list = Array.isArray(body.items) ? body.items : [];
  if (!list.length || list.length > MAX_COMMIT_ITEMS) fail(400, "bad-commit", `Commit 1 to ${MAX_COMMIT_ITEMS} items.`);
  const items = list.map((item) => checkItem(item, config));
  if (new Set(items.map((item) => item.id)).size !== items.length) fail(400, "bad-commit", "An item appears twice.");
  const device = String(body.device ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 60);
  const db = env.DB;
  await syncUser(db, auth.sub);
  const bumped = await db.prepare("UPDATE sync_users SET rev = rev + ? WHERE account_id = ? RETURNING rev").bind(items.length, auth.sub).first();
  const top = Number(bumped.rev);
  const now = nowSeconds();
  const statements = items.map((item, index) => {
    const rev = top - items.length + 1 + index;
    const values = [auth.sub, item.id, rev, item.deleted ? 1 : 0, item.size, JSON.stringify(item.chunks), item.meta, device, now];
    if (item.baseRev === 0) {
      // baseRev 0: the item must not exist yet, not even as a deletion.
      return db.prepare(
        `INSERT INTO sync_items (account_id, item_id, rev, deleted, size, chunks, meta, device, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, item_id) DO NOTHING`,
      ).bind(...values);
    }
    return db.prepare(
      "UPDATE sync_items SET rev = ?, deleted = ?, size = ?, chunks = ?, meta = ?, device = ?, updated_at = ? WHERE account_id = ? AND item_id = ? AND rev = ?",
    ).bind(rev, values[3], values[4], values[5], values[6], values[7], values[8], auth.sub, item.id, item.baseRev);
  });
  const outcomes = await db.batch(statements);
  const results = [];
  let replaced = false;
  for (const [index, item] of items.entries()) {
    if (outcomes[index]?.meta?.changes) {
      results.push({ id: item.id, ok: true, rev: top - items.length + 1 + index });
      replaced = replaced || item.baseRev > 0;
      continue;
    }
    const current = await db.prepare("SELECT * FROM sync_items WHERE account_id = ? AND item_id = ?").bind(auth.sub, item.id).first();
    results.push({ id: item.id, conflict: true, current: current ? rowOut(current) : null });
  }
  if (replaced) await db.prepare("UPDATE sync_users SET gc_due = 1 WHERE account_id = ?").bind(auth.sub).run();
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

// Chunks no item points at any more, a day after they were uploaded, are
// deleted, and the account's use is counted again from what is left.
export const collectGarbage = async (env, { accounts = 10, now = nowSeconds() } = {}) => {
  const { results } = await env.DB.prepare("SELECT account_id FROM sync_users WHERE gc_due = 1 LIMIT ?").bind(accounts).all();
  let deleted = 0;
  for (const { account_id: account } of results || []) {
    const { results: rows } = await env.DB.prepare("SELECT chunks FROM sync_items WHERE account_id = ? AND deleted = 0").bind(account).all();
    const keep = new Set();
    for (const row of rows || []) for (const id of JSON.parse(row.chunks || "[]")) keep.add(id);
    let used = 0;
    let young = false;
    await listAll(env.BLOBS, `u/${account}/c/`, async (objects) => {
      const doomed = [];
      for (const object of objects) {
        const id = object.key.slice(object.key.lastIndexOf("/") + 1);
        const uploaded = Math.floor(new Date(object.uploaded).getTime() / 1000);
        if (keep.has(id)) used += object.size;
        else if (now - uploaded < GC_GRACE_SECONDS) {
          used += object.size;
          young = true;
        } else doomed.push(object.key);
      }
      if (doomed.length) {
        await env.BLOBS.delete(doomed);
        deleted += doomed.length;
      }
    });
    await env.DB.prepare("UPDATE sync_users SET used_bytes = ?, gc_due = ? WHERE account_id = ?").bind(used, young ? 1 : 0, account).run();
  }
  return deleted;
};

// A deleted account's chunks, emptied out of R2.
export const purgeDeleted = async (env, { accounts = 5 } = {}) => {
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
