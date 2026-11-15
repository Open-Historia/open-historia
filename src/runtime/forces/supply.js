/*! Open Historia — forces: supply that has to be laid, carried and kept open © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "supplies reach areas too fast. im blitzkrieging and supplies are reaching
// everywhere despite not having time to setup those supply lines" (the owner,
// 2026-11-14). In the old engine supply was a number read off where a troop
// stood that day: how far it was, through its own side's ground, from any
// home ground or landing place. Nothing was laid, carried or stocked, so ground
// taken in the morning supplied as well as ground held for a year.
//
// Here supply is three things that each take time:
//
//   the line    Every region has a level, 0 to 1: how far its holder's supply
//               line is laid through it. A region held all along is at 1. One
//               that changes hands starts again at 0, and its new holder lays
//               the line forward from a neighbour already laid (or in from the
//               sea, where it has a port to bring it from), RAILHEAD_KM a day:
//               slower than a fast advance. Only a region laid in full passes
//               the line on to the next.
//   the source  A country's lines begin on its home soil (its cities, where
//               the map has them) and run through every laid region it, or
//               one fighting beside it, holds. The farther from a source, the
//               less arrives. What comes in by sea is limited by its ports.
//   the stock   A formation carries days of supply (STOCK_DAYS). Resting,
//               marching and fighting use it; it is refilled from the nearest
//               laid ground, or the railhead of ground being laid, by cart and
//               lorry over at most HAUL_KM, and only through ground its own
//               side holds. So a formation sent deep without taking ground
//               lives on what it carries; one that is cut off goes dry; and
//               without stock it cannot attack, wastes away, and in the end
//               surrenders.
//
// Moving is not taking (orders.js), and this is where that matters: to supply
// an advance its ground has to be taken, and the line laid through it.
//
// Pure, and runs in bare node.

import { acrossLink, heapPop, heapPush, linkPlace } from "./atlas.js";
import { HAUL_KM, HOME_RELINK, LOW_STOCK_DAYS, PORT_FEEDS, RAILHEAD_KM, REFILL_PER_DAY, STARVING_LOSS, STOCK_DAYS, SUPPLY_FAR, SUPPLY_FULL_KM, SUPPLY_LEAST, SURRENDER_DAYS, USE_FIGHT, USE_MARCH, USE_REST, FORCED_COST } from "./constants.js";
import { kmBetween, pointBetween } from "./globe.js";
import { nameKey } from "./parties.js";

// What bringing a line across the sea counts as, in kilometres of line, each end.
const SEA_END_KM = 150;
// A region with this much coast has somewhere to land supplies.
const PORT_COAST_KM = 3;
// A region counts as at least this far across when a line is laid through it (a city state is not linked in an hour).
const SPAN_LEAST_KM = 20;
// How many borders out a formation's carts look for laid ground.
const HAUL_STEPS_MOST = 6;

// The levels of every region as a run begins: 1 for all but those the world kept as less.
export const readLevels = (atlas, lines) => {
  const level = new Float64Array(atlas.regions.length).fill(1);
  for (const [id, share] of Object.entries(lines && typeof lines === "object" ? lines : {})) {
    const region = atlas.indexOf.get(id);
    const value = Number(share);
    if (region !== undefined && Number.isFinite(value)) level[region] = value < 0 ? 0 : value > 1 ? 1 : value;
  }
  return level;
};
export const writeLevels = (atlas, level) => {
  const out = {};
  for (let region = 0; region < level.length; region += 1) if (level[region] < 1) out[atlas.regions[region].id] = Math.round(level[region] * 1000) / 1000;
  return out;
};

// How far a region's own inside place is from one of its crossings.
const spokeOf = (atlas, region, link) => {
  if (!link.spokes) link.spokes = [-1, -1];
  const side = link.a === region ? 0 : 1;
  if (link.spokes[side] < 0) {
    const place = linkPlace(link, region);
    const inside = atlas.regions[region].at;
    link.spokes[side] = kmBetween(inside[0], inside[1], place[0], place[1], atlas.measure);
  }
  return link.spokes[side];
};

const coastal = (atlas, region) => atlas.regions[region].coastKm >= PORT_COAST_KM;

// What arrives at a place of a line that far from its source, 0 to 1.
export const arrivesAt = (far, era) => {
  const full = SUPPLY_FULL_KM[era];
  if (!(far < Infinity)) return 0;
  if (far <= full) return 1;
  const most = full * SUPPLY_FAR;
  return far >= most ? SUPPLY_LEAST : 1 - ((1 - SUPPLY_LEAST) * (far - full)) / (most - full);
};

// A country's supply net today: how far every region it can use is from a
// source along laid ground (Infinity where none reaches), and which of them
// are fed across the sea. Kept for the day; made again when ground or a line changes.
//   { far, sea, seaFar, ports, usable }
export const networkOf = (run, owner) => {
  const key = nameKey(owner);
  const kept = run.networks.get(key);
  if (kept) return kept;
  const { atlas, holders, relations, level } = run;
  const count = atlas.regions.length;
  const friends = new Map();
  const friend = (name) => {
    if (!name) return false;
    let known = friends.get(name);
    if (known === undefined) {
      known = relations.together(owner, name);
      friends.set(name, known);
    }
    return known;
  };
  const usable = new Uint8Array(count);
  const home = [];
  const isGroup = holders.isGroup(owner);
  for (let region = 0; region < count; region += 1) {
    if (!friend(holders.holder(region))) continue;
    usable[region] = 1;
    if (level[region] < 1) continue;
    // Home soil: its own or a partner's lawful land; for a group, its own area.
    if (friend(holders.sovereign(region)) || (isGroup && nameKey(holders.group(region)) === key)) home.push(region);
  }
  let sources = run.anyCity ? home.filter((region) => run.cityRegions[region] === 1) : home;
  if (sources.length === 0) sources = home;
  const SEA = count;
  const far = new Float64Array(count + 1).fill(Infinity);
  const sea = new Uint8Array(count + 1);
  const heap = [];
  for (const region of sources) {
    far[region] = 0;
    heapPush(heap, 0, region);
  }
  const open = typeof run.seaOpen === "function" ? run.seaOpen(owner) !== false : true;
  while (heap.length > 0) {
    const [d, node] = heapPop(heap);
    if (d > far[node]) continue;
    if (node === SEA) {
      for (let region = 0; region < count; region += 1) {
        if (!usable[region] || level[region] < 1 || !coastal(atlas, region) || d + SEA_END_KM >= far[region]) continue;
        far[region] = d + SEA_END_KM;
        sea[region] = 1;
        heapPush(heap, far[region], region);
      }
      continue;
    }
    if (open && coastal(atlas, node) && d + SEA_END_KM < far[SEA]) {
      far[SEA] = d + SEA_END_KM;
      heapPush(heap, far[SEA], SEA);
    }
    for (const at of atlas.regions[node].links) {
      const link = atlas.links[at];
      const next = acrossLink(link, node);
      if (!usable[next] || level[next] < 1) continue;
      const total = d + spokeOf(atlas, node, link) + spokeOf(atlas, next, link) + link.gapKm;
      if (total >= far[next]) continue;
      far[next] = total;
      sea[next] = sea[node];
      heapPush(heap, total, next);
    }
  }
  let ports = 0;
  for (let region = 0; region < count; region += 1) if (sea[region] && coastal(atlas, region)) ports += 1;
  const net = { far, sea, seaFar: far[SEA], ports, usable };
  run.networks.set(key, net);
  return net;
};

// A day's laying of lines: every region not laid in full, whose holder has
// laid ground next to it (or a port to bring the line in by), is laid a day's
// work further. The end of each such line, its railhead, is where troops are
// fed from until it is done.
export const layLines = (run) => {
  const { atlas, holders, relations, level, era } = run;
  run.railheads.clear();
  for (let region = 0; region < level.length; region += 1) {
    if (level[region] >= 1) continue;
    const holder = holders.holder(region);
    if (!holder) continue;
    const net = networkOf(run, holder);
    let best = Infinity;
    let entry = null;
    let bySea = false;
    for (const at of atlas.regions[region].links) {
      const link = atlas.links[at];
      const next = acrossLink(link, region);
      if (!(net.far[next] < Infinity) || level[next] < 1) continue;
      const total = net.far[next] + spokeOf(atlas, next, link) + link.gapKm;
      if (total < best) {
        best = total;
        entry = linkPlace(link, region);
        bySea = net.sea[next] === 1;
      }
    }
    if (coastal(atlas, region) && net.seaFar + SEA_END_KM < best) {
      best = net.seaFar + SEA_END_KM;
      entry = atlas.regions[region].coast[0] ?? atlas.regions[region].at;
      bySea = true;
    }
    if (!entry) continue;
    const record = atlas.regions[region];
    const rate = (RAILHEAD_KM[era] * (relations.together(holder, holders.sovereign(region)) ? HOME_RELINK : 1)) / Math.max(SPAN_LEAST_KM, record.spanKm);
    level[region] = Math.min(1, level[region] + rate);
    if (level[region] >= 1) {
      run.networksStale = true;
      continue;
    }
    const share = Math.min(1, level[region] * 2);
    const at = pointBetween(entry[0], entry[1], record.at[0], record.at[1], share, atlas.measure);
    run.railheads.set(region, { at, far: best + kmBetween(entry[0], entry[1], at[0], at[1], atlas.measure), sea: bySea });
  }
};

// What reaches one formation today, 0 to 1, and whether it comes by sea.
const feedOf = (run, troop, net) => {
  const { atlas, level, era, holders, relations } = run;
  const start = troop.region;
  if (start < 0) return { feed: 1, sea: false };
  if (net.usable[start] && level[start] >= 1 && net.far[start] < Infinity) return { feed: arrivesAt(net.far[start], era), sea: net.sea[start] === 1 };
  const haul = HAUL_KM[era];
  let best = 0;
  let sea = false;
  const seen = new Set([start]);
  let edge = [start];
  const weigh = (region) => {
    if (level[region] >= 1) {
      if (!(net.far[region] < Infinity)) return;
      const record = atlas.regions[region];
      const off = region === start ? 0 : Math.max(0, kmBetween(troop.lng, troop.lat, record.at[0], record.at[1], atlas.measure) - record.spanKm / 2);
      const feed = arrivesAt(net.far[region], era) * Math.max(0, 1 - off / haul);
      if (feed > best) {
        best = feed;
        sea = net.sea[region] === 1;
      }
      return;
    }
    const head = run.railheads.get(region);
    if (!head || !relations.together(troop.owner, holders.holder(region))) return;
    const feed = arrivesAt(head.far, era) * Math.max(0, 1 - kmBetween(troop.lng, troop.lat, head.at[0], head.at[1], atlas.measure) / haul);
    if (feed > best) {
      best = feed;
      sea = head.sea;
    }
  };
  for (let step = 0; step <= HAUL_STEPS_MOST && edge.length > 0; step += 1) {
    const next = [];
    for (const region of edge) {
      // Carts go only through ground its own side holds (and the ground it stands on).
      if (region !== start && !net.usable[region]) continue;
      weigh(region);
      for (const at of atlas.regions[region].links) {
        const other = acrossLink(atlas.links[at], region);
        if (seen.has(other)) continue;
        seen.add(other);
        const record = atlas.regions[other];
        if (kmBetween(troop.lng, troop.lat, record.at[0], record.at[1], atlas.measure) - record.spanKm / 2 > haul) continue;
        next.push(other);
      }
    }
    edge = next;
  }
  return { feed: best, sea };
};

// The morning: every formation's supply for the day. What comes by sea is shared out where the ports cannot bring it all.
export const feedTroops = (run) => {
  if (run.networksStale) {
    run.networks.clear();
    run.networksStale = false;
  }
  layLines(run);
  const bySea = new Map();
  for (const troop of run.troops) {
    if (troop.gone) continue;
    const net = networkOf(run, troop.owner);
    const { feed, sea } = feedOf(run, troop, net);
    troop.feed = feed;
    troop.seaFed = sea && feed > 0;
    if (troop.seaFed) {
      if (!bySea.has(troop.key)) bySea.set(troop.key, { troops: [], ports: Math.max(1, net.ports) });
      bySea.get(troop.key).troops.push(troop);
    }
  }
  for (const { troops, ports } of bySea.values()) {
    const room = ports * PORT_FEEDS[run.era];
    if (troops.length <= room) continue;
    for (const troop of troops) troop.feed *= room / troops.length;
  }
};

// What a formation's stock makes of its attack, its defence or its pace: 1 with
// LOW_STOCK_DAYS in hand, down to `least` with none.
export const stockFactor = (troop, least) => (troop.stock >= LOW_STOCK_DAYS ? 1 : least + ((1 - least) * Math.max(0, troop.stock)) / LOW_STOCK_DAYS);

// The evening: what the day used, what came up, and what going without does:
// a formation with nothing left wastes, and one cut off for long surrenders.
export const consume = (run) => {
  const most = STOCK_DAYS[run.era];
  for (const troop of run.troops) {
    if (troop.gone) continue;
    const use = troop.fought ? USE_FIGHT : troop.moved > 1 ? USE_MARCH * (troop.forced ? FORCED_COST : 1) : USE_REST;
    const before = troop.stock;
    troop.stock = Math.max(0, Math.min(most, troop.stock + REFILL_PER_DAY * troop.feed - use));
    if (troop.stock > 0) {
      troop.dry = 0;
      continue;
    }
    troop.dry += 1;
    if (before > 0) run.say({ k: "dry", id: troop.id, owner: troop.owner, at: troop.region });
    run.lose(troop, STARVING_LOSS);
    if (troop.dry >= SURRENDER_DAYS && !(troop.feed > 0)) run.finish(troop, "surrendered");
  }
};
