/*! Open Historia — where places on the map are on the screen, as the map is now: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/mapScreen.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mapScreenStore, nearLng, screenOf } from "./mapScreen.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8").replace(/\r\n/g, "\n");

// A flat map: so many px a degree at zoom 0, twice as many each zoom more, about its middle.
const flatMap = () => {
  const view = { lng: 10, lat: 50, zoom: 4, bearing: 0, pitch: 0, width: 800, height: 600 };
  const told = { move: new Set(), resize: new Set() };
  const scale = () => 2 ** view.zoom;
  return {
    view,
    told,
    getCenter: () => ({ lng: view.lng, lat: view.lat }),
    getZoom: () => view.zoom,
    getBearing: () => view.bearing,
    getPitch: () => view.pitch,
    getContainer: () => ({ clientWidth: view.width, clientHeight: view.height }),
    getProjection: () => ({ type: "mercator" }),
    project: ([lng, lat]) => ({ x: view.width / 2 + (lng - view.lng) * scale(), y: view.height / 2 - (lat - view.lat) * scale() }),
    on: (kind, tell) => told[kind].add(tell),
    off: (kind, tell) => told[kind].delete(tell),
    // (The map zoomed, as a wheel zooms it: it says so to those listening.)
    zoomTo(zoom) {
      view.zoom = zoom;
      for (const tell of told.move) tell();
    },
  };
};

test("a place is where the screen has it as the map is now, at the copy of it nearest the middle", () => {
  const map = flatMap();
  assert.deepEqual(screenOf(map)([10, 50]), [400, 300]);
  assert.deepEqual(screenOf(map)([12, 49]), [432, 316]);
  assert.deepEqual(screenOf(map)([12 - 360, 49]), [432, 316], "a world away is the same place");
  assert.equal(nearLng(-175, 170), 185);
  assert.equal(nearLng(185, -170), -175);
});

test("the screen is a new one whenever the view changes, and the same one while it does not", () => {
  // "after drawing a line on the map zooming in or out doesnt keep the line in the right place on the map" (the
  // owner, 2026-11-26). The line waiting on the map was worked out from the map object alone, which the React
  // compiler kept as it was first worked out: the same object, however far the map was zoomed under it.
  const map = flatMap();
  const store = mapScreenStore(map);
  const before = store.read();
  assert.equal(store.read(), before, "nothing changed: the same screen, and nothing drawn again");
  let told = 0;
  const stop = store.subscribe(() => {
    told += 1;
  });
  map.zoomTo(6);
  assert.equal(told, 1, "a zoom is told");
  const after = store.read();
  assert.notEqual(after, before, "and gives another screen");
  assert.deepEqual(after([12, 49]), [528, 364], "where the place is now");
  assert.deepEqual(before([12, 49]), [528, 364], "(a screen read is the map as it is when asked)");
  // Moved, turned, tilted, resized: each is another view.
  for (const change of [{ lng: 11 }, { bearing: 30 }, { pitch: 40 }, { width: 900 }]) {
    const was = store.read();
    Object.assign(map.view, change);
    assert.notEqual(store.read(), was, JSON.stringify(change));
  }
  stop();
  assert.equal(map.told.move.size + map.told.resize.size, 0, "and nothing is left listening");
});

test("what the war room draws over the map is worked out from the screen as the map is now, never from the map alone", () => {
  for (const file of ["ForcesTools.jsx", "WarRoomTools.jsx"]) {
    const text = read(file);
    assert.match(text, /import \{[^}]*useMapScreen[^}]*\} from "\.\/mapScreen\.js";/, file);
    assert.match(text, /const shownAt = screen;/, `${file}: what is drawn is placed by the screen`);
    assert.doesNotMatch(text, /setMoved|const middle = map\.getCenter\(\)\.lng;/, `${file}: no count of moves that nothing reads, no middle read off the map alone`);
    // Everything drawn after the handlers is drawn through the screen: the map is asked where a place is only in the
    // pointer's handlers, when the pointer moves.
    const drawn = text.slice(text.indexOf("const container = map?.getContainer?.()"));
    assert.doesNotMatch(drawn, /map\.project\(/, `${file}: nothing drawn is placed by the map itself`);
  }
});
