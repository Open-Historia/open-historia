// Run: node --test src/runtime/forces/tracks.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { kmBetween } from "./globe.js";
import { normalizeForces } from "./state.js";
import { war, worldOf } from "./testKit.js";
import { TRACKS_CHARS_MOST, TRACK_POINTS_MOST, createTrackRecorder, decodeTrack, tracksOf, writeTracks } from "./tracks.js";

// A run as the recorder sees it: formations, and each day where each goes (`go(troop, day)` moves it).
const recordRun = (troops, days, go) => {
  const recorder = createTrackRecorder();
  const run = { troops, day: 0 };
  for (let day = 0; day < days; day += 1) {
    run.day = day;
    for (const troop of troops) {
      troop.fromLng = troop.lng;
      troop.fromLat = troop.lat;
      go(troop, day);
    }
    recorder.day(run);
  }
  return recorder;
};
const troopAt = (id, lng, lat, more = {}) => ({ id, owner: "Aland", lng, lat, out: false, gone: false, ...more });

test("a formation that marches straight at one pace keeps two points: where it began and where it ended", () => {
  const troop = troopAt("f1", 20, 50);
  const tracks = writeTracks(recordRun([troop], 10, (one) => { one.lng += 0.2; }), { days: 10 });
  assert.equal(tracks.n, 10);
  const way = decodeTrack(tracks.t.f1);
  assert.equal(way.length, 2);
  assert.deepEqual(way.map((point) => point.day), [0, 10]);
  assert.ok(Math.abs(way[0].lng - 20) < 1e-9 && Math.abs(way[1].lng - 22) < 1e-9);
  assert.ok(way.every((point) => !point.back));
});

test("a way that turns keeps the turn, and one that waits and then goes keeps when it set off", () => {
  const turning = troopAt("f1", 20, 50);
  const waiting = troopAt("f2", 30, 50);
  const recorder = recordRun([turning, waiting], 12, (troop, day) => {
    if (troop.id === "f1") {
      if (day < 6) troop.lng += 0.2;
      else troop.lat += 0.2;
    } else if (day >= 6) troop.lng += 0.4;
  });
  const tracks = writeTracks(recorder, { days: 12 });
  const turned = decodeTrack(tracks.t.f1);
  assert.ok(turned.some((point) => point.day === 6 && Math.abs(point.lng - 21.2) < 1e-9 && Math.abs(point.lat - 50) < 1e-9), "the corner is kept");
  const set = decodeTrack(tracks.t.f2);
  assert.ok(set.some((point) => point.day === 6 && Math.abs(point.lng - 30) < 1e-9), "the day it set off is kept");
  assert.ok(Math.abs(set.at(-1).lng - 32.4) < 1e-9);
});

test("the days a formation fell back are marked on its way", () => {
  const troop = troopAt("f1", 20, 50);
  const recorder = recordRun([troop], 10, (one, day) => {
    one.out = day >= 4 && day < 7;
    one.lng += one.out ? -0.2 : 0.2;
  });
  const way = decodeTrack(writeTracks(recorder, { days: 10 }).t.f1);
  const back = way.filter((point) => point.back).map((point) => point.day);
  assert.ok(back.length > 0, "the falling back is kept");
  assert.ok(back.every((day) => day > 4 && day <= 7), `fell back only on its days (${back})`);
  assert.ok(way.some((point) => !point.back && point.day > 7), "and it went forward after");
});

test("a way across the date line goes on past it, one line, not a jump round the world", () => {
  const troop = troopAt("f1", 179.5, -17);
  const recorder = recordRun([troop], 6, (one) => {
    one.lng += 0.3;
    if (one.lng > 180) one.lng -= 360;
  });
  const way = decodeTrack(writeTracks(recorder, { days: 6 }).t.f1);
  assert.ok(Math.abs(way[0].lng - 179.5) < 1e-9);
  assert.ok(Math.abs(way.at(-1).lng - 181.3) < 1e-6, `it ends past 180 (${way.at(-1).lng})`);
  for (let index = 1; index < way.length; index += 1) assert.ok(Math.abs(way[index].lng - way[index - 1].lng) < 5);
});

