// Run: node --test src/runtime/forces/peaceMissions.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ORDER_REASON_TEXTS } from "./orderWords.js";
import { retirePeaceMissions } from "./peaceMissions.js";
import { war, worldOf } from "./testKit.js";

const worldAtSea = (more) => worldOf({
  layout: ["AA~~~~BB", "AA~~~~BB", "AA~~~~CC"],
  legend: { A: "Aland", B: "Borduria", C: "Cyre" },
  players: ["Aland"],
  ...more,
});
const peace = (date) => (owner) => new Map(owner === "Aland" ? [["borduria", date]] : []);

test("the first morning after a settlement or a mid-run ceasefire cancels strikes before take-off", () => {
  const conflict = war("Aland", "Borduria");
  const world = worldAtSea({ wars: [conflict] });
  world.wing("Aland", 0, 0, { mission: { kind: "strike", by: "story", to: world.place(1, 6), issued: "2016-07-19" } });
  const date = "2017-06-15";
  const ceasefire = world.begin();
  ceasefire.setWars([{ ...conflict, status: "ceasefire" }]);
  const settled = world.begin({ wars: [{ ...conflict, status: "ended", endedDate: date }] });
  const left = world.begin({ wars: [], peaceTreaties: [{ sides: [conflict.sideA, conflict.sideB], date, left: ["Borduria"] }] });
  for (const run of [ceasefire, settled, left]) {
    run.step();
    assert.equal(run.wings[0].mission.state, "stopped");
    assert.equal(run.wings[0].aloft, false);
  }
});

test("a saved strike stops at peace, without cancelling a later flight or a separate war", () => {
  const world = worldAtSea({ wars: [war("Aland", "Cyre")] });
  const to = world.place(1, 6);
  const send = (issued, more) => world.wing("Aland", 0, 0, {
    mission: { kind: "strike", by: "story", to, issued, ...more },
  });
  send("2016-07-19");
  send("2017-06-15", { kind: "interdict", by: "player" });
  send("2017-06-16");
  send("2016-07-19", { to: world.place(2, 6) });
  send("2016-07-19", { kind: "patrol" });
  send("2016-07-19", { state: "done" });
  const run = world.begin();
  retirePeaceMissions(run, peace("2017-06-15"));
  const missions = run.result().forces.wings.map((wing) => wing.mission);
  assert.deepEqual(missions.map((entry) => entry.state), ["stopped", "stopped", "standing", "standing", "standing", "done"]);
  assert.equal(missions[0].reason, ORDER_REASON_TEXTS.warOver);
  assert.equal(world.forces.wings[0].mission.state, "standing");
});

test("title still identifies a former enemy on occupied land unless a current enemy holds it", () => {
  const world = worldAtSea({ wars: [war("Aland", "Cyre")] });
  for (const col of [6, 7]) world.wing("Aland", 1, 1, { mission: { kind: "supply", to: world.place(0, col), by: "staff" } });
  const run = world.begin();
  run.holders.setLand(world.region(0, 6), "Aland");
  run.holders.setLand(world.region(0, 7), "Cyre");
  retirePeaceMissions(run, peace(""));
  assert.deepEqual(run.wings.map((wing) => wing.mission.state), ["stopped", "standing"]);
});

test("a blockade and bombardment stop while escorts, other targets and ships heading home keep their orders", () => {
  const world = worldAtSea();
  const send = (kind, more) => world.fleet("Aland", 1, 3, {
    order: { kind, by: "player", state: "under-way", issued: "99-03-08", ...more },
  });
  const first = send("blockade", { against: "BORDURIA" });
  send("bombard", { to: world.place(1, 6) });
  send("attack", { against: "Cyre", to: world.place(1, 6) });
  send("hunt", { against: "Borduria", issued: "124-01-01" });
  send("escort", { cover: [first.id] });
  send("port");
  const run = world.begin();
  run.fleets[0].course = [world.place(1, 4)];
  retirePeaceMissions(run, peace("123-02-01"));
  assert.deepEqual(run.fleets.map((ship) => ship.order.state), ["stopped", "stopped", "under-way", "under-way", "under-way", "under-way"]);
  assert.equal(run.fleets[0].course, null);
  assert.equal(run.fleets[1].order.reason, ORDER_REASON_TEXTS.warOver);
});

test("a staff blockade reissued months after the last war ends does not become a fresh player order", () => {
  const world = worldAtSea({ wars: [war("Aland", "Borduria", { status: "ended", endedDate: "2017-06-15" })] });
  for (const by of ["staff", "player", "story"]) {
    world.fleet("Aland", 1, 3, {
      order: { kind: "blockade", against: "Borduria", by, state: "under-way", issued: "2017-12-28" },
    });
  }
  const run = world.begin();
  run.step();
  assert.deepEqual(run.fleets.map((ship) => ship.order.state), ["stopped", "under-way", "under-way"]);
  assert.equal(run.fleets[0].order.reason, ORDER_REASON_TEXTS.warOver);
});

test("troops already at sea return home instead of taking the beach after a ceasefire", () => {
  const world = worldAtSea();
  const troop = world.stand("Aland", 1, 1);
  const ship = world.fleet("Aland", 1, 4, {
    kind: "transports", port: world.place(1, 2), cargo: [troop.id],
    order: { kind: "transport", landing: world.id(1, 6), to: world.place(1, 5), state: "under-way", sailed: true },
  });
  const run = world.begin();
  retirePeaceMissions(run, peace(""));
  assert.equal(run.fleetById.get(ship.id).order.state, "stopped");
  for (let day = 0; day < 14; day += 1) run.step();
  assert.equal(run.fleetById.get(ship.id).cargo.length, 0);
  assert.equal(run.holders.holder(run.troops[0].region), "Aland");
  assert.equal(run.result().incursions.length, 0);
});

test("a transfer of both title and control retires old strikes on home territory, but keeps later orders", () => {
  const world = worldAtSea();
  for (const issued of ["2016-07-19", "2017-06-16"]) {
    world.wing("Aland", 0, 0, { mission: { kind: "strike", by: "story", to: world.place(1, 6), issued } });
  }
  const run = world.begin({ controllerOf: () => "Aland", sovereignOf: () => "Aland" });
  retirePeaceMissions(run, peace("2017-06-15"));
  assert.deepEqual(run.wings.map(wing => wing.mission.state), ["stopped", "standing"]);
});
