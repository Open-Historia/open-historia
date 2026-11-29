/*! Open Historia — the war room on the forces engine: what it reads of the world's forces © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the war room's drawer (forcesRoom.jsx) shows of the player's army, read
// from the world's forces (runtime/forces/state.js): its formations, the
// armies they are in, the orders that stand and what became of those that do
// not, and what each place on the map is called.
//
// Pure, and runs in bare node.

import { kmBetween } from "../../runtime/forces/globe.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { modeOf } from "../../runtime/forces/state.js";
import { troopTypeName } from "../../runtime/forces/troopTypes.js";

const list = (value) => (Array.isArray(value) ? value : []);
// A town names a place this near it.
const TOWN_NEAR_KM = 60;
// The orders that have ended are shown this many back.
export const ENDED_ORDERS_SHOWN = 5;

// The player's own formations.
export const ownFormations = (forces, player) => {
  const key = nameKey(player);
  return key ? list(forces?.formations).filter((formation) => nameKey(formation.owner) === key) : [];
};

// How many of each kind: [{ kind, count, name? }], the most first. Those of one of the scenario's own troop types
// are counted by the type, `name` its name (runtime/forces/troopTypes.js): never the id a formation keeps it by.
//   types   the scenario's troop types (troopTypes.js troopTypesOf of world.unitTypes)
export const kindCounts = (formations, types = []) => {
  const counts = new Map();
  for (const formation of list(formations)) {
    const name = formation.unitType ? troopTypeName(types, formation.unitType) : "";
    const key = `${formation.kind}|${name}`;
    const entry = counts.get(key) ?? counts.set(key, { kind: formation.kind, count: 0, ...(name ? { name } : {}) }).get(key);
    entry.count += 1;
  }
  const keyOf = (entry) => `${entry.kind}|${entry.name ?? ""}`;
  return [...counts.values()].sort((one, other) => other.count - one.count || (keyOf(one) < keyOf(other) ? -1 : 1));
};

const summed = (formations) => {
  const body = list(formations);
  const strength = body.reduce((sum, formation) => sum + formation.strength, 0);
  return {
    count: body.length,
    strength: body.length > 0 ? Math.round(strength / body.length) : 0,
    // Those with nothing left to eat, or cut off from their country.
    dry: body.filter((formation) => formation.dry > 0 || formation.state === "cut-off").length,
    fighting: body.filter((formation) => formation.state === "fighting").length,
  };
};

// The player's armies, each with its formations, and those in no army.
//   { armies: [{ id, name, general, ids, count, strength, dry, fighting, orders: [orderId] }], loose: { ids, count, strength, dry, fighting } }
export const armiesOf = (forces, player) => {
  const mine = ownFormations(forces, player);
  const key = nameKey(player);
  const byArmy = new Map();
  const loose = [];
  for (const formation of mine) {
    if (!formation.army) {
      loose.push(formation);
      continue;
    }
    if (!byArmy.has(formation.army)) byArmy.set(formation.army, []);
    byArmy.get(formation.army).push(formation);
  }
  const armies = [];
  for (const army of list(forces?.armies)) {
    if (nameKey(army.owner) !== key) continue;
    const members = byArmy.get(army.id) ?? [];
    if (members.length === 0) continue;
    armies.push({
      id: army.id,
      name: army.name,
      general: army.general,
      ids: members.map((formation) => formation.id),
      orders: [...new Set(members.map((formation) => formation.order).filter(Boolean))],
      ...summed(members),
    });
  }
  return { armies, loose: { ids: loose.map((formation) => formation.id), ...summed(loose) } };
};

// The player's orders: those that stand (given, or under way), the newest first, and the last few that ended.
//   { standing: [{ ...order, count, ids }], ended: [order] }
export const ordersOf = (forces, player) => {
  const key = nameKey(player);
  const under = new Map();
  for (const formation of ownFormations(forces, player)) {
    if (!formation.order) continue;
    if (!under.has(formation.order)) under.set(formation.order, []);
    under.get(formation.order).push(formation.id);
  }
  const standing = [];
  const ended = [];
  for (const order of list(forces?.orders)) {
    if (nameKey(order.owner) !== key) continue;
    if (order.state === "standing" || order.state === "under-way") {
      const ids = under.get(order.id) ?? [];
      if (ids.length > 0) standing.push({ ...order, ids, count: ids.length });
    // (What became of the player's own orders, and of those his generals gave for him: not of the staff's.)
    } else if (order.by === "player" || order.by === "general") ended.push(order);
  }
  return { standing: standing.reverse(), ended: ended.slice(-ENDED_ORDERS_SHOWN).reverse() };
};

// What places are called: a town where one is near, and the region. A region with no name of its own is known to
// the game by its id, which nobody is ever shown: it is given no name here.
//   atlas    the map (runtime/forces/atlas.js)
//   cities   [{ name, lng, lat }]
export const placeNamer = ({ atlas = null, cities = [] } = {}) => {
  const regionName = (index) => {
    const region = atlas?.regions?.[index];
    return region && region.name && region.name !== region.id ? region.name : "";
  };
  return {
    // The name of a region, by its id: "" where it has none of its own.
    region: (id) => regionName(atlas?.indexOf?.get(String(id))),
    // { town, region } for a place: the town nearest it, where one is near, and the region it is in.
    at: (lng, lat) => {
      let town = "";
      let least = TOWN_NEAR_KM;
      for (const city of list(cities)) {
        const far = kmBetween(lng, lat, Number(city.lng), Number(city.lat), atlas?.measure);
        if (far <= least) {
          least = far;
          town = String(city.name ?? "");
        }
      }
      return { town, region: atlas ? regionName(atlas.regionAt(lng, lat)) : "" };
    },
  };
};

// The town a call-up the player points at on the map forms up nearest: of the towns its country's call-ups form up
// in (runtime/forces/muster.js stationsOf), the one nearest the place pointed at, as { at: [lng, lat], name }. null
// where it has none.
export const callUpTownNear = (stations, [lng, lat], measure) => {
  let best = null;
  let least = Infinity;
  for (const station of list(stations)) {
    const far = kmBetween(lng, lat, station.lng, station.lat, measure);
    if (far < least) {
      least = far;
      best = station;
    }
  }
  return best ? { at: [best.lng, best.lat], name: String(best.name ?? "") } : null;
};

// How many of a country's regions have no supply line laid in full.
//   lines   world.forces.lines: { regionId: 0..1 }
//   holds   (regionId) => whether the ground is the player's by the records
export const unlaidCount = (lines, holds) => Object.keys(lines && typeof lines === "object" ? lines : {}).filter((id) => holds(id)).length;

// How many are in each mode (runtime/forces/state.js MODES): [{ mode, count }], the most first.
export const modeCounts = (formations) => {
  const counts = new Map();
  for (const formation of list(formations)) counts.set(modeOf(formation), (counts.get(modeOf(formation)) ?? 0) + 1);
  return [...counts].map(([mode, count]) => ({ mode, count })).sort((one, other) => other.count - one.count || (one.mode < other.mode ? -1 : 1));
};
