// Run: node --test src/Game/Map/forcesTaking.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createTrackRecorder, writeTracks } from "../../runtime/forces/tracks.js";
import { counterPlace, waysOf } from "./forcesMarchReplay.js";
import { endPlaying, frameOf, groundDayOf, noteGameOpened, noteShown, onGroundDay, playingOf, steer } from "./forcesPlay.js";
import { claimsAsOf, pocketsDue } from "./forcesReveal.js";
import { ACROSS_WINDOW, MIN_WINDOW, ringOf, shownOf, takingDue, takingOf } from "./forcesTaking.js";

// A run of eight days from 1 June 1941, the engine's clock at 100 as it began and 108 as it ended: f1 and f2, of
// Aland, march east side by side a quarter of a degree a day, f1 along 50 degrees north and f2 along 50.3.
const DAYS = 8;
const CLOCK = 108;
const START = CLOCK - DAYS;
const tracksOf = () => {
  const recorder = createTrackRecorder();
  const f1 = { id: "f1", lng: 0, lat: 50, fromLng: 0, fromLat: 50 };
  const f2 = { id: "f2", lng: 0, lat: 50.3, fromLng: 0, fromLat: 50.3 };
  for (let day = 0; day < DAYS; day += 1) {
    f1.lng = (day + 1) * 0.25;
    f2.lng = (day + 1) * 0.25;
    recorder.day({ day, troops: [f1, f2] });
  }
  return writeTracks(recorder, { days: DAYS, from: "1941-06-01" });
};
const formations = [{ id: "f1", owner: "Aland" }, { id: "f2", owner: "Aland" }];
const close = (one, other, within = 1e-6) => Math.abs(one - other) <= within;

test("a band of the day under way is drawn from its start to where its formation's counter is at that moment", () => {
  const tracks = tracksOf();
  const way = waysOf(tracks).get("f1");
  const [ax, ay] = counterPlace(way, 3);
  const [bx, by] = counterPlace(way, 4);
  const [mx, my] = counterPlace(way, 3.5);
  const claims = {
    r1: [
      // f1's day 3, laid as one band along its way...
      ["Aland", ax, ay, bx, by, 8, START + 3],
      // ...and as one of its parts lays it: abreast of it, in two pieces one after the other.
      ["Aland", ax, ay + 0.05, mx, my + 0.05, 6, START + 3],
      ["Aland", mx, my + 0.05, bx, by + 0.05, 6, START + 3],
    ],
  };
  const { regions } = takingOf({ claims, clock: CLOCK, tracks, formations });
  const [whole, first, second] = regions.get("r1");
  assert.equal(whole.r, 3, "laid on the run's fourth day");
  assert.ok(whole.cut, "taken for the formation whose way it lies along");

  assert.equal(shownOf(whole, 3), null, "nothing of it before its day begins");
  for (const moment of [3.1, 3.4, 3.77]) {
    const counter = counterPlace(way, moment);
    const shown = shownOf(whole, moment);
    assert.ok(close(shown.bx, counter[0]) && close(shown.by, counter[1]), `at ${moment} it ends at the counter: ${shown.bx} against ${counter[0]}`);
    assert.equal(shown.ax, ax, "and begins where it began");
  }
  assert.equal(shownOf(whole, 4), whole, "whole once its day is over");
  assert.equal(shownOf(whole, 6.5), whole);

  // The pieces of a part: each from the moment the counter reaches its start, as far as the counter.
  assert.equal(shownOf(second, 3.25), null, "the second piece is not begun while the counter is on the first");
  const early = shownOf(first, 3.25);
  assert.ok(close(early.bx, counterPlace(way, 3.25)[0]), "the first ends square across from the counter");
  const late = counterPlace(way, 3.8);
  assert.ok(close(shownOf(first, 3.8).bx, mx), "the first is whole once the counter has passed its end");
  assert.ok(close(shownOf(second, 3.8).bx, late[0]), "and the second ends square across from it");

  // Drawn as a ring with its round end at the counter.
  const ring = ringOf(shownOf(whole, 3.4), 71.6, 111.32).ring;
  const east = Math.max(...ring.map(([lng]) => lng));
  assert.ok(close(east, counterPlace(way, 3.4)[0] + 8 / 71.6, 1e-6), "its round end reaches its breadth past the counter");
});

