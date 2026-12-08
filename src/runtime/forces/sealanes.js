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
//              `coast`); those are where troops embark and come ashore
//   a lane     two harbours are joined where the straight course between them
//              is over water all the way: asked of the map's own shapes, at
//              places along the course
//   narrows    water too narrow for that asking to find (the Bosphorus, the
//              Sound) is passed all the same: harbours close together on one
//              region's coast, or on the two shores of a strait, are joined
//   a way      from harbour to harbour along such lanes, the shortest: round
//              capes, along coasts and across open sea, then straightened
//              wherever the course between two of its harbours is open
//
// Lanes are looked for only from the harbours a search comes to, and kept
// with the atlas, so the first long voyage on a map costs a moment and the
// next along the same coasts nothing.
//
// Pure, the same on every machine, and runs in bare node.

import { heapPop, heapPush } from "./atlas.js";
import { KM_PER_DEGREE, cosineOfDegrees, kmBetween, offsetBy, pointBetween, unwrapLng } from "./globe.js";

// Two harbours of one region nearer than this are one harbour.
const HARBOURS_APART_KM = 50;
// A region keeps no more harbours than this.
const HARBOURS_MOST = 6;
// A course is tried at places this far apart (farther on a very long one), not counting this much at each end.
const LOOK_EVERY_KM = 12;
const LOOKS_MOST = 500;
const SHORE_KM = 8;
// A course no longer than this is looked along as a straight line on the map.
const STRAIGHT_KM = 400;
// Harbours this close, on one region's coast or across a strait, are joined whatever lies between.
const NARROWS_KM = 65;
// From each harbour: the nearest few it can see, and the nearest it can see in each of eight directions.
const NEAREST_TRIED = 8;
const NEAREST_KEPT = 6;
const TRIED_EACH_WAY = 4;

// The harbours of a map: [{ lng, lat, region, at, shore }], and those of each region. Only a coast that opens on real
// water is a harbour (harbourAt, below); `shore` is which of its region's shores it is on (atlas.js coastRuns).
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
      if (!harbourAt(atlas, node)) continue;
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
  for (const place of offingsOf(atlas)) nodes.push({ lng: place[0], lat: place[1], region: -1, shore: -1, at: nodes.length });
  atlas.sea = { nodes, byRegion, lanes: new Map(), ways: new Map() };
  return atlas.sea;
};

// THE OFFING. Lanes run only between places that see each other over water, and a coast's harbours are few: round
// a cape whose nearest harbours on either side are all hidden from each other by its land (Cape Horn, the Cape of
// Good Hope seen from a few harbours each), no lane led, and a way between two oceans went the long way round the
// world, or across the pole of a map that has no land drawn there (a fleet of Mexico's sent to the Gulf of Mexico
// sailed by the Ross Sea). So the open sea has places of its own: a lattice of them, every OFFING_DEGREES on a
// globe (every twelfth of the map's breadth on a flat map), wherever no region lies, out of the ice.
const OFFING_DEGREES = 10;
const OFFINGS_ACROSS_FLAT = 12;
// The ice: on a globe nobody sails nearer the poles than this, drawn or not (a world map seldom draws Antarctica).
export const ICE_SOUTH = -62;
export const ICE_NORTH = 80;

const iced = (atlas, lat) => !atlas.measure.flat && (lat < ICE_SOUTH || lat > ICE_NORTH);

const offingsOf = (atlas) => {
  const found = [];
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
      for (let lng = west - step; lng <= east + step; lng += step) if (atlas.regionAt(lng, lat) < 0) found.push([lng, lat]);
    }
    return found;
  }
  for (let lat = Math.ceil(ICE_SOUTH / OFFING_DEGREES) * OFFING_DEGREES; lat <= ICE_NORTH; lat += OFFING_DEGREES) {
    for (let lng = -180; lng < 180; lng += OFFING_DEGREES) if (atlas.regionAt(lng, lat) < 0) found.push([lng, lat]);
  }
  return found;
};

// Whether the straight course between two places is over water all the way (and out of the ice).
export const openWater = (atlas, a, b) => {
  if (iced(atlas, a[1]) || iced(atlas, b[1])) return false;
  const km = kmBetween(a[0], a[1], b[0], b[1], atlas.measure);
  if (km <= 2 * SHORE_KM) return true;
  const looks = Math.min(LOOKS_MOST, Math.max(2, Math.ceil((km - 2 * SHORE_KM) / LOOK_EVERY_KM)));
  // (A short course is as good as straight on the map itself: only a long one is followed round the globe.)
  const short = km <= STRAIGHT_KM || atlas.measure.flat;
  const bx = short && !atlas.measure.flat ? unwrapLng(b[0], a[0]) : b[0];
  for (let look = 0; look <= looks; look += 1) {
    const share = (SHORE_KM + ((km - 2 * SHORE_KM) * look) / looks) / km;
    const place = short ? [a[0] + (bx - a[0]) * share, a[1] + (b[1] - a[1]) * share] : pointBetween(a[0], a[1], b[0], b[1], share, atlas.measure);
    if (atlas.regionAt(place[0], place[1]) >= 0 || iced(atlas, place[1])) return false;
  }
  return true;
};

