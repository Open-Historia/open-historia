/*! Open Historia — peacetime order lifecycle. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "./testKit.js";
import { ORDER_REASON_TEXTS } from "./orderWords.js";

const A = "Aland", B = "Borduria", C = "Cisland";
const legend = { A, B, C };
const date = "2016-05-01";
const ended = war(A, B, { status: "ended", endedDate: date });
const staff = (owner, struck) => ({ owner, looked: date, foes: "", struck });
const old = "2016-04-30";
const later = "2016-05-02";

test("reload after peace retires staff counterattacks, orphan stances and old routes on both sides", () => {
  const kit = worldOf({ layout: ["AAAABBBB"], legend, wars: [ended], players: [A] });
  const units = [kit.stand(A, 0, 0, { mode: "conquer" }), kit.stand(B, 0, 3), kit.stand(B, 0, 2, { mode: "attack" })];
  const move = kit.order({ owner: A, by: "player", kind: "move", to: kit.place(0, 5), issued: old, units: [units[0].id] });
  const reply = kit.order({ owner: B, by: "staff", kind: "attack", regions: [kit.id(0, 3)], issued: later, units: [units[1].id] });
  kit.forces.staffs = [staff(B, "aland")];
  const result = kit.run(4);
  for (const order of [move, reply]) assert.equal(result.order(order.id).reason, ORDER_REASON_TEXTS.warOver);
  for (const unit of units) assert.equal(result.at(unit.id).mode, "defend");
  assert.deepEqual(result.incursions, []);
});

test("fresh player orders after the treaty still work", () => {
  const kit = worldOf({ layout: ["AAABB"], legend, wars: [ended], players: [A] });
  const unit = kit.stand(A, 0, 0);
  const sent = kit.order({ owner: A, by: "player", kind: "take", issued: later, units: [unit.id], regions: [kit.id(0, 4)] });
  const result = kit.run(1);
  assert.notEqual(result.order(sent.id).reason, ORDER_REASON_TEXTS.warOver);
  assert.ok(result.incursions.some(incursion => incursion.by === A && incursion.on === B));
});

test("a separate peace preserves the other front and routes home", () => {
  const kit = worldOf({ layout: ["BAAAAAC"], legend, wars: [war(A, C)], players: [A] });
  const one = kit.stand(A, 0, 3), two = kit.stand(A, 0, 4);
  const back = kit.stand(A, 0, 1, { mode: "attack" });
  const order = (i, unit) => kit.order({ owner: A, by: "player", kind: "take", issued: old, units: [unit.id], regions: [kit.id(0, i)] });
  const west = order(0, one), east = order(6, two);
  const home = kit.order({ owner: A, by: "general", kind: "withdraw", units: [back.id], to: kit.place(0, 5) });
  const result = kit.run(1, { peaceTreaties: [{ sides: [[A], [B, C]], left: [B], date }] });
  assert.equal(result.order(west.id).reason, ORDER_REASON_TEXTS.warOver);
  assert.equal(result.at(one.id).mode, "defend");
  assert.equal(result.at(two.id).order, east.id);
  assert.equal(result.at(back.id).order, home.id);
  assert.equal(result.at(back.id).mode, "defend");
  assert.deepEqual(result.incursions, []);
});

test("a renewed war and a hostile occupation are not stopped by an older peace", () => {
  for (const active of [B, C]) {
    const kit = worldOf({ layout: ["AAABB"], legend, wars: [ended, war(A, active)], players: [A] });
    const target = kit.id(0, 4);
    const unit = kit.stand(A, 0, 0);
    const order = kit.order({ owner: A, kind: "take", issued: old, units: [unit.id], regions: [target] });
    const result = kit.run(1, { controllerOf: id => id === target ? active : A });
    assert.equal(result.at(unit.id).order, order.id);
  }
});
