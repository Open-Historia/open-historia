// Run: node --test src/Game/Map/forcesMarchReplay.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createTrackRecorder, writeTracks } from "../../runtime/forces/tracks.js";
import { placeOnWay, replayFrame, splitMoving, waysOf } from "./forcesMarchReplay.js";
import { beginPlaying, dayOf, endPlaying, FRAME_MS_MOST, frameOf, groundDayOf, motionSwitched, noteFrameCost, isFresh, noteGameOpened, noteRolledBack, noteShown, onGroundDay, paceOf, playingOf, playLength, PLAY_MS_LEAST, PLAY_MS_MOST, QUIET_SHARE } from "./forcesPlay.js";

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

test("while a run plays only the counters that go somewhere in it are worked out frame by frame; the still ones are set once", () => {
  const ways = waysOf(runOf());
  const troops = { type: "FeatureCollection", features: [counter("f1", 1, 0), counter("f2", 5, 5), counter("f3", 3, 1)] };
  const split = splitMoving(troops, ways, 0);
  assert.deepEqual(split.still.features.map((feature) => feature.properties.id), ["f2"]);
  assert.deepEqual(split.moving.features.map((feature) => feature.properties.id), ["f1", "f3"]);
  // Taken up again past the end of f1's march, f1 stands still from there.
  assert.deepEqual(splitMoving(troops, ways, 12).still.features.map((feature) => feature.properties.id), ["f1", "f2"]);
  // A frame of the moving ones is the same counters as a frame of all of them, less the still.
  const whole = replayFrame(troops, ways, 7).features.filter((feature) => feature.properties.id !== "f2");
  assert.deepEqual(replayFrame(split.moving, ways, 7).features, whole);
  assert.deepEqual(splitMoving(null, ways).still.features, []);
});

// Frames of a playing from `from` to `to` ms, `every` ms apart: the day it has reached at each, and whether it is done.
const framesOf = (playing, from, to, every = 16) => {
  const seen = [];
  for (let now = from; now <= to; now += every) seen.push({ now, ...dayOf(playing, now, () => false) });
  return seen;
};

test("the arrows and the counters are drawn in the same frames, for the same moment, slowed together where frames take long", () => {
  const playing = beginPlaying("frames", 0, 20, { now: 0, length: 4000 });
  playing.started = 0;
  // Every frame drawn, both told the same day in each.
  for (const now of [16, 33, 50]) {
    const arrows = frameOf(playing, now);
    const counters = frameOf(playing, now);
    assert.equal(arrows.draw, true, `frame at ${now} drawn`);
    assert.deepEqual(counters, arrows, "the counters told what the arrows were");
    noteFrameCost(playing, 2);
    noteFrameCost(playing, 1);
  }
  // A frame that took long (the two together): the next ones wait twice that, and are skipped by both alike.
  frameOf(playing, 66);
  noteFrameCost(playing, 30);
  noteFrameCost(playing, 10);
  for (const now of [83, 100, 116, 133]) {
    assert.equal(frameOf(playing, now).draw, false, `frame at ${now} skipped`);
    assert.equal(frameOf(playing, now).draw, false, "by both");
  }
  assert.equal(frameOf(playing, 150).draw, true, "drawn again once twice its cost has gone by");
  // On a phone, no more often than asked.
  const phone = beginPlaying("phone", 0, 20, { now: 0, length: 4000 });
  phone.started = 0;
  const drawn = [16, 33, 50, 66, 83, 100].filter((now) => frameOf(phone, now, { least: 1000 / 30 }).draw);
  assert.deepEqual(drawn, [16, 50, 100]);
  // The day is the one the counters go by (dayOf), and the last frame of a move is always drawn.
  let last = null;
  for (let now = 116; now < 6000 && !last?.done; now += 16) {
    last = frameOf(phone, now, { least: 1000 / 30 });
    assert.equal(last.day, dayOf(phone, now).day, "the day the counters go by");
  }
  assert.equal(last.done, true);
  assert.equal(last.draw, true);
  endPlaying(phone);
});

