// Run: node --test src/runtime/forces/days.test.js
// "the land-taken replay must be exact, and the engine must not throw away a run's history mid-run" (the owner,
// 2026-11-28): a war's run lays each day's strokes down as what they came to (ground.js layDown), folds nothing of
// its own while it runs, and keeps what it lets go (`gone`), so that every evening of it is there to be drawn again.
import test from "node:test";
import assert from "node:assert/strict";
import { samplesOf } from "./atlas.js";
import { CLAIMS_PER_REGION_MOST } from "./constants.js";
import { createGround } from "./ground.js";
import { normalizeForces } from "./state.js";
import { war, worldOf } from "./testKit.js";
import { basesAsOf, claimsAsOf } from "../../Game/Map/forcesReveal.js";
import { shownOf, takingOf } from "../../Game/Map/forcesTaking.js";

const legend = { A: "Aland", B: "Borduria" };
const DAYS = 8;

// A front of Aland's going east into Borduria abreast, five formations a row of squares, with one of Borduria's
// conquering back towards them in the middle: two holders paint each day.
const front = (step = 0.5) => {
  const kit = worldOf({ layout: ["ABBB", "ABBB", "ABBB"], legend, step, wars: [war("Aland", "Borduria")] });
  const ours = [];
  for (let row = 0; row < 3; row += 1) for (const north of [-0.3, 0, 0.3]) ours.push(kit.stand("Aland", row, 0, { east: 0.35, north, mode: "conquer" }));
  kit.order({ owner: "Aland", kind: "move", units: ours.map((troop) => troop.id), to: kit.place(1, 3, 0.3, 0) });
  const theirs = kit.stand("Borduria", 1, 2, { east: 0.2, mode: "conquer" });
  kit.order({ owner: "Borduria", kind: "move", units: [theirs.id], to: kit.place(1, 1, 0, 0) });
  return kit;
};
// Who holds every place of a net over the map, a fiftieth of a degree apart, and each region's own places, as the
// ground measures them: by each place's index, a day's taking holding exactly the places it was laid down holding, those
// its outline does not take in among them (its `odd`: ground.js holderOfPlace).
const readingOf = (kit, ground) => {
  const net = [];
  for (let lat = 50.52; lat < 52; lat += 0.02) for (let lng = 20.01; lng < 22; lng += 0.02) net.push(ground.holderAt(lng, lat));
  const places = [];
  for (let region = 0; region < kit.atlas.regions.length; region += 1) {
    const names = ground.has(region) ? ground.namesOf(region) : null;
    const at = samplesOf(kit.atlas, region);
    for (let index = 0; index < at.length; index += 2) places.push(names ? names[index / 2] : ground.holderAt(at[index], at[index + 1], region));
  }
  return { net, places };
};
// The same ground read again from what a world keeps of it, with nothing measured kept (a fresh ground).
const readAgain = (kit, run, holder = (region) => run.holders.holder(region), written = run.ground.write()) => createGround(kit.atlas, { holder }, JSON.parse(JSON.stringify({ clock: written.clock, claims: written.claims, bases: written.bases })));
// Who holds each of every region's places as a fresh ground measures them (ground.js measure, by holderOfPlace).
const namesAll = (kit, ground) => kit.atlas.regions.map((_, region) => (ground.has(region) ? ground.namesOf(region).join("|") : ""));
const share = (one, other) => one.filter((name, at) => name !== other[at]).length / one.length;

