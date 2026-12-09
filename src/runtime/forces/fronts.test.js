// Run: node --test src/runtime/forces/fronts.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { CONTACT_KM, LINK_KM, TAKE_KM } from "./constants.js";
import { drawFrom, localKm, offsetBy } from "./globe.js";
import { lineNeighbours } from "./taking.js";
import { war, worldOf } from "./testKit.js";

// The owner's playtest of 2026-11-28, the United States invading Mexico: "the US's taken ground in Mexico comes out
// as separate long fingers" (one per formation, with untaken strips between them, open at their far ends), the
// Mexican "hand" pushed into the US, "why did it leave '2 single cell slivers'", and "for the disconnected lines in
// advancing troops make it so like 2 droplets of water, when they get close they bridge the gap to each other".

const legend = { A: "Aland", B: "Borduria", N: "Neutralia" };
const atWar = [war("Aland", "Borduria")];
const ERA = 2;
const steps = (run, days) => {
  for (let day = 0; day < days; day += 1) run.step();
};
const troopOf = (run, formation) => run.troops.find((troop) => troop.id === formation.id);

// Each formation its own arrow (the war room's Advance, advance.js): a `move` with an arrow and a place for each.
const advance = (kit, owner, troops, east, north = 0) => {
  const { measure } = kit.atlas;
  const arrows = {};
  const slots = {};
  for (const troop of troops) {
    const end = offsetBy(troop.lng, troop.lat, east, north, measure);
    arrows[troop.id] = [[troop.lng, troop.lat], offsetBy(troop.lng, troop.lat, east / 2, north / 2, measure), end];
    slots[troop.id] = end;
  }
  return kit.order({ owner, kind: "move", units: troops.map((troop) => troop.id), arrows, slots });
};

// Along a meridian between two latitudes, the broadest run of a country's ground, in kilometres.
const broadestRun = (run, lng, [south, north], name, step = 0.004) => {
  let most = 0;
  let current = 0;
  for (let lat = south; lat <= north; lat += step) {
    if (run.ground.holderAt(lng, lat) === name) {
      current += step * 111.2;
      most = Math.max(most, current);
    } else current = 0;
  }
  return most;
};

