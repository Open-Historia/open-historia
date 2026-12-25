// Run: node --test src/runtime/forces/taking.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { samplesOf } from "./atlas.js";
import { TAKE_KM } from "./constants.js";
import { createGround } from "./ground.js";
import { war, worldOf } from "./testKit.js";

// The owner's playtest of 2026-11-27, the United States invading Mexico: "why are my troops not properly taking
// territory despite being in conquour mode" (formations standing on Mexican ground took none of it), "why are these
// encircled areas with no enemy troops not being filled in" (strips of Mexico left between the lanes of an advance),
// and "when in defend and attack mode, troops should still take territory IF that territory is just being reclaimed
// after being taken by an opponent in conquour mode".

const legend = { A: "Aland", B: "Borduria", C: "Cisland", N: "Neutralia" };
const atWar = [war("Aland", "Borduria")];
const ERA = 2;
const steps = (run, days) => {
  for (let day = 0; day < days; day += 1) run.step();
};
const troopOf = (run, formation) => run.troops.find((troop) => troop.id === formation.id);
// Kilometres to degrees at 50 degrees north.
const north = (km) => km / 111.2;
const east = (km) => km / (111.2 * Math.cos((50.5 * Math.PI) / 180));

// The pieces of a country's ground on a box of points (step degrees apart), joined four ways, that do not reach the
// box's edge: [{ km2, troops }], `troops` whether any formation of that country stands in one.
const enclavesOf = (run, [west, south, eastEdge, northEdge], name, step = 0.02) => {
  const cols = Math.ceil((eastEdge - west) / step);
  const rows = Math.ceil((northEdge - south) / step);
  const who = [];
  for (let row = 0; row < rows; row += 1) for (let col = 0; col < cols; col += 1) who.push(run.ground.holderAt(west + (col + 0.5) * step, south + (row + 0.5) * step));
  const standing = new Set(run.troops.filter((troop) => !troop.gone && troop.owner === name).map((troop) => Math.floor((troop.lat - south) / step) * cols + Math.floor((troop.lng - west) / step)));
  const seen = new Set();
  const found = [];
  for (let start = 0; start < who.length; start += 1) {
    if (seen.has(start) || who[start] !== name) continue;
    const cells = [start];
    seen.add(start);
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
        if (r < 0 || c < 0 || r >= rows || c >= cols || seen.has(next) || who[next] !== name) continue;
        seen.add(next);
        cells.push(next);
      }
    }
    if (!edge) found.push({ km2: cells.length * (step * 111.2) * (step * 111.2 * Math.cos((50.5 * Math.PI) / 180)), troops });
  }
  return found;
};

test("a conquering formation standing on the enemy's ground holds what it stands on, the same ground day after day", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: atWar, era: ERA });
  const [lng, lat] = kit.place(0, 1);
  const troop = kit.stand("Aland", 0, 1, { mode: "conquer" });
  const idle = kit.stand("Aland", 0, 1, { lng: lng + east(30), lat: lat - north(30) });
  const run = kit.begin();
  run.step();
  const here = troopOf(run, troop);
  assert.ok(here.moved < 0.5, "it stood still");
  assert.equal(run.ground.holderAt(lng, lat), "Aland", "the ground it stands on is its own");
  assert.equal(run.ground.holderAt(lng + east(0.5 * TAKE_KM[ERA]), lat), "Aland", "and round it, across its front");
  assert.equal(run.ground.holderAt(lng, lat + north(3 * TAKE_KM[ERA])), "Borduria", "and no farther than it reaches");
  const first = run.ground.shareOf(kit.region(0, 1), (name) => name === "Aland");
  assert.ok(first > 0.02 && first < 0.2, `${first}`);
  const laid = JSON.stringify(run.ground.write().tree);
  steps(run, 5);
  const later = run.ground.shareOf(kit.region(0, 1), (name) => name === "Aland");
  assert.equal(later, first, "standing, it spreads no farther");
  const resting = troopOf(run, idle);
  assert.equal(run.ground.holderAt(resting.lng, resting.lat), "Borduria", "one at ease takes nothing where it stands");
  assert.equal(JSON.stringify(run.ground.write().tree), laid, "its ground is painted again over itself: the same leaves, the same holder");
});

