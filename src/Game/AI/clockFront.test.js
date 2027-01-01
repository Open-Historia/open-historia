/*! Open Historia — queue to headquarters integration. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { actionContext } from "../../runtime/clockActions.js";
import { setTypes } from "../../runtime/unitTypeSets.js";
import { applyClockActions } from "./clockActionApply.js";
import { decisionInput, resolveClockOrders } from "./clockDecisions.js";
import { previewClockFront } from "./clockFront.js";

const country = "Aland", opponent = "Borduria";
const fixture = (status = "active") => {
  const wars = [war(country, opponent, { status })];
  const kit = worldOf({ layout: ["AABB", "AABB", "~~~~"], legend: { A: country, B: opponent }, wars });
  const ready = kit.stand(country, 0, 1);
  const busy = kit.stand(country, 1, 0);
  kit.order({ owner: country, by: "player", kind: "hold", units: [busy.id] });
  kit.stand(opponent, 0, 3);
  const game = { country, gameDate: "2016-01-02", round: 1 };
  const world = { wars, forces: kit.forces, unitTypes: setTypes("missile-age"), simulationHistory: [{ eventIds: [] }] };
  const readers = kit.input();
  const front = { readers, era: 3, atlas: readers.atlas, cities: [] };
  const row = { id: "land", text: "Hold the border with Borduria", title: "Line", kind: "action", status: "planned" };
  const latest = { game, world, staff: true, actions: [row], events: [] };
  const patch = { world, game: { ...game, gameDate: "2016-01-03" }, events: [] };
  return { latest, patch, kit, front, ready, busy, row };
};
const response = { id: "A1", title: "Preview", report: "A plan.", outcome: "staff", effect: "hold-F1",
  duration: "0", direction: "unchanged", visibility: "private" };
const resolve = (state, decisions) => resolveClockOrders(state.actions, state, new AbortController().signal,
  () => ({ toolInput: { arguments: { decisions } } }), () => ({ allowed: true }));

test("only whole-front proposals against a declared opponent, never diplomacy or arbitrary unit ids", async () => {
  const { latest, row } = fixture();
  assert.deepEqual(decisionInput([row], latest).fronts, [{ id: "F1", country: opponent }]);
  assert.deepEqual((await resolve(latest, [response])).get("land"), { outcome: "staff", land: "hold", area: opponent });
  for (const fields of [{ effect: "hold-F2" }, { effect: "strike-F1" }, { direction: "worsen" },
    { visibility: "public" }, { units: ["any"] }, { duration: "9" }]) {
    assert.equal((await resolve(latest, [{ ...response, ...fields }])).size, 0);
  }
  assert.equal((await resolve({ ...latest, staff: false }, [response])).size, 0);
  assert.equal((await resolve(fixture("ceasefire").latest, [response])).size, 0);
  assert.equal((await resolve({ ...latest, actions: [{ ...row, source: "diplomacy" }] }, [response])).size, 0);
});

for (const land of ["advance", "hold"]) test("a reviewed " + land + " gives a real order to only the agreed idle divisions", () => {
  const { latest, patch, front, ready, busy, row } = fixture();
  const decision = { outcome: "staff", area: opponent, land };
  const confirmed = previewClockFront(latest, decision, front);
  assert.deepEqual(confirmed, [ready.id]);
  assert.deepEqual(previewClockFront(latest, decision, front, new Set(confirmed)), []);
  const item = { row, context: actionContext(latest), decision, mode: "order" };
  assert.equal(applyClockActions(latest, patch, [item], { front })[0].issue, "review");
  assert.equal(patch.events.length, 0);
  assert.equal(applyClockActions(latest, patch, [{ ...item, confirmed: [busy.id] }], { front })[0].issue, "staff");
  assert.equal(patch.world, latest.world);
  assert.equal(applyClockActions(latest, patch, [{ ...item, confirmed }], { front })[0].issue, "");
  const orders = patch.world.forces.orders;
  const order = orders.find(o => o.units.includes(ready.id));
  assert.equal(order.kind, land === "advance" ? "take" : "hold");
  if (land === "advance") assert.equal(order.target, opponent);
  assert.equal(orders.find(o => o.units.includes(busy.id)).kind, "hold");
  assert.equal(patch.actions[0].status, "resolved");
  assert.deepEqual(patch.events[0].audience, [country]);
  assert.match(patch.events[0].title, /Borduria/);
  assert.doesNotMatch(patch.events[0].description, /A plan/);
  assert.equal(applyClockActions(latest, patch, [{ ...item, confirmed }], { front })[0].issue, "turn");
  assert.equal(patch.events.length, 1);
});

test("peace on the delivery day invalidates even a confirmed order", () => {
  const { latest, patch, front, ready, row } = fixture();
  patch.world = { ...latest.world, wars: [] };
  const item = { row, context: actionContext(latest), confirmed: [ready.id], mode: "order",
    decision: { outcome: "staff", area: opponent, land: "advance" } };
  assert.equal(applyClockActions(latest, patch, [item], { front })[0].issue, "review");
  assert.equal(patch.events.length, 0);
  assert.equal(patch.world.forces, latest.world.forces);
});