test("the ground a line swept between two neighbours is drawn up to where they are", () => {
  const tracks = tracksOf();
  const ways = waysOf(tracks);
  const one = ways.get("f1");
  const other = ways.get("f2");
  const corners = [counterPlace(one, 3), counterPlace(other, 3), counterPlace(other, 4), counterPlace(one, 4)];
  const row = ["Aland", ...corners[0], ...corners[1], 4, START + 3, ...corners[2], ...corners[3]];
  const [entry] = takingOf({ claims: { r1: [row] }, clock: CLOCK, tracks, formations }).regions.get("r1");
  assert.equal(entry.corners.length, 4);
  const shown = shownOf(entry, 3.5);
  const reached = [counterPlace(one, 3.5), counterPlace(other, 3.5)];
  assert.ok(shown.corners.every(([lng]) => lng <= reached[0][0] + 1e-9), "nothing of it ahead of the line where it now stands");
  for (const [lng, lat] of reached) {
    assert.ok(shown.corners.some((corner) => close(corner[0], lng) && close(corner[1], lat, 1e-3)), `the line between the two counters is its edge: ${lng}, ${lat}`);
  }
  assert.ok(ringOf(shown, 71.6, 111.32).ring.length > 4);
  assert.equal(shownOf(entry, 4), entry);
  assert.equal(shownOf(entry, 2.9), null);
});

test("a band no formation's way lies along grows from its start with the day; a part nobody's troops came near is there from the run's first morning", () => {
  const tracks = tracksOf();
  const claims = {
    r1: [
      ["Borduria", 5, 40, 6, 40, 8, START + 2],
      ["Borduria", "part", START + 2, [[[[5, 40], [6, 40], [6, 41], [5, 40]]]]],
      ["Borduria", "fill", START + 2, ["Aland"], [5, 40]],
    ],
  };
  const entries = takingOf({ claims, clock: CLOCK, tracks, formations }).regions.get("r1");
  assert.deepEqual(entries.map((entry) => entry.kind), ["band", "part"], "a fill closes in on its own (forcesFilling.js), not here");
  const [band, part] = entries;
  assert.equal(band.cut, null);
  assert.ok(close(shownOf(band, 2.5).bx, 5.5));
  // (Borduria has no formation that went anywhere in the run: what its part holds, it held before it.)
  assert.equal(part.reveal.timeAt(5.5, 40.3), -Infinity);
  for (const moment of [0, 1.2, 2.5]) {
    const shown = shownOf(part, moment);
    assert.equal(shown.revealAt, moment, `under way at ${moment}, every place of it passed already`);
    const drawn = ringOf(shown, 1, 1);
    assert.equal(drawn.polygons, part.shape);
    assert.equal(drawn.at, moment);
    assert.ok(drawn.reveal.timeAt(5.2, 40.1) <= moment);
  }
  assert.equal(shownOf(part, 3), part, "whole once its day is over");
  assert.deepEqual(ringOf(part, 1, 1), { polygons: part.shape });
});

// A run of `days` days of Aland's formations, each going east along its own parallel: { id: [lat, [lng each evening,
// from the first morning]] }.
const runOf = (ways, days) => {
  const recorder = createTrackRecorder();
  const troops = Object.entries(ways).map(([id, [lat, lngs]]) => ({ id, lng: lngs[0], lat, fromLng: lngs[0], fromLat: lat, lngs }));
  for (let day = 0; day < days; day += 1) {
    for (const troop of troops) troop.lng = troop.lngs[day + 1];
    recorder.day({ day, troops });
  }
  return writeTracks(recorder, { days, from: "1941-06-01" });
};