test("the arrows and the counters go by one clock, frame by frame, waiting while the map is covered", () => {
  assert.equal(playLength(1), PLAY_MS_LEAST);
  assert.equal(playLength(30), 30 * 320);
  assert.equal(playLength(365), PLAY_MS_MOST);
  const playing = beginPlaying("k", 0, 20, { now: 0 });
  assert.deepEqual(dayOf(playing, 500, () => true), { day: 0, done: false }, "covered: still at its first day");
  assert.equal(playing.started, -1);
  assert.deepEqual(dayOf(playing, 1000, () => false), { day: 0, done: false }, "begins as the map comes into view");
  const first = framesOf(playing, 1016, 1000 + playLength(20) / 2);
  const half = first[first.length - 1];
  assert.ok(Math.abs(half.day - 10) < 1e-9, `half way through, half the days: ${half.day}`);
  assert.deepEqual(dayOf(playing, half.now, () => true), { day: half.day, done: false }, "the same moment for whoever asks, covered or not once begun");
  const frames = [...first, ...framesOf(playing, half.now + 16, 1000 + playLength(20))];
  assert.deepEqual(frames[frames.length - 1], { now: 1000 + playLength(20), day: 20, done: true });
  assert.ok(frames.every((frame, at) => at === 0 || frame.day >= frames[at - 1].day), "never backwards");
  endPlaying(playing);
});

test("a page busy for a while holds the playing where it was: nothing of it is left out unseen", () => {
  const playing = beginPlaying("busy", 0, 30, { now: 0 });
  dayOf(playing, 0, () => false);
  // The skip has landed and the page is busy writing it down: a frame of 800 ms, then frames as usual.
  const late = dayOf(playing, 800, () => false);
  assert.ok(late.day <= (30 * FRAME_MS_MOST) / playLength(30) + 1e-9, `one busy frame takes it on no more than a frame's worth: ${late.day}`);
  const frames = framesOf(playing, 816, 800 + playLength(30) + 200);
  assert.ok(frames.filter((frame) => !frame.done).length >= playLength(30) / 16 - 8, "and every frame after it is played");
  endPlaying(playing);
});

test("a run's days are given the playing as far as the formations went on them: a march made on the first day is most of it", () => {
  // As the owner's Formation was: thirty days, every formation gone three hundred km on the first (by rail), and
  // standing after it.
  const recorder = createTrackRecorder();
  const troops = Array.from({ length: 6 }, (_, at) => ({ id: `r${at}`, lng: -98.5, lat: 29.4 + at * 0.05, fromLng: -98.5, fromLat: 29.4 + at * 0.05 }));
  for (let day = 0; day < 30; day += 1) {
    for (const troop of troops) troop.lng = -101.5;
    recorder.day({ day, troops });
  }
  const tracks = writeTracks(recorder, { days: 30 });
  const ways = waysOf(tracks);
  assert.ok([...ways.values()].every((way) => way.length === 2 && way[1].day === 1), "the whole way on the first day");
  const pace = paceOf(ways, 0, 30);
  const playing = beginPlaying("rail", 0, 30, { pace, now: 0 });
  dayOf(playing, 0, () => false);
  const frames = framesOf(playing, 16, playLength(30));
  const marching = frames.filter((frame) => frame.day > 0 && frame.day < 1);
  // QUIET_SHARE of the mean for each day: the first day is 1 + 0.25 of 1 + 0.25 * 30.
  const share = (1 + QUIET_SHARE / 30) / (1 + QUIET_SHARE);
  assert.ok(Math.abs(marching.length * 16 - share * playLength(30)) < 64, `the march takes ${marching.length * 16} ms of ${playLength(30)}`);
  assert.ok(marching.length * 16 > 0.75 * playLength(30), "most of the playing");
  const way = ways.get("r0");
  const at = (frame) => placeOnWay(way, frame.day)[0];
  const steps = marching.map((frame, index) => (index === 0 ? 0 : at(frame) - at(marching[index - 1])));
  assert.ok(Math.max(...steps.map(Math.abs)) < 0.02, "the counters go a little each frame, never in a jump");
  assert.equal(paceOf(new Map(), 0, 30), null, "a run in which nobody went anywhere: every day alike");
  endPlaying(playing);
  // A march spread evenly over the run is played evenly.
  const even = new Map([["e", Array.from({ length: 11 }, (_, day) => ({ day, lng: day * 0.1, lat: 0 }))]]);
  const evenly = beginPlaying("even", 0, 10, { pace: paceOf(even, 0, 10), now: 0 });
  dayOf(evenly, 0, () => false);
  const middle = framesOf(evenly, 16, playLength(10) / 2).pop();
  assert.ok(Math.abs(middle.day - 5) < 0.1, `half way, half the days: ${middle.day}`);
  endPlaying(evenly);
});

