/*! Open Historia — unit orders reach the next jump, or say they did not: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/unitsController.test.js
//
// Needs a full install: gameState.js -> assets.js -> maplibre-gl.
//
// A deploy, a disband and a request for orders each change what the next time
// skip is told (actions.json) and, for the first two, what is on the map
// (world.units). The card's Disband used to take the unit off the map without
// queueing any order, so the AI never heard of it; every write failure was
// swallowed, so the card said "Queued" for an order that was never saved, and a
// deploy whose unit could not be saved still queued its request.

import test from "node:test";
import assert from "node:assert/strict";
import { setRuntimeAssetEndpoints } from "../../runtime/assets.js";
import { refreshLibraryCatalog } from "../../runtime/library.js";
import { applyUnitOrderCommit } from "../../../server/runtimeUnitOrder.js";
import {
  ORDER_NOT_SAVED,
  deployUnit,
  disbandUnit,
  getUnitById,
  requestUnitOrders,
  revertUnitOrder,
  withdrawUnitOrder,
  startUnitsSync,
  getPlayerCode,
  UNIT_TYPE_NOT_ALLOWED,
  getInteractionMode,
  setInteractionMode,
  placeUnitAdmin,
  updateUnitAdmin,
  isDeployableType,
} from "./unitsController.js";

// The local server's JSON routes, in memory, with a switch to fail a write.
const store = new Map();
const failing = new Set();
globalThis.fetch = async (url, init = {}) => {
  if (String(url).endsWith("/api/library")) return new Response(JSON.stringify({activeGameId:"unit-fixture",games:[{id:"unit-fixture",name:"Unit test"}],token:"units-controller"}),{status:200});
  if (String(url).endsWith("/api/runtime/turn-commit")) {
    if(failing.has("world")||failing.has("actions"))return new Response("disk full",{status:500});
    try {
      const assets=applyUnitOrderCommit(JSON.parse(init.body),"unit-fixture",JSON.parse(store.get("game")),JSON.parse(store.get("actions")),JSON.parse(store.get("world")));
      for (const [key,value] of Object.entries(assets)) {store.set(key,JSON.stringify(value));}
      return new Response(JSON.stringify({transactionId:"unit-fixture-commit",assets}),{status:200});
    } catch(error) {return new Response(error.message,{status:400});}
  }
  const match = /\/api\/runtime\/json\/(\w+)/.exec(String(url));
  if (!match) return new Response("not found", { status: 404 });
  const key = match[1];
  if (String(init.method || "GET").toUpperCase() === "PUT") {
    if (failing.has(key)) return new Response("disk full", { status: 500 });
    store.set(key, String(init.body));
    return new Response(String(init.body), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (!store.has(key)) return new Response("missing", { status: 404 });
  return new Response(store.get(key), { status: 200, headers: { "Content-Type": "application/json" } });
};

// (The world's units are air wings: armies and fleets are the forces engine's.)
const fleet = {
  id: "fleet-1", name: "Home Fleet", type: "air", ownerCode: "United Kingdom", strength: 90, lng: -3, lat: 56, status: "idle",
};
const read = (key) => JSON.parse(store.get(key) ?? "null");
const savedUnits = () => read("world")?.units ?? [];
const savedActions = () => read("actions") ?? [];

let started = false;
let stopSync = () => {};
const reset = async () => {
  failing.clear();
  store.set("game", JSON.stringify({ country: "United Kingdom", round: 3, gameDate: "1940-06-01" }));
  store.set("world", JSON.stringify({ units: [fleet] }));
  store.set("actions", JSON.stringify([]));
  if (!started) {
    await refreshLibraryCatalog({force:true});
    started = true;
    setRuntimeAssetEndpoints({ token: "units-controller" });
    stopSync = startUnitsSync();
    for (let tries = 0; tries < 100 && !(getPlayerCode() && getUnitById("fleet-1")); tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  // The controller's list follows each save; one round trip puts the fleet back.
  if (!getUnitById("fleet-1")) await revertUnitOrder({ unitId: "fleet-1", restore: fleet });
  store.set("world", JSON.stringify({ units: [fleet] }));
};

const deployment = { type: "air", strength: 80, name: "1st Division", composition: "", lng: 1, lat: 50 };

test("a deploy puts a pending unit on the map and its request in the queue", async () => {
  await reset();
  const receipt = await deployUnit(deployment);
  const unit = savedUnits().find((entry) => entry.name === "1st Division");
  assert.equal(unit?.status, "pending");
  const [request] = savedActions();
  assert.match(request.text, /^Deploy request: 1st Division/);
  assert.deepEqual(request.unitRevert, { unitId: unit.id, remove: true });
  assert.deepEqual(receipt, { ok: true, unitId: unit.id, orderId: request.id });
});

test("the deployment receipt withdraws only the original pending wing, once", async () => {
  await reset();
  const receipt = await deployUnit(deployment);
  assert.equal(await withdrawUnitOrder(receipt.orderId, undefined, "another-wing"), null);
  assert.equal(savedActions().length, 1);
  assert.ok(await withdrawUnitOrder(receipt.orderId, undefined, receipt.unitId));
  assert.equal(savedUnits().some(entry => entry.id === receipt.unitId), false);
  assert.equal(savedActions().length, 0);
  assert.equal(await withdrawUnitOrder(receipt.orderId, undefined, receipt.unitId), null);
  assert.ok(savedUnits().some(entry => entry.id === "fleet-1"));
});

test("a wing that is no longer pending cannot be removed by its old deployment receipt", async () => {
  await reset();
  const receipt = await deployUnit(deployment);
  store.set("world", JSON.stringify({ units: savedUnits().map(unit => unit.id === receipt.unitId ? { ...unit, status: "idle" } : unit) }));
  assert.equal(await withdrawUnitOrder(receipt.orderId, undefined, receipt.unitId), null);
  assert.equal(savedUnits().find(unit => unit.id === receipt.unitId).status, "idle");
  assert.equal(savedActions().length, 1);
});

test("a deploy whose unit cannot be saved leaves no request behind", async () => {
  await reset();
  failing.add("world");
  assert.deepEqual(await deployUnit(deployment), { ok: false, error: ORDER_NOT_SAVED });
  assert.deepEqual(savedActions(), [], "neither half was committed");
  assert.equal(savedUnits().some((entry) => entry.name === "1st Division"), false);
});

test("a deploy whose request cannot be saved leaves no unit behind", async () => {
  await reset();
  failing.add("actions");
  assert.equal((await deployUnit(deployment)).ok, false);
  assert.equal(savedUnits().some((entry) => entry.name === "1st Division"), false);
});

test("disbanding a unit tells the next jump, and deleting that order brings the unit back", async () => {
  await reset();
  assert.deepEqual(await disbandUnit("fleet-1"), { ok: true });
  assert.equal(savedUnits().some((entry) => entry.id === "fleet-1"), false, "it leaves the map now");
  const [order] = savedActions();
  assert.match(order.text, /^Disband order: Home Fleet/);
  assert.equal(order.status, "planned");
  assert.equal(order.unitRevert.restore.name, "Home Fleet", "the order carries the unit as it was");

  assert.ok(await withdrawUnitOrder(order.id));
  assert.deepEqual(savedActions(),[],"withdrawal and map restoration are atomic");
  const back = savedUnits().find((entry) => entry.id === "fleet-1");
  assert.equal(back?.name, "Home Fleet");
  assert.equal(back?.strength, 90);
  assert.deepEqual([back.lng, back.lat], [-3, 56]);
});

test("a unit brought back from a disband is not left marching under an order that went with it", async () => {
  await reset();
  const marching = { ...fleet, status: "moving", posture: "advancing", orderId: "order-1" };
  assert.deepEqual(await disbandUnit("fleet-1"), { ok: true });
  assert.equal(await revertUnitOrder({ unitId: "fleet-1", restore: marching }), true);
  const back = savedUnits().find((entry) => entry.id === "fleet-1");
  assert.equal(back?.status, "idle");
  assert.equal(back?.orderId, "");
  assert.equal(back?.posture, "");
});

test("a disband that cannot be saved keeps the unit and queues nothing", async () => {
  await reset();
  failing.add("world");
  assert.deepEqual(await disbandUnit("fleet-1"), { ok: false, error: ORDER_NOT_SAVED });
  assert.deepEqual(savedActions(), []);
  assert.ok(savedUnits().some((entry) => entry.id === "fleet-1"));
});

test("disbanding a unit not yet confirmed withdraws its deploy request instead", async () => {
  await reset();
  await deployUnit(deployment);
  const pending = savedUnits().find((entry) => entry.name === "1st Division");
  assert.deepEqual(await disbandUnit(pending.id), { ok: true });
  assert.equal(savedUnits().some((entry) => entry.id === pending.id), false);
  assert.deepEqual(savedActions(), [], "no request to raise it again, and no disband order for a unit never raised");
});

test("a request for orders says whether it was saved, and why not", async () => {
  await reset();
  assert.deepEqual(await requestUnitOrders("fleet-1", "Shadow the enemy squadron"), { ok: true });
  assert.match(savedActions()[0].text, /^Orders requested for Home Fleet/);
  failing.add("actions");
  assert.deepEqual(await requestUnitOrders("fleet-1", "Return to Scapa Flow"), { ok: false, error: ORDER_NOT_SAVED });
  assert.equal(savedActions().length, 1);
  assert.equal((await requestUnitOrders("no-such-unit", "Anything")).ok, false);
});

// In a shared game the order is the host's to take, and its refusal is the card's to show: the card said the order
// could not be saved whatever the host had answered (the gap audit of 2026-11-18).
test("in a shared game a request for orders is asked of the host, and comes back with the host's reason", async () => {
  await reset();
  const { setSharedRequester } = await import("../../multiplayer/client/sharedGameBridge.js");
  const { startRemoteRuntime, stopRemoteRuntime } = await import("../../multiplayer/client/remoteRuntime.js");
  const asked = [];
  setSharedRequester(async (t, fields) => {
    asked.push({ t, ...fields });
    return asked.length === 1 ? { ok: true, error: "" } : { ok: false, error: "At most 12 orders a round." };
  });
  startRemoteRuntime({ publish: () => {}, urlFor: () => "" });
  try {
    assert.deepEqual(await requestUnitOrders("fleet-1", "Shadow the enemy squadron"), { ok: true });
    assert.deepEqual(await requestUnitOrders("fleet-1", "Return to Scapa Flow"), { ok: false, error: "At most 12 orders a round." });
    assert.deepEqual(asked.map((entry) => entry.t), ["order", "order"]);
    assert.match(asked[1].text, /^Orders requested for Home Fleet .*Return to Scapa Flow/);
  } finally {
    stopRemoteRuntime();
    setSharedRequester(null);
  }
});

test("a deploy of an army or a fleet is refused, whoever asks: they are the war room's to raise", async () => {
  await reset();
  for (const type of ["infantry", "naval"]) {
    assert.deepEqual(await deployUnit({ ...deployment, type, name: "1st Army" }), { ok: false, error: UNIT_TYPE_NOT_ALLOWED });
  }
  assert.deepEqual(savedActions(), []);
  assert.equal(savedUnits().some((entry) => entry.name === "1st Army"), false);
});

test("the Force Manager's edits and hand placements say whether they were saved", async () => {
  await reset();
  const edited = await updateUnitAdmin("fleet-1", { name: "Home Fleet (repaired)", strength: 100, status: "idle", note: "Refitted at Rosyth" });
  assert.equal(edited?.name, "Home Fleet (repaired)");
  assert.equal(savedUnits()[0].note, "Refitted at Rosyth");
  assert.deepEqual(savedActions(), [], "an edit is not an order");
  assert.deepEqual([(await placeUnitAdmin("fleet-1", -1.5, 55))?.lng, savedUnits()[0].lat], [-1.5, 55]);

  failing.add("world");
  assert.equal(await updateUnitAdmin("fleet-1", { name: "Lost" }), null);
  assert.equal(await placeUnitAdmin("fleet-1", 0, 50), null);
  assert.equal(savedUnits()[0].name, "Home Fleet (repaired)");
});

// deployUnit refuses a type the scenario does not allow, whoever calls it: the
// advisor's one-click deployments could place an air wing in a scenario that
// allows only infantry and garrison (B201).
test("a scenario's allowed troop types bind every deployment", () => {
  assert.equal(isDeployableType("air", ["infantry", "garrison"]), false);
  assert.equal(isDeployableType("infantry", ["infantry", "garrison"]), true);
  assert.equal(isDeployableType("Infantry", ["infantry", "garrison"]), true);
});

test("no list, or an empty one, allows every type", () => {
  assert.equal(isDeployableType("air", null), true);
  assert.equal(isDeployableType("air", []), true);
});

// Last: it stops the controller's sync.
test("a placement left armed ends with the map", () => {
  setInteractionMode({ kind: "deploy", params: deployment });
  stopSync();
  assert.equal(getInteractionMode().kind, "idle");
});

test("a failed withdrawal retains both the unit removal and its pending action",async()=>{
  await reset();
  assert.equal((await disbandUnit("fleet-1")).ok,true);
  const before=structuredClone(savedActions());
  failing.add("world");
  assert.equal(await withdrawUnitOrder(before[0].id),null);
  assert.deepEqual(savedActions(),before);
  assert.equal(savedUnits().some(unit=>unit.id==="fleet-1"),false);
  failing.clear();
  assert.ok(await withdrawUnitOrder(before[0].id));
  assert.deepEqual(savedActions(),[]);
  assert.equal(savedUnits().some(unit=>unit.id==="fleet-1"),true);
});
