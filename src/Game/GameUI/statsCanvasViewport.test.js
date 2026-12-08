import test from "node:test";
import assert from "node:assert/strict";
import { fitStatsCanvasScale } from "./statsCanvasViewport.js";

test("Fit reduces magnification on a short desktop workspace even when width is abundant", () => {
  const short = fitStatsCanvasScale(700, 985, 524);
  assert.ok(short >= .8 && short <= 1);
  assert.equal(fitStatsCanvasScale(700, 2400, 524), short);
});

test("Fit retains the large-monitor presentation with sufficient height", () => {
  assert.equal(fitStatsCanvasScale(700, 2400, 980), 1.5);
  assert.equal(fitStatsCanvasScale(700, 1000, 980), 1000 / 700);
});

test("Fit respects panel width and bounded editor zoom without shrinking long documents", () => {
  assert.equal(fitStatsCanvasScale(900, 630, 1000), .7);
  assert.equal(fitStatsCanvasScale(360, 1000, 600), 1);
  assert.equal(fitStatsCanvasScale(700, 100, 200), .5);
});
