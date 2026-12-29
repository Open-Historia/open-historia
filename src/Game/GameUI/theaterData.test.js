/*! Open Historia — field indicators. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { coverage } from "./theaterData.js";
import { concernOf } from "../Map/battleAlerts.js";
import { formationRow, formationRecord } from "../../runtime/forces/state.js";
import { dayWays, readMarch, setMarch, marchTime, readFraction } from "../Map/clockMarch.js";
import { placeOnWay } from "../Map/forcesMarchReplay.js";

const types = [
  { id: "ship", base: "naval", sees: { ships: 220 }, weapons: [{ hits: "ships", power: 2 }] },
  { id: "fighter", base: "air", range: 450, sees: { aircraft: 70 }, weapons: [{ hits: "aircraft", power: 3 }] },
];
const balance = (domain, patch) => coverage({ domain, types, player: "One", enemies: ["Two"],
  forces: { fleets: [], wings: [], ...patch } });
test("naval balance ignores neutral, refitting, distant and undetected ships", () => {
  const vessel = { id: "1", owner: "One", state: "at-sea", lng: 179.5, lat: 20, unitType: "ship", strength: 100 };
  const enemy = { ...vessel, id: "2", owner: "Two", lng: -179.9, hidden: true };
  const fleets = [vessel, enemy, { ...enemy, hidden: false, state: "in-port" },
    { ...vessel, owner: "Two", lng: 120 }, { ...vessel, owner: "Three" }];
  const [zone] = balance("sea", { fleets });
  assert.equal(zone.balance, 100);
  assert.ok(zone.shape.every(p => Math.abs(p[0] - 179.5) < 3));
  assert.deepEqual(zone.shape[0], zone.shape.at(-1));
  assert.equal(balance("sea", { fleets, sightings: { One: ["2"] } })[0].balance, 50);
  assert.equal(balance("sea", { fleets: [{ ...vessel, state: "refitting" }] }).length, 0);
});
test("only ready missions within reach count, deck bases move and no enemy mission is read", () => {
  const wing = { id: "w", owner: "One", strength: 100, ready: 90, base: [3, 5], unitType: "fighter",
    mission: { kind: "patrol", state: "standing", to: [3, 7] } };
  const other = { ...wing, owner: "Two", id: "x", mission: null };
  assert.equal(balance("air", { wings: [wing, other] })[0].balance, 50);
  assert.equal(balance("air", { wings: [{ ...wing, ready: 20 }] }).length, 0);
  assert.equal(balance("air", { wings: [{ ...wing, base: [3, 12] }] }).length, 0);
  const plane = { ...wing, deck: "c", base: [3, 12] };
  assert.equal(balance("air", { wings: [plane], fleets: [{ id: "c", lng: 3, lat: 6 }] })[0].balance, 100);
});
test("a stopped advance is associated only with its current order across the compact save", () => {
  const troop = { id: "u", owner: "One", order: "o", stalled: "o", lng: 2, lat: 50 };
  const saved = formationRecord(formationRow(formationRecord(troop)));
  assert.equal(concernOf(saved), "stalled");
  assert.equal(concernOf({ ...saved, order: "new" }), "");
  assert.equal(concernOf({ ...saved, order: "", dry: 1 }), "dry");
  assert.equal(concernOf({ state: "fighting" }), "fighting");
  assert.equal(concernOf({ tired: 0.9 }), "tired");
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
