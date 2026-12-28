/*! Open Historia — the advisor's own War Room context, AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";

import { getActiveFeatures, setActiveFeatures } from "../../runtime/gameFeatures.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { advisorCallupLimits, describeAdvisorForces } from "./advisorForces.js";
import { buildPromptContext } from "./promptContext.js";

const game = { country: "Amber", gameDate: "2016-01-01" };
const here = { lng: 11.55123, lat: 22.66548 };
const there = [here.lng, here.lat];
const own = { owner: "Amber", ...here };
const foreign = { owner: "Hidden", ...here };
const world = {
  unitTypes: [
    { id: "local", name: "Hill Guard", base: "infantry", owners: ["Amber"] },
    { id: "away", name: "Hidden Guard", base: "infantry", owners: ["Hidden"] },
  ],
  forces: {
    formations: [
      { ...own, id: "l1", name: "First", army: "army-1", kind: "infantry", unitType: "local", mode: "station", strength: 50 },
      { ...own, id: "l2", name: "Second", order: "live", kind: "artillery" },
      { ...own, id: "l3", name: "Third", order: "ended", kind: "armor" },
      { ...own, id: "l4", army: "army-1", order: "live", kind: "garrison" },
      { ...foreign, id: "l5", name: "Hidden back line", army: "army-2", order: "away-order" },
    ],
    armies: [
      { ...own, id: "army-1", name: "Thunder", general: "Rock" },
      { ...foreign, id: "army-2", name: "Hidden army" },
    ],
    orders: [
      { ...own, id: "live", kind: "hold", state: "under-way", to: there, notes: [{ text: "Secret message" }] },
      { ...own, id: "ended", kind: "dig", state: "done" },
      { ...own, id: "empty", kind: "withdraw", state: "standing" },
      { ...foreign, id: "away-order", kind: "move", state: "standing" },
    ],
    callups: [
      { ...own, want: 7, raised: 3 },
      { ...own, want: 5, raised: 2, unitType: "local" },
      { ...foreign, want: 20, raised: 1 },
    ],
    fleets: [
      { ...own, id: "f1", kind: "escort", order: { kind: "port", state: "standing" } },
      { ...own, id: "f2", kind: "carrier", order: { kind: "hunt", state: "done" } },
      { ...foreign, id: "f3", kind: "minelayer" },
    ],
    wings: [
      { ...own, id: "a1", base: there, kind: "fighter", mission: { kind: "grounded" } },
      { ...foreign, id: "a2", base: there, kind: "transport" },
    ],
  },
  units: [
    { id: "map1", ...here, ownerCode: "Amber", type: "air", status: "pending", note: "Secret note" },
    { id: "map2", ...here, ownerCode: "Amber", type: "naval", storyVessel: true },
    { id: "map3", ...here, ownerCode: "Hidden", type: "air", name: "Hidden aircraft" },
  ],
  pendingUnitOrders: [
    { unitId: "map1", kind: "patrol", toLng: 5, toLat: 8 },
    { unitId: "map3", kind: "move", toLng: 5, toLat: 8 },
  ],
};

const read = (overrides = {}) => describeAdvisorForces({ world, game, enabled: true, ...overrides });

test("the advisor counts the complete own army and orders from packed saves, independently of map symbols", () => {
  const saved = JSON.parse(JSON.stringify({ ...world, forces: normalizeForces(world.forces) }));
  assert.ok(Array.isArray(saved.forces.formations[0]));
  const text = read({ world: saved });
  assert.equal(text, read());
  assert.match(text, /Land formations: 4, approx\. 35000 personnel, mean strength 88%/);
  assert.match(text, /infantry "Hill Guard" 1/);
  assert.match(text, /Army groups: 1\. Without army: 2\. Without order: 2\. Free \(neither\): 1 \(armor 1\)/);
  assert.match(text, /"Thunder" \[2, 75%, ease, 1, "Rock"\]/);
  assert.match(text, /"First" \[infantry, grouped\]/);
  assert.match(text, /"Second" \[artillery, ordered\]/);
  assert.match(text, /Active land orders: 1 covering 2 formations \(hold\/under-way 1\)/);
  assert.match(text, /Call-up: 7 formations still arriving/);
  assert.match(text, /Eligible custom call-up types: "Hill Guard"/);
  assert.match(text, /Fleets: 2 .*Active assignments: 1 \(port 1\)/);
  assert.match(text, /Air wings: 1 .*Active assignments: 1 \(grounded 1\)/);
  assert.match(text, /air units 1 \(pending 1\) story vessels 1 active map orders 1 \(patrol 1\)/);
  assert.doesNotMatch(text, /Hidden|Secret|11\.55123|22\.66548|army-1|move |withdraw|dig |hunt|minelayer|transport/);
});

test("the reserve excludes those serving and on the way, and respects the population ceiling", () => {
  const { fieldable, reserve, era } = advisorCallupLimits({ world, game });
  assert.equal(era, 3);
  assert.equal(reserve, fieldable - 4 - 7);
  const small = { ...world, countryStats: { Amber: { population: { total: 40 } } } };
  assert.equal(advisorCallupLimits({ world: small, game }).reserve, 0);
  assert.match(read({ world: small }), /additional call-up: 0 formations/);
  assert.match(read({ game: { ...game, gameDate: "1723-01-01" } }), /approx\. 18000 personnel/);
});

test("long lists preserve exact totals and mark omissions without cutting a name", () => {
  const formations = Array.from({ length: 270 }, (_, i) => ({ ...own, id: `f${i}`, name: `Division ${i}`, kind: "armor" }));
  const text = read({ world: { forces: { formations } } });
  assert.match(text, /Land formations: 270/);
  assert.match(text, /Free \(neither\): 270 \(armor 270\)/);
  assert.match(text, /"Division 14" \[armor\], \+255 more/);
  assert.doesNotMatch(text, /"Division 15"/);
  assert.ok(text.length < 1400);
  const duplicate = { ...formations[0], id: "other", name: "DIVISION 0" };
  assert.match(read({ world: { forces: { formations: [...formations, duplicate] } } }), /"Division 0" \(ambiguous\)/);
});

test("before the engine starts, its roster is unknown while map units are still counted separately", () => {
  const text = read({ world: { ...world, forces: null } });
  assert.match(text, /roster unavailable/);
  assert.match(text, /air units 1/);
  assert.doesNotMatch(text, /Land formations: 0|No military forces/);
  assert.doesNotMatch(read({ game: {} }), /Thunder|First|Call-up/);
});

test("only the advisor can request the roster, and only while the matching game features are on", async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const before = getActiveFeatures();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: (key) => key === "oh:forces-engine" ? "on" : null },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
    setActiveFeatures(before, null);
  });
  const bundle = { world, game: { ...game, playerControl: {} }, chats: [], actions: [], events: [], advisor: [] };
  const context = async (options = {}) => (await buildPromptContext(bundle, {
    conversation: true, taskKey: "advisor", requiredKeys: ["forcePosture"], ...options,
  })).forcePosture;
  assert.equal(await context(), read());
  assert.equal(await context({ taskKey: "leader" }), "");
  assert.equal(await context({ chatVisibleTo: "Hidden" }), "");
  assert.equal(await context({ respondingPolityName: "Hidden" }), "");
  assert.equal(await context({ requiredKeys: [] }), undefined);
  setActiveFeatures({ fronts: { air: false, navies: false } }, null);
  const landOnly = await context();
  assert.match(landOnly, /Land formations: 4/);
  assert.doesNotMatch(landOnly, /Fleets|Air wings|air units|story vessels|map orders/);
  setActiveFeatures({ fronts: { battlefields: false, air: false, navies: false } }, null);
  assert.match(await context(), /^War Room roster unavailable\. Do not infer zero forces\.$/);
});
