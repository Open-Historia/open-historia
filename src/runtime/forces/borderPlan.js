/*! Open Historia — border deployments for the War Room. AGPL-3.0-or-later (see LICENSE). */
import { ADVANCE_LEAST_KM, advanceDrawn, planAdvance } from "./advance.js";
import { acrossLink } from "./atlas.js";
import { returnGroups } from "./frontReturn.js";
import { kmBetween, localKmAround, offsetBy, pointBetween, wayKm } from "./globe.js";
import { applyForcesOp } from "./ops.js";
import { borderRelations } from "./activeFighting.js";
import { incursionsOf, incursionsWhere, nameKey } from "./parties.js";
import { borderLine } from "./staff.js";
import { ARROW_POINTS_MOST, PATH_POINTS_MOST, marches, normalizeForces, pointOf } from "./state.js";

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const held = (reading, lng, lat) => {
  const region = reading.atlas.regionAt(lng, lat);
  return region < 0 ? "" : nameKey(reading.ground.holderAt(lng, lat, region));
};

// Connected components of the player's land. A front on the mainland must
// never pick a nearer island division and put it on a transport.
const components = (reading, owner, manual = false) => {
  const { atlas, holders } = reading;
  // A line drawn inside a partially controlled region can use ground the
  // player already holds, even before the whole region changes hands.
  const occupied = new Set();
  if (manual) for (const index of reading.ground.regions?.() ?? []) {
    if (reading.ground.shareOf(index, name => nameKey(name) === owner) > 0) occupied.add(index);
  }
  const ours = index => occupied.has(index) || nameKey(holders.holder(index)) === owner;
  const component = new Int32Array(atlas.regions.length).fill(-1);
  for (const { index } of atlas.regions) {
    if (component[index] !== -1 || !ours(index)) continue;
    const queue = [index];
    component[index] = index;
    for (const region of queue) {
      for (const edge of atlas.regions[region].links) {
        const link = atlas.links[edge], other = acrossLink(link, region);
        if (link.kind !== "land" || component[other] !== -1 || !ours(other)) continue;
        component[other] = index;
        queue.push(other);
      }
    }
  }
  return component;
};

// Keep bends in a gesture within the space an order has for them.
// Split at the most distant turn still missing from the line.
const bends = (line, limit, measure) => {
  if (line.length <= limit) return line;
  const kept = [0, line.length - 1];
  while (kept.length < limit) {
    let best = 0.01, index, slot;
    for (let k = 1; k < kept.length; k++) {
      const local = localKmAround(...line[kept[k - 1]], measure);
      const [x, y] = local(...line[kept[k]]);
      for (let i = kept[k - 1] + 1; i < kept[k]; i++) {
        const [u, v] = local(...line[i]);
        const t = Math.max(0, Math.min(1, (u * x + v * y) / (x * x + y * y || 1)));
        const dx = u - t * x, dy = v - t * y;
        const d = dx * dx + dy * dy;
        if (d > best) { best = d; index = i; slot = k; }
      }
    }
    if (!index) break;
    kept.splice(slot, 0, index);
  }
  return kept.map(i => line[i]);
};

const gesture = points => {
  if (!Array.isArray(points) || points.length < 2 || points.length > 512) return null;
  const path = points.map(pointOf);
  return path.every(point => point && Math.abs(point[0]) <= 540) ? path : null;
};

// Look between pointer events too. A fast drag can cross a strait or
// a third country without a single pointer event there.
const trace = (path, measure, visit, step = 3) => {
  if (!visit(path[0])) return false;
  let left = 4096;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const n = Math.max(1, Math.ceil(kmBetween(...a, ...b, measure) / step));
    if (!(n <= left)) return false;
    left -= n;
    for (let k = 1; k < n; k++) if (!visit(pointOf(pointBetween(...a, ...b, k / n, measure)))) return false;
    if (!visit(b)) return false;
  }
  return true;
};