// Ground that holds none of the places its region is measured at is ground all the same (ground.js presentIn). Read by
// the places alone, a formation standing where none lies near held nothing by the evening, every evening (the region
// was "nobody else's" and let go, and standing as it stood it never laid its ground again); and a strip a war left was
// let go at peace, or traced from the places alone as the region settled, and lost.
test("ground holding none of its region's places is kept: under a formation standing on it, and owned once its war is over", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: atWar, era: ERA });
  const region = kit.region(0, 1);
  const places = samplesOf(kit.atlas, region);
  const [bx, by] = kit.place(0, 1);
  // The point of the region farthest from any of its places.
  let far = null;
  for (let x = -0.4; x <= 0.4; x += 0.02) {
    for (let y = -0.4; y <= 0.4; y += 0.02) {
      let least = Infinity;
      for (let at = 0; at < places.length; at += 2) least = Math.min(least, Math.hypot((places[at] - bx - x) / east(1), (places[at + 1] - by - y) / north(1)));
      if (!far || least > far.km) far = { lng: bx + x, lat: by + y, km: least };
    }
  }
  assert.ok(far.km > 8);
  kit.stand("Aland", 0, 1, { lng: far.lng, lat: far.lat, mode: "conquer", strength: 40 });
  const run = kit.begin({ players: ["Aland", "Borduria"] });
  for (let day = 0; day < 4; day += 1) {
    run.step();
    assert.equal(run.ground.holderAt(far.lng, far.lat), "Aland", `day ${day}: the ground it stands on is its own`);
  }
  // (None of the region's places, and its ground all the same: a share of the region's area as the tree measures it.)
  assert.ok(!run.ground.namesOf(region).includes("Aland"), "none of the region's places");
  assert.ok(run.ground.shareOf(region, (name) => name === "Aland") > 0, "its ground, by its area");

  // At peace: a strip of Aland's between two rows of the region's places, and a broad band apart from it.
  const peace = worldOf({ layout: ["AB"], legend, step: 1, wars: [], era: ERA });
  const settled = peace.begin({ players: ["Aland", "Borduria"] });
  const lats = [...new Set(Array.from({ length: places.length / 2 }, (_, at) => places[at * 2 + 1]))].sort((one, other) => one - other);
  let lat = by;
  for (let at = 1; at < lats.length; at += 1) {
    if (lats[at] - lats[at - 1] > 0.05) {
      lat = (lats[at] + lats[at - 1]) / 2;
      break;
    }
  }
  settled.ground.claim("Aland", [bx - 0.3, lat], [bx + 0.3, lat], 0.6, [region]);
  const strip = () => settled.ground.holderAt(bx, lat);
  assert.equal(strip(), "Aland");
  settled.step();
  assert.equal(strip(), "Aland", "the strip alone, at peace: kept");
  assert.equal(settled.ground.settled(region), true);
  settled.ground.claim("Aland", [bx - 0.45, by - 0.4], [bx - 0.45, by + 0.4], 6, [region]);
  settled.step();
  assert.equal(strip(), "Aland", "settled with the band beside it: traced from its own ground as well as the places");
  assert.equal(settled.ground.settled(region), true);
  const again = createGround(kit.atlas, settled.holders, JSON.parse(JSON.stringify(settled.ground.write())));
  assert.equal(again.holderAt(bx, lat), "Aland", "and read back so");
});

test("standing on a country's ground without leave, at peace, a conquering formation makes an incursion and holds what it stands on", () => {
  const kit = worldOf({ layout: ["AN"], legend, step: 1, era: ERA });
  const [lng, lat] = kit.place(0, 1);
  kit.stand("Aland", 0, 1, { mode: "conquer" });
  const run = kit.begin();
  steps(run, 2);
  assert.equal(run.ground.holderAt(lng, lat), "Aland");
  assert.deepEqual(run.result().incursions.map((entry) => [entry.by, entry.on]), [["Aland", "Neutralia"]]);
  assert.deepEqual(run.wars, []);
});

