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
//      and only the chunks the account does not hold yet are uploaded; then a
//      commit points the items at their new chunk lists. Commits are sent as
//      the push goes, each small enough for one request of the server's
//      (items, new chunks, bytes), so a library met for the first time goes
//      up in steps: what a step committed is kept whatever stops the next
//      (the account's day of uploads, a dropped connection).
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
// never makes the same games again. That holds for a commit too, whatever
// was lost on the way:
//   - what a commit is about to send is written down first (`sent`), so when
//     the server applied it and only its answer was lost, the next pull
//     recognises the row as this device's own (same chunk list) and records
//     it, instead of taking it for another device's change;
//   - a new item's key is chosen once and kept (`keys`) until its commit is
//     answered, so a commit sent again names the same item, never a second;
//   - and a commit answered "someone changed it first" whose current row
//     holds exactly what was sent WAS the earlier attempt.
// A row this device cannot read (its
// description or chunks) is set aside and the run goes on past it (Sync now
// tries it again); a kind whose store cannot be listed sits the run out
// instead of looking empty. A commit the server refuses for missing chunks
// (the cron collected them meanwhile) uploads them and commits again.
//
// What this device remembers (localStorage, per account and vault): the last
// revision it pulled, for each item its kind, local id, revision, stamp
// and chunk list (the chunk lists are also how it knows which chunks the
// account already has), and what it sent that was not answered yet.
//
// `run({ push: false })` only receives (steps 1 and 2), and says what this
// device has of its own (`own`): status.js asks before a device's things
// first go up to an account.

import { itemIdFor, openMeta, randomBytes, sealMeta, toHex } from "../crypto.js";
import { cutItem, joinItem, openDownloaded, sealForUpload } from "./chunks.js";
import { SYNC_BACKUPS_KEY } from "../session.js";
import { QuotaError } from "./errors.js";

export { QuotaError };

const STATE_VERSION = 1;
const UPLOAD_BATCH_BYTES = 8 * 1024 * 1024;
const UPLOAD_BATCH_CHUNKS = 64;
const DOWNLOAD_BATCH = 64;
// One commit: inside what the server takes (cloud/src/sync.js: 24 items,
// 2,048 new chunks, 1 MB) and what its free plan's processor time and
// database queries allow. An item larger than this goes in a commit of its own.
const COMMIT_BATCH_BYTES = 512 * 1024;
const COMMIT_BATCH_ITEMS = 20;
const COMMIT_BATCH_CHUNKS = 500;
// (Its storage key is session.js's, which forgets the copies on signing out.)
const BACKUPS_KEY = SYNC_BACKUPS_KEY;
const BACKUPS_PER_KIND = 3;

export const syncStateKey = (accountId, vaultCheck) => `oh:sync:v1:${accountId}:${vaultCheck}`;

const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index]);

