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
//   - settings and AI keys merge, setting by setting and AI connection by
//     connection, against what this device last synced: a change on one side
//     wins, a removal on one side goes, and only where both changed the same
//     setting does the copy that reached the server first win, this device's
//     being kept here (restorable from the Account screen). A device meeting
//     the account for the first time adds what it has and loses nothing;
//   - achievements merge.
// The game loaded on this device (being played, or behind the menu) is never
// written under (`busy`): what arrives for it waits until another game is
// opened or it is left. The game being PLAYED is not even read (`readBusy`):
// a sync mid-turn would mix two turns' files.
//
// Nothing is repeated or wedged when part of a run fails: what was applied is
// recorded at once and kept whatever happens, so a run that fails partway
// never makes the same games again; a row this device cannot read (its
// description or chunks) is set aside and the run goes on past it (Sync now
// tries it again); a kind whose store cannot be listed sits the run out
// instead of looking empty. A commit the server refuses for missing chunks
// (the cron collected them meanwhile) uploads them and commits again.
//
// What this device remembers (localStorage, per account and vault): the last
// revision it pulled, and for each item its kind, local id, revision, stamp
// and chunk list. The chunk lists are also how it knows which chunks the
// account already has.

import { itemIdFor, openMeta, randomBytes, sealMeta, toHex } from "../crypto.js";
import { cutItem, joinItem, openDownloaded, sealForUpload } from "./chunks.js";
import { QuotaError } from "./errors.js";

export { QuotaError };

const STATE_VERSION = 1;
const UPLOAD_BATCH_BYTES = 8 * 1024 * 1024;
const UPLOAD_BATCH_CHUNKS = 64;
const DOWNLOAD_BATCH = 64;
const COMMIT_BATCH_BYTES = 4 * 1024 * 1024;
const COMMIT_BATCH_ITEMS = 150;
const BACKUPS_KEY = "oh:sync:replaced:v1";
const BACKUPS_PER_KIND = 3;

