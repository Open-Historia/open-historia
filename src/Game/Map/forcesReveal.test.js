// Run: node --test src/Game/Map/forcesReveal.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createTrackRecorder, tracksOf, writeTracks } from "../../runtime/forces/tracks.js";
import { waysOf } from "./forcesMarchReplay.js";
import { arrive, dayOf, endPlaying, groundDayOf, noteGameOpened, noteShown, paceOf, playingOf, playLength, steer, stepLength, STEP_MS_LEAST, STEP_MS_MOST } from "./forcesPlay.js";
import { basesAsOf, claimsAsOf, getForcesReveal, pocketsDue, revealTarget, sameRunStart, setForcesReveal } from "./forcesReveal.js";

const open = () => () => false;

// A run of thirty days from 1 June 1941: f1 marches east a tenth of a degree a day for twenty days and stands.
const runOf = (from = "1941-06-01") => {
  const recorder = createTrackRecorder();
  const f1 = { id: "f1", lng: 0, lat: 50, fromLng: 0, fromLat: 50 };
  for (let day = 0; day < 30; day += 1) {
    f1.lng = Math.min(2, (day + 1) * 0.1);
    recorder.day({ day, troops: [f1] });
  }
  return writeTracks(recorder, { days: 30, from });
};
const event = (date, title = date) => ({ id: title, title, date });
const turn = (shown, events = [event("1941-06-05"), event("1941-06-12"), event("1941-06-20"), event("1941-06-28")]) => ({ fromDate: "1941-06-01", toDate: "1941-07-01", events, shown });

// Frames of a playing at so many ms apart, the map in view.
const runFrames = (playing, every, until) => {
  const seen = [];
  dayOf(playing, 0, open());
  for (let now = every; now <= until; now += every) seen.push({ now, ...dayOf(playing, now, open()) });
  return seen;
};

test("a run keeps the date it began on, and is known by it against the turn being read", () => {
  const tracks = runOf();
  assert.equal(tracks.d, "1941-06-01");
  assert.deepEqual(tracksOf(JSON.parse(JSON.stringify(tracks))), tracks, "kept as the world is read back");
  assert.equal(sameRunStart(tracks, "1941-06-01"), true);
  assert.equal(sameRunStart(tracks, "1941-05-01"), false, "another turn's run is not this reveal's");
  assert.equal(sameRunStart({ n: 30, t: {} }, "1941-05-01"), true, "a run that kept no date is the world's last");
  assert.equal(sameRunStart({ ...tracks, d: "1st of Rain" }, "1st of Rain"), true, "a calendar the game cannot read: by its words");
});

test("an event's date is a day of the run: the evening of the day the engine had it happen", () => {
  const tracks = runOf();
  assert.deepEqual(revealTarget(tracks, turn(0)), { day: 5, stepping: true }, "4 days after the first morning, its evening");
  assert.deepEqual(revealTarget(tracks, turn(1)), { day: 12, stepping: true });
  assert.deepEqual(revealTarget(tracks, turn(-1)), { day: 0, stepping: true }, "before the first event: the skip's start");
  assert.deepEqual(revealTarget(tracks, turn(3)), { day: 30, stepping: true }, "at the last: the skip's end");
  assert.deepEqual(revealTarget(tracks, null), { day: 30, stepping: false }, "no reveal: its end, played out");
  assert.deepEqual(revealTarget(tracks, { ...turn(0), fromDate: "1941-05-01" }), { day: 30, stepping: false }, "another turn's reveal: its end");
  const late = turn(0, [event("1941-09-01"), event("1941-09-02")]);
  assert.deepEqual(revealTarget(tracks, late), { day: 30, stepping: true }, "a date past the run's end is held to it");
  // A calendar the game cannot read: the events spread through the run in the order told, as the engine laid them.
  const fantasy = { fromDate: "1st of Rain", toDate: "?", events: [event("a"), event("b"), event("c")], shown: 0 };
  assert.deepEqual(revealTarget({ ...tracks, d: "1st of Rain" }, fantasy), { day: 9, stepping: true });
});

