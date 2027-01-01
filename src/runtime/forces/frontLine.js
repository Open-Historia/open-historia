/*! Open Historia — country fronts on the current ground. AGPL-3.0-or-later. */
import { acrossLink, samplesOf } from "./atlas.js";
import { CONTACT_KM, TAKE_KM } from "./constants.js";
import { takingFor, worldOf } from "./core/worlds.js";
import { kmBetween, localKmAround, pointBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { returnGroups } from "./frontReturn.js";
import { PATH_POINTS_MOST, pointOf } from "./state.js";

// The line a country holds a region's border with the enemy on: the places that
// border may be crossed at, in the order they lie round the region, each a
// little back from the border on its own ground. null where it has no such border.
// (The engine's core: planner.rs border_line. `enemys` is asked of the region across each of the region's links.)
export const borderLine = (run, region, enemys) => {
  const { atlas, era } = run;
  const links = atlas.regions[region].links;
  const enemy = new Uint8Array(links.length);
  links.forEach((at, k) => {
    const link = atlas.links[at];
    enemy[k] = enemys(link.a === region ? link.b : link.a) ? 1 : 0;
  });
  const out = takingFor(atlas.measure).borderLine(worldOf(atlas), region, enemy, TAKE_KM[era], PATH_POINTS_MOST);
  if (out.length === 0) return null;
  const path = [];
  for (let at = 0; at < out[1]; at += 1) path.push([out[2 + at * 2], out[3 + at * 2]]);
  return { path, km: out[0] };
};

export const held = (reading, lng, lat) => {
  const region = reading.atlas.regionAt(lng, lat);
  return region < 0 ? "" : nameKey(reading.ground.holderAt(lng, lat, region));
};

// Decide from the actual holder at a point, including inside a split region.
// A political border by itself never supplies access or changes ownership.
export const stagingSide = (relations, player, target = "") => {
  const owner = nameKey(player);
  const known = new Map();
  return name => {
    const key = nameKey(name);
    if (!known.has(key)) known.set(key, key === owner || relations?.mayStage?.(player, name, target) === true);
    return known.get(key);
  };
};

// Connected components of land available to this front. A front on the mainland must
// never pick a nearer island division and put it on a transport.
export const components = (reading, owner, manual = false, oursAt = stagingSide(null, owner)) => {
  const { atlas, holders } = reading;
  // A line drawn inside a partially controlled region can use ground the
  // player already holds, even before the whole region changes hands.
  const occupied = new Set();
  if (manual) for (const index of reading.ground.regions?.() ?? []) {
    if (reading.ground.shareOf(index, oursAt) > 0) occupied.add(index);
  }
  const ours = index => occupied.has(index) || oursAt(holders.holder(index));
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

// A border can cross a region long before its majority changes. Use the
// ground samples already employed by the combat engine. Only keep stations
// on our own side, one per stretch, and never connect across open water.
function contacts(reading, oursAt, region, names, country, depth) {
  const { atlas } = reading;
  const samples = samplesOf(atlas, region);
  const local = localKmAround(...atlas.regions[region].at, atlas.measure);
  const ours = [], theirs = [], target = nameKey(country);
  const square = value => value * value;
  const distance = (a, b) => square(a.x - b.x) + square(a.y - b.y);
  const reach = square(depth * 1.65), gap = square(.75 * depth);
  for (let i=0; i<names.length; i++) {
    const key = nameKey(names[i]);
    if (!oursAt(key) && key !== target) continue;
    const at = pointOf([samples[2*i],samples[2*i+1]]);
    if (!at) continue;
    const [x,y] = local(...at);
    (oursAt(key) ? ours : theirs).push({ at, x, y });
  }
  if (!ours.length || !theirs.length) return [];
  const edge = [];
  for (const point of ours) {
    if (!theirs.some(other => distance(point, other) <= reach)) continue;
    if (edge.some(prior => distance(point, prior) < gap)) continue;
    if (oursAt(held(reading,...point.at))) edge.push(point);
  }
  const lines = [];
  while (edge.length) {
    let point = edge.shift();
    const line = [point.at];
    while (edge.length) {
      let best = -1, least = square(2.1 * depth);
      for (let i=0; i<edge.length; i++) {
        const d = distance(point,edge[i]);
        if (d>=least) continue;
        const middle = pointBetween(...point.at,...edge[i].at,.5,atlas.measure);
        if (atlas.regionAt(...middle) !== region || !oursAt(held(reading,...middle))) continue;
        best = i;
        least = d;
      }
      if (best<0) break;
      [point] = edge.splice(best,1);
      line.push(point.at);
    }
    lines.push(line);
  }
  return lines;
}

// For a partly occupied neighbouring province, keep only the stretches
// still facing that country, not the old edge behind the new line.
function stillFacing(reading, across, country, at, depth) {
  const { ground, atlas } = reading;
  for (const region of across) {
    if (!ground.has(region)) return true;
    const names = ground.namesOf(region);
    if (!names) return true;
    const samples = samplesOf(atlas, region);
    for (let i=0; i<names.length; i++) {
      if (names[i] === country && kmBetween(...at, samples[2*i], samples[2*i+1], atlas.measure) <= depth*2) return true;
    }
  }
  return false;
}

export function frontSections(reading, player, era, relations, target = "") {
  const owner = nameKey(player);
  if (!owner || !reading?.atlas) return [];
  const { atlas, holders, ground } = reading;
  const hosts = stagingSide(relations, player, target);
  const component = components(reading, owner, true, hosts);
  const fronts = new Map();
  const facing = country => {
    if (!fronts.has(country)) fronts.set(country, stagingSide(relations, player, country));
    return fronts.get(country);
  };
  const borders = new Map(), depth = CONTACT_KM[era];
  const include = (country, lines) => {
    if (!lines.length) return;
    if (!borders.has(country)) borders.set(country, {
      id: country, country, era, lines: [], enemy: relations.hostile(player, country), component,
    });
    borders.get(country).lines.push(...lines);
  };
  const relevant = country => country && nameKey(country) !== owner && (!target || nameKey(country) === nameKey(target));
  for (const { index, links } of atlas.regions) {
    if (component[index] === -1) continue;
    if (ground.has(index)) {
      const names = ground.namesOf(index);
      for (const country of new Set(names)) {
        if (!relevant(country) || !relations.hostile(player,country)) continue;
        include(country, contacts(reading,facing(country),index,names,country,depth));
      }
    }
    const neighbours = new Map();
    for (const edge of links) {
      const link = atlas.links[edge];
      if (link.kind !== "land") continue;
      const other = acrossLink(link, index);
      const country = holders.holder(other);
      if (!relevant(country)) continue;
      if (!neighbours.has(country)) neighbours.set(country, new Set());
      neighbours.get(country).add(other);
    }
    for (const [country, across] of neighbours) {
      const oursAt = facing(country);
      if (!ground.has(index) && !oursAt(holders.holder(index))) continue;
      const path = borderLine({ atlas, era }, index, region => across.has(region))?.path ?? [];
      const shifted = relations.hostile(player,country) && [...across].some(region => ground.has(region));
      let line = [];
      for (const p of path) {
        const at = pointOf(p);
        if (at && atlas.regionAt(...at) === index && oursAt(held(reading,...at)) &&
            (!shifted || stillFacing(reading,across,country,at,depth))) line.push(at);
        else if (line.length) { include(country,[line]); line = []; }
      }
      if (line.length) include(country,[line]);
    }
  }
  return [...borders.values()].sort((a,b) => Number(b.enemy)-Number(a.enemy) || (a.country < b.country ? -1 : 1));
}

// A country hold follows the moving line. A hand-drawn front, a garrison
// order and a peacetime deployment keep the exact places the player chose.
// Keep a station if it is still needed. Reassign only the surplus, starting
// with its nearest open sector on the same connected land.
export function followFront(run, order) {
  if (order.by !== "player" || order.kind !== "hold" || order.shape !== "border" ||
      !order.shapeAt || !order.slots || order.trespass) return;
  const fighting = run.relations.hostile(order.owner, order.shapeAt);
  const oursAt = stagingSide(run.relations, order.owner, order.shapeAt);
  // A peace can return yesterday's stations to the other side. Rebase
  // those orders onto the new border before the withdrawal check runs.
  if (!fighting && !order.troops.some(t => order.slots[t.id] && !oursAt(held(run, ...order.slots[t.id])))) return;
  if (run.frontDay !== run.day || !run.frontsToday) {
    run.frontDay = run.day;
    run.frontsToday = new Map();
  }
  const key = JSON.stringify([order.owner,order.shapeAt]);
  if (!run.frontsToday.has(key)) {
    const [line] = frontSections(run,order.owner,run.era,run.relations,order.shapeAt);
    run.frontsToday.set(key,line);
  }
  const section = run.frontsToday.get(key);
  if (!section) return;
  const groups = new Map(), { atlas } = run;
  for (const at of section.lines.flat()) {
    const id = section.component[atlas.regionAt(...at)];
    if (!(id >= 0)) continue;
    if (!groups.has(id)) groups.set(id,{ points:[], troops:[] });
    groups.get(id).points.push(at);
  }
  const slots = { ...order.slots };
  const reachable = returnGroups(run, section.component, groups);
  for (const troop of order.troops) {
    if (troop.out || troop.region < 0) continue;
    let group = groups.get(section.component[troop.region]);
    if (!group && !fighting && section.component[troop.region] < 0) {
      let least = Infinity;
      for (const id of reachable(troop.region)) {
        const option = groups.get(id);
        for (const at of option.points) {
          const km = kmBetween(troop.lng, troop.lat, ...at, atlas.measure);
          if (km < least) { group = option; least = km; }
        }
      }
    }
    if (group) group.troops.push(troop);
  }
  for (const { points, troops } of groups.values()) {
    if (!troops.length) continue;
    const vacancies = new Map(points.map(at => [at.join(","), { at, count: 0 }]));
    for (let i=0; i<troops.length; i++) {
      const at = points[Math.floor((i+.5)*points.length/troops.length)];
      vacancies.get(at.join(",")).count++;
    }
    const open = [];
    for (const troop of troops) {
      const old = slots[troop.id];
      const same = old && vacancies.get(old.join(","));
      if (same?.count > 0) same.count--;
      else open.push(troop);
    }
    for (const troop of open) {
      const old = slots[troop.id] ?? [troop.lng,troop.lat];
      const local = localKmAround(...old,atlas.measure);
      // Prefer an opening within this sector. At the end of a long
      // front an overcrowded local post is better than oscillating
      // hundreds of kilometres towards each new gap.
      const depth = CONTACT_KM[run.era];
      let nearest, least = Infinity;
      for (const item of vacancies.values()) {
        const [x, y] = local(...item.at);
        const crowding = item.count > 0 ? 0 : depth * (1 + Math.min(1, -item.count / 4));
        const cost = Math.sqrt(x*x+y*y) + crowding;
        if (cost < least) { nearest = item; least = cost; }
      }
      if (!nearest) break;
      nearest.count--;
      slots[troop.id] = nearest.at;
    }
  }
  order.slots = slots;
  const line = section.lines.find(l => l.length > 1);
  if (line) order.path = line.slice(0,PATH_POINTS_MOST);
}