test("each evening a region's strokes are laid down as what they came to, a row a holder, and none of the run's is folded away", () => {
  const kit = front();
  const run = kit.begin();
  const evenings = [];
  const layDown = run.ground.layDown;
  run.ground.layDown = () => {
    const before = readingOf(kit, run.ground);
    const strokes = run.ground.write();
    layDown();
    evenings.push({ before, after: readingOf(kit, run.ground), strokes, laid: run.ground.write() });
  };
  for (let day = 0; day < DAYS; day += 1) run.step();
  assert.equal(evenings.length, DAYS);
  let holdersPainting = 0;
  evenings.forEach(({ before, after, strokes, laid }, day) => {
    const today = laid.clock;
    for (const [id, rows] of Object.entries(laid.claims)) {
      // Nothing of the day is left as a stroke, nothing is folded into a part, and each holder's day is one row.
      assert.ok(rows.every((row) => row[1] === "day" || row[1] === "fill" || row[1] === "part" || row[6] < today), `${id}: no stroke of the day is left`);
      assert.ok(!rows.some((row) => row[1] === "part"), `${id}: nothing folded`);
      const todays = rows.filter((row) => row[1] === "day" && row[2] === today).map((row) => row[0]);
      assert.equal(new Set(todays).size, todays.length, `${id}: a row a holder of the day`);
      holdersPainting = Math.max(holdersPainting, todays.length);
      // Every day before is there still, a day's taking of each day it was taken on.
      const strokeDays = new Set((strokes.claims[id] ?? []).filter((row) => row[1] !== "day").map((row) => (row[1] === "fill" ? row[2] : row[6])));
      for (const one of strokeDays) assert.ok(rows.some((row) => row[1] === "day" && row[2] === one) || one < today, `${id}: day ${one} kept`);
    }
    // Who holds each of every region's places is just as it was, and so is nearly every place between them (a
    // day's outline is traced to its edge, to within metres).
    assert.deepEqual(after.places, before.places, `day ${day}: every region's places held as they were`);
    assert.ok(share(after.net, before.net) <= 0.002, `day ${day}: ${(share(after.net, before.net) * 100).toFixed(3)}% of the net otherwise`);
  });
  assert.ok(holdersPainting >= 1);
  // Days of the run: each kept, by the day it was laid on, in the regions taken every day.
  const last = evenings.at(-1).laid;
  // (Where a region was handed over whole in the run, what it held went with the day it went: `gone`.)
  const letGo = Object.values(run.ground.gone()).flat().flatMap((entry) => entry[2]).map(([, row]) => row);
  const days = new Set([...Object.values(last.claims).flat(), ...letGo].filter((row) => row[1] === "day").map((row) => row[2]));
  assert.ok(days.size >= DAYS - 1, `the run's days kept: ${[...days].join(", ")}`);
  // As a world keeps it, read again from nothing, the same ground at every place measured.
  const again = readAgain(kit, run);
  assert.deepEqual(namesAll(kit, again), namesAll(kit, run.ground));
});

// A troop type that takes a strip of ground a few hundred metres broad (troopTypes.js `ground`) lays bands narrower
// than the usual net a day's taking is traced over: laid across the net's steps, most of such a band fell between its
// points and was lost the evening it was laid down.
test("a band narrower than the net is laid down whole, along its way and across its breadth", () => {
  for (const km of [0.1, 0.2, 0.45]) {
    const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: [war("Aland", "Borduria")], era: 2 });
    const [lng, lat] = kit.place(0, 1);
    const region = kit.region(0, 1);
    const run = kit.begin({ players: ["Aland", "Borduria"] });
    const from = [lng - 0.27, lat + 0.013];
    const to = [lng + 0.27, lat + 0.2137];
    run.ground.claim("Aland", from, to, km, [region]);
    // Along its way, and to each side of it a little more than half its breadth, across it.
    const { kx, ky } = kit.atlas.regions[region];
    const ex = (to[0] - from[0]) * kx;
    const ey = (to[1] - from[1]) * ky;
    const length = Math.sqrt(ex * ex + ey * ey);
    const probe = () => {
      const held = [];
      for (let at = 1; at < 40; at += 1) {
        for (const aside of [0, 0.6, -0.6]) {
          const lngAt = from[0] + ((to[0] - from[0]) * at) / 40 + ((-ey / length) * aside * km) / kx;
          const latAt = from[1] + ((to[1] - from[1]) * at) / 40 + ((ex / length) * aside * km) / ky;
          held.push(run.ground.holderAt(lngAt, latAt, region));
        }
      }
      return held;
    };
    assert.ok(probe().every((name) => name === "Aland"), `${km} km: the band itself`);
    run.ground.layDown();
    const after = probe();
    assert.ok(after.filter((name) => name === "Aland").length >= after.length - 2, `${km} km: ${after.filter((name) => name === "Aland").length} of ${after.length} laid down`);
  }
});