test("the reveal is told once for each change, and cleared", () => {
  noteGameOpened();
  setForcesReveal(null);
  const events = turn(0).events;
  const one = setForcesReveal({ fromDate: "1941-06-01", toDate: "1941-07-01", events, shown: 0 });
  assert.equal(setForcesReveal({ fromDate: "1941-06-01", toDate: "1941-07-01", events, shown: 0 }), one, "the same again is no change");
  assert.equal(setForcesReveal({ fromDate: "1941-06-01", toDate: "1941-07-01", events, shown: 9 }).shown, 3, "held to its events");
  assert.equal(setForcesReveal({ fromDate: "1941-06-01", toDate: "1941-07-01", events: [], shown: 0 }), null, "a turn with no events has no reveal");
  setForcesReveal(null);
  assert.equal(getForcesReveal(), null);
});

test("each step of the reveal eases the clock from the day it stood at to the event's, as long as the troops have far to go", () => {
  noteGameOpened();
  const tracks = runOf();
  const pace = paceOf(waysOf(tracks), 0, 30);
  noteShown("before");
  // A skip lands with its first event shown: from the run's first morning to the event's evening.
  const first = steer("run", { start: 0, end: 30, pace, target: 5, stepping: true, now: 0, reduce: false });
  assert.equal(first.from, 0);
  assert.equal(first.to, 5);
  assert.equal(first.ease, true);
  assert.ok(first.length >= STEP_MS_LEAST && first.length <= STEP_MS_MOST, `a short move: ${first.length} ms`);
  assert.equal(groundDayOf("run", false), 0, "the ground's whole shapes are drawn as they stood on the last evening the frames have passed");
  assert.equal(groundDayOf("run", true), 5, "and with the ground's motion reduced, as they stood on the day the clock is going to");
  const frames = runFrames(first, 16, first.length + 32);
  const moves = frames.map((frame, at) => (at === 0 ? frame.day : frame.day - frames[at - 1].day));
  assert.ok(moves.every((move) => move >= -1e-9), "it only goes forward");
  assert.ok(moves[1] < moves[Math.floor(moves.length / 2)], "it starts gently");
  assert.ok(moves.at(-3) < moves[Math.floor(moves.length / 2)] || moves.at(-3) === 0, "and stops gently");
  assert.deepEqual(frames.at(-1), { now: frames.at(-1).now, day: 5, done: true });
  arrive(first);
  assert.equal(playingOf("run"), first, "short of the run's end the clock stands at the event's day");
  assert.equal(first.resting, true);
  assert.deepEqual(dayOf(first, 5000, open()), { day: 5, done: true }, "and stays there however long the player reads");
  assert.equal(steer("run", { start: 0, end: 30, pace, target: 5, stepping: true, now: 5000, reduce: false }), first, "told again, nothing moves");

  // The next event: from where it stood.
  const second = steer("run", { start: 0, end: 30, pace, target: 12, stepping: true, now: 6000, reduce: false });
  assert.equal(second.from, 5);
  assert.equal(second.to, 12);
  const half = runFrames(second, 16, second.length / 2).at(-1);
  assert.ok(half.day > 5 && half.day < 12, `half way through the move: ${half.day}`);
  // The player moves on before it has got there: from wherever it has got to.
  const third = steer("run", { start: 0, end: 30, pace, target: 20, stepping: true, now: half.now, reduce: false });
  assert.ok(Math.abs(third.from - half.day) < 1e-9, "taken up from where it was, never a jump");

  // A long march takes longer than a short one, and none takes longer than STEP_MS_MOST.
  assert.ok(stepLength(pace, 0, 1) < stepLength(pace, 0, 10));
  // (Three hundred km by rail in a day: as long as a move gets.)
  const rail = paceOf(new Map([["r", [{ day: 0, lng: -98.5, lat: 29.4 }, { day: 1, lng: -101.5, lat: 29.4 }]]]), 0, 30);
  assert.equal(stepLength(rail, 0, 1), STEP_MS_MOST);
  assert.ok(stepLength(pace, 0, 30) < STEP_MS_MOST, `the whole of a short march: ${stepLength(pace, 0, 30)} ms`);
  assert.equal(stepLength(pace, 25, 26) >= STEP_MS_LEAST, true, "a quiet day still takes a moment");
  endPlaying(playingOf("run"));
});