// A strip of Borduria's 6 km broad between two bands Aland took east from its own region, the way two lanes of an
// advance leave one. Rows: Borduria's land to the north and south of the middle row, so the rest of the region is
// joined to the country round the strip; what closes the strip's east end, if anything, is the test's.
const strip = ({ layout = ["BBBB", "ABBB", "BBBB"], until = 22.5, access = null, closer = [until + east(2), 50.5], enemyInside = false, wars = atWar } = {}) => {
  const kit = worldOf({ layout, legend, step: 1, wars, era: ERA, access });
  const middle = 50.5;
  const half = north(3);
  const reach = 12;
  const lanes = [middle + half + north(reach), middle - half - north(reach)];
  // (The formation that closes it stands at the strip's east end, or just north of it where said: what it holds today
  // closes it.)
  if (closer) kit.stand("Aland", 1, 2, { lng: closer[0], lat: closer[1] ?? middle + half + north(2), mode: "conquer" });
  if (enemyInside) kit.stand("Borduria", 1, 1, { lng: 21.6, lat: middle, mode: "ease" });
  // (As a turn runs it: what falls is drawn, its outline traced. forcesApply.js)
  const run = kit.begin({ drawFills: true });
  const regions = [1, 2, 3].map((col) => kit.region(1, col)).filter((region) => region !== undefined && run.holders.holder(region) === "Borduria");
  for (const lat of lanes) run.ground.claim("Aland", [20.9, lat], [until, lat], reach, regions);
  return { kit, run, middle, half };
};

test("a strip between two lanes, shut in by what they took, with nobody of the enemy's on it, falls to them", () => {
  const { run, middle } = strip();
  assert.equal(run.ground.holderAt(21.6, middle), "Borduria", "a strip of Borduria's runs between the lanes");
  assert.equal(run.ground.holderAt(22.2, middle), "Borduria");
  run.step();
  assert.equal(run.ground.holderAt(21.6, middle), "Aland", "it fell");
  assert.equal(run.ground.holderAt(22.2, middle), "Aland");
  assert.ok(run.log.some((entry) => entry.k === "pocket" && entry.from === "Borduria" && entry.to === "Aland"), "told as a pocket");
  // (Traced over the ground it held, no farther: the region north of the lanes is still Borduria's.)
  assert.equal(run.ground.holderAt(21.6, middle + north(30)), "Borduria");
  assert.equal(run.ground.holderAt(22.2, middle - north(30)), "Borduria");
  // The leaves it took handed out for the map to close in on (as a turn runs it: forcesApply.js), and read back from
  // the world the same.
  const id = run.atlas.regions[run.atlas.regionAt(21.6, middle)].id;
  const kept = run.result().forces;
  assert.ok(run.fillsMade.some((made) => made.region === id && made.cells.length > 0), "the leaves that fell, for the map");
  const again = createGround(run.atlas, run.holders, JSON.parse(JSON.stringify({ clock: kept.clock, tree: kept.tree })));
  for (const place of [[21.6, middle], [22.2, middle], [21.6, middle + north(30)]]) assert.equal(again.holderAt(...place), run.ground.holderAt(...place));
});