// A region drawn across the date line (its shape from 179.5 to 180.5 east) has places kept on both sides of the line,
// some at 179.x and some at -179.x: traced from both, its ground was traced twice over, once in each turn of the
// world, and read as holding nothing between its places, and was lost the evening it was laid down.
test("ground taken across the date line is laid down in the region's own turn of the world, and held on both sides of the line", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 1, west: 178.5, north: 60, wars: [war("Aland", "Borduria")], era: 2 });
  const region = kit.region(0, 1);
  const run = kit.begin({ players: ["Aland", "Borduria"] });
  const lat = 59.5;
  run.ground.claim("Aland", [179.6, lat], [180.4, lat], 8, [region]);
  const probe = () => [179.7, 179.9, 180.1, -179.9, -179.7, -179.6].map((lng) => run.ground.holderAt(lng, lat));
  assert.ok(probe().every((name) => name === "Aland"));
  const shares = Object.fromEntries([...run.ground.sharesOf(region).values()].map((entry) => [entry.owner, entry.share]));
  run.ground.layDown();
  assert.deepEqual(probe(), probe().map(() => "Aland"), "held on both sides of the line once laid down");
  assert.deepEqual(Object.fromEntries([...run.ground.sharesOf(region).values()].map((entry) => [entry.owner, entry.share])), shares);
  // One outline, in one turn of the world, about the region's own middle.
  const [row] = run.ground.write().claims[kit.id(0, 1)];
  const read = createGround(kit.atlas, { holder: (at) => (at === region ? "Borduria" : "Aland") }, { clock: 1, claims: { [kit.id(0, 1)]: [row] } });
  assert.equal(row[1], "day");
  assert.ok([179.7, 180.1, -179.7].every((lng) => read.holderAt(lng, lat) === "Aland"), "and so when read again");
  assert.equal(read.holderAt(179.4, lat), "Aland", "the region to the west is Aland's own");
  assert.equal(read.holderAt(-179.4, lat), "", "the sea beyond");
});

test("a region past the most kept lays its strokes down at once, and lays down the ground it was handed as what it came to", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const region = kit.region(0, 1);
  const [lng, lat] = kit.place(0, 1);
  // Handed so many strokes of the days before that one more is past the most kept.
  const handed = [];
  for (let at = 0; at < CLAIMS_PER_REGION_MOST; at += 1) {
    const x = lng - 0.4 + (at % 60) * 0.004;
    const y = lat - 0.3 + Math.floor(at / 60) * 0.004;
    handed.push(["Aland", x, y, x + 0.003, y, 0.4, 3]);
  }
  kit.forces = normalizeForces({ ...kit.forces, clock: 5, claims: { [kit.id(0, 1)]: handed }, bases: { [kit.id(0, 1)]: "Borduria" } });
  const run = kit.begin();
  const before = readingOf(kit, run.ground);
  run.ground.claim("Aland", [lng + 0.2, lat + 0.2], [lng + 0.3, lat + 0.2], 3, [region]);
  const rows = run.ground.write().claims[kit.id(0, 1)];
  assert.ok(rows.length < 10, `a few rows: ${rows.length}`);
  // The stroke of the day laid down as a day's taking, and the ground handed as one too, dated as the newest of it:
  // there from the run's first morning, and nothing folded into a part (a region still fought over is not settled).
  assert.ok(rows.some((row) => row[1] === "day" && row[2] === 5));
  assert.ok(rows.some((row) => row[1] === "day" && row[2] === 3));
  assert.ok(rows.every((row) => row[1] === "day"));
  assert.equal(run.ground.settled(region), false);
  // Nothing of the run was let go: the ground handed stands for every day of it.
  assert.equal(run.ground.gone()[kit.id(0, 1)], undefined);
  // The region's places are held as before but the new stroke's, and so is the ground between them.
  const after = readingOf(kit, run.ground);
  const changed = before.places.filter((name, at) => name !== after.places[at]).length;
  assert.ok(changed <= 3, `only the new stroke's places change: ${changed}`);
  assert.ok(share(after.net, before.net) <= 0.01, `the net: ${(share(after.net, before.net) * 100).toFixed(3)}%`);
  assert.equal(run.ground.holderAt(lng + 0.25, lat + 0.2, region), "Aland");
});

