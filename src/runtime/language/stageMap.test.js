/*! Open Historia — a mod's sprites on the map: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/stageMap.test.js
//
// "Would it be possible to get it so people can mod with the map too? ... say,
// would it be possible for example for someone to make it so in globe mode
// there are satellites orbiting the earth?" (the owner, 2026-12-08). A sprite
// may be on the map, at a latitude, a longitude and an altitude; the engine
// asks the page where that is on the screen, and whether it is to be seen. The
// first test is that satellite, flown round a globe the test stands in for.

import test from "node:test";
import assert from "node:assert/strict";

import { EARTH_KM, MAX_ALTITUDE_KM, MAX_DRAWN_SHAPES, MAX_PAINTED, MAX_STRIKES, STRIKE_BLAST_SECONDS, alongGreatCircle, bearingTo, boardMap, createStageEngine, greatCircleKm, mapPlace, normalLongitude, solidPictures } from "./stageEngine.js";
import { parseProgramText, printProgramText } from "./text.js";
import { KINDS, WAIT_OPS, WRITE_OPS } from "./vocabulary.js";
import { blankMod, modWorldChanges, normalizeMod } from "./mods.js";

const stageProgram = (text) => {
  const parsed = parseProgramText(text, { kind: "stage" });
  assert.equal(parsed.ok, true, parsed.error?.message);
  return parsed.program;
};
const costume = (picture) => [{ name: "look", picture }];
const PICS = solidPictures({ dot: { width: 10, height: 10 }, box: { width: 40, height: 40 } });
const rad = (degrees) => (degrees * Math.PI) / 180;

// A globe seen from far off (no perspective), `radius` pixels across its half: the camera looks
// straight down at (lat, lon). A place is hidden where the Earth's disc is in front of it.
const globe = (camera = { lat: 0, lon: 0, zoom: 1 }, radius = 200) => {
  const calls = { flown: [], looked: [] };
  return {
    camera: () => ({ ...camera, globe: true }),
    calls,
    turn: (lat, lon) => Object.assign(camera, { lat, lon }),
    project: (lat, lon, altitude = 0) => {
      const r = 1 + altitude / EARTH_KM;
      const dLon = rad(lon - camera.lon);
      const x = r * Math.cos(rad(lat)) * Math.sin(dLon);
      const y = r * (Math.cos(rad(camera.lat)) * Math.sin(rad(lat)) - Math.sin(rad(camera.lat)) * Math.cos(rad(lat)) * Math.cos(dLon));
      const z = r * (Math.sin(rad(camera.lat)) * Math.sin(rad(lat)) + Math.cos(rad(camera.lat)) * Math.cos(rad(lat)) * Math.cos(dLon));
      return { x: x * radius, y: y * radius, visible: z > 0 || Math.hypot(x, y) > 1 };
    },
    // (Enough for the tests: only near the middle, where the globe is all but flat.)
    unproject: (x, y) => (Math.hypot(x, y) <= radius ? { lat: camera.lat + (Math.asin(y / radius) * 180) / Math.PI, lon: camera.lon + (Math.asin(x / radius) * 180) / Math.PI } : null),
    placeOf: (kind, name) => ({ "country:austria": { lat: 47.6, lon: 14.1 }, "region:tyrol": { lat: 47.2, lon: 11.4 } })[`${kind}:${name.toLowerCase()}`] ?? null,
    flyTo: (lat, lon, zoom) => {
      calls.flown.push([lat, lon, zoom]);
      Object.assign(camera, { lat, lon, zoom });
      return 99;
    },
    lookAt: (lat, lon) => {
      calls.looked.push([lat, lon]);
      Object.assign(camera, { lat, lon });
    },
  };
};
const spriteOf = (engine, name) => engine.snapshot().sprites.find((entry) => entry.name === name);

test("a satellite orbits the globe: it goes round with the map, is hidden behind the Earth, and its height keeps it in sight longer", () => {
  const orbit = (altitude) => stageProgram(`when green flag {
  goToPlace("myself", 0, 0)
  setAltitude("myself", ${altitude})
  forever {
    changeLongitude("myself", 2)
  }
}`);
  const map = globe();
  const engine = createStageEngine({
    stage: { sprites: [
      { name: "Satellite", costumes: costume("dot"), program: orbit(20000) },
      { name: "Lorry", costumes: costume("dot"), program: orbit(0) },
    ] },
    pictures: PICS,
    map,
  });
  engine.start();
  const seen = { Satellite: [], Lorry: [] };
  const longitudes = [];
  for (let frame = 0; frame < 180; frame += 1) {
    engine.tick();
    for (const name of ["Satellite", "Lorry"]) seen[name].push(spriteOf(engine, name).shown);
    longitudes.push(spriteOf(engine, "Satellite").map.lon);
  }
  // Once round: 180 frames of two degrees.
  assert.ok(longitudes.every((lon) => lon >= -180 && lon <= 180), "the longitude comes round, never past 180");
  assert.equal(Math.round(longitudes.at(-1)), 2, "once round, and a step more");
  const hidden = (name) => seen[name].filter((shown) => !shown).length;
  assert.ok(hidden("Lorry") >= 85 && hidden("Lorry") <= 91, `the one on the ground is behind the Earth for half the way round (${hidden("Lorry")})`);
  assert.ok(hidden("Satellite") > 0 && hidden("Satellite") < hidden("Lorry") / 2, `the one high up is hidden for far less of it (${hidden("Satellite")})`);
  // At its height it stands off the ground: four times the Earth's half-width out from the middle at the limb.
  const engineAtLimb = createStageEngine({ stage: { sprites: [{ name: "S", costumes: costume("dot"), map: { lat: 0, lon: 90, altitude: EARTH_KM } }] }, pictures: PICS, map: globe() });
  engineAtLimb.start();
  assert.equal(Math.round(spriteOf(engineAtLimb, "S").x), 400, "one Earth radius up, at the limb, is two radii from the middle");
  // The values a script reads.
  const reads = createStageEngine({
    stage: { sprites: [{ name: "S", costumes: costume("dot"), map: { lat: 10, lon: 20, altitude: 400 } }, { name: "T", costumes: costume("dot"), map: { lat: 10, lon: 21, altitude: 0 } }, { name: "Screen", costumes: costume("dot") }] },
    programs: [{ id: "p", program: stageProgram(`var place = ""
var on = false
var off = true
var km = 0
var globe = false
var zoom = 0
when green flag {
  place = join(spriteLatitude("S"), join(" ", join(spriteLongitude("S"), join(" ", spriteAltitude("S")))))
  on = onMap("S")
  off = onMap("Screen")
  km = roundOff(distanceKm("S", "T"))
  globe = mapIsGlobe()
  zoom = mapZoom() + mapLatitude() + mapLongitude()
}`) }],
    pictures: PICS,
    map: globe({ lat: 0, lon: 0, zoom: 2.5 }),
  });
  reads.start();
  assert.deepEqual(reads.variables("p"), { place: "10 20 400", on: true, off: false, km: 110, globe: true, zoom: 2.5 });
});

test("a sprite on the map moves on the screen when the map does, with no script, and is touched and clicked where it shows", () => {
  const map = globe();
  const engine = createStageEngine({
    stage: { sprites: [
      { name: "City", costumes: costume("box"), map: { lat: 0, lon: 0, altitude: 0 }, program: stageProgram('var clicks = 0\nwhen this sprite clicked {\n  clicks += 1\n}') },
      { name: "Cursor", costumes: costume("dot"), x: 3, y: 3 },
    ] },
    pictures: PICS,
    map,
    programs: [{ id: "p", program: stageProgram('var touch = false\nvar far = 0\nwhen frame {\n  touch = touching("City", "Cursor")\n  far = distanceTo("City", "Cursor")\n}') }],
  });
  engine.start();
  engine.tick();
  assert.deepEqual([spriteOf(engine, "City").x, spriteOf(engine, "City").y], [0, 0]);
  assert.equal(engine.variables("p").touch, true);
  assert.equal(engine.hitAt(0, 0), "Cursor");
  assert.equal(engine.hitAt(-15, -15), "City");
  // The player turns the globe a quarter round: the city is at the limb, with no script having run for it.
  map.turn(0, -90);
  assert.equal(Math.round(spriteOf(engine, "City").x), 200, "the snapshot asks the map again between frames");
  engine.tick();
  assert.equal(engine.variables("p").touch, false);
  assert.equal(Math.round(engine.variables("p").far), Math.round(Math.hypot(197, 3)));
  engine.tick({ clicks: [{ x: 200, y: 0 }] });
  assert.equal(engine.variables("sprite:City").clicks, 1);
  // Turned to the far side it is not drawn, not touched and takes no click.
  map.turn(0, 180);
  engine.tick({ clicks: [{ x: 0, y: 0 }] });
  assert.equal(spriteOf(engine, "City").shown, false);
  assert.equal(spriteOf(engine, "City").wanted, true, "the mod still shows it: the Earth is in the way");
  assert.equal(engine.hitAt(0, 0), "Cursor");
  assert.equal(engine.hitAt(-15, -15), "");
  assert.equal(engine.variables("sprite:City").clicks, 1);
});

test("on and off the map: by place, by country and region, the screen's own moves, pointing, leaving, attaching", () => {
  const map = globe();
  const engine = createStageEngine({
    stage: { sprites: [{ name: "Plane", costumes: costume("dot"), x: 30, y: 0 }, { name: "Base", costumes: costume("dot") }] },
    parts: { rect: (id) => (id === "main.time.skip" ? { x: 100, y: 100, width: 50, height: 20 } : null), press: () => {} },
    programs: [{ id: "p", program: stageProgram(`when key pressed (k) if k.key == "a" {
  goToCountry("Plane", "Austria")
}
when key pressed (k) if k.key == "r" {
  goToRegion("Plane", "Tyrol")
  setAltitude("Plane", 10)
}
when key pressed (k) if k.key == "n" {
  goToCountry("Plane", "Nowhere")
  changeLatitude("Plane", 80)
}
when key pressed (k) if k.key == "s" {
  setAltitude("Plane", 5)
}
when key pressed (k) if k.key == "g" {
  goToPlace("Plane", 0, 0)
  goTo("Plane", 0, 100)
}
when key pressed (k) if k.key == "p" {
  goToPlace("Plane", 0, 0)
  pointTowardsPlace("Plane", 0, 40)
}
when key pressed (k) if k.key == "f" {
  pointTowardsPlace("Plane", 10, 179)
}
when key pressed (k) if k.key == "l" {
  goToPlace("Plane", 0, 30)
  leaveMap("Plane")
}
when key pressed (k) if k.key == "t" {
  goToPlace("Plane", 0, 30)
  attachTo("Plane", "Base")
}`) }],
    pictures: PICS,
    map,
  });
  engine.start();
  const press = (key) => {
    engine.tick({ pressed: [key] });
    return spriteOf(engine, "Plane");
  };
  assert.equal(spriteOf(engine, "Plane").map, null, "a sprite with no place on the map is a sprite of the screen, as ever");
  // One of the screen given an altitude goes onto the map where it is.
  const lifted = press("s");
  assert.equal(lifted.map.altitude, 5);
  assert.ok(Math.abs(lifted.map.lon - (Math.asin(30 / 200) * 180) / Math.PI) < 1e-9);
  assert.deepEqual(press("a").map, { lat: 47.6, lon: 14.1, altitude: 5 }, "where the map names the country; its altitude kept");
  assert.deepEqual(press("r").map, { lat: 47.2, lon: 11.4, altitude: 10 });
  // A country the map does not know moves nothing; a latitude is held at the pole.
  assert.deepEqual(press("n").map, { lat: 90, lon: 11.4, altitude: 10 });
  // The screen's own moves carry one on the map to the place under the point.
  const moved = press("g");
  assert.ok(Math.abs(moved.map.lat - 30) < 1e-6 && Math.abs(moved.map.lon) < 1e-6, JSON.stringify(moved.map));
  // Pointing: as the screen shows it; towards a place round the back, the bearing the way sets out on.
  assert.equal(press("p").direction, 90);
  const round = press("f").direction;
  assert.ok(Math.abs(round - bearingTo({ lat: 0, lon: 0 }, { lat: 10, lon: 179 })) < 1e-9 && round > 0 && round < 90, String(round));
  // Off the map it stays where it showed, a sprite of the screen again.
  const left = press("l");
  assert.equal(left.map, null);
  assert.equal(Math.round(left.x), 100);
  map.turn(0, 90);
  assert.equal(Math.round(spriteOf(engine, "Plane").x), 100, "and no longer goes with the map");
  map.turn(0, 0);
  // Attached to another, it comes off the map to follow it.
  const attached = press("t");
  assert.equal(attached.map, null);
  assert.equal(Math.round(attached.x), 100);
  // One of the game's own parts is never on the map.
  const withPart = createStageEngine({
    stage: { parts: [{ part: "main.time.skip", name: "Skip time button", map: { lat: 1, lon: 2, altitude: 3 }, program: stageProgram('when green flag {\n  goToPlace("myself", 50, 50)\n  setAltitude("myself", 9)\n}') }] },
    parts: { rect: () => ({ x: 100, y: 100, width: 50, height: 20 }), press: () => {} },
    pictures: PICS,
    map: globe(),
  });
  withPart.start();
  assert.deepEqual(withPart.snapshot().sprites, []);
  assert.equal(withPart.snapshot().parts[0].x, 0);
});

test("with no map to ask (or one that cannot say), a sprite on the map is simply not seen, and nothing breaks", () => {
  const stage = { sprites: [{ name: "S", costumes: costume("dot"), map: { lat: 5, lon: 5, altitude: 0 }, program: stageProgram('var a = 0\nwhen green flag {\n  flyTo(1, 2, 3)\n  lookAt(1, 2)\n  goToCountry("myself", "Austria")\n  a = mouseLatitude() + mapZoom() + distanceKm("myself", "mouse")\n  changeLongitude("myself", 1)\n}') }] };
  for (const map of [null, { project: () => { throw new Error("no"); }, unproject: () => ({ lat: "x" }), camera: () => null, placeOf: () => ({ lat: Number.NaN, lon: 0 }) }]) {
    const engine = createStageEngine({ stage, pictures: PICS, map });
    engine.start();
    engine.tick();
    const sprite = spriteOf(engine, "S");
    assert.equal(sprite.shown, false);
    assert.deepEqual(sprite.map, { lat: 5, lon: 6, altitude: 0 });
    assert.equal(engine.hitAt(0, 0), "");
    assert.equal(engine.variables("sprite:S").a, 0);
    assert.equal(engine.threadCount(), 0, "flying the camera nowhere is no wait");
  }
});

test("the map clicked is heard with the place and its names; the camera is flown (a wait, five seconds at most) or put somewhere", () => {
  const map = globe();
  const said = [];
  const engine = createStageEngine({
    stage: {},
    programs: [{ id: "p", program: stageProgram(`var step = 0
when map clicked (c) {
  message(join(c.region, join(" of ", join(c.country, join(" at ", join(c.lat, join(" ", c.lon)))))))
}
when map clicked (c) if c.country == "" {
  message("the sea")
}
when green flag {
  lookAt(10, 20)
  step = 1
  flyTo(48, 16, 5)
  step = 2
}
when frame {
  if mouseDown() {
    message(join(roundOff(mouseLatitude()), join(" ", roundOff(mouseLongitude()))))
  }
}`) }],
    pictures: PICS,
    map,
    onMessage: (text) => said.push(text),
  });
  engine.start();
  assert.deepEqual(map.calls.looked, [[10, 20]]);
  assert.deepEqual(map.calls.flown, [[48, 16, 5]]);
  assert.equal(engine.variables("p").step, 1, "the script waits for the camera");
  for (let frame = 0; frame < 149; frame += 1) engine.tick();
  assert.equal(engine.variables("p").step, 1);
  engine.tick();
  engine.tick();
  assert.equal(engine.variables("p").step, 2, "the page said 99 seconds: it is held to five");
  engine.hear("map_clicked", { lat: 47.2, lon: 11.4, country: "Austria", region: "Tyrol" });
  engine.hear("map_clicked", { lat: 0, lon: 500, country: "", region: "" });
  engine.hear("map_clicked", { lat: "north", lon: 1 });
  engine.tick();
  assert.deepEqual(said, ["Tyrol of Austria at 47.2 11.4", "of at 0 140", "the sea"]);
  said.length = 0;
  engine.tick({ mouse: { x: 0, y: 0, down: true } });
  assert.deepEqual(said, ["48 16"], "the place under the pointer");
  assert.equal(KINDS.stage.triggers.has("map_clicked"), true);
  assert.equal(KINDS.mod.triggers.has("map_clicked"), false);
});

test("drawings on the map: named, replaced, rubbed out, counted; colours are colours and nothing else", () => {
  const engine = createStageEngine({
    stage: {},
    programs: [{ id: "p", program: stageProgram(`var n = 0
when green flag {
  drawLine("route", 48, 16, 40, -74, "#2bc1f3", 3)
  drawLine("route", 48, 16, 35, 139, "#fff", 99)
  drawCircle("range", 48, 16, 500, "#FF0000")
  drawCircle("bad", 48, 16, 500, "red; background: url(x)")
  drawLine("", 1, 2, 3, 4, "#000000", 1)
  paintRegion("Tyrol", "#00ff00")
  paintCountry("Austria", "#112233")
  paintCountry("austria", "#445566")
}
when key pressed (k) if k.key == "e" {
  eraseDrawing("range")
  eraseDrawing("Tyrol")
}
when key pressed (k) if k.key == "x" {
  eraseAllDrawings()
}
when key pressed (k) if k.key == "m" {
  repeat 450 {
    n += 1
    drawCircle(join("c", n), 0, n, 10, "#ffffff")
    paintRegion(join("r", n), "#ffffff")
  }
}`) }],
    pictures: PICS,
    map: globe(),
  });
  engine.start();
  assert.deepEqual(engine.snapshot().drawings, [
    { name: "route", kind: "line", from: { lat: 48, lon: 16 }, to: { lat: 35, lon: 139 }, colour: "#FFFFFF", width: 20 },
    { name: "range", kind: "circle", at: { lat: 48, lon: 16 }, km: 500, colour: "#FF0000" },
    { name: "Tyrol", kind: "region", colour: "#00FF00" },
    { name: "austria", kind: "country", colour: "#445566" },
  ]);
  engine.tick({ pressed: ["e"] });
  assert.deepEqual(engine.snapshot().drawings.map((entry) => entry.name), ["route", "austria"]);
  engine.tick({ pressed: ["x"] });
  assert.deepEqual(engine.snapshot().drawings, []);
  engine.tick({ pressed: ["m"] });
  const drawn = engine.snapshot().drawings;
  assert.equal(drawn.filter((entry) => entry.kind === "circle").length, MAX_DRAWN_SHAPES);
  assert.equal(drawn.filter((entry) => entry.kind === "region").length, MAX_PAINTED);
  assert.equal(engine.log().filter((line) => line.includes("drawings on the map")).length, 1, "the log says the rest were not drawn, once");
  assert.equal(engine.log().filter((line) => line.includes("painted")).length, 1);
  // Stopped, its drawings go with it.
  engine.stop();
  assert.deepEqual(engine.snapshot().drawings, []);
});

test("a strike is flown and lands: the script waits for it, then does what the mod wants; a bounded number fly at once", () => {
  const toGame = [];
  const engine = createStageEngine({
    stage: {},
    programs: [{ id: "p", program: stageProgram(`when green flag {
  strike(48, 16, 40, -74, 2, "#ff5500")
  sendToGame("landed")
}
when key pressed (k) if k.key == "q" {
  strike(0, 0, 0, 10, 0, "not a colour")
}
when key pressed (k) if k.key == "v" {
  repeat 60 {
    cloneSprite("Launcher", "")
  }
}`) }],
    pictures: PICS,
    map: globe(),
    onToGame: (text) => toGame.push(text),
  });
  engine.start();
  for (let frame = 0; frame < 30; frame += 1) engine.tick();
  const flying = engine.snapshot().strikes;
  assert.equal(flying.length, 1);
  assert.deepEqual([flying[0].from, flying[0].to, flying[0].colour, flying[0].blast], [{ lat: 48, lon: 16 }, { lat: 40, lon: -74 }, "#FF5500", null]);
  assert.ok(Math.abs(flying[0].share - 0.5) < 0.01);
  assert.deepEqual(toGame, []);
  for (let frame = 0; frame < 31; frame += 1) engine.tick();
  assert.deepEqual(toGame, ["landed"], "it landed: the script went on");
  assert.equal(engine.snapshot().strikes[0].share, 1);
  assert.ok(engine.snapshot().strikes[0].blast > 0, "its blast spreads");
  for (let frame = 0; frame < Math.ceil(STRIKE_BLAST_SECONDS * 30) + 2; frame += 1) engine.tick();
  assert.deepEqual(engine.snapshot().strikes, []);
  // No seconds is a fifth of one; no colour is white.
  engine.tick({ pressed: ["q"] });
  assert.equal(engine.snapshot().strikes[0].colour, "#FFFFFF");
  for (let frame = 0; frame < 7; frame += 1) engine.tick();
  assert.equal(engine.snapshot().strikes[0].share, 1);
  // Forty in flight at most.
  const many = createStageEngine({
    stage: { sprites: [{ name: "Launcher", costumes: costume("dot"), program: stageProgram('when clone started {\n  strike(0, 0, 10, 10, 20, "#ffffff")\n  message("landed or refused")\n}') }] },
    programs: [{ id: "p", program: stageProgram('when green flag {\n  repeat 60 {\n    cloneSprite("Launcher", "")\n  }\n}') }],
    pictures: PICS,
    map: globe(),
    onMessage: (text) => toGame.push(text),
  });
  many.start();
  many.tick();
  assert.equal(many.snapshot().strikes.length, MAX_STRIKES);
  assert.equal(toGame.filter((text) => text === "landed or refused").length, 60 - MAX_STRIKES, "the ones refused carry straight on");
  assert.equal(many.log().filter((line) => line.includes("strikes in flight")).length, 1);
  assert.equal(WAIT_OPS.has("strike") && WAIT_OPS.has("flyTo"), true);
});

test("none of it changes the world: a mod of map sprites, drawings and strikes stays display-only", () => {
  const words = ["goToPlace", "setAltitude", "changeLongitude", "changeLatitude", "goToCountry", "goToRegion", "leaveMap", "pointTowardsPlace", "flyTo", "lookAt", "drawLine", "drawCircle", "paintRegion", "paintCountry", "eraseDrawing", "eraseAllDrawings", "strike"];
  for (const word of words) {
    assert.equal(KINDS.stage.statements.has(word), true, word);
    assert.equal(KINDS.mod.statements.has(word), false, word);
    assert.equal(WRITE_OPS.has(word), false, word);
  }
  for (const value of ["spriteLatitude", "spriteLongitude", "spriteAltitude", "onMap", "distanceKm", "mapIsGlobe", "mapZoom", "mapLatitude", "mapLongitude", "mouseLatitude", "mouseLongitude"]) {
    assert.equal(KINDS.stage.values.has(value), true, value);
    assert.equal(KINDS.mod.values.has(value), false, value);
  }
  // What a strike does where it lands is the mod's game side's, and that is a change of the world.
  assert.equal(KINDS.mod.statements.has("damageUnitsNear") && WRITE_OPS.has("damageUnitsNear"), true);
  assert.equal(KINDS.stage.statements.has("damageUnitsNear"), false);
  const text = `when green flag {
  goToPlace("myself", 0, 0)
  setAltitude("myself", 20000)
  paintCountry("Austria", "#2BC1F3")
  strike(48, 16, 40, -74, 3, "#FF5500")
  forever {
    changeLongitude("myself", 2)
  }
}`;
  const mod = { ...blankMod({ name: "Orbit", author: "Ada" }), stage: { sprites: [
    { name: "Satellite", costumes: [{ name: "look", picture: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" }], map: { lat: 95, lon: 200, altitude: -5 }, program: stageProgram(text) },
    { name: "Button", costumes: [{ name: "look", picture: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" }], map: { lat: "north" } },
  ] } };
  const checked = normalizeMod(mod);
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  assert.deepEqual(modWorldChanges(checked.mod), { writes: [], aiRules: false, blocksGlobal: false });
  // Its place is held to what a place can be; one with none is a sprite of the screen.
  assert.deepEqual(checked.mod.stage.sprites[0].map, { lat: 90, lon: -160, altitude: 0 });
  assert.equal("map" in checked.mod.stage.sprites[1], false);
  // The words read back as they were written.
  assert.equal(printProgramText(checked.mod.stage.sprites[0].program).trim(), text);
});

test("the Earth's measures: distances, bearings, the way between two places, and the editor's flat board", () => {
  assert.ok(Math.abs(greatCircleKm({ lat: 0, lon: 0 }, { lat: 0, lon: 180 }) - Math.PI * EARTH_KM) < 1e-6);
  assert.ok(Math.abs(greatCircleKm({ lat: 48.2, lon: 16.4 }, { lat: 40.7, lon: -74 }) - 6800) < 60, "Vienna to New York");
  assert.equal(bearingTo({ lat: 0, lon: 0 }, { lat: 10, lon: 0 }), 0);
  assert.equal(Math.round(bearingTo({ lat: 0, lon: 0 }, { lat: 0, lon: -10 })), -90);
  const half = alongGreatCircle({ lat: 0, lon: 170 }, { lat: 0, lon: -170 }, 0.5);
  assert.ok(Math.abs(Math.abs(half.lon) - 180) < 1e-9 && Math.abs(half.lat) < 1e-9, "the short way, over the date line");
  assert.ok(alongGreatCircle({ lat: 40, lon: -100 }, { lat: 40, lon: 100 }, 0.5).lat > 75, "the short way between two places far apart bows towards the pole");
  assert.deepEqual([normalLongitude(190), normalLongitude(-190), normalLongitude(180), normalLongitude(720)], [-170, 170, 180, 0]);
  assert.deepEqual(mapPlace({ lat: 1, lon: 2, altitude: 1e9 }), { lat: 1, lon: 2, altitude: MAX_ALTITUDE_KM });
  assert.equal(mapPlace({ lat: 1 }), null);
  // The editor has no map: the world is laid flat over its board, and scripts run on that.
  const board = boardMap({ width: 1000, height: 500 });
  assert.deepEqual(board.project(45, 90, 30000), { x: 250, y: 125, visible: true });
  assert.deepEqual(board.unproject(250, 125), { lat: 45, lon: 90 });
  assert.equal(board.unproject(600, 0), null);
  assert.deepEqual(board.camera(), { lat: 0, lon: 0, zoom: 1, globe: false });
  const engine = createStageEngine({ width: 1000, height: 500, stage: { sprites: [{ name: "S", costumes: costume("dot"), map: { lat: 45, lon: 90, altitude: 500 } }] }, pictures: PICS, map: board });
  engine.start();
  assert.deepEqual([spriteOf(engine, "S").x, spriteOf(engine, "S").y, spriteOf(engine, "S").shown], [250, 125, true]);
});