// The lanes out of a harbour: [{ to, km }]. Worked out the first time it is asked for.
const lanesFrom = (atlas, sea, from) => {
  const kept = sea.lanes.get(from);
  if (kept) return kept;
  const here = sea.nodes[from];
  const flat = atlas.measure.flat;
  const across = flat ? 1 : Math.max(0.05, cosineOfDegrees(here.lat));
  // Of every other harbour, the nearest few, and the nearest few in each of eight directions: kept as the list
  // is gone through once (a short list each, nearest first), with no sorting of the thousands.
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
    const dx = ((flat ? there.lng : unwrapLng(there.lng, here.lng)) - here.lng) * across;
    const dy = there.lat - here.lat;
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
    if (!openWater(atlas, [here.lng, here.lat], [there.lng, there.lat])) return false;
    lanes.push({ to, km: kmBetween(here.lng, here.lat, there.lng, there.lat, atlas.measure) });
    return true;
  };
  // The narrows: harbours of its own region, and of regions across a strait from it, that are close by.
  // (A place of the open sea has no shore.)
  const shores = new Set(here.region >= 0 ? [here.region] : []);
  for (const at of here.region >= 0 ? atlas.regions[here.region].links : []) {
    const link = atlas.links[at];
    if (link.kind === "strait") shores.add(link.a === here.region ? link.b : link.a);
  }
  for (const region of shores) {
    for (const to of sea.byRegion.get(region) ?? []) {
      if (to === from) continue;
      const there = sea.nodes[to];
      const km = kmBetween(here.lng, here.lat, there.lng, there.lat, atlas.measure);
      if (km > NARROWS_KM) continue;
      // (Of its own region, only one on the same shore: a region with a coast on a lake and one on the sea has two
      // waters, and nothing sails from the one to the other across it.)
      if (region === here.region && there.shore !== here.shore) continue;
      seen.add(to);
      lanes.push({ to, km });
    }
  }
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

// The most voyages a map keeps worked out: past it, they are worked out again as they are asked for.
const SEA_WAYS_KEPT_MOST = 20000;

// Whether the harbours a few lanes out from some harbours are all there is of their water (a lake, a closed bay)
// and none of `wanted` is among them: then no way leads from them to those, and nobody need search for one.
const CLOSED_WATER_MOST = 80;
const shutIn = (atlas, sea, from, wanted) => {
  const seen = new Set(from);
  const edge = [...from];
  while (edge.length > 0) {
    const node = edge.pop();
    if (wanted.has(node)) return false;
    for (const lane of lanesFrom(atlas, sea, node)) {
      if (seen.has(lane.to)) continue;
      seen.add(lane.to);
      if (seen.size > CLOSED_WATER_MOST) return false;
      edge.push(lane.to);
    }
  }
  return true;
};

// The water a harbour lies on, as the run tells waters apart (shutIn): of a closed water (a lake, a closed bay, an inland
// sea: no more than CLOSED_WATER_MOST harbours a few lanes out), its least harbour; of the open sea, -1. For whether
// two harbours' fleets may ever meet (theatres.js): the open sea is one water.
export const waterOf = (atlas, at) => {
  const sea = harboursOf(atlas);
  if (!sea.waters) sea.waters = new Map();
  if (sea.waters.has(at)) return sea.waters.get(at);
  const seen = new Set([at]);
  const edge = [at];
  let open = false;
  while (edge.length > 0 && !open) {
    const node = edge.pop();
    for (const lane of lanesFrom(atlas, sea, node)) {
      if (seen.has(lane.to)) continue;
      seen.add(lane.to);
      if (seen.size > CLOSED_WATER_MOST) {
        open = true;
        break;
      }
      edge.push(lane.to);
    }
  }
  const water = open ? -1 : Math.min(...seen);
  if (!open) for (const node of seen) sea.waters.set(node, water);
  else sea.waters.set(at, water);
  return water;
};

