/*! Open Historia — the map as the mods' sprites are told of it: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/ui/mapBridge.test.js
//
// The globe's camera is a model (mapBridge.js says of what): these hold it to
// what a globe must do. A place on the ground under the camera is in the
// middle; the limb is where the horizon is, nearer than a quarter of the way
// round because the camera is not infinitely far; a place high up is seen past
// it; the bearing turns the picture and the pitch tips it.

import test from "node:test";
import assert from "node:assert/strict";

import { EARTH_KM } from "../language/stageEngine.js";
import { circleRing, createMapBridge, drawingFeatures, globeView, greatCircleLine, liveModMap, mapSpriteHost, modDrawings, paintedRegions, projectOnGlobe, registerModMap, setModDrawings, subscribeMapClicks, subscribeMapMoves, subscribeModDrawings } from "./mapBridge.js";

const near = (a, b, within = 1e-6) => Math.abs(a - b) <= within;

test("the globe's camera: the middle, the horizon, and a height that is seen past it", () => {
  // Zoom 1 (a world 1024 across), a view 800 high, MapLibre's own field of view.
  const view = globeView({ lat: 0, lon: 0, height: 800, worldSize: 1024 });
  assert.ok(near(view.radiusPx, 1024 / (2 * Math.PI)));
  const middle = projectOnGlobe(view, 0, 0);
  assert.ok(near(middle.x, 0) && near(middle.y, 0) && middle.visible);
  // East is right, north is up.
  assert.ok(projectOnGlobe(view, 0, 10).x > 0 && near(projectOnGlobe(view, 0, 10).y, 0));
  assert.ok(projectOnGlobe(view, 10, 0).y > 0 && near(projectOnGlobe(view, 10, 0).x, 0));
  // Near the middle a degree is the pixels the map gives it: the radius times the angle.
  assert.ok(near(projectOnGlobe(view, 0, 1).x, view.radiusPx * Math.sin(Math.PI / 180), 0.1));
  // The horizon: where the line from the camera touches the sphere.
  const eyeDistance = Math.hypot(...view.eye);
  const horizon = (Math.acos(1 / eyeDistance) * 180) / Math.PI;
  assert.ok(horizon > 60 && horizon < 90, String(horizon));
  assert.equal(projectOnGlobe(view, 0, horizon - 0.5).visible, true);
  assert.equal(projectOnGlobe(view, 0, horizon + 0.5).visible, false);
  assert.equal(projectOnGlobe(view, 0, 180).visible, false);
  // High up, a place is seen further round: by the angle its own horizon adds.
  const altitude = 20000;
  const further = (Math.acos(1 / (1 + altitude / EARTH_KM)) * 180) / Math.PI;
  assert.equal(projectOnGlobe(view, 0, horizon + further - 0.5, altitude).visible, true);
  assert.equal(projectOnGlobe(view, 0, horizon + further + 0.5, altitude).visible, false);
  // ...and stands off the limb: further from the middle than the Earth's edge is drawn.
  const limb = Math.hypot(projectOnGlobe(view, 0, horizon).x, projectOnGlobe(view, 0, horizon).y);
  const lifted = projectOnGlobe(view, 0, 90, altitude);
  assert.ok(lifted.visible && lifted.x > limb * 2, `${lifted.x} against a limb at ${limb}`);
  // Straight above the middle it is in the middle still, and nearer the camera.
  const above = projectOnGlobe(view, 0, 0, altitude);
  assert.ok(near(above.x, 0) && near(above.y, 0) && above.visible);
  // Behind the camera it is not seen at all.
  assert.equal(projectOnGlobe(view, 0, 0, 400000).visible, false);
});

test("the globe's camera: bearing turns the picture, pitch tips it, and another middle is another middle", () => {
  const turned = globeView({ lat: 0, lon: 0, bearing: 90, height: 800, worldSize: 1024 });
  // With east at the top, a place to the east is up and one to the north is on the left.
  assert.ok(projectOnGlobe(turned, 0, 10).y > 0 && near(projectOnGlobe(turned, 0, 10).x, 0));
  assert.ok(projectOnGlobe(turned, 10, 0).x < 0);
  const flat = globeView({ lat: 0, lon: 0, height: 800, worldSize: 4096 });
  const tipped = globeView({ lat: 0, lon: 0, pitch: 50, height: 800, worldSize: 4096 });
  // Tipped back, the ground ahead is squeezed and a height over the middle stands up the screen.
  assert.ok(projectOnGlobe(tipped, 5, 0).y < projectOnGlobe(flat, 5, 0).y);
  assert.ok(near(projectOnGlobe(flat, 0, 0, 500).y, 0));
  assert.ok(projectOnGlobe(tipped, 0, 0, 500).y > 20);
  assert.ok(near(projectOnGlobe(tipped, 0, 0).y, 0));
  const vienna = globeView({ lat: 48.2, lon: 16.4, height: 800, worldSize: 2048 });
  const there = projectOnGlobe(vienna, 48.2, 16.4);
  assert.ok(near(there.x, 0) && near(there.y, 0) && there.visible);
  assert.ok(near(vienna.radiusPx, 2048 / (2 * Math.PI) / Math.cos((48.2 * Math.PI) / 180)), "the globe is drawn larger the further from the equator the view is, as MapLibre draws it");
  assert.equal(projectOnGlobe(vienna, -48.2, -163.6).visible, false, "the other side of the world");
});

test("lines go the short way and bend; circles are rings of their size; both cross the date line in one piece", () => {
  const line = greatCircleLine({ lat: 48, lon: 16 }, { lat: 40, lon: -74 });
  assert.deepEqual([line[0], line.at(-1)], [[16, 48], [-74, 40]]);
  assert.ok(line.length > 20 && Math.max(...line.map(([, lat]) => lat)) > 50, "over the north Atlantic, north of both its ends");
  const over = greatCircleLine({ lat: 0, lon: 170 }, { lat: 0, lon: -170 });
  assert.ok(over.every(([lon]) => lon >= 170 && lon <= 190), JSON.stringify(over));
  assert.deepEqual(greatCircleLine({ lat: 1, lon: 1 }, { lat: 1, lon: 1 }), [[1, 1], [1, 1]]);
  const ring = circleRing({ lat: 0, lon: 179 }, 500);
  assert.equal(ring.length, 73);
  assert.deepEqual(ring[0], ring.at(-1));
  const degrees = (500 / EARTH_KM) * (180 / Math.PI);
  assert.ok(ring.every(([lon, lat]) => near(Math.hypot(lon - 179, lat), degrees, 0.05)), "every point 500 km out, none thrown round the world");
  const shapes = drawingFeatures(new Map([
    ["a", [{ name: "l", kind: "line", from: { lat: 0, lon: 0 }, to: { lat: 0, lon: 10 }, colour: "#FF0000", width: 4 }, { name: "Tyrol", kind: "region", colour: "#00FF00" }]],
    ["b", [{ name: "c", kind: "circle", at: { lat: 0, lon: 0 }, km: 100, colour: "#0000FF" }]],
  ]));
  assert.deepEqual(shapes.features.map((feature) => [feature.properties.mod, feature.geometry.type, feature.properties.colour, feature.properties.width]), [["a", "LineString", "#FF0000", 4], ["b", "Polygon", "#0000FF", 2]]);
});

test("painted regions: by the ids their names stand for, a region's own colour over its country's, the later mod's over the earlier's", () => {
  const ids = { "country:austria": ["AUT.1", "AUT.2", "AUT.3"], "region:tyrol": ["AUT.2"], "region:nowhere": [] };
  const idsOf = (kind, name) => ids[`${kind}:${name.toLowerCase()}`] ?? [];
  assert.deepEqual(paintedRegions(new Map([
    ["a", [{ name: "Tyrol", kind: "region", colour: "#00FF00" }, { name: "Austria", kind: "country", colour: "#FF0000" }, { name: "Nowhere", kind: "region", colour: "#123456" }, { name: "l", kind: "line" }]],
  ]), idsOf), [["#FF0000", ["AUT.1", "AUT.3"]], ["#00FF00", ["AUT.2"]]]);
  assert.deepEqual(paintedRegions(new Map([
    ["a", [{ name: "Austria", kind: "country", colour: "#FF0000" }]],
    ["b", [{ name: "Tyrol", kind: "region", colour: "#0000FF" }]],
  ]), idsOf), [["#FF0000", ["AUT.1", "AUT.3"]], ["#0000FF", ["AUT.2"]]]);
  assert.deepEqual(paintedRegions(new Map(), idsOf), []);
});

test("with no map every answer is nowhere; a map handed in is asked, hears its moves and clicks, and is let go", () => {
  const bridge = createMapBridge({ placeOf: (kind, name) => (kind === "country" && name === "Austria" ? { lat: 47, lon: 14 } : null) });
  assert.equal(liveModMap(), null);
  assert.equal(bridge.project(0, 0, 0), null);
  assert.equal(bridge.unproject(0, 0), null);
  assert.equal(bridge.camera(), null);
  assert.equal(bridge.flyTo(1, 2, 3), 0);
  assert.equal(mapSpriteHost(), null);
  bridge.lookAt(1, 2);
  assert.deepEqual(bridge.placeOf("country", "Austria"), { lat: 47, lon: 14 });
  // A map as the page's is, as far as this goes.
  const handlers = new Map();
  const jumps = [];
  const map = {
    on: (type, handler) => handlers.set(type, handler),
    off: (type, handler) => handlers.get(type) === handler && handlers.delete(type),
    getCenter: () => ({ lat: 10, lng: 380 }),
    getZoom: () => 3,
    getProjection: () => ({ type: "mercator" }),
    jumpTo: (to, data) => jumps.push([to, data]),
  };
  const heard = [];
  let moves = 0;
  const stopClicks = subscribeMapClicks((click) => heard.push(click));
  const stopMoves = subscribeMapMoves(() => { moves += 1; });
  const letGo = registerModMap(map, { whatIsAt: () => ({ country: "Austria", region: "Tyrol" }) });
  assert.equal(liveModMap(), map);
  assert.deepEqual(bridge.camera(), { lat: 10, lon: 20, zoom: 3, globe: false });
  handlers.get("move")();
  handlers.get("click")({ point: { x: 1, y: 2 }, lngLat: { lat: 47.2, lng: 371.4 } });
  assert.equal(moves, 1);
  assert.equal(heard.length, 1);
  assert.deepEqual([heard[0].lat, Math.round(heard[0].lon * 10) / 10, heard[0].country, heard[0].region], [47.2, 11.4, "Austria", "Tyrol"]);
  bridge.lookAt(48, 16);
  // Marked as a mod's move, so the globe's idle spin waits after it (GlobeEffects.jsx).
  assert.deepEqual(jumps, [[{ center: [16, 48] }, { ohModCamera: true }]]);
  letGo();
  stopClicks();
  stopMoves();
  assert.equal(liveModMap(), null);
  assert.equal(handlers.size, 0, "it listens to nothing once let go");
});

test("a mod moves the camera at most once every half second, and never while the player has the map in hand", async () => {
  const { PLAYER_QUIET_MS } = await import("./mapBridge.js");
  let now = 1000;
  const bridge = createMapBridge({ clock: () => now });
  const handlers = new Map();
  const moves = [];
  const map = {
    on: (type, handler) => handlers.set(type, handler),
    off: (type, handler) => handlers.get(type) === handler && handlers.delete(type),
    getCenter: () => ({ lat: 0, lng: 0 }),
    getZoom: () => 3,
    getProjection: () => ({ type: "mercator" }),
    jumpTo: (to) => moves.push(["jump", to.center]),
    flyTo: (to) => moves.push(["fly", to.center]),
  };
  const letGo = registerModMap(map, { clock: () => now });
  // A script that looks somewhere every frame moves the camera twice a second at most.
  for (let frame = 0; frame < 30; frame += 1) {
    bridge.lookAt(10, 20, "orbit");
    now += 33;
  }
  assert.equal(moves.length, 2, JSON.stringify(moves));
  // Each mod is spaced on its own.
  bridge.lookAt(1, 2, "other");
  assert.equal(moves.length, 3);
  // The player takes the map: nothing moves it until it stands still again, and a while after.
  now += 1000;
  handlers.get("dragstart")({ type: "dragstart", originalEvent: {} });
  bridge.lookAt(5, 5, "orbit");
  assert.equal(bridge.flyTo(5, 5, 4, "other"), 0);
  assert.equal(moves.length, 3);
  handlers.get("moveend")({ type: "moveend" });
  assert.equal(bridge.flyTo(40, 40, 4, "other"), 0, "not at once after the player lets go");
  now += PLAYER_QUIET_MS + 1;
  assert.ok(bridge.flyTo(40, 40, 4, "other") > 0);
  assert.equal(moves.at(-1)[0], "fly");
  // A wheel or a pinch is the player's too; a flight with no event of the page (a mod's own) is not.
  now += 1000;
  handlers.get("zoomstart")({ type: "zoomstart" });
  bridge.lookAt(7, 7, "orbit");
  assert.equal(moves.length, 5);
  handlers.get("zoomstart")({ type: "zoomstart", originalEvent: {} });
  now += 1000;
  bridge.lookAt(8, 8, "orbit");
  assert.equal(moves.length, 5);
  handlers.get("moveend")({ type: "moveend" });
  letGo();
});

// Review of 2026-12-08: the player's hold ended on every moveend, so "forever: look at" snapped the
// view back half a second after the player let go; and a mod could cut off the game's own flight.
test("after the player moves the map, no mod moves it until the player has left it alone for a while; a flight of the game's own is never cut off", async () => {
  const { PLAYER_QUIET_MS } = await import("./mapBridge.js");
  assert.ok(PLAYER_QUIET_MS >= 3000, "several seconds");
  let now = 0;
  const bridge = createMapBridge({ clock: () => now });
  const handlers = new Map();
  const moves = [];
  const map = {
    on: (type, handler) => handlers.set(type, handler),
    off: (type, handler) => handlers.get(type) === handler && handlers.delete(type),
    getCenter: () => ({ lat: 0, lng: 0 }),
    getZoom: () => 3,
    getProjection: () => ({ type: "mercator" }),
    jumpTo: (to) => moves.push(to.center),
    flyTo: (to) => moves.push(to.center),
  };
  const letGo = registerModMap(map, { clock: () => now });
  // A pan, each move of it the player's; the map stands still; a script looks somewhere every frame.
  handlers.get("dragstart")({ type: "dragstart", originalEvent: {} });
  for (let step = 0; step < 10; step += 1) {
    handlers.get("move")({ type: "move", originalEvent: {} });
    now += 16;
  }
  handlers.get("moveend")({ type: "moveend", originalEvent: {} });
  const letGoAt = now;
  while (now < letGoAt + PLAYER_QUIET_MS - 50) {
    bridge.lookAt(10, 20, "pinned");
    now += 33;
  }
  assert.equal(moves.length, 0, "the view stays where the player left it");
  // The glide after a fling is the player's too: it counts as their input.
  handlers.get("move")({ type: "move", originalEvent: {} });
  now += PLAYER_QUIET_MS - 100;
  bridge.lookAt(10, 20, "pinned");
  assert.equal(moves.length, 0);
  // A wheel turn, with no drag, counts as well.
  now += 200;
  handlers.get("wheel")({ type: "wheel", originalEvent: {} });
  now += 100;
  bridge.lookAt(10, 20, "pinned");
  assert.equal(moves.length, 0);
  // Left alone long enough, the mod may move it again.
  now += PLAYER_QUIET_MS;
  bridge.lookAt(10, 20, "pinned");
  assert.equal(moves.length, 1);
  // The game flies somewhere itself ("go to"): no mod cuts it off while it flies.
  now += 1000;
  handlers.get("movestart")({ type: "movestart" });
  bridge.lookAt(1, 1, "pinned");
  assert.equal(bridge.flyTo(1, 1, 3, "other"), 0);
  assert.equal(moves.length, 1);
  handlers.get("moveend")({ type: "moveend" });
  now += 1000;
  bridge.lookAt(1, 1, "pinned");
  assert.equal(moves.length, 2, "once it has landed");
  // A mod's own flight is not the game's: it starts with the mod's mark.
  handlers.get("movestart")({ type: "movestart", ohModCamera: true });
  now += 1000;
  bridge.lookAt(2, 2, "other");
  assert.equal(moves.length, 3);
  letGo();
});

test("a mod's drawings are kept by mod, told of when they change, and taken away", () => {
  let told = 0;
  const stop = subscribeModDrawings(() => { told += 1; });
  setModDrawings("a", [{ name: "x", kind: "region", colour: "#FFFFFF" }]);
  setModDrawings("b", []);
  assert.equal(told, 1, "nothing taken away from a mod that had nothing is no change");
  assert.deepEqual([...modDrawings().keys()], ["a"]);
  setModDrawings("a", []);
  assert.equal(told, 2);
  assert.equal(modDrawings().size, 0);
  stop();
});

test("a height is drawn eased: low orbits near their own height, every orbit in order and under the ceiling", async () => {
  const { drawnAltitudeKm, DRAWN_CEILING_KM } = await import("./mapBridge.js");
  assert.equal(drawnAltitudeKm(0), 0);
  assert.equal(drawnAltitudeKm(-50), 0);
  assert.ok(drawnAltitudeKm(400) > 300 && drawnAltitudeKm(400) < 400, "a low orbit keeps about its height");
  const orbits = [400, 2000, 20200, 35786, 384400];
  for (let at = 1; at < orbits.length; at += 1) assert.ok(drawnAltitudeKm(orbits[at]) > drawnAltitudeKm(orbits[at - 1]), "higher is drawn higher");
  for (const km of orbits) assert.ok(drawnAltitudeKm(km) < DRAWN_CEILING_KM);
  // Seen at zoom 3.5 (the camera ~1.17 radii over the ground), a geostationary satellite is drawn in front of the camera, over the ground.
  const view = globeView({ lat: 0, lon: 0, height: 720, worldSize: 512 * 2 ** 3.5, focal: 1080 });
  const geo = projectOnGlobe(view, 20, 0, drawnAltitudeKm(35786));
  assert.ok(geo.visible && Math.abs(geo.y) < 720, `drawn ${geo.y} px from the middle`);
});