// A brush just across a shared edge may come back to this side, never
// across water or onto a different island.
const inset = (reading, owner, point) => {
  if (held(reading, ...point) === owner) return point;
  const { atlas } = reading;
  const region = atlas.regionAt(...point);
  if (region < 0) return null;
  for (const km of [1, 3, 6]) {
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
      const near = pointOf(offsetBy(...point, x * km, y * km, atlas.measure));
      if (!near || held(reading, ...near) !== owner) continue;
      const home = atlas.regionAt(...near);
      if (region === home || atlas.regions[region].links.some(edge =>
        atlas.links[edge].kind === "land" && acrossLink(atlas.links[edge], region) === home)) return near;
    }
  }
  return null;
};

export const drawFront = ({ ground, player, world, era = 2, points, relations = borderRelations(world, ground) }) => {
  const owner = nameKey(player), path = gesture(points);
  if (!owner || !ground?.atlas || !path) return null;
  const { atlas } = ground;
  const length = wayKm(path, atlas.measure);
  if (length < ADVANCE_LEAST_KM) return null;
  const component = components(ground, owner, true);
  const line = [];
  let group;
  const valid = trace(path, atlas.measure, point => {
    const home = inset(ground, owner, point);
    if (!home) return false;
    const here = component[atlas.regionAt(...home)];
    group ??= here;
    if (!(here >= 0) || here !== group) return false;
    line.push(home);
    return true;
  });
  if (!valid || wayKm(line, atlas.measure) < ADVANCE_LEAST_KM) return null;
  return { id: "manual", manual: true, points: path, country: "", era, lines: [line], component,
    enemy: relations.fights(player) };
};

