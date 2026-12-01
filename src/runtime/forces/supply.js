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

import { acrossLink, heapPop, heapPush, linkPlace, samplesOf } from "./atlas.js";
import { FORCED_COST, FORWARD_KM, HAUL_KM, HOME_RELINK, TAKE_KM, LOW_STOCK_DAYS, PORT_FEEDS, RAILHEAD_KM, REFILL_PER_DAY, STARVING_LOSS, STOCK_DAYS, SUPPLY_FAR, SUPPLY_FULL_KM, SUPPLY_LEAST, SURRENDER_DAYS, TRIAL_FIDELITY, USE_FIGHT, USE_MARCH, USE_REST } from "./constants.js";
import { kmBetween, pointBetween } from "./globe.js";
import { nameKey } from "./parties.js";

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
const heldAt = (run, link, place, friend) => friend(run.ground.holderAt(place[0], place[1], link.a)) && friend(run.ground.holderAt(place[0], place[1], link.b));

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
      const total = d + spokeOf(atlas, node, link) + spokeOf(atlas, next, link) + link.gapKm;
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

// Whether the straight way between two places lies on ground held by those a test says yes to: asked at
// places along it no farther apart than a band of taken ground is broad, so that a band taken across it is found.
const LOOKS_MOST = 16;
// (Within a morning the ground does not change, and the same ways are asked again and again: every formation of a
// side going out from the same crossings. Each is worked out once a morning for a side: run.heldWays, feedTroops.)
const heldWay = (run, from, to, friend, side = "") => {
  const key = side ? `${side}|${from[0]}|${from[1]}|${to[0]}|${to[1]}` : "";
  if (key && run.heldWays?.has(key)) return run.heldWays.get(key);
  const held = wayHeld(run, from, to, friend);
  if (key && run.heldWays) run.heldWays.set(key, held);
  return held;
};
const wayHeld = (run, from, to, friend) => {
  const { atlas, ground } = run;
  const km = kmBetween(from[0], from[1], to[0], to[1], atlas.measure);
  const looks = Math.min(LOOKS_MOST, Math.max(1, Math.ceil(km / TAKE_KM[run.era])));
  let across = to[0] - from[0];
  if (!atlas.measure.flat) across = across > 180 ? across - 360 : across < -180 ? across + 360 : across;
  for (let look = 1; look <= looks; look += 1) {
    const share = look / (looks + 1);
    if (!friend(ground.holderAt(from[0] + across * share, from[1] + (to[1] - from[1]) * share))) return false;
  }
  return true;
};

// The pieces of a region's ground a side holds: the places the region is measured at (atlas.js samplesOf), and
// the places its troops went (the ways its bands were laid along: ground.js waysOf), that it holds, joined where
// they lie no farther apart than PIECE_NEAR of the places' spacing. Worked out once a day for a side and a state
// of the region's ground. Ground taken by troops winds where they went, and carts go along it, the way the troops
// came: they do not cross ground the enemy holds, and they do not need a straight way either. (A copy of the war
// trying a plan joins the region's own places alone, as coarsely as it takes the ground: constants.js TRIAL_FIDELITY.)
const PIECE_NEAR = 1.8;
const piecesOf = (run, region, friend, side) => {
  const { atlas, ground, holders } = run;
  const base = holders.holder(region);
  const key = `${region}|${side}|${ground.version(region)}|${base}`;
  const kept = run.heldPieces.get(key);
  if (kept) return kept;
  const samples = samplesOf(atlas, region);
  const names = ground.has(region) ? ground.namesOf(region) : null;
  const ways = ground.has(region) && run.fidelity !== TRIAL_FIDELITY ? ground.waysOf(region, friend) : [];
  const places = new Float64Array(samples.length + ways.length);
  places.set(samples, 0);
  places.set(ways, samples.length);
  const count = places.length / 2;
  const sampled = samples.length / 2;
  const held = new Uint8Array(count);
  for (let at = 0; at < count; at += 1) held[at] = (at < sampled ? friend(names?.[at] ?? base) : friend(ground.holderAt(places[at * 2], places[at * 2 + 1], region))) ? 1 : 0;
  const { kx, ky, areaKm2 } = atlas.regions[region];
  const spacing = Math.sqrt(areaKm2 / sampled);
  const reach = PIECE_NEAR * spacing;
  // (Each place filed by the square of `reach` it lies in, so that only those beside it are asked.)
  const file = new Map();
  const cellOf = (at) => `${Math.floor((places[at * 2] * kx) / reach)}|${Math.floor((places[at * 2 + 1] * ky) / reach)}`;
  for (let at = 0; at < count; at += 1) {
    if (!held[at]) continue;
    const cell = cellOf(at);
    const filed = file.get(cell);
    if (filed) filed.push(at);
    else file.set(cell, [at]);
  }
  const piece = new Int32Array(count).fill(-1);
  let pieces = 0;
  for (let first = 0; first < count; first += 1) {
    if (!held[first] || piece[first] >= 0) continue;
    piece[first] = pieces;
    const stack = [first];
    while (stack.length > 0) {
      const at = stack.pop();
      const cx = Math.floor((places[at * 2] * kx) / reach);
      const cy = Math.floor((places[at * 2 + 1] * ky) / reach);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (const other of file.get(`${cx + dx}|${cy + dy}`) ?? []) {
            if (piece[other] >= 0) continue;
            const ex = (places[at * 2] - places[other * 2]) * kx;
            const ey = (places[at * 2 + 1] - places[other * 2 + 1]) * ky;
            if (ex * ex + ey * ey > reach * reach) continue;
            piece[other] = pieces;
            stack.push(other);
          }
        }
      }
    }
    pieces += 1;
  }
  const made = { places, held, piece, spacing, kx, ky, file, reach };
  run.heldPieces.set(key, made);
  return made;
};
// Whether two places of a region are joined over ground a side holds: the held places nearest each, within a
// spacing and a half of it, lie in one piece of it.
const joinedOver = (run, region, from, to, friend, side) => {
  const { places, piece, spacing, kx, ky, file, reach } = piecesOf(run, region, friend, side);
  // The nearest held place within a spacing and a half (the first of the nearest, by its number): asked of the
  // squares of `reach` round it, which take in all of them (a spacing and a half is less than `reach`).
  const pieceNear = (point) => {
    let best = -1;
    let least = 2.25 * spacing * spacing;
    const cx = Math.floor((point[0] * kx) / reach);
    const cy = Math.floor((point[1] * ky) / reach);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const at of file.get(`${cx + dx}|${cy + dy}`) ?? []) {
          const ex = (places[at * 2] - point[0]) * kx;
          const ey = (places[at * 2 + 1] - point[1]) * ky;
          const square = ex * ex + ey * ey;
          if (square < least || (square === least && best >= 0 && at < best)) {
            least = square;
            best = at;
          }
        }
      }
    }
    return best >= 0 ? piece[best] : -1;
  };
  const one = pieceNear(from);
  return one >= 0 && one === pieceNear(to);
};

