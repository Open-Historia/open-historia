/*! Open Historia — command changes. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { commanderLeads, advisedForces } from "../Game/AI/advisorAutopilot.js";
import { divisionAssignments, manualBranches, takingCommand, transferCommand } from "./commandTransfer.js";
import { worldOf, war } from "./forces/testKit.js";
import { normalizeForces } from "./forces/state.js";
import { applyForcesOp } from "./forces/ops.js";

const owner = "Aland", opponent = "Borduria";
const game = { country: owner, gameDate: "2016-01-03" };
const fixture = () => {
  const kit = worldOf({ layout: ["AAABBB", "AAABBB", "......"], legend: { A: owner, B: opponent }, wars: [war(owner, opponent)] });
  const a = kit.stand(owner, 0, 0), b = kit.stand(owner, 1, 0), foreign = kit.stand(opponent, 0, 5);
  for (const [unit, by] of [[a, "player"], [b, "general"], [foreign, "player"]]) {
    kit.order({ owner: unit.owner, units: [unit.id], kind: "hold", by });
  }
  kit.fleet(owner, 2, 1, { state: "at-sea", order: { kind: "patrol", by: "player", to: kit.place(2, 2) } });
  kit.wing(owner, 0, 1, { mission: { kind: "support", by: "player", to: kit.place(1, 3) } });
  kit.wing(owner, 1, 1, { mission: { kind: "patrol", by: "story", to: kit.place(1, 1) } });
  const staffs = [{ owner, looked: game.gameDate, mobilised: "2016-01-01", foes: "borduria" }];
  return { game, world: { forces: normalizeForces({ ...kit.forces, staffs }), wars: kit.wars } };
};

test("a deliberate handover replaces personal plans for the chosen arms without touching other seats", () => {
  const state = fixture();
  const old = state.world.forces;
  assert.ok(old.fleets[0].order && old.wings.every(wing => wing.mission));
  const all = transferCommand(state, { war: true });
  assert.deepEqual(commanderLeads(all.game), { army: true, navy: true, air: true });
  const forces = all.world.forces;
  assert.equal(forces.orders.filter(o => o.state === "stopped" && o.owner === owner).length, 2);
  assert.equal(forces.formations.filter(f => f.order).length, 1);
  assert.deepEqual(forces.formations.find(f => f.owner === opponent), old.formations.find(f => f.owner === opponent));
  assert.equal(forces.staffs[0].looked, "");
  assert.equal(forces.staffs[0].mobilised, "2016-01-01");
  assert.ok(!forces.fleets[0].order && !forces.wings[0].mission);
  assert.equal(forces.wings[1].mission.by, "story");
  assert.ok(old.formations.every(f => f.order));
  const air = transferCommand(state, { kind: "air", fromRoom: true, value: true });
  assert.deepEqual(commanderLeads(air.game), { army: false, navy: false, air: true });
  assert.ok(!air.world.forces.wings[0].mission);
  assert.deepEqual(air.world.forces.orders, old.orders);
  assert.deepEqual(air.world.forces.fleets, old.fleets);
  const guest = transferCommand(state, { war: true }, opponent);
  assert.deepEqual(advisedForces(guest.game, [owner, opponent]).land, [opponent]);
  assert.equal(guest.world.forces.orders.filter(o => o.state === "stopped").length, 1);
  assert.ok(guest.world.forces.fleets[0].order);
  assert.equal(guest.game.advisorAutopilot, undefined);
});

test("only the arm that received a manual order leaves the commander's control", () => {
  const state = fixture();
  const original = { ...game, advisorAutopilot: { on: true, mode: "ask", kinds: { plans: false, actions: true } } };
  const change = op => takingCommand(original, manualBranches(op));
  for (const op of ["release", "mode", "cancel", "order"]) {
    const { game: next } = change({ op });
    assert.deepEqual(commanderLeads(next), { army: false, navy: true, air: true });
    assert.equal(next.advisorAutopilot.on, true);
    assert.equal(next.advisorAutopilot.kinds.plans, false);
    assert.equal(next.advisorAutopilot.mode, "ask");
    assert.deepEqual(takingCommand(next, ["land"]), {});
  }
  assert.deepEqual(commanderLeads(change({ op: "fleet" }).game), { army: true, navy: false, air: true });
  assert.deepEqual(commanderLeads(change({ op: "wing" }).game), { army: true, navy: true, air: false });
  assert.deepEqual(commanderLeads(change({ op: "landing", cover: ["w1"] }).game), { army: false, navy: false, air: false });
  for (const op of ["name", "army", "reinforce", "build", "callup"]) assert.deepEqual(change({ op }), {});
  assert.equal(transferCommand(state, { on: true }).world, undefined);
  const refused = applyForcesOp(state.world.forces, { op: "order", units: ["never"], kind: "hold" }, { player: owner });
  assert.ok(refused.error);
  assert.deepEqual(commanderLeads(original), { army: true, navy: true, air: true });
});

test("the war room counts actual orders separately from attack mode and can take over a legacy manual front", () => {
  const {world} = fixture();
  const delegated = transferCommand({game,world},{war:true}).game;
  const rows = world.forces.formations.filter(f => f.owner === owner);
  const old = world.forces.orders[0];
  const orders = new Map(world.forces.orders.map(o => [o.id,o]));
  orders.set("new", { ...old, kind:"take", id:"new", by:"staff" });
  const units = [{ ...rows[0], mode:"attack" }, { ...rows[1], order:"new", mode:"conquer" }];
  const summary = divisionAssignments(units,orders);
  assert.deepEqual(summary,{manual:1,conflicting:1,groups:{hold:[rows[0].id],take:[rows[1].id],attack:[],other:[]}});
  const handover = transferCommand({game:delegated,world},{kind:"army",value:true,fromRoom:true});
  assert.ok(handover.world.forces.formations.filter(f=>f.owner===owner).every(f=>!f.order));
  assert.deepEqual(handover.world.forces.wings,world.forces.wings);
  assert.deepEqual(handover.world.forces.fleets,world.forces.fleets);
});
