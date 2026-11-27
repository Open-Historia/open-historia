import test from "node:test";
import assert from "node:assert/strict";
import { advancePoliticalActorPreview } from "./politicalEventPreview.js";
import { applyEventImpactsToWorld } from "./gameState.js";
import { getPoliticalProfile } from "./politicalActors.js";

const initial = () => ({
  polityOverrides: { Republic: { code: "Republic", name: "Republic" } },
  politicalActors: { byPolity: { Republic: { polityKey: "Republic", name: "Republic", parties: [] } } },
  countryStats: { Republic: { population: { total: 12345 } } },
});
const op = (op, polityKey, args) => ({ op, polityKey, argsJson: JSON.stringify(args) });
const event = (id, ops, polityChanges = []) => ({
  id, date: "2026-02-01", title: id, description: id, impacts: { politicalActorOps: ops, polityChanges },
});
const first = event("party-founded", [op("create-party", "Republic", { party: { id: "civic", name: "Civic Party" } })]);
const second = event("poll", [op("set-party-support", "Republic", { partyId: "civic", percent: 35 })]);
const committed = (world, events) => applyEventImpactsToWorld({ world, events, requirePoliticalActorOps: true }).world;

test("accepted segments carry exact party identity and mutations forward without writing the base", () => {
  const base = initial();
  const snapshot = structuredClone(base);
  assert.throws(() => advancePoliticalActorPreview(base, [second]), /Unknown party/);
  const a = advancePoliticalActorPreview(base, [first]);
  const b = advancePoliticalActorPreview(a, [second]);
  const result = committed(base, [first, second]);
  assert.deepEqual(b.politicalActors, result.politicalActors);
  assert.equal(getPoliticalProfile(b, "Republic").parties[0].support.percent, 35);
  assert.equal(getPoliticalProfile(a, "Republic").parties[0].support, undefined);
  assert.deepEqual(base, snapshot);
  assert.deepEqual(b.countryStats, base.countryStats);
});

test("preview uses the native rename re-key and permits subsequent operations by new identity", () => {
  const base = initial();
  const renamed = event("renamed", [op("create-party", "New Republic", { party: { id: "civic", name: "Civic Party" } })], [{ code: "Republic", name: "New Republic" }]);
  const later = event("poll-after-rename", [op("set-party-support", "New Republic", { partyId: "civic", percent: 39 })]);
  const preview = advancePoliticalActorPreview(advancePoliticalActorPreview(base, [renamed]), [later]);
  assert.deepEqual(preview.politicalActors, committed(base, [renamed, later]).politicalActors);
  assert.deepEqual(Object.keys(preview.politicalActors.byPolity), ["New Republic"]);
  assert.ok(base.politicalActors.byPolity.Republic);
});

test("a rename cannot overwrite an existing political identity in preview", () => {
  const base = initial();
  base.politicalActors.byPolity.Other = { polityKey: "Other", name: "Other" };
  const snapshot = structuredClone(base);
  assert.throws(() => advancePoliticalActorPreview(base, [event("clash", [], [{ code: "Republic", name: "Other" }])]), /Political Actor state/);
  assert.deepEqual(base, snapshot);
});

test("canonical application refuses missing or invalid accepted operations instead of committing partial politics", () => {
  const base = initial();
  const snapshot = structuredClone(base);
  assert.throws(() => committed(base, [first, event("bad", [op("set-party-support", "Republic", { partyId: "missing", percent: 80 })])]), /Accepted Political Actor operation: Unknown party/);
  assert.throws(() => committed(base, [event("malformed", [{ op: "set-government", polityKey: "Republic", argsJson: "broken" }])]), /Accepted Political Actor operation/);
  assert.throws(() => committed(base, [event("missing", [{ op: "set-government", argsJson: "{}" }])]), /lost during event normalization/);
  assert.deepEqual(base, snapshot);
});
