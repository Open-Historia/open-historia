/*! Open Historia — peacetime staff decisions. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { giveDueParts } from "./deploy.js";
import { createStaff, warRoleOf } from "./staff.js";
import { war, worldOf } from "./testKit.js";

const a = "Aland", b = "Borduria", c = "Cisland";
const legend = { A: a, B: b, C: c };
const peace = war(a, b, { status: "ended" });

test("former rivals separated by a neutral never mobilise each other from old staff orders, even after a save", () => {
  for (const status of ["ended", "ceasefire"]) {
    const kit = worldOf({ layout: ["AACBB"], legend, wars: [{ ...peace, status }] });
    for (const [owner, col, target] of [[a, 0, 4], [b, 4, 0]]) {
      const unit = kit.stand(owner, 0, col);
      kit.order({ owner, by: "staff", kind: "attack", units: [unit.id], regions: [kit.id(0, target)] });
    }
    const guard = kit.stand(a, 0, 1);
    const line = kit.order({ owner: a, by: "player", kind: "hold", units: [guard.id], shape: "border", shapeAt: c });
    const looks = [];
    for (let turn = 0; turn < 2; turn++) {
      const next = kit.run(5, { staff: createStaff({ command: (run, owner) => looks.push(owner) }) });
      assert.deepEqual(next.incursions, []);
      assert.deepEqual(next.battles, []);
      assert.equal(next.at(guard.id).order, line.id);
      assert.equal(next.at(guard.id).mode, "defend");
      kit.forces = JSON.parse(JSON.stringify(next.forces));
    }
    assert.deepEqual(looks, []);
  }
});

test("a real incursion still brings defenders, but their pursuit cannot become a fresh incursion", () => {
  for (const by of ["player", "general", "story"]) {
    const kit = worldOf({ layout: ["AABB"], legend, wars: [peace] });
    const invader = kit.stand(a, 0, 0);
    const counter = kit.stand(b, 0, 1);
    kit.order({ owner: a, by, kind: "take", units: [invader.id], regions: [kit.id(0, 2)] });
    kit.order({ owner: b, by: "staff", kind: "attack", units: [counter.id], regions: [kit.id(0, 1)] });
    const run = kit.begin();
    run.markIncursions();
    assert.deepEqual(run.incursionsOn(a), []);
    assert.deepEqual(run.incursionsOn(b), ["aland"]);
    const looks = [];
    createStaff({ command: (run, owner, posture) => looks.push([owner, posture]) })(run, 0);
    assert.deepEqual(looks, [[b, "defend"]]);
    run.give({ owner: a, by, kind: "withdraw", units: [invader.id], to: kit.place(0, 1) });
    run.markIncursions();
    assert.deepEqual(run.incursionsOn(a), []);
    assert.deepEqual(run.incursionsOn(b), []);
    assert.equal(run.relations.hostile(a, b), false);
  }
});

test("the side defending in a new war is not the aggressor just because it began the previous one", () => {
  const kit = worldOf({ layout: ["AB"], legend, wars: [peace, war(b, a)] });
  const run = kit.begin();
  assert.equal(warRoleOf(run, a), "defender");
  assert.equal(warRoleOf(run, b), "aggressor");
});

test("a delayed staff attack stops at peace even during another war, and the active front goes ahead", () => {
  const kit = worldOf({ layout: ["BBAACC"], legend, wars: [war(a, b), war(a, c)] });
  const waiting = [0, 5].map((target, index) => {
    const unit = kit.stand(a, 0, 2 + index);
    const held = kit.order({ owner: a, by: "staff", kind: "hold", units: [unit.id] });
    return { day: 1, owner: a, by: "staff", units: [unit.id], under: { [unit.id]: held.id },
      order: { kind: "take", regions: [kit.id(0, target)] } };
  });
  const run = kit.begin();
  run.formationParts = waiting;
  run.setWars([peace, war(a, c)]);
  run.day = 1;
  giveDueParts(run);
  assert.deepEqual(run.formationParts, []);
  assert.deepEqual(run.orders.filter(row => row.kind === "take").map(row => row.regions), [[kit.id(0, 5)]]);
  assert.equal(run.troops[0].orderId, waiting[0].under[run.troops[0].id]);
  assert.equal(run.troops[0].mode, "defend");
});

test("staff formations caught across a settled border stand down instead of restarting combat the next morning", () => {
  const kit = worldOf({ layout: ["AACBB"], legend, wars: [peace] });
  const units = [[a, 4], [b, 0]].map(([owner, col]) => {
    const unit = kit.stand(owner, 0, col);
    kit.order({ owner, by: "staff", kind: "attack", units: [unit.id], regions: [kit.id(0, col)] });
    return unit;
  });
  const first = kit.run(1, { staff: createStaff() });
  assert.deepEqual(first.incursions, []);
  for (const { id } of units) {
    assert.equal(first.at(id).order, "");
    assert.equal(first.at(id).mode, "defend");
  }
  kit.forces = JSON.parse(JSON.stringify(first.forces));
  const resumed = kit.run(6, { staff: createStaff() });
  assert.deepEqual(resumed.incursions, []);
  assert.deepEqual(resumed.battles, []);
  assert.equal(resumed.run.relations.hostile(a, b), false);
});

test("a deliberate mode change on otherwise peaceful troops still counts", () => {
  const kit = worldOf({ layout: ["AB"], legend });
  const unit = kit.stand(a, 0, 1);
  kit.order({ owner: a, by: "staff", kind: "hold", units: [unit.id] });
  const run = kit.begin();
  run.markIncursions();
  assert.deepEqual(run.incursionsOn(b), []);
  run.setMode(a, [unit.id], "conquer");
  run.markIncursions();
  assert.deepEqual(run.incursionsOn(b), ["aland"]);
});