test("going back to an earlier event goes back, the same way", () => {
  noteGameOpened();
  const tracks = runOf();
  const pace = paceOf(waysOf(tracks), 0, 30);
  noteShown("before");
  const at = steer("run", { start: 0, end: 30, pace, target: 20, stepping: true, now: 0, reduce: false });
  runFrames(at, 16, at.length + 16);
  arrive(at);
  const back = steer("run", { start: 0, end: 30, pace, target: 5, stepping: true, now: 10000, reduce: false });
  assert.equal(back.from, 20);
  assert.equal(back.to, 5);
  const frames = runFrames(back, 16, back.length + 16);
  assert.ok(frames.every((frame, index) => index === 0 || frame.day <= frames[index - 1].day + 1e-9), "back, never forward");
  assert.equal(frames.at(-1).day, 5);
  endPlaying(playingOf("run"));
  // A turn read whole and then its panel opened again on an earlier event: from the end it was shown at, back.
  noteShown("read");
  const again = steer("read", { start: 0, end: 30, pace, target: 12, stepping: true, now: 0, reduce: false });
  assert.equal(again.from, 30);
  assert.equal(again.to, 12);
  endPlaying(again);
});

test("stepping on through the events never takes the war back, even to an event dated before the one read; stepping back does", () => {
  noteGameOpened();
  const tracks = runOf();
  const pace = paceOf(waysOf(tracks), 0, 30);
  // The engine's own reports, and the story's, are not told in the order of their dates.
  const events = [event("1941-06-05"), event("1941-06-12"), event("1941-06-08"), event("1941-06-03"), event("1941-06-20"), event("1941-06-28")];
  const days = events.map((_, shown) => revealTarget(tracks, turn(shown, events)).day);
  assert.deepEqual(days, [5, 12, 12, 12, 20, 30], "an event dated earlier holds the day already shown");
  assert.ok(days.every((day, at) => at === 0 || day >= days[at - 1]), "going on, never back");
  assert.equal(revealTarget(tracks, turn(3, events)).day, 12, "opened again on an earlier event: the latest day of those up to it");
  assert.equal(revealTarget(tracks, turn(0, events)).day, 5, "and back to the first, its own");

  // Played on the clock: every step on is a move forward (or none), every step back a move back.
  noteShown("before");
  let shownDay = 0;
  const stepTo = (index, now) => {
    const { day } = revealTarget(tracks, turn(index, events));
    const playing = steer("run", { start: 0, end: 30, pace, target: day, stepping: true, now, reduce: false });
    const frames = playing ? runFrames(playing, 16, playing.length + 16).map((frame) => frame.day) : [];
    if (playing) arrive(playing);
    return frames;
  };
  for (let index = 0; index < events.length - 1; index += 1) {
    const frames = stepTo(index, index * 10000);
    assert.ok(frames.every((day) => day >= shownDay - 1e-9), `stepping on to event ${index}: never behind day ${shownDay}`);
    if (frames.length > 0) shownDay = frames.at(-1);
  }
  assert.equal(shownDay, 20);
  const back = stepTo(1, 90000);
  assert.ok(back.at(-1) < shownDay && back.every((day, at) => at === 0 || day <= back[at - 1] + 1e-9), "stepping back goes back");
  assert.equal(back.at(-1), 12);
  endPlaying(playingOf("run"));
});