// Past the most kept with rows of the run's own (not strokes, nor what it was handed), a region was laid down again at
// every band laid on it, a trace a band, and never came under the most.
test("a region past the most kept with rows of the run lays its oldest days down together, once, and not a band at a time", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const region = kit.region(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const rows = [];
  for (let at = 0; at <= CLAIMS_PER_REGION_MOST; at += 1) {
    const x = lng - 0.4 + (at % 60) * 0.004;
    const y = lat - 0.3 + Math.floor(at / 60) * 0.004;
    rows.push(["Aland", x, y, x + 0.003, y, 0.4, 0]);
  }
  const ground = createGround(kit.atlas, { holder: (at) => (at === region ? "Borduria" : "Aland") }, { clock: 0, claims: { [kit.id(0, 1)]: rows }, daily: true });
  const before = readingOf(kit, ground);
  ground.claim("Aland", [lng + 0.2, lat + 0.2], [lng + 0.3, lat + 0.2], 3, [region]);
  const once = ground.write().claims[kit.id(0, 1)];
  assert.ok(once.length <= CLAIMS_PER_REGION_MOST / 2 + 1, `laid down to half the most: ${once.length}`);
  // More bands the same day are strokes, laid down that evening: not each by itself.
  for (let at = 0; at < 40; at += 1) ground.claim("Aland", [lng + 0.2, lat - 0.2 + at * 0.005], [lng + 0.3, lat - 0.2 + at * 0.005], 1, [region]);
  const after = ground.write().claims[kit.id(0, 1)];
  assert.equal(after.length, once.length + 40);
  assert.equal(after.filter((row) => row[1] !== "day").length, once.filter((row) => row[1] !== "day").length + 40);
  // Its places are held as they were, but the new strokes'.
  const now = readingOf(kit, ground);
  const changed = before.places.filter((name, at) => name !== now.places[at]).length;
  assert.ok(changed <= 8, `${changed}`);
  assert.equal(ground.holderAt(lng - 0.3, lat - 0.25, region), "Aland");
  assert.equal(ground.holderAt(lng + 0.25, lat + 0.2, region), "Aland");
});