// Use the staff's inset line on each shared land edge, not the centroids
// of the two regions. Split stretches stay separate in the preview.
export const borderSections = ({ ground, player, world, era = 2, relations = borderRelations(world, ground) }) => {
  const owner = nameKey(player);
  if (!owner || !ground?.atlas) return [];
  const { atlas, holders } = ground;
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

// A slower brush puts more points in one stretch. Give it no more
// troops than another stretch of the same length.
const stationsAlong = (line, count, ground, owner) => {
  const { measure } = ground.atlas;
  const km = [0];
  for (let i = 1; i < line.length; i++) km.push(km[i - 1] + kmBetween(...line[i - 1], ...line[i], measure));
  let next = 1;
  return Array.from({ length: count }, (_, i) => {
    const at = (i + 0.5) * km.at(-1) / count;
    while (next < line.length - 1 && km[next] < at) next++;
    const share = (at - km[next - 1]) / (km[next] - km[next - 1] || 1);
    const point = pointOf(pointBetween(...line[next - 1], ...line[next], share, measure));
    return held(ground, ...point) === owner ? point : line[next];
  });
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

// Each station follows the gesture that starts nearest to it. Keep the
// formation's lateral offset on a bend. Where that would leave the land
// or the enemy's front, try the actual objective before holding the line.
const follow = (route, station, measure, allowed, foeAt) => {
  const local = localKmAround(...route[0], measure);
  const [east, north] = local(...station);
  for (const share of [1, 0.5, 0]) {
    const path = [station, ...route.slice(1).map(point =>
      pointOf(offsetBy(...point, east * share, north * share, measure)))];
    if (path.every(Boolean) && foeAt(path.at(-1)) && trace(path, measure, allowed)) return path;
  }
  return null;
};

// An objective marks the whole far edge of the advance. Match the fronts
// in the direction with less marching, regardless of which end was drawn
// first. Country borders consist of unordered stretches, so first order
// their stations by their position along the objective's axis.
const objectiveRoutes = (assigned, section, objective, ground, allowed, across) => {
  const { measure } = ground.atlas;
  const first = objective[0], last = objective.at(-1);
  const line = first[0] < last[0] || (first[0] === last[0] && first[1] < last[1])
    ? objective : [...objective].reverse();
  const slots = stationsAlong(line, assigned.length, ground, nameKey(section.country));
  const rows = [...assigned];
  if (!section.manual || across) {
    const local = localKmAround(...line[0], measure);
    const [dx, dy] = local(...line.at(-1));
    const along = ({ station }) => {
      const [x, y] = local(...station);
      return x * dx + y * dy;
    };
    rows.sort((a, b) => along(a) - along(b) || compare(a.unit.id, b.unit.id));
  }
  const total = reverse => rows.reduce((sum, { station }, i) =>
    sum + kmBetween(...station, ...slots[reverse ? rows.length - 1 - i : i], measure), 0);
  if (total(true) < total(false)) slots.reverse();
  const ways = new Map(), taken = new Set();
  for (const [i, { unit, station }] of rows.entries()) {
    const way = [station, slots[i]];
    const key = slots[i].join(",");
    if (taken.has(key) || !trace(way, measure, allowed)) continue;
    ways.set(unit.id, way);
    taken.add(key);
  }
  return ways;
};

export const draftBorder = ({ section, ground, player, world, picked = [], count = 0, arrow = [], advances = [], objective = [], allowPartial = false }) => {
  const owner = nameKey(player);
  if (!owner || !section?.lines?.length || !ground?.atlas || !world?.forces) return refused("stale");
  const { atlas } = ground;
  const relations = borderRelations(world, ground);
  if (!Array.isArray(objective) || (objective.length && (advances.length || arrow.length))) return refused("route");
  const strokes = objective.length ? [objective] : advances.length ? advances : arrow.length ? [arrow] : [];
  const sectors = [];
  let country = section.manual ? "" : section.country;
  if (strokes.length && (!relations.fights(player) || (country && !relations.hostile(player, country)))) return refused("neutral");
  const allowed = point => {
    const who = held(ground, ...point);
    return who === owner || who === nameKey(country) || (who && relations.feeds(player, who));
  };
  const foeAt = point => held(ground, ...point) === nameKey(country);
  for (const stroke of strokes) {
    const path = gesture(stroke);
    if (!path || !advanceDrawn(path, atlas.measure)) return refused("arrow");
    const end = path.at(-1), region = atlas.regionAt(...end);
    if (region < 0 || held(ground, ...end) === owner) return refused("route");
    if (!objective.length && section.manual && !inset(ground, owner, path[0])) return refused("route");
    const target = ground.ground.holderAt(...end, region);
    if (!relations.hostile(player, target)) return refused("neutral");
    if (country && nameKey(country) !== nameKey(target)) return refused("route");
    country = target;
    if (objective.length) {
      if (!trace(path, atlas.measure, foeAt)) return refused("route");
      objective = path;
      continue;
    }
    if (!trace(path, atlas.measure, allowed)) return refused("route");
    const route = bends(path, ARROW_POINTS_MOST - 1, atlas.measure);
    sectors.push({ route, local: localKmAround(...path[0], atlas.measure), body: [] });
  }
  if (section.manual && country) section = { ...section, country };
  const positions = new Map();
  for (const point of section.lines.flat()) {
    const group = section.component[atlas.regionAt(...point)];
    if (group === undefined || group < 0 || held(ground, ...point) !== owner) {
      if (section.manual) return refused("stale");
      continue;
    }
    if (!positions.has(group)) positions.set(group, []);
    positions.get(group).push(point);
  }
  const pickedIds = new Set(picked);
  const candidates = [];
  const homeward = returnGroups(ground, section.component, positions);
  for (const unit of normalizeForces(world.forces).formations) {
    if (nameKey(unit.owner) !== owner || !marches(unit) || unit.strength <= 0 ||
        ["at-sea", "flying", "falling-back"].includes(unit.state)) continue;
    if (pickedIds.size ? !pickedIds.has(unit.id) : unit.order || unit.state === "fighting") continue;
    const region = atlas.regionAt(unit.lng, unit.lat);
    if (region < 0) continue;
    const host = nameKey(ground.holders.holder(region));
    const at = held(ground, unit.lng, unit.lat);
    const group = section.component[region];
    if (objective.length && pickedIds.size && host === nameKey(country) &&
        (at === owner || at === host) && unit.state !== "cut-off") {
      // A division already across the line must not march back to its
      // original starting position before continuing the offensive.
      candidates.push({ unit, group: -1, km2: 0 });
      continue;
    }
    const home = positions.has(group) && at === owner;
    if (!home && (strokes.length || !host || host === owner || relations.hostile(player, host)
        || (!pickedIds.size && host !== nameKey(country)) || (at !== owner && at !== host))) continue;
    if (home && unit.state === "cut-off") continue;
    const local = localKmAround(unit.lng, unit.lat, atlas.measure);
    let km2 = Infinity, nearest;
    for (const key of home ? [group] : homeward(region)) {
      for (const point of positions.get(key)) {
        const d = distance(local, ...point);
        if (d < km2) { km2 = d; nearest = key; }
      }
    }
    if (nearest !== undefined) candidates.push({ unit, group: nearest, km2 });
  }
  // A named army can contain fixed garrisons and marching divisions.
  // Interactive previews list the exact eligible subset before approval.
  // Never complete a short selection with someone else's divisions.
  if (pickedIds.size && (!candidates.length || (!allowPartial && candidates.length !== pickedIds.size))) return refused("selected");
  if (!candidates.length) return refused("empty");
  candidates.sort((a, b) => a.km2 - b.km2 || compare(a.unit.id, b.unit.id));
  const selected = pickedIds.size || !count ? candidates : candidates.slice(0, Math.max(1, Math.floor(count)));
  const groups = new Map();
  for (const { unit, group } of selected) {
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(unit);
  }
  const assigned = [];
  for (const [group, units] of groups) {
    if (group === -1) {
      for (const unit of units) assigned.push({ unit, station: [unit.lng, unit.lat] });
      continue;
    }
    const line = positions.get(group);
    const points = section.manual ? stationsAlong(line, units.length, ground, owner) : line;
    assigned.push(...distribute(units, points, atlas.measure));
  }
  const ways = objective.length ? objectiveRoutes(assigned, section, objective, ground, allowed, groups.has(-1)) : new Map();
  if (objective.length && !ways.size) return refused("route");
  if (sectors.length) {
    for (const row of assigned) {
      let nearest = Infinity, chosen;
      for (const sector of sectors) {
        const d = distance(sector.local, ...row.station);
        if (d < nearest) { nearest = d; chosen = sector; }
      }
      chosen.body.push(row);
    }
    for (const { body, route } of sectors) {
      const before = ways.size;
      if (!section.manual && route.length === 2) {
        // The War Room's straight arrows turn along a coast if they can.
        const march = planAdvance({
          drawn: route, measure: atlas.measure,
          formations: body.map(({ unit, station }) => ({ id: unit.id, lng: station[0], lat: station[1] })),
          land: (lng, lat) => allowed([lng, lat]),
        });
        for (const { unit, way } of march.arrows) {
          if (foeAt(way.at(-1)) && trace(way, atlas.measure, allowed)) ways.set(unit, way);
        }
      } else {
        for (const { unit, station } of body) {
          const way = follow(route, station, atlas.measure, allowed, foeAt);
          if (way) ways.set(unit.id, way);
        }
      }
      // Never silently ignore one of the arrows the player approved.
      if (ways.size === before) return refused("route");
    }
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
  return { ok: true, reason: "", section, objective, units, slots, arrows, stations, previous, available: candidates.length };
};

export const issueBorder = ({ plan, ground, world, game }) => {
  if (!plan?.ok || game.humanCountries?.length) throw new Error("stale");
  const player = game.country;
  const context = { player, date: game.gameDate };
  const advanced = Object.keys(plan.arrows);
  const move = advanced.length > 0;
  const line = plan.section.lines.find(path => path.length > 1);
  const custom = plan.section.manual && !move;
  const op = {
    op: "order", kind: move ? "move" : "hold", units: plan.units, slots: plan.slots,
    shape: custom ? "line" : "border",
    shapeAt: custom ? ground.nameOf(ground.atlas.regionAt(...line[Math.floor(line.length / 2)])) : plan.section.country,
    ...(move ? { arrows: plan.arrows } : { path: custom ? bends(line, PATH_POINTS_MOST, ground.atlas.measure) : line }),
  };
  const relations = borderRelations(world, ground);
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
  // Replacing the initiating troops' existing order must not lose the
  // incursion it was carrying out. A reply is never its own authority.
  if (move && relations.incursion?.(player, plan.section.country)) {
    const order = { ...result.order, against: [plan.section.country] };
    const orders = result.forces.orders.map(entry => entry.id === order.id ? order : entry);
    return { ...result, order, forces: normalizeForces({ ...result.forces, orders }) };
  }
  return result;
};
