/*! Open Historia — the war room on the forces engine: its tools, read from the world's forces: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/forcesRoomTools.test.js
//
// What the room's tools work out before anything is sent (forcesRoomData.js): where formations withdrawn home go and
// where they are sent back to, and the rest of what its drawer reads. Pure; the components are read in
// forcesRoomWiring.test.js.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { alliesOf, armiesOf, basesOf, boundsOf, goingHome, homewardOrder, standDownRoster, sendBackOrder, warPlaces, wayFromBody } from "./forcesRoomData.js";
import { applyForcesOp } from "../../runtime/forces/ops.js";
import { emptyForces, withFormations } from "../../runtime/forces/state.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8").replace(/\r\n/g, "\n");

const TOWNS = [{ lng: 21, lat: 52.2, name: "Warszawa" }, { lng: 19.9, lat: 50.06, name: "Kraków" }];

test("withdrawn home: each formation to its country's town nearest it, by one order, and the order is known as going home", () => {
  const formations = [
    { id: "a", lng: 20.8, lat: 52.6 },
    { id: "b", lng: 20.5, lat: 52.0 },
    { id: "c", lng: 19.5, lat: 49.9 },
  ];
  const order = homewardOrder(formations, TOWNS);
  assert.deepEqual(order.units, ["a", "b", "c"]);
  assert.deepEqual(order.slots, { a: [21, 52.2], b: [21, 52.2], c: [19.9, 50.06] });
  assert.deepEqual(order.to, [21, 52.2], "its one place is the town most of them go to");
  assert.equal(order.home, "Warszawa", "named by the town, never an id");
  assert.equal(homewardOrder(formations, []), null, "a country with no town has nowhere to withdraw them to");
  assert.equal(homewardOrder([], TOWNS), null);
  assert.equal(goingHome(order, TOWNS), true);
  assert.equal(goingHome({ ...order, kind: "move" }, TOWNS), false, "a move is not a withdrawal");
  assert.equal(goingHome({ kind: "withdraw", to: [21, 52.2] }, TOWNS), false, "a fall back to a place is not going home");
  assert.equal(goingHome({ ...order, slots: { ...order.slots, c: [18, 50] } }, TOWNS), false, "every one of them to a home town");

  // It is an order the engine takes as it is: one withdrawal that gives each its own place.
  const [forces, made] = withFormations(emptyForces(), formations.map((entry) => ({ owner: "Poland", kind: "infantry", lng: entry.lng, lat: entry.lat, strength: 100 })));
  const ids = made.map((formation) => formation.id);
  const homeward = homewardOrder(made, TOWNS);
  const given = applyForcesOp(forces, { op: "order", ...homeward }, { player: "Poland", date: "1939-09-01" });
  assert.equal(given.order.kind, "withdraw");
  assert.deepEqual(Object.keys(given.order.slots).sort(), [...ids].sort());
  assert.equal(goingHome(given.order, TOWNS), true);
});

test("sent back: to where each stood before it was withdrawn; those whose place was not kept are left out", () => {
  const back = sendBackOrder(["a", "b", "c"], { a: [10, 50], b: [11, 51], z: [0, 0] });
  assert.deepEqual(back, { kind: "move", units: ["a", "b"], to: [10, 50], slots: { a: [10, 50], b: [11, 51] } });
  assert.equal(sendBackOrder(["a"], {}), null, "nobody's place kept: the withdrawal is only called off");
  assert.equal(sendBackOrder(["a"], { a: ["x", 1] }), null);
});

test("an advance being dragged reads the forces through state.js, as a world brought by the store writes them as rows", () => {
  // After any reload no arrow was drawn while one was dragged: advanceFor was handed the rows.
  const layers = read("../Map/AdvanceLayers.jsx");
  assert.match(layers, /const selectForces = \(world\) => \(world\?\.forces \? normalizeForces\(world\.forces\) : null\);/);
});

test("a way drawn with Move goes on from the formations: the places it begins with on them or behind them are let go", () => {
  const body = [{ id: "a", lng: 20, lat: 50 }, { id: "b", lng: 20.1, lat: 50 }];
  // Drawn from on top of them, eastward.
  assert.deepEqual(wayFromBody([[20.05, 50], [20.6, 50], [21.2, 50.1]], [22, 50], body), [[20.6, 50], [21.2, 50.1]]);
  // Begun a little behind them (west of them, the way going east).
  assert.deepEqual(wayFromBody([[19.4, 50], [20.8, 50]], [22, 50], body), [[20.8, 50]]);
  // Every place ahead of them is kept, and so is a way with nobody picked out.
  assert.deepEqual(wayFromBody([[20.8, 50], [21.5, 50]], [22, 50], body), [[20.8, 50], [21.5, 50]]);
  assert.deepEqual(wayFromBody([[19.4, 50]], [22, 50], []), [[19.4, 50]]);
  // A way that turns back on itself ahead of them keeps its turn.
  assert.deepEqual(wayFromBody([[21, 50], [21, 51]], [20.5, 51], body), [[21, 50], [21, 51]]);
});

test("the camera goes to an army, an order or the whole war: the box round their places, the short way round", () => {
  const [west, south, east, north] = boundsOf([[20, 50], [22, 51]], 0);
  assert.deepEqual([west, south, east, north], [20, 50, 22, 51]);
  // Astride the date line, the short way round.
  const [w, , e] = boundsOf([[179, 10], [-179, 12]], 0);
  assert.ok(Math.abs(w - 179) < 1e-9 && Math.abs(e - 181) < 1e-9, `${w} ${e}`);
  // One place: a box round it.
  const one = boundsOf([[10, 0]], 111.32);
  assert.ok(Math.abs(one[1] + 1) < 1e-9 && Math.abs(one[3] - 1) < 1e-9 && one[0] < 10 && one[2] > 10);
  assert.equal(boundsOf([]), null);
  const [forces] = withFormations(emptyForces(), [
    { owner: "Aland", kind: "infantry", lng: 1, lat: 1, strength: 100 },
    { owner: "Borduria", kind: "infantry", lng: 5, lat: 5, strength: 100 },
    { owner: "Cordonia", kind: "infantry", lng: 9, lat: 9, strength: 100 },
  ]);
  assert.deepEqual(warPlaces(forces, "Aland", ["Aland", "Borduria"]), [[1, 1], [5, 5]], "the war's sides, nobody else");
  assert.deepEqual(warPlaces(forces, "Aland"), [[1, 1]], "at peace, the player's own");
  const panel = read("forcesRoom.jsx");
  assert.match(panel, /onClick=\{\(\) => goToPlaces\(placesOf\(army\.ids\)\)\}/);
  assert.match(panel, /onClick=\{\(\) => goToPlaces\(orderPlaces\(order\)\)\}/);
  assert.match(read("../Map/ForcesTools.jsx"), /duration: motionReduced\("camera"\) \? 0 : 900,/, "the camera's motion setting is respected");
});

test("a formation is named in the room, and the player's bases are listed as the map marks them", () => {
  const formations = [
    { id: "a", lng: 20, lat: 50, mode: "station" },
    { id: "b", lng: 20.2, lat: 50, mode: "station" },
    { id: "c", lng: 30, lat: 50, mode: "station" },
    { id: "d", lng: 30.1, lat: 50, mode: "conquer" },
  ];
  assert.deepEqual(basesOf(formations), [{ ids: ["a", "b"], count: 2, at: [20.1, 50] }, { ids: ["c"], count: 1, at: [30, 50] }]);
  assert.deepEqual(basesOf([]), []);
  const panel = read("forcesRoom.jsx");
  assert.match(panel, /act\(\{ op: "name", unit: pickedBody\[0\]\.id, name: nameDraft \}\);/, "the existing op");
  assert.match(panel, /\{pickedBody\.length === 1 && \(/, "for the one picked out");
  assert.match(panel, /<Heading>Bases<\/Heading>/);
  assert.match(panel, /\{where\.town \|\| where\.region \? <Name>\{where\.town \|\| where\.region\}<\/Name> : <>A base<\/>\}/, "named by the place, never an id");
});

test("a rehearsal is drawn on the map as well as told: its gains and losses shaded, gone once the orders change", () => {
  const panel = read("forcesRoom.jsx");
  assert.match(panel, /rehearsalShade\(\{ atlas: ground\.atlas, holders: ground\.holders, before: forces \?\? \{\}, after: found\.result\.forces \?\? \{\}, flips: found\.result\.flips, player \}\)/);
  assert.match(panel, /setRehearsal\(null\);\s*setWarRoom\(\{ rehearsalShade: null \}\);/, "stale with the orders it was rehearsed for");
  // Drawn by the room's own shading layer, as the old rehearsal's was.
  assert.match(read("../Map/WarRoomLayers.jsx"), /"gained", "rgba\(96, 186, 112, 0\.42\)",\s*"lost", "rgba\(210, 53, 61, 0\.4\)",/);
});

test("Supply shades by area as the engine works it out, the enemy's cut-off ground too, with km², through the room's one shading layer", () => {
  const panel = read("forcesRoom.jsx");
  assert.match(panel, /setWarRoom\(\{ supplyShade: open \? supply\?\.shade \?\? null : null \}\);/);
  assert.match(panel, /supplyKm2=\{supply\?\.km2 \?\? null\}/);
  assert.match(read("../Map/WarRoomLayers.jsx"), /"theirs-cut", "rgba\(236, 231, 218, 0\.34\)",/);
  assert.doesNotMatch(read("../Map/ForcesLayers.jsx"), /forces-supply-source/, "drawn once, not twice");
});

test("each army says what it is doing, near which place, and how many of it are cut off", () => {
  const [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", kind: "infantry", lng: 20, lat: 50, strength: 100, state: "cut-off", mode: "attack" },
    { owner: "Aland", kind: "infantry", lng: 22, lat: 50, strength: 100, mode: "attack" },
    { owner: "Aland", kind: "infantry", lng: 24, lat: 50, strength: 100, mode: "defend" },
  ]);
  const ids = made.map((formation) => formation.id);
  const armed = applyForcesOp(forces, { op: "army", units: ids, name: "First" }, { player: "Aland" }).forces;
  const [army] = armiesOf(armed, "Aland").armies;
  assert.deepEqual({ cut: army.cut, dry: army.dry, mode: army.mode, at: army.at }, { cut: 1, dry: 1, mode: "attack", at: [22, 50] });
  const panel = read("forcesRoom.jsx");
  assert.match(panel, /<ArmyStatus group=\{army\} standing=\{orders\.standing\} names=\{names\} \/>/);
  assert.match(panel, /\{near && <>, near <Name>\{near\}<\/Name><\/>\}/, "near a place by its name");
  assert.match(panel, /\{group\.cut > 0 && <span style=\{\{ color: ALARM \}\}>; \{group\.cut\} cut off<\/span>\}/);
});

test("allies: those fighting beside the player, their formations and orders, and Talk strategy opens diplomacy with their leader", () => {
  const [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", kind: "infantry", lng: 1, lat: 1, strength: 100 },
    { owner: "Borduria", kind: "infantry", lng: 2, lat: 1, strength: 80 },
    { owner: "Borduria", kind: "infantry", lng: 3, lat: 1, strength: 60 },
    { owner: "Cordonia", kind: "infantry", lng: 9, lat: 9, strength: 100 },
  ]);
  const ordered = applyForcesOp(forces, { op: "order", kind: "hold", units: [made[1].id] }, { player: "Borduria" }).forces;
  const wars = [
    { status: "active", sideA: ["Aland", "Borduria"], sideB: ["Cordonia"] },
    { status: "ended", sideA: ["Aland", "Elbonia"], sideB: ["Cordonia"] },
    { status: "active", sideA: ["Freedonia"], sideB: ["Grand Fenwick"] },
  ];
  const allies = alliesOf(ordered, wars, "Aland");
  assert.deepEqual(allies.map((ally) => [ally.name, ally.count, ally.strength, ally.orders.map((order) => [order.kind, order.count])]), [["Borduria", 2, 70, [["hold", 1]]]], "only its side of the wars that stand");
  assert.deepEqual(alliesOf(ordered, wars, "Cordonia"), [], "nobody beside it");
  const panel = read("forcesRoom.jsx");
  assert.match(panel, /const talkStrategy = \(name\) => \{\s*onClose\?\.\(\);\s*requestDiplomaticChat\(\{ name \}\);/);
  assert.match(panel, />Talk strategy with its leader<\/button>/);
});

test("Stand down: a key on the rail, a plate that withdraws home or disbands (asked twice), and all of them with none picked out", () => {
  const rail = read("forcesRail.jsx");
  const panel = read("forcesRoom.jsx");
  const plates = read("forcesPlates.jsx");
  assert.match(rail, /<RailKey label="Withdraw" title="[^"]+" on=\{plate === "standdown"\} disabled=\{locked \|\| formations === 0\} onClick=\{\(\) => onPlate\("standdown"\)\}>/, "it needs no formation picked out");
  assert.match(panel, /plate === "standdown" \? standDownRoster\(/);
  assert.match(panel, /<StandDownPlate\s+key=\{roster.confirmationKey\}/);
  assert.match(panel, /const \{ units \} = roster;\s*if \(await act\(\{ op: "standdown", units \}\)\)/);
  assert.match(panel, /await giveOrders\(\[\{ kind: homeward\.kind, units: homeward\.units, to: homeward\.to, slots: homeward\.slots \}\]\);/, "through the same door as any order");
  assert.match(panel, /const back = sendBackOrder\(order\.ids, readSentHome\(gameKey\)\);\s*if \(!\(await act\(\{ op: "cancel", order: order\.id \}\)\)\) return;\s*if \(back\) await giveOrder\(back\);/);
  assert.match(panel, /\{home && <button[^>]*onClick=\{\(\) => sendBack\(order\)\}[^>]*>Send back<\/button>\}/);
  assert.match(panel, /if \(order\.kind === "withdraw" && home\) return <>Withdraw home<\/>;/);
  assert.match(plates, /\{!sure && <button[^>]*onClick=\{\(\) => setSure\(true\)\}[^>]*>Stand them down<\/button>\}/, "asked twice, in the page");
  assert.doesNotMatch(plates, /window\.confirm|confirm\(/);
});

test("confirmation belongs to the unit IDs, campaign and selection, never just the count", () => {
  const mine = ["one", "two"].map((id, i) => ({ id, lng: i + 1, lat: 5 }));
  const roster = (selected, changes) => standDownRoster({
    campaign: "one", player: "A", mine, selected, picked: selected.map((row) => row.id), towns: TOWNS, ...changes,
  });
  const a = roster([mine[0]]);
  const b = roster([mine[1]]);
  assert.notEqual(a.confirmationKey, b.confirmationKey);
  assert.deepEqual(a.units, ["one"]);
  assert.deepEqual(b.homeward.units, b.units);
  assert.deepEqual(roster([]).units, ["one", "two"]);
  assert.notEqual(roster([]).confirmationKey, roster(mine).confirmationKey);
  assert.equal(roster(mine).confirmationKey, roster([...mine].reverse()).confirmationKey);
  assert.notEqual(roster([]).confirmationKey, roster([], { campaign: "two" }).confirmationKey);
  assert.notEqual(roster([]).confirmationKey, roster([], { player: "B" }).confirmationKey);
  const stale = roster([], { picked: ["gone"] });
  assert.deepEqual(stale.units, []);
  assert.equal(stale.homeward, null);
});
