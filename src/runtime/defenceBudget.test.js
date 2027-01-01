/*! Open Historia — Modern Day defence accounts. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { formationRow, formationRecord } from "./forces/state.js";
import { defenceBudget, defenceIndex, defenceReadiness } from "./defenceBudget.js";

const owner = "Portugal";
const infantry = { owner, strength: 100, kind: "infantry", state: "ready" };
const fixture = () => ({
  forces: {
    formations: [infantry, { ...infantry, strength: 50 }, { ...infantry, owner: "Spain" }],
    wings: [{ owner, kind: "fighter", strength: 100 }],
    fleets: [{ owner, kind: "escort", strength: 100, state: "in-port" }],
  },
  countryStats: { Portugal: { military: { technology: 50 } } },
});

test("normal peacetime provision is already included, with no phantom payroll or double billing", () => {
  const unknown = defenceBudget({}, owner);
  assert.equal(unknown.reference, null);
  assert.equal(unknown.personnel, 0);
  assert.equal(unknown.delta, 0);
  const world = fixture();
  world.startingForces = structuredClone(world.forces);
  const index = defenceIndex(world);
  const home = defenceBudget(world, owner, 100, index);
  assert.equal(home.personnel, 15000);
  assert.equal(defenceBudget(world, "Spain", 100, index).personnel, 10000);
  assert.equal(home.war, 0);
  assert.equal(home.operations, 0);
  assert.equal(home.baseline, 3);
  assert.equal(home.delta, 0);
  assert.ok(home.air > 0 && home.navy > 0 && home.land > 0);
  assert.ok(Math.abs(home.land + home.air + home.navy - home.total) < 1e-10);
});

test("recruitment, modernisation, disarmament and explicit unit types are priced against a fixed roster", () => {
  const world = fixture();
  const opening = defenceBudget(world, owner);
  world.modernDayFinance = { reference: { Portugal: opening.reference } };
  world.forces.formations.push(infantry);
  const raised = defenceBudget(world, owner);
  assert.ok(raised.total > opening.total);
  world.modernDayFinance = { byPolity: { Portugal: { defenceReference: opening.reference } } };
  assert.deepEqual(defenceBudget(JSON.parse(JSON.stringify(world)), owner), raised);
  world.forces.formations[2] = { ...infantry, kind: "armor" };
  const armour = defenceBudget(world, owner);
  assert.ok(armour.total > raised.total);
  world.countryStats.Portugal.military.technology = 90;
  const modern = defenceBudget(world, owner);
  assert.ok(modern.total > armour.total);
  world.unitTypes = [{ base: "armor", id: "heavy", toughness: 2, attack: 2 }];
  world.forces.formations[2].unitType = "heavy";
  assert.ok(defenceBudget(world, owner).total > modern.total);
  world.forces.fleets[0].kind = "carrier";
  assert.ok(defenceBudget(world, owner).navy > modern.navy);
  world.forces = {};
  const demobilised = defenceBudget(world, owner);
  assert.ok(demobilised.total > 0 && demobilised.total < opening.total);
  assert.equal(demobilised.personnel, 0);
  assert.equal(demobilised.reference, opening.reference);
});

test("wartime mobilisation, land combat, flying and patrol costs end independently", () => {
  const world = fixture();
  world.wars = [{ status: "active", sideA: ["PORTUGAL"], sideB: ["Spain"] }];
  const mobilised = defenceBudget(world, owner);
  assert.ok(mobilised.total > mobilised.baseline * 1.4);
  assert.equal(defenceBudget(world, "France").atWar, false);
  world.forces.formations[0] = { ...infantry, state: "fighting" };
  const front = defenceBudget(world, owner);
  world.forces.fleets[0].state = "at-sea";
  const patrol = defenceBudget(world, owner);
  world.forces.wings[0].mission = { kind: "support", state: "standing" };
  const air = defenceBudget(world, owner);
  assert.ok(front.total > mobilised.total && patrol.total > front.total && air.total > patrol.total);
  world.wars[0].status = "ended";
  world.forces.wings[0].mission.state = "done";
  const peace = defenceBudget(world, owner);
  assert.equal(peace.war, 0);
  assert.equal(peace.operations, patrol.operations);
  assert.ok(Math.abs(air.land + air.navy + air.air + air.operations + air.war - air.total) < 1e-10);
});

test("defence funding scales appropriations once and has bounded, diminishing combat returns", () => {
  assert.deepEqual([0, 50, 100, 200, 999].map(defenceReadiness), [.75, .75, 1, 1.2, 1.2]);
  assert.ok(defenceReadiness(150) > 1.1 && defenceReadiness(150) < 1.2);
  assert.equal(defenceBudget(fixture(), owner, 150).total, 4.5);
});

test("an older save already above its peacetime muster pays for the excess at the first assessment", () => {
  const standing = { countryStats: { Portugal: { population: { total: 10000000 } } },
    forces: { formations: [infantry] } };
  const raised = structuredClone(standing);
  raised.forces.formations = Array(100).fill(infantry);
  const old = defenceBudget(standing, owner);
  const next = defenceBudget(raised, owner);
  assert.equal(old.total, 3);
  assert.ok(next.total > old.total);
  assert.ok(next.reference > old.reference && next.reference < 100);
  raised.modernDayFinance = { byPolity: { Portugal: { defenceReference: next.reference } } };
  assert.deepEqual(defenceBudget(raised, owner), next);
  raised.forces.formations = [infantry];
  assert.ok(defenceBudget(raised, owner).total < next.total);
});

test("the roster in an economy preview and the one in a confirmed payment have identical upkeep", () => {
  const live = fixture();
  live.forces.formations = live.forces.formations.map((u, i) => formationRecord({
    ...u, id: "land-" + i, lng: -8, lat: 41, state: i ? "moving" : "ready",
    kind: i === 1 ? "armor" : "infantry",
  }));
  const saved = structuredClone(live);
  saved.forces.formations = saved.forces.formations.map(formationRow);
  const a = defenceIndex(live), b = defenceIndex(saved);
  assert.deepEqual(b.roster, a.roster);
  assert.equal(defenceBudget(saved, owner, 100, b).personnel, 15000);
  assert.deepEqual(defenceBudget(saved, owner, 100, b), defenceBudget(live, owner, 100, a));
});