// What a war's run keeps of the ground is kept within a room that grows with its days (constants.js GROUND_ROOM_*):
// past it, the oldest days of the run in the regions that keep the most are laid down together as what they came to.
// Nothing taken is forgotten, and nothing written is cut short: a world's limits (state.js) let go the newest of a
// long war's ground and whole regions after it.
test("past the room a run keeps, its oldest days are laid down together: the ground is kept, and what is kept stays small", () => {
  const kit = front();
  const LONG = 16;
  const numbers = (claims) => JSON.stringify(Object.values(claims)).match(/-?\d+(\.\d+)?/g)?.length ?? 0;
  const roomy = kit.run(LONG);
  const room = { least: 150, perDay: 10, most: 300 };
  const run = kit.begin({ room });
  // Each evening the ground is just as it was before it was laid down and kept within its room.
  const layDown = run.ground.layDown;
  let evenings = 0;
  run.ground.layDown = () => {
    const before = readingOf(kit, run.ground);
    layDown();
    const after = readingOf(kit, run.ground);
    assert.deepEqual(after.places, before.places, `evening ${evenings}: every region's places held as they were`);
    assert.ok(share(after.net, before.net) <= 0.004, `evening ${evenings}: ${(share(after.net, before.net) * 100).toFixed(3)}% of the net otherwise`);
    evenings += 1;
  };
  for (let day = 0; day < LONG; day += 1) run.step();
  const kept = run.result().forces;
  assert.ok(numbers(roomy.forces.claims) > 2 * room.most, `a run with all the room it wants keeps ${numbers(roomy.forces.claims)} numbers`);
  // (Within its room, or as near it as laying days together comes: where every region keeps one day of the run, there
  // is nothing more to lay together. How many numbers one day's outline takes is the way the war went.)
  const oneDayEach = Object.values(kept.claims).every((rows) => rows.filter((row) => row[1] === "day").length <= 1);
  assert.ok(numbers(kept.claims) <= 1.25 * room.most || (oneDayEach && numbers(kept.claims) < numbers(roomy.forces.claims) / 2), `this one ${numbers(kept.claims)}`);
  // What it let go of the regions taken whole, kept as their days laid together.
  assert.ok(numbers(kept.gone) < numbers(roomy.forces.gone) / 2, `let go: ${numbers(kept.gone)} against ${numbers(roomy.forces.gone)}`);
  assert.deepEqual(normalizeForces(JSON.parse(JSON.stringify(kept))).gone, kept.gone);
  // Its last days are there as they were laid, the oldest laid together.
  const days = new Set(Object.values(kept.claims).flat().filter((row) => row[1] === "day").map((row) => row[2]));
  assert.ok(days.has(kept.clock - 1), `the last day kept: ${[...days].join(", ")}`);
  // Read back as a world keeps it, the same ground at every place measured.
  const again = readAgain(kit, run);
  assert.deepEqual(namesAll(kit, again), namesAll(kit, run.ground));
  assert.deepEqual(normalizeForces(JSON.parse(JSON.stringify(kept))).claims, kept.claims);
});

test("what a region keeps does not grow from run to run: the rows it was handed are laid down as the next run lays it down", () => {
  // (Squares a degree across, fought over for longer.)
  const kit = front(1);
  const LONG = 28;
  const first = kit.run(LONG);
  const rowsOf = (forces) => Object.fromEntries(Object.entries(forces.claims).map(([id, rows]) => [id, rows.length]));
  const before = rowsOf(first.forces);
  // The world as the turn leaves it, and the next turn's run from it, the war going on.
  kit.forces = normalizeForces(JSON.parse(JSON.stringify(first.forces)));
  const second = kit.run(LONG);
  const after = rowsOf(second.forces);
  for (const [id, count] of Object.entries(after)) {
    // (Of what it was handed, a row or two a holder; and a row a holder a day of this run.)
    assert.ok(count <= 3 + 2 * LONG, `${id}: ${count} rows (${before[id] ?? 0} handed)`);
  }
  assert.ok(Math.max(...Object.values(before)) > 12, `the first run left more rows than are kept as they are: ${JSON.stringify(before)}`);
  // (About a run's worth, not two, in the regions the first run left rows in: the war goes on, faster than it did at
  // the old figures, into ground the first run had not reached, whose rows are this run's alone. constants.js GIVE_*)
  const rowsIn = (rows) => Object.entries(rows).reduce((sum, [id, count]) => sum + (id in before ? count : 0), 0);
  assert.ok(rowsIn(after) < 1.6 * rowsIn(before), `about a run's worth, not two: ${rowsIn(after)} rows against ${rowsIn(before)}`);
});

