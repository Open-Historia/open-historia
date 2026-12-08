/*! Open Historia — the encrypted sync store: an index in D1, packs of chunks in R2 © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The server cannot read anything it stores here. A device cuts each of its
// items (a game, a scenario, a Workshop project, its settings, its AI keys,
// its achievements) into content-defined chunks, compresses and seals each
// one (src/account/sync/), and names it by an HMAC the server cannot compute.
// What the server sees: opaque item ids, a revision per item, how big each
// item is, the list of chunk ids each item is made of and which packs hold
// them, and sealed bytes.
//
// A sync happens when the player presses Sync, never by itself. The chunks a
// sync adds go up TOGETHER, as one R2 object, a pack: the chunks' sealed bytes
// in the batch framing below, named by the device (a keyed hash of its bytes,
// so the same pack sent again is the same object). One R2 write a sync where
// there was one a chunk. The price: a chunk is only gone from R2 when every
// chunk of its pack is, so the device keeps packs worth keeping (it uploads a
// chunk again, in the new pack, rather than point at a pack that would be
// mostly dead: src/account/sync/engine.js), and a device that wants one chunk
// downloads its pack.
//
//   GET  /v1/sync/index?since=<rev>   what changed since that revision
//   POST /v1/sync/pack/<pack id>      upload one pack (the batch framing)
//   POST /v1/sync/packs/get           download packs by id, one after another
//   POST /v1/sync/commit              point items at new chunk lists, each
//                                     only if nobody changed it since the
//                                     revision the device last saw. A commit
//                                     may carry the one pack it needs, so an
//                                     ordinary sync is two requests: the index
//                                     and this
//
// Cheap by design (the owner's budget is the free plan): a pack the account
// already holds is never stored again; R2 has no egress fee; D1 holds one
// small row per item, written only when the item changed. Packs nothing
// points at any more are deleted by the cron, a day after they stop being
// referenced (so an upload is never collected before the commit that names
// it, and a commit never points at a collected pack).
//
// Everything a request here costs is counted BEFORE it is made, per account,
// per network address and for everyone together, per UTC day (budget.js): R2
// writes and listings, R2 reads, and the rows written here; and what it adds
// to R2 is held against the account's space and against the ceiling for
// everyone's. A request past a bound is refused having cost one database
// read. And each request does a bounded amount of work: one pack an upload,
// MAX_GET_PACKS a download, MAX_COMMIT_ITEMS items and MAX_COMMIT_PACKS new
// packs a commit.
//
// What R2 holds is itself the record of which packs exist: a commit asks R2
// about each pack it adds (a HEAD, a class B read), a handful at most.
//
// Batch framing, both ways: repeated [u8 id length][id, ASCII][u32 little-endian byte count][bytes].

import { FrameError, decodeFrames as decodeWire, encodeFrames } from "../../src/account/wire.js";
import { SPEND_ROWS, refund, spend } from "./budget.js";
import { HttpError, bytes as bytesAnswer, fail, json, readJson } from "./http.js";
import { cleanDevice, nowSeconds } from "./accounts.js";

export const CHUNK_ID = /^[A-Za-z0-9_-]{24}$/;
export const PACK_ID = CHUNK_ID;
const ITEM_ID = /^[0-9a-f]{32}$/;
const MAX_CHUNK_BYTES = 6 * 1024 * 1024;
// One pack: what one upload carries, and one R2 object.
export const MAX_PACK_BYTES = 24 * 1024 * 1024;
export const MAX_PACK_CHUNKS = 1024;
export const MAX_GET_PACKS = 4;
// A commit: each item is a statement, and Cloudflare's free plan allows a
// Worker 50 database queries a request (D1's limits page). With the session
// check, the day's count and the commit's own, 24 items stay inside it.
export const MAX_COMMIT_ITEMS = 24;
export const MAX_COMMIT_BYTES = 1024 * 1024;
// The packs one commit may add (each is asked of R2), and what one item may
// be made of: an item must fit in a commit of its own.
export const MAX_COMMIT_PACKS = 64;
export const MAX_ITEM_PACKS = 48;
const MAX_ITEM_CHUNKS = 2048;
// A sealed description: its part list names every chunk (36 characters each).
const MAX_META = 128 * 1024;
// What a row of sync_items takes in the database besides its lists and
// description (ids, the device's label, the index entry).
const ROW_BYTES = 200;
const LIST_PAGE = 1000;
const INDEX_PAGE = 500;
const GC_GRACE_SECONDS = 24 * 3600;
// An account is looked at by the cron at most this often: the two looks a
// pack needs are a day apart anyway, and each look lists the account's R2.
const GC_EVERY_SECONDS = 6 * 3600;
// A deleted item's row tells the other devices it is gone. A device away
// longer than this keeps its copy (and pushes it as a new item if it changes).
const TOMBSTONE_SECONDS = 90 * 86_400;
const TOMBSTONES_A_RUN = 500;
// The first frame of a commit that carries its pack.
const COMMIT_FRAME = "commit";

export const packKey = (account, id) => `u/${account}/p/${id}`;
const PACK_PREFIX = (account) => `u/${account}/p/`;

// The framing is the device's own (src/account/wire.js): one copy for both.
export { encodeFrames };

// A pack as the Worker reads one: framing errors answered as HTTP errors,
// and every id a chunk id.
export const decodeFrames = (buffer, { maxEntries = MAX_PACK_CHUNKS, maxEntry = MAX_CHUNK_BYTES } = {}) => {
  let entries;
  try {
    entries = decodeWire(buffer, { maxEntries, maxEntry });
  } catch (error) {
    if (!(error instanceof FrameError)) throw error;
    if (error.code === "too-many") fail(413, "too-many", `At most ${maxEntries} chunks a pack.`);
    fail(400, "bad-frame", "A chunk is too large or cut short.");
  }
  for (const { id } of entries) if (!CHUNK_ID.test(id)) fail(400, "bad-chunk-id", "A chunk id is malformed.");
  return entries;
};

// A JSON list read from a column that may be empty or damaged.
const listIn = (text) => {
  try {
    const value = JSON.parse(text || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
};
const idsIn = (text) => listIn(text).map(String);
const placesIn = (text) => {
  try {
    const value = JSON.parse(text || "{}") || {};
    return { at: Array.isArray(value.at) ? value.at : [], counts: Array.isArray(value.counts) ? value.counts : [] };
  } catch {
    return { at: [], counts: [] };
  }
};

const rowOut = (row) => ({
  id: row.item_id,
  rev: row.rev,
  deleted: Boolean(row.deleted),
  size: row.size,
  chunks: idsIn(row.chunks),
  packs: idsIn(row.packs),
  ...placesIn(row.places),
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
    // What one commit and one pack may carry: the device cuts its work to fit.
    commit: { items: MAX_COMMIT_ITEMS, packs: MAX_COMMIT_PACKS, bytes: MAX_COMMIT_BYTES, itemPacks: MAX_ITEM_PACKS },
    pack: { bytes: MAX_PACK_BYTES, chunks: MAX_PACK_CHUNKS },
    items,
  });
};

// Which of the packs `ids` R2 holds for the account: a HEAD each, all at
// once. The caller has paid for them (budget.js) and keeps `ids` few.
const heldByHead = async (env, account, ids) => {
  const found = await Promise.all(ids.map(async (id) => ((await env.BLOBS.head(packKey(account, id))) ? id : null)));
  return new Set(found.filter(Boolean));
};

const pagesFor = (packs) => Math.max(1, Math.ceil(Number(packs || 0) / LIST_PAGE));

// A pack's bytes, checked: frames of chunk ids, at least one.
const checkPack = (id, body) => {
  if (!PACK_ID.test(String(id))) fail(400, "bad-pack-id", "A pack id is malformed.");
  if (body.byteLength > MAX_PACK_BYTES) fail(413, "too-large", "Upload in smaller packs.");
  if (!decodeFrames(body).length) fail(400, "bad-frame", "A pack holds at least one chunk.");
  return { id, bytes: body };
};

// The day's count for a request that stores `pack`, with whatever else the
// request costs (`costOf`: a cost, or a function of the account's row).
//   - The day's write and read are spent first (budget.js), for the account,
//     its address and everyone: 429 "sync-daily-limit" (the account's day),
//     429 "sync-daily-limit-network" (the address's), 503 "sync-busy"
//     (everyone's). Nothing has been asked of R2 by then.
//   - The space is RESERVED in the same conditional update, so uploads sent
//     together cannot pass the account's quota between them: 413 "quota"
//     says the numbers, 507 "storage-full" that everyone's space is full.
//   - An account (or a store) too full for the pack may hold it already (an
//     upload sent again): then only the day's count is taken, and placePack
//     refuses once R2 has said the pack is not there.
const spendForPack = async (env, config, request, account, pack, costOf) => {
  const base = (user) => ({
    puts: 0,
    reads: 0,
    ...(typeof costOf === "function" ? costOf(user) : costOf),
    // A pack the cron's last look deleted, uploaded again, is a pack again.
    gcDue: true,
    undoom: JSON.stringify([pack.id]),
  });
  const withPack = (user) => {
    const cost = base(user);
    return { ...cost, puts: cost.puts + 1, reads: cost.reads + 1 };
  };
  try {
    const receipt = await spend(env, config, request, account, (user) => ({ ...withPack(user), bytes: pack.bytes.byteLength, chunks: 1 }));
    return { receipt, spaceTaken: true, refusal: null };
  } catch (error) {
    if (!(error instanceof HttpError) || (error.code !== "quota" && error.code !== "storage-full" && error.code !== "too-many-items")) throw error;
    return { receipt: await spend(env, config, request, account, withPack), spaceTaken: false, refusal: error };
  }
};

// Stores `pack` unless the account holds it already (neither written again
// nor counted again: what was spent for it is given back). `undo`: what else
// to give back if the request ends here.
const placePack = async (env, account, pack, { receipt, spaceTaken, refusal }, undo = {}) => {
  const size = pack.bytes.byteLength;
  const key = packKey(account, pack.id);
  if (await env.BLOBS.head(key)) {
    await refund(env, receipt, { puts: 1, ...(spaceTaken ? { bytes: size, chunks: 1 } : {}) });
    return { stored: 0, used: receipt.used - (spaceTaken ? size : 0) };
  }
  if (!spaceTaken) {
    await refund(env, receipt, { puts: 1, ...undo });
    throw refusal;
  }
  try {
    await env.BLOBS.put(key, pack.bytes);
  } catch (error) {
    await refund(env, receipt, { puts: 1, bytes: size, chunks: 1, ...undo }).catch(() => {});
    throw error;
  }
  return { stored: 1, used: receipt.used };
};

// POST /v1/sync/pack/<id>: stores the pack if the account does not hold it.
// One R2 write and one HEAD, three D1 rows (three more when it was held).
export const uploadPack = async (request, env, config, auth, id) => {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_PACK_BYTES) fail(413, "too-large", "Upload in smaller packs.");
  const pack = checkPack(id, new Uint8Array(await request.arrayBuffer()));
  const spent = await spendForPack(env, config, request, auth.sub, pack, { rows: SPEND_ROWS });
  const { stored, used } = await placePack(env, auth.sub, pack, spent);
  return json({ stored, used, quota: config.syncQuotaBytes });
};

// POST /v1/sync/packs/get { ids } → the packs found, one after another (packs
// are frames, so the answer is frames); a missing one is left out. Each is
// an R2 read, counted like every other (budget.js), and streamed: the Worker
// never holds a pack in memory.
export const downloadPacks = async (request, env, config, auth) => {
  const body = await readJson(request, 4 * 1024);
  const ids = Array.isArray(body.ids) ? body.ids : [];
  if (!ids.length || ids.length > MAX_GET_PACKS || !ids.every((id) => typeof id === "string" && PACK_ID.test(id))) {
    fail(400, "bad-ids", `Ask for 1 to ${MAX_GET_PACKS} pack ids.`);
  }
  const wanted = [...new Set(ids)];
  await spend(env, config, request, auth.sub, { reads: wanted.length, rows: SPEND_ROWS });
  const found = (await Promise.all(wanted.map((id) => env.BLOBS.get(packKey(auth.sub, id))))).filter(Boolean);
  let next = 0;
  let reader = null;
  const stream = new ReadableStream({
    async pull(controller) {
      for (;;) {
        if (!reader) {
          if (next >= found.length) {
            controller.close();
            return;
          }
          reader = found[next].body.getReader();
          next += 1;
        }
        const { done, value } = await reader.read();
        if (!done) {
          controller.enqueue(value);
          return;
        }
        reader = null;
      }
    },
    cancel: () => reader?.cancel(),
  });
  return bytesAnswer(stream);
};

const wholeList = (value, max, test) => Array.isArray(value) && value.length <= max && value.every(test);

const checkItem = (item, config) => {
  if (!item || typeof item !== "object" || !ITEM_ID.test(String(item.id))) fail(400, "bad-item", "An item id is malformed.");
  const baseRev = Number(item.baseRev);
  if (!Number.isInteger(baseRev) || baseRev < 0) fail(400, "bad-item", "baseRev is a whole number.");
  const deleted = item.deleted === true;
  const chunks = deleted ? [] : item.chunks;
  if (!wholeList(chunks, MAX_ITEM_CHUNKS, (id) => typeof id === "string" && CHUNK_ID.test(id)) || new Set(chunks).size !== chunks.length) {
    fail(400, "bad-item", "An item's chunk list is malformed.");
  }
  // Nothing real is empty: an item with no chunks would be a row that cost
  // no upload at all.
  if (!deleted && !chunks.length) fail(400, "bad-item", "An item has no chunks.");
  // Where its chunks are: the packs, how many chunks each was made with, and
  // for each chunk which pack.
  const packs = deleted ? [] : item.packs;
  const counts = deleted ? [] : item.counts;
  const at = deleted ? [] : item.at;
  if (
    !wholeList(packs, MAX_ITEM_PACKS, (id) => typeof id === "string" && PACK_ID.test(id)) || new Set(packs).size !== packs.length
    || !wholeList(counts, MAX_ITEM_PACKS, (count) => Number.isInteger(count) && count >= 1 && count <= MAX_PACK_CHUNKS) || counts.length !== packs.length
    || !wholeList(at, MAX_ITEM_CHUNKS, (place) => Number.isInteger(place) && place >= 0 && place < packs.length) || at.length !== chunks.length
  ) {
    fail(400, "bad-item", "An item's pack list is malformed.");
  }
  const size = deleted ? 0 : Number(item.size);
  if (!Number.isInteger(size) || size < 0) fail(400, "bad-item", "An item's size is a whole number.");
  if (size > config.syncMaxItemBytes) {
    fail(413, "item-too-large", "One of your things is larger than one item may be.", { item: item.id, size, maxItem: config.syncMaxItemBytes });
  }
  const meta = deleted ? "" : String(item.meta ?? "");
  if (meta.length > MAX_META || !/^[A-Za-z0-9_-]*$/.test(meta)) fail(400, "bad-item", "An item's description is malformed.");
  return { id: item.id, baseRev, deleted, chunks, packs, chunksText: JSON.stringify(chunks), packsText: JSON.stringify(packs), placesText: deleted ? "{}" : JSON.stringify({ at, counts }), size, meta };
};

// What a row takes in the database: the bound on an account's index counts this.
const rowBytes = (...lengths) => lengths.reduce((sum, length) => sum + Number(length || 0), ROW_BYTES);

const parseObject = (text) => {
  let value;
  try {
    value = JSON.parse(text, (key, item) => (key === "__proto__" || key === "constructor" || key === "prototype" ? undefined : item));
  } catch {
    fail(400, "bad-json", "The request is not JSON.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, "bad-json", "The request must be a JSON object.");
  return value;
};

// A commit's body: JSON, or (carrying its pack) two frames: "commit" with
// the JSON, then the pack under its id.
const readCommit = async (request) => {
  if (!(request.headers.get("Content-Type") || "").includes("octet-stream")) return { body: await readJson(request, MAX_COMMIT_BYTES), pack: null };
  const limit = MAX_COMMIT_BYTES + MAX_PACK_BYTES + 1024;
  if (Number(request.headers.get("Content-Length") || 0) > limit) fail(413, "too-large", "Upload in smaller packs.");
  const data = new Uint8Array(await request.arrayBuffer());
  if (data.byteLength > limit) fail(413, "too-large", "Upload in smaller packs.");
  let frames;
  try {
    frames = decodeWire(data, { maxEntries: 2, maxEntry: MAX_PACK_BYTES });
  } catch (error) {
    if (!(error instanceof FrameError)) throw error;
    fail(400, "bad-frame", "A commit with its pack is two frames.");
  }
  if (frames.length !== 2 || frames[0].id !== COMMIT_FRAME || frames[0].bytes.byteLength > MAX_COMMIT_BYTES) fail(400, "bad-frame", "A commit with its pack is two frames.");
  return { body: parseObject(new TextDecoder().decode(frames[0].bytes)), pack: checkPack(frames[1].id, frames[1].bytes) };
};

// POST /v1/sync/commit { device, items: [{ id, baseRev, deleted?, size, chunks, packs, counts, at, meta }] }
// Each item is written only if
//   - its revision is still baseRev (0: it must not exist yet); otherwise it
//     is a conflict, answered with the current row, and the device keeps
//     both copies (src/account/sync/engine.js). A device whose earlier commit
//     was applied but never answered finds its own chunk list in that row;
//   - and every pack it adds to the item is in R2, and was not just deleted
//     by the cron (gc_doomed); otherwise it is answered
//     { id, missing: [pack ids] }, and the device uploads those chunks again
//     and commits again. Nothing points at a pack the cron has collected.
// Bounded, and paid for before anything is asked of R2 (budget.js): at most
// MAX_COMMIT_ITEMS items and MAX_COMMIT_PACKS new packs; the rows it writes,
// the pack it carries and the R2 calls that check its packs count against the
// day; and what the rows take in the database (their lists and descriptions)
// counts against the account's index space (413 "too-many-items").
// The revision's bump (which also takes the added packs off the cron's
// candidates) and the rows are one batch, which D1 runs as one transaction:
// a pull sees all of a commit or none of it, and revisions are written in
// the order they were given.
export const commitItems = async (request, env, config, auth) => {
  const { body, pack } = await readCommit(request);
  const list = Array.isArray(body.items) ? body.items : [];
  if (!list.length || list.length > MAX_COMMIT_ITEMS) fail(400, "bad-commit", `Commit 1 to ${MAX_COMMIT_ITEMS} items.`);
  const items = list.map((item) => checkItem(item, config));
  if (new Set(items.map((item) => item.id)).size !== items.length) fail(400, "bad-commit", "An item appears twice.");
  const device = cleanDevice(body.device, "");
  const db = env.DB;
  const ids = JSON.stringify(items.map((item) => item.id));
  // The packs each item ADDS (those its current row does not point at yet):
  // only those need checking.
  const { results: before } = await db.prepare(
    `SELECT item_id, deleted, packs, LENGTH(chunks) AS chunks_bytes, LENGTH(packs) AS packs_bytes, LENGTH(places) AS places_bytes, LENGTH(COALESCE(meta, '')) AS meta_bytes
     FROM sync_items WHERE account_id = ? AND item_id IN (SELECT value FROM json_each(?))`,
  ).bind(auth.sub, ids).all();
  const rows = new Map((before || []).map((row) => [row.item_id, row]));
  const had = new Map((before || []).map((row) => [row.item_id, new Set(row.deleted ? [] : idsIn(row.packs))]));
  const added = new Map(items.map((item) => [item.id, item.packs.filter((id) => !had.get(item.id)?.has(id))]));
  const adding = [...new Set([...added.values()].flat())];
  if (adding.length > MAX_COMMIT_PACKS) fail(413, "commit-too-large", "That is too much to save in one step. Update the game, then sync again.");
  // What each item's row would take, less what it takes now.
  const growth = new Map(items.map((item) => {
    const row = rows.get(item.id);
    return [item.id, rowBytes(item.chunksText.length, item.packsText.length, item.placesText.length, item.meta.length) - (row ? rowBytes(row.chunks_bytes, row.packs_bytes, row.places_bytes, row.meta_bytes) : 0)];
  }));
  const growing = [...growth.values()].reduce((sum, bytes) => sum + bytes, 0);
  // The pack this commit carries is stored here; the others are asked of R2.
  const asking = adding.filter((id) => id !== pack?.id);
  const cost = { rows: SPEND_ROWS + 1 + 2 * items.length, reads: asking.length, index: growing };
  let receipt;
  if (pack) {
    const spent = await spendForPack(env, config, request, auth.sub, pack, cost);
    receipt = spent.receipt;
    await placePack(env, auth.sub, pack, spent, { index: growing });
  } else receipt = await spend(env, config, request, auth.sub, cost);
  const present = asking.length ? await heldByHead(env, auth.sub, asking) : new Set();
  if (pack) present.add(pack.id);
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
    // Packs may be left unreferenced by a replacement or a deletion: the cron looks.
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
      // ?1 account, ?2 the packs it adds: written only if none was just collected.
      const fresh = "NOT EXISTS (SELECT 1 FROM json_each(?2) j WHERE j.value IN (SELECT value FROM json_each(COALESCE((SELECT gc_doomed FROM sync_users WHERE account_id = ?1), '[]'))))";
      const rev = "(SELECT rev FROM sync_users WHERE account_id = ?1) - ?4";
      const values = [auth.sub, JSON.stringify(added.get(item.id)), item.id, count - 1 - position, item.deleted ? 1 : 0, item.size, item.chunksText, item.meta, device, now, item.packsText, item.placesText];
      if (item.baseRev === 0) {
        // baseRev 0: the item must not exist yet, not even as a deletion.
        statements.push(db.prepare(
          `INSERT INTO sync_items (account_id, item_id, rev, deleted, size, chunks, meta, device, updated_at, packs, places)
           SELECT ?1, ?3, ${rev}, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12 WHERE ${fresh}
           ON CONFLICT(account_id, item_id) DO NOTHING`,
        ).bind(...values));
      } else {
        statements.push(db.prepare(
          `UPDATE sync_items SET rev = ${rev}, deleted = ?5, size = ?6, chunks = ?7, meta = ?8, device = ?9, updated_at = ?10, packs = ?11, places = ?12
           WHERE account_id = ?1 AND item_id = ?3 AND rev = ?13 AND ${fresh}`,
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
const INDEX_BYTES_OF = `(SELECT COALESCE(SUM(${ROW_BYTES} + LENGTH(chunks) + LENGTH(packs) + LENGTH(places) + LENGTH(COALESCE(meta, ''))), 0) FROM sync_items WHERE sync_items.account_id = sync_users.account_id)`;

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

// Packs no live item points at are collected in two looks at least a day
// apart. A look lists the account's packs in R2 (counting its use again from
// them) and notes each unreferenced one with when it was first found so
// (gc_candidates); a pack found so a full day earlier, and uploaded a day
// ago or more (an upload waiting for its commit is never taken), is deleted.
// The same look counts the account's packs and its rows' space again.
// A commit takes the packs it adds off the candidates in its own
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
  for (const { account_id: account, rev, gc_candidates: saved, chunks: packs } of results || []) {
    // The day's listings are spent: the rest wait for tomorrow's.
    if (pages.left < pagesFor(packs)) break;
    const { results: live } = await db.prepare("SELECT DISTINCT j.value AS id FROM sync_items i, json_each(i.packs) j WHERE i.account_id = ? AND i.deleted = 0")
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
    pages.left -= await listAll(env.BLOBS, PACK_PREFIX(account), async (objects) => {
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
             AND d.value NOT IN (SELECT j.value FROM sync_items i, json_each(i.packs) j WHERE i.account_id = ?1 AND i.deleted = 0)),
         gc_candidates = ?3, used_bytes = ?4, gc_at = ?5,
         gc_due = CASE WHEN ?6 OR rev != ?7 THEN 1 ELSE 0 END,
         chunks = ?8, index_bytes = ${INDEX_BYTES_OF}
       WHERE account_id = ?1 RETURNING gc_doomed`,
    ).bind(account, JSON.stringify(doom), JSON.stringify(candidates), Math.max(0, used - planned), now, Object.keys(candidates).length ? 1 : 0, rev, Math.max(0, held - doom.length)).first();
    const doomed = idsIn(answer?.gc_doomed).map((id) => packKey(account, id));
    for (let at = 0; at < doomed.length; at += 1000) await env.BLOBS.delete(doomed.slice(at, at + 1000));
    deleted += doomed.length;
  }
  return deleted;
};

// A deleted account's packs, emptied out of R2.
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