export const syncStateKey = (accountId, vaultCheck) => `oh:sync:v1:${accountId}:${vaultCheck}`;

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
    return { v: STATE_VERSION, rev: 0, items: {}, pending: {}, failed: {} };
  };
  const persist = (state) => {
    try {
      storage?.setItem(stateKey, JSON.stringify(state));
    } catch {
      // full: the next sync compares everything again
    }
  };

  // A copy this device kept when another device's settings or keys replaced
  // its own: the last few of each kind, so one kind never pushes out another's.
  const keepBackup = (kind, value) => {
    try {
      const list = JSON.parse(storage?.getItem(BACKUPS_KEY) || "[]");
      list.unshift({ kind, at: new Date(now()).toISOString(), value });
      const counts = new Map();
      const kept = list.filter((entry) => {
        counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
        return counts.get(entry.kind) <= BACKUPS_PER_KIND;
      });
      storage?.setItem(BACKUPS_KEY, JSON.stringify(kept));
    } catch {
      // not kept
    }
  };

  // `retryFailed` (Sync now): the rows set aside as unreadable are tried again.
  const run = async ({ retryFailed = false } = {}) => {
    const state = load();
    state.pending ??= {};
    state.failed ??= {};
    try {
      return await runWith(state, { retryFailed });
    } finally {
      // Whatever happened, what was applied and committed stays recorded:
      // a run that failed partway never repeats it.
      persist(state);
    }
  };

  const runWith = async (state, { retryFailed }) => {
    const notes = [];
    const report = (phase, extra = {}) => onProgress({ phase, ...extra });
    const stampOf = (source, value) => (source?.stampOf ? source.stampOf(value) : JSON.stringify(value));

    // --- 1. Pull ---
    report("checking");
    const rows = new Map(Object.entries(state.pending));
    for (const [id, row] of Object.entries(state.failed)) {
      if ((retryFailed || !row.manual) && !rows.has(id)) {
        const { manual: _manual, ...plain } = row;
        rows.set(id, plain);
      }
    }
    let since = state.rev;
    let usage = null;
    for (;;) {
      const page = await remote.index(since);
      for (const row of page.items) rows.set(row.id, row);
      usage = { used: page.used, quota: page.quota, maxItem: page.maxItem };
      since = page.rev;
      if (!page.more) break;
    }

    // A kind whose store cannot be listed (a failed read) sits this run out:
    // read as empty, it would look as if everything in it had been deleted.
    const unavailable = new Set();
    let lists = new Map();
    const relist = async () => {
      lists = new Map();
      for (const source of sources) {
        try {
          const entries = await source.list();
          lists.set(source.kind, new Map(entries.map((entry) => [entry.localId, entry])));
          unavailable.delete(source.kind);
        } catch (error) {
          console.warn(`[sync] ${source.kind} could not be listed:`, error?.message || error);
          unavailable.add(source.kind);
        }
      }
    };
    await relist();
    for (const kind of unavailable) notes.push({ unavailable: kind });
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
      for (const id of needed) if (!plain.has(id)) throw Object.assign(new Error("Part of a synced item is missing on the server."), { unreadable: true });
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
    // A row that cannot be applied here is set aside, and the run goes on:
    // one bad row never stops every sync after it. What the server holds
    // that cannot be read (its description, its chunks) is tried again only
    // on Sync now (it would be downloaded again for nothing); a failure here
    // (a store that refused a write) is tried again at every run.
    let unreadable = 0;
    const setAside = (row, error, { unreadable: bad = Boolean(error?.unreadable) } = {}) => {
      console.warn("[sync] a synced item could not be applied:", error?.message || error);
      state.failed[row.id] = bad ? { ...row, manual: true } : row;
      delete state.pending[row.id];
      unreadable += 1;
    };
    // Handled (applied, or nothing to do): no longer waiting or set aside.
    const settled = (row) => {
      delete state.pending[row.id];
      if (!(state.failed[row.id]?.rev > row.rev)) delete state.failed[row.id];
    };
    const incoming = [];
    for (const row of rows.values()) {
      if (state.items[row.id]?.rev >= row.rev) {
        settled(row);
        continue;
      }
      if (row.deleted) {
        incoming.push({ row, meta: null });
        continue;
      }
      try {
        const meta = openMeta(keys, row.id, row.meta);
        incoming.push({ row: { ...row, kindHint: meta.kind }, meta });
      } catch (error) {
        setAside(row, error, { unreadable: true });
      }
    }
    incoming.sort((a, b) => rank(a.row) - rank(b.row));

    let applied = 0;
    const applyRow = async ({ row, meta }, { localWasChanged = null } = {}) => {
      const known = state.items[row.id];
      const kind = meta?.kind ?? known?.kind;
      const source = byKind.get(kind);
      if (!source) {
        settled(row);
        return;
      }
      // Its store could not be listed: it waits for a run that can.
      if (unavailable.has(kind)) {
        state.pending[row.id] = row;
        return;
      }
      const local = known ? lists.get(kind)?.get(known.localId) ?? null : null;
      const localChanged = localWasChanged ?? Boolean(known && local && local.stamp !== known.stamp);
      if (local && source.busy(local.localId)) {
        state.pending[row.id] = row;
        return;
      }
      settled(row);
      if (row.deleted) {
        if (!known) return;
        if (!local) {
          delete state.items[row.id];
          return;
        }
        if (localChanged && !source.single) {
          // Deleted there, changed here: this device's copy is pushed again,
          // every chunk of it: the cron may have collected the old ones.
          record(row.id, { rev: row.rev, revive: true, chunks: [] });
          return;
        }
        await source.remove(local.localId);
        delete state.items[row.id];
        applied += 1;
        return;
      }
      const context = kind === "game" ? { scenarioId: localScenarioOf(meta.scenarioKey) || meta.scenarioId || "" } : {};
      // Settings and AI keys: merged against what this device last synced
      // (its stamp), never replaced whole. The record keeps the SERVER's
      // value as the stamp, so a merge that differs from it goes back up.
      if (source.single && source.merge) {
        const mine = lists.get(kind)?.get(kind) ?? null;
        const parts = await partsOf(row, meta, mine && known && !localChanged ? { source, entry: mine } : null);
        const theirs = JSON.parse(parts.value || "null");
        let base = null;
        try {
          base = known?.stamp ? JSON.parse(known.stamp) : null;
        } catch {
          base = null;
        }
        const { value, overwritten } = source.merge({ base, local: mine?.value ?? null, remote: theirs });
        if (overwritten && mine?.value) {
          keepBackup(kind, mine.value);
          notes.push({ kind, replaced: true });
        }
        if (stampOf(source, value) !== stampOf(source, mine?.value ?? null)) await source.replace(kind, { value: JSON.stringify(value) }, context);
        record(row.id, { kind, key: meta.key, localId: kind, rev: row.rev, chunks: row.chunks, stamp: stampOf(source, theirs) });
        applied += 1;
        return;
      }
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
      try {
        await applyRow(entry);
      } catch (error) {
        setAside(entry.row, error);
      }
      // Recorded as it happens: a page closed mid-run repeats nothing.
      persist(state);
    }
    // Everything pulled is applied, waiting (pending) or set aside (failed):
    // the next pull starts after it, whatever the push below does.
    state.rev = since;
    persist(state);
    if (unreadable) notes.push({ unreadable });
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
      if (unavailable.has(kind)) continue;
      for (const entry of lists.get(kind)?.values() ?? []) {
        seenLocal.add(`${kind}\n${entry.localId}`);
        const itemId = known.get(`${kind}\n${entry.localId}`);
        const item = itemId ? state.items[itemId] : null;
        if (item && item.stamp === entry.stamp && !item.revive) continue;
        // Not read while it is being played (a sync mid-turn would mix two
        // turns' files), synced or not yet; and not pushed over a newer row
        // this device could not read (it would only conflict again).
        if (source.readBusy ? source.readBusy(entry.localId) : source.busy(entry.localId)) continue;
        if (itemId && state.failed[itemId]) continue;
        // A one-of-a-kind item with nothing in it never goes up as the
        // account's first copy (a new device's empty keys or settings).
        if (!item && source.single && source.isEmpty?.(entry.value)) continue;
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
          entry,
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
      if (!source || source.single || unavailable.has(item.kind) || seenLocal.has(`${item.kind}\n${item.localId}`)) continue;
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
    const missing = [];
    let batch = [];
    let batchBytes = 0;
    const settle = (entry, result) => {
      if (result.ok) {
        if (entry.item.deleted) delete state.items[entry.item.id];
        else state.items[entry.item.id] = { ...entry.local, rev: result.rev };
      } else if (result.conflict) conflicts.push({ entry, current: result.current });
      else if (Array.isArray(result.missing)) missing.push({ entry, ids: result.missing });
    };
    const flushCommit = async () => {
      if (!batch.length) return;
      const sending = batch;
      batch = [];
      batchBytes = 0;
      const answer = await remote.commit(sending.map((entry) => entry.item), device);
      for (const [index, result] of answer.results.entries()) settle(sending[index], result);
    };
    for (const entry of staged) {
      const bytes = JSON.stringify(entry.item).length;
      if (batch.length >= COMMIT_BATCH_ITEMS || batchBytes + bytes > COMMIT_BATCH_BYTES) await flushCommit();
      batch.push(entry);
      batchBytes += bytes;
    }
    await flushCommit();

    // Chunks this device thought the account held, which it does not (the
    // cron collected them while nothing pointed at them): read the item
    // again, upload those, and commit once more.
    for (const { entry, ids } of missing) {
      for (const id of ids) held.delete(id);
      const source = byKind.get(entry.local.kind);
      const cut = cutItem((await source.read(entry.entry)).parts, keys);
      const wanted = new Set(ids);
      for (const [chunkId, plain] of cut.chunks) if (wanted.has(chunkId)) queue.push({ id: chunkId, plain });
      await flushUploads();
      const answer = await remote.commit([entry.item], device);
      const result = answer.results[0] ?? {};
      if (result.missing) notes.push({ kind: entry.local.kind, name: "", missing: result.missing.length });
      else settle(entry, result);
    }

    // Someone else got there first: settle it as an incoming change (both
    // copies kept, or the newer one), then push this device's once more.
    for (const { entry, current } of conflicts) {
      if (!current) continue;
      let meta = null;
      try {
        meta = current.deleted ? null : openMeta(keys, current.id, current.meta);
        if (entry.local) record(current.id, { ...entry.local, rev: state.items[current.id]?.rev ?? 0, stamp: entry.local.stamp });
        await applyRow({ row: current, meta }, { localWasChanged: true });
      } catch (error) {
        setAside(current, error, { unreadable: !meta && !current.deleted ? true : undefined });
        continue;
      }
      // Only a copy-keeping kind pushes its own again: settings and keys
      // merged here, and achievements, go up next time.
      if (entry.item.deleted || byKind.get(entry.local?.kind)?.policy !== "copy") continue;
      const retry = await remote.commit([{ ...entry.item, baseRev: current.rev }], device);
      const result = retry.results[0];
      if (result?.ok) state.items[entry.item.id] = { ...entry.local, rev: result.rev };
    }

    report("done", { applied, pushed: staged.length });
    return { applied, pushed: staged.length, notes, usage, waiting: Object.keys(state.pending).length, failed: Object.keys(state.failed).length };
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