test("strokes laid down are still known to have been laid, by whom and on what day, whatever they hold now", () => {
  // (A formation standing where it stood lays its ground again only where the enemy has laid strokes near it since it
  // last laid its own: taking.js claimGround. Laid down, an enemy's strokes painted over by ours hold nothing.)
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const region = kit.region(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const run = kit.begin();
  const day = run.ground.clock();
  // (Laid over Aland's, then painted over by two more of Aland's, neither of which it lies wholly under: so it is
  // kept as a stroke until the day is laid down.)
  run.ground.claim("Aland", [lng - 0.3, lat], [lng, lat], 8, [region]);
  run.ground.claim("Borduria", [lng - 0.2, lat], [lng + 0.2, lat], 2, [region]);
  run.ground.claim("Aland", [lng - 0.3, lat], [lng, lat], 8, [region]);
  run.ground.claim("Aland", [lng, lat], [lng + 0.3, lat], 8, [region]);
  run.ground.layDown();
  const rows = run.ground.write().claims[kit.id(0, 1)];
  assert.deepEqual(rows.map((row) => row[0]), ["Aland"], "Borduria holds nothing of what it laid");
  run.ground.tick();
  const borduria = (name) => name === "Borduria";
  assert.equal(run.ground.laidSince(region, day, borduria), true, "but it laid strokes that day");
  assert.equal(run.ground.laidSince(region, day + 1, borduria), false, "and none since");
  assert.equal(run.ground.laidSince(region, day, (name) => name === "Aland"), true);
  // Let go, its ground and who laid it go together.
  run.ground.drop(region);
  assert.equal(run.ground.laidSince(region, day, borduria), false);
});

test("every evening of the run is in what the world keeps of it, just as the ground stood, and a region taken whole is drawn from what was let go", () => {
  const kit = front();
  const run = kit.begin({ recordTracks: true });
  const evenings = [];
  for (let day = 0; day < DAYS; day += 1) {
    run.step();
    evenings.push({ reading: readingOf(kit, run.ground), holders: kit.atlas.regions.map((_, region) => run.holders.holder(region)) });
  }
  const forces = normalizeForces(JSON.parse(JSON.stringify(run.result().forces)));
  assert.equal(forces.tracks.n, DAYS);
  assert.ok(forces.gone && typeof forces.gone === "object", "the run keeps what it let go");
  assert.ok(Object.keys(forces.gone).length > 0, "a region was let go in the run: it is drawn from what went");
  for (let day = 1; day <= DAYS; day += 1) {
    const options = { clock: forces.clock, tracks: forces.tracks, day, gone: forces.gone };
    const claims = claimsAsOf(forces.claims, options);
    const then = basesAsOf(forces.gone, options);
    const holder = (region) => then.get(kit.atlas.regions[region].id) ?? evenings[day - 1].holders[region];
    const ground = createGround(kit.atlas, { holder }, { clock: forces.clock, claims });
    const drawn = readingOf(kit, ground);
    // (A region handed over whole is its new holder's in the records from its evening: drawn so by the map.)
    assert.deepEqual(drawn.places, evenings[day - 1].reading.places, `evening ${day}: every region's places`);
    assert.deepEqual(drawn.net, evenings[day - 1].reading.net, `evening ${day}: every place of the net`);
  }
});

test("a day's taking is played over its own day as the troops passed it, and a world written before is played as it was", () => {
  const kit = front();
  const run = kit.begin({ recordTracks: true });
  for (let day = 0; day < DAYS; day += 1) run.step();
  const forces = normalizeForces(JSON.parse(JSON.stringify(run.result().forces)));
  const formations = forces.formations;
  const taking = takingOf({ claims: forces.claims, gone: forces.gone, clock: forces.clock, tracks: forces.tracks, formations, era: 2 });
  const entries = [...taking.regions.values()].flat();
  const days = entries.filter((entry) => entry.reveal);
  assert.ok(days.length >= DAYS, `a day's taking a day at least: ${days.length}`);
  for (const entry of days) {
    // Played over its own day, from its morning to its evening: never from the run's first morning.
    assert.equal(entry.reveal.begins, entry.r);
    assert.equal(entry.reveal.until, entry.r + 1);
    const ring = entry.shape[0][0];
    for (const [lng, lat] of ring.slice(0, 12)) {
      const at = entry.reveal.timeAt(lng, lat);
      assert.ok(at >= entry.r && at <= entry.r + 1, `passed within its day: ${at} on day ${entry.r}`);
    }
    // At a moment of its day it is drawn as far as the troops had passed it; once its day is over, whole.
    assert.equal(shownOf(entry, entry.r + 0.5).revealAt, entry.r + 0.5);
    assert.equal(shownOf(entry, entry.r + 1), entry);
    assert.equal(shownOf(entry, entry.r - 0.01), null);
  }
  // Some of a day's taking is passed by its troops in the day, not all at its evening.
  const early = days.some((entry) => entry.shape[0][0].some(([lng, lat]) => entry.reveal.timeAt(lng, lat) < entry.r + 0.9));
  assert.ok(early, "the ground grows with the troops through the day");
  // The same rows from a world written before the engine kept its days (no `gone`): a day's taking is still its own
  // day's, and nothing is played from the run's first morning but what the engine folded.
  const before = takingOf({ claims: forces.claims, gone: null, clock: forces.clock, tracks: forces.tracks, formations, era: 2 });
  assert.ok([...before.regions.values()].flat().filter((entry) => entry.reveal).every((entry) => entry.reveal.begins === entry.r));
});

test("what a run keeps is small: a row or two a region a day, fewer characters than one day's strokes, and the same on every machine", () => {
  const kit = front();
  const one = kit.begin({ recordTracks: true });
  const strokes = [];
  const layDown = one.ground.layDown;
  one.ground.layDown = () => {
    strokes.push(JSON.stringify(Object.values(one.ground.write().claims).flat().filter((row) => row[1] !== "day")).length);
    layDown();
  };
  for (let day = 0; day < DAYS; day += 1) one.step();
  const kept = one.result().forces;
  const rows = Object.values(kept.claims).map((list) => list.length);
  for (const count of rows) assert.ok(count <= 3 * DAYS, `a row or two a region a day: ${count}`);
  const days = Object.values(kept.claims).flat().filter((row) => row[1] === "day");
  const perDay = JSON.stringify(days).length / DAYS;
  assert.ok(perDay < Math.max(...strokes), `a day kept in ${Math.round(perDay)} characters, its strokes ${Math.max(...strokes)}`);
  // Run again from the same world: the same rows, the same record of what went.
  const other = kit.begin({ recordTracks: true });
  for (let day = 0; day < DAYS; day += 1) other.step();
  const again = other.result().forces;
  assert.equal(JSON.stringify(again.claims), JSON.stringify(kept.claims));
  assert.equal(JSON.stringify(again.gone), JSON.stringify(kept.gone));
});

test("laid down or not, the run measures the same ground at every place it measures, and its troops go the same", () => {
  const kit = front();
  const laid = kit.begin();
  const kept = kit.begin();
  // (Its strokes left as they were laid: nothing laid down, nothing folded, a small war's month far below the most.)
  kept.ground.layDown = () => {};
  for (let day = 0; day < DAYS; day += 1) {
    laid.step();
    kept.step();
    assert.deepEqual(namesAll(kit, laid.ground), namesAll(kit, kept.ground), `day ${day}: every region's places`);
    const one = readingOf(kit, laid.ground);
    const other = readingOf(kit, kept.ground);
    assert.ok(share(one.net, other.net) <= 0.002, `day ${day}: ${(share(one.net, other.net) * 100).toFixed(3)}% of the net otherwise`);
    // (To a millionth of a degree: the ways of a day kept a place a square of them, and carts' ways are summed over
    // fewer places.)
    const where = (run) => run.troops.map((troop) => [troop.id, Math.round(troop.lng * 1e6), Math.round(troop.lat * 1e6), Math.round(troop.strength * 1e6)]);
    assert.deepEqual(where(laid), where(kept), `day ${day}: the troops`);
  }
});
