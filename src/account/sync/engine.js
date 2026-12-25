/*! Open Historia — one sync: what changed elsewhere comes in, what changed here goes out © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A sync, start to end. One runs when the player presses Sync (status.js), and
// never by itself:
//
//   1. Pull: the index rows that changed since this device last looked
//      (GET /v1/sync/index?since=). Usually none, one request.
//   2. Apply them, scenarios first (games name them): each row's description
//      is opened with the vault key, the packs that hold its chunks downloaded
//      (only for chunks this device cannot make from its own copy: an
//      unchanged local copy is cut the same way, so its chunks are reused),
//      the chunks opened, checked against their ids and put together.
//   3. Push: every item whose stamp (its updatedAt, or its content for the
//      one-of-a-kind ones) moved since the last sync is read and cut into
//      chunks; the chunks the account does not hold yet are sealed into ONE
//      pack, which goes up with the commit that points the items at their new
//      chunk lists. So an ordinary sync is two requests (the index, and the
//      commit with its pack) and one object written to storage, where each
//      chunk used to be an object of its own. Commits are sent as the push
//      goes, each small enough for one request of the server's (items,
//      bytes), and a pack is cut at PACK_BYTES, so a library met for the first
//      time goes up in steps: what a step committed is kept whatever stops
//      the next (the account's day of uploads, a dropped connection).
//
// Packs, and what keeps them worth their space. A pack is deleted by the
// server only when no item points at any chunk in it, so a pack that is
// mostly dead chunks would hold its space for the sake of a few live ones.
// The device prevents that itself: when it pushes an item, a chunk is taken
// from an old pack only if at least half of that pack's chunks would still be
// in use; otherwise the chunk goes up again in the new pack. And an item that
// did not change, but whose chunks sit in such a pack, is moved the same way
// (a bounded amount each sync), into a pack apart from what changed, so that
// a game played every day and the settings beside it do not share a pack
// twice. So the account never holds much more than twice what its items
// take, and usually far less.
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
// A pack that went up whose commit never did is remembered (`uploaded`), and
// the next sync points at it instead of sending it again.
// A row this device cannot read (its
// description or chunks) is set aside and the run goes on past it (the next
// press tries it again); a kind whose store cannot be listed sits the run out
// instead of looking empty. A commit the server refuses for missing packs
// (the cron collected them meanwhile) uploads those chunks again and commits
// again.
//
// Devices drift further apart when sync is a button, so a device that is
// BEHIND must never push over newer work: an item whose newer row could not
// be applied yet (it waits for the loaded game to be left, or could not be
// read) is not pushed at all until it has been, and a conflict that could not
// be settled here is not pushed over either.
//
// What this device remembers (localStorage, per account and vault): the last
// revision it pulled, for each item its kind, local id, revision, stamp,
// chunk list and where each chunk is (which is also how it knows which chunks
// the account already has), what it sent that was not answered yet, and the
// packs it uploaded lately.
//
// What the community hub already holds is not uploaded (hubReference.js): a
// scenario that is still exactly a community post's file travels as a
// reference, which the other device restores from the hub itself. When it
// cannot (the post was updated or is gone), nothing else is put in its place:
// the row is set aside and said, and the item is marked in the account
// (`refuted`, in its sealed description), so the device that still has the
// scenario uploads its own copy at its next sync.
//
// `run({ push: false })` only receives (steps 1 and 2), and says what this
// device has of its own (`own`): status.js asks before a device's things
// first go up to an account.
//
// `localChanges()` asks the server nothing: what on this device differs from
// what it last synced, by kind. The Sync button says it ("2 games to send").

import { itemIdFor, openMeta, packIdFor, randomBytes, sealMeta, toHex } from "../crypto.js";
import { encodeFrames } from "../wire.js";
import { cutItem, joinItem, openDownloaded, sealForUpload } from "./chunks.js";
import { SYNC_BACKUPS_KEY } from "../session.js";
import { QuotaError } from "./errors.js";

export { QuotaError };

const STATE_VERSION = 1;
// One pack: the chunks (before sealing) it is cut at. The server takes packs
// up to 24 MB and 1,024 chunks (cloud/src/sync.js); a pack is one request.
const PACK_BYTES = 8 * 1024 * 1024;
const PACK_CHUNKS = 512;
const DOWNLOAD_PACKS = 4;
// Downloaded packs kept in memory through a run, for the items after the one
// they were asked for.
const FETCHED_KEPT_BYTES = 64 * 1024 * 1024;
// The packs one item's chunks may be spread over (the server takes 48).
const ITEM_PACKS = 32;
// A pack uploaded and not yet named by a commit is pointed at this long (the
// cron collects one a day after it finds it unreferenced).
const UPLOADED_KEPT_MS = 12 * 3600 * 1000;
// Unchanged items moved out of mostly dead packs, each sync: at most this much.
const REPACK_BYTES = 16 * 1024 * 1024;
// One commit: inside what the server takes (cloud/src/sync.js: 24 items,
// 1 MB) and what its free plan's processor time and database queries allow.
// An item larger than this goes in a commit of its own.
const COMMIT_BATCH_BYTES = 512 * 1024;
const COMMIT_BATCH_ITEMS = 20;
// (Its storage key is session.js's, which forgets the copies on signing out.)
const BACKUPS_KEY = SYNC_BACKUPS_KEY;
const BACKUPS_PER_KIND = 3;

export const syncStateKey = (accountId, vaultCheck) => `oh:sync:v1:${accountId}:${vaultCheck}`;

const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => value === b[index]);

// A row's chunks and where they are, as this device records them.
const placesOf = (row) => ({ chunks: row.chunks ?? [], packs: row.packs ?? [], counts: row.counts ?? [], at: row.at ?? [] });
// (chunk id, pack id, how many chunks that pack was made with) for each chunk.
const eachPlace = (item, visit) => {
  for (const [index, id] of (item?.chunks ?? []).entries()) {
    const pack = item.packs?.[item.at?.[index]];
    if (pack) visit(id, pack, Number(item.counts?.[item.at[index]]) || 1);
  }
};

export const createSyncEngine = ({ sources, remote, keys, device = "", storage = globalThis.localStorage, stateKey, now = () => Date.now(), onProgress = () => {}, limits = {} }) => {
  const commitLimits = { items: limits.commitItems ?? COMMIT_BATCH_ITEMS, bytes: limits.commitBytes ?? COMMIT_BATCH_BYTES };
  const packLimits = { bytes: limits.packBytes ?? PACK_BYTES, chunks: limits.packChunks ?? PACK_CHUNKS };
  const byKind = new Map(sources.map((source) => [source.kind, source]));
  const order = sources.map((source) => source.kind);

  const load = () => {
    try {
      const value = JSON.parse(storage?.getItem(stateKey) || "null");
      if (value?.v === STATE_VERSION && value.items && typeof value.items === "object") return value;
    } catch {
      // a damaged state starts afresh: everything is compared again, nothing lost
    }
    return { v: STATE_VERSION, rev: 0, items: {}, pending: {}, failed: {}, sent: {}, keys: {}, uploaded: {}, refuted: {} };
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

  // `retryFailed` (a press of Sync): the rows set aside as unreadable are tried again.
  // `push: false`: only receive; nothing of this device's goes up.
  const run = async ({ retryFailed = false, push = true } = {}) => {
    const state = load();
    state.pending ??= {};
    state.failed ??= {};
    state.sent ??= {};
    state.keys ??= {};
    state.uploaded ??= {};
    state.refuted ??= {};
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
    // (A scenario going up in this same push has its key already, though its
    // commit is not answered yet: a game sent with it names it all the same.)
    const scenarioKeyOf = (localId) => Object.values(state.items).find((item) => item.kind === "scenario" && item.localId === localId)?.key || state.keys[`scenario
${localId}`] || "";

    // The row's chunks (except those in `have`), from the packs that hold
    // them, opened. A pack's other chunks are passed over unopened.
    const fetched = { packs: new Set(), sealed: new Map(), bytes: 0 };
    // A pack downloaded for one item is kept for the items after it (a first
    // sync's pack holds many items): each pack comes down once a run.
    const fetchChunks = async (row, have = new Map()) => {
      const plain = new Map(have);
      const needed = new Set((row.chunks ?? []).filter((id) => !plain.has(id)));
      const packs = new Set();
      eachPlace(row, (id, pack) => {
        if (needed.has(id) && !fetched.packs.has(pack)) packs.add(pack);
      });
      const list = [...packs];
      for (let at = 0; at < list.length; at += DOWNLOAD_PACKS) {
        const asked = list.slice(at, at + DOWNLOAD_PACKS);
        if (fetched.bytes > FETCHED_KEPT_BYTES) {
          // Enough kept: start over (a pack dropped here is asked for again).
          fetched.packs.clear();
          fetched.sealed.clear();
          fetched.bytes = 0;
        }
        for (const { id, bytes } of await remote.download(asked)) {
          fetched.sealed.set(id, bytes);
          fetched.bytes += bytes.length;
        }
        for (const pack of asked) fetched.packs.add(pack);
        report("downloading", { done: Math.min(list.length, at + DOWNLOAD_PACKS), total: list.length });
      }
      for (const id of needed) if (fetched.sealed.has(id)) plain.set(id, await openDownloaded(keys, id, fetched.sealed.get(id)));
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
      return joinItem(meta.parts, await fetchChunks(row, have));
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
    // when Sync is pressed (it would be downloaded again for nothing); a failure here
    // (a store that refused a write) is tried again at every run.
    let unreadable = 0;
    // References the hub could not restore (`hub`: "changed", "gone" or
    // "unreachable"), to be said, and for the first two told to the account.
    const refuting = [];
    const setAside = (row, error, { unreadable: bad = Boolean(error?.unreadable), meta = null } = {}) => {
      console.warn("[sync] a synced item could not be applied:", error?.message || error);
      state.failed[row.id] = bad ? { ...row, manual: true } : row;
      delete state.pending[row.id];
      if (error?.hub) {
        notes.push({ kind: meta?.kind ?? "scenario", name: meta?.name ?? "", hub: error.hub });
        if (meta && error.hub !== "unreachable") refuting.push({ row, meta, reason: error.hub });
        return;
      }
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
          record(row.id, { kind: meta.kind, key: meta.key, localId: localKey.slice(localKey.indexOf("\n") + 1), rev: row.rev, ...placesOf(row), stamp: "" });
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
      // A device could not restore this item's reference from the hub. On
      // another device that has the thing itself, nothing is downloaded or
      // written: it is marked, and the push below uploads its own copy. On a
      // device that has not (or on the one that said so), it waits for that
      // upload, and nothing of its own is pushed over it meanwhile.
      if (meta?.refuted) {
        if (known && state.refuted[row.id] !== row.rev) {
          settled(row);
          record(row.id, { rev: row.rev, ...placesOf(row), byValue: true, stamp: "" });
        } else {
          state.failed[row.id] = { ...row, manual: true };
          delete state.pending[row.id];
          notes.push({ kind, name: meta.name || "", hub: "waiting" });
        }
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
          record(row.id, { rev: row.rev, revive: true, chunks: [], packs: [], counts: [], at: [] });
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
        record(row.id, { kind, key: meta.key, localId: kind, rev: row.rev, ...placesOf(row), stamp: stampOf(source, theirs) });
        applied += 1;
        return;
      }
      if (known && local && !localChanged) {
        const parts = await partsOf(row, meta, { source, entry: local });
        await source.replace(local.localId, parts, context);
        record(row.id, { rev: row.rev, ...placesOf(row), stamp: null, key: meta.key });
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
            record(row.id, { rev: row.rev, ...placesOf(row), stamp: local.stamp, key: meta.key });
            return;
          }
        }
        if (source.policy === "copy") {
          // Both changed: the other device's copy arrives beside this one,
          // under a name that says where it came from, and goes back up as an
          // item of its own. This device's copy keeps the item.
          const parts = renamed(kind, await partsOf(row, meta), source.copyName(meta.name || local.name, meta.device));
          await source.create(parts, context);
          record(row.id, { rev: row.rev, ...placesOf(row) });
          notes.push({ kind, name: meta.name || local.name, copy: source.copyName(meta.name || local.name, meta.device), conflict: true });
        } else if (source.policy === "merge") {
          await source.replace(local.localId, await partsOf(row, meta), context);
          record(row.id, { rev: row.rev, ...placesOf(row) });
        } else {
          // The first to reach the server wins; this device's is kept here.
          keepBackup(kind, local.value ?? null);
          await source.replace(local.localId, await partsOf(row, meta), context);
          record(row.id, { rev: row.rev, ...placesOf(row), stamp: null });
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
        record(row.id, { kind, key: meta.key, localId: kind, rev: row.rev, ...placesOf(row), stamp: null });
        applied += 1;
        return;
      }
      const localId = await source.create(await partsOf(row, meta), context);
      if (localId) record(row.id, { kind, key: meta.key, localId, rev: row.rev, ...placesOf(row), stamp: null });
      applied += 1;
    };

    for (const entry of incoming) {
      report("applying", { done: applied, total: incoming.length });
      try {
        await applyRow(entry);
      } catch (error) {
        setAside(entry.row, error, { meta: entry.meta });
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
    // Where the account's chunks are, as far as this device knows: a slot per
    // pack ({ pack, count }: its id and how many chunks it was made with), the
    // slot each chunk is in, and for each slot the chunks some item still
    // uses (what tells a pack worth pointing at from one mostly dead).
    const slotOf = new Map();
    const slotFor = (pack, count) => {
      if (!slotOf.has(pack)) slotOf.set(pack, { pack, count });
      return slotOf.get(pack);
    };
    const held = new Map();
    const refs = new Map();
    const bump = (slot, id, by) => {
      const used = refs.get(slot) ?? new Map();
      const next = (used.get(id) ?? 0) + by;
      if (next > 0) used.set(id, next);
      else used.delete(id);
      refs.set(slot, used);
    };
    for (const item of Object.values(state.items)) {
      eachPlace(item, (id, pack, count) => {
        held.set(id, slotFor(pack, count));
        bump(slotFor(pack, count), id, 1);
      });
    }
    // Packs this device uploaded whose commit never came about: still there
    // (the cron takes an unreferenced pack after a day), so pointed at.
    for (const [pack, note] of Object.entries(state.uploaded)) {
      if (!Array.isArray(note?.chunks) || now() - Number(note.at || 0) > UPLOADED_KEPT_MS) {
        delete state.uploaded[pack];
        continue;
      }
      for (const id of note.chunks) if (!held.has(id)) held.set(id, slotFor(pack, note.chunks.length));
    }

    // The pack being filled: the chunks this push adds.
    const newPack = () => ({ slot: { pack: "", count: 0 }, chunks: [], bytes: 0 });
    let open = newPack();
    const queued = new Map();
    // Seals the open pack: its id is a keyed hash of the chunk ids in it, so
    // the same chunks sent again are the same pack.
    const sealOpen = async () => {
      const pack = open;
      open = newPack();
      queued.clear();
      const ids = pack.chunks.map((chunk) => chunk.id);
      pack.slot.pack = packIdFor(keys, ids);
      pack.slot.count = ids.length;
      slotOf.set(pack.slot.pack, pack.slot);
      const bytes = encodeFrames(await Promise.all(pack.chunks.map(async ({ id, plain }) => ({ id, bytes: await sealForUpload(keys, id, plain) }))));
      for (const id of ids) held.set(id, pack.slot);
      return { id: pack.slot.pack, bytes, chunks: ids };
    };
    const noteUploaded = (pack) => {
      state.uploaded[pack.id] = { chunks: pack.chunks, at: now() };
    };
    // A pack that filled up before its commit goes up by itself.
    const uploadOpen = async () => {
      if (!open.chunks.length) return;
      const pack = await sealOpen();
      const answer = await remote.upload(pack.id, pack.bytes);
      if (answer?.quota !== undefined) usage = { ...usage, used: answer.used, quota: answer.quota };
      noteUploaded(pack);
      persist(state);
    };

    // Where each chunk of an item's new content goes: the slot of a pack the
    // account holds (if that pack stays worth keeping), or the open pack.
    // `old`: the item as last synced, whose own uses of the packs end here.
    const place = async (cut, old = null) => {
      const ids = [...cut.chunks.keys()];
      if (old) eachPlace(old, (id, pack, count) => bump(slotFor(pack, count), id, -1));
      const candidates = new Map();
      for (const id of ids) {
        const slot = queued.has(id) ? null : held.get(id);
        if (slot?.pack) candidates.set(slot, [...(candidates.get(slot) ?? []), id]);
      }
      // A pack is pointed at only if at least half of its chunks would be in use.
      let keep = [...candidates].filter(([slot, list]) => {
        const used = refs.get(slot);
        const live = (used?.size ?? 0) + list.filter((id) => !used?.has(id)).length;
        return live * 2 >= slot.count;
      });
      // And an item is spread over a bounded number of packs: the fullest.
      if (keep.length > ITEM_PACKS - 8) keep = keep.sort((a, b) => b[1].length - a[1].length).slice(0, ITEM_PACKS - 8);
      const kept = new Set(keep.map(([slot]) => slot));
      const slots = [];
      for (const id of ids) {
        let slot = queued.get(id) ?? held.get(id);
        if (!slot || (!queued.has(id) && !kept.has(slot))) {
          const plain = cut.chunks.get(id);
          slot = open.slot;
          open.chunks.push({ id, plain });
          open.bytes += plain.length;
          queued.set(id, slot);
          if (open.chunks.length >= packLimits.chunks || open.bytes >= packLimits.bytes) await uploadOpen();
        }
        slots.push(slot);
        bump(slot, id, 1);
      }
      return slots;
    };

    let pushed = 0;
    let repacked = 0;
    const known = knownByLocal();
    const seenLocal = new Set();
    const staged = new Set();

    // What a staged entry is sent as, once every pack it points at has its id.
    const wire = (entry) => {
      if (entry.deleted) return { id: entry.id, baseRev: entry.baseRev, deleted: true };
      const packs = [];
      const counts = [];
      const index = new Map();
      const at = entry.slots.map((slot) => {
        if (!index.has(slot.pack)) {
          index.set(slot.pack, packs.length);
          packs.push(slot.pack);
          counts.push(slot.count);
        }
        return index.get(slot.pack);
      });
      return { id: entry.id, baseRev: entry.baseRev, size: entry.size, chunks: entry.chunkIds, packs, counts, at, meta: entry.meta };
    };

    // Commits, sent as the push goes. What is about to be sent is written
    // down first, and what the server answered is recorded at once.
    const conflicts = [];
    const missing = [];
    const settle = (entry, result) => {
      // Answered: it was applied, or it was not. Either way no longer in doubt.
      delete state.sent[entry.id];
      if (result.ok) {
        if (entry.deleted) delete state.items[entry.id];
        else state.items[entry.id] = { ...entry.local, rev: result.rev };
        if (entry.local) delete state.keys[`${entry.local.kind}\n${entry.local.localId}`];
      } else if (result.conflict) conflicts.push({ entry, current: result.current });
      else if (Array.isArray(result.missing)) missing.push({ entry, packs: result.missing });
    };
    // The open pack goes up WITH the commit (one request, and one count of
    // the day's budget, where an upload and a commit would be two).
    const commit = async (entries) => {
      const pack = open.chunks.length ? await sealOpen() : null;
      for (const entry of entries) {
        entry.item = wire(entry);
        entry.local = entry.deleted ? null : { ...entry.localBase, ...placesOf(entry.item) };
        state.sent[entry.id] = { deleted: Boolean(entry.deleted), chunks: entry.item.chunks ?? [], local: entry.local };
      }
      persist(state);
      const answer = await remote.commit(entries.map((entry) => entry.item), device, pack);
      // Answered at all: the pack it carried is in the account.
      if (pack) noteUploaded(pack);
      for (const [index, result] of (answer.results ?? []).entries()) if (entries[index]) settle(entries[index], result ?? {});
      persist(state);
      return answer;
    };
    let batch = [];
    let batchBytes = 0;
    const flushCommit = async () => {
      if (!batch.length) return;
      const sending = batch;
      batch = [];
      batchBytes = 0;
      await commit(sending);
    };
    const wireBytes = (entry) => 300 + (entry.meta?.length ?? 0) + (entry.chunkIds?.length ?? 0) * 32;
    // Called BEFORE an item's chunks are placed: a full batch is committed
    // first, so what stops the next item's upload never undoes this one.
    const makeRoom = async (bytes) => {
      if (batch.length && (batch.length >= commitLimits.items || batchBytes + bytes > commitLimits.bytes)) await flushCommit();
    };
    const stage = (entry) => {
      batch.push(entry);
      batchBytes += wireBytes(entry);
      staged.add(entry.id);
      if (entry.repack) repacked += 1;
      else pushed += 1;
      report("uploading", { staged: pushed + repacked });
    };

    // Reads one item and stages it. `repack`: its content did not change; it
    // is being moved out of a pack that is mostly dead.
    const pushEntry = async (source, entry, itemId, item, { repack = false } = {}) => {
      const kind = source.kind;
      const { meta, parts } = await source.read(entry, { byValue: Boolean(item?.byValue) });
      const cut = cutItem(parts, keys);
      const chunkIds = [...cut.chunks.keys()];
      const same = Boolean(item) && sameList(item.chunks, chunkIds) && !item.revive;
      if (repack ? !same : same) {
        if (!repack) item.stamp = entry.stamp;
        return 0;
      }
      const size = cut.manifest.reduce((sum, part) => sum + part.size, 0);
      if (usage?.maxItem && size > usage.maxItem) {
        notes.push({ kind, name: meta.name, tooLarge: true, size });
        return 0;
      }
      // A new item's key is chosen once and kept until its commit is
      // answered: sent again, it is the same item.
      const localKey = `${kind}\n${entry.localId}`;
      const key = item?.key ?? (source.single ? kind : (state.keys[localKey] ??= toHex(randomBytes(16))));
      const id = itemId ?? itemIdFor(keys, kind, key);
      const description = {
        kind,
        key,
        name: meta.name || "",
        device,
        at: new Date(now()).toISOString(),
        parts: cut.manifest,
        ...(kind === "game" ? { scenarioKey: scenarioKeyOf(meta.scenarioId), scenarioId: meta.scenarioId } : {}),
      };
      // A revived item's chunks are all sent again: the cron may have
      // collected the packs it remembers.
      if (item?.revive) for (const chunkId of chunkIds) if (!queued.has(chunkId)) held.delete(chunkId);
      // Said in the summary: what went as a reference to the community hub,
      // and what was uploaded because it is no longer the hub's file.
      if (!repack && meta.hub) notes.push({ kind, name: meta.name || "", sent: meta.hub });
      const staging = {
        id,
        baseRev: item?.rev ?? 0,
        size,
        chunkIds,
        meta: sealMeta(keys, id, description),
        localBase: { kind, key, localId: entry.localId, stamp: entry.stamp, ...(item?.byValue ? { byValue: true } : {}) },
        entry,
        repack,
      };
      await makeRoom(wireBytes(staging));
      staging.slots = await place(cut, item);
      stage(staging);
      return size;
    };

    // Whether an item may be read and pushed now.
    const heldBack = (source, entry, itemId) => {
      // Not read while it is being played (a sync mid-turn would mix two
      // turns' files), synced or not yet.
      if (source.readBusy ? source.readBusy(entry.localId) : source.busy(entry.localId)) return true;
      // And never pushed over a newer row this device has not applied: one it
      // could not read, or one that waits for the loaded game to be left.
      // Pushed from behind, this device's copy would replace newer work.
      return Boolean(itemId && (state.failed[itemId] || state.pending[itemId]));
    };

    for (const kind of order) {
      const source = byKind.get(kind);
      if (unavailable.has(kind)) continue;
      for (const entry of lists.get(kind)?.values() ?? []) {
        seenLocal.add(`${kind}\n${entry.localId}`);
        const itemId = known.get(`${kind}\n${entry.localId}`);
        const item = itemId ? state.items[itemId] : null;
        if (item && item.stamp === entry.stamp && !item.revive) continue;
        if (heldBack(source, entry, itemId)) {
          if (itemId && state.pending[itemId]) notes.push({ kind, name: entry.name || "", heldBack: true });
          continue;
        }
        // A one-of-a-kind item with nothing in it never goes up as the
        // account's first copy (a new device's empty keys or settings).
        if (!item && source.single && source.isEmpty?.(entry.value)) continue;
        try {
          await pushEntry(source, entry, itemId, item);
        } catch (error) {
          // A source may hold one item back (`holdBack`): it waits for the
          // next sync, and the rest goes on.
          if (!error?.holdBack) throw error;
          notes.push({ kind, name: entry.name || "", heldBack: true });
        }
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
      for (const id of ids) {
        // A deletion never goes over a newer row either.
        if (state.pending[id] || state.failed[id]) continue;
        eachPlace(state.items[id], (chunkId, pack, count) => bump(slotFor(pack, count), chunkId, -1));
        await makeRoom(300);
        stage({ id, baseRev: state.items[id].rev ?? 0, deleted: true, localBase: null });
      }
    }

    // Items that did not change, but whose chunks sit in a pack that is now
    // mostly dead: sent again, so the old pack can go. They go in a pack of
    // their OWN, apart from what changed this time: what changes often and
    // what does not then never share a pack again, and are not moved again.
    await flushCommit();
    const thin = (slot) => Boolean(slot.pack) && (refs.get(slot)?.size ?? 0) * 2 < slot.count;
    let moving = REPACK_BYTES;
    for (const [id, item] of Object.entries(state.items)) {
      if (moving <= 0) break;
      if (staged.has(id) || unavailable.has(item.kind)) continue;
      const source = byKind.get(item.kind);
      const entry = lists.get(item.kind)?.get(item.localId);
      if (!source || !entry || entry.stamp !== item.stamp || heldBack(source, entry, id)) continue;
      let sits = false;
      eachPlace(item, (chunkId, pack, count) => {
        sits ||= thin(slotFor(pack, count));
      });
      if (!sits) continue;
      try {
        moving -= await pushEntry(source, entry, id, item, { repack: true });
      } catch (error) {
        console.warn("[sync] an item could not be moved to a new pack:", error?.message || error);
      }
    }
    await flushCommit();

    // Packs this device thought the account held, which it does not (the
    // cron collected them while nothing pointed at them): read the item
    // again, upload those chunks, and commit once more.
    for (const { entry, packs } of missing.splice(0)) {
      const lost = new Set(packs);
      for (const [id, slot] of held) if (lost.has(slot.pack)) held.delete(id);
      for (const pack of packs) delete state.uploaded[pack];
      const source = byKind.get(entry.localBase.kind);
      const cut = cutItem((await source.read(entry.entry)).parts, keys);
      // Changed again meanwhile: the next sync pushes it as it is then.
      if (!sameList([...cut.chunks.keys()], entry.chunkIds)) continue;
      entry.slots = await place(cut);
      await commit([entry]);
      // Missing again: said, and left for the next sync.
      if (missing.length) notes.push({ kind: entry.localBase.kind, name: "", missing: missing.pop().packs.length });
    }

    // Someone else got there first: settle it as an incoming change (both
    // copies kept, or the newer one), then push this device's once more.
    for (const { entry, current } of [...conflicts]) {
      const id = entry.id;
      if (!current) {
        // Changed here, and the server no longer has its row at all (deleted
        // elsewhere so long ago that the row was cleared): forgotten as that
        // item, so the next sync pushes this device's copy as a new one.
        if (entry.local && entry.baseRev > 0) delete state.items[id];
        continue;
      }
      // The row holds exactly what this commit sent: an earlier attempt of
      // it was applied and never answered.
      if (isOwn({ deleted: Boolean(entry.deleted), chunks: entry.item.chunks ?? [] }, current)) {
        recordOwn({ deleted: Boolean(entry.deleted), local: entry.local }, current);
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
      // The other device's change could not be settled here yet (it waits for
      // the loaded game to be left): this device's copy is NOT pushed over it.
      if (state.pending[current.id] || state.failed[current.id]) {
        if (entry.local) notes.push({ kind: entry.local.kind, name: entry.entry?.name || "", heldBack: true });
        continue;
      }
      // Only a copy-keeping kind pushes its own again: settings and keys
      // merged here, and achievements, go up next time.
      if (entry.deleted || byKind.get(entry.local?.kind)?.policy !== "copy") continue;
      // (A second conflict here is left for the next sync.)
      entry.baseRev = current.rev;
      await commit([entry]);
    }
    // References this device could not restore from the hub: the account is
    // told, so the device that has the thing uploads its own copy. The item
    // keeps its chunks; only its sealed description gains the mark.
    for (const { row, meta, reason } of refuting) {
      try {
        const marked = { id: row.id, baseRev: row.rev, size: row.size, ...placesOf(row), meta: sealMeta(keys, row.id, { ...meta, refuted: reason, device, at: new Date(now()).toISOString() }) };
        const answer = await remote.commit([marked], device);
        const result = answer.results?.[0];
        if (result?.ok) {
          state.failed[row.id] = { ...row, rev: result.rev, meta: marked.meta, manual: true };
          state.refuted[row.id] = result.rev;
        }
      } catch (error) {
        console.warn("[sync] the account could not be told a reference was not restored:", error?.message || error);
      }
    }
    // Every commit of this run was answered: nothing is in doubt any more.
    state.sent = {};

    report("done", { applied, pushed });
    return { applied, pushed, repacked, notes, usage, waiting: Object.keys(state.pending).length, failed: Object.keys(state.failed).length };
  };

  // What on this device differs from what it last synced, by kind, without
  // asking the server anything: { total, kinds: { game: 2, … }, first } where
  // `first` says this device never synced this account. A kind whose store
  // cannot be listed is left out.
  const localChanges = async () => {
    const state = load();
    let first = true;
    try {
      first = !storage?.getItem(stateKey);
    } catch {
      first = true;
    }
    const known = new Map(Object.entries(state.items).map(([id, item]) => [`${item.kind}\n${item.localId}`, id]));
    const kinds = {};
    const add = (kind) => {
      kinds[kind] = (kinds[kind] ?? 0) + 1;
    };
    for (const source of sources) {
      let entries;
      try {
        entries = await source.list();
      } catch {
        continue;
      }
      const seen = new Set();
      for (const entry of entries) {
        seen.add(entry.localId);
        const item = state.items[known.get(`${source.kind}\n${entry.localId}`)] ?? null;
        if (item && item.stamp === entry.stamp && !item.revive) continue;
        if (!item && source.single && source.isEmpty?.(entry.value)) continue;
        add(source.kind);
      }
      if (source.single) continue;
      for (const item of Object.values(state.items)) if (item.kind === source.kind && !seen.has(item.localId)) add(source.kind);
    }
    return { total: Object.values(kinds).reduce((sum, count) => sum + count, 0), kinds, first };
  };

  return { run, load, localChanges };
};

export const readReplacedBackups = (storage = globalThis.localStorage) => {
  try {
    return JSON.parse(storage?.getItem(BACKUPS_KEY) || "[]");
  } catch {
    return [];
  }
};