test("a stroke of the line between two neighbours grows with both counters, the faster and the slower", () => {
  // f1 along 50 degrees goes a quarter of a degree a day; f2 along 50.4 half a degree.
  const lngs = (perDay) => Array.from({ length: DAYS + 1 }, (_, day) => day * perDay);
  const tracks = runOf({ f1: [50, lngs(0.25)], f2: [50.4, lngs(0.5)] }, DAYS);
  const ways = waysOf(tracks);
  const one = ways.get("f1");
  const other = ways.get("f2");
  // A stroke of the line half way between them, laid on day 3 from the line's front that morning to its front that
  // evening (taking.js sweepLines): from half way between where the two began the day to half way between where
  // they ended it.
  const middle = (moment) => {
    const [ax, ay] = counterPlace(one, moment);
    const [bx, by] = counterPlace(other, moment);
    return [(ax + bx) / 2, (ay + by) / 2];
  };
  const [sx, sy] = middle(3);
  const [ex, ey] = middle(4);
  const [entry] = takingOf({ claims: { r1: [["Aland", sx, sy, ex, ey, 5, START + 3]] }, clock: CLOCK, tracks, formations }).regions.get("r1");
  assert.equal(entry.cut.kind, "line", "the line's: it lies between the two, farther from each than its breadth");
  assert.equal(entry.reach.across, false);
  assert.equal(shownOf(entry, 3), null);
  let before = -Infinity;
  for (const moment of [3.1, 3.25, 3.5, 3.75, 3.9]) {
    const shown = shownOf(entry, moment);
    const [mx] = middle(moment);
    assert.ok(close(shown.ax, sx) && close(shown.ay, sy), "it begins where the line was that morning");
    assert.ok(close(shown.bx, mx, 1e-4), `at ${moment} it ends on the line between the two counters: ${shown.bx} against ${mx}`);
    assert.ok(shown.bx > before, "and goes on with them");
    before = shown.bx;
  }
  // (Where the nearer of them alone had been asked, it would have gone at f1's pace, behind the line.)
  assert.ok(shownOf(entry, 3.5).bx > counterPlace(one, 3.5)[0] + 0.01, "ahead of the slower counter's way across");
  assert.equal(shownOf(entry, 4), entry, "whole once its day is over");
});

test("a neck across a gap grows from both its ends towards its middle as the troops come level with it", () => {
  const tracks = tracksOf();
  const way = waysOf(tracks).get("f1");
  // f1's day 5 goes from 1.25 to 1.5 degrees east along 50 north. A neck laid that day across its way, from its edge
  // south over a gap of the enemy's to more of Aland's ground, three quarters of the way along (on the side away from
  // f2: no line's).
  const at = 1.25 + 0.75 * 0.25;
  const [entry] = takingOf({ claims: { r1: [["Aland", at, 49.97, at, 49.83, 4, START + 5]] }, clock: CLOCK, tracks, formations }).regions.get("r1");
  assert.equal(entry.cut.kind, "one");
  assert.equal(entry.reach.across, true);
  assert.ok(close(entry.reach.a, 0.75) && close(entry.reach.b, 0.75), "both its ends come level with the counter three quarters into the day");
  const level = 0.75;
  assert.equal(shownOf(entry, 5 + level - ACROSS_WINDOW - 0.01), null, "nothing of it before its stretch of the day");
  let last = 0;
  for (const share of [0.5, 0.6, 0.7]) {
    const shown = shownOf(entry, 5 + share);
    const grown = (share - (level - ACROSS_WINDOW)) / ACROSS_WINDOW;
    assert.ok(close(shown.halves, grown / 2), `at ${share} of the day each end has come ${grown / 2} of the way`);
    assert.ok(shown.halves > last);
    last = shown.halves;
    const { rings } = ringOf(shown, 71.6, 111.32);
    assert.equal(rings.length, 2, "two drops, one from each end");
    const reach = (ring) => [Math.min(...ring.map(([, lat]) => lat)), Math.max(...ring.map(([, lat]) => lat))];
    const [, north] = reach(rings[0]);
    const [south] = reach(rings[1]);
    assert.ok(close(north, 49.97 + 4 / 111.32, 1e-6) && close(south, 49.83 - 4 / 111.32, 1e-6), "each from its own end");
    assert.ok(reach(rings[1])[1] < reach(rings[0])[0] + 2 * 4 / 111.32, "and they have not met");
  }
  assert.equal(shownOf(entry, 5 + level), entry, "whole as the counter comes level with it");
  assert.ok(counterPlace(way, 5 + level)[0] > at - 1e-9);
});

