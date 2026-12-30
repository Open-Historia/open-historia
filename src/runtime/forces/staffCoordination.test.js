/*! Open Historia — temporary assignments across orders. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { createStaff } from "./staff.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
function campaign({ relief = false, by = "staff", delegate = true, strength = 100 } = {}) {
  const edge = relief ? "BBBAAAAAAAAAAAAA" : "BBBBBBBBBBBBBBBB";
  const kit = worldOf({ layout: [edge, relief ? "BABAAAAAAAAAAAAA" : "BAAAAAAAAAAAAAAA", edge],
    legend, wars: [war("Aland", "Borduria")], step: 0.3, era: 2 });
  const held = kit.stand("Aland", 1, 1, { mode: "defend" });
  const owner = relief ? "Aland" : "Borduria";
  if (relief) kit.stand("Borduria", 1, 2, { mode: "defend" });
  const assigned = new Map();
  for (const row of [0, 2]) {
    const units = [0, 1, 2].map(col => kit.stand(owner, relief ? 1 : row, relief ? 3 : 1 + col, {
      mode: "conquer", strength, north: relief ? (row === 2 ? -0.15 : 0.15) : 0,
      east: relief ? col * 0.1 : 0,
    }).id);
    const order = kit.order({ owner, kind: "move", by, units, to: kit.place(row, relief ? 0 : 13) });
    for (const id of units) assigned.set(id, order.id);
  }
  const run = kit.begin({ staff: createStaff({ command: () => {} }), players: ["Aland", "Borduria"],
    advised: { land: delegate ? [owner] : [] } });
  const post = run.troops.find(troop => troop.id === held.id);
  const sent = () => run.troops.filter(troop => troop.detour?.focus === post);
  return { run, post, sent, assigned };
}

test("two columns share a crossing, contain the isolated troops and return to their own orders", t => {
  const { run, post, sent, assigned } = campaign();
  t.after(() => run.release());
  run.step();
  assert.equal(post.cornered, "squeezed");
  assert.equal(sent().length, 2);
  assert.equal(new Set(sent().map(troop => troop.orderId)).size, 2);
  assert.ok(sent().every(troop => troop.detour.kind === "ring"));
  assert.deepEqual(sent()[0].detour.middle, sent()[1].detour.middle);
  assert.notDeepEqual(sent()[0].detour.places[0], sent()[1].detour.places[0]);
  run.step();
  assert.equal(post.cornered, "pocket");
  assert.ok(sent().some(troop => troop.detour.prey === post));
  for (let day = 0; day < 10; day++) run.step();
  assert.equal(post.fate, "surrendered");
  assert.equal(sent().length, 0);
  assert.ok(run.troops.some(troop => assigned.get(troop.id) === troop.orderId && troop.moved > 0));
  const result = run.result();
  assert.ok(result.forces.orders.some(order => order.notes?.some(note => note.text.includes("Closing the ring"))));
  assert.equal(result.losses.find(row => row.owner === post.owner).surrendered, 1);
});

test("a threatened friendly force gets help and recovers supply without permanently diverting the column", t => {
  const { run, post, sent } = campaign({ relief: true });
  t.after(() => run.release());
  run.step();
  assert.equal(post.cornered, "pocket");
  assert.ok(sent().length && sent().every(troop => troop.detour.kind === "aid"));
  for (let day = 0; day < 9; day++) run.step();
  assert.equal(post.gone, false);
  assert.equal(post.pocket, 0);
  assert.ok(post.feed > 0);
  assert.equal(sent().length, 0);
});

test("manual, scripted, exhausted and undelegated formations are never borrowed", t => {
  for (const settings of [{ by: "player" }, { by: "story" }, { delegate: false }, { strength: 50 }]) {
    const { run, sent } = campaign(settings);
    t.after(() => run.release());
    run.step();
    assert.equal(sent().length, 0);
  }
});

test("a peace between the morning decisions ends the intervention", t => {
  const { run, sent } = campaign();
  t.after(() => run.release());
  run.step();
  assert.equal(sent().length, 2);
  run.setWars([]);
  run.step();
  assert.equal(sent().length, 0);
});

test("tired divisions are relieved on the ground, while manual orders and routes stay assigned", t => {
  const kit = worldOf({ layout: ["AAAABBB"], legend, wars: [war("Aland", "Borduria")], step: 0.6 });
  const slow = kit.stand("Aland", 0, 1, { strength: 56 });
  const active = kit.stand("Aland", 0, 1, { east: 0.35 });
  const personal = kit.stand("Aland", 0, 1, { north: 0.1 });
  const reserve = kit.stand("Aland", 0, 0, { east: 0.4 });
  const advance = kit.order({ owner: "Aland", by: "staff", kind: "take",
    units: [slow.id, active.id], regions: [kit.id(0, 4)] });
  const guard = kit.order({ owner: "Aland", by: "player", kind: "dig", units: [personal.id] });
  const run = kit.begin({ players: ["Aland"], advised: { land: ["Aland"] },
    staff: createStaff({ command: () => {} }) });
  t.after(() => run.release());
  run.step();
  const result = run.result(), body = result.forces;
  const unit = member => body.formations.find(row => row.id === member.id);
  assert.equal(unit(personal).order, guard.id);
  assert.equal(unit(reserve).order, advance.id);
  assert.equal(unit(active).order, advance.id);
  assert.notEqual(unit(slow).order, advance.id);
  assert.equal(unit(slow).mode, "defend");
  const kept = body.orders.find(row => row.id === advance.id);
  assert.deepEqual(new Set(kept.units), new Set([active.id, reserve.id]));
  assert.ok(result.log.some(row => row.k === "rotation" && row.relieved === 1));
  assert.ok(unit(slow).strength < 57, "a rest is not instant recovery");
});
