// Run: node --test src/Game/AI/forcesSegments.test.js
//
// A skip asked a segment at a time is told, in each segment, the forces engine's period for that segment's days only
// (forcesApply.js forcesForecastBetween, forcesLiveBlock `window`): not the whole period's news in every segment, and
// how things stand as the period ends only in the last.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { forcesForecastBetween, forcesLiveBlock } from "./forcesApply.js";

const result = {
  captures: [
    { date: "1941-06-25", town: "Brest", from: "Soviet Union", to: "Germany", regionId: "r1" },
    { date: "1941-07-15", town: "Smolensk", from: "Soviet Union", to: "Germany", regionId: "r2" },
  ],
  flips: [],
  battles: [{ name: "Battle of Smolensk", towns: [], fromDate: "1941-07-10", toDate: "1941-07-20", sides: [{ owner: "Germany", attacked: true, formations: 3, lost: 10 }, { owner: "Soviet Union", attacked: false, formations: 3, lost: 20 }] }],
  losses: [{ owner: "Soviet Union", men: 50000, strength: 300, destroyed: 1, surrendered: 0 }],
  incidents: [],
  incursions: [],
  drawn: [],
  forces: { formations: [], orders: [{ id: "o1", owner: "Germany", by: "staff", kind: "take", state: "under-way", issued: "1941-07-12", units: ["a"], regions: [] }], postures: [{ owner: "Germany", posture: "all-out", since: "1941-07-12" }], holdOff: [] },
};
const forecast = { fromDate: "1941-06-22", toDate: "1941-07-22", days: 30, result };

test("each segment's block holds its own days, and only the last how things stand", () => {
  const first = forcesLiveBlock(forecast, { player: "Soviet Union", window: { from: "1941-06-22", to: "1941-07-07", first: true, last: false } });
  assert.match(first, /days from 1941-06-22 to 1941-07-07/);
  assert.match(first, /Brest/);
  assert.doesNotMatch(first, /Smolensk/, "the next segment's town is not told before its time");
  assert.doesNotMatch(first, /Losses:|What you told staffs|What each staff/, "nor the period's end");
  const last = forcesLiveBlock(forecast, { player: "Soviet Union", window: { from: "1941-07-07", to: "1941-07-22", first: false, last: true } });
  assert.match(last, /Smolensk/);
  assert.doesNotMatch(last, /Brest/);
  assert.match(last, /Losses: Soviet Union about 50,000 men/);
  assert.match(last, /What you told staffs, which stands until you say otherwise: Germany to all-out/);
});

test("the players' news is cut to the segment's days, and a forecast that cannot be made again is handed on as it was", () => {
  const withNews = { ...forecast, block: "[Forces]", news: [{ by: "Germany", date: "1941-06-25", line: "a" }, { by: "Germany", date: "1941-07-15", line: "b" }] };
  const early = forcesForecastBetween(withNews, "1941-06-22", "1941-07-07", { last: false });
  assert.deepEqual(early.news.map((item) => item.line), ["a"]);
  assert.equal(early.block, "[Forces]", "no maker kept for it: the block as it was");
  assert.deepEqual(forcesForecastBetween(withNews, "1941-07-07", "1941-07-22", { last: true }).news.map((item) => item.line), ["b"]);
  assert.equal(forcesForecastBetween(null, "a", "b"), null);
});

test("the segmented skip hands each segment its own", () => {
  const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  assert.match(gameplay, /forcesForecastBetween\(variables\.forcesForecast, state\.segmentOrigin, segmentTarget, \{ last: isFinalSegment \}\)/);
  assert.match(gameplay, /forces: segmentForces\?\.news/);
  assert.match(gameplay, /\.\.\.\(segmentForces \? \{ forcesForecast: segmentForces \} : \{\}\),/);
});