test("a band whose far end lies ahead of where the counter ends the day grows until the day ends, and a short one or one behind the counter grows too", () => {
  const tracks = tracksOf();
  const way = waysOf(tracks).get("f1");
  const [ax, ay] = counterPlace(way, 6);
  const [ex] = counterPlace(way, 7);
  const claims = {
    r1: [
      // A part's way ending its day a little ahead of the counter (taking.js PART_LEAD).
      ["Aland", ax, ay + 0.02, ex + 0.05, ay + 0.02, 4, START + 6],
      // One laid behind where the counter began the day, and one a kilometre long.
      ["Aland", ax - 0.2, ay, ax - 0.1, ay, 4, START + 6],
      ["Aland", ax + 0.1, ay, ax + 0.1 + 1 / 71.6, ay, 4, START + 6],
    ],
  };
  const [ahead, behind, short] = takingOf({ claims, clock: CLOCK, tracks, formations }).regions.get("r1");
  assert.equal(ahead.reach.b, 1, "its far end is reached as the day ends");
  const ends = [0.3, 0.6, 0.9, 0.99].map((share) => shownOf(ahead, 6 + share).bx);
  for (let at = 1; at < ends.length; at += 1) assert.ok(ends[at] > ends[at - 1]);
  assert.ok(ex + 0.05 - ends[3] < 0.01, `almost whole just before the day ends: ${ends[3]}`);
  assert.equal(shownOf(behind, 6), null);
  assert.ok(shownOf(behind, 6 + MIN_WINDOW / 2).bx < behind.bx, "behind the counter: grown over the start of the day, not there at once");
  assert.equal(shownOf(behind, 6 + MIN_WINDOW), behind);
  const middle = shownOf(short, 6 + short.reach.a + MIN_WINDOW / 2);
  assert.ok(middle.bx > short.ax && middle.bx < short.bx, "a short one over MIN_WINDOW of the day");
});

test("a part the engine folded a region's rows into during the run is drawn as the troops passed its places", () => {
  // f1 and f2 of Aland, along 50 and 50.3 north, go a quarter of a degree east a day for eight days. The engine
  // folded the region's rows on day 5 (ground.js fold): every band laid before is gone, and its part holds all
  // Aland took there, as far as 1.5 degrees east, and a strip it held before the run west of 0.
  const tracks = tracksOf();
  const part = [[[[-0.5, 49.95], [1.5, 49.95], [1.5, 50.35], [-0.5, 50.35], [-0.5, 49.95]]]];
  const claims = { r1: [["Aland", "part", START + 5, part], ["Aland", 1.25, 50, 1.5, 50, 6, START + 5]] };
  const entries = takingOf({ claims, clock: CLOCK, tracks, formations, era: 2 }).regions.get("r1");
  const folded = entries.find((entry) => entry.kind === "part");
  assert.deepEqual([folded.reveal.begins, folded.reveal.until], [0, 6], "from the run's first morning to the evening of its day");
  const { timeAt } = folded.reveal;
  for (const lng of [0.25, 0.5, 0.75, 1, 1.25]) assert.ok(close(timeAt(lng, 50), lng / 0.25, 1e-6), `a place of f1's way, when its counter passed it: ${timeAt(lng, 50)}`);
  assert.ok(close(timeAt(0.6, 50.15), 0.6 / 0.25, 1e-6), "a place between the two, when they passed it abreast");
  assert.ok(timeAt(-0.4, 50.1) <= 0, "ground behind where they began: there from the first morning");
  // Ahead of where they were as the fold's day ended (1.5 east): within a brush (15 km in this era), as they came
  // within it; farther, held before the run.
  const ahead = 1.5 + 10 / (Math.cos((50 * Math.PI) / 180) * 111.32);
  const brush = 15 / (Math.cos((50 * Math.PI) / 180) * 111.32);
  assert.ok(close(timeAt(ahead, 50), (ahead - brush) / 0.25, 1e-6), `ten kilometres ahead: ${timeAt(ahead, 50)}`);
  assert.equal(timeAt(1.9, 50), -Infinity, "thirty kilometres ahead: held before the run");
  // A place far from the way of either is no place they passed.
  assert.equal(timeAt(1, 52), -Infinity);
  // Under way from the run's first morning, the band laid after the fold on its own day.
  const due = takingDue(entries, { from: 0, at: 2.5 });
  assert.deepEqual(due.going.map((entry) => entry.kind), ["part"]);
  assert.deepEqual(takingDue(entries, { from: 0, at: 5.5 }).going.map((entry) => entry.kind), ["part", "band"]);
  assert.deepEqual(takingDue(entries, { from: 0, at: 6.5 }).whole.map((entry) => entry.kind), ["part", "band"]);
  assert.deepEqual(takingDue(entries, { from: 6, at: 6.5 }), { whole: [], going: [] }, "in the shapes once they are drawn as of its evening");
  assert.equal(takingDue(entries, { from: 0, at: 0 }).going.length, 1, "standing at the run's first morning, what was held before is drawn");
  assert.equal(shownOf(folded, 2.5).revealAt, 2.5);
  assert.equal(shownOf(folded, 6), folded);
});

