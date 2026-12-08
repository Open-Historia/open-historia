/*! Open Historia — forces: the way by sea, from coast to coast, with no sheet of cells under it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Playing as the UK Argentina have invaded the falklands but the war room
// isn't showing up" (a player's report, 2026-11-10). A war across the sea had
// no battlefield in the old engine, so it had no war room and no way for
// troops to be sent to it. Here troops go anywhere on the world map, and where
// there is no way overland they go by sea.
//
// The old engine found a ship's way over a sheet of quarter-degree cells laid
// on the whole world. There is no such sheet here ("dont use the old grid
// system", the owner). The sea's ways are found between the coasts themselves:
//
//   harbours   every region with a coast has a few places along it (atlas.js
//              `coast`); those are where troops embark and come ashore. A fleet
//              lies a little off one (offshoreOf), never on the shore itself
//   the shore  the map's shoreline and a skeleton of places just off it, joined
//              along the shore and across each water (waters.js): every channel
//              the map draws, however narrow, is followed
//   the net    each harbour, and each of the open sea's own places, joined to the
//              places of the skeleton and of the net it has open water to; a
//              WATER is what this net joins, worked out once for the whole map
//              (waterOf): a lake, a closed sea and the ocean each its own
//   a lane     from each harbour and place of the open sea, to the nearest few it
//              has open water to: the long legs across the open sea, kept with the
//              map as they are first asked for
//   a way      from place to place along the net and the lanes, the shortest:
//              found only between places one water joins, and then always found;
//              then straightened wherever the course between two of its places is
//              open water
//
// "Open water" is exact (waters.js clearWater): a course crosses no shore along
// its whole length, from the very place a fleet lies. So no lane, net or way
// crosses land, but for a leg along the shore that keeps SHORE_OFF_KM off it
// (crossing land only where the drawing leaves less water than that), and the
// short way between a harbour's quay and the place off it.
//
// Pure, the same on every machine, and runs in bare node.

import { heapPop, heapPush } from "./atlas.js";
import { cosineOfDegrees, kmBetween, offsetBy, pointBetween, unwrapLng } from "./globe.js";
import { ICE_NORTH, ICE_SOUTH, MARK_KM, clearWater, filingOf, iced, markAt, shorelineOf } from "./waters.js";

export { ICE_NORTH, ICE_SOUTH, MARK_KM };

// Two harbours of one region nearer than this are one harbour.
const HARBOURS_APART_KM = 50;
// A region keeps no more harbours than this.
const HARBOURS_MOST = 6;
// From each harbour: the nearest few it has open water to, and the nearest it has in each of eight directions.
const NEAREST_TRIED = 8;
const NEAREST_KEPT = 6;
const TRIED_EACH_WAY = 4;

// The harbours of a map: [{ lng, lat, region, at, shore, off }], and those of each region. Only a coast that opens on
// real water is a harbour (harbourAt, below); `shore` is which of its region's shores it is on (atlas.js coastRuns),
// and `off` the place a little out to sea from it where its fleets lie and its ways begin (offshoreOf).
export const harboursOf = (atlas) => {
  if (atlas.sea) return atlas.sea;
  const nodes = [];
  const byRegion = new Map();
  for (const region of atlas.regions) {
    const kept = [];
    for (let at = 0; at < region.coast.length; at += 1) {
      const place = region.coast[at];
      if (kept.some((other) => kmBetween(other.lng, other.lat, place[0], place[1], atlas.measure) < HARBOURS_APART_KM)) continue;
      const node = { lng: place[0], lat: place[1], region: region.index, shore: region.coastRuns?.[at] ?? 0 };
      const off = harbourAt(atlas, node);
      if (!off) continue;
      node.off = off;
      kept.push(node);
      if (kept.length >= HARBOURS_MOST) break;
    }
    if (kept.length === 0) continue;
    byRegion.set(region.index, kept.map((node) => {
      node.at = nodes.length;
      return nodes.push(node) - 1;
    }));
  }
  // The open sea's own places (region -1): nobody embarks or lands at one, but a way may pass them.
  for (const place of offingsOf(atlas)) nodes.push({ lng: place[0], lat: place[1], region: -1, shore: -1, at: nodes.length, off: place });
  atlas.sea = { nodes, byRegion, lanes: new Map(), ways: new Map() };
  return atlas.sea;
};

// THE OFFING. The open sea has places of its own, so that a way across an ocean need not creep from harbour to
// harbour along its coasts: a lattice of them, every OFFING_DEGREES on a globe (every twelfth of the map's breadth on
// a flat map), wherever there is open water, out of the ice.
const OFFING_DEGREES = 10;
const OFFINGS_ACROSS_FLAT = 12;

const offingsOf = (atlas) => {
  const found = [];
  const open = (lng, lat) => atlas.regionAt(lng, lat) < 0 && atOpenSea(atlas, lng, lat);
  if (atlas.measure.flat) {
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const region of atlas.regions) {
      for (const place of [region.at, ...region.coast]) {
        if (!place) continue;
        if (place[0] < west) west = place[0];
        if (place[0] > east) east = place[0];
        if (place[1] < south) south = place[1];
        if (place[1] > north) north = place[1];
      }
    }
    if (!(east > west) || !(north > south)) return found;
    const step = Math.max(east - west, north - south) / OFFINGS_ACROSS_FLAT;
    for (let lat = south - step; lat <= north + step; lat += step) {
      for (let lng = west - step; lng <= east + step; lng += step) if (open(lng, lat)) found.push([lng, lat]);
    }
    return found;
  }
  for (let lat = Math.ceil(ICE_SOUTH / OFFING_DEGREES) * OFFING_DEGREES; lat <= ICE_NORTH; lat += OFFING_DEGREES) {
    for (let lng = -180; lng < 180; lng += OFFING_DEGREES) if (open(lng, lat)) found.push([lng, lat]);
  }
  return found;
};

// Whether the course between two places is over water all the way (and out of the ice): waters.js, exactly.
export const openWater = (atlas, a, b) => clearWater(atlas, a, b);

// ---- the net ------------------------------------------------------------------------------------

// Each place is joined to the nearest few of the net it has open water to: ATTACH_KEPT of them, of the nearest
// ATTACH_TRIED (and where none of those, of four times as many), within ATTACH_REACH_MOST_KM.
const ATTACH_KEPT = 4;
const ATTACH_TRIED = 24;
const ATTACH_REACH_MOST_KM = 4000;

// The net of a map, kept with it: { count, xs, ys, links, label, filing, sea: the count of sea nodes first }. Its
// places are the harbours and the open sea's (harboursOf, by their index), then the shore's skeleton (waters.js).
const netOf = (atlas) => {
  const sea = harboursOf(atlas);
  if (sea.net) return sea.net;
  const shore = shorelineOf(atlas);
  const first = sea.nodes.length;
  const xs = [...sea.nodes.map((node) => node.off[0]), ...shore.corners.x];
  const ys = [...sea.nodes.map((node) => node.off[1]), ...shore.corners.y];
  const count = xs.length;
  const links = Array.from({ length: count }, () => []);
  const join = (a, b, km) => {
    links[a].push(b, km);
    links[b].push(a, km);
  };
  for (const [a, b, km] of shore.legs) join(first + a, first + b, km);
  const filing = filingOf(atlas, xs, ys, atlas.measure.flat ? Math.max(1e-6, spanOf(xs, ys) / 256) : 0.5);
  const net = { count, first, xs, ys, links, filing, label: null };
  for (let at = 0; at < first; at += 1) {
    for (const [to, km] of reachOf(atlas, net, xs[at], ys[at], at)) join(at, to, km);
  }
  // A WATER: all the net joins, named by the least place of it.
  const root = Int32Array.from({ length: count }, (_, at) => at);
  const find = (at) => {
    let top = at;
    while (root[top] !== top) top = root[top];
    while (root[at] !== top) {
      const up = root[at];
      root[at] = top;
      at = up;
    }
    return top;
  };
  for (let at = 0; at < count; at += 1) {
    for (let link = 0; link < links[at].length; link += 2) {
      const a = find(at);
      const b = find(links[at][link]);
      if (a !== b) root[a > b ? a : b] = a > b ? b : a;
    }
  }
  net.label = Int32Array.from({ length: count }, (_, at) => find(at));
  sea.net = net;
  return net;
};

// How far across a flat map's places lie (for the size of the squares they are filed by).
const spanOf = (xs, ys) => {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (let at = 0; at < xs.length; at += 1) {
    west = Math.min(west, xs[at]);
    east = Math.max(east, xs[at]);
    south = Math.min(south, ys[at]);
    north = Math.max(north, ys[at]);
  }
  return Math.max(east - west, north - south, 1e-6);
};

// The places of the net a place has open water to: [[index, km]...], the nearest first (none of them `self`).
const reachOf = (atlas, net, lng, lat, self = -1) => {
  const found = [];
  let from = 0;
  for (const tried of [ATTACH_TRIED, 4 * ATTACH_TRIED]) {
    const near = net.filing.nearest(lng, lat, tried + 1, ATTACH_REACH_MOST_KM);
    for (let look = from; look < near.length && found.length < ATTACH_KEPT; look += 1) {
      const [at, km] = near[look];
      if (at !== self && clearWater(atlas, [lng, lat], [net.xs[at], net.ys[at]])) found.push([at, km]);
    }
    if (found.length > 0 || near.length <= tried) break;
    from = near.length;
  }
  return found;
};

// The places of the net a place at sea is joined to, kept with the map by the place (it is asked every day a fleet
// sails): [[index, km]...].
const REACHES_KEPT_MOST = 20000;
const placeOnNet = (atlas, net, place) => {
  if (!net.reaches) net.reaches = new Map();
  const key = `${place[0]},${place[1]}`;
  let found = net.reaches.get(key);
  if (!found) {
    found = reachOf(atlas, net, place[0], place[1]);
    if (net.reaches.size >= REACHES_KEPT_MOST) net.reaches.clear();
    net.reaches.set(key, found);
  }
  return found;
};

// THE WATER a harbour, or a place of the open sea, lies on (an index of harboursOf): the same number for every place
// one water joins, and a different one for each water (a lake, a closed sea, the ocean). Worked out once for the
// whole map, so the same whoever asks and in whatever order. For whether two harbours' fleets may ever meet
// (theatres.js).
export const waterOf = (atlas, at) => {
  const net = netOf(atlas);
  return at >= 0 && at < net.first ? net.label[at] : -1;
};

// The water a place at sea lies on (as waterOf), or -1 where it lies on none (ashore, in the ice, in a gap of the map).
export const waterAt = (atlas, lng, lat) => {
  const net = netOf(atlas);
  const reach = placeOnNet(atlas, net, [lng, lat]);
  return reach.length > 0 ? net.label[reach[0][0]] : -1;
};

// The place of a water nearest a place (one ashore, a fleet's goal clicked on the coast): of the harbours on that
// water within `km`, the place off the nearest; else the nearest place of the net on it. null where none is so near.
const NEAR_WATER_TRIED = 64;
export const waterNear = (atlas, place, water, km = 100) => {
  const net = netOf(atlas);
  let near = null;
  for (const [at] of net.filing.nearest(place[0], place[1], NEAR_WATER_TRIED, km)) {
    if (net.label[at] !== water) continue;
    if (at < net.first && harboursOf(atlas).nodes[at].region >= 0) return [net.xs[at], net.ys[at]];
    near = near ?? [net.xs[at], net.ys[at]];
  }
  return near;
};

// The lanes out of a harbour or place of the open sea: [{ to, km }], to others of them it has open water to. Worked
// out the first time it is asked for, from the map alone.
const lanesFrom = (atlas, sea, from) => {
  const kept = sea.lanes.get(from);
  if (kept) return kept;
  const here = sea.nodes[from];
  const flat = atlas.measure.flat;
  const [hx, hy] = here.off;
  const across = flat ? 1 : Math.max(0.05, cosineOfDegrees(hy));
  // Of every other, the nearest few, and the nearest few in each of eight directions: kept as the list is gone
  // through once (a short list each, nearest first), with no sorting of the thousands.
  const nearest = [];
  const eachWay = Array.from({ length: 8 }, () => []);
  // (And the nearest places of the open sea in each direction: a harbour among islands may see none of the harbours
  // nearest it, and still see the sea.)
  const offingEachWay = Array.from({ length: 8 }, () => []);
  const keep = (into, most, entry) => {
    let at = into.length;
    while (at > 0 && (into[at - 1].far > entry.far || (into[at - 1].far === entry.far && into[at - 1].at > entry.at))) at -= 1;
    if (at >= most) return;
    into.splice(at, 0, entry);
    if (into.length > most) into.pop();
  };
  for (let at = 0; at < sea.nodes.length; at += 1) {
    if (at === from) continue;
    const there = sea.nodes[at];
    const dx = ((flat ? there.off[0] : unwrapLng(there.off[0], hx)) - hx) * across;
    const dy = there.off[1] - hy;
    const ax = dx < 0 ? -dx : dx;
    const ay = dy < 0 ? -dy : dy;
    // (East, north-east, north and so on round: by the signs and by which of the two is the larger by twice.)
    const way = ax > 2 * ay ? (dx > 0 ? 0 : 4) : ay > 2 * ax ? (dy > 0 ? 2 : 6) : dx > 0 ? (dy > 0 ? 1 : 7) : dy > 0 ? 3 : 5;
    const entry = { at, far: dx * dx + dy * dy };
    keep(nearest, NEAREST_TRIED, entry);
    keep(eachWay[way], TRIED_EACH_WAY, entry);
    if (there.region < 0) keep(offingEachWay[way], TRIED_EACH_WAY, entry);
  }
  const seen = new Set();
  const lanes = [];
  const tryLane = (to) => {
    if (seen.has(to)) return lanes.some((lane) => lane.to === to);
    seen.add(to);
    const there = sea.nodes[to];
    if (!clearWater(atlas, here.off, there.off)) return false;
    lanes.push({ to, km: kmBetween(hx, hy, there.off[0], there.off[1], atlas.measure) });
    return true;
  };
  let near = 0;
  for (const other of nearest) {
    if (near >= NEAREST_KEPT) break;
    if (tryLane(other.at)) near += 1;
  }
  // In each direction, the nearest it can see.
  for (const there of eachWay) {
    for (const other of there) if (tryLane(other.at)) break;
  }
  for (const there of offingEachWay) {
    for (const other of there) if (tryLane(other.at)) break;
  }
  sea.lanes.set(from, lanes);
  return lanes;
};

// The shortest way along the net and the lanes from any of `starts` ([[index, km to it]...]) to any of `goals` (a Map
// of index to km on from it): the indexes of the net in order, or null.
const searchNet = (atlas, net, sea, starts, goals) => {
  const { measure } = atlas;
  const goalList = [...goals];
  const guess = (node) => {
    let least = Infinity;
    for (const [other, on] of goalList) {
      const km = kmBetween(net.xs[node], net.ys[node], net.xs[other], net.ys[other], measure) + on;
      if (km < least) least = km;
    }
    return least;
  };
  // A search that leans toward its goal looks at far fewer places for a way a little longer at worst.
  const LEAN = 1.1;
  const END = -1;
  const best = new Map();
  const cameBy = new Map();
  const heap = [];
  const relax = (node, total, by, ahead) => {
    const known = best.get(node);
    if (known !== undefined && known <= total) return;
    best.set(node, total);
    cameBy.set(node, by);
    heapPush(heap, total + ahead * LEAN, node);
  };
  for (const [node, km] of starts) relax(node, km, -2, guess(node));
  const done = new Set();
  while (heap.length > 0) {
    const [, node] = heapPop(heap);
    if (node === END) break;
    if (done.has(node)) continue;
    done.add(node);
    const total = best.get(node);
    if (goals.has(node)) relax(END, total + goals.get(node), node, 0);
    const links = net.links[node];
    for (let link = 0; link < links.length; link += 2) relax(links[link], total + links[link + 1], node, guess(links[link]));
    if (node < net.first) for (const lane of lanesFrom(atlas, sea, node)) relax(lane.to, total + lane.km, node, guess(lane.to));
  }
  if (!best.has(END)) return null;
  const taken = [];
  for (let node = cameBy.get(END); node !== -2 && node !== undefined; node = cameBy.get(node)) taken.push(node);
  return taken.reverse();
};

// A way of places at sea, straightened: from each place, on to the farthest later one it has open water to (looked
// for by leaps that double, then halved back to where the water stops being open).
const straighten = (atlas, points) => {
  if (points.length <= 2) return points;
  const course = [points[0]];
  const last = points.length - 1;
  for (let at = 0; at < last;) {
    const open = (far) => clearWater(atlas, points[at], points[far]);
    let good = at + 1;
    let bad = -1;
    if (open(last)) good = last;
    else {
      bad = last;
      for (let leap = 2; at + leap < last; leap *= 2) {
        if (!open(at + leap)) {
          bad = at + leap;
          break;
        }
        good = at + leap;
      }
      while (bad - good > 1) {
        const middle = (good + bad) >> 1;
        if (open(middle)) good = middle;
        else bad = middle;
      }
    }
    course.push(points[good]);
    at = good;
  }
  return course;
};

// The most voyages a map keeps worked out: past it, they are worked out again as they are asked for.
const SEA_WAYS_KEPT_MOST = 20000;

// The course from one place at sea to another: straight where the water between is open, else along the net, then
// straightened; null where no water joins them (a lake, another ocean the map closes off). [[lng, lat]...].
export const seaCourse = (atlas, from, to) => {
  if (clearWater(atlas, from, to)) return [from, to];
  const net = netOf(atlas);
  const sea = harboursOf(atlas);
  const key = `course|${from[0]},${from[1]}|${to[0]},${to[1]}`;
  const kept = sea.ways.get(key);
  if (kept !== undefined) return kept;
  const remember = (way) => {
    if (sea.ways.size >= SEA_WAYS_KEPT_MOST) sea.ways.clear();
    sea.ways.set(key, way);
    return way;
  };
  const starts = placeOnNet(atlas, net, from);
  const ends = placeOnNet(atlas, net, to);
  if (starts.length === 0 || ends.length === 0 || net.label[starts[0][0]] !== net.label[ends[0][0]]) return remember(null);
  const taken = searchNet(atlas, net, sea, starts, new Map(ends));
  if (!taken) return remember(null);
  return remember(straighten(atlas, [from, ...taken.map((node) => [net.xs[node], net.ys[node]]), to]));
};

// The way by sea from one region's coast to another's: { points: [[lng, lat]...], km, from, to }
// (`from` and `to` the regions it sails from and lands in), or null where no water joins them. It begins on the quay
// of the harbour it sails from, goes out to the place off it, and ends on the quay of the one it lands at.
//   near     a place: of the harbours of `fromRegion`, the search begins from all, and the way's
//            length counts the march to each from there (so the nearer harbour is preferred)
//   toward   a place the landing should be near, of the harbours of `toRegion`
//   fromWater, toWater   only the harbours of those regions on these waters (waterOf: a fleet's way is on the water it
//                        is on, and lands nothing on another)
export const seaWay = (atlas, fromRegion, toRegion, { near = null, toward = null, fromWater = null, toWater = null } = {}) => {
  const sea = harboursOf(atlas);
  const net = netOf(atlas);
  const onWater = (nodes, water) => (water === null || !nodes ? nodes : nodes.filter((at) => net.label[at] === water));
  let starts = onWater(sea.byRegion.get(fromRegion), fromWater);
  let goals = onWater(sea.byRegion.get(toRegion), toWater);
  if (!starts || !goals || starts.length === 0 || goals.length === 0) return null;
  // (Only where one water joins them: the harbours of each on a water of the other's.)
  const startWaters = new Set(starts.map((at) => net.label[at]));
  goals = goals.filter((at) => startWaters.has(net.label[at]));
  const goalWaters = new Set(goals.map((at) => net.label[at]));
  starts = starts.filter((at) => goalWaters.has(net.label[at]));
  if (starts.length === 0 || goals.length === 0) return null;
  // (Kept: the same voyage is asked for every day it lasts, by everybody making it. Which harbours it sails from and
  // lands at depends on `near` and `toward`, so a way is kept by them as well as by the two regions: kept by the
  // regions alone, the first asker's way was every later one's, and what a run came to hung on who had asked first,
  // in this run or an earlier one on the same map, on one core or on several.)
  const key = `${fromRegion}>${toRegion}|${near ? `${near[0]},${near[1]}` : ""}|${toward ? `${toward[0]},${toward[1]}` : ""}|${fromWater ?? ""}>${toWater ?? ""}`;
  const kept = sea.ways.get(key);
  if (kept !== undefined) return kept;
  const remember = (way) => {
    if (sea.ways.size >= SEA_WAYS_KEPT_MOST) sea.ways.clear();
    sea.ways.set(key, way);
    return way;
  };
  const { measure } = atlas;
  const taken = searchNet(
    atlas,
    net,
    sea,
    starts.map((at) => [at, near ? kmBetween(near[0], near[1], net.xs[at], net.ys[at], measure) : 0]),
    new Map(goals.map((at) => [at, toward ? kmBetween(net.xs[at], net.ys[at], toward[0], toward[1], measure) : 0])),
  );
  if (!taken) return remember(null);
  const first = sea.nodes[taken[0]];
  const last = sea.nodes[taken[taken.length - 1]];
  const afloat = straighten(atlas, taken.map((node) => [net.xs[node], net.ys[node]]));
  const points = [[first.lng, first.lat], ...afloat, [last.lng, last.lat]];
  let km = 0;
  for (let leg = 0; leg + 1 < points.length; leg += 1) km += kmBetween(points[leg][0], points[leg][1], points[leg + 1][0], points[leg + 1][1], measure);
  return remember({ points, km, from: fromRegion, to: toRegion });
};

// ---- which harbours are harbours ----------------------------------------------------------------
//
// "Poland's fleets stood inland" (the owner, 2026-12-07). A region's `coast` is every edge of it no other region
// shares (atlas.js): the shore of the sea or of a lake, and also the gap a map drawn by hand leaves between two
// regions inland, and the corner where three regions meet a hair apart. A fleet was based at any of them.
//
// "allow it on all water" (the owner, 2026-12-08): a navy may be based and sail on any real water, a lake or a closed
// sea as much as the ocean. So a harbour is one where it opens on REAL WATER, which a gap in the drawing is not:
//
//   sea room    somewhere within OFFSHORE_KM off it there is a place with clear water all round it: a circle no
//               region lies in (a region of a water type is no region of the atlas), as far across as half its
//               distance off the shore, SEA_ROOM_KM at the least. A sliver between two regions has none; nor has a corner.
//   the mark    a scenario's designer says otherwise either way (the atlas's `seaMarks`, [{ lng, lat, km, water }]):
//               every coast within `km` of a mark is water where it says so (a river port, a canal drawn as a
//               hairline) and none where it says not (a hole in the map that is no lake). The nearest mark decides.
//
// Each water is a sea of its own: a way is found only between harbours that water joins (seaWay), so a fleet on a
// lake sails, fights, blockades and carries troops on that lake and never leaves it.
// Worked out once for each harbour of a map, and kept with it.

// How far off a coast a fleet lies when it is sent to one (its station, its port, a beach).
export const OFFSHORE_KM = 12;
// The least clear water round a place off a coast for the coast to be a harbour: a circle this far across.
export const SEA_ROOM_KM = 4;
// The eight ways round a place the water is looked at ([east, north], of length 1).
const ROUND = Object.freeze([[1, 0], [0.7071, 0.7071], [0, 1], [-0.7071, 0.7071], [-1, 0], [-0.7071, -0.7071], [0, -1], [0.7071, -0.7071]]);

// The place off a harbour with sea room, nearest OFFSHORE_KM out; null where it has none.
const roomOff = (atlas, node, km) => {
  const inside = atlas.regions[node.region]?.at;
  if (!inside) return null;
  const far = kmBetween(inside[0], inside[1], node.lng, node.lat, atlas.measure);
  if (!(far > 0)) return null;
  for (let out = km; out >= SEA_ROOM_KM; out = out > OFFSHORE_KM ? Math.max(OFFSHORE_KM, out / 2) : out / 2) {
    const place = pointBetween(inside[0], inside[1], node.lng, node.lat, (far + out) / far, atlas.measure);
    if (atlas.regionAt(place[0], place[1]) >= 0) continue;
    const reach = Math.max(SEA_ROOM_KM, out / 2) / 2;
    if (out < reach) break;
    let clear = true;
    for (const [east, north] of ROUND) {
      const round = offsetBy(place[0], place[1], east * reach, north * reach, atlas.measure);
      if (atlas.regionAt(round[0], round[1]) >= 0) {
        clear = false;
        break;
      }
    }
    if (clear) return place;
  }
  return null;
};

// A place a little out to sea from a harbour (its region's inside behind it): where a fleet lies off that coast. The
// harbour's own place where no water lies off it.
export const offshoreOf = (atlas, node, km = OFFSHORE_KM) => {
  const room = roomOff(atlas, node, km);
  if (room) return room;
  const inside = atlas.regions[node.region]?.at;
  if (!inside) return [node.lng, node.lat];
  const far = kmBetween(inside[0], inside[1], node.lng, node.lat, atlas.measure);
  if (!(far > 0)) return [node.lng, node.lat];
  for (let out = Math.min(km, OFFSHORE_KM); out >= 1; out /= 2) {
    const place = pointBetween(inside[0], inside[1], node.lng, node.lat, (far + out) / far, atlas.measure);
    if (atlas.regionAt(place[0], place[1]) < 0) return place;
  }
  return [node.lng, node.lat];
};

// Whether a coast place of a region ({ lng, lat, region }) is a harbour: it opens on real water. The place off it
// where its fleets lie, or null.
const harbourAt = (atlas, node) => {
  const said = markAt(atlas, node.lng, node.lat);
  if (said === false) return null;
  if (said === true) {
    const out = offshoreOf(atlas, node);
    return (out[0] === node.lng && out[1] === node.lat) || iced(atlas, out[1]) ? null : out;
  }
  const room = roomOff(atlas, node, OFFSHORE_KM);
  // (Nor is a coast in the ice: nobody sails there.)
  return room && !iced(atlas, room[1]) ? room : null;
};

// Whether a place of the map's list of harbours is one a fleet may lie in (every one is: harboursOf keeps no other).
export const joinsSea = (atlas, at) => Boolean(harboursOf(atlas).nodes[at]);

// Whether a place lies on water a fleet may lie on: in no region, with sea room about it (no sliver between two
// regions), unless a mark of the designer's says otherwise.
export const atOpenSea = (atlas, lng, lat) => {
  if (atlas.regionAt(lng, lat) >= 0) return false;
  const said = markAt(atlas, lng, lat);
  if (said !== null) return said;
  for (const [east, north] of ROUND) {
    const round = offsetBy(lng, lat, (east * SEA_ROOM_KM) / 2, (north * SEA_ROOM_KM) / 2, atlas.measure);
    if (atlas.regionAt(round[0], round[1]) >= 0) return false;
  }
  return true;
};

// The harbour nearest a place as the crow flies, whatever lies between (for a place ashore, which has open water to
// none): { lng, lat, region, at }, or null.
export const harbourNearest = (atlas, lng, lat, wanted = () => true) => {
  const sea = harboursOf(atlas);
  let best = null;
  let least = Infinity;
  for (const [region, nodes] of sea.byRegion) {
    if (!wanted(region)) continue;
    for (const at of nodes) {
      const node = sea.nodes[at];
      const km = kmBetween(node.lng, node.lat, lng, lat, atlas.measure);
      if (km < least || (km === least && best && at < best.at)) {
        least = km;
        best = node;
      }
    }
  }
  return best;
};

// Whether a harbour sees the open sea: the course from the place off it to one of the open sea's own places nearest
// it is over water (kept with the map).
const OFFINGS_TRIED = 4;
export const seesOpenSea = (atlas, at) => {
  const sea = harboursOf(atlas);
  if (!sea.sees) sea.sees = new Map();
  let known = sea.sees.get(at);
  if (known === undefined) {
    const here = sea.nodes[at].off;
    const near = [];
    for (let other = 0; other < sea.nodes.length; other += 1) {
      const node = sea.nodes[other];
      if (node.region >= 0) continue;
      near.push({ other, km: kmBetween(here[0], here[1], node.lng, node.lat, atlas.measure) });
    }
    near.sort((one, other) => one.km - other.km || one.other - other.other);
    known = near.slice(0, OFFINGS_TRIED).some(({ other }) => clearWater(atlas, here, sea.nodes[other].off));
    sea.sees.set(at, known);
  }
  return known;
};

// The harbours of a country grouped by the water they lie on (waterOf: a country's coasts on two waters are two,
// Russia's on the Baltic and on the Caspian). Returns [[harbour index, ...], ...], each list in order, the lists by
// their first.
export const coastsOf = (atlas, harbours) => {
  const lists = new Map();
  for (const at of [...harbours].sort((one, other) => one - other)) {
    const water = waterOf(atlas, at);
    (lists.get(water) ?? lists.set(water, []).get(water)).push(at);
  }
  return [...lists.values()].sort((one, other) => one[0] - other[0]);
};

// The harbour a place at sea makes for when it has nowhere else to go: the nearest it has open water to (to the place
// off it), of those that are harbours (joinsSea) and `wanted` (by region). No farther than a quarter of the way round
// the world.
const HARBOUR_REACH_MOST_KM = 10000;
export const nearestHarbour = (atlas, lng, lat, wanted = () => true) => {
  const sea = harboursOf(atlas);
  if (!sea.filing) {
    const harbours = sea.nodes.filter((node) => node.region >= 0);
    const filing = filingOf(atlas, harbours.map((node) => node.off[0]), harbours.map((node) => node.off[1]), atlas.measure.flat ? Math.max(1e-6, spanOf(harbours.map((node) => node.off[0]), harbours.map((node) => node.off[1])) / 128) : 1);
    sea.filing = { harbours, filing };
  }
  const { harbours, filing } = sea.filing;
  let from = 0;
  for (let count = 16; ; count *= 4) {
    const near = filing.nearest(lng, lat, count, HARBOUR_REACH_MOST_KM);
    for (let look = from; look < near.length; look += 1) {
      const node = harbours[near[look][0]];
      if (wanted(node.region) && clearWater(atlas, [lng, lat], node.off)) return node;
    }
    if (near.length < count) return null;
    from = near.length;
  }
};