export const createSyncEngine = ({ sources, remote, keys, device = "", storage = globalThis.localStorage, stateKey, now = () => Date.now(), onProgress = () => {}, limits = {} }) => {
  const commitLimits = { items: limits.commitItems ?? COMMIT_BATCH_ITEMS, chunks: limits.commitChunks ?? COMMIT_BATCH_CHUNKS, bytes: limits.commitBytes ?? COMMIT_BATCH_BYTES };
  const byKind = new Map(sources.map((source) => [source.kind, source]));
  const order = sources.map((source) => source.kind);

  const load = () => {
    try {
      const value = JSON.parse(storage?.getItem(stateKey) || "null");
      if (value?.v === STATE_VERSION && value.items && typeof value.items === "object") return value;
    } catch {
      // a damaged state starts afresh: everything is compared again, nothing lost
    }
    return { v: STATE_VERSION, rev: 0, items: {}, pending: {}, failed: {}, sent: {}, keys: {} };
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
  // `push: false`: only receive; nothing of this device's goes up.
  const run = async ({ retryFailed = false, push = true } = {}) => {
    const state = load();
    state.pending ??= {};
    state.failed ??= {};
    state.sent ??= {};
    state.keys ??= {};
    try {
      return await runWith(state, { retryFailed, push });
    } finally {
      // Whatever happened, what was applied and committed stays recorded:
      // a run that failed partway never repeats it.
      persist(state);
    }
  };

  const runWith = async (state, { retryFailed, push }) => {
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
    // Whether a row is what this device itself sent (the same chunk list, or
    // the same deletion): its own commit, applied by the server.
    const isOwn = (sent, row) => Boolean(sent) && (sent.deleted ? Boolean(row.deleted) : !row.deleted && sameList(row.chunks, sent.chunks));
    const recordOwn = (sent, row) => {
      if (sent.deleted) delete state.items[row.id];
      else state.items[row.id] = { ...sent.local, rev: row.rev };
      if (sent.local) delete state.keys[`${sent.local.kind}\n${sent.local.localId}`];
      delete state.sent[row.id];
    };
    for (const row of rows.values()) {
      if (state.items[row.id]?.rev >= row.rev) {
        settled(row);
        continue;
      }
      // A commit of this device's whose answer never came: nothing to
      // download, nothing to merge, and no copy. Anything else under that id
      // means the commit did not stand as sent, and is handled as incoming.
      const sent = state.sent[row.id];
      if (sent) {
        if (isOwn(sent, row)) {
          recordOwn(sent, row);
          settled(row);
          continue;
        }
        delete state.sent[row.id];
      }
      if (row.deleted) {
        incoming.push({ row, meta: null });
        continue;
      }
      try {
        const meta = openMeta(keys, row.id, row.meta);
        // A new item this device was committing (its key is still kept) and
        // has no note of having sent: its own all the same. Its stamp is left
        // open, so the push below compares its content.
        const mine = state.items[row.id] ? null : Object.entries(state.keys).find(([, key]) => key === meta.key && itemIdFor(keys, meta.kind, key) === row.id);
        if (mine) {
          const [localKey] = mine;
          record(row.id, { kind: meta.kind, key: meta.key, localId: localKey.slice(localKey.indexOf("\n") + 1), rev: row.rev, chunks: row.chunks, stamp: "" });
          delete state.keys[localKey];
          settled(row);
          continue;
        }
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
        // The same content on both sides is no conflict, however it came
        // about (this device's own commit, come back without its note).
        if (!source.single && !(source.readBusy ? source.readBusy(local.localId) : false)) {
          let mine = null;
          try {
            mine = [...cutItem((await source.read(local)).parts, keys).chunks.keys()];
          } catch {
            mine = null;
          }
          if (mine && sameList(mine, row.chunks)) {
            record(row.id, { rev: row.rev, chunks: row.chunks, stamp: local.stamp, key: meta.key });
            return;
          }
        }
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

    // What this device has that the account does not (a run that only
    // receives says so, and stops here).
    if (!push) {
      const own = {};
      const known = knownByLocal();
      for (const source of sources) {
        if (unavailable.has(source.kind)) continue;
        for (const entry of lists.get(source.kind)?.values() ?? []) {
          if (known.has(`${source.kind}\n${entry.localId}`)) continue;
          if (source.single && source.isEmpty?.(entry.value)) continue;
          own[source.kind] = (own[source.kind] ?? 0) + 1;
        }
      }
      persist(state);
      report("done", { applied, pushed: 0 });
      return { applied, pushed: 0, own, notes, usage, waiting: Object.keys(state.pending).length, failed: Object.keys(state.failed).length };
    }

    // --- 3. Push ---
    report("checking-local");
    const held = new Set();
    for (const item of Object.values(state.items)) for (const id of item.chunks ?? []) held.add(id);
    let pushed = 0;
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

    // Commits, sent as the push goes. What is about to be sent is written
    // down first, and what the server answered is recorded at once.
    const conflicts = [];
    const missing = [];
    const localKeyOf = (entry) => (entry.local ? `${entry.local.kind}\n${entry.local.localId}` : "");
    const settle = (entry, result) => {
      // Answered: it was applied, or it was not. Either way no longer in doubt.
      delete state.sent[entry.item.id];
      if (result.ok) {
        if (entry.item.deleted) delete state.items[entry.item.id];
        else state.items[entry.item.id] = { ...entry.local, rev: result.rev };
        if (entry.local) delete state.keys[localKeyOf(entry)];
      } else if (result.conflict) conflicts.push({ entry, current: result.current });
      else if (Array.isArray(result.missing)) missing.push({ entry, ids: result.missing });
    };
    const commit = async (entries) => {
      for (const entry of entries) {
        state.sent[entry.item.id] = { deleted: Boolean(entry.item.deleted), chunks: entry.item.chunks ?? [], local: entry.local ?? null };
      }
      persist(state);
      const answer = await remote.commit(entries.map((entry) => entry.item), device);
      for (const [index, result] of (answer.results ?? []).entries()) if (entries[index]) settle(entries[index], result ?? {});
      persist(state);
      return answer;
    };
    let batch = [];
    let batchBytes = 0;
    let batchChunks = 0;
    const flushCommit = async () => {
      if (!batch.length) return;
      // A commit only names chunks the account holds.
      await flushUploads();
      const sending = batch;
      batch = [];
      batchBytes = 0;
      batchChunks = 0;
      await commit(sending);
    };
    // `adds`: the chunks the item's row does not point at yet.
    const stage = async (entry, adds = 0) => {
      const bytes = JSON.stringify(entry.item).length;
      if (batch.length && (batch.length >= commitLimits.items || batchBytes + bytes > commitLimits.bytes || batchChunks + adds > commitLimits.chunks)) await flushCommit();
      batch.push(entry);
      batchBytes += bytes;
      batchChunks += adds;
      pushed += 1;
      report("uploading", { staged: pushed });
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
        // A new item's key is chosen once and kept until its commit is
        // answered: sent again, it is the same item.
        const localKey = `${kind}\n${entry.localId}`;
        const key = item?.key ?? (source.single ? kind : (state.keys[localKey] ??= toHex(randomBytes(16))));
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
        const has = new Set(item?.revive ? [] : item?.chunks ?? []);
        await stage({
          item: { id, baseRev: item?.rev ?? 0, size, chunks: chunkIds, meta: sealMeta(keys, id, description) },
          local: { kind, key, localId: entry.localId, stamp: entry.stamp, chunks: chunkIds },
          entry,
        }, chunkIds.filter((chunkId) => !has.has(chunkId)).length);
      }
    }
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
      for (const id of ids) await stage({ item: { id, baseRev: state.items[id].rev ?? 0, deleted: true }, local: null });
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
      const before = missing.length;
      await commit([entry]);
      // Missing again: said, and left for the next sync.
      if (missing.length > before) notes.push({ kind: entry.local.kind, name: "", missing: missing.pop().ids.length });
    }

    // Someone else got there first: settle it as an incoming change (both
    // copies kept, or the newer one), then push this device's once more.
    for (const { entry, current } of [...conflicts]) {
      const id = entry.item.id;
      if (!current) {
        // Changed here, and the server no longer has its row at all (deleted
        // elsewhere so long ago that the row was cleared): forgotten as that
        // item, so the next sync pushes this device's copy as a new one.
        if (entry.local && entry.item.baseRev > 0) delete state.items[id];
        continue;
      }
      // The row holds exactly what this commit sent: an earlier attempt of
      // it was applied and never answered.
      if (isOwn({ deleted: Boolean(entry.item.deleted), chunks: entry.item.chunks ?? [] }, current)) {
        recordOwn({ deleted: Boolean(entry.item.deleted), local: entry.local }, current);
        continue;
      }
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
      // (A second conflict here is left for the next sync.)
      await commit([{ ...entry, item: { ...entry.item, baseRev: current.rev } }]);
    }
    // Every commit of this run was answered: nothing is in doubt any more.
    state.sent = {};

    report("done", { applied, pushed });
    return { applied, pushed, notes, usage, waiting: Object.keys(state.pending).length, failed: Object.keys(state.failed).length };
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
