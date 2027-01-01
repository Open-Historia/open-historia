/*! Open Historia — ownership hand-off under style changes. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { fillStateOperations, finishRegionFill, restoreBoundarySnapshot } from "./fillStateDiff.js";

test("the hand-off retries the whole region when only one of its two layers receives the colour", () => {
  const sources = [{ source: "base" }, { source: "repaired" }];
  const target = new Map([["coast", "gold"]]);
  for (const fault of ["missing", "throw", "style"]) {
    const applied = new Map([["coast", "blue"]]);
    let restored = false;
    const painted = [];
    const map = {
      style: true,
      getSource: name => restored || name === "base" || fault !== "missing",
      setFeatureState({ source, id }, { fillColor }) {
        if (!restored && source === "repaired" && fault === "throw") throw new Error("Style changed");
        painted.push([source, id, fillColor]);
        if (!restored && fault === "style") map.style = null;
      },
    };
    finishRegionFill(map, applied, sources, "coast", "gold");
    assert.equal(painted.length, 1);
    assert.deepEqual(fillStateOperations(target, applied), [{ kind: "set", regionId: "coast", fillColor: "gold" }]);
    restored = map.style = true;
    finishRegionFill(map, applied, sources, "coast", "gold");
    assert.deepEqual(painted.slice(1), [["base", "coast", "gold"], ["repaired", "coast", "gold"]]);
    assert.deepEqual(fillStateOperations(target, applied), []);
  }
});

test("a late boundary fallback uses today's geometry and leaves a replacement source alone", async () => {
  const cache = new Map([["a", { id: "a" }]]);
  const recorded = [];
  const source = { setData: data => recorded.push(data.features) };
  const ref = { current: { boundary: source } };
  const map = { style: true, getSource: () => ref.current.boundary };
  const retry = () => restoreBoundarySnapshot(map, ref, source, cache);
  cache.set("a", { id: "a", owner: "New" });
  retry();
  assert.deepEqual(recorded, [[{ id: "a", owner: "New" }]]);
  ref.current.boundary = { setData: () => assert.fail() };
  retry();
  assert.equal(recorded.length, 1);
  ref.current.boundary = source;
  source.setData = () => Promise.reject(new Error("Removed"));
  retry();
  await Promise.resolve();
  assert.equal(ref.current.boundary, null);
  ref.current.boundary = source;
  retry();
  const newer = {};
  ref.current.boundary = newer;
  await Promise.resolve();
  assert.equal(ref.current.boundary, newer);
});
