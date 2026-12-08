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
import { KM_PER_DEGREE, cosineOfDegrees, kmBetween, pointBetween, unwrapLng } from "./globe.js";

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

// The harbours of a map: [{ lng, lat, region }], and those of each region.
export const harboursOf = (atlas) => {
  if (atlas.sea) return atlas.sea;
  const nodes = [];
  const byRegion = new Map();
  for (const region of atlas.regions) {
    const kept = [];
    for (const place of region.coast) {
      if (kept.some((other) => kmBetween(other[0], other[1], place[0], place[1], atlas.measure) < HARBOURS_APART_KM)) continue;
      kept.push(place);
      if (kept.length >= HARBOURS_MOST) break;
    }
    if (kept.length === 0) continue;
    byRegion.set(region.index, kept.map((place) => nodes.push({ lng: place[0], lat: place[1], region: region.index }) - 1));
  }
  // The open sea's own places (region -1): nobody embarks or lands at one, but a way may pass them.
  for (const place of offingsOf(atlas)) nodes.push({ lng: place[0], lat: place[1], region: -1 });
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

// The way by sea from one region's coast to another's: { points: [[lng, lat]...], km, from, to }
// (`from` and `to` the regions it sails from and lands in), or null where no water joins them.
//   near     a place: of the harbours of `fromRegion`, the search begins from all, and the way's
//            length counts the march to each from there (so the nearer harbour is preferred)
//   toward   a place the landing should be near, of the harbours of `toRegion`
export const seaWay = (atlas, fromRegion, toRegion, { near = null, toward = null } = {}) => {
  const sea = harboursOf(atlas);
  const starts = sea.byRegion.get(fromRegion);
  const goals = sea.byRegion.get(toRegion);
  if (!starts || !goals) return null;
  // (Kept: the same voyage is asked for every day it lasts, by everybody making it. Which harbours it sails from and
  // lands at depends on `near` and `toward`, so a way is kept by them as well as by the two regions: kept by the
  // regions alone, the first asker's way was every later one's, and what a run came to hung on who had asked first,
  // in this run or an earlier one on the same map, on one core or on several. That no water joins two regions is
  // the same whoever asks: that is kept by the regions alone.)
  const pair = fromRegion * 65536 + toRegion;
  if (sea.ways.get(pair) === null) return null;
  const key = `${pair}|${near ? `${near[0]},${near[1]}` : ""}|${toward ? `${toward[0]},${toward[1]}` : ""}`;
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

// The harbour a place at sea makes for when it has nowhere else to go: the nearest it has open water to.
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