// Pieces of a country's ground on a box of points (step degrees apart), joined four ways, that do not reach the
// box's edge and have none of its formations on them: their areas in km2. (A piece read so is read again round it, a
// FINE_READ of the step apart: one that is joined to more of the country's ground through a neck the box's points
// pass either side of is no piece. The points of the box alone found a corner of the country's ground beside a band,
// joined to the rest by a neck half a kilometre broad, shut in.)
const FINE_READ = 1 / 8;
const shutFinely = (run, name, cells, cols, [west, south], step) => {
  let [c0, c1, r0, r1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const cell of cells) {
    const row = Math.floor(cell / cols);
    const col = cell % cols;
    [c0, c1, r0, r1] = [Math.min(c0, col), Math.max(c1, col), Math.min(r0, row), Math.max(r1, row)];
  }
  // (Read over the piece and a step of the box round it: reaching that ring, it is joined to ground beyond.)
  const fine = step * FINE_READ;
  const [x0, x1, y0, y1] = [west + (c0 - 1) * step, west + (c1 + 2) * step, south + (r0 - 1) * step, south + (r1 + 2) * step];
  const across = Math.round((x1 - x0) / fine);
  const up = Math.round((y1 - y0) / fine);
  // (Its points a fine step apart from the ring's corner: the box's own point of the piece is one of them.)
  const start = [Math.round(((cells[0] % cols) + 1.5 - c0) / FINE_READ), Math.round((Math.floor(cells[0] / cols) + 1.5 - r0) / FINE_READ)];
  const seen = new Set([start.join("|")]);
  const todo = [start];
  for (let turn = 0; turn < todo.length; turn += 1) {
    const [col, row] = todo[turn];
    if (col <= 0 || row <= 0 || col >= across - 1 || row >= up - 1) return false;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const key = `${col + dc}|${row + dr}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (run.ground.holderAt(x0 + (col + dc) * fine, y0 + (row + dr) * fine) === name) todo.push([col + dc, row + dr]);
    }
  }
  return true;
};
const sliversOf = (run, [west, south, east, north], name, step = 0.01) => {
  const cols = Math.ceil((east - west) / step);
  const rows = Math.ceil((north - south) / step);
  const who = [];
  for (let row = 0; row < rows; row += 1) for (let col = 0; col < cols; col += 1) who.push(run.ground.holderAt(west + (col + 0.5) * step, south + (row + 0.5) * step));
  const standing = new Set(run.troops.filter((troop) => !troop.gone && troop.owner === name).map((troop) => Math.floor((troop.lat - south) / step) * cols + Math.floor((troop.lng - west) / step)));
  const seen = new Uint8Array(who.length);
  const found = [];
  for (let start = 0; start < who.length; start += 1) {
    if (seen[start] || who[start] !== name) continue;
    const cells = [start];
    seen[start] = 1;
    let edge = false;
    let troops = false;
    for (let turn = 0; turn < cells.length; turn += 1) {
      const cell = cells[turn];
      const row = Math.floor(cell / cols);
      const col = cell % cols;
      if (row === 0 || col === 0 || row === rows - 1 || col === cols - 1) edge = true;
      if (standing.has(cell)) troops = true;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const r = row + dr;
        const c = col + dc;
        const next = r * cols + c;
        if (r < 0 || c < 0 || r >= rows || c >= cols || seen[next] || who[next] !== name) continue;
        seen[next] = 1;
        cells.push(next);
      }
    }
    const lat = south + (Math.floor(cells[0] / cols) + 0.5) * step;
    if (!edge && !troops && shutFinely(run, name, cells, cols, [west, south], step)) found.push(cells.length * (step * 111.2) * (step * 111.2 * Math.cos((lat * Math.PI) / 180)));
  }
  return found;
};

// Ten formations of Aland's abreast down its border with Borduria, `apart` km from one another, each sent east by an
// arrow of its own: an Advance. (In the modern era, as the owner's Mexico is.)
const abreast = ({ apart = 60, count = 10, days = 6, east = 120, era = 3 } = {}) => {
  const kit = worldOf({ layout: ["ABBB", "ABBB", "ABBB", "ABBB", "ABBB", "ABBB"], legend, step: 1, wars: atWar, era });
  const { measure } = kit.atlas;
  const troops = Array.from({ length: count }, (_, index) => {
    const [lng, lat] = offsetBy(20.85, 51.6, 0, -index * apart, measure);
    return kit.stand("Aland", Math.min(5, Math.floor(52 - lat)), 0, { lng, lat, mode: "conquer" });
  });
  advance(kit, "Aland", troops, east);
  const run = kit.begin({ players: ["Aland"], drawFills: true });
  steps(run, days);
  const span = [troops[count - 1].lat, troops[0].lat];
  return { kit, run, troops, span };
};

test("ten formations advancing abreast, each on its own arrow, take one front: no strip of the enemy's is left between neighbours", () => {
  // Sixty kilometres apart: farther than two brushes (the fingers of the owner's screenshot) and than a neck bridges,
  // within a line's reach (LINK_KM).
  assert.ok(60 > 2 * 1.3 * TAKE_KM[3] + 2 * TAKE_KM[3] && 60 < LINK_KM[3]);
  const { run, troops, span } = abreast();
  const front = troopOf(run, troops[0]);
  assert.ok(front.lng > 21.9, `they went forward (${front.lng.toFixed(2)})`);
  // Across the way they went, half way along it and near its end, between the first and the last of them.
  for (const lng of [21.4, 21.75]) {
    const strip = broadestRun(run, lng, span, "Borduria");
    assert.ok(strip < 0.1 * 60, `at ${lng}: the broadest strip of Borduria's between neighbours is ${strip.toFixed(1)} km`);
  }
  assert.deepEqual(sliversOf(run, [20.95, 46.05, 22.7, 51.95], "Borduria"), [], "and nothing of Borduria's shut in with nobody on it");
});