// The way by sea from one region's coast to another's: { points: [[lng, lat]...], km, from, to }
// (`from` and `to` the regions it sails from and lands in), or null where no water joins them.
//   near     a place: of the harbours of `fromRegion`, the search begins from all, and the way's
//            length counts the march to each from there (so the nearer harbour is preferred)
//   toward   a place the landing should be near, of the harbours of `toRegion`
//   fromShore, toShore   only the harbours of those regions on these shores of theirs (a fleet's way: it is on the
//                        water it is on, and lands nothing on another)
export const seaWay = (atlas, fromRegion, toRegion, { near = null, toward = null, fromShore = null, toShore = null } = {}) => {
  const sea = harboursOf(atlas);
  const onShore = (nodes, shore) => (shore === null || !nodes ? nodes : nodes.filter((at) => sea.nodes[at].shore === shore));
  const starts = onShore(sea.byRegion.get(fromRegion), fromShore);
  const goals = onShore(sea.byRegion.get(toRegion), toShore);
  if (!starts || !goals || starts.length === 0 || goals.length === 0) return null;
  // (Kept: the same voyage is asked for every day it lasts, by everybody making it. Which harbours it sails from and
  // lands at depends on `near` and `toward`, so a way is kept by them as well as by the two regions: kept by the
  // regions alone, the first asker's way was every later one's, and what a run came to hung on who had asked first,
  // in this run or an earlier one on the same map, on one core or on several. That no water joins two regions is
  // the same whoever asks: that is kept by the regions alone.)
  const shores = fromShore === null && toShore === null ? "" : `|${fromShore ?? ""}>${toShore ?? ""}`;
  const pair = shores ? `${fromRegion}>${toRegion}${shores}` : fromRegion * 65536 + toRegion;
  if (sea.ways.get(pair) === null) return null;
  const key = `${fromRegion * 65536 + toRegion}|${near ? `${near[0]},${near[1]}` : ""}|${toward ? `${toward[0]},${toward[1]}` : ""}${shores}`;
  const kept = sea.ways.get(key);
  if (kept !== undefined) return kept;
  const remember = (way) => {
    if (sea.ways.size >= SEA_WAYS_KEPT_MOST) sea.ways.clear();
    sea.ways.set(way === null ? pair : key, way);
    return way;
  };
  if (shutIn(atlas, sea, goals, new Set(starts)) || shutIn(atlas, sea, starts, new Set(goals))) return remember(null);
  // A lane is each harbour's own (the nearest few it sees), so one may be seen from the other end and not from this:
  // a harbour deep in a fjord sees the sea, and nothing at sea counts it among its nearest. Where no way is found
  // from here to there, the way from there to here is sailed backwards.
  const taken = searchWay(atlas, sea, starts, goals, near, toward) ?? searchWay(atlas, sea, goals, starts, toward, near)?.reverse() ?? null;
  if (!taken) return remember(null);
  const { measure } = atlas;
  // Straightened: from each harbour of the way, on to the farthest later one the course to which is open.
  const course = [taken[0]];
  for (let at = 0; at + 1 < taken.length;) {
    let next = at + 1;
    for (let far = taken.length - 1; far > at + 1; far -= 1) {
      const a = sea.nodes[taken[at]];
      const b = sea.nodes[taken[far]];
      if (openWater(atlas, [a.lng, a.lat], [b.lng, b.lat])) {
        next = far;
        break;
      }
    }
    course.push(taken[next]);
    at = next;
  }
  const points = course.map((node) => [sea.nodes[node].lng, sea.nodes[node].lat]);
  let km = 0;
  for (let leg = 0; leg + 1 < points.length; leg += 1) km += kmBetween(points[leg][0], points[leg][1], points[leg + 1][0], points[leg + 1][1], measure);
  return remember({ points, km, from: fromRegion, to: toRegion });
};