test("the land taken follows Troops marching, whatever Ground changing hands says", () => {
  const stored = new Map([["motion_reduce_ground", "1"], ["motion_reduce_troops", "0"]]);
  const before = globalThis.localStorage;
  globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: (key) => stored.delete(key) };
  try {
    noteGameOpened();
    noteShown("before");
    const playing = steer("run", { start: 0, end: DAYS, target: DAYS, stepping: false, now: 0, reduce: false });
    assert.equal(groundDayOf("run"), 0, "the troops march: the ground goes day by day with them");
    stored.set("motion_reduce_troops", "1");
    assert.equal(groundDayOf("run"), DAYS, "the troops jump: the ground with them");
    endPlaying(playing);
  } finally {
    globalThis.localStorage = before;
  }
});

test("only the rows laid since the evening a region's whole shapes were drawn as of are drawn over them", () => {
  const entries = [2, 3, 3, 4, 6].map((r) => ({ r, kind: "band" }));
  const due = takingDue(entries, { from: 3, at: 4.5 });
  assert.deepEqual(due.whole.map((entry) => entry.r), [3, 3], "the days over since, whole");
  assert.deepEqual(due.going.map((entry) => entry.r), [4], "and the day under way");
  assert.deepEqual(takingDue(entries, { from: 3, at: 3 }), { whole: [], going: [] }, "nothing before the day has begun");
  assert.deepEqual(takingDue(entries, { from: 7, at: 8 }), { whole: [], going: [] }, "nothing the shapes hold already");
  assert.deepEqual(takingDue(entries, { from: 0, at: 5 }).whole.map((entry) => entry.r), [2, 3, 3, 4]);
  // Rows laid before the run are in every drawing of it; a region handed over whole is not drawn here.
  const tracks = tracksOf();
  const claims = { r1: [["Aland", 0, 50, 1, 50, 5, START - 3]], r2: [["Aland", 0, 50, 1, 50, 5, START + 1]] };
  assert.deepEqual([...takingOf({ claims, clock: CLOCK, tracks, formations }).regions.keys()], ["r2"]);
  assert.equal(takingOf({ claims, clock: CLOCK, tracks, formations, skip: (id) => id === "r2" }).regions.size, 0);
});