// (Over several wars' chances. Between its lanes: from the first lane to the last of the formations that have gone
// past the meridian, as the order gave them their lanes. Its outermost formations go aside to close the ring round what
// is left of a region beyond them (intent.js), and where they stood that day is no lane: read between where the
// formations east of the meridian stood, the strip was the region beyond the lanes, never taken by them.)
test("a Move in lanes takes one front, as broad as its lanes", () => {
  for (const seed of ["test", "a", "b", "c", "d", "e", "f", "g", "h"]) {
    const kit = worldOf({ layout: ["BBBBB", "ABBBB", "ABBBB", "ABBBB", "BBBBB"], legend, step: 1, wars: atWar, era: ERA, seed });
    const troops = Array.from({ length: 10 }, (_, index) => kit.stand("Aland", 2, 0, { lng: 20.3 + (index % 5) * 0.12, lat: 49.5 + (Math.floor(index / 5) - 0.5) * 0.15, mode: "conquer" }));
    const order = kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), via: [[21.4, 49.5]], to: [23.4, 49.5] });
    const run = kit.begin({ players: ["Aland"], drawFills: true });
    steps(run, 10);
    assert.ok(run.troops.filter((troop) => troop.owner === "Aland" && troop.lng > 22).length >= 3, `${seed}: the lanes went on east`);
    const laneOf = run.orders.find((entry) => entry.id === order.id).lanes;
    const lanes = run.troops.filter((troop) => troop.owner === "Aland" && troop.lng > 22.2).map((troop) => laneOf[troop.id]);
    // (A lane is so many kilometres to the right of the way, east: to the south.)
    const span = [49.5 - Math.max(...lanes) / 111.2, 49.5 - Math.min(...lanes) / 111.2];
    assert.ok(broadestRun(run, 22.2, span, "Borduria") < 2, `${seed}: no strip between its lanes`);
    assert.deepEqual(sliversOf(run, [20.95, 47.05, 23.95, 51.95], "Borduria"), [], seed);
  }
});

// A painter as claimGround reads one: where its day began, where it ends it, the way it went.
const painter = (id, [x, y], [ex, ey], { going = true, key = "aland" } = {}) => {
  const measure = { flat: false, scale: 111.32, factor: 1, metric: null };
  const here = offsetBy(20, 50, x, y, measure);
  const start = offsetBy(20, 50, x - ex, y - ey, measure);
  const length = Math.hypot(ex, ey) || 1;
  return { troop: { id, key, fought: false, pinned: false }, start, here, fx: ex / length, fy: ey / length, going };
};
const linkNames = (painters) => lineNeighbours(painters, { reach: LINK_KM[ERA], measure: { flat: false, scale: 111.32, factor: 1, metric: null } }).map(({ a, b }) => `${a.troop.id}-${b.troop.id}`);