test("with Reduce motion on, the clock jumps to the event's day; at the end it stands as the run left it", () => {
  noteGameOpened();
  const tracks = runOf();
  const pace = paceOf(waysOf(tracks), 0, 30);
  noteShown("before");
  const jumped = steer("run", { start: 0, end: 30, pace, target: 12, stepping: true, now: 0, reduce: true });
  assert.equal(jumped.from, 12);
  assert.deepEqual(dayOf(jumped, 0, open()), { day: 12, done: true }, "there at once");
  assert.equal(jumped.resting, true);
  const later = steer("run", { start: 0, end: 30, pace, target: 20, stepping: true, now: 1, reduce: true });
  assert.deepEqual(dayOf(later, 1, open()), { day: 20, done: true });
  assert.equal(steer("run", { start: 0, end: 30, pace, target: 30, stepping: true, now: 2, reduce: true }), null, "at the end: nothing played, the run as it stands");
  assert.equal(playingOf("run"), null);
  assert.equal(groundDayOf("run"), Infinity, "and the ground all of it");
});

test("where the player is not going through the events, the run is played out to its end and then shown as it stands", () => {
  noteGameOpened();
  const tracks = runOf();
  const pace = paceOf(waysOf(tracks), 0, 30);
  noteShown("before");
  // The Events panel shut as the skip lands: the whole run played as before.
  const whole = steer("run", { start: 0, end: 30, pace, target: 30, stepping: false, now: 0, reduce: false });
  assert.equal(whole.from, 0);
  assert.equal(whole.ease, false);
  assert.equal(whole.length, playLength(30));
  // ...and a run that lands with its reveal read through already (it was read as it was written) too.
  endPlaying(whole);
  noteShown("other");
  const readAlready = steer("run", { start: 0, end: 30, pace, target: 30, stepping: true, now: 0, reduce: false });
  assert.equal(readAlready.length, playLength(30), "played out, not a short move");
  const frames = runFrames(readAlready, 16, readAlready.length + 16);
  assert.equal(frames.at(-1).done, true);
  arrive(readAlready);
  assert.equal(playingOf("run"), null, "at its end it is over: the map shows the run as it stands");
  noteShown("run");
  // The reveal skipped part way: the rest played out from where it stood.
  const reading = steer("next", { start: 0, end: 30, pace, target: 12, stepping: true, now: 0, reduce: false });
  runFrames(reading, 16, reading.length + 16);
  arrive(reading);
  const rest = steer("next", { start: 0, end: 30, pace, target: 30, stepping: false, now: 5000, reduce: false });
  assert.equal(rest.from, 12);
  assert.ok(rest.length < playLength(30), "only what is left of it");
  endPlaying(rest);
  // The save as opened, nothing being read: shown as it stands, nothing played.
  noteGameOpened();
  assert.equal(steer("opened", { start: 0, end: 30, pace, target: 30, stepping: false, now: 0, reduce: false }), null);
});

test("the ground taken is drawn as it stood on the clock's day: each row by the day it was laid", () => {
  const tracks = runOf();
  // The engine's clock stood at 100 when the run of thirty days began, 130 when it ended.
  const claims = {
    a: [["Germany", 0, 50, 1, 50, 10, 90], ["Germany", 1, 50, 2, 50, 10, 104]],
    b: [["Germany", "fill", 112, ["Poland"], [1, 50]]],
    c: [["Poland", "part", 80, [[[[0, 0], [1, 0], [1, 1], [0, 0]]]]]],
  };
  assert.equal(claimsAsOf(claims, { clock: 130, tracks, day: 30 }), claims, "at the run's end: as it stands, the same claims");
  assert.equal(claimsAsOf(claims, { clock: 130, tracks, day: Infinity }), claims);
  assert.deepEqual(Object.keys(claimsAsOf(claims, { clock: 130, tracks, day: 0 })), ["a", "c"], "before the run: what was held before it");
  assert.equal(claimsAsOf(claims, { clock: 130, tracks, day: 0 }).a.length, 1);
  assert.equal(claimsAsOf(claims, { clock: 130, tracks, day: 0 }).c, claims.c, "a region untouched keeps its rows as they are");
  assert.equal(claimsAsOf(claims, { clock: 130, tracks, day: 5 }).a.length, 2, "the band laid on its fifth day (day 4) is there that evening");
  assert.equal(claimsAsOf(claims, { clock: 130, tracks, day: 4 }).a.length, 1, "and not the evening before");
  assert.equal(claimsAsOf(claims, { clock: 130, tracks, day: 12 }).b, undefined);
  assert.equal(claimsAsOf(claims, { clock: 130, tracks, day: 13 }).b.length, 1, "the fill, on its own day");
  assert.equal(claimsAsOf(null, { clock: 130, tracks, day: 3 }), null);
  // The pockets fallen in the run close in as the reveal reaches them.
  const filled = [{ at: "1941-06-05", to: "Germany" }, { at: "1941-06-20", to: "Germany" }];
  assert.equal(pocketsDue(filled, { tracks, day: 30 }), filled);
  assert.deepEqual(pocketsDue(filled, { tracks, day: 5 }).map((entry) => entry.at), ["1941-06-05"]);
  assert.deepEqual(pocketsDue(filled, { tracks, day: 4 }), []);
});

