/*! Open Historia — forces: the ground as worlds kept it before the ground tree, read once to be converted © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Before the ground tree (ground.js), a world kept the ground troops had taken
// as records laid over each region's holder in the records (world.forces.claims,
// { regionId: [row, ...] }, oldest first):
//
//   a band       [owner, lngA, latA, lngB, latB, km, day, ...more corners]: what
//                it covers (the way between its two ends, or the shape its
//                corners make) and so many kilometres round it
//   a fill       [taker, "fill", day, [from...], [lng, lat, ...places], shape?]:
//                ground a ring closed round, holding the region's places it
//                took and, between them, what lies within its outline (or,
//                with none, what lies nearer them than any other place its old
//                holders held)
//   a part       [owner, "part", day, shape]: a settled holder's ground
//   a day        [holder, "day", day, packed shape, odd, ways]: a day's strokes
//                laid down, holding the region's places within its outline but
//                for those it names (`odd`), and between them what lies within it
//
// A place was held by the newest record that held it, else by the region's holder
// in the records; a region handed over whole in the records since its records were
// laid (`bases`) was all its new holder's. Here such a world is read once, just as
// it was, so its ground can be laid into the tree (ground.js convertRecords): who
// holds a place (holderAt), and the regions with records (regions). Nothing here
// is written or changed.
//
// Pure, the same on every machine, and runs in bare node.

import { samplesOf } from "./atlas.js";
import { unwrapLng } from "./globe.js";
import { nameKey } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

// How many spacings of a region's places out a place is looked for round a point.
const PLACE_NEAR_STEPS = 8;
// A region's bands are filed by squares this many kilometres across.
const FILE_KM = 5;

// An outline as a world made it small (a day's taking): each ring of each polygon as whole numbers, [lng, lat, dLng,
// dLat, ...] in hundred-thousandths of a degree, the first corner as it is and each after it as the change from the
// one before, the ring's closing corner left off. Written out again: a MultiPolygon's coordinates, each ring closed.
const PACK_PER_DEGREE = 1e5;
const unpackOutline = (packed) => {
  const out = [];
  for (const polygon of list(packed)) {
    const rings = [];
    for (const numbers of list(polygon)) {
      const ring = [];
      let x = 0;
      let y = 0;
      let whole = Array.isArray(numbers) && numbers.length >= 6 && numbers.length % 2 === 0;
      for (let at = 0; whole && at < numbers.length; at += 2) {
        const dx = Number(numbers[at]);
        const dy = Number(numbers[at + 1]);
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) whole = false;
        x += dx;
        y += dy;
        ring.push([x / PACK_PER_DEGREE, y / PACK_PER_DEGREE]);
      }
      if (!whole || Math.abs(ring[0][1]) > 90) {
        if (rings.length === 0) break;
        continue;
      }
      ring.push([ring[0][0], ring[0][1]]);
      rings.push(ring);
    }
    if (rings.length > 0) out.push(rings);
  }
  return out;
};

// Whether a place lies inside an outline (a MultiPolygon's coordinates, holes and all): (lng, lat) => boolean.
const insideOutline = (shape) => {
  const edges = [];
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const polygon of list(shape)) {
    for (const ring of list(polygon)) {
      for (let at = 1; at < ring.length; at += 1) {
        const [xa, ya] = ring[at - 1];
        const [xb, yb] = ring[at];
        if (xa < west) west = xa;
        if (xa > east) east = xa;
        if (ya < south) south = ya;
        if (ya > north) north = ya;
        if (ya !== yb) edges.push(xa, ya, xb, yb);
      }
    }
  }
  const count = edges.length / 4;
  if (count === 0) return () => false;
  const strips = Math.max(1, Math.min(512, Math.round(Math.sqrt(count) * 2)));
  const height = (north - south) / strips || 1;
  const filed = Array.from({ length: strips }, () => []);
  for (let edge = 0; edge < count; edge += 1) {
    const low = Math.min(edges[edge * 4 + 1], edges[edge * 4 + 3]);
    const high = Math.max(edges[edge * 4 + 1], edges[edge * 4 + 3]);
    const from = Math.max(0, Math.min(strips - 1, Math.floor((low - south) / height)));
    const to = Math.max(0, Math.min(strips - 1, Math.floor((high - south) / height)));
    for (let strip = from; strip <= to; strip += 1) filed[strip].push(edge);
  }
  return (lng, lat) => {
    if (lng < west || lng > east || lat < south || lat > north) return false;
    let odd = false;
    for (const edge of filed[Math.max(0, Math.min(strips - 1, Math.floor((lat - south) / height)))]) {
      const ya = edges[edge * 4 + 1];
      const yb = edges[edge * 4 + 3];
      if ((ya > lat) === (yb > lat)) continue;
      const xa = edges[edge * 4];
      if (lng < xa + ((lat - ya) * (edges[edge * 4 + 2] - xa)) / (yb - ya)) odd = !odd;
    }
    return odd;
  };
};

const offStretch = (px, py, ax, ay, bx, by) => {
  const ex = bx - ax;
  const ey = by - ay;
  const length = ex * ex + ey * ey;
  let share = length > 0 ? ((px - ax) * ex + (py - ay) * ey) / length : 0;
  if (share < 0) share = 0;
  else if (share > 1) share = 1;
  const dx = px - (ax + ex * share);
  const dy = py - (ay + ey * share);
  return Math.sqrt(dx * dx + dy * dy);
};

// A world's old ground, read.
//   holders   who holds each region in the records (parties.js holdersOf)
//   stored    { claims, bases } as the world kept them
// Returns { holderAt(lng, lat, region?), regions() }.
export const readOldGround = (atlas, holders, stored = {}) => {
  const { flat } = atlas.measure;
  // A difference of longitudes the short way round.
  const across = (degrees) => (flat ? degrees : degrees > 180 ? degrees - 360 : degrees < -180 ? degrees + 360 : degrees);
  // A longitude in a region's own turn of the world (one drawn across the date line goes on past 180).
  const turns = new Map();
  const inTurn = (region, lng) => {
    if (!turns.has(region)) {
      let west = Infinity;
      let east = -Infinity;
      for (const shape of atlas.regions[region].shapes) {
        west = Math.min(west, shape.west);
        east = Math.max(east, shape.east);
      }
      turns.set(region, flat || (west >= -180 && east <= 180) ? null : (west + east) / 2);
    }
    const at = turns.get(region);
    return at === null ? lng : unwrapLng(lng, at);
  };
  // A band's corners in kilometres from its first, on the region's own scale, and its box.
  const cornersOf = (band, region) => {
    if (band.corners) return band.corners;
    const { kx, ky } = atlas.regions[region];
    const corners = [0, 0, across(band.bx - band.ax) * kx, (band.by - band.ay) * ky];
    for (let at = 0; band.more && at < band.more.length; at += 2) corners.push(across(band.more[at] - band.ax) * kx, (band.more[at + 1] - band.ay) * ky);
    let west = 0;
    let east = 0;
    let south = 0;
    let north = 0;
    for (let at = 2; at < corners.length; at += 2) {
      west = Math.min(west, corners[at]);
      east = Math.max(east, corners[at]);
      south = Math.min(south, corners[at + 1]);
      north = Math.max(north, corners[at + 1]);
    }
    band.west = west - band.r;
    band.east = east + band.r;
    band.south = south - band.r;
    band.north = north + band.r;
    band.corners = corners;
    return corners;
  };
  // Whether a place is under a band: within its breadth of what it covers (the way, or the shape of its corners).
  const under = (band, region, lng, lat) => {
    const corners = cornersOf(band, region);
    const { kx, ky } = atlas.regions[region];
    const px = across(lng - band.ax) * kx;
    const py = (lat - band.ay) * ky;
    if (px < band.west || px > band.east || py < band.south || py > band.north) return false;
    if (corners.length === 4) return offStretch(px, py, 0, 0, corners[2], corners[3]) <= band.r;
    let least = Infinity;
    let left = 0;
    let right = 0;
    for (let at = 0; at < corners.length; at += 2) {
      const ax = corners[at];
      const ay = corners[at + 1];
      const bx = corners[(at + 2) % corners.length];
      const by = corners[(at + 3) % corners.length];
      const turn = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
      if (turn > 0) left += 1;
      else if (turn < 0) right += 1;
      least = Math.min(least, offStretch(px, py, ax, ay, bx, by));
    }
    return (left * 2 === corners.length || right * 2 === corners.length ? 0 : least) <= band.r;
  };

  // The places a region is measured at, filed by squares a spacing across; the one nearest a point.
  const filedPlaces = new Map();
  const placeNear = (region, lng, lat, wanted = null) => {
    let made = filedPlaces.get(region);
    const record = atlas.regions[region];
    if (!made) {
      const places = samplesOf(atlas, region);
      const count = places.length / 2;
      const spacing = Math.sqrt(record.areaKm2 / Math.max(1, count)) || 1;
      const filed = new Map();
      for (let at = 0; at < count; at += 1) {
        const key = `${Math.floor((across(places[at * 2] - places[0]) * record.kx) / spacing)}|${Math.floor(((places[at * 2 + 1] - places[1]) * record.ky) / spacing)}`;
        const bucket = filed.get(key);
        if (bucket) bucket.push(at);
        else filed.set(key, [at]);
      }
      made = { places, spacing, filed };
      filedPlaces.set(region, made);
    }
    const { places, spacing, filed } = made;
    const px = across(lng - places[0]) * record.kx;
    const py = (lat - places[1]) * record.ky;
    const cx = Math.floor(px / spacing);
    const cy = Math.floor(py / spacing);
    let best = -1;
    let least = Infinity;
    for (let ring = 0; ring <= PLACE_NEAR_STEPS; ring += 1) {
      for (let dx = -ring; dx <= ring; dx += 1) {
        for (let dy = -ring; dy <= ring; dy += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          for (const at of filed.get(`${cx + dx}|${cy + dy}`) ?? []) {
            if (wanted && !wanted(at)) continue;
            const x = across(places[at * 2] - places[0]) * record.kx - px;
            const y = (places[at * 2 + 1] - places[1]) * record.ky - py;
            const far = x * x + y * y;
            if (far < least || (far === least && at < best)) {
              least = far;
              best = at;
            }
          }
        }
      }
      if (best >= 0 && ring * spacing >= Math.sqrt(least)) break;
    }
    return best;
  };

  // Each region's records, oldest first, each with its turn (`seq`); bands filed by the squares their boxes meet.
  const filedOf = new Map();
  const bases = stored?.bases && typeof stored.bases === "object" ? stored.bases : null;
  for (const [id, rows] of Object.entries(stored?.claims && typeof stored.claims === "object" ? stored.claims : {})) {
    const region = atlas.indexOf.get(id);
    if (region === undefined) continue;
    // (Handed over whole in the records since its ground was laid: all of it is its new holder's.)
    if (bases && typeof bases[id] === "string" && nameKey(bases[id]) !== nameKey(holders.holder(region))) continue;
    const record = atlas.regions[region];
    const places = samplesOf(atlas, region);
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const shape of record.shapes) {
      west = Math.min(west, shape.west);
      east = Math.max(east, shape.east);
      south = Math.min(south, shape.south);
      north = Math.max(north, shape.north);
    }
    const cols = Math.max(1, Math.ceil(((east - west) * record.kx) / FILE_KM));
    const rowsOf = Math.max(1, Math.ceil(((north - south) * record.ky) / FILE_KM));
    const colAt = (km) => Math.max(0, Math.min(cols - 1, Math.floor(km / FILE_KM)));
    const rowAt = (km) => Math.max(0, Math.min(rowsOf - 1, Math.floor(km / FILE_KM)));
    const squares = Array.from({ length: cols * rowsOf }, () => []);
    const wide = [];
    let seq = 0;
    for (const row of list(rows)) {
      const owner = clean(row?.[0]);
      if (!owner) continue;
      const day = Math.max(0, Math.round(Number(row?.[2]) || 0));
      if (row?.[1] === "part") {
        if (Array.isArray(row?.[3]) && row[3].length > 0) wide.push({ part: true, o: owner, key: nameKey(owner), t: day, shape: row[3], inside: insideOutline(row[3]), seq: seq++ });
        continue;
      }
      if (row?.[1] === "day") {
        const shape = unpackOutline(row?.[3]);
        const odd = new Set(list(row?.[4]).map(Number).filter((place) => Number.isInteger(place) && place >= 0 && place < places.length / 2));
        if (shape.length === 0 && odd.size === 0) continue;
        const inside = shape.length > 0 ? insideOutline(shape) : () => false;
        const held = new Set();
        for (let place = 0; place < places.length / 2; place += 1) if (inside(inTurn(region, places[place * 2]), places[place * 2 + 1])) held.add(place);
        for (const place of odd) {
          if (held.has(place)) held.delete(place);
          else held.add(place);
        }
        wide.push({ day: true, o: owner, key: nameKey(owner), t: day, inside, held, seq: seq++ });
        continue;
      }
      if (row?.[1] === "fill") {
        const fromNames = list(row?.[3]).map(clean).filter(Boolean);
        const at = list(row?.[4]).map(Number);
        const taken = new Set();
        for (let index = 0; index + 1 < at.length; index += 2) {
          if (!Number.isFinite(at[index]) || !Number.isFinite(at[index + 1])) continue;
          const place = placeNear(region, at[index], at[index + 1]);
          if (place >= 0) taken.add(place);
        }
        const shape = Array.isArray(row?.[5]) && row[5].length > 0 ? row[5] : null;
        if (fromNames.length === 0 || (taken.size === 0 && !shape)) continue;
        wide.push({ fill: true, o: owner, key: nameKey(owner), t: day, from: new Set(fromNames.map(nameKey)), places: taken, inside: shape ? insideOutline(shape) : null, rivals: null, seq: seq++ });
        continue;
      }
      const numbers = list(row).slice(1, 7).map(Number);
      if (numbers.length < 6 || !numbers.every(Number.isFinite) || !(numbers[4] > 0)) continue;
      const more = list(row).slice(7).map(Number);
      const band = { o: owner, key: nameKey(owner), ax: numbers[0], ay: numbers[1], bx: numbers[2], by: numbers[3], r: numbers[4], t: numbers[5], more: more.length >= 2 && more.length % 2 === 0 && more.every(Number.isFinite) ? more : null, seq: seq++ };
      cornersOf(band, region);
      const x = across(band.ax - west) * record.kx;
      const y = (band.ay - south) * record.ky;
      for (let r = rowAt(y + band.south); r <= rowAt(y + band.north); r += 1) for (let c = colAt(x + band.west); c <= colAt(x + band.east); c += 1) squares[r * cols + c].push(band);
    }
    if (seq > 0) filedOf.set(region, { region, wide, at: (lng, lat) => squares[rowAt((lat - south) * record.ky) * cols + colAt(across(lng - west) * record.kx)] });
  }

  // What holds a place of a region, of its records up to a turn (`upTo`): the newest that holds it, or null for the
  // region's holder in the records. `near`: the place's index among the region's own places, or -1.
  const deciderAmong = (filed, upTo, lng, lat, near) => {
    const { region, wide } = filed;
    const some = filed.at(lng, lat);
    const x = inTurn(region, lng);
    let one = some.length - 1;
    let other = wide.length - 1;
    while (one >= 0 && some[one].seq > upTo) one -= 1;
    while (other >= 0 && wide[other].seq > upTo) other -= 1;
    const base = () => holders.holder(region);
    while (one >= 0 || other >= 0) {
      if (other < 0 || (one >= 0 && some[one].seq > wide[other].seq)) {
        const band = some[one];
        one -= 1;
        if (under(band, region, lng, lat)) return band;
        continue;
      }
      const record = wide[other];
      other -= 1;
      if (record.part) {
        if (record.inside(x, lat)) return record;
        continue;
      }
      if (record.day) {
        if (near >= 0 ? record.held.has(near) : record.inside(x, lat)) return record;
        continue;
      }
      // A fill holds the places it took where they were its side's just before it, and between them what lies
      // within its outline (or, with none, nearer them than any place its side held that it did not take).
      if (near >= 0) {
        if (!record.places.has(near)) continue;
      } else if (record.inside) {
        if (!record.inside(x, lat)) continue;
      }
      const before = deciderAmong(filed, record.seq - 1, lng, lat, near);
      if (!record.from.has(nameKey(before ? before.o : base()))) return before;
      if (near >= 0 || record.inside) return record;
      if (!record.rivals) {
        const places = samplesOf(atlas, region);
        record.rivals = new Set();
        for (let place = 0; place < places.length / 2; place += 1) {
          if (record.places.has(place)) continue;
          const held = deciderAmong(filed, record.seq - 1, places[place * 2], places[place * 2 + 1], place);
          if (record.from.has(nameKey(held ? held.o : base()))) record.rivals.add(place);
        }
      }
      const nearest = placeNear(region, lng, lat, (place) => record.places.has(place) || record.rivals.has(place));
      return nearest >= 0 && record.places.has(nearest) ? record : before;
    }
    return null;
  };

  return {
    // Who holds a place: "" in the sea.
    holderAt: (lng, lat, region = atlas.regionAt(lng, lat)) => {
      if (region < 0) return "";
      const filed = filedOf.get(region);
      if (!filed) return holders.holder(region);
      const record = deciderAmong(filed, Infinity, lng, lat, -1);
      return record ? record.o : holders.holder(region);
    },
    // The regions with records, in the map's order.
    regions: () => [...filedOf.keys()].sort((one, other) => one - other),
  };
};