// The harbours of the shortest way from any of `starts` to any of `goals`, in order, or null.
const searchWay = (atlas, sea, starts, goals, near, toward) => {
  const { measure } = atlas;
  const goal = new Map(goals.map((node) => [node, toward ? kmBetween(sea.nodes[node].lng, sea.nodes[node].lat, toward[0], toward[1], measure) : 0]));
  const guess = (node) => {
    let least = Infinity;
    for (const [other, ashore] of goal) {
      const km = kmBetween(sea.nodes[node].lng, sea.nodes[node].lat, sea.nodes[other].lng, sea.nodes[other].lat, measure) + ashore;
      if (km < least) least = km;
    }
    return least;
  };
  // A search that leans toward its goal looks at far fewer harbours for a way a little longer at worst.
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
  for (const node of starts) relax(node, near ? kmBetween(near[0], near[1], sea.nodes[node].lng, sea.nodes[node].lat, measure) : 0, -2, guess(node));
  while (heap.length > 0) {
    const [, node] = heapPop(heap);
    if (node === END) break;
    const total = best.get(node);
    if (goal.has(node)) relax(END, total + goal.get(node), node, 0);
    for (const lane of lanesFrom(atlas, sea, node)) relax(lane.to, total + lane.km, node, guess(lane.to));
  }
  if (!best.has(END)) return null;
  const taken = [];
  for (let node = cameBy.get(END); node !== -2 && node !== undefined; node = cameBy.get(node)) taken.push(node);
  return taken.reverse();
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

// What the designer's nearest mark says of a place: true (water), false (none), or null where no mark reaches it.
const markAt = (atlas, lng, lat) => {
  let said = null;
  let least = Infinity;
  for (const mark of Array.isArray(atlas.seaMarks) ? atlas.seaMarks : []) {
    const km = kmBetween(lng, lat, Number(mark?.lng), Number(mark?.lat), atlas.measure);
    if (!(km <= (Number(mark?.km) > 0 ? Number(mark.km) : MARK_KM)) || km >= least) continue;
    least = km;
    said = mark.water !== false;
  }
  return said;
};
export const MARK_KM = 40;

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

// Whether a coast place of a region ({ lng, lat, region }) is a harbour: it opens on real water.
const harbourAt = (atlas, node) => {
  const said = markAt(atlas, node.lng, node.lat);
  if (said === false) return false;
  if (said === true) {
    const out = offshoreOf(atlas, node);
    return !(out[0] === node.lng && out[1] === node.lat);
  }
  return roomOff(atlas, node, OFFSHORE_KM) !== null;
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
    const here = offshoreOf(atlas, sea.nodes[at]);
    const near = [];
    for (let other = 0; other < sea.nodes.length; other += 1) {
      const node = sea.nodes[other];
      if (node.region >= 0) continue;
      near.push({ other, km: kmBetween(here[0], here[1], node.lng, node.lat, atlas.measure) });
    }
    near.sort((one, other) => one.km - other.km || one.other - other.other);
    known = near.slice(0, OFFINGS_TRIED).some(({ other }) => openWater(atlas, here, [sea.nodes[other].lng, sea.nodes[other].lat]));
    sea.sees.set(at, known);
  }
  return known;
};

// The harbours of a country grouped by the water they lie on, as far as it shows from the coast itself: two of them
// are on one water where the course between the places off them is open, each asked of the few nearest it. (A
// country's coasts on two seas no strait of its own joins are two: Russia's on the Baltic and on the Caspian.) Returns
// [[harbour index, ...], ...], each list in order, the lists by their first.
const COAST_NEIGHBOURS = 5;
export const coastsOf = (atlas, harbours) => {
  const sea = harboursOf(atlas);
  const all = [...harbours].sort((one, other) => one - other);
  const places = new Map(all.map((at) => [at, offshoreOf(atlas, sea.nodes[at])]));
  const group = new Map(all.map((at) => [at, at]));
  const find = (at) => {
    let root = at;
    while (group.get(root) !== root) root = group.get(root);
    group.set(at, root);
    return root;
  };
  for (const at of all) {
    const here = places.get(at);
    const near = all.filter((other) => other !== at).map((other) => ({ other, km: kmBetween(here[0], here[1], places.get(other)[0], places.get(other)[1], atlas.measure) }))
      .sort((one, other) => one.km - other.km || one.other - other.other).slice(0, COAST_NEIGHBOURS);
    for (const { other } of near) {
      const a = find(at);
      const b = find(other);
      if (a === b) continue;
      if (openWater(atlas, here, places.get(other))) group.set(a > b ? a : b, a > b ? b : a);
    }
  }
  const lists = new Map();
  for (const at of all) (lists.get(find(at)) ?? lists.set(find(at), []).get(find(at))).push(at);
  return [...lists.values()].sort((one, other) => one[0] - other[0]);
};

// The harbour a place at sea makes for when it has nowhere else to go: the nearest it has open water to, of those
// that are harbours (joinsSea).
export const nearestHarbour = (atlas, lng, lat, wanted = () => true) => {
  const sea = harboursOf(atlas);
  const across = atlas.measure.flat ? 1 : Math.max(0.05, cosineOfDegrees(lat));
  const ranked = sea.nodes.map((node, at) => {
    const dx = ((atlas.measure.flat ? node.lng : unwrapLng(node.lng, lng)) - lng) * across;
    return { at, far: dx * dx + (node.lat - lat) * (node.lat - lat) };
  }).sort((one, other) => one.far - other.far || one.at - other.at);
  for (const { at, far } of ranked) {
    // (No farther than a quarter of the way round the world.)
    if (Math.sqrt(far) * KM_PER_DEGREE > 10000) break;
    const node = sea.nodes[at];
    // (A harbour: no place of the open sea.)
    if (node.region >= 0 && wanted(node.region) && openWater(atlas, [lng, lat], [node.lng, node.lat])) return node;
  }
  return null;
};
