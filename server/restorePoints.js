/*! Open Historia — restore points kept one per slot © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A game's restore points (the rollback archive, gameplay.js
// captureRollbackSnapshot) are kept one per slot: a file each on the desktop
// (server/libraryStore.js), an IndexedDB row each on the web
// (src/runtime/web/libraryStore.js), with an index that keeps their order,
// newest first. A turn adds one restore point and drops the oldest, so it writes
// one slot instead of all twelve worlds (8-21 MB on a long game), and a reader
// that wants one restore point reads one. The page sends only the restore point
// it adds and the ids of those to drop (planRestorePointChange), and reads the
// index for everything it asks about the others: it never holds the archive.
//
// Pure, with no node imports: the web build bundles it too.

// Include the actor epoch in the lean index, without opening the whole
// world on every Undo count. Old snapshots without an actor remain legacy.
const restoreActor = snap => {
  const game=snap?.state?.game;
  if (game?.playerControl!==undefined) return {country:game.country,revision:game.playerControl?.revision};
  return snap?.actor;
};

// What the index keeps of a restore point: everything but its state and the
// turn it journals. `bytes` is its size as written, `events` how many events its
// turn can be stopped after (Intervene), and `flags` whether it keeps the flags as
// they stood: what the page used to open the whole archive to find out.
const countOf = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
export const restorePointIndexEntry = (snap) => ({
  id: snap?.id ?? "",
  round: snap?.round ?? null,
  fromDate: snap?.fromDate ?? "",
  toDate: snap?.toDate ?? "",
  capturedAt: snap?.capturedAt ?? "",
  ...(snap?.campaignId ? { campaignId: snap.campaignId } : {}),
  bytes: countOf(snap?.bytes) || JSON.stringify(snap ?? null).length,
  events: Array.isArray(snap?.turn?.events) ? snap.turn.events.length : 0,
  ...(snap?.state?.flags && typeof snap.state.flags === "object" ? { flags: true } : {}),
  // The start of a shared game's round (src/runtime/turnCommit.js restorePointProblem).
  ...(snap?.shared === true ? { shared: true } : {}),
  ...(restoreActor(snap)!==undefined?{actor:restoreActor(snap)}:{}),
});

// A restore point never changes once captured: every writer passes the older
// ones along as they are (a turn puts a new one in front, an undo drops the
// newest). One stored under the same id, captured at the same moment for the
// same span, is therefore the same restore point, and is not written again.
const sameRestorePoint = (stored, entry) =>
  stored.id === entry.id
  && stored.round === entry.round
  && stored.fromDate === entry.fromDate
  && stored.toDate === entry.toDate
  && stored.capturedAt === entry.capturedAt;

// How to store `list` (newest first) over what the index holds now (`prior`:
// index entries, each with its `slot`). `slotFor(id, attempt)` names a slot for a
// restore point, trying the next attempt while the name is taken. Returns the
// new index entries (each with its slot), the restore points to write, and the
// slots nothing uses any more. `reuse: false` writes every one again, for a
// list that comes from outside, such as an imported game's.
export const planRestorePointSlots = (prior, list, { slotFor, reuse = true } = {}) => {
  const snapshots = Array.isArray(list) ? list : [];
  const stored = (Array.isArray(prior) ? prior : [])
    .filter((entry) => entry && typeof entry.slot === "string" && entry.slot);
  const byId = new Map();
  if (reuse) {
    for (const entry of stored) if (entry.id && !byId.has(entry.id)) byId.set(entry.id, entry);
  }
  const taken = new Set();
  const entries = snapshots.map((snap) => {
    const entry = restorePointIndexEntry(snap);
    const kept = entry.id ? byId.get(entry.id) : null;
    if (kept && !taken.has(kept.slot) && sameRestorePoint(kept, entry)) {
      taken.add(kept.slot);
      return { ...entry, slot: kept.slot };
    }
    return entry;
  });
  const writes = [];
  entries.forEach((entry, index) => {
    if (entry.slot) return;
    let slot = "";
    for (let attempt = 0; !slot || taken.has(slot); attempt += 1) slot = slotFor(String(entry.id ?? ""), attempt);
    taken.add(slot);
    entry.slot = slot;
    writes.push({ slot, snapshot: snapshots[index] });
  });
  const drops = [...new Set(stored.map((entry) => entry.slot))].filter((slot) => !taken.has(slot));
  return { entries, writes, drops };
};

// How to put `snapshot` (or nothing) in front of what the index holds now and
// take out those named in `drop`, without the others being sent or read. Returns
// what planRestorePointSlots does. One under the id of the new one is replaced.
export const planRestorePointChange = (prior, { snapshot = null, drop = [] } = {}, { slotFor } = {}) => {
  const stored = (Array.isArray(prior) ? prior : [])
    .filter((entry) => entry && typeof entry.slot === "string" && entry.slot);
  const gone = new Set((Array.isArray(drop) ? drop : []).map(String));
  if (snapshot?.id) gone.add(String(snapshot.id));
  const kept = stored.filter((entry) => !gone.has(String(entry.id ?? "")));
  const writes = [];
  const entries = [...kept];
  if (snapshot) {
    // A slot no stored one has, kept or dropped: the old files stand until the
    // index that no longer names them is written.
    const taken = new Set(stored.map((entry) => entry.slot));
    let slot = "";
    for (let attempt = 0; !slot || taken.has(slot); attempt += 1) slot = slotFor(String(snapshot.id ?? ""), attempt);
    entries.unshift({ ...restorePointIndexEntry(snapshot), slot });
    writes.push({ slot, snapshot });
  }
  const named = new Set(entries.map((entry) => entry.slot));
  return { entries, writes, drops: [...new Set(stored.map((entry) => entry.slot))].filter((slot) => !named.has(slot)) };
};

// A restore point stored before the index kept its size, its campaign and its
// events: its entry is written again once, from the restore point itself.
export const restorePointEntryIsOld = (entry) => !(Number.isFinite(entry?.bytes) && entry.bytes > 0);

// The body of a change (POST /api/runtime/snapshots), or an Error saying what is
// wrong with it.
export const readRestorePointChange = (body) => {
  const snapshot = body?.snapshot ?? null;
  const drop = body?.drop ?? [];
  if (snapshot !== null && (typeof snapshot !== "object" || Array.isArray(snapshot) || !snapshot.id || !snapshot.state || typeof snapshot.state !== "object")) {
    throw new Error("Refusing to save a restore point: it has no id or no state.");
  }
  if (!Array.isArray(drop)) throw new Error("Refusing to change the restore points: those to drop are not a list.");
  if (snapshot === null && drop.length === 0) throw new Error("Refusing to change the restore points: nothing to add or drop.");
  return { snapshot, drop };
};

// The index entries a reader sees: the slots are the store's business. A game's
// restore points not yet in slots of their own are read as they are.
export const publicRestorePointIndex = (entries) => ({
  entries: (Array.isArray(entries) ? entries : []).map((entry) => {
    if (entry?.state || restorePointEntryIsOld(entry)) return restorePointIndexEntry(entry);
    const { slot: _slot, ...seen } = entry;
    return seen;
  }),
});