test("a region the run let go of is drawn, for the days before it went, from what it let go, over the holder it then had", () => {
  const tracks = runOf();
  // Clock 100 to 130. Region a was taken whole on day 110 (its ground let go: it is the taker's in the records now,
  // and has no rows); region b was settled on day 120, and Poland keeps a part of it; region c was handed from
  // Germany to Slovakia on the morning of day 115, its old row standing renamed since.
  const day = (owner, on) => [owner, "day", on, [[[0, 0, 100, 0, 0, 100]]], [], []];
  const part = (owner, on) => [owner, "part", on, [[[[0, 0], [1, 0], [1, 1], [0, 0]]]]];
  const claims = {
    b: [part("Poland", 120)],
    c: [["Slovakia", 0, 50, 1, 50, 10, 104], day("Slovakia", 118)],
  };
  const gone = {
    a: [[110, "Poland", [[90, ["Germany", 0, 50, 1, 50, 10, 90]], [104, day("Germany", 104)], [110, day("Germany", 110)]]]],
    b: [[120, "Poland", [[101, day("Germany", 101)], [119, day("Germany", 119)], [120, day("Germany", 120)]]]],
    c: [[115, "Poland", [[104, ["Germany", 0, 50, 1, 50, 10, 104]]]]],
  };
  const at = (on) => claimsAsOf(claims, { clock: 130, tracks, day: on - 100, gone });
  const days = (rows) => (rows ?? []).map((row) => `${row[0]} ${row[1] === "day" || row[1] === "part" ? row[2] : row[6]}`);
  // Before the run: a's ground as it was handed; b and c held nothing then.
  assert.deepEqual(days(at(100).a), ["Germany 90"]);
  assert.equal(at(100).b, undefined);
  assert.equal(at(100).c, undefined);
  // Each evening a's ground stood as it was laid, until it went; from its evening it has none (all the taker's).
  assert.deepEqual(days(at(105).a), ["Germany 90", "Germany 104"]);
  assert.deepEqual(days(at(110).a), ["Germany 90", "Germany 104"]);
  assert.equal(at(111).a, undefined);
  // b: Germany's days, and from the evening it was settled the part Poland keeps.
  assert.deepEqual(days(at(120).b), ["Germany 101", "Germany 119"]);
  assert.deepEqual(days(at(121).b), ["Poland 120"]);
  // c: Germany's row until the morning it was handed over, Slovakia's since, and its own day after.
  assert.deepEqual(days(at(115).c), ["Germany 104"]);
  assert.deepEqual(days(at(116).c), ["Slovakia 104"]);
  assert.deepEqual(days(at(119).c), ["Slovakia 104", "Slovakia 118"]);
  // At the run's end: the claims as they stand.
  assert.equal(claimsAsOf(claims, { clock: 130, tracks, day: 30, gone }), claims);
  // Laid over the holder in the records it then had.
  assert.deepEqual([...basesAsOf(gone, { clock: 130, tracks, day: 5 })], [["a", "Poland"], ["b", "Poland"], ["c", "Poland"]]);
  assert.deepEqual([...basesAsOf(gone, { clock: 130, tracks, day: 15 })], [["b", "Poland"], ["c", "Poland"]]);
  assert.deepEqual([...basesAsOf(gone, { clock: 130, tracks, day: 25 })], []);
});