// What reaches one formation today, 0 to 1, and whether it comes by sea.
const feedOf = (run, troop, net) => {
  const { atlas, level, era, ground, holders, relations } = run;
  const start = troop.region;
  if (start < 0) return { feed: 1, sea: false };
  const friend = (name) => Boolean(name) && relations.feeds(troop.owner, name);
  const here = friend(ground.holderAt(troop.lng, troop.lat, start));
  // On laid ground its own side holds, the line itself feeds it.
  if (here && net.usable[start] && level[start] >= 1 && net.far[start] < Infinity) return { feed: arrivesAt(net.far[start], era), sea: net.sea[start] === 1 };
  // Not standing on ground its side holds: it is reached from the nearest such ground, in the region it is in
  // or the next, while that is close behind it. Past that, nothing reaches it: it lives on what it carries.
  let from = { region: start, at: [troop.lng, troop.lat], km: 0 };
  if (!here) {
    let anchor = null;
    for (const region of [start, ...atlas.regions[start].links.map((index) => acrossLink(atlas.links[index], start))]) {
      const found = ground.nearestHeld(region, troop.lng, troop.lat, friend, anchor ? anchor.km : FORWARD_KM[era]);
      if (found) anchor = { region, at: found.at, km: found.km };
    }
    if (!anchor) return { feed: 0, sea: false };
    from = anchor;
  }
  const haul = HAUL_KM[era];
  let best = 0;
  let sea = false;
  const offer = (far, off, bySea) => {
    const feed = arrivesAt(far, era) * Math.max(0, 1 - off / haul);
    if (feed > best) {
      best = feed;
      sea = bySea;
    }
  };
  // Carts come from the nearest laid ground, or the railhead of ground being laid, crossing by crossing
  // over ground its side holds: looked for outward from where it stands.
  const reached = new Map([[from.region, from.km]]);
  let edge = [from];
  for (let step = 0; step <= HAUL_STEPS_MOST && edge.length > 0; step += 1) {
    const next = [];
    for (const { region, at, km } of edge) {
      if (net.usable[region] && level[region] >= 1 && net.far[region] < Infinity) {
        offer(net.far[region], km, net.sea[region] === 1);
      } else {
        const head = run.railheads.get(region);
        if (head && friend(holders.holder(region))) offer(head.far, km + kmBetween(at[0], at[1], head.at[0], head.at[1], atlas.measure), head.sea);
      }
      for (const index of atlas.regions[region].links) {
        const link = atlas.links[index];
        const other = acrossLink(link, region);
        // By the nearest place of the border that its side holds on both sides, with the way to it its side's too.
        const places = crossingsOf(link);
        let place = null;
        let total = Infinity;
        for (const tried of places ?? [linkPlace(link, region)]) {
          const far = km + kmBetween(at[0], at[1], tried[0], tried[1], atlas.measure) + link.gapKm;
          if (far >= total || far > haul) continue;
          const held = places ? heldAt(run, link, tried, friend) : friend(ground.holderAt(tried[0], tried[1], region)) && friend(ground.holderAt(linkPlace(link, other)[0], linkPlace(link, other)[1], other));
          if (!held || !(heldWay(run, at, tried, friend, troop.key) || joinedOver(run, region, at, tried, friend, troop.key))) continue;
          place = tried;
          total = far;
        }
        if (!place || (reached.has(other) && reached.get(other) <= total)) continue;
        reached.set(other, total);
        next.push({ region: other, at: places ? place : linkPlace(link, other), km: total });
      }
    }
    edge = next;
  }
  return { feed: best, sea };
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
export const feedTroops = (run) => {
  if (run.networksStale) {
    run.networks.clear();
    run.networksStale = false;
  } else seaMoved(run);
  // (The pieces of held ground carts go along, and the straight ways over it, worked out afresh each morning:
  // piecesOf, heldWay.)
  run.heldPieces = new Map();
  run.heldWays = new Map();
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
