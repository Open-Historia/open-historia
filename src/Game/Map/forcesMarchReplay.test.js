// Run: node --test src/Game/Map/forcesMarchReplay.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createTrackRecorder, writeTracks } from "../../runtime/forces/tracks.js";
import { placeOnWay, replayFrame, waysOf } from "./forcesMarchReplay.js";
import { dayOf, playLength, PLAY_MS_LEAST, PLAY_MS_MOST } from "./forcesPlay.js";

const counter = (id, lng, lat) => ({ type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties: { id } });

// A run of twenty days, as the engine keeps its ways: f1 marches east a tenth of a degree a day for ten days and
// stands; f2 stands still all along; f3 is raised on day 5 at (3, 0) and goes north to (3, 1) by day 15.
const runOf = () => {
  const recorder = createTrackRecorder();
  const f1 = { id: "f1", lng: 0, lat: 0, fromLng: 0, fromLat: 0 };
  const f2 = { id: "f2", lng: 5, lat: 5, fromLng: 5, fromLat: 5 };
  const f3 = { id: "f3", lng: 3, lat: 0, fromLng: 3, fromLat: 0 };
  for (let day = 0; day < 20; day += 1) {
    f1.lng = Math.min(1, (day + 1) * 0.1);
    const troops = [f1, f2];
    if (day >= 5) {
      f3.lat = Math.min(1, (day - 4) * 0.1);
      troops.push(f3);
    }
    recorder.day({ day, troops });
  }
  return writeTracks(recorder, { days: 20 });
};

test("a counter is played along the way its formation went, day by day, and stands where it now is once its way is done", () => {
  const tracks = runOf();
  const ways = waysOf(tracks);
  assert.deepEqual([...ways.keys()].sort(), ["f1", "f3"], "only those that went somewhere have a way");
  assert.equal(waysOf(tracks), ways, "read once a record");
  const troops = { type: "FeatureCollection", features: [counter("f1", 1, 0), counter("f2", 5, 5), counter("f3", 3, 1)] };
  const at = (day, id) => replayFrame(troops, ways, day).features.find((feature) => feature.properties.id === id)?.geometry.coordinates ?? null;
  assert.deepEqual(at(0, "f1"), [0, 0], "where it stood as the run began");
  const middle = at(5, "f1");
  assert.ok(Math.abs(middle[0] - 0.5) < 0.03 && Math.abs(middle[1]) < 0.001, `half way on the middle day of its march: ${middle}`);
  assert.equal(replayFrame(troops, ways, 15).features[0], troops.features[0], "once its way is done, the counter as it now stands");
  assert.equal(replayFrame(troops, ways, 3).features[1], troops.features[1], "one that went nowhere is left as it is");
  assert.equal(at(2, "f3"), null, "one raised during the run is not there before the day it was raised");
  assert.ok(Math.abs(at(10, "f3")[1] - 0.5) < 0.05, "and goes its way after");
  // While it plays, only the counters in the view are drawn.
  assert.deepEqual(replayFrame(troops, ways, 5, { within: (lng) => lng > 2 }).features.map((feature) => feature.properties.id), ["f2", "f3"]);
  assert.deepEqual(placeOnWay([{ day: 2, lng: 0, lat: 0 }, { day: 4, lng: 2, lat: 2 }], 3), [1, 1]);
});

test("the arrows and the counters go by one clock: the run's days at one pace, waiting while the map is covered", () => {
  assert.equal(playLength(1), PLAY_MS_LEAST);
  assert.equal(playLength(30), 30 * 320);
  assert.equal(playLength(365), PLAY_MS_MOST);
  const playing = { key: "k", start: 0, end: 20, asked: 0, started: -1 };
  assert.deepEqual(dayOf(playing, 500, () => true), { day: 0, done: false }, "covered: still at its first day");
  assert.equal(playing.started, -1);
  assert.deepEqual(dayOf(playing, 1000, () => false), { day: 0, done: false }, "begins as the map comes into view");
  const half = dayOf(playing, 1000 + playLength(20) / 2, () => true);
  assert.equal(half.day, 10, "the same moment for whoever asks, covered or not once begun");
  assert.deepEqual(dayOf(playing, 1000 + playLength(20), () => false), { day: 20, done: true });
});
