/*! Open Historia — the air roster and the simulation agree. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { wingRecord } from "../../runtime/forces/wings.js";
import { READY_LEAST } from "../../runtime/forces/airWar.js";
import { armsReader } from "../../runtime/forces/arms.js";
import { assigned, filterWings, resting, wingCanFly, wingRoster } from "./wingRoster.js";

const types = [
  { id: "foreign", base: "air", role: "fighter", owners: ["West"], share: 70 },
  { id: "fast", base: "air", role: "fighter", range: 840, name: "Falcon", weapons: [{ hits: "aircraft", power: 2 }], sees: { aircraft: 35 } },
  { id: "sea", base: "air", role: "fighter", name: "Deck", basing: "deck", weapons: [{ hits: "ships", power: 2 }] },
  { id: "cargo", base: "air", role: "transport", name: "Courier", carries: { what: "troops", count: 8 } },
];
const old = wingRecord({ id: "w", owner: "East", name: "Группа", base: [3, 5], ready: READY_LEAST, kind: "fighter" });
const ship = { id: "boat", name: "Aurora", lng: 6, lat: -12 };
let calls;
const base = { at: () => { calls++; return { town: "Łódź" }; } };
const roster = () => wingRoster([old, { ...old, id: "b", kind: "transport", name: "", ready: READY_LEAST - 1 },
  { ...old, owner: "West" }, { ...old, id: "c", deck: ship.id, unitType: "sea",
    mission: { state: "standing", kind: "ships" } }], "East", types, [ship], base, fleet => fleet.name);

test("untyped wings use the same national equipment, range and transport capacity as the air simulation", () => {
  calls = 0;
  const rows = roster();
  assert.equal(calls, 1);
  assert.equal(rows.length, 3);
  const [fighter, cargo, deck] = rows;
  const figures = armsReader(types);
  assert.equal(fighter.range, figures.wing(old).range);
  assert.equal(fighter.typeName, "Falcon");
  assert.ok(wingCanFly("patrol", fighter));
  assert.ok(wingCanFly("scout", fighter));
  assert.ok(!wingCanFly("support", fighter));
  assert.equal(cargo.lift, 8);
  assert.ok(!resting(fighter) && resting(cargo));
  assert.ok(assigned(deck) && deck.deckable);
  assert.ok(wingCanFly("ships", deck));
  assert.deepEqual(deck.station, [6, -12]);
  assert.equal(deck.stationName, ship.name);
});

test("wing search includes equipment, airfields, carriers and translated missions", () => {
  const match = (query, filter = "") => filterWings(roster(), query, filter, w => assigned(w) ? "Приказ" : "").map(row => row.id);
  assert.deepEqual(match("ГРУППА łodz"), ["w"]);
  assert.deepEqual(match("Courier", "rest"), ["b"]);
  assert.deepEqual(match("приказ aurora", "assigned"), ["c"]);
  assert.deepEqual(match("", "idle"), ["w", "b"]);
});
