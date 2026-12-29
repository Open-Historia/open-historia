/*! Open Historia — border deployments for the War Room. AGPL-3.0-or-later (see LICENSE). */
import { advanceDrawn, planAdvance } from "./advance.js";
import { acrossLink } from "./atlas.js";
import { kmBetween, localKmAround } from "./globe.js";
import { applyForcesOp } from "./ops.js";
import { incursionsOf, incursionsWhere, nameKey, relationsOf } from "./parties.js";
import { borderLine } from "./staff.js";
import { marches, normalizeForces, pointOf } from "./state.js";

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const held = (reading, lng, lat) => {
  const region = reading.atlas.regionAt(lng, lat);
  return region < 0 ? "" : nameKey(reading.ground.holderAt(lng, lat, region));
};

// Connected components of the player's land. A front on the mainland must
// never pick a nearer island division and put it on a transport.
const components = (reading, owner) => {
  const { atlas, holders } = reading;
  const component = new Int32Array(atlas.regions.length).fill(-1);
  for (const { index } of atlas.regions) {
    if (component[index] !== -1 || nameKey(holders.holder(index)) !== owner) continue;
    const queue = [index];
    component[index] = index;
    for (const region of queue) {
      for (const edge of atlas.regions[region].links) {
        const link = atlas.links[edge], other = acrossLink(link, region);
        if (link.kind !== "land" || component[other] !== -1 || nameKey(holders.holder(other)) !== owner) continue;
        component[other] = index;
        queue.push(other);
      }
    }
  }
  return component;
};

// Use the staff's inset line on each shared land edge, not the centroids
// of the two regions. Split stretches stay separate in the preview.
export const borderSections = ({ ground, player, world, era = 2 }) => {
  const owner = nameKey(player);
  if (!owner || !ground?.atlas) return [];
  const { atlas, holders } = ground;
  const relations = relationsOf({ wars: world?.wars });
  const component = components(ground, owner);
  const borders = new Map();
  for (const { index, links } of atlas.regions) {
    if (component[index] === -1) continue;
    const neighbours = new Map();
    for (const edge of links) {
      const link = atlas.links[edge];
      if (link.kind !== "land") continue;
      const other = acrossLink(link, index);
      const country = holders.holder(other);
      if (!country || nameKey(country) === owner) continue;
      if (!neighbours.has(country)) neighbours.set(country, new Set());
      neighbours.get(country).add(other);
    }
    for (const [country, across] of neighbours) {
      const path = borderLine({ atlas, era }, index, region => across.has(region))?.path ?? [];
      const line = path.map(pointOf).filter(point => point && atlas.regionAt(...point) === index && held(ground, ...point) === owner);
      if (!line.length) continue;
      if (!borders.has(country)) borders.set(country, {
        id: country, country, era, lines: [], enemy: relations.hostile(player, country), component,
      });
      borders.get(country).lines.push(line);
    }
  }
  return [...borders.values()].sort((a, b) => Number(b.enemy) - Number(a.enemy) || compare(a.country, b.country));
};

const distance = (local, lng, lat) => {
  const [x, y] = local(lng, lat);
  return x * x + y * y;
};

// Limit the force first by nearness, then distribute those chosen over
// the whole reachable line. Break ties by id so confirming the same
// positions on different frames gives the very same assignments.
const distribute = (body, points, measure) => {
  const remaining = new Set(body);
  const assigned = [];
  for (let i = 0; i < body.length; i++) {
    const station = points[Math.floor((i + 0.5) * points.length / body.length)];
    const local = localKmAround(...station, measure);
    let best = Infinity, chosen;
    for (const unit of remaining) {
      const km2 = distance(local, unit.lng, unit.lat);
      if (km2 < best) { best = km2; chosen = unit; }
    }
    remaining.delete(chosen);
    assigned.push({ unit: chosen, station });
  }
  // A greedy choice can send the last unit back across the others.
  // Exchange nearby assignments only when it shortens the total march.
  // Bound this pass even on fronts with thousands of formations.
  const km = ({ lng, lat }, at) => kmBetween(lng, lat, ...at, measure);
  const lengths = assigned.map(({ unit, station }) => km(unit, station));
  for (let i = 0; i < assigned.length; i++) {
    const a = assigned[i];
    for (let j = i + 1; j < Math.min(i + 33, assigned.length); j++) {
      const b = assigned[j];
      const first = km(b.unit, a.station), second = km(a.unit, b.station);
      if (first + second >= lengths[i] + lengths[j]) continue;
      [a.unit, b.unit] = [b.unit, a.unit];
      lengths[i] = first;
      lengths[j] = second;
    }
  }
  return assigned;
};

const refused = reason => ({ ok: false, reason, units: [], slots: {}, arrows: {}, stations: {} });