test("a line links each formation going forward to its nearest neighbour abreast on either side, within a line's reach", () => {
  // Three abreast going east, 30 km apart north to south: two links, not the long one across the middle one.
  assert.deepEqual(linkNames([painter("a", [0, 30], [15, 0]), painter("b", [0, 0], [15, 0]), painter("c", [0, -30], [15, 0])]), ["a-b", "b-c"]);
  // Farther apart than LINK_KM: none.
  assert.deepEqual(linkNames([painter("a", [0, LINK_KM[ERA] + 5], [15, 0]), painter("b", [0, 0], [15, 0])]), []);
  // One behind the other on its way is a column, not a line; a little behind and well to one side is abreast.
  assert.deepEqual(linkNames([painter("a", [0, 0], [15, 0]), painter("b", [-30, 10], [15, 0])]), []);
  assert.deepEqual(linkNames([painter("a", [0, 0], [15, 0]), painter("b", [-10, 30], [15, 0])]), ["a-b"]);
  // One that stopped today, or turned away, or of another country, holds no line with it.
  assert.deepEqual(linkNames([painter("a", [0, 0], [15, 0]), painter("b", [0, 30], [0, 0], { going: false })]), []);
  assert.deepEqual(linkNames([painter("a", [0, 0], [15, 0]), painter("b", [0, 30], [0, 15])]), []);
  assert.deepEqual(linkNames([painter("a", [0, 0], [15, 0]), painter("b", [0, 30], [15, 0], { key: "cisland" })]), []);
  // Two that crossed each other's way today swept nothing between them.
  assert.deepEqual(linkNames([painter("a", [0, 0], [15, -40]), painter("b", [0, 20], [15, 40])]), []);
});

test("neighbours that drift apart past a line's reach are a line no more: the ground between them beyond is not swept", () => {
  const kit = worldOf({ layout: ["ABBB", "ABBB", "ABBB", "ABBB"], legend, step: 1, wars: atWar, era: ERA });
  const { measure } = kit.atlas;
  const one = kit.stand("Aland", 1, 0, { lng: 20.85, lat: 50.3, mode: "conquer" });
  const other = kit.stand("Aland", 2, 0, { lng: 20.85, lat: 49.95, mode: "conquer" });
  // 39 km apart; the one goes east, the other south of east (by 40 degrees: the same way, near enough, for a line).
  advance(kit, "Aland", [one], 150);
  const [ex, ey] = [150 * Math.cos((40 * Math.PI) / 180), -150 * Math.sin((40 * Math.PI) / 180)];
  advance(kit, "Aland", [other], ex, ey);
  const run = kit.begin({ players: ["Aland"], drawFills: true });
  steps(run, 8);
  const a = troopOf(run, one);
  const b = troopOf(run, other);
  const [x, y] = localKm(b.lng, b.lat, a.lng, a.lat, measure);
  assert.ok(Math.hypot(x, y) > LINK_KM[ERA] + 2 * TAKE_KM[ERA], `they drifted apart (${Math.hypot(x, y).toFixed(0)} km)`);
  // Near where they set off, abreast within reach: the ground between them is theirs.
  assert.equal(run.ground.holderAt(21.15, 50.12), "Aland", "swept while they were a line");
  // Where they had drifted apart: half way between them, the enemy's.
  const middle = [(a.lng + b.lng) / 2 - 0.15, (a.lat + b.lat) / 2];
  assert.equal(run.ground.holderAt(...middle), "Borduria", "not swept once they were not");
});

// Two formations of Aland's standing (conquering) in Borduria, `apart` km apart east to west, a day: what is between.
const pair = ({ apart, enemy = false, layout = ["ABBB", "ABBB"], at = [21.9, 51.0], days = 1 } = {}) => {
  const kit = worldOf({ layout, legend, step: 1, wars: atWar, era: ERA });
  const { measure } = kit.atlas;
  const west = offsetBy(at[0], at[1], -apart / 2, 0, measure);
  const east = offsetBy(at[0], at[1], apart / 2, 0, measure);
  kit.stand("Aland", 1, 1, { lng: west[0], lat: west[1], mode: "conquer" });
  kit.stand("Aland", 1, 2, { lng: east[0], lat: east[1], mode: "conquer" });
  if (enemy) kit.stand("Borduria", 1, 1, { lng: at[0], lat: at[1], mode: "ease" });
  const run = kit.begin({ players: ["Aland", "Borduria"], drawFills: true });
  steps(run, days);
  return { run, kit, at };
};