test("narrow ground holding none of the places its region is measured at falls by its outline alone, and is read back so", () => {
  // (A strip 2 km broad: far narrower than the places of a region lie apart.)
  const kit = worldOf({ layout: ["BBBB", "ABBB", "BBBB"], legend, step: 1, wars: atWar, era: ERA });
  const places = samplesOf(kit.atlas, kit.region(1, 1));
  // A strip 25 km long from Aland's region east, at a latitude where no place of the region lies within 1.5 km of it.
  const until = 21.35;
  const nearest = (lat) => {
    let least = Infinity;
    for (let at = 0; at < places.length; at += 2) if (places[at] < until + 0.05) least = Math.min(least, Math.abs(places[at + 1] - lat) * 111.2);
    return least;
  };
  let middle = 50.2;
  while (nearest(middle) < 1.5 && middle < 50.8) middle += 0.002;
  assert.ok(nearest(middle) >= 1.5, "a strip of the region with none of its places");
  // (Closed at its east end by a formation of Aland's standing there.)
  kit.stand("Aland", 1, 1, { lng: until + east(2), lat: middle, mode: "conquer" });
  const run = kit.begin({ drawFills: true });
  for (const lat of [middle + north(13), middle - north(13)]) run.ground.claim("Aland", [20.9, lat], [until, lat], 12, [kit.region(1, 1)]);
  assert.equal(run.ground.holderAt(21.15, middle), "Borduria");
  run.step();
  assert.equal(run.ground.holderAt(21.15, middle), "Aland", "it fell");
  const kept = run.result().forces;
  const again = createGround(kit.atlas, run.holders, JSON.parse(JSON.stringify({ clock: kept.clock, tree: kept.tree })));
  assert.equal(again.holderAt(21.15, middle), "Aland");
  assert.equal(again.holderAt(21.15, middle + north(30)), "Borduria");
});

// A pocket is of the ground of one side joined (fillSurrounded, narrowReader): an ally of the enemy's that is at peace
// with the taker owns its part of it still, and only the enemy's falls.
test("a strip shut in falls to its taker but for a part of it owned by a country the taker is not at war with", () => {
  const { run, middle } = strip({ wars: [...atWar, war(["Borduria", "Cisland"], "Neutralia", { id: "other" })] });
  run.ground.claim("Cisland", [21.55, middle], [21.65, middle], 1.5, [run.atlas.regionAt(21.6, middle)]);
  assert.equal(run.ground.holderAt(21.6, middle), "Cisland");
  run.step();
  assert.equal(run.ground.holderAt(22.2, middle), "Aland", "Borduria's ground in it fell");
  assert.equal(run.ground.holderAt(21.6, middle), "Cisland", "Cisland's part of it is Cisland's");
  assert.ok(run.filled.every((entry) => entry.from !== "Cisland"));
});

test("a strip with a formation of the enemy's on it is not filled, nor one left open at its end", () => {
  const held = strip({ enemyInside: true });
  held.run.step();
  assert.equal(held.run.ground.holderAt(21.6, held.middle), "Borduria", "held by the formation standing on it");
  assert.equal(held.run.ground.holderAt(22.2, held.middle), "Borduria");
  const open = strip({ closer: [21.8, null], until: 22.5 });
  open.run.step();
  assert.equal(open.run.ground.holderAt(22.3, open.middle), "Borduria", "open at its east end: no pocket");
});

test("a strip shut in against the sea is filled", () => {
  const { run, middle } = strip({ layout: ["BBB~", "ABB~", "BBB~"], until: 23.3, closer: [22.3, null] });
  run.step();
  assert.equal(run.ground.holderAt(22.7, middle), "Aland", "the coast closes it as the lanes do");
  assert.equal(run.ground.holderAt(21.6, middle), "Aland");
});

test("a strip running into a third country is shut by it, unless that country lets the enemy through", () => {
  // (The lanes end at Neutralia's border, and nothing closes the strip's east end but Neutralia.)
  const walled = strip({ layout: ["BBBB", "ABBN", "BBBB"], until: 23.0, closer: [22.3, null] });
  walled.run.step();
  assert.equal(walled.run.ground.holderAt(22.6, walled.middle), "Aland", "a country outside the war is a wall like the sea");
  const through = strip({ layout: ["BBBB", "ABBN", "BBBB"], until: 23.0, closer: [22.3, null], access: (owner, host) => owner === "Borduria" && host === "Neutralia" });
  through.run.step();
  assert.equal(through.run.ground.holderAt(22.6, through.middle), "Borduria", "one that lets Borduria's troops through leaves it open");
  // (A strip that runs into an ally of the enemy's is no pocket either: that is the enemy's side's ground, joined on.)
  const allied = strip({ layout: ["BBBB", "ABBC", "BBBB"], until: 23.0, closer: [22.3, null], wars: [war("Aland", ["Borduria", "Cisland"])] });
  allied.run.step();
  assert.equal(allied.run.ground.holderAt(22.6, allied.middle), "Borduria");
});

