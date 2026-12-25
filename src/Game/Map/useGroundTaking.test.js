/*! Open Historia — the ground taken drawn as the troops go, frame by frame: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/useGroundTaking.test.js
//
// The hook is run as the map runs it: rendered by React in a page (jsdom), over a stand-in for the MapLibre map that
// keeps what is laid on it, with the frames stepped by hand. Its canvases are stand-ins too: what is tested is when
// it paints, which regions it holds (their own drawing left out), and when it sleeps, not the pixels.

import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const makeElement = document.createElement.bind(document);
const contextOf = () => ({
  fillStyle: "",
  globalCompositeOperation: "source-over",
  imageSmoothingEnabled: true,
  clearRect() {},
  fill() {},
  save() {},
  restore() {},
  clip() {},
  drawImage() {},
  putImageData() {},
  getImageData: (x, y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
  createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
});
document.createElement = (tag, ...rest) => (String(tag).toLowerCase() === "canvas"
  ? { width: 1, height: 1, getContext() { this.context ??= contextOf(); return this.context; } }
  : makeElement(tag, ...rest));
globalThis.Path2D = class {
  moveTo() {}
  lineTo() {}
  closePath() {}
};
// The frames, stepped by hand.
const frames = new Map();
let frameId = 0;
let clock = 1000;
globalThis.requestAnimationFrame = (callback) => {
  frameId += 1;
  frames.set(frameId, callback);
  return frameId;
};
globalThis.cancelAnimationFrame = (id) => frames.delete(id);
// Runs the frames asked for until none is (the hook sleeps) or `most` have run: how many ran.
const runFrames = (most = 60) => {
  let ran = 0;
  while (frames.size > 0 && ran < most) {
    const due = [...frames.values()];
    frames.clear();
    clock += 16;
    for (const callback of due) callback(clock);
    ran += 1;
  }
  return ran;
};

const React = (await import("react")).default;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useGroundTaking, TAKING_LAYER, TAKING_SOURCE } = await import("./useGroundTaking.js");
const { endPlaying, playingOf, steer } = await import("./forcesPlay.js");
const { resetFrontGroundForTest, setGroundHeldIds } = await import("./frontGround.js");

// The map, as far as the hook uses it: what is laid on it, the feature state `taking` of each region of the ground's
// source, how often the picture was taken in (`painted`), and the view, moved by moveTo.
const mapOf = (view) => {
  const handlers = new Map();
  const sources = new Map();
  const layers = new Set();
  const taking = new Map();
  let bounds = view;
  const map = {
    style: {},
    taking,
    painted: 0,
    on(type, listener) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(listener);
    },
    off(type, listener) {
      handlers.get(type)?.delete(listener);
    },
    moveTo(next) {
      bounds = next;
      for (const listener of handlers.get("moveend") ?? []) listener();
    },
    getBounds: () => {
      const [west, south, east, north] = bounds;
      return { getWest: () => west, getSouth: () => south, getEast: () => east, getNorth: () => north };
    },
    getZoom: () => 5,
    getSource: (id) => sources.get(id),
    addSource: (id) => sources.set(id, { setCoordinates() {}, play() { map.painted += 1; }, pause() {} }),
    removeSource: (id) => sources.delete(id),
    getLayer: (id) => (layers.has(id) ? { id } : undefined),
    addLayer: (spec) => layers.add(spec.id),
    removeLayer: (id) => layers.delete(id),
    setPaintProperty() {},
    isSourceLoaded: () => true,
    setFeatureState: ({ id }, state) => taking.set(id, state.taking),
    layers,
    sources,
  };
  return map;
};
// The engine's map: square regions, [id, west, south, east, north].
const atlasOf = (squares) => ({
  regions: squares.map(([id, west, south, east, north]) => ({ id, shapes: [{ west, south, east, north, rings: [{ xs: [west, east, east, west], ys: [south, south, north, north] }] }] })),
  indexOf: new Map(squares.map(([id], at) => [id, at])),
});
const ring = ([, west, south, east, north]) => [[west, south], [east, south], [east, north], [west, north], [west, south]];
// A run of four days in which Aland takes the whole of each region on day 1, as its troops pass it at half past.
const takingOf = (squares) => ({
  days: 4,
  regions: new Map(squares.map((square) => [square[0], [{ r: 1, n: 0, kind: "part", owner: "Aland", cells: [], shape: [[ring(square)]], reveal: { begins: 1, until: 2, timeAt: () => 1.5 } }]])),
});
// The regions' whole shapes as the map draws them, as of the run's first day: Borduria's.
const groundOf = (squares) => squares.map((square) => ({ id: square[0], key: `${square[0]}|0`, day: 0, shapes: { fills: [{ land: "Borduria", polygons: [[ring(square)]] }] } }));

const Probe = (props) => {
  useGroundTaking(props);
  return null;
};
const mount = async (props) => {
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(React.createElement(Probe, props)));
  return {
    unmount: () => act(async () => root.unmount()),
  };
};
// The clock held still at a day of the run, as it stands while an event is read (Reduce motion: it jumps there).
const holdAt = (day) => steer("run", { start: 0, end: 4, target: day, stepping: true, reduce: true });

test("the picture of the ground being taken sleeps while nothing moves: a moment held still is painted once, and painted again when the clock is moved", async () => {
  resetFrontGroundForTest();
  const squares = [["r1", 0, 10, 1, 11]];
  setGroundHeldIds(["r1"]);
  const map = mapOf([-2, 8, 3, 13]);
  holdAt(1.7);
  const shown = await mount({ map, runKey: "run", taking: takingOf(squares), ground: groundOf(squares), atlas: atlasOf(squares), colourOf: () => "#000", opacity: 0.6, drawing: true });
  const ran = runFrames();
  assert.equal(frames.size, 0, "no frame is asked for while nothing moves");
  assert.ok(ran <= 5, `it goes to sleep within a few frames: ${ran}`);
  assert.equal(map.painted, 1, "painted once");
  assert.equal(map.taking.get("r1"), true, "the region is held: its own drawing left out while the picture holds it");
  assert.ok(map.layers.has(TAKING_LAYER) && map.sources.has(TAKING_SOURCE));
  // Nothing wakes it: no frame runs, nothing is painted.
  assert.equal(runFrames(), 0);
  assert.equal(map.painted, 1);
  // The clock moved to the next event: woken, painted again, asleep again.
  await act(async () => holdAt(1.9));
  runFrames();
  assert.equal(frames.size, 0);
  assert.equal(map.painted, 2);
  await shown.unmount();
  assert.equal(map.taking.get("r1"), false, "let go when it is gone");
  assert.ok(!map.layers.has(TAKING_LAYER) && !map.sources.has(TAKING_SOURCE));
  endPlaying(playingOf("run"));
  resetFrontGroundForTest();
});

test("while the map is moved about during a run, a region whose own drawing is left out is always on the picture, across the date line too", async () => {
  resetFrontGroundForTest();
  // One region astride the 180th meridian (laid out from 179 to 181 east), one far off in the other half of the world.
  const squares = [["dateline", 179, 10, 181, 11], ["far", 60, 10, 61, 11]];
  setGroundHeldIds(squares.map(([id]) => id));
  // The view is on the date line from the west of it (in the copy of the world a turn back).
  const map = mapOf([-183, 8, -177, 13]);
  holdAt(1.7);
  const shown = await mount({ map, runKey: "run", taking: takingOf(squares), ground: groundOf(squares), atlas: atlasOf(squares), colourOf: () => "#000", opacity: 0.6, drawing: true });
  runFrames();
  assert.equal(map.taking.get("dateline"), true, "the region across the date line is on the picture, in the copy of the world in view");
  assert.notEqual(map.taking.get("far"), true, "one off the picture keeps its own drawing: never left out with nothing over it");
  // Moved to the far region: it is laid out anew, and each is held only where it is on the picture.
  map.moveTo([58, 8, 63, 13]);
  runFrames();
  assert.equal(map.taking.get("far"), true);
  assert.equal(map.taking.get("dateline"), false);
  await shown.unmount();
  endPlaying(playingOf("run"));
  resetFrontGroundForTest();
});