test("like two droplets, two pieces of a side's ground that come within a neck's reach of each other run together", () => {
  // Thirty kilometres apart: a gap of a few kilometres between what each holds, well within two brushes (the front
  // one formation holds); sixty, too far.
  const near = pair({ apart: 30 });
  assert.equal(near.run.ground.holderAt(...near.at), "Aland", "the gap between them is bridged");
  const far = pair({ apart: 64 });
  assert.equal(far.run.ground.holderAt(...far.at), "Borduria", "too far apart: no neck");
  // The nearer they are, the broader the neck: measured north to south across the middle between them.
  const neck = (apart) => {
    const { run, at } = pair({ apart });
    return broadestRun(run, at[0], [at[1] - 0.3, at[1] + 0.3], "Aland", 0.002);
  };
  const narrow = neck(36);
  const broad = neck(28);
  assert.ok(narrow > 0, `at 36 km a neck (${narrow.toFixed(1)} km)`);
  assert.ok(broad > narrow, `broader as they close: ${narrow.toFixed(1)} km at 36 km apart, ${broad.toFixed(1)} km at 28`);
});

test("a formation of the enemy's standing in the gap holds it: no neck", () => {
  assert.ok(15 <= CONTACT_KM[ERA]);
  const { run, at } = pair({ apart: 30, enemy: true });
  assert.equal(run.ground.holderAt(...at), "Borduria");
});

test("a neck is never drawn across the sea, nor across a country outside the war", () => {
  // Borduria's coast faces Borduria's across a channel 10 km broad; a formation of Aland's stands 15 km inland on
  // each shore, with a strip of Borduria's between what it holds and the water: a gap of some 14 km in all, which a
  // neck would bridge over land. Bridged, those strips would be Aland's.
  // (Two broad regions of Borduria's with the channel between them, 0.14 degrees of longitude, open sea or a strip of
  // Neutralia's, joined beyond its end by a third: broad enough that what a formation holds of its region is far
  // from all of it, and neither of them an island of Borduria's that would fall whole.)
  const across = (between) => {
    const box = (id, west, east, south = 50, north = 51) => ({ id, name: id, geometry: { type: "Polygon", coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] } });
    const regions = [box("west", 19.5, 21.43), box("east", 21.57, 23.5), box("north", 19.5, 23.5, 51, 51.6)];
    const owners = new Map([["west", "Borduria"], ["east", "Borduria"], ["north", "Borduria"]]);
    if (between) {
      regions.push(box("channel", 21.43, 21.57));
      owners.set("channel", between);
    }
    const kit = worldOf({ map: { regions, owners }, wars: atWar, era: ERA });
    const { measure } = kit.atlas;
    const west = offsetBy(21.43, 50.5, -15, 0, measure);
    const east = offsetBy(21.57, 50.5, 15, 0, measure);
    kit.stand("Aland", 0, 0, { lng: west[0], lat: west[1], mode: "conquer" });
    kit.stand("Aland", 0, 0, { lng: east[0], lat: east[1], mode: "conquer" });
    const run = kit.begin({ players: ["Aland", "Borduria"], drawFills: true });
    steps(run, 2);
    return { run, shore: [offsetBy(21.43, 50.5, -0.5, 0, measure), offsetBy(21.57, 50.5, 0.5, 0, measure)] };
  };
  const sea = across(null);
  for (const place of sea.shore) assert.equal(sea.run.ground.holderAt(...place), "Borduria", "the shore across the sea is untouched");
  const third = across("Neutralia");
  for (const place of third.shore) assert.equal(third.run.ground.holderAt(...place), "Borduria", "nor across a country outside the war");
  // (Where the channel is Borduria's own land, the same strips are bridged.)
  const land = across("Borduria");
  for (const place of land.shore) assert.equal(land.run.ground.holderAt(...place), "Aland", "over land a neck reaches them");
});

