/*! Open Historia — the legal territory remaining after proposed terms. AGPL-3.0-or-later. */
import { factoryRegions } from "../../runtime/factoryRegions.js";
import { emptyPlants, factoryArea, factoryAreaCount, plantKinds } from "../../runtime/factoryAtlas.js";
import { supportedWorld } from "../../runtime/projectAllowance.js";
import { landShares } from "../../runtime/dividedRegions.js";
import { withPartHandedOver } from "../../runtime/forces/state.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { heldByTreaty } from "../../runtime/peaceBorders.js";

const tidy = n => Math.round(n * 1e9) / 1e9;
const holdings = world => landShares(world, id => world.groupAreas?.[id] || world.regionOwnershipOverrides[id]);

// A move with heldBy changes only one piece. The records move with
// that piece only when it was the registered controller's. Apply the
// live ground rule before resolving any further cessions by name.
function projectedGround(world, ground, shares) {
  const control = { ...world.regionOwnershipOverrides }, title = { ...world.regionSovereigntyOverrides };
  let forces = world.forces;
  const handOver = ({ regionId: id, toCode, heldBy, fromCode }) => {
    const owner = control[id];
    if (heldBy) {
      const records = nameKey(heldBy) === nameKey(owner);
      if (shares.has(id) && nameKey(heldBy) !== nameKey(toCode)) {
        forces = withPartHandedOver(forces, id, heldBy, toCode, { holder: world.groupAreas?.[id] || (records ? toCode : owner) });
      }
      if (!records) return;
    }
    // A third party's unrelated occupation survives a change of title.
    if (!title[id] || [toCode, fromCode, title[id]].includes(owner)) control[id] = toCode;
    if (control[id] === toCode) delete title[id];
    else title[id] = toCode;
  };
  function apply(impacts) {
    for (const move of impacts?.regionTransfers ?? []) handOver(move);
    for (const row of impacts?.regionControlOps ?? []) if (row.op === "control") handOver(row);
    return { ...world, forces, regionOwnershipOverrides: control, regionSovereigntyOverrides: title };
  }
  return { stage: apply(ground), apply };
}

// Only the complete stock map has a known inventory of legal titles.
// Never infer the disappearance of a country from a sparse override table.
export function projectedTitles(world, { ground, subject, transfers, parties, details, keep }) {
  if (!supportedWorld(world) || Object.keys(world.customRegions ?? {}).length) return null;
  const owners = world.regionOwnershipOverrides ?? {};
  const ids = Object.keys(owners);
  if (ids.length !== factoryAreaCount || ids.some(id => !factoryArea(id) || !owners[id])) return null;
  const claims = world.regionSovereigntyOverrides ?? {};
  const nations = new Set(parties);
  const splits = holdings(world);
  // A share without its ground cannot be handed over on the map.
  for (const [id, parts] of splits) {
    if (!world.forces?.tree?.regions?.[id] && (nations.has(claims[id] || owners[id]) ||
        parts.some(row => nations.has(row.name)))) return null;
  }
  const { stage, apply } = projectedGround(world, ground, splits);
  const next = transfers(stage);
  if (next?.missed?.length) return { error: "unknown-region", rows: [] };
  const settled = apply(next?.impacts);
  const pieces = splits.size ? holdings(settled) : splits;
  const earlier = splits.size ? heldByTreaty(world) : null;
  const sides = keep?.map(group => new Set(group));
  const recognised = (title, holder) => earlier?.(title, holder) ||
    sides?.some((side, i) => side.has(title) && sides[1 - i].has(holder));

  // Measure legal shares, not wartime access at the occupation rate.
  // An exchange can change industry without changing the region count.
  const industry = details ? factoryRegions(world) : null;
  const before = new Map(), after = new Map(), changes = new Map();
  const add = (map, name, amount) => map.set(name, (map.get(name) || 0) + amount);
  function adjust(name, id, change) {
    if (!details || !change) return;
    if (!changes.has(name)) changes.set(name, { acquired: 0, ceded: 0, sites: industry ? emptyPlants() : null });
    const row = changes.get(name);
    row[change < 0 ? "ceded" : "acquired"] += Math.abs(change);
    if (row.sites) for (const kind of plantKinds) row.sites[kind] += change * industry.areas.get(id)[kind];
  }
  function rights(holder, shares, agreed) {
    const rights = new Map();
    if (!shares || !agreed) rights.set(holder, 1);
    else for (const { name, share } of shares) add(rights, name === holder || agreed(holder, name) ? name : holder, share);
    return rights;
  }
  for (const id of ids) {
    const from = claims[id] || owners[id];
    const to = settled.regionSovereigntyOverrides[id] || settled.regionOwnershipOverrides[id];
    if (!splits.has(id)) {
      add(before, from, 1);
      add(after, to, 1);
      if (from !== to) {
        adjust(from, id, -1);
        adjust(to, id, 1);
      }
      continue;
    }
    const original = rights(from, splits.get(id), !claims[id] && earlier);
    const final = rights(to, pieces.get(id), !settled.regionSovereigntyOverrides[id] && recognised);
    for (const [member, share] of original) add(before, member, share);
    for (const [member, share] of final) add(after, member, share);
    for (const name of new Set([...original.keys(), ...final.keys()])) {
      adjust(name, id, tidy((final.get(name) || 0) - (original.get(name) || 0)));
    }
  }
  const rows = [...nations].map(name => {
    const row = changes.get(name);
    if (row) {
      row.acquired = tidy(row.acquired);
      row.ceded = tidy(row.ceded);
      if (row.sites) for (const kind of plantKinds) row.sites[kind] = tidy(row.sites[kind]);
    }
    return { name, before: tidy(before.get(name) || 0), after: tidy(after.get(name) || 0), ...row };
  });
  const lost = rows.find(row => row.before && !row.after && row.name !== subject);
  return { rows, error: lost ? "no-territory" : "", lost: lost?.name };
}
