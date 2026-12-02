// Run: node --test src/Game/Map/forcesTaking.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createTrackRecorder, writeTracks } from "../../runtime/forces/tracks.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { readCells, readFlags } from "../../runtime/forces/tree/painted.js";
import { waysOf } from "./forcesMarchReplay.js";
import { endPlaying, frameOf, groundDayOf, noteGameOpened, noteShown, onGroundDay, playingOf, steer } from "./forcesPlay.js";
import { groundAt } from "./forcesGroundJobs.js";
import { pocketsDue } from "./forcesReveal.js";
import { passedAt, ringOf, shownOf, takingDue, takingOf } from "./forcesTaking.js";

// A run of eight days from 1 June 1941: f1 and f2, of
// Aland, march east side by side a quarter of a degree a day, f1 along 50 degrees north and f2 along 50.3.
const DAYS = 8;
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

test("when the troops passed each place: a place on a formation's way as its counter passed it, one between two abreast as they did", () => {
  // f1 and f2 of Aland, along 50 and 50.3 north, go a quarter of a degree east a day for eight days.
  const tracks = tracksOf();
  const ownerOf = new Map(formations.map((formation) => [formation.id, formation.owner.toLowerCase()]));
  const timeAt = passedAt({ ways: waysOf(tracks), ownerOf, owner: "aland", until: DAYS, era: 2 });
  for (const lng of [0.25, 0.5, 0.75, 1, 1.25]) assert.ok(close(timeAt(lng, 50), lng / 0.25), `a place of f1's way, when its counter passed it: ${timeAt(lng, 50)}`);
  assert.ok(close(timeAt(0.6, 50.15), 0.6 / 0.25), "a place between the two, when they passed it abreast");
  assert.equal(timeAt(1, 52), -Infinity, "a place far from the way of either is no place they passed");
  // A day of it: from its morning to its evening, a place none of them came near that day as the day ends.
  const day = passedAt({ ways: waysOf(tracks), ownerOf, owner: "aland", from: 3, until: 4, none: 4, era: 2 });
  assert.ok(close(day(0.9, 50), 3.6));
  assert.equal(day(1, 52), 4);
  assert.equal(day(0.1, 50), 3, "behind them that morning: the morning's");
});

test("each day's taking of a run is drawn over its own day as its holder's troops passed it, and what fell in a pocket is not", () => {
  // Aland's front goes east into Borduria for six days, its ground painted as the troops go (runtime/forces/ground.js).
  const kit = worldOf({ layout: ["ABBB", "ABBB"], legend: { A: "Aland", B: "Borduria" }, step: 0.5, wars: [war("Aland", "Borduria")] });
  const ours = [0, 1].flatMap((row) => [-0.2, 0.2].map((north) => kit.stand("Aland", row, 0, { east: 0.35, north, mode: "conquer" })));
  kit.order({ owner: "Aland", kind: "move", units: ours.map((troop) => troop.id), to: kit.place(1, 3, 0.3, 0) });
  const result = kit.run(6, { recordTracks: true });
  const { forces } = result;
  const taking = takingOf({ days: forces.days, tracks: forces.tracks, formations: forces.formations, era: 2, atlas: kit.atlas });
  assert.equal(taking.days, 6);
  assert.ok(taking.regions.size > 0, "the regions the run took ground in");
  for (const [id, entries] of taking.regions) {
    for (const entry of entries) {
      assert.equal(entry.kind, "part");
      assert.deepEqual([entry.reveal.begins, entry.reveal.until], [entry.r, entry.r + 1], `${id}: over its own day`);
      assert.ok(entry.shape.length > 0, "its leaves' outline");
      assert.equal(shownOf(entry, entry.r - 0.5), null, "nothing of it before its day");
      assert.equal(shownOf(entry, entry.r + 0.5).revealAt, entry.r + 0.5, "on its day, as far as its places were passed");
      assert.equal(shownOf(entry, entry.r + 1), entry, "whole once its day is over");
      assert.ok(ringOf(shownOf(entry, entry.r + 0.5)).reveal);
    }
  }
  // What a day marked as fallen in a pocket is no part of that day's taking.
  for (const [at, day] of forces.days.d.entries()) {
    for (const [id, row] of Object.entries(day)) {
      if (!row.c) continue;
      const flags = readFlags(row.f, readCells(row, forces.days.names).codes.length);
      const fell = flags.reduce((sum, flag) => sum + flag, 0);
      const drawn = (taking.regions.get(id) ?? []).filter((entry) => entry.r === forces.days.first + at).reduce((sum, entry) => sum + entry.cells.length / 2, 0);
      assert.equal(drawn, flags.length - fell, `${id} day ${at}`);
    }
  }
  // A region handed over whole since is not drawn here.
  const [first] = taking.regions.keys();
  assert.equal(takingOf({ days: forces.days, tracks: forces.tracks, formations: forces.formations, skip: (id) => id === first }).regions.has(first), false);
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

test("only the takings since the evening a region's whole shapes were drawn as of are drawn over them", () => {
  const entries = [2, 3, 3, 4, 6].map((r) => ({ r, kind: "part", reveal: { begins: r, until: r + 1 } }));
  const due = takingDue(entries, { from: 3, at: 4.5 });
  assert.deepEqual(due.whole.map((entry) => entry.r), [3, 3], "the days over since, whole");
  assert.deepEqual(due.going.map((entry) => entry.r), [4], "and the day under way");
  assert.deepEqual(takingDue(entries, { from: 3, at: 3 }), { whole: [], going: [] }, "nothing before the day has begun");
  assert.deepEqual(takingDue(entries, { from: 7, at: 8 }), { whole: [], going: [] }, "nothing the shapes hold already");
  assert.deepEqual(takingDue(entries, { from: 0, at: 5 }).whole.map((entry) => entry.r), [2, 3, 3, 4]);
});

test("the whole shapes go a day at a time with the frames, a fill on its own day; with the ground's motion reduced they go straight to where the clock is going", () => {
  noteGameOpened();
  noteShown("before");
  const tracks = tracksOf();
  // (A day taking leaves of r1 on the run's second day, and leaves of it falling in a pocket on its sixth: painted.js.)
  const days = { v: 1, first: 0, names: ["Borduria", "Aland"], from: { r1: { b: 0 } }, d: [{}, { r1: { c: [0, 20], h: [1, 1] } }, {}, {}, {}, { r1: { c: [1024, 20], h: [1, 1], f: [1, 1] } }, {}, {}] };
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
    frames.push({ day: reached.day, ground, fill: Boolean(groundAt({ days, tracks, day: ground }).get("r1")?.cells.codes.includes(1024)), pocket: pocketsDue(filled, { tracks, day: ground }).length > 0 });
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