test("formations taking back their own side's ground abreast sweep the ground between them back, and never the enemy's own", () => {
  // Aland took a broad band across Borduria's region; two of Borduria's, attacking, come back west along it 40 km
  // apart and on into Aland's own region.
  for (const mode of ["attack", "defend"]) {
    const kit = worldOf({ layout: ["AB", "AB"], legend, step: 1, wars: atWar, era: ERA });
    const troops = [51.18, 50.82].map((lat) => kit.stand("Borduria", lat > 51 ? 0 : 1, 1, { lng: 21.85, lat, mode }));
    advance(kit, "Borduria", troops, -140);
    const run = kit.begin({ players: ["Aland", "Borduria"], drawFills: true });
    for (const row of [0, 1]) run.ground.claim("Aland", [20.95, 51], [21.95, 51], 45, [kit.region(row, 1)]);
    steps(run, 10);
    // Between them, half way back across Borduria's region: Borduria's again.
    assert.equal(run.ground.holderAt(21.3, 51.0), "Borduria", `${mode}: the ground between them is taken back`);
    // Never Aland's own: its regions have no ground taken of them, and between them there it is Aland's.
    for (const row of [0, 1]) assert.equal(run.ground.has(kit.region(row, 0)), false, `${mode}: nothing of Aland's own land is taken`);
    const far = troopOf(run, troops[0]);
    assert.ok(far.lng < 21, `${mode}: they went on into Aland (${far.lng.toFixed(2)})`);
    assert.equal(run.ground.holderAt(20.7, 51.0), "Aland");
  }
});

// (Over several wars' chances: three let a sliver stand where a gap between two bands lay between two of the looks
// along them, and the chances of three other seeds hid it: ground.js closeSpecks.) A sliver is smaller than a brush's
// breadth squared; ground of the enemy's larger than that shut in by two columns is a pocket, and falls by its rule
// (taking.js fallsAs).
test("no sliver of the enemy's, however small, survives a day of advances strewn by chance", () => {
  const sliver = TAKE_KM[ERA] * TAKE_KM[ERA];
  for (const seed of ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]) {
    const kit = worldOf({ layout: ["ABBB", "ABBB", "ABBB", "ABBB"], legend, step: 1, wars: atWar, era: ERA, seed });
    const { measure } = kit.atlas;
    const count = 6 + Math.floor(drawFrom(`${seed}|n`) * 6);
    const troops = Array.from({ length: count }, (_, index) => {
      const [lng, lat] = [20.5 + drawFrom(`${seed}|x|${index}`) * 0.45, 48.3 + drawFrom(`${seed}|y|${index}`) * 3.4];
      return kit.stand("Aland", Math.min(3, Math.floor(52 - lat)), 0, { lng, lat, mode: "conquer" });
    });
    const bearing = (70 + drawFrom(`${seed}|b`) * 40) * (Math.PI / 180);
    const arrows = {};
    const slots = {};
    for (const troop of troops) {
      const km = 80 + drawFrom(`${seed}|k|${troop.id}`) * 80;
      const end = offsetBy(troop.lng, troop.lat, Math.sin(bearing) * km, Math.cos(bearing) * km, measure);
      arrows[troop.id] = [[troop.lng, troop.lat], end];
      slots[troop.id] = end;
    }
    kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), arrows, slots });
    const run = kit.begin({ players: ["Aland"], drawFills: true });
    for (let day = 1; day <= 8; day += 1) {
      run.step();
      if (day % 2 === 0) assert.deepEqual(sliversOf(run, [20.95, 47.05, 23.95, 51.95], "Borduria").filter((km2) => km2 < sliver), [], `${seed}, day ${day}`);
    }
  }
});

test("the same front, necks and fills on every machine", () => {
  const once = () => {
    const { run } = abreast({ count: 6, days: 4 });
    const result = run.result();
    return { claims: JSON.parse(JSON.stringify([result.forces.tree, result.forces.days])), log: JSON.parse(JSON.stringify(result.log)) };
  };
  const one = once();
  const other = once();
  assert.deepEqual(one.claims, other.claims);
  assert.deepEqual(one.log, other.log);
});