test("lanes of an advance leave no strip of the enemy's with nobody on it behind them", () => {
  const kit = worldOf({ layout: ["BBBBB", "ABBBB", "ABBBB", "ABBBB", "BBBBB"], legend, step: 1, wars: atWar, era: ERA });
  // Twelve formations gathered in Aland's middle row, sent along a way east through Borduria, conquering.
  const troops = Array.from({ length: 12 }, (_, index) => kit.stand("Aland", 2, 0, { lng: 20.3 + (index % 4) * east(9), lat: 49.5 + (Math.floor(index / 4) - 1) * north(14), mode: "conquer" }));
  kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), via: [[21.4, 49.5]], to: [23.4, 49.5] });
  const run = kit.begin({ players: ["Aland"] });
  steps(run, 14);
  const taken = run.ground.shareOf(kit.region(2, 2), (name) => name === "Aland");
  assert.ok(taken > 0.5, `they took a broad way through (${taken.toFixed(2)} of the middle region)`);
  const left = enclavesOf(run, [20.95, 47.05, 24.95, 51.95], "Borduria").filter((entry) => !entry.troops);
  const km2 = left.reduce((sum, entry) => sum + entry.km2, 0);
  assert.ok(km2 < 20, `no strip of Borduria's is left shut in behind them (${left.length} pieces, ${km2.toFixed(0)} km2)`);
});

test("defending or attacking, a formation takes back its own side's ground the enemy took, and never the enemy's own", () => {
  const retake = (mode) => {
    const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: atWar, era: ERA });
    const [bx, by] = kit.place(0, 1);
    const [ax] = kit.place(0, 0);
    // Aland took a broad band east across Borduria's region; a formation of Borduria's comes back west along it and on
    // into Aland's own region.
    const troop = kit.stand("Borduria", 0, 1, { lng: bx + 0.4, lat: by, mode });
    kit.order({ owner: "Borduria", kind: "move", units: [troop.id], to: [ax, by] });
    const run = kit.begin({ players: ["Aland", "Borduria"] });
    run.ground.claim("Aland", [20.9, by], [bx + 0.3, by], 15, [kit.region(0, 1)]);
    const before = run.ground.shareOf(kit.region(0, 1), (name) => name === "Aland");
    steps(run, 12);
    return { run, kit, before, after: run.ground.shareOf(kit.region(0, 1), (name) => name === "Aland"), by, ax };
  };
  for (const mode of ["defend", "attack"]) {
    const { run, kit, before, after, by, ax } = retake(mode);
    assert.ok(before > 0.2, `${mode}: Aland held a band of it (${before.toFixed(2)})`);
    assert.ok(after < before / 2, `${mode}: most of it is taken back (${before.toFixed(2)} -> ${after.toFixed(2)})`);
    assert.equal(run.ground.holderAt(21.3, by), "Borduria", `${mode}: where it went is its own again`);
    // Never Aland's own: its region has no ground taken of it, and where the formation went in it is Aland's.
    assert.equal(run.ground.has(kit.region(0, 0)), false, `${mode}: nothing of Aland's own region is taken`);
    assert.equal(run.ground.holderAt(ax + 0.2, by), "Aland");
    assert.deepEqual(run.result().flips, [], `${mode}: and no region changed hands`);
  }
  // At ease or stationed it takes nothing back.
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: atWar, era: ERA });
  const [bx, by] = kit.place(0, 1);
  kit.stand("Borduria", 0, 1, { lng: bx - 0.3, lat: by, mode: "station" });
  const run = kit.begin({ players: ["Aland", "Borduria"] });
  run.ground.claim("Aland", [20.9, by], [bx + 0.3, by], 15, [kit.region(0, 1)]);
  steps(run, 3);
  assert.equal(run.ground.holderAt(bx - 0.3, by), "Aland");
});

