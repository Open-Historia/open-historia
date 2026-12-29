/*! Open Historia — a land offensive against a single country. AGPL-3.0-or-later. */
import { acrossLink } from "./atlas.js";
import { kmBetween } from "./globe.js";
import { nameKey } from "./parties.js";

// Read the same land links and actual holders as the front tool. Start
// only where the assigned divisions are. Two disconnected fronts must
// never send each other's troops across the sea or through a neutral state.
// The groups are calculated afresh, not stored as a second war ledger.
export function countryColumns({ atlas, holders, ground, relations }, owner, target, troops) {
  const us = nameKey(owner), them = nameKey(target);
  if (!us || !them || us === them) return [];
  const sides = new Map(), columns = new Map(), groups = [];
  const side = i => {
    if (!sides.has(i)) {
      const name = holders.holder(i);
      const holder = nameKey(name);
      // A co-belligerent may take a strip of the front overnight. It
      // remains a passage for this war, never a new territorial goal.
      const allied = holder && relations?.together(owner, name) && relations.hostile(name, target);
      sides.set(i, holder === us ? 1 : holder === them ? 2 : allied ? 3 : 0);
    }
    return sides.get(i);
  };
  const enemy = name => nameKey(name) === them;
  for (const troop of troops) {
    const start = Number.isInteger(troop.region) ? troop.region : atlas.regionAt(troop.lng, troop.lat);
    if (start < 0 || !atlas.regions[start] || !side(start)) continue;
    if (columns.has(start)) {
      columns.get(start).troops.push(troop);
      continue;
    }
    const group = { troops: [troop], regions: [], front: [] };
    const queue = [start];
    columns.set(start, group);
    for (const index of queue) {
      let border = false;
      for (const edge of atlas.regions[index].links) {
        const link = atlas.links[edge];
        if (link.kind !== "land") continue;
        const next = acrossLink(link, index);
        if (!side(next)) continue;
        if (side(next) === 1 || side(next) === 3) border = true;
        if (columns.has(next)) continue;
        columns.set(next, group);
        queue.push(next);
      }
      if (side(index) === 3) continue;
      const occupied = ground.has(index) && ground.shareOf(index, enemy) > 0;
      if (side(index) !== 2 && !occupied) continue;
      group.regions.push(index);
      if (border || side(index) === 1 || index === start) group.front.push(index);
    }
    if (group.regions.length) groups.push(group);
  }
  return groups;
}

// The opening arrows lead from each assigned stretch to the first
// contested regions. Later ones follow the destinations the engine gives
// each division as successive stretches come under control.
export function countryOpening(ground, owner, target, assigned) {
  const { atlas } = ground;
  const byId = new Map(assigned.map(({ unit, station }) => [unit.id, station]));
  const columns = countryColumns(ground, owner, target, assigned.map(row => row.unit));
  const ways = new Map(), regions = [];
  for (const group of columns) {
    const goals = (group.front.length ? group.front : group.regions).map(i => atlas.regions[i].at);
    for (const index of group.regions) regions.push(atlas.regions[index].id);
    for (const unit of group.troops) {
      const station = byId.get(unit.id);
      let nearest, least = Infinity;
      for (const goal of goals) {
        const km = kmBetween(...station, ...goal, atlas.measure);
        if (km < least) { nearest = goal; least = km; }
      }
      if (nearest) ways.set(unit.id, [station, nearest]);
    }
  }
  return { regions, ways };
}