test("the whole shapes go a day at a time with the frames, a fill on its own day; with the ground's motion reduced they go straight to where the clock is going", () => {
  noteGameOpened();
  noteShown("before");
  const tracks = tracksOf();
  const claims = { r1: [["Aland", 0, 50, 1, 50, 5, START + 1], ["Aland", "fill", START + 5, ["Borduria"], [0.5, 50.2]]] };
  const filled = [{ at: "1941-06-06", to: "Aland", from: "Borduria" }];
  const playing = steer("run", { start: 0, end: DAYS, target: DAYS, stepping: false, now: 0, reduce: false });
  let told = 0;
  const unlisten = onGroundDay(() => {
    told += 1;
  });
  assert.equal(groundDayOf("run", true), DAYS, "reduced: as it stands where the clock is going");
  assert.equal(groundDayOf("run", false), 0, "as it stood when the run began");
  // (No map under node: the frames come after the wait for one is let go.)
  const frames = [];
  for (let now = 700000; now <= 700000 + playing.length + 64; now += 16) {
    const reached = frameOf(playing, now);
    const ground = groundDayOf("run", false);
    frames.push({ day: reached.day, ground, fill: Boolean(claimsAsOf(claims, { clock: CLOCK, tracks, day: ground }).r1?.some((row) => row[1] === "fill")), pocket: pocketsDue(filled, { tracks, day: ground }).length > 0 });
    assert.equal(groundDayOf("run", true), DAYS);
  }
  assert.ok(frames.every((frame, at) => frame.ground === Math.floor(frame.day + 1e-9) && (at === 0 || frame.ground >= frames[at - 1].ground)), "the last evening passed, never behind or ahead of the frames");
  assert.ok(told >= DAYS - 1, `told each evening the frames pass: ${told}`);
  const first = frames.findIndex((frame) => frame.fill);
  assert.ok(first > 0 && frames[first].day >= 6 && frames[first - 1].day < 6, "the fill is there once the frames have passed the evening of the day it fell");
  assert.equal(frames.findIndex((frame) => frame.pocket), first, "and it closes in from then (forcesFilling.js)");
  unlisten();
  endPlaying(playingOf("run"));
});

test("the picture of the ground being taken sleeps while nothing moves: a moment held still is painted once", async () => {
  const fs = await import("node:fs");
  const hook = fs.readFileSync(new URL("./useGroundTaking.js", import.meta.url), "utf8");
  // It ran every frame while an event was read, painting nothing; it is woken by what changes the picture.
  assert.match(hook, /if \(going \|\| shown\.pending \|\| \(due\.size > 0 && !quiet\)\) frame = requestAnimationFrame\(draw\);/);
  assert.doesNotMatch(hook, /if \(going \|\| due\.size > 0 \|\| shown\.pending\) frame = requestAnimationFrame\(draw\);/);
  for (const waker of ["const unlistenPlaying = onPlaying(wake);", "const unlistenHeld = subscribeGroundHeldIds(wake);", "map.on(\"moveend\", onMoveEnd);"]) assert.ok(hook.includes(waker), waker);
});

test("the ground being taken is worked out again only when what it is made of changes, not at every change of the world", async () => {
  const fs = await import("node:fs");
  const layers = fs.readFileSync(new URL("./ForcesLayers.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  // The regions handed over, kept by what they are: a new reading of the game made the same rule anew each time.
  assert.match(layers, /const handedOver = useMemo\(\(\) => \{\s*const handed = new Set\(handedKey \? handedKey\.split\("\\u001f"\) : \[\]\);\s*return \(id\) => handed\.has\(id\);\s*\}, \[handedKey\]\);/);
  // And the forces read once a record of them.
  assert.match(layers, /let read = readForces\.get\(raw\);/);
});

test("while the map is moved about during a run, a region whose own drawing is left out is always on the picture, across the date line too", async () => {
  const fs = await import("node:fs");
  const hook = fs.readFileSync(new URL("./useGroundTaking.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  // Laid out in the copy of the world nearest the view's middle.
  assert.match(hook, /const shift = Math\.round\(\(middle - \(box\.west \+ box\.east\) \/ 2\) \/ 360\) \* 360;/);
  assert.match(hook, /const x = \(\(sheetX\(ring\[at\]\[0\] \+ drawShift\) - layout\.x0\) \* layout\.scale - left\) \/ size;/);
  // Held (its own fill left out) only where the picture covers it.
  assert.match(hook, /if \(layout\) for \(const id of \[\.\.\.due\.keys\(\)\]\) if \(!layout\.covers\(id\)\) due\.delete\(id\);/);
  assert.ok(hook.indexOf("if (!layout.covers(id)) due.delete(id);") < hook.indexOf("hold(new Set(due.keys()));"));
});
