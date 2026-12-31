/*! Open Historia — the legal territory remaining after proposed terms. AGPL-3.0-or-later. */
import { factoryArea, factoryAreaCount } from "../../runtime/factoryAtlas.js";
import { supportedWorld } from "../../runtime/projectAllowance.js";

// Only the complete stock map has a known inventory of legal titles.
// Never count a fraction of a contested province as a whole cession, or
// infer the disappearance of a country from a sparse list of overrides.
export function projectedTitles(world, { ground, subject, transfers, parties }) {
  if (!supportedWorld(world) || Object.keys(world.customRegions ?? {}).length) return null;
  const owners = world.regionOwnershipOverrides ?? {};
  const ids = Object.keys(owners);
  if (ids.length !== factoryAreaCount || ids.some(id => !factoryArea(id) || !owners[id])) return null;
  const claims = world.regionSovereigntyOverrides ?? {};
  const nations = new Set(parties);
  if (Object.keys(world.forces?.shares ?? {}).some(id => nations.has(claims[id] || owners[id]) ||
      nations.has(owners[id]))) return null;
  const before = new Map(), after = new Map();
  const add = (map, name) => map.set(name, (map.get(name) || 0) + 1);
  const control = { ...owners }, title = { ...claims };
  const handOver = ({ regionId: id, toCode }) => {
    control[id] = toCode;
    delete title[id];
  };
  for (const move of ground.regionTransfers) handOver(move);
  for (const row of ground.regionControlOps) if (row.op === "control") handOver(row);
  const next = transfers({ ...world, regionOwnershipOverrides: control, regionSovereigntyOverrides: title });
  if (next?.missed?.length) return { error: "unknown-region", rows: [] };
  for (const move of next?.impacts?.regionTransfers ?? []) handOver(move);
  for (const id of ids) {
    add(before, claims[id] || owners[id]);
    add(after, title[id] || control[id]);
  }
  const rows = [...nations].map(name => ({ name, before: before.get(name) || 0, after: after.get(name) || 0 }));
  const lost = rows.find(row => row.before && !row.after && row.name !== subject);
  return { rows, error: lost ? "no-territory" : "", lost: lost?.name };
}
