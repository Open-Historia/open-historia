/*! Open Historia — the war room's Deploy Aircraft: where it is wired: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/warRoomAircraft.test.js
//
// What an air strike is and does is tested where it lives (runtime/fronts/
// airStrike.test.js; Game/AI/airStrikeTurn.test.js). This is the war room's
// hold on it: the key on the rail, the plate beside it, the click on the map
// and the ring that follows the pointer, the op sent through the war room's
// seam, the request a shared game carries, and what each player is shown.
// The components cannot be loaded under plain node, so where they are wired is
// read as text.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MAP_LAYER_ORDER } from "../Map/mapLayerOrder.js";
import { WAR_ROOM_TOOLS, closeWarRoom, getWarRoom, openWarRoom, setWarRoom, takeTool } from "../Map/warRoomStore.js";
import { airFeatures } from "../Map/warRoomMarks.js";
import { PLAYER_REQUESTS } from "../../multiplayer/game/messages.js";
import { validate } from "../../multiplayer/protocol/validate.js";
import { PUBLIC_WORLD_KEYS, projectWorld } from "../../multiplayer/host/projection.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8").replace(/\r\n/g, "\n");
const rail = read("warRoomRail.jsx");
const panel = read("warRoom.jsx");
const plate = read("warRoomAircraft.jsx");
const tools = read("../Map/WarRoomTools.jsx");
const marks = read("../Map/WarRoomMarks.jsx");
const writes = read("../../runtime/warRoomWrites.js");
const host = read("../../multiplayer/host/gameHost.js");

test("the rail has an Aircraft key beside Deploy, only where the scenario has air units", () => {
  assert.match(rail, /onClick=\{\(\) => onTool\("deploy"\)\}><DeployIcon \/><\/RailKey>\s*\{\/\*[^*]*\*\/\}\s*\{aircraft && <RailKey label="Aircraft" title="Deploy Aircraft: [^"]*" on=\{aircraftOut \|\| tool === "aircraft"\} disabled=\{wings === 0\} onClick=\{onAircraft\}>/);
  assert.match(rail, /tool === "aircraft" && <>Click what the air unit is to strike\. Its bombs fall inside the ring, on your own troops there too\./);
  // The panel: the key's plate, which shuts the fleets' (and theirs shuts it).
  assert.match(panel, /aircraft=\{aircraft\}\s*wings=\{wings\.length\}\s*aircraftOut=\{aircraftOut\}\s*onAircraft=\{\(\) => setWarRoom\(\{ aircraft: !getWarRoom\(\)\.aircraft, fleets: false \}\)\}/);
  assert.match(panel, /const aircraft = airOn\(\);/);
  // The whole world, so that a front's air arm is counted (airArmsOf reads the battlefields).
  assert.match(panel, /const wings = useMemo\(\(\) => \(aircraft \? airUnitsOf\(world, game\.country\) : \[\]\), \[aircraft, world, game\.country\]\);/);
  assert.match(panel, /\{railShown && !draft && aircraftOut && \(\s*<AircraftPlate/);
  assert.match(panel, /<AircraftList orders=\{strikesWaiting\} flown=\{strikesFlown\} names=\{wingName\} onPick=\{pickWing\} \/>/);
});

test("the plate: an air unit picked out, what it strikes, and the key that takes up the tool; a strike called off", () => {
  assert.match(plate, /export const STRIKE_KINDS = Object\.freeze\(\["troops", "structure", "city"\]\);/);
  assert.match(plate, /onClick=\{\(\) => onKind\(entry\)\}/);
  assert.match(plate, /onClick=\{onAim\}/);
  assert.match(plate, /onClick=\{\(\) => onCallOff\(wing\.id\)\}/);
  assert.match(panel, /onAim=\{\(\) => takeTool\("aircraft"\)\}/);
  assert.match(panel, /onCallOff=\{\(unit\) => orderWith\(sendAirStrikeOp, \{ op: "unairstrike", unit \}\)\}/);
  // Every outcome is said.
  for (const outcome of ["unopposed", "through", "partly", "turned back", "out of reach"]) assert.ok(plate.includes(`strike.outcome === "${outcome}"`), outcome);
  // Names are the game's own text: not translated.
  assert.match(plate, /<span data-no-translate style=\{\{ flex: 1, [^}]*\}\}>\{entry\.name\}<\/span>/);
  assert.match(plate, /const TargetName = \(\{ order \}\) => <span data-no-translate>/);
});

test("the tool: a click names what is struck, a drag moves the map, and a ring the size of the blast follows the pointer", () => {
  assert.ok(WAR_ROOM_TOOLS.includes("aircraft"));
  try {
    openWarRoom("The Front", 0);
    takeTool("aircraft");
    assert.equal(getWarRoom().tool, "aircraft");
    takeTool("aircraft");
    assert.equal(getWarRoom().tool, "pan", "taken up again, it is put down");
    setWarRoom({ aircraft: true, wing: "u1", strikeKind: "city", blast: 20 });
    assert.deepEqual([getWarRoom().aircraft, getWarRoom().wing, getWarRoom().strikeKind, getWarRoom().blast], [true, "u1", "city", 20]);
  } finally {
    closeWarRoom();
  }
  assert.deepEqual([getWarRoom().aircraft, getWarRoom().wing, getWarRoom().strikeKind], [false, "", "troops"], "shut, it forgets");
  assert.match(tools, /if \(tool === "aircraft"\) \{\s*if \(\(done\.moved \?\? 0\) >= CLICK_PX\) return;[\s\S]*?reportWarRoomWay\("aircraft", \[\[unwrapLng\(place\.lng, 0\), place\.lat\]\], \{ wing, kind: strikeKind, radius: strikeRadius \}\);/);
  assert.match(tools, /if \(tool === "aircraft"\) setAim\(ringAt\(at\(event\)\)\);/);
  assert.match(tools, /const km = Number\(getWarRoom\(\)\.blast\);/);
  assert.doesNotMatch(tools, /<circle cx=\{aim\.x\}/, "no circle follows the pointer");
  // The panel sends what was clicked: troops there, the structure or the city nearest it.
  assert.match(panel, /\} else if \(drawn === "aircraft" && extra\?\.wing && way\[0\]\) \{[\s\S]*?await orderWith\(sendAirStrikeOp, \{ \.\.\.\(await strikeAtRef\.current\(extra\.wing, extra\.kind, way\[0\]\)\), radius: strikeRadiusOf\(extra\.radius\) \}\);/);
  assert.match(panel, /return \{ op: "airstrike", unit, kind: "troops", to: \[lng, lat\], battlefield: name, target: placeNear\(lng, lat\) \};/);
  assert.match(panel, /const found = near\(strikableStructures\(world, game\.country\)\);/);
  assert.match(panel, /const country = enemies\.find\(\(name\) => chart\?\.holds\?\.\(name, Number\(city\.lng\), Number\(city\.lat\)\) === true\)/);
  // The ring is as wide as the strike radius set.
  assert.match(panel, /setWarRoom\(\{ blast: airBlast \* strikeRadiusOf\(strikeRadius\) \}\)/);
});

test("the strike spread: three keys, carried by the click, a waiting strike ordered again with it; shut, it forgets", () => {
  try {
    openWarRoom("The Front", 0);
    assert.deepEqual([getWarRoom().strikeRadius, getWarRoom().sizing], [1, false], "the default: the strike as it always was");
    setWarRoom({ strikeRadius: 0.65, sizing: true });
    assert.deepEqual([getWarRoom().strikeRadius, getWarRoom().sizing], [0.65, true]);
  } finally {
    closeWarRoom();
  }
  assert.deepEqual([getWarRoom().strikeRadius, getWarRoom().sizing], [1, false]);
  // "make it so they dont have those circles or radius stuff" (the owner, 2026-12-07): three keys, no slider, no
  // figure, and no circle anywhere.
  assert.match(plate, /\{blast > 0 && <SpreadKeys radius=\{radius\} disabled=\{radiusLocked \|\| wing\.pending\}/);
  assert.doesNotMatch(plate, /type="range"|RadiusSlider|onSizing\(true\)/);
  assert.match(panel, /locked=\{locked\}\s*radiusLocked=\{turnRunning\}/);
  assert.match(panel, /radius=\{strikeRadiusOf\(strikeRadius\)\}\s*blast=\{airBlast\}/);
  assert.match(panel, /const setStrikeRadius = \(radius\) => setWarRoom\(\{ strikeRadius: strikeRadiusOf\(radius\) \}\);/);
  // A strike waiting is ordered again at the same target with the radius set, and its own radius is shown when picked.
  assert.match(panel, /const orderStrikeRadius = async \(radius\) => \{[\s\S]*?const done = await orderWith\(sendAirStrikeOp, \{\s*op: "airstrike",\s*unit: order\.unit,\s*kind: order\.kind,\s*to: \[order\.lng, order\.lat\],[\s\S]*?radius: strikeRadiusOf\(radius\),\s*\}\);\s*if \(!done\) setWarRoom\(\{ strikeRadius: strikeRadiusOf\(order\.radius\) \}\);/);
  assert.match(panel, /if \(pickedOrderRadius > 0\) setWarRoom\(\{ strikeRadius: pickedOrderRadius \}\);/);
  // On the map a strike is a mark at its place, whatever its spread: no ring.
  const drawn = airFeatures({ orders: [{ lng: 22, lat: 0, radius: 2 }] }).features;
  assert.deepEqual(drawn.map((feature) => [feature.geometry.type, feature.properties.what]), [["Point", "aim-at"]]);
});

test("no circle of a range or a radius is drawn in the war room: a strike is a mark at its place", () => {
  // "make it so they dont have those circles or radius stuff" (the owner, 2026-12-07).
  const marks = read("../Map/WarRoomMarks.jsx");
  for (const gone of ["warroom-air-reach", "warroom-air-blast", "warroom-air-edge", "warroom-fleets-station", "airReachOf", "sizing", "strikeRadius"]) {
    assert.ok(!marks.includes(gone), `${gone} is still on the map`);
  }
  assert.match(marks, /id="warroom-air-target"/);
  const order = (id) => MAP_LAYER_ORDER.indexOf(id);
  assert.ok(order("warroom-air-target") >= 0 && order("warroom-air-reach") < 0 && order("warroom-air-blast") < 0);
  const features = read("../Map/warRoomMarks.js");
  assert.doesNotMatch(features, /ringAround|Math\.sin|Math\.cos/);
});

test("the seam: the host in a shared game, the write queue otherwise, never while a turn runs; the map read for a city", () => {
  assert.match(writes, /export const sendAirStrikeOp = async \(op, \{ turnRunning = \(\) => false, readChart = async \(\) => null \} = \{\}\) => \{/);
  assert.match(writes, /const apply = \(world, given, context\) => applyAirStrikeOp\(world, given, \{ \.\.\.context, air: activeWars\(\)\.air \}\);/);
  assert.match(writes, /const city = sent\.op === "airstrike" && sent\.kind === "city";\s*await sendHeldToMap\(sent, \{ request: "airstrike", apply, needsChart: city, needsCities: city \}, \{ turnRunning, readChart \}\);/);
  assert.equal(writes.split("if (turnRunning()) throw new Error(TURN_RUNNING_REFUSAL);").length - 1, 3, "the strike goes the fleets' way: no seam of its own");
  // The host: the seat's own country, its own map, and not in a scenario without
  // air units; in the host's one order, so a strike given while a round is
  // resolved waits behind it and is the next round's (host/worldQueue.js).
  assert.match(host, /airstrike: async \(connection, \{ op \}, seat, \{ store, hold \}\) => \{\s*const sent = cleanAirStrikeOp\(op\);/);
  assert.doesNotMatch(host, /const (?:AT_ONCE|THINKING) = new Set\(\[[^\]]*"airstrike"/, "applied in the queue, as every change to the world is");
  // (The queue's entry names the device it came from, so a player's waiting entries are bounded: host/seatBounds.js.)
  assert.match(host, /queue\.run\(message\.t, \(entry\) => apply\(entry\)(?:, \{ owner: connection\.device \})?\)/);
  assert.match(host, /applyAirStrikeOp\(world, sent, \{ player: seat\.country, date: clean\(game\?\.gameDate\), round: game\?\.round, chart, cities, air: activeWars\(\)\.air \}\)/);
});

test("a shared game carries a strike as a request of its own, held to its size; a strike waiting is its owner's to see", () => {
  const ask = (op) => validate(PLAYER_REQUESTS.airstrike, { t: "airstrike", id: "00000000000000a1", op });
  assert.equal(ask({ op: "airstrike", unit: "u1", kind: "city", to: [21, 57.5], target: "Riga", country: "Latvia" }).ok, true);
  assert.equal(ask({ op: "unairstrike", unit: "u1" }).ok, true);
  assert.equal(ask({ op: "airstrike", unit: "u1", to: [[[21]]] }).ok, false, "nothing nested past what an order has");
  assert.equal(validate(PLAYER_REQUESTS.airstrike, { t: "airstrike", id: "00000000000000a1", op: { op: "unairstrike", unit: "u1" }, extra: 1 }).ok, false, "and nothing beside it");
  assert.ok(PUBLIC_WORLD_KEYS.includes("airStrikes"), "what was struck is known to all");
  const world = {
    units: [],
    airStrikeOrders: [
      { id: "a", unit: "u1", owner: "Russia", kind: "city", lng: 24, lat: 56.9, target: "Riga", country: "Latvia" },
      { id: "b", unit: "u2", owner: "Latvia", kind: "city", lng: 30.3, lat: 59.9, target: "Saint Petersburg", country: "Russia" },
    ],
  };
  assert.deepEqual(projectWorld(world, "Latvia").airStrikeOrders.map((order) => order.id), ["b"], "where Russia's bombers are sent is Russia's to know");
});
