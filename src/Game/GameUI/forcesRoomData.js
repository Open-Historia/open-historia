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
import { BASE_NEAR_KM } from "../Map/forcesFeatures.js";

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
    // Those cut off from their country, of them.
    cut: body.filter((formation) => formation.state === "cut-off").length,
    // The mode most of them are in, and where the middle of them is (for the place they are near).
    mode: modeCounts(body)[0]?.mode ?? "",
    at: middleOf(body),
  };
};

// The middle of some formations, longitudes the short way round from the first: [lng, lat], or null.
const middleOf = (body) => {
  if (body.length === 0) return null;
  let lng = 0;
  let lat = 0;
  for (const formation of body) {
    let at = formation.lng;
    while (at - body[0].lng > 180) at -= 360;
    while (at - body[0].lng < -180) at += 360;
    lng += at;
    lat += formation.lat;
  }
  return [lng / body.length, lat / body.length];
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
      ...(army.reinforce ? { reinforce: true } : {}),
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

// Formations withdrawn home: each to the home town of its country's nearest it, of the towns its call-ups form up in
// (runtime/forces/muster.js stationsOf), as one order that gives each its own place (`slots`), its `to` the town
// most of them go to. { kind: "withdraw", units, to, slots, home } (home: that town's name), or null where the
// country has no town or nobody is withdrawn.
export const homewardOrder = (formations, stations, measure) => {
  const towns = list(stations);
  const body = list(formations).filter((formation) => Number.isFinite(formation?.lng) && Number.isFinite(formation?.lat));
  if (towns.length === 0 || body.length === 0) return null;
  const slots = {};
  const counts = new Map();
  for (const formation of body) {
    let best = towns[0];
    let least = Infinity;
    for (const town of towns) {
      const far = kmBetween(formation.lng, formation.lat, town.lng, town.lat, measure);
      if (far < least) {
        least = far;
        best = town;
      }
    }
    slots[formation.id] = [best.lng, best.lat];
    counts.set(best, (counts.get(best) ?? 0) + 1);
  }
  const [top] = [...counts].sort((one, other) => other[1] - one[1])[0];
  return { kind: "withdraw", units: body.map((formation) => formation.id), to: [top.lng, top.lat], slots, home: String(top.name ?? "") };
};

// Both buttons must refer to the same formations. A stale selection must
// never silently become an order for the entire army. Only find the nearest
// towns while the player has the withdrawal plate open.
export const standDownRoster = ({ campaign, player, picked, selected, mine, towns, measure }) => {
  const explicit = picked.length > 0;
  const body = explicit ? selected : mine;
  const units = body.map((formation) => formation.id);
  return {
    units,
    confirmationKey: JSON.stringify([campaign, player, explicit, [...units].sort()]),
    homeward: homewardOrder(body, towns, measure),
  };
};

// A home town is the place an order sends a formation to where it lies this near one.
const HOME_NEAR_KM = 1;
// Whether an order withdraws its formations home: a withdrawal that gives each formation its own place, every one of
// them one of the country's home towns (homewardOrder).
export const goingHome = (order, stations, measure) => {
  if (order?.kind !== "withdraw" || !order.slots) return false;
  const places = Object.values(order.slots);
  const towns = list(stations);
  return places.length > 0 && places.every((place) => towns.some((town) => kmBetween(place[0], place[1], town.lng, town.lat, measure) <= HOME_NEAR_KM));
};

// Formations sent back to where they stood before they were withdrawn home: one move order that gives each its own
// place again. `from` is { formationId: [lng, lat] } as they stood; those with no place kept are left out.
// { kind: "move", units, to, slots }, or null where none of them has one.
export const sendBackOrder = (units, from) => {
  const slots = {};
  for (const id of list(units)) {
    const place = from?.[id];
    if (Array.isArray(place) && Number.isFinite(place[0]) && Number.isFinite(place[1])) slots[id] = [place[0], place[1]];
  }
  const ids = Object.keys(slots);
  if (ids.length === 0) return null;
  // (Its one place is the place of the first of them: each goes to its own.)
  return { kind: "move", units: ids, to: slots[ids[0]], slots };
};

// A way drawn with Move begins where the player put the pointer down, which is on or behind the formations picked
// out: they were sent back to it before they set off along the rest. Its places are let go from its start while they
// lie on the formations (within ON_BODY_KM of one), or behind the middle of them as the way goes on from there (the
// way from the middle to the place, against the way from the middle to the next place). The engine's side keeps the
// rest as given (runtime/forces/tasks.js wayAhead). Returns the places on the way still to go, before `to`.
const ON_BODY_KM = 25;
export const wayFromBody = (via, to, formations, measure) => {
  const body = list(formations).filter((formation) => Number.isFinite(formation?.lng) && Number.isFinite(formation?.lat));
  const way = list(via);
  if (body.length === 0 || way.length === 0) return way;
  let lng = 0;
  let lat = 0;
  for (const formation of body) {
    let at = formation.lng;
    while (at - body[0].lng > 180) at -= 360;
    while (at - body[0].lng < -180) at += 360;
    lng += at;
    lat += formation.lat;
  }
  const middle = [lng / body.length, lat / body.length];
  const squeeze = Math.cos((middle[1] * Math.PI) / 180);
  const from = (place) => {
    let east = place[0] - middle[0];
    while (east > 180) east -= 360;
    while (east < -180) east += 360;
    return [east * squeeze, place[1] - middle[1]];
  };
  let start = 0;
  while (start < way.length) {
    const place = way[start];
    const next = way[start + 1] ?? to;
    const onBody = body.some((formation) => kmBetween(place[0], place[1], formation.lng, formation.lat, measure) <= ON_BODY_KM);
    const [px, py] = from(place);
    const [nx, ny] = next ? from(next) : [0, 0];
    const behind = Boolean(next) && px * nx + py * ny <= 0;
    if (!onBody && !behind) break;
    start += 1;
  }
  return way.slice(start);
};

// The box round some places, for the camera to go to: [west, south, east, north], west the short way round (east may
// pass 180 where they lie astride it), and a box `padKm` wider each way where they are one place or close together.
// null where there is none.
export const boundsOf = (places, padKm = 60) => {
  const points = list(places).filter((place) => Array.isArray(place) && Number.isFinite(place[0]) && Number.isFinite(place[1]));
  if (points.length === 0) return null;
  // (Longitudes the short way round from the middle of their spread on the circle.)
  let x = 0;
  let y = 0;
  for (const [lng] of points) {
    x += Math.cos((lng * Math.PI) / 180);
    y += Math.sin((lng * Math.PI) / 180);
  }
  const middle = (Math.atan2(y, x) * 180) / Math.PI;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lng, lat] of points) {
    let at = lng;
    while (at - middle > 180) at -= 360;
    while (at - middle < -180) at += 360;
    west = Math.min(west, at);
    east = Math.max(east, at);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  const padLat = padKm / 111.32;
  const padLng = padKm / (111.32 * Math.max(0.1, Math.cos((((south + north) / 2) * Math.PI) / 180)));
  return [west - padLng, Math.max(-85, south - padLat), east + padLng, Math.min(85, north + padLat)];
};