// Ground is owned: a formation takes its enemies' ground, and nobody else's, wherever its brush goes. An ally of the
// region's holder defending or conquering in it painted the holder's own ground as its own; a country at war with the
// holder painted over a part a country outside the war owns there.
test("a formation takes only its enemies' ground: its ally's and a part a country outside the war owns stay theirs", () => {
  for (const mode of ["defend", "conquer"]) {
    const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: [war("Aland", ["Borduria", "Cisland"])], era: ERA });
    const [bx, by] = kit.place(0, 1);
    const region = kit.region(0, 1);
    // Cisland, Borduria's ally, stands deep in Borduria's region, of which Aland took a band (taken back by its
    // allies as they cover it: the test above).
    kit.stand("Cisland", 0, 1, { lng: bx + 0.3, lat: by + 0.3, mode });
    const run = kit.begin({ players: ["Aland", "Borduria", "Cisland"] });
    run.ground.claim("Aland", [20.9, by - 0.3], [bx - 0.2, by - 0.3], 8, [region]);
    const aland = run.ground.shareOf(region, (name) => name === "Aland");
    steps(run, 5);
    assert.equal(run.ground.holderAt(bx + 0.3, by + 0.3), "Borduria", `${mode}: its ally's ground under it is its ally's`);
    assert.equal(run.ground.shareOf(region, (name) => name === "Cisland"), 0, `${mode}: none of it is Cisland's`);
    // (The same share as the tree measures it, within what its leaves along the region's border are halved and joined.)
    assert.ok(Math.abs(run.ground.shareOf(region, (name) => name === "Aland") - aland) < 0.01, `${mode}: Aland's share as it was`);
    // Measured at the region's places as a ground read afresh measures them.
    const fresh = createGround(kit.atlas, run.holders, JSON.parse(JSON.stringify(run.ground.write())));
    assert.deepEqual(fresh.namesOf(region), run.ground.namesOf(region), `${mode}: measured as it holds`);
  }
  // Aland at war with Borduria, and Cisland at peace with both owns a part of Borduria's region: Aland's formation
  // conquering inside that part takes none of it.
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: atWar, era: ERA });
  const [bx, by] = kit.place(0, 1);
  const region = kit.region(0, 1);
  kit.stand("Aland", 0, 1, { lng: bx + 0.2, lat: by, mode: "conquer" });
  kit.stand("Aland", 0, 1, { lng: bx - 0.3, lat: by, mode: "conquer" });
  const run = kit.begin({ players: ["Aland", "Borduria"] });
  run.ground.claim("Cisland", [bx + 0.2, by - 0.4], [bx + 0.2, by + 0.4], 12, [region]);
  run.ground.settle(region);
  const cisland = run.ground.shareOf(region, (name) => name === "Cisland");
  steps(run, 3);
  assert.equal(run.ground.holderAt(bx + 0.2, by), "Cisland", "the neutral's part under the formation is the neutral's");
  // (All of it: its share as the tree measures it, the region's ground in all counted leaf by leaf, each leaf along its
  // border rounded to whole cells as the leaves there are halved and joined by the fighting round it.)
  assert.ok(Math.abs(run.ground.shareOf(region, (name) => name === "Cisland") - cisland) < 1e-4, "none of it was taken");
  assert.equal(run.ground.holderAt(bx - 0.3, by), "Aland", "and the enemy's ground under the other is taken");
});

