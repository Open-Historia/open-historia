// Run: node --test src/runtime/forces/storyOrders.test.js
//
// "it needs to be possible for scripted events to direct forces in war properly and well and for the ai to direct
// what happens if it wants (it must be very simple for the ai and for scripted events to operate)" (the owner,
// 2026-11-24): one line an order, carried out by the engine.
import test from "node:test";
import assert from "node:assert/strict";
import { forceOrderWords, normalizeForceOrders, placeKeyOf, readForceOrder } from "../forceOrders.js";
import { carryOutStoryOrder, placeOf } from "./storyOrders.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const kitOf = () => {
  const kit = worldOf({ layout: ["AABB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const cities = [
    { name: "Alba", lng: kit.place(0, 0)[0], lat: kit.place(0, 0)[1], population: 500000, capital: true },
    { name: "Brod", lng: kit.place(0, 3)[0], lat: kit.place(0, 3)[1], population: 500000, capital: true },
  ];
  return { kit, cities };
};
const live = (run, owner) => run.orders.filter((order) => order.owner === owner && (order.state === "standing" || order.state === "under-way"));

test("an order is one line, read the same from the model, a scripted event and a stored event", () => {
  assert.deepEqual(readForceOrder("raise~Germany~8~city: Berlin"), { op: "raise", country: "Germany", count: 8, place: "city: Berlin" });
  assert.deepEqual(readForceOrder("send~Germany~all~region: Pomorskie~take"), { op: "send", country: "Germany", count: 0, place: "region: Pomorskie", aim: "take" });
  assert.equal(readForceOrder("send~Germany~2~region: Pomorskie").aim, "hold", "held where no aim is said");
  assert.deepEqual(readForceOrder("posture~Poland~Defend"), { op: "posture", country: "Poland", posture: "defend" });
  assert.deepEqual(readForceOrder("lose~Germany~3"), { op: "lose", country: "Germany", count: 3 });
  for (const nothing of ["advance~Germany~3", "posture~Poland~panic", "send~Germany~3", "raise~Germany~none", "~~", ""]) assert.equal(readForceOrder(nothing), null, nothing);
  assert.deepEqual(normalizeForceOrders("raise~ Germany ~8\nnonsense\nposture~Poland~all-out"), ["raise~Germany~8", "posture~Poland~all-out"]);
  assert.deepEqual(normalizeForceOrders([{ op: "send", country: "Aland", count: 2, place: "A0", aim: "attack" }]), ["send~Aland~2~A0~attack"]);
});

test("a place is found by a region's key, a town, a region's name or a country, as the story names it", () => {
  const { kit, cities } = kitOf();
  const run = kit.begin({ cities });
  assert.equal(placeOf(run, kit.id(0, 2)).region, kit.region(0, 2));
  assert.equal(placeOf(run, "city: Brod").region, kit.region(0, 3));
  assert.equal(placeOf(run, "Alba").region, kit.region(0, 0));
  assert.equal(placeOf(run, "region: Borduria 0-2").region, kit.region(0, 2));
  assert.equal(placeOf(run, "country: Borduria").region, kit.region(0, 3), "a country is its capital");
  assert.equal(placeOf(run, "city: Atlantis"), null);
});

test("the story raises formations, sends them, leans on a staff, pulls them back and loses them", () => {
  const { kit, cities } = kitOf();
  const near = kit.stand("Aland", 0, 1);
  const far = kit.stand("Aland", 0, 0);
  kit.stand("Borduria", 0, 3);
  const run = kit.begin({ cities, menLeft: () => 1e9 });
  // Sent to take the region beside it: the nearest one goes, under the story's order.
  const sent = carryOutStoryOrder(run, `send~Aland~1~${kit.id(0, 2)}~take`);
  assert.deepEqual([sent.done, sent.sent], [true, 1]);
  const take = live(run, "Aland").find((order) => order.kind === "take");
  assert.ok(take && take.by === "story" && take.regions[0] === kit.id(0, 2));
  assert.deepEqual(take.units, [near.id]);
  // Sent to hold a town: dug in there.
  carryOutStoryOrder(run, "send~Aland~1~city: Alba~hold");
  assert.ok(live(run, "Aland").some((order) => order.kind === "dig" && order.units.includes(far.id)));
  // A call-up, forming up near the place said.
  const raised = carryOutStoryOrder(run, "raise~Borduria~4~city: Brod");
  assert.deepEqual([raised.done, raised.raised], [true, 4]);
  assert.ok(run.callups.some((callup) => callup.owner === "Borduria" && Array.isArray(callup.near)));
  // A staff leaned on.
  assert.deepEqual(carryOutStoryOrder(run, "posture~Borduria~defend"), { done: true, posture: "defend" });
  // Pulled back from where it stands.
  const pulled = carryOutStoryOrder(run, `withdraw~Borduria~${kit.id(0, 3)}`);
  assert.deepEqual([pulled.done, pulled.pulled], [true, 1]);
  assert.ok(live(run, "Borduria").some((order) => order.kind === "withdraw" && order.by === "story"), "falling back to the nearest ground of its own");
  // Lost, the nearest the place first.
  const before = run.troops.filter((troop) => !troop.gone && troop.owner === "Aland").length;
  assert.deepEqual(carryOutStoryOrder(run, "lose~Aland~1~city: Alba"), { done: true, lost: 1 });
  assert.equal(run.troops.find((troop) => troop.id === far.id).gone, true);
  assert.equal(run.troops.filter((troop) => !troop.gone && troop.owner === "Aland").length, before - 1);
  // A place the map does not have, said so.
  assert.match(carryOutStoryOrder(run, "send~Aland~1~city: Atlantis").reason, /Atlantis/);
});

test("the story's troops sent to take what a country at peace holds go and take it, an incursion it is told of, and no war", () => {
  // "annexing a region or taking territory shouldnt by default start war" (the owner, 2026-11-26): not refused for want
  // of a war; whether one comes of it is the next skip's to say, and the run says what was done (Game/AI/incursionsPrompt.js).
  const kit = worldOf({ layout: ["AAC"], legend: { A: "Aland", C: "Cisland" }, step: 1, wars: [] });
  kit.stand("Aland", 0, 1, { east: 0.4 });
  const run = kit.begin();
  assert.deepEqual(carryOutStoryOrder(run, `send~Aland~1~${kit.id(0, 2)}~take`), { done: true, sent: 1 });
  for (let day = 0; day < 40; day += 1) run.step();
  const result = run.result();
  assert.equal(run.holders.holder(kit.region(0, 2)), "Aland");
  assert.deepEqual(result.incursions.map((entry) => [entry.by, entry.on, entry.taken]), [["Aland", "Cisland", ["Cisland 0-2"]]]);
  assert.deepEqual(run.wars, []);
});

test("a country somebody plays is commanded by its player: the story orders none of its formations", () => {
  const { kit, cities } = kitOf();
  kit.stand("Aland", 0, 1);
  const run = kit.begin({ cities });
  const played = new Set(["aland"]);
  assert.equal(carryOutStoryOrder(run, `send~Aland~1~${kit.id(0, 2)}~take`, { played }).done, false);
  assert.equal(carryOutStoryOrder(run, "posture~Aland~defend", { played }).done, false);
  assert.equal(live(run, "Aland").length, 0);
  // What befalls it still befalls it.
  assert.equal(carryOutStoryOrder(run, "lose~Aland~1", { played }).done, true);
});

test("a scripted event's map pick is found by its key, and is told by its name", () => {
  const { kit, cities } = kitOf();
  const run = kit.begin({ cities });
  // The name is one the map has not: the key still finds it.
  assert.equal(placeOf(run, `region: Somewhere Else #${kit.id(0, 2)}`).region, kit.region(0, 2));
  assert.equal(forceOrderWords(`send~Aland~2~region: Borduria 0-2 #${kit.id(0, 2)}~take`), "send~Aland~2~region: Borduria 0-2~take");
  assert.deepEqual(placeKeyOf("region: Pomorskie #POL.11_1"), { name: "region: Pomorskie", key: "POL.11_1" });
  assert.deepEqual(placeKeyOf("city: Gdańsk"), { name: "city: Gdańsk", key: "" });
});
