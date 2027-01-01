/*! Open Historia — titles available for a named cession. AGPL-3.0-or-later. */
import { regionOwnerNow } from "../../runtime/gmAnnex.js";
import { landShares } from "../../runtime/dividedRegions.js";

const clean = v => String(v ?? "").trim();
const fold = v => clean(v).toLowerCase();

// Both the picker and a signature see the ground AFTER settling the
// general border clause. An unrelated military occupation cannot be
// offered as a legal title. Divided regions are offered by share.
export function cessionMap(world, catalog, parties, ground) {
  const owners = world?.regionOwnershipOverrides ?? {};
  const titles = world?.regionSovereigntyOverrides ?? {};
  const splits = landShares(world, id => world?.groupAreas?.[id] || owners[id]);
  const assigned = new Map(), changed = new Map();
  for (const move of [...(ground?.regionTransfers ?? []), ...(ground?.regionControlOps ?? [])]) {
    if (move.op && move.op !== "control") continue;
    if (move.heldBy && splits.has(move.regionId)) {
      if (!changed.has(move.regionId)) changed.set(move.regionId, new Map());
      changed.get(move.regionId).set(fold(move.heldBy), move.toCode);
    } else assigned.set(move.regionId, move.toCode);
  }
  const sets = new Map(parties.filter(Boolean).map(name => [fold(name), []]));
  const seen = new Set(), labels = new Map();
  for (const row of catalog) {
    const id = clean(row?.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = fold(row.name) || fold(id);
    labels.set(label, (labels.get(label) ?? 0) + 1);
    const holders = new Map();
    if (splits.has(id)) {
      for (const part of splits.get(id)) {
        const name = fold(changed.get(id)?.get(fold(part.name)) || part.name);
        holders.set(name, (holders.get(name) || 0) + part.share);
      }
    } else holders.set(fold(assigned.get(id) || titles[id] || regionOwnerNow(row, owners)), 1);
    for (const [name, share] of holders) {
      if (share > 0) sets.get(name)?.push({ id, name: clean(row.name) || id, share, row });
    }
  }
  const result = new Map();
  for (const [holder, entries] of sets) {
    const ids = new Map(entries.map(r => [r.id, r]));
    const names = new Map();
    for (const r of entries) {
      const key = fold(r.name);
      names.set(key, names.has(key) ? null : r);
    }
    const resolve = ref => ids.get(clean(ref)) || names.get(fold(ref)) || null;
    // A name can be unique to today's giver and still identify a
    // different province after a change of front. Bind a selection to
    // its ID on any such map. Old offers still resolve by local name.
    for (const r of entries) r.ref = labels.get(fold(r.name)) === 1 && !seen.has(r.name) ? r.name : r.id;
    result.set(holder, { entries, resolve });
  }
  return name => result.get(fold(name));
}