export const draftBorder = ({ section, ground, player, world, picked = [], count = 0, arrow = [] }) => {
  const owner = nameKey(player);
  if (!owner || !section?.lines?.length || !ground?.atlas || !world?.forces) return refused("stale");
  const { atlas } = ground;
  const foe = nameKey(section.country);
  const advance = arrow.length > 0;
  if (advance && !relationsOf({ wars: world.wars }).hostile(player, section.country)) return refused("neutral");
  if (advance && !advanceDrawn(arrow, atlas.measure)) return refused("arrow");
  const positions = new Map();
  for (const point of section.lines.flat()) {
    const group = section.component[atlas.regionAt(...point)];
    if (group === undefined || group < 0 || held(ground, ...point) !== owner) continue;
    if (!positions.has(group)) positions.set(group, []);
    positions.get(group).push(point);
  }
  const pickedIds = new Set(picked);
  const candidates = [];
  for (const unit of normalizeForces(world.forces).formations) {
    if (nameKey(unit.owner) !== owner || !marches(unit) || unit.strength <= 0 ||
        ["at-sea", "flying", "falling-back", "cut-off"].includes(unit.state)) continue;
    if (pickedIds.size ? !pickedIds.has(unit.id) : unit.order || unit.state === "fighting") continue;
    const group = section.component[atlas.regionAt(unit.lng, unit.lat)];
    if (!positions.has(group) || held(ground, unit.lng, unit.lat) !== owner) continue;
    const local = localKmAround(unit.lng, unit.lat, atlas.measure);
    let km2 = Infinity;
    for (const point of positions.get(group)) km2 = Math.min(km2, distance(local, ...point));
    candidates.push({ unit, group, km2 });
  }
  if (pickedIds.size && candidates.length !== pickedIds.size) return refused("selected");
  if (!candidates.length) return refused("empty");
  candidates.sort((a, b) => a.km2 - b.km2 || compare(a.unit.id, b.unit.id));
  const selected = pickedIds.size || !count ? candidates : candidates.slice(0, Math.max(1, Math.floor(count)));
  const groups = new Map();
  for (const { unit, group } of selected) {
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(unit);
  }
  const assigned = [];
  for (const [group, units] of groups) assigned.push(...distribute(units, positions.get(group), atlas.measure));
  const ways = new Map();
  if (advance) {
    const march = planAdvance({
      drawn: arrow, measure: atlas.measure,
      formations: assigned.map(({ unit, station }) => ({ id: unit.id, lng: station[0], lat: station[1] })),
      land: (lng, lat) => {
        const who = held(ground, lng, lat);
        return who === owner || who === foe;
      },
    });
    for (const { unit, way } of march.arrows) {
      if (held(ground, ...way.at(-1)) === foe) ways.set(unit, way);
    }
    if (!ways.size) return refused("route");
  }
  const units = [], slots = {}, arrows = {}, stations = {}, previous = {};
  for (const { unit, station } of assigned) {
    const id = unit.id, way = ways.get(id);
    units.push(id);
    previous[id] = [unit.order, unit.mode, unit.lng, unit.lat];
    stations[id] = station;
    slots[id] = way ? way.at(-1) : station;
    // Divisions facing a coast or neutral neighbour cover their assigned
    // stretch while the rest advance. An absent arrow uses the slot itself.
    if (way) arrows[id] = [[unit.lng, unit.lat], ...way];
  }
  return { ok: true, reason: "", section, units, slots, arrows, stations, previous, available: candidates.length };
};

export const issueBorder = ({ plan, ground, world, game }) => {
  if (!plan?.ok || game.humanCountries?.length) throw new Error("stale");
  const player = game.country;
  const context = { player, date: game.gameDate };
  const advanced = Object.keys(plan.arrows);
  const move = advanced.length > 0;
  const op = {
    op: "order", kind: move ? "move" : "hold", units: plan.units, slots: plan.slots,
    shape: "border", shapeAt: plan.section.country,
    ...(move ? { arrows: plan.arrows } : { path: plan.section.lines.find(line => line.length > 1) }),
  };
  const relations = relationsOf({ wars: world.wars });
  const reading = {
    owner: player, relations, atlas: ground.atlas, holders: ground.holders,
    holderAt: (point, region) => ground.ground.holderAt(...point, region),
  };
  if (move && (!relations.hostile(player, plan.section.country) ||
      incursionsOf(op, { ...reading, modes: ["conquer"] }).length ||
      incursionsWhere(Object.values(plan.arrows).flat(), reading).length)) throw new Error("stale");
  let forces = world.forces;
  if (move) {
    const stay = plan.units.filter(id => !Object.hasOwn(plan.arrows, id));
    if (stay.length) forces = applyForcesOp(forces, { op: "mode", units: stay, mode: "defend" }, context).forces;
    forces = applyForcesOp(forces, { op: "mode", units: advanced, mode: "conquer" }, context).forces;
  }
  const result = applyForcesOp(forces, op, context);
  if (result.order?.units?.length !== plan.units.length) throw new Error("stale");
  return result;
};
