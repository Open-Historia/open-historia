// Run: node --test src/Game/AI/forcesOrderTroops.test.js
//
// A player's typed order can command their troops on the forces engine, with no request of its own: the skip's answer
// writes the command as forces lines for the player's country in the event that resolves that order (its actionIds),
// as [Directing the War] tells it ("whose voice" is the prompt's), and the turn carries it out as the war room would
// (storyOrders.js `commander`). The same lines anywhere else are not the player's word, and are not carried out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { forcesMoments, landSpawnsAsOrders, runTurnForces } from "./forcesTurn.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria", { startedDate: "1941-06-01" })];
const owners = new Map([["act-1", "Aland"], ["act-2", "Borduria"]]);
const orderOwners = (id) => owners.get(id) ?? "";

const turnOf = (kit, more = {}) => ({
  command: () => {},
  world: { forces: kit.forces, wars: kit.wars, fortifications: kit.fortifications, unitTypes: [] },
  atlas: kit.atlas,
  cities: [],
  readers: {
    controllerOf: (id) => kit.map.owners.get(id) ?? "",
    sovereignOf: (id) => kit.map.owners.get(id) ?? "",
    groupAreas: {},
    isGroup: () => false,
    groupOwnerOf: () => "",
    strengthOf: () => 1,
    militaryOf: () => null,
  },
  fromDate: "1941-06-22",
  toDate: "1941-06-29",
  seed: "campaign|4|1941-06-22",
  era: 2,
  players: ["Aland"],
  orderOwners,
  ...more,
});

test("an order line for a player's country is the player's command only in the event that resolves that player's order", () => {
  const events = [
    { id: "e1", date: "1941-06-23", impacts: { actionIds: ["act-1"], forces: ["send~Aland~2~region: B~take", "raise~Borduria~2"] } },
    { id: "e2", date: "1941-06-24", impacts: { forces: ["send~Aland~2~region: B~take"] } },
    { id: "e3", date: "1941-06-24", impacts: { actionIds: ["act-2"], forces: ["raise~Aland~2"] } },
  ];
  const moments = forcesMoments({ events, fromDate: "1941-06-22", days: 7, dayOf: (event) => Number(event.date.slice(-2)) - 22, orderOwners }).filter((moment) => moment.order);
  assert.deepEqual(moments.map((moment) => [moment.order.op, moment.order.country, moment.commander ?? ""]), [
    ["send", "Aland", "aland"],
    ["raise", "Borduria", ""],
    ["send", "Aland", ""],
    ["raise", "Aland", ""],
  ]);
});

test("the player's own command moves their troops as the war room would; the same line in another event does not", async () => {
  const kitOf = () => {
    const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
    kit.stand("Aland", 0, 0, { north: 0.1 });
    kit.stand("Aland", 0, 0, { north: -0.1 });
    return kit;
  };
  const target = (kit) => kit.id(0, 1);
  const commanded = await runTurnForces(turnOf(kitOf(), { events: [{ id: "e1", date: "1941-06-23", title: "The offensive", impacts: { actionIds: ["act-1"], forces: [`send~Aland~2~${target(kitOf())}~take`] } }] }));
  const sent = commanded.storyOrders.find((entry) => entry.line.startsWith("send"));
  assert.equal(sent.done, true, JSON.stringify(sent));
  assert.equal(sent.player, true);
  assert.ok(commanded.forces.orders.some((order) => order.owner === "Aland" && order.by === "player" && order.kind === "take"), "given as the player's own order");
  const unasked = await runTurnForces(turnOf(kitOf(), { events: [{ id: "e2", date: "1941-06-23", title: "Rumours", impacts: { forces: [`send~Aland~2~${target(kitOf())}~take`] } }] }));
  assert.deepEqual(unasked.storyOrders.map((entry) => [entry.done, entry.reason]), [[false, "a player commands it"]]);
});

test("a player's call-up goes as far as the war room's would, never past the army it may field", async () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  kit.stand("Aland", 0, 0);
  const result = await runTurnForces(turnOf(kit, { events: [{ id: "e1", date: "1941-06-23", title: "Mobilisation", impacts: { actionIds: ["act-1"], forces: ["raise~Aland~all"] } }] }));
  const raised = result.storyOrders.find((entry) => entry.line.startsWith("raise"));
  assert.equal(raised.done, true, JSON.stringify(raised));
  // (Its army may be 24 formations by its weight of 1: muster.js armySizeOf. One stands already.)
  assert.ok(raised.raised <= 23, `${raised.raised} called up`);
  // And a land unit the player's order spawned the old way is the same command, raised the engine's way.
  const spawned = landSpawnsAsOrders([{ id: "e1", impacts: { actionIds: ["act-1"], unitOps: [{ op: "spawn", unit: { type: "infantry", ownerCode: "Aland", lng: 20, lat: 52 } }] } }]);
  assert.deepEqual(spawned[0].impacts.forces, ["raise~Aland~1~[20, 52]"]);
  assert.deepEqual(spawned[0].impacts.actionIds, ["act-1"]);
});

test("the model is told so, and the turn tells it next time what was not carried out", () => {
  const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  assert.match(gameplay, /Only where the player's own order this turn commands its troops \(to raise them, send them somewhere, hold or pull back\) do you write that command, as the player gave it, in forces lines for the player's country, in the event that resolves that order \(the one listing its id in actionIds\) and in no other\./);
  assert.match(gameplay, /orderOwners: \(id\) => \{/);
  assert.match(gameplay, /entry\.player \? `the player's order for its troops, forces "\$\{entry\.line\}": not carried out, \$\{entry\.reason\}\.`/);
});