// What a war does with a region (clears it of the enemy, hands it to its taker) is done with the ground of those it is
// fought by. A part a country at war with none of them owns there is its own still: let go with theirs, it was its
// holder's again the evening the region was cleared, and its taker's when it was taken.
test("a part of a region owned by a country outside its war stays its own as the region is cleared or taken", () => {
  const setUp = (reach = 0.4, km = 12) => {
    const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: atWar, era: ERA });
    const [bx, by] = kit.place(0, 1);
    const region = kit.region(0, 1);
    const run = kit.begin({ players: ["Aland", "Borduria"] });
    run.ground.claim("Cisland", [bx + 0.2, by - reach], [bx + 0.2, by + reach], km, [region]);
    run.step();
    assert.equal(run.ground.settled(region), true);
    return { kit, run, region, bx, by, cisland: run.ground.shareOf(region, (name) => name === "Cisland") };
  };
  // Cleared: Aland took a trace of it, nobody of Aland's stands in it.
  const cleared = setUp();
  const places = samplesOf(cleared.kit.atlas, cleared.region);
  let west = 0;
  for (let at = 0; at < places.length; at += 2) if (places[at] < places[west]) west = at;
  cleared.run.ground.claim("Aland", [places[west], places[west + 1]], [places[west], places[west + 1]], 2, [cleared.region]);
  assert.ok(cleared.run.ground.shareOf(cleared.region, (name) => name === "Aland") > 0);
  cleared.run.step();
  assert.equal(cleared.run.ground.shareOf(cleared.region, (name) => name === "Aland"), 0, "Aland's trace is forgotten");
  assert.equal(cleared.run.ground.holderAt(cleared.bx + 0.2, cleared.by), "Cisland", "Cisland's part is Cisland's");
  // (Its share as the tree measures it: the same within what its leaves along the coast are halved and joined.)
  assert.ok(Math.abs(cleared.run.ground.shareOf(cleared.region, (name) => name === "Cisland") - cleared.cisland) < 0.01);
  // Taken: Aland holds all but the last of it beside Cisland's small part, and nobody of Borduria's stands in it.
  const taken = setUp(0.05, 4);
  taken.run.ground.claim("Aland", [taken.bx - 0.5, taken.by], [taken.bx + 0.6, taken.by], 50, [taken.region], (name) => name === "Borduria");
  assert.ok(taken.run.ground.shareOf(taken.region, (name) => name === "Borduria") > 0);
  taken.run.step();
  assert.deepEqual(taken.run.flips.map((flip) => flip.how), ["taken"]);
  assert.equal(taken.run.holders.holder(taken.region), "Aland", "the region is Aland's in the records");
  assert.equal(taken.run.ground.holderAt(taken.bx + 0.2, taken.by), "Cisland", "and Cisland's part of it Cisland's");
  assert.ok(Math.abs(taken.run.ground.shareOf(taken.region, (name) => name === "Cisland") - taken.cisland) < 0.01);
});

test("a region its side owns lawfully and the enemy holds is taken back as it is covered", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: atWar, era: ERA, control: { "B0-1": "Aland" } });
  const [bx, by] = kit.place(0, 1);
  kit.stand("Borduria", 0, 1, { lng: bx, lat: by, mode: "defend" });
  const run = kit.begin({ players: ["Aland", "Borduria"] });
  assert.equal(run.ground.holderAt(bx, by), "Aland");
  steps(run, 2);
  assert.equal(run.ground.holderAt(bx, by), "Borduria", "the occupied region's ground under its owner's formation is its own again");
  assert.equal(run.ground.holderAt(bx + 0.4, by + 0.4), "Aland", "and no more than it covers");
});

test("the same ground is taken and filled on every machine", () => {
  const once = () => {
    const kit = worldOf({ layout: ["BBBB", "ABBB", "ABBB", "BBBB"], legend, step: 1, wars: atWar, era: ERA });
    const troops = Array.from({ length: 8 }, (_, index) => kit.stand("Aland", 1, 0, { lng: 20.3 + (index % 4) * east(9), lat: 50.0 + (Math.floor(index / 4) - 0.5) * north(14), mode: "conquer" }));
    kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), via: [[21.4, 50.0]], to: [22.8, 50.0] });
    const defender = kit.stand("Borduria", 1, 3, { mode: "defend" });
    kit.order({ owner: "Borduria", kind: "move", units: [defender.id], to: [21.5, 50.3] });
    return kit.run(10, { players: ["Aland", "Borduria"] });
  };
  const one = once();
  const other = once();
  assert.deepEqual(JSON.parse(JSON.stringify([one.forces.tree, one.forces.days])), JSON.parse(JSON.stringify([other.forces.tree, other.forces.days])));
  assert.deepEqual(one.log, other.log);
});