test("formations that went nowhere keep nothing, and one raised in the run begins where it was raised", () => {
  const still = troopAt("f1", 20, 50);
  const shuffling = troopAt("f2", 21, 50);
  const raised = troopAt("f3", 22, 50, { gone: true });
  const recorder = recordRun([still, shuffling, raised], 8, (troop, day) => {
    if (troop.id === "f2") troop.lng += day % 2 === 0 ? 0.004 : -0.004;
    if (troop.id === "f3" && day === 3) troop.gone = false;
    if (troop.id === "f3" && day >= 3) troop.lat += 0.3;
  });
  const tracks = writeTracks(recorder, { days: 8 });
  assert.deepEqual(Object.keys(tracks.t), ["f3"]);
  const way = decodeTrack(tracks.t.f3);
  assert.equal(way[0].day, 3);
  assert.ok(Math.abs(way[0].lat - 50) < 1e-9);
});

test("thousands of formations are kept small: a few points each, and no more than the most in all", () => {
  const troops = Array.from({ length: 6000 }, (_, index) => troopAt(`f${index}`, -10 + (index % 100) * 0.3, 40 + Math.floor(index / 100) * 0.2));
  // Each marches a zigzag of its own, for sixty days: as hard to make small as a way gets.
  const recorder = recordRun(troops, 60, (troop, day) => {
    const number = Number(troop.id.slice(1));
    troop.lng += 0.05 + (number % 7) * 0.01;
    troop.lat += ((day + number) % 4 < 2 ? 1 : -1) * 0.06;
  });
  const tracks = writeTracks(recorder, { days: 60, ids: new Set(troops.map((troop) => troop.id)) });
  const size = JSON.stringify(tracks).length;
  assert.ok(size <= TRACKS_CHARS_MOST * 1.02, `${size} characters`);
  const kept = Object.values(tracks.t);
  assert.ok(kept.length > 1000, `${kept.length} ways kept`);
  assert.ok(kept.every((way) => way.length / 3 <= TRACK_POINTS_MOST));
  // Read back as the world reads it: the same.
  assert.deepEqual(tracksOf(JSON.parse(JSON.stringify(tracks))), tracks);
});

test("the world keeps the ways of the formations it fields and no others, and a way it cannot read is dropped", () => {
  const troop = troopAt("f1", 20, 50);
  const tracks = writeTracks(recordRun([troop], 5, (one) => { one.lng += 0.2; }), { days: 5 });
  const forces = normalizeForces({
    formations: [{ id: "f1", owner: "Aland", lng: 21, lat: 50 }],
    tracks: { n: 5, t: { ...tracks.t, f9: tracks.t.f1, f2: [1, 2] } },
  });
  assert.deepEqual(Object.keys(forces.tracks.t), ["f1"]);
  assert.deepEqual(normalizeForces({ formations: [] }).tracks, { n: 0, t: {} });
  assert.deepEqual(tracksOf({ n: 3, t: tracks.t }).t, {}, "a way past the run's last day is none of its");
});

test("a turn's run keeps the way each formation went with its forces; any other run keeps none", () => {
  const legend = { A: "Aland", B: "Borduria" };
  const world = worldOf({ layout: ["AAB"], legend, wars: [war("Aland", "Borduria")] });
  const troop = world.stand("Aland", 0, 0);
  world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 1) });
  const kept = world.run(12, { recordTracks: true });
  const way = decodeTrack(kept.forces.tracks.t[troop.id]);
  assert.equal(kept.forces.tracks.n, 12);
  assert.ok(way.length >= 2);
  assert.ok(kmBetween(way[0].lng, way[0].lat, ...world.place(0, 0)) < 1, "it begins where the formation stood");
  const there = kept.at(troop.id);
  assert.ok(kmBetween(way.at(-1).lng, way.at(-1).lat, there.lng, there.lat) < 1, "and ends where it stands");
  assert.deepEqual(world.run(12).forces.tracks, { n: 0, t: {} });
});
