/*! Open Historia — reviewing and replacing joint orders. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { commandDesk, issueJointOrders, jointOrders } from "./chief.js";
import { readGround } from "./report.js";
import { worldOf, war } from "./testKit.js";
import { setTypes } from "../unitTypeSets.js";

const player = "Aland", west = "Cisland", east = "Borduria";
const fixture = (wars = [war(player, east), war(player, west)], layout = ["CCAABB", "CCAABB", "~~~~~~"]) => {
  const kit = worldOf({ layout, legend: { A: player, B: east, C: west }, wars });
  const desk = (extra = {}) => commandDesk({
    world: { wars, forces: kit.forces, unitTypes: setTypes("missile-age") },
    game: { country: player, gameDate: "2016-01-02", round: 2 },
    ground: readGround(kit.input()), navies: true, aircraft: true, era: 3, ...extra,
  });
  return { kit, desk };
};
const release = { land: "release", sea: "release", air: "release" };

test("only explicit reassignment may recall moving forces and cancel standing tasks across all branches", () => {
  const { kit, desk } = fixture();
  const troop = kit.stand(player, 0, 3, { state: "moving", mode: "conquer" });
  kit.order({ owner: player, by: "player", kind: "take", units: [troop.id], regions: [kit.id(0, 4)] });
  const ship = kit.fleet(player, 2, 2, { state: "at-sea", order: { kind: "patrol", to: kit.place(2, 3) } });
  const wing = kit.wing(player, 0, 3, { mission: { kind: "support", to: kit.place(0, 4) } });
  const idle = kit.wing(player, 0, 3);
  assert.deepEqual(jointOrders(desk(), release), []);
  assert.deepEqual(jointOrders(desk({ replace: 1 }), release), []);
  const ready = desk({ replace: true });
  const cancel = jointOrders(ready, release);
  assert.deepEqual(cancel.map(row => row.previous.map(([id, task]) => [id, task.kind])),
    [[[troop.id, "take"]], [[ship.id, "patrol"]], [[wing.id, "support"]]]);
  const next = issueJointOrders(ready, cancel);
  assert.equal(next.formations[0].order, "");
  assert.equal(next.formations[0].mode, "defend");
  assert.equal(next.fleets[0].order, null);
  assert.equal(next.wings[0].mission, null);
  assert.throws(() => issueJointOrders(desk(), cancel), /stale/);
  const recall = jointOrders(ready, { land: "stay", sea: "port", air: "grounded", wings: [wing.id] });
  const recalled = issueJointOrders(ready, recall);
  const hold = recalled.orders.find(row => row.id === recalled.formations[0].order);
  assert.equal(hold.kind, "hold");
  assert.ok(!hold.to && !hold.slots);
  assert.equal(recalled.fleets[0].order.kind, "port");
  assert.equal(recalled.wings[0].mission.kind, "grounded");
  assert.equal(recalled.wings.find(w => w.id === idle.id).mission, null);
  kit.order({ owner: player, kind: "dig", units: [troop.id] });
  assert.throws(() => issueJointOrders(desk({ replace: true }), cancel), /stale/);
});

test("reassignment still excludes combat, withdrawals, transfers and protected landing forces", () => {
  const { kit, desk } = fixture();
  const passenger = kit.stand(player, 0, 2);
  kit.stand(player, 1, 2, { state: "fighting" });
  kit.stand(player, 0, 3, { state: "falling-back" });
  const withdrawing = kit.stand(player, 1, 3);
  kit.order({ owner: player, kind: "withdraw", units: [withdrawing.id], to: kit.place(0, 2) });
  const landing = kit.id(0, 4);
  const carrier = kit.fleet(player, 2, 2, { kind: "transport", order: { kind: "transport", landing, carry: [passenger.id] } });
  kit.fleet(player, 2, 3, { order: { kind: "escort", cover: [carrier.id] } });
  kit.fleet(player, 2, 4, { state: "fighting" });
  kit.fleet(player, 2, 2, { refit: 4 });
  kit.wing(player, 0, 3, { rebase: kit.place(0, 2) });
  kit.wing(player, 1, 3, { mission: { kind: "patrol", landing, to: kit.place(0, 4) } });
  kit.stand(east, 0, 4);
  kit.fleet(east, 2, 4);
  kit.wing(east, 1, 5);
  const ready = desk({ replace: true });
  assert.deepEqual([ready.land, ready.sea, ready.air], [[], [], []]);
  assert.deepEqual(jointOrders(ready, release), []);
});

test("two simultaneous advances preserve both army orders and reject double assignment", () => {
  const { kit, desk } = fixture();
  const units = [2, 3].map(col => kit.stand(player, 0, col));
  const armies = units.map(unit => kit.army({ owner: player, units: [unit.id], name: unit.id }));
  const ready = desk({ replace: true });
  const rows = [west, east].flatMap((area, i) => jointOrders(ready, { area, land: "advance", picked: [units[i].id] }));
  assert.equal(rows.length, 2);
  const next = issueJointOrders(ready, rows);
  for (const [i, area] of [west, east].entries()) {
    const troop = next.formations.find(u => u.id === units[i].id);
    assert.equal(troop.army, armies[i].id);
    const order = next.orders.find(o => o.id === troop.order);
    assert.deepEqual([order.kind, order.shapeAt, order.state], ["take", area, "standing"]);
    assert.equal(order.target, area);
    assert.ok(order.regions?.length > 0);
    assert.ok(order.arrows[troop.id].length >= 2);
  }
  assert.throws(() => issueJointOrders(ready, [...rows, rows[0]]), /stale/);
  assert.deepEqual(kit.forces.orders, []);
});

test("naval and air tasks use selected ids, appropriate weapons and actual enemy territory", () => {
  const { kit, desk } = fixture();
  const cruiser = kit.fleet(player, 2, 2);
  kit.fleet(player, 2, 3, { kind: "escort" });
  const fighter = kit.wing(player, 0, 2);
  const patrol = kit.wing(player, 0, 3, { kind: "patrol" });
  kit.wing(player, 0, 2, { ready: 1 });
  kit.wing(player, 0, 2, { base: [-70, 0] });
  const ready = desk();
  const holder = at => ready.ground.holders.holder(ready.ground.atlas.regionAt(...at));
  for (const air of ["support", "strike", "supply", "interdict"]) {
    const rows = jointOrders(ready, { area: east, sea: "bombard", air });
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0].ids, [cruiser.id]);
    assert.deepEqual(rows[1].ids, [fighter.id]);
    const next = issueJointOrders(ready, rows);
    assert.equal(holder(next.fleets[0].order.to), east);
    assert.equal(holder(next.wings[0].mission.to), east);
    assert.equal(next.wings[0].mission.kind, air);
  }
  for (const air of ["ships", "hunt"]) {
    const rows = jointOrders(ready, { area: east, sea: "hunt", air, wings: [patrol.id], ships: [cruiser.id] });
    assert.deepEqual(rows.map(row => row.ids), [[cruiser.id], [patrol.id]]);
    const next = issueJointOrders(ready, rows);
    assert.equal(next.fleets[0].order.against, east);
    assert.equal(next.wings[1].mission.kind, air);
  }
  assert.deepEqual(jointOrders(ready, { area: east, sea: "attack", air: "strike", ships: [], wings: ["absent"] }), []);
});

test("island air missions work without a land front but no attack survives a ceasefire", () => {
  for (const active of [true, false]) {
    const { kit, desk } = fixture([war(player, east, { status: active ? "active" : "ceasefire" })], ["AA~BB", "AA~BB", "~~~~~"]);
    kit.wing(player, 0, 1);
    kit.fleet(player, 2, 0);
    const rows = jointOrders(desk({ navies: false }), { area: east, air: "strike" });
    assert.equal(rows.length, active ? 1 : 0);
    if (!active) {
      for (const sea of ["attack", "hunt", "bombard", "blockade"]) {
        assert.deepEqual(jointOrders(desk(), { area: east, sea, air: "supply" }), []);
      }
    }
  }
});
