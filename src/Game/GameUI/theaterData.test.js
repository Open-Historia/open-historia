/*! Open Historia — field indicators. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import booleanPointInPolygon from "@turf/boolean-point-in-polygon";
import { visibleMapForces, formationFeatures } from "../Map/forcesFeatures.js";
import { MAP_LAYER_ORDER } from "../Map/mapLayerOrder.js";
import { coverage } from "./theaterData.js";
import { concernOf } from "../Map/battleAlerts.js";
import { formationRow, formationRecord, forcesForViewer } from "../../runtime/forces/state.js";
import { dayWays, readMarch, setMarch, marchTime, readFraction } from "../Map/clockMarch.js";
import { placeOnWay } from "../Map/forcesMarchReplay.js";

const types = [
  { id: "ship", base: "naval", sees: { ships: 220 }, weapons: [{ hits: "ships", power: 2 }] },
  { id: "fighter", base: "air", range: 450, sees: { aircraft: 70 }, weapons: [{ hits: "aircraft", power: 3 }] },
];
const report = (domain, patch) => coverage({ domain, types, player: "One", enemies: ["Two"],
  forces: { fleets: [], wings: [], ...patch } });
const balance = (domain, patch) => report(domain, patch).zones;
const bandsAt = (sectors, at) => sectors.filter(({ coordinates }) =>
  booleanPointInPolygon(at, { type: "Polygon", coordinates }, { ignoreBoundary: true })).map(s => s.band);

test("naval balance ignores neutral, refitting, distant and undetected ships", () => {
  const vessel = { id: "1", owner: "One", state: "at-sea", lng: 179.5, lat: 20, unitType: "ship", strength: 100 };
  const enemy = { ...vessel, id: "2", owner: "Two", lng: -179.9, hidden: true };
  const fleets = [vessel, enemy, { ...enemy, hidden: false, state: "in-port" },
    { ...vessel, owner: "Two", lng: 120 }, { ...vessel, owner: "Three" }];
  const [zone] = balance("sea", { fleets });
  assert.equal(zone.balance, 100);
  assert.ok(zone.shape.every(p => Math.abs(p[0] - 179.5) < 3));
  const { sectors } = report("sea", { fleets });
  for (const { coordinates } of sectors) {
    for (const ring of coordinates) {
      assert.deepEqual(ring[0], ring.at(-1));
      assert.ok(ring.every(([x], i) => !i || Math.abs(x - ring[i - 1][0]) < 5));
    }
  }
  assert.deepEqual(bandsAt(sectors, [-179.81, 20.13]), ["strong"]);
  assert.deepEqual(bandsAt(sectors, [0.31, 20.13]), []);
  assert.equal(balance("sea", { fleets, sightings: { One: ["2"] } })[0].balance, 52);
  assert.equal(balance("sea", { fleets: [{ ...vessel, state: "refitting" }] }).length, 0);
});
test("only ready missions within reach count, deck bases move and no enemy mission is read", () => {
  const wing = { id: "w", owner: "One", strength: 100, ready: 90, base: [3, 5], unitType: "fighter",
    mission: { kind: "patrol", state: "standing", to: [3, 7] } };
  const other = { ...wing, owner: "Two", id: "x", mission: null };
  assert.equal(balance("air", { wings: [wing, other] })[0].balance, 55);
  assert.equal(balance("air", { wings: [{ ...wing, ready: 20 }] }).length, 0);
  assert.equal(balance("air", { wings: [{ ...wing, base: [3, 12] }] }).length, 0);
  const plane = { ...wing, deck: "c", base: [3, 12] };
  assert.equal(balance("air", { wings: [plane], fleets: [{ id: "c", lng: 3, lat: 6 }] })[0].balance, 90);
});
test("a stopped advance is associated only with its current order across the compact save", () => {
  const troop = { id: "u", owner: "One", order: "o", stalled: "o", lng: 2, lat: 50 };
  const saved = formationRecord(formationRow(formationRecord(troop)));
  assert.equal(concernOf(saved), "stalled");
  assert.equal(concernOf({ ...saved, order: "new" }), "");
  assert.equal(concernOf({ ...saved, order: "", dry: 1 }), "dry");
  assert.equal(concernOf({ ...saved, state: "moving" }), "");
  assert.equal(concernOf({ ...saved, state: "fighting" }), "fighting");
  assert.equal(concernOf({ ...saved, state: "cut-off" }), "dry");
  assert.equal(concernOf({ ...saved, tired: .89 }), "tired");
  assert.equal(concernOf({ state: "fighting" }), "fighting");
  assert.equal(concernOf({ tired: 0.9 }), "tired");
});
test("a stand-off follows its order through a save and is private to the division's owner", () => {
  const troop = { id: "u", owner: "One", order: "o", heldByEnemy: "o", lng: 2, lat: 50 };
  const saved = formationRecord(JSON.parse(JSON.stringify(formationRow(formationRecord(troop)))));
  assert.equal(concernOf(saved), "contact");
  assert.equal(concernOf({ ...saved, order: "another" }), "");
  const forces = { formations: [saved, { ...saved, id: "v", owner: "Two" }] };
  const points = formationFeatures(forces, { player: "One", fieldAlerts: true }).features;
  assert.equal(points[0].properties.warning, "contact");
  assert.equal(Object.hasOwn(points[1].properties, "warning"), false);
  assert.equal(concernOf(forcesForViewer(forces, "One").formations.find(f => f.owner === "Two")), "");
});
test("the day preview moves existing own counters across the dateline and leaves documents alone", () => {
  const a = { id: "u", owner: "One", lng: 179, lat: 20 };
  const b = { id: "b", owner: "Two", lng: 5, lat: 0 };
  const before = { clock: 4, formations: [formationRow(formationRecord(a)), b] };
  const after = { clock: 5, formations: [{ ...a, lng: -179 }, { ...b, lng: 7 }, { ...a, id: "new" }] };
  const was = structuredClone(before);
  assert.equal(dayWays(before, before, "One").size, 0);
  setMarch({ base: { world: { forces: before }, game: { country: "One" } }, world: { forces: after } });
  marchTime({ hour: 12, minute: 0 });
  assert.equal(readMarch().routes.size, 1);
  assert.deepEqual(placeOnWay(readMarch().routes.get("u"), readFraction()), [180, 20]);
  assert.deepEqual(before, was);
  setMarch(null);
  assert.equal(readMarch(), null);
});

test("march previews follow only the bends reached during the simulated day", () => {
  const unit = { owner: "One", id: "x", order: "o", lng: 2, lat: 4 };
  const order = { id: "o", arrows: { x: [[2, 4], [3, 4], [3, 5], [5, 6]] } };
  const before = { clock: 1, formations: [unit], orders: [order] };
  const after = { clock: 2, formations: [{ ...unit, lng: 3, lat: 4.5 }], orders: [{ ...order, passed: { x: 1 } }] };
  const route = dayWays(before, after, "One").get("x");
  assert.deepEqual(route.map(p => [p.lng, p.lat]), [[2, 4], [3, 4], [3, 4.5]]);
  assert.ok(route[1].day > .6 && route[1].day < .7);
});

test("overlapping patrols share one fill, fade at the edge and leave unobserved areas clear", () => {
  const vessel = { id: "1", owner: "One", state: "at-sea", lng: -0.5, lat: 5, unitType: "ship", strength: 90 };
  const fleets = [vessel, { ...vessel, id: "2", lng: 0.5 }, { ...vessel, id: "3", owner: "Two", lng: 12 }];
  const { zones, sectors } = report("sea", { fleets });
  assert.equal(zones[0].radius, 220);
  assert.equal(sectors.filter(s => s.band === "strong").length, 1);
  assert.deepEqual(bandsAt(sectors, [0.03, 5.03]), ["strong"]);
  assert.deepEqual(bandsAt(sectors, [2.4, 5.03]), ["weak"]);
  assert.deepEqual(bandsAt(sectors, [4.1, 5.03]), []);
  assert.deepEqual(bandsAt(sectors, [12.1, 5.03]), ["enemy"]);
  for (let x = -3; x < 3; x += 0.12) for (let y = 3; y < 7; y += 0.18) {
    assert.ok(bandsAt(sectors, [x, y]).length <= 1);
  }
  const isolated = report("sea", { fleets: [{ ...vessel, strength: 7 }] });
  assert.equal(isolated.zones[0].balance, 7);
  assert.ok(isolated.sectors.every(s => s.band === "weak"));
  assert.ok(MAP_LAYER_ORDER.indexOf("forces-coverage-fill") > MAP_LAYER_ORDER.indexOf("forces-supply-fill"));
  assert.ok(MAP_LAYER_ORDER.indexOf("forces-coverage-fill") < MAP_LAYER_ORDER.indexOf("polity-boundaries"));
});

test("air coverage respects mission and base ranges, never reads private enemy targets and conceals hidden decks", () => {
  const wing = { id: "w", owner: "One", strength: 100, ready: 100, base: [3, 5], unitType: "fighter",
    mission: { kind: "patrol", state: "standing", to: [3, 9] } };
  const { sectors } = report("air", { wings: [wing] });
  assert.deepEqual(bandsAt(sectors, [3.01, 8.92]), ["strong"]);
  assert.deepEqual(bandsAt(sectors, [3.01, 9.32]), []);
  const secret = { ...wing, owner: "Two", id: "e", get mission() { throw Error("private mission"); } };
  assert.equal(report("air", { wings: [secret] }).zones[0].band, "enemy");
  const deck = { owner: "Two", id: "c", hidden: true, lng: 3, lat: 4 };
  assert.equal(report("air", { wings: [{ ...wing, owner: "Two", deck: "c" }], fleets: [deck] }).zones.length, 0);
});

test("unobserved ships, carrier wings, minefields and private paths never appear on the map", () => {
  const fleet = { id: "s", owner: "Two", lng: -10, lat: 41, name: "Hidden Contact", unitType: "sub", state: "at-sea" };
  const forces = {
    fleets: [fleet, { ...fleet, id: "own", owner: "One", hidden: true }],
    wings: [{ owner: "Two", id: "w", deck: "s" }], mines: [{ owner: "Two" }], paths: [{ o: "Two", v: "Three" }],
  };
  const sub = [{ id: "sub", base: "naval", seen: "hidden" }];
  const filtered = visibleMapForces(forces, "One", sub);
  assert.deepEqual(formationFeatures(filtered, { player: "One" }).features.map(f => f.properties.id), ["own"]);
  for (const k of ["wings", "mines", "paths"]) assert.deepEqual(filtered[k], []);
  const seen = visibleMapForces({ ...forces, sightings: { one: ["s"] } }, "One", sub);
  assert.equal(seen.fleets.length, 2);
  assert.equal(seen.wings.length, 1);
});

test("coverage leaves a selected region visible over frontiers and under counters", () => {
  const layers = ["forces-coverage-fill", "forces-coverage-pulse", "forces-region-edges", "polity-boundaries",
    "forces-border", "forces-selection-shadow", "forces-selection-outline", "forces-troops", "forces-warning",
    "forces-troops-moving", "forces-warning-moving", "forces-coverage-balance"];
  assert.deepEqual(MAP_LAYER_ORDER.filter(id => layers.includes(id)), layers);
});
