// Run: node --test src/Game/Map/forcesTaking.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createTrackRecorder, writeTracks } from "../../runtime/forces/tracks.js";
import { counterPlace, waysOf } from "./forcesMarchReplay.js";
import { endPlaying, frameOf, groundDayOf, noteGameOpened, noteShown, onGroundDay, playingOf, steer } from "./forcesPlay.js";
import { claimsAsOf, pocketsDue } from "./forcesReveal.js";
import { ringOf, shownOf, takingDue, takingOf } from "./forcesTaking.js";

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

test("a band no formation's way lies along grows from its start with the day; a part shows once its day is over", () => {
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
  assert.equal(shownOf(part, 2.5), null);
  assert.equal(shownOf(part, 3), part);
  assert.deepEqual(ringOf(part, 1, 1), { polygons: part.shape });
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
