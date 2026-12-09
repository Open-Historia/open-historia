/*! Open Historia — forces: supply that has to be laid, carried and kept open © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "supplies reach areas too fast. im blitzkrieging and supplies are reaching
// everywhere despite not having time to setup those supply lines" (the owner,
// 2026-11-14). In the old engine supply was a number read off where a troop
// stood that day: how far it was, through its own side's ground, from any
// home ground or landing place. Nothing was laid, carried or stocked, so ground
// taken in the morning supplied as well as ground held for a year.
//
// Here supply is three things that each take time, and it runs only over
// ground its own side holds (ground.js):
//
//   the line    Every region has a level, 0 to 1: how far its holder's supply
//               line is laid through it. A region held all along is at 1. One
//               that changes hands in the world's records starts again at 0,
//               and its new holder lays the line forward from a neighbour
//               already laid (or in from the sea, where it has a port to bring
//               it from, on a coast its side's fleets keep open: naval.js
//               commandSea), RAILHEAD_KM a day: slower than a fast advance. Only
//               a region laid in full passes the line on to the next, and only
//               over a crossing its side holds.
//   the source  A country's lines begin on its home soil: in the part of its
//               laid ground that its capital is in (or a partner's capital),
//               and in any other part large enough to live on by itself (a
//               good share of its home towns: half a country cut off from the
//               other half fights on). Ground joined to such a part by held
//               crossings, or by sea, is supplied, and the farther from a
//               source the less arrives. A small part cut off is a pocket,
//               whatever towns it has. What comes in by sea is limited by its ports.
//   the stock   A formation carries days of supply (STOCK_DAYS). Resting,
//               marching and fighting use it; it is refilled from the nearest
//               laid ground, or the railhead of ground being laid, by cart and
//               lorry over at most HAUL_KM, by crossings and ground its side
//               holds. One standing on ground its side does not hold (sent
//               to attack, or only to move) is still reached while its side's
//               ground is close behind it (FORWARD_KM). So troops that go deep
//               without taking ground live on what they carry; a spearhead
//               whose ground behind it is retaken is cut off; and without
//               stock a formation cannot attack, wastes away, and in the end
//               surrenders.
//
// Its side, for supply, is its own country, those fighting beside it, and a
// country that has given its troops leave to be there: a base in an ally's
// country is fed by its host.
//
// Pure, and runs in bare node.

import { acrossLink, heapPop, heapPush, linkPlace } from "./atlas.js";
import { CORRIDOR_COST, CORRIDOR_KM, CORRIDOR_TROOPS_KM, FORCED_COST, FORWARD_KM, HAUL_KM, HOME_RELINK, TAKE_KM, LOW_STOCK_DAYS, RAILHEAD_KM, REFILL_PER_DAY, STARVING_LOSS, STOCK_DAYS, SUPPLY_FAR, SUPPLY_FULL_KM, SUPPLY_LEAST, SURRENDER_DAYS, TRIAL_FIDELITY, USE_FIGHT, USE_MARCH, USE_REST } from "./constants.js";
import { kmBetween, pointBetween } from "./globe.js";
import { nameKey } from "./parties.js";
import { supplyOf } from "./taking.js";

// What bringing a line across the sea counts as, in kilometres of line, each end.
const SEA_END_KM = 150;
// A region with this much coast has somewhere to land supplies.
const PORT_COAST_KM = 3;
// A region counts as at least this far across when a line is laid through it (a city state is not linked in an hour).
const SPAN_LEAST_KM = 20;
// A part of a country's laid ground with no capital in it still lives on itself when it has at least this
// share of the country's home towns, and no fewer than this many.
const LIVES_ON_SHARE = 0.25;
const LIVES_ON_LEAST = 3;
// How many borders out a formation's carts look for laid ground.
const HAUL_STEPS_MOST = 6;

// ---- corridors: supply carried within reach of the enemy's ground -------------------------------------------------
// A road the enemy's ground lies near is a road under his guns (the old engine's, with its supply mechanic:
// fronts/supply.js): every kilometre of supply carried within CORRIDOR_KM of ground its enemy holds counts as
// CORRIDOR_COST, by the line and by the carts alike, where the enemy has troops about (one of his formations within
// CORRIDOR_TROOPS_KM). So a thrust fed down a narrow corridor between his armies is fed
// the worse the longer the corridor, cut or not, and a broad advance, whose roads run well behind its own line,
// hardly so at all; ground of his that nobody of his stands near shoots at nobody.
// A road is read at the places it is laid between: each region's own inside place and each of its crossings' (a
// stretch of it, from one to the other, is under the guns by the share of its two ends that are). Each is asked once a
// day for a side. (A copy of the war trying a plan reads no corridors: constants.js TRIAL_FIDELITY.)
//
// Worked out in the engine's core (crates/forces-core supply.rs under_guns, carried_km: the twin of what was here sum
// for sum), which keeps what it found for the day by side and place. Asked of the places round it at the corridor's
// reach, by who holds the regions near it in the records and what has been taken of them; the enemy about by the
// squares the run files its formations in (nearby.js), where each now stands, or where it files none by the regions it
// marks as those the enemy is about in (march.js markDanger). Who is whose enemy is the rules' hostile rows.
//
// A place as the core keeps it for the day: [lng, lat, kind, a, b], kind -1 nothing kept, 0 a region's inside (a the
// region), 1 a place of a border (a the link, b 0 its first side's, 1 its second's, 2 and on its places along it).
const KEPT_NONE = -1;
const KEPT_INSIDE = 0;
const KEPT_CROSSING = 1;
// What the door keeps of a run's supply in the core: the marks of the enemy about as last told, the taking they were
// told to, and whether where the run's filed formations stand is told for the morning (feedTroops: nothing moves while
// its supply is worked out).
const supplyKept = new WeakMap();
const keptOf = (run) => {
  let kept = supplyKept.get(run);
  if (!kept) {
    kept = { taking: null, danger: undefined, dangerOwners: -1, still: false };
    supplyKept.set(run, kept);
  }
  return kept;
};
// Where each of the formations the run files by place (run.nearby) now stands, and whether it is gone.
const tellLive = (run, supply) => {
  const things = run.nearby?.kept?.().things;
  if (!things) return;
  const live = supply.live(things.length);
  for (let at = 0; at < things.length; at += 1) {
    const thing = things[at];
    live[at * 3] = thing.lng;
    live[at * 3 + 1] = thing.lat;
    live[at * 3 + 2] = thing.gone ? 1 : 0;
  }
};
// The core told what supply is read with, these owners' rows of the rules among it: { supply, rules, ground, sheet }.
const tellSupply = (run, owners) => {
  const kept = keptOf(run);
  const { taking, rules } = supplyOf(run, owners);
  const { supply } = taking;
  if (kept.taking !== taking) {
    kept.taking = taking;
    kept.danger = undefined;
    for (const [region, ways] of run.ground.waysChanged(true)) supply.ways(region, ways);
  }
  const { era } = run;
  supply.era([CORRIDOR_KM, CORRIDOR_TROOPS_KM[era], CORRIDOR_COST, HAUL_KM[era], FORWARD_KM[era], SUPPLY_FULL_KM[era], SUPPLY_FAR, SUPPLY_LEAST, TAKE_KM[era], run.fidelity === TRIAL_FIDELITY ? 1 : 0]);
  if (!kept.still) tellLive(run, supply);
  // (Where nothing is filed by place: the regions each side has the enemy about in, told again when they are marked
  // again, or when there are owners the core was not told them for.)
  if (!run.nearby && (kept.danger !== run.danger || kept.dangerOwners !== run.ground.ownerNames().length)) {
    kept.danger = run.danger;
    kept.dangerOwners = run.ground.ownerNames().length;
    if (!run.danger) supply.danger(false);
    else {
      supply.dangerClear();
      for (const [key, marked] of run.danger) {
        const owner = run.ground.ownerOfKey(key);
        if (owner > 0) supply.danger(true, owner, marked.length).set(marked);
      }
    }
  }
  return { supply, rules, ground: run.ground.core(), sheet: run.nearby?.core?.() ?? 0 };
};
// What the guns of `side`'s enemies are read by: { at(lng, lat, kind, a, b), carried(from, to, km) }; null on a morning
// read without a run (the war room's shading: forcesShade.js), where nobody stands and nothing is under them.
const gunsOf = (run, side) => {
  if (!run.nearby && !run.danger && !Array.isArray(run.troops)) return null;
  const owner = run.ground.ownerOf(side);
  const { supply, rules, ground, sheet } = tellSupply(run, [owner]);
  return {
    at: (lng, lat, kind, a, b) => supply.guns(rules, ground, sheet, run.day, owner, lng, lat, kind, a, b),
    carried: (from, to, km) => supply.carried(rules, ground, sheet, run.day, owner, km, from, to),
  };
};
// Whether a place is within reach of ground that `side`'s enemies hold, where they have troops about.
export const underGuns = (run, side, lng, lat) => gunsOf(run, side)?.at(lng, lat, KEPT_NONE, 0, 0) ?? false;
// What `km` of supply carried from one place to another counts as: CORRIDOR_COST times over for the share of its two
// ends under the enemy's guns. Each end is [lng, lat], or as the core keeps a place: [lng, lat, kind, a, b].
const endOf = (end) => [end[0], end[1], end[2] ?? KEPT_NONE, end[3] ?? 0, end[4] ?? 0];
export const carriedKm = (run, side, from, to, km) => {
  if (!(km > 0) || run.fidelity === TRIAL_FIDELITY) return km;
  const guns = gunsOf(run, side);
  return guns ? guns.carried(endOf(from), endOf(to), km) : km;
};
// A region's inside place, and a place of a border on one of its sides, as carriedKm's ends.
const insideEnd = (atlas, region) => [atlas.regions[region].at[0], atlas.regions[region].at[1], KEPT_INSIDE, region, 0];
const crossingEnd = (link, region) => {
  const place = linkPlace(link, region);
  return [place[0], place[1], KEPT_CROSSING, link.index, region === link.a ? 0 : 1];
};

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

// The places a border may be crossed at (a strait's one crossing has an end on each shore).
const crossingsOf = (link) => (link.kind === "land" && Array.isArray(link.places) && link.places.length > 0 ? link.places : null);
// Whether a place of a border is held, on both sides of it, by those a test says yes to.
// (Who holds the ground at a border's place, on either side, is asked once a morning: run.placeHolders, feedTroops.)
const holderOn = (run, place, region) => {
  const kept = run.placeHolders;
  if (!kept) return run.ground.holderAt(place[0], place[1], region);
  let here = kept.get(place);
  if (!here) {
    here = new Map();
    kept.set(place, here);
  }
  let holder = here.get(region);
  if (holder === undefined) {
    holder = run.ground.holderAt(place[0], place[1], region);
    here.set(region, holder);
  }
  return holder;
};
const heldAt = (run, link, place, friend) => friend(holderOn(run, place, link.a)) && friend(holderOn(run, place, link.b));

// Whether the border between two regions can be crossed over ground held, on
// both sides of it, by those a test says yes to: at any one place along it.
// (Where nothing has been taken of either region it is their holders' in the
// records, whom the caller has already asked about.)
export const crossingHeld = (run, link, friend) => {
  const { ground } = run;
  if (!ground.has(link.a) && !ground.has(link.b)) return true;
  const places = crossingsOf(link);
  if (places) return places.some((place) => heldAt(run, link, place, friend));
  return friend(ground.holderAt(link.from[0], link.from[1], link.a)) && friend(ground.holderAt(link.to[0], link.to[1], link.b));
};

// A country's supply net today: how far every region it can use is from a
// source along laid ground (Infinity where none reaches: a pocket), and which
// of them are fed across the sea. Kept for the day; made again when ground or a line changes, or when a coast it
// read as open or shut reads otherwise under the day's command of the sea (seaMoved).
//   { far, sea, seaFar, ports, usable, owner, seaAsked }
//   seaAsked   Map region -> whether its coast was open to the owner's shipping as the net was made (run.seaOpenAt,
//              naval.js commandSea); null where there was no command of the sea to ask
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
      known = relations.feeds(owner, name);
      friends.set(name, known);
    }
    return known;
  };
  const usable = new Uint8Array(count);
  const laid = new Uint8Array(count);
  const home = new Uint8Array(count);
  const isGroup = holders.isGroup(owner);
  for (let region = 0; region < count; region += 1) {
    if (!friend(holders.holder(region))) continue;
    usable[region] = 1;
    if (level[region] < 1) continue;
    laid[region] = 1;
    // Home soil: its own or a partner's lawful land; for a group, its own area.
    if (friend(holders.sovereign(region)) || (isGroup && nameKey(holders.group(region)) === key)) home[region] = 1;
  }
  // (By sea only through a coast its side keeps open: one whose water its enemies' fleets command brings nothing in
  // and sends nothing out. naval.js commandSea)
  // (Each coast asked once, and what it said kept with the net: seaMoved.)
  const seaAsked = typeof run.seaOpenAt === "function" ? new Map() : null;
  const open = (region) => {
    if (!seaAsked) return true;
    let answer = seaAsked.get(region);
    if (answer === undefined) {
      answer = run.seaOpenAt(owner, region) === true;
      seaAsked.set(region, answer);
    }
    return answer;
  };
  const SEA = count;
  const joined = (region, link, next) => laid[next] === 1 && crossingHeld(run, link, friend);
  // (The road the dearer under the enemy's guns: carriedKm, asked of the core for the side.)
  const guns = run.fidelity === TRIAL_FIDELITY ? null : gunsOf(run, owner);
  const carried = (from, to, km) => (!(km > 0) || !guns ? km : guns.carried(from, to, km));

  // The parts its laid ground falls into: each a stretch joined by held crossings, or by the sea.
  const part = new Int32Array(count + 1).fill(-1);
  let parts = 0;
  for (let first = 0; first < count; first += 1) {
    if (!laid[first] || part[first] >= 0) continue;
    const stack = [first];
    part[first] = parts;
    while (stack.length > 0) {
      const node = stack.pop();
      if (node === SEA) {
        for (let region = 0; region < count; region += 1) {
          if (laid[region] && part[region] < 0 && coastal(atlas, region) && open(region)) {
            part[region] = parts;
            stack.push(region);
          }
        }
        continue;
      }
      if (part[SEA] < 0 && coastal(atlas, node) && open(node)) {
        part[SEA] = parts;
        stack.push(SEA);
      }
      for (const at of atlas.regions[node].links) {
        const link = atlas.links[at];
        const next = acrossLink(link, node);
        if (part[next] >= 0 || !joined(node, link, next)) continue;
        part[next] = parts;
        stack.push(next);
      }
    }
    parts += 1;
  }
  // The parts with a capital of its own or of one beside it in them are supplied. With no capital on laid
  // ground (lost, or none known), the part with the most of its home soil is.
  const core = new Uint8Array(Math.max(1, parts));
  let any = false;
  for (const name of new Set([owner, ...friends.keys()])) {
    if (!friend(name) && nameKey(name) !== key) continue;
    const seat = run.capitalRegionOf(name);
    if (seat >= 0 && laid[seat] && part[seat] >= 0) {
      core[part[seat]] = 1;
      any = true;
    }
  }
  if (parts > 0) {
    // How much of its home soil each part has: its home towns (its home regions, on a map with no towns),
    // and its home regions in all.
    const weight = new Float64Array(parts);
    const soil = new Float64Array(parts);
    let all = 0;
    for (let region = 0; region < count; region += 1) {
      if (!home[region] || part[region] < 0) continue;
      soil[part[region]] += 1;
      if (run.anyCity && run.cityRegions[region] !== 1) continue;
      weight[part[region]] += 1;
      all += 1;
    }
    let best = 0;
    for (let index = 0; index < parts; index += 1) {
      if (weight[index] >= LIVES_ON_LEAST && weight[index] >= all * LIVES_ON_SHARE) core[index] = 1;
      if (weight[index] > weight[best] || (weight[index] === weight[best] && soil[index] > soil[best])) best = index;
    }
    // With no capital on laid ground (lost, or none known) and no part that large, the part with the most of
    // its home soil: a country of one region lives on that region.
    if (!any && !core.some((value) => value === 1) && soil[best] > 0) core[best] = 1;
  }
  // Its sources: the towns of its home soil in a supplied part (all its home soil there, on a map with no towns of its).
  const inCore = [];
  for (let region = 0; region < count; region += 1) if (home[region] && part[region] >= 0 && core[part[region]]) inCore.push(region);
  let sources = run.anyCity ? inCore.filter((region) => run.cityRegions[region] === 1) : inCore;
  if (sources.length === 0) sources = inCore;

  const far = new Float64Array(count + 1).fill(Infinity);
  const sea = new Uint8Array(count + 1);
  const heap = [];
  for (const region of sources) {
    far[region] = 0;
    heapPush(heap, 0, region);
  }
  while (heap.length > 0) {
    const [d, node] = heapPop(heap);
    if (d > far[node]) continue;
    if (node === SEA) {
      for (let region = 0; region < count; region += 1) {
        if (!laid[region] || !coastal(atlas, region) || d + SEA_END_KM >= far[region] || !open(region)) continue;
        far[region] = d + SEA_END_KM;
        sea[region] = 1;
        heapPush(heap, far[region], region);
      }
      continue;
    }
    if (coastal(atlas, node) && d + SEA_END_KM < far[SEA] && open(node)) {
      far[SEA] = d + SEA_END_KM;
      heapPush(heap, far[SEA], SEA);
    }
    for (const at of atlas.regions[node].links) {
      const link = atlas.links[at];
      const next = acrossLink(link, node);
      if (!joined(node, link, next)) continue;
      // (Each region's way in to its crossing and out from it, the dearer under the enemy's guns: carriedKm.)
      const total = d
        + carried(insideEnd(atlas, node), crossingEnd(link, node), spokeOf(atlas, node, link))
        + carried(crossingEnd(link, next), insideEnd(atlas, next), spokeOf(atlas, next, link))
        + link.gapKm;
      if (total >= far[next]) continue;
      far[next] = total;
      sea[next] = sea[node];
      heapPush(heap, total, next);
    }
  }
  let ports = 0;
  for (let region = 0; region < count; region += 1) if (sea[region] && coastal(atlas, region)) ports += 1;
  const net = { far, sea, seaFar: far[SEA], ports, usable, owner, seaAsked };
  run.networks.set(key, net);
  return net;
};

// A day's laying of lines: every region not laid in full, whose holder has
// laid ground next to it across a crossing it holds (or a port to bring the
// line in by), is laid a day's work further. The end of each such line, its
// railhead, is where troops are fed from until it is done.
export const layLines = (run) => {
  const { atlas, holders, relations, level, era } = run;
  run.railheads.clear();
  for (let region = 0; region < level.length; region += 1) {
    if (level[region] >= 1) continue;
    const holder = holders.holder(region);
    if (!holder) continue;
    const net = networkOf(run, holder);
    const friend = (name) => Boolean(name) && relations.together(holder, name);
    let best = Infinity;
    let entry = null;
    let bySea = false;
    for (const at of atlas.regions[region].links) {
      const link = atlas.links[at];
      const next = acrossLink(link, region);
      if (!(net.far[next] < Infinity) || level[next] < 1 || !crossingHeld(run, link, friend)) continue;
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

// The nets kept from an earlier day that the day's command of the sea (naval.js commandSea, made again each morning)
// reads otherwise: a coast one read as open now shut, or shut now open; or one made with no command of the sea to ask
// where there now is one. Each such net is let go, to be made again as it is next asked for; the rest are kept. Which
// are let go is decided by the coasts alone, whatever order the nets were made in.
export const seaMoved = (run) => {
  if (typeof run.seaOpenAt !== "function") return;
  for (const [key, net] of run.networks) {
    if (!net.seaAsked) {
      run.networks.delete(key);
      continue;
    }
    for (const [region, was] of net.seaAsked) {
      if ((run.seaOpenAt(net.owner, region) === true) !== was) {
        run.networks.delete(key);
        break;
      }
    }
  }
};

// The morning: every formation's supply for the day. What comes by sea is shared out where the ports cannot bring it all.
//
// What reaches each is worked out in the engine's core (crates/forces-core supply.rs feed_of, the twin of supply.js
// feedOf sum for sum), all at once: on laid ground its own side holds, the line itself feeds it; else carts come from
// the nearest laid ground, or the railhead of ground being laid, crossing by crossing over ground its side holds and
// along the straight way to each crossing, or along the pieces of held ground its side's troops took (held.rs), the
// dearer under the enemy's guns; one standing on ground its side does not hold is reached from the nearest such ground
// while it is close behind it (FORWARD_KM). The core is told each side's net (networkOf: far, sea and usable by region),
// the lines' levels, the railheads, the ways each region's troops went (as they change: ground.js waysChanged), and the
// rules' rows of the sides (whose ground feeds whom, who is whose enemy).
export const feedTroops = (run) => {
  if (run.networksStale) {
    run.networks.clear();
    run.networksStale = false;
  } else seaMoved(run);
  // (Who holds the ground at a border's place, asked once a morning: holderOn.)
  run.placeHolders = new Map();
  const kept = keptOf(run);
  const count = run.atlas.regions.length;
  // (Where the run's filed formations stand, told once: nothing moves while the morning's supply is worked out.)
  tellSupply(run, []);
  kept.still = true;
  try {
    layLines(run);
    const nets = [];
    const netIds = new Map();
    const owners = new Map();
    const asked = [];
    const fed = [];
    for (const troop of run.troops) {
      if (troop.gone) continue;
      const net = networkOf(run, troop.owner);
      let id = netIds.get(net);
      if (id === undefined) {
        id = nets.length;
        nets.push(net);
        netIds.set(net, id);
      }
      let owner = owners.get(troop.key);
      if (owner === undefined) {
        owner = run.ground.ownerOf(troop.owner);
        owners.set(troop.key, owner);
      }
      asked.push(troop.region, troop.lng, troop.lat, owner, id);
      fed.push([troop, net]);
    }
    const { supply, rules, ground, sheet } = tellSupply(run, [...new Set(owners.values())]);
    for (const [region, ways] of run.ground.waysChanged()) supply.ways(region, ways);
    const columns = supply.nets(nets.length, count);
    nets.forEach((net, id) => {
      columns.far(id).set(net.far);
      columns.sea(id).set(net.sea);
      columns.usable(id).set(net.usable);
    });
    supply.level(count).set(run.level);
    const heads = [];
    for (const [region, head] of run.railheads) heads.push(region, head.at[0], head.at[1], head.far, head.sea ? 1 : 0);
    supply.railheads(count, heads);
    const { feeds, seas } = supply.feed(rules, ground, sheet, run.day, asked);
    const bySea = new Map();
    fed.forEach(([troop, net], at) => {
      troop.feed = feeds[at];
      troop.seaFed = seas[at] === 1 && troop.feed > 0;
      if (troop.seaFed) {
        if (!bySea.has(troop.key)) bySea.set(troop.key, { troops: [], ports: Math.max(1, net.ports) });
        bySea.get(troop.key).troops.push(troop);
      }
    });
    for (const { troops, ports } of bySea.values()) {
      const room = ports * run.merchant.feeds;
      if (troops.length <= room) continue;
      for (const troop of troops) troop.feed *= room / troops.length;
    }
  } finally {
    kept.still = false;
    // (The ground changes after the morning: asked again, at the places, the next time.)
    run.placeHolders = null;
  }
};

// What a formation's stock makes of its attack, its defence or its pace: 1 with
// LOW_STOCK_DAYS in hand, down to `least` with none.
export const stockFactor = (troop, least) => (troop.stock >= LOW_STOCK_DAYS ? 1 : least + ((1 - least) * Math.max(0, troop.stock)) / LOW_STOCK_DAYS);

// The evening: what the day used, what came up, and what going without does:
// a formation with nothing left wastes, and one cut off for long, with the enemy at hand, surrenders.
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
    // (Cut off for long, with the enemy at hand to give itself up to. With nobody near it goes on wasting.)
    if (troop.dry >= SURRENDER_DAYS && !(troop.feed > 0) && run.enemyNear(troop)) run.finish(troop, "surrendered");
  }
};
