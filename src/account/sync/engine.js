/*! Open Historia — one sync: what changed elsewhere comes in, what changed here goes out © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A sync, start to end (status.js decides when one runs: never per action):
//
//   1. Pull: the index rows that changed since this device last looked
//      (GET /v1/sync/index?since=). Usually none, one request.
//   2. Apply them, scenarios first (games name them): each row's description
//      is opened with the vault key, its chunks downloaded (only those this
//      device cannot make from its own copy: an unchanged local copy is cut
//      the same way, so its chunks are reused), opened, checked against their
//      ids and put together.
//   3. Push: every item whose stamp (its updatedAt, or its content for the
//      one-of-a-kind ones) moved since the last sync is read, cut into chunks,
//      and only the chunks the account does not hold yet are uploaded; then
//      one commit points the items at their new chunk lists.
//
// Nothing is ever lost silently. Each commit says which revision it builds
// on; when another device got there first, or both changed the same thing:
//   - a game, scenario or Workshop document keeps BOTH copies: this device's
//     stays as it is and is pushed, the other device's arrives beside it as
//     "<name> (from <device>)";
//   - settings and AI keys take the copy that reached the server first, and
//     this device's own is kept here (restorable from the Account screen);
//   - achievements merge.
// The game being played is never written under it; its changes wait for the
// main menu (`busy`).
//
// What this device remembers (localStorage, per account and vault): the last
// revision it pulled, and for each item its kind, local id, revision, stamp
// and chunk list. The chunk lists are also how it knows which chunks the
// account already has.

import { itemIdFor, openMeta, randomBytes, sealMeta, toHex } from "../crypto.js";
import { cutItem, joinItem, openDownloaded, sealForUpload } from "./chunks.js";

const STATE_VERSION = 1;
const UPLOAD_BATCH_BYTES = 8 * 1024 * 1024;
const UPLOAD_BATCH_CHUNKS = 64;
const DOWNLOAD_BATCH = 64;
const COMMIT_BATCH_BYTES = 4 * 1024 * 1024;
const COMMIT_BATCH_ITEMS = 150;
const BACKUPS_KEY = "oh:sync:replaced:v1";

export const syncStateKey = (accountId, vaultCheck) => `oh:sync:v1:${accountId}:${vaultCheck}`;

export class QuotaError extends Error {
  constructor(used, quota) {
    super("Your synced things have reached the space your account has.");
    this.used = used;
    this.quota = quota;
  }
}

const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index]);

export const createSyncEngine = ({ sources, remote, keys, device = "", storage = globalThis.localStorage, stateKey, now = () => Date.now(), onProgress = () => {} }) => {
  const byKind = new Map(sources.map((source) => [source.kind, source]));
  const order = sources.map((source) => source.kind);

  const load = () => {
    try {
      const value = JSON.parse(storage?.getItem(stateKey) || "null");
      if (value?.v === STATE_VERSION && value.items && typeof value.items === "object") return value;
    } catch {
      // a damaged state starts afresh: everything is compared again, nothing lost
    }
    return { v: STATE_VERSION, rev: 0, items: {}, pending: {} };
  };
  const persist = (state) => {
    try {
      storage?.setItem(stateKey, JSON.stringify(state));
    } catch {
      // full: the next sync compares everything again
    }
  };

  // A copy this device kept when another device's settings or keys replaced its own.
  const keepBackup = (kind, value) => {
    try {
      const list = JSON.parse(storage?.getItem(BACKUPS_KEY) || "[]");
      list.unshift({ kind, at: new Date(now()).toISOString(), value });
      storage?.setItem(BACKUPS_KEY, JSON.stringify(list.slice(0, 6)));
    } catch {
      // not kept
    }
  };

  const run = async () => {
    const state = load();
    state.pending ??= {};
    const notes = [];
    const report = (phase, extra = {}) => onProgress({ phase, ...extra });

    // --- 1. Pull ---
    report("checking");
    const rows = new Map(Object.entries(state.pending));
    let since = state.rev;
    let usage = null;
    for (;;) {
      const page = await remote.index(since);
      for (const row of page.items) rows.set(row.id, row);
      usage = { used: page.used, quota: page.quota, maxItem: page.maxItem };
      since = page.rev;
      if (!page.more) break;
    }
    state.pending = {};

    let lists = new Map();
    const relist = async () => {
      lists = new Map();
      for (const source of sources) {
        const entries = await source.list();
        lists.set(source.kind, new Map(entries.map((entry) => [entry.localId, entry])));
      }
    };
    await relist();
    const knownByLocal = () => {
      const map = new Map();
      for (const [id, item] of Object.entries(state.items)) map.set(`${item.kind}\n${item.localId}`, id);
      return map;
    };
    const localScenarioOf = (key) => Object.values(state.items).find((item) => item.kind === "scenario" && item.key === key)?.localId || "";
    const scenarioKeyOf = (localId) => Object.values(state.items).find((item) => item.kind === "scenario" && item.localId === localId)?.key || "";

    // Downloads `ids` (except those in `have`) and opens them.
    const fetchChunks = async (ids, have = new Map()) => {
      const plain = new Map(have);
      const needed = [...new Set(ids)].filter((id) => !plain.has(id));
      for (let at = 0; at < needed.length; at += DOWNLOAD_BATCH) {
        const batch = needed.slice(at, at + DOWNLOAD_BATCH);
        for (const { id, bytes } of await remote.download(batch)) plain.set(id, await openDownloaded(keys, id, bytes));
        report("downloading", { done: Math.min(needed.length, at + DOWNLOAD_BATCH), total: needed.length });
      }
      for (const id of needed) if (!plain.has(id)) throw new Error("Part of a synced item is missing on the server.");
      return plain;
    };

    // The remote row's parts, reusing what the local copy (unchanged since the
    // last sync) already holds.
    const partsOf = async (row, meta, reuseFrom = null) => {
      let have = new Map();
      if (reuseFrom) {
        try {
          have = cutItem((await reuseFrom.source.read(reuseFrom.entry)).parts, keys).chunks;
        } catch {
          have = new Map();
        }
      }
      return joinItem(meta.parts, await fetchChunks(row.chunks, have));
    };

    const renamed = (kind, parts, name) => {
      const out = { ...parts };
      try {
        if (kind === "game" && out.head) {
          const head = JSON.parse(out.head);
          out.head = JSON.stringify({ ...head, game: { ...(head.game ?? {}), name } });
        } else if (kind === "scenario" && out.head) {
          const head = JSON.parse(out.head);
          out.head = JSON.stringify({ ...head, scenario: { ...(head.scenario ?? {}), name } });
        } else if (kind === "workshop" && out.doc) {
          out.doc = JSON.stringify({ ...JSON.parse(out.doc), name });
        }
      } catch {
        // left as it came
      }
      return out;
    };

    const record = (id, fields) => {
      state.items[id] = { ...(state.items[id] ?? {}), ...fields };
    };

    // --- 2. Apply ---
    const rank = (row) => {
      const kind = state.items[row.id]?.kind ?? row.kindHint ?? "";
      const index = order.indexOf(kind);
      return index < 0 ? 0 : index;
    };
    const incoming = [...rows.values()]
      .filter((row) => !(state.items[row.id]?.rev >= row.rev))
      .map((row) => {
        if (row.deleted) return { row, meta: null };
        const meta = openMeta(keys, row.id, row.meta);
        return { row: { ...row, kindHint: meta.kind }, meta };
      })
      .sort((a, b) => rank(a.row) - rank(b.row));

    let applied = 0;
    const applyRow = async ({ row, meta }, { localWasChanged = null } = {}) => {
      const known = state.items[row.id];
      const kind = meta?.kind ?? known?.kind;
      const source = byKind.get(kind);
      if (!source) return;
      const local = known ? lists.get(kind)?.get(known.localId) ?? null : null;
      const localChanged = localWasChanged ?? Boolean(known && local && local.stamp !== known.stamp);
      if (local && source.busy(local.localId)) {
        state.pending[row.id] = row;
        return;
      }
      if (row.deleted) {
        if (!known) return;
        if (!local) {
          delete state.items[row.id];
          return;
        }
        if (localChanged && !source.single) {
          // Deleted there, changed here: this device's copy is pushed again.
          record(row.id, { rev: row.rev, revive: true });
          return;
        }
        await source.remove(local.localId);
        delete state.items[row.id];
        applied += 1;
        return;
      }
      const context = kind === "game" ? { scenarioId: localScenarioOf(meta.scenarioKey) || meta.scenarioId || "" } : {};
      if (known && local && !localChanged) {
        const parts = await partsOf(row, meta, { source, entry: local });
        await source.replace(local.localId, parts, context);
        record(row.id, { rev: row.rev, chunks: row.chunks, stamp: null, key: meta.key });
        applied += 1;
        return;
      }
      if (known && local && localChanged) {
        if (source.policy === "copy") {
          // Both changed: the other device's copy arrives beside this one,
          // under a name that says where it came from, and goes back up as an
          // item of its own. This device's copy keeps the item.
          const parts = renamed(kind, await partsOf(row, meta), source.copyName(meta.name || local.name, meta.device));
          await source.create(parts, context);
          record(row.id, { rev: row.rev, chunks: row.chunks });
          notes.push({ kind, name: meta.name || local.name, conflict: true });
        } else if (source.policy === "merge") {
          await source.replace(local.localId, await partsOf(row, meta), context);
          record(row.id, { rev: row.rev, chunks: row.chunks });
        } else {
          // The first to reach the server wins; this device's is kept here.
          keepBackup(kind, local.value ?? null);
          await source.replace(local.localId, await partsOf(row, meta), context);
          record(row.id, { rev: row.rev, chunks: row.chunks, stamp: null });
          notes.push({ kind, replaced: true });
        }
        applied += 1;
        return;
      }
      // New to this device (or deleted here before the other device changed it:
      // the change wins over a deletion nobody synced).
      if (source.single) {
        const mine = lists.get(kind)?.get(kind);
        if (mine && source.policy === "newer" && known === undefined && mine.value && JSON.stringify(mine.value) !== "{}") keepBackup(kind, mine.value);
        await source.replace(kind, await partsOf(row, meta), context);
        record(row.id, { kind, key: meta.key, localId: kind, rev: row.rev, chunks: row.chunks, stamp: null });
        applied += 1;
        return;
      }
      const localId = await source.create(await partsOf(row, meta), context);
      if (localId) record(row.id, { kind, key: meta.key, localId, rev: row.rev, chunks: row.chunks, stamp: null });
      applied += 1;
    };

    for (const entry of incoming) {
      report("applying", { done: applied, total: incoming.length });
      await applyRow(entry);
    }
    if (applied) await relist();
    // What was just written here is what the server holds: its stamp now.
    for (const [id, item] of Object.entries(state.items)) {
      if (item.stamp === null) {
        const entry = lists.get(item.kind)?.get(item.localId);
        if (entry) state.items[id].stamp = entry.stamp;
        else delete state.items[id];
      }
    }

    // --- 3. Push ---
    report("checking-local");
    const held = new Set();
    for (const item of Object.values(state.items)) for (const id of item.chunks ?? []) held.add(id);
    const staged = [];
    const known = knownByLocal();
    const seenLocal = new Set();
    let queue = [];
    let queueBytes = 0;
    const flushUploads = async () => {
      if (!queue.length) return;
      const batch = queue;
      queue = [];
      queueBytes = 0;
      const answer = await remote.upload(await Promise.all(batch.map(async ({ id, plain }) => ({ id, bytes: await sealForUpload(keys, id, plain) }))));
      if (answer?.quota !== undefined) usage = { ...usage, used: answer.used, quota: answer.quota };
      for (const { id } of batch) held.add(id);
    };

    for (const kind of order) {
      const source = byKind.get(kind);
      for (const entry of lists.get(kind)?.values() ?? []) {
        seenLocal.add(`${kind}\n${entry.localId}`);
        const itemId = known.get(`${kind}\n${entry.localId}`);
        const item = itemId ? state.items[itemId] : null;
        if (item && item.stamp === entry.stamp && !item.revive) continue;
        if (item && source.busy(entry.localId) && kind !== "game") continue;
        const { meta, parts } = await source.read(entry);
        const cut = cutItem(parts, keys);
        const chunkIds = [...cut.chunks.keys()];
        if (item && sameList(item.chunks, chunkIds) && !item.revive) {
          item.stamp = entry.stamp;
          continue;
        }
        const size = cut.manifest.reduce((sum, part) => sum + part.size, 0);
        if (usage?.maxItem && size > usage.maxItem) {
          notes.push({ kind, name: meta.name, tooLarge: true, size });
          continue;
        }
        const key = item?.key ?? (source.single ? kind : toHex(randomBytes(16)));
        const id = itemId ?? itemIdFor(keys, kind, key);
        for (const [chunkId, plain] of cut.chunks) {
          if (held.has(chunkId)) continue;
          queue.push({ id: chunkId, plain });
          queueBytes += plain.length;
          if (queue.length >= UPLOAD_BATCH_CHUNKS || queueBytes >= UPLOAD_BATCH_BYTES) await flushUploads();
        }
        const description = {
          kind,
          key,
          name: meta.name || "",
          device,
          at: new Date(now()).toISOString(),
          parts: cut.manifest,
          ...(kind === "game" ? { scenarioKey: scenarioKeyOf(meta.scenarioId), scenarioId: meta.scenarioId } : {}),
        };
        staged.push({
          item: { id, baseRev: item?.rev ?? 0, size, chunks: chunkIds, meta: sealMeta(keys, id, description) },
          local: { kind, key, localId: entry.localId, stamp: entry.stamp, chunks: chunkIds },
        });
        report("uploading", { staged: staged.length });
      }
    }
    await flushUploads();
    // Gone from this device since the last sync: gone everywhere (each device
    // keeps a deleted game a while under Recently deleted, as it always has).
    // A store that suddenly lists none or few of what it had is far likelier
    // to have failed to read than to have been emptied by the player, so a
    // kind that lost more than half of three or more is left alone and said.
    const gone = new Map();
    for (const [id, item] of Object.entries(state.items)) {
      const source = byKind.get(item.kind);
      if (!source || source.single || seenLocal.has(`${item.kind}\n${item.localId}`)) continue;
      gone.set(item.kind, [...(gone.get(item.kind) ?? []), id]);
    }
    for (const [kind, ids] of gone) {
      const had = Object.values(state.items).filter((item) => item.kind === kind).length;
      if (had >= 3 && ids.length * 2 > had) {
        notes.push({ kind, deletionsHeld: ids.length });
        continue;
      }
      for (const id of ids) staged.push({ item: { id, baseRev: state.items[id].rev ?? 0, deleted: true }, local: null });
    }

    // Commits in batches small enough for one request each.
    const conflicts = [];
    let batch = [];
    let batchBytes = 0;
    const flushCommit = async () => {
      if (!batch.length) return;
      const sending = batch;
      batch = [];
      batchBytes = 0;
      const answer = await remote.commit(sending.map((entry) => entry.item), device);
      for (const [index, result] of answer.results.entries()) {
        const entry = sending[index];
        if (result.ok) {
          if (entry.item.deleted) delete state.items[entry.item.id];
          else state.items[entry.item.id] = { ...entry.local, rev: result.rev };
        } else if (result.conflict) conflicts.push({ entry, current: result.current });
      }
    };
    for (const entry of staged) {
      const bytes = JSON.stringify(entry.item).length;
      if (batch.length >= COMMIT_BATCH_ITEMS || batchBytes + bytes > COMMIT_BATCH_BYTES) await flushCommit();
      batch.push(entry);
      batchBytes += bytes;
    }
    await flushCommit();

    // Someone else got there first: settle it as an incoming change (both
    // copies kept, or the newer one), then push this device's once more.
    for (const { entry, current } of conflicts) {
      if (!current) continue;
      const meta = current.deleted ? null : openMeta(keys, current.id, current.meta);
      if (entry.local) record(current.id, { ...entry.local, rev: state.items[current.id]?.rev ?? 0, stamp: entry.local.stamp });
      await applyRow({ row: current, meta }, { localWasChanged: true });
      // Only a copy-keeping kind pushes its own again: for settings and keys
      // the other device's copy won, and achievements merged here go up next time.
      if (entry.item.deleted || byKind.get(entry.local?.kind)?.policy !== "copy") continue;
      const retry = await remote.commit([{ ...entry.item, baseRev: current.rev }], device);
      const result = retry.results[0];
      if (result?.ok) state.items[entry.item.id] = { ...entry.local, rev: result.rev };
    }

    // Only as far as was PULLED: a commit's revision may have skipped another
    // device's change made meanwhile, which the next pull must still see.
    state.rev = since;
    persist(state);
    report("done", { applied, pushed: staged.length });
    return { applied, pushed: staged.length, notes, usage, waiting: Object.keys(state.pending).length };
  };

  return { run, load };
};

export const readReplacedBackups = (storage = globalThis.localStorage) => {
  try {
    return JSON.parse(storage?.getItem(BACKUPS_KEY) || "[]");
  } catch {
    return [];
  }
};