// The places of a war, for the camera: the player's formations, and those of everybody it is at war with or fighting
// beside (`sides`: the names of both sides of its wars). The player's alone where it is at war with nobody.
export const warPlaces = (forces, player, sides = []) => {
  const wanted = new Set([nameKey(player), ...list(sides).map((name) => nameKey(name))]);
  return list(forces?.formations).filter((formation) => wanted.has(nameKey(formation.owner))).map((formation) => [formation.lng, formation.lat]);
};

// The player's bases: its stationed formations, those within BASE_NEAR_KM of the first of a base one base (as the map
// marks them: Map/forcesFeatures.js baseFeatures). [{ ids, count, at: [lng, lat] }], the largest first.
export const basesOf = (formations) => {
  const bases = [];
  for (const formation of list(formations)) {
    if (modeOf(formation) !== "station" || !Number.isFinite(formation?.lng) || !Number.isFinite(formation?.lat)) continue;
    let base = bases.find((entry) => kmBetween(entry.first[0], entry.first[1], formation.lng, formation.lat) <= BASE_NEAR_KM);
    if (!base) {
      base = { first: [formation.lng, formation.lat], ids: [], lng: 0, lat: 0 };
      bases.push(base);
    }
    let lng = formation.lng;
    while (lng - base.first[0] > 180) lng -= 360;
    while (lng - base.first[0] < -180) lng += 360;
    base.lng += lng;
    base.lat += formation.lat;
    base.ids.push(formation.id);
  }
  return bases
    .map((base) => ({ ids: base.ids, count: base.ids.length, at: [base.lng / base.ids.length, base.lat / base.ids.length] }))
    .sort((one, other) => other.count - one.count);
};

// Those fighting beside the player: every country on its side of the wars it is in that stand, each once, by the
// name the war record spells it, with its formations and the orders they are under (its own, its staff's, the
// story's). [{ name, count, strength, orders: [order with ids, count] }], the most formations first.
export const alliesOf = (forces, wars, player) => {
  const own = nameKey(player);
  if (!own) return [];
  const found = new Map();
  for (const war of list(wars)) {
    if (String(war?.status ?? "").trim() !== "active") continue;
    for (const side of [list(war.sideA), list(war.sideB)]) {
      if (!side.some((name) => nameKey(name) === own)) continue;
      for (const name of side) if (nameKey(name) && nameKey(name) !== own && !found.has(nameKey(name))) found.set(nameKey(name), String(name).trim());
    }
  }
  return [...found.values()].map((name) => {
    const body = ownFormations(forces, name);
    return { name, count: body.length, strength: summed(body).strength, orders: ordersOf(forces, name).standing };
  }).sort((one, other) => other.count - one.count || (one.name < other.name ? -1 : 1));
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