test("a run is played once as it comes in, the save as opened is shown as it stands, and a turn undone and played again is played again", () => {
  // (A game opened: the first run the map is shown is the save's, as it stands.)
  noteGameOpened();
  assert.equal(isFresh("opened"), false, "not before the map has shown this game's forces");
  noteShown("opened");
  assert.equal(isFresh("opened"), false, "the run the save was opened with is not played");
  assert.equal(isFresh("next"), true, "a skip's run that comes in is");
  beginPlaying("next", 0, 10, { now: 0 });
  assert.equal(isFresh("next"), false, "once");
  endPlaying(playingOf("next"));
  noteShown("next");
  assert.equal(isFresh("next"), false, "and not again, however often the world is read back");
  // Undone: the world's forces as they were, with no ways; then the same turn played again, the same run.
  noteShown("");
  assert.equal(isFresh(""), false, "no ways, nothing to play");
  assert.equal(isFresh("next"), true, "the same run played again comes in anew");
});

test("a turn undone: the run of the turn before it comes back with the world, and is shown as it stands, not played again", () => {
  noteShown("turn-2");
  // The rollback announced before the restored world is read: the run that comes back is not fresh, the next is.
  noteRolledBack(1000);
  assert.equal(isFresh("turn-1", 1500), false, "the restored run is not played again");
  noteShown("turn-1");
  assert.equal(isFresh("turn-3", 1600), true, "the next turn's run is");
  // Read before it is announced: the playing it began is ended, and its run is the one shown.
  noteShown("turn-2");
  const begun = beginPlaying("turn-1", 0, 10, { now: 0 });
  noteRolledBack(2000);
  assert.equal(playingOf("turn-1"), null);
  assert.equal(isFresh("turn-1", 2100), false);
  assert.equal(isFresh("turn-3", 2100), true);
  assert.ok(begun);
  // Announced, and the restored world had no run to show: a while later a new run is fresh all the same.
  noteRolledBack(3000);
  assert.equal(isFresh("turn-4", 3000 + 60000), true);
  noteShown("");
});

test("Troops marching switched to reduced while a run plays: what is under way goes straight to where it was going, and the ground is told", () => {
  const given = beginPlaying("switch", 0, 20, { now: 0, length: 10000 });
  given.started = 0;
  assert.equal(dayOf(given, 1000).done, false);
  let told = 0;
  const unlisten = onGroundDay(() => {
    told += 1;
  });
  motionSwitched(1000, true);
  assert.ok(told > 0, "the ground is told");
  const reached = dayOf(given, 1001);
  assert.deepEqual(reached, { day: 20, done: true }, "at its end at once");
  assert.equal(groundDayOf("switch", true), 20);
  unlisten();
  endPlaying(given);
  // Switched back on with nothing under way: nothing happens.
  assert.doesNotThrow(() => motionSwitched(2000, false));
});
