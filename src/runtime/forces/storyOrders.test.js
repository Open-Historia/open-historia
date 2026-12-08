// Run: node --test src/runtime/forces/storyOrders.test.js
//
// "it needs to be possible for scripted events to direct forces in war properly and well and for the ai to direct
// what happens if it wants (it must be very simple for the ai and for scripted events to operate)" (the owner,
// 2026-11-24): one line an order, carried out by the engine.
import test from "node:test";
import assert from "node:assert/strict";
import { forceOrderWords, normalizeForceOrders, placeKeyOf, readForceOrder } from "../forceOrders.js";
import { ATTACKING_KINDS, DEFENDING_KINDS, FORMATION_KINDS, FORMATION_WORDS } from "./formationNames.js";
import { createStaff } from "./staff.js";
import { carryOutStoryOrder, placeOf } from "./storyOrders.js";
import { war, worldOf } from "./testKit.js";
import { squareMap } from "./testMap.js";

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
  assert.deepEqual(carryOutStoryOrder(run, `send~Aland~1~${kit.id(0, 2)}~take`), { done: true, sent: 1, formation: "line" });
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
  assert.equal(carryOutStoryOrder(run, `send~Aland~all~${kit.id(0, 2)}~take~column`, { played }).done, false);
  assert.equal(carryOutStoryOrder(run, "send~Aland~all~city: Alba~hold~hedgehog", { played }).done, false);
  assert.equal(carryOutStoryOrder(run, "raise~Aland~4", { played }).done, false);
  assert.equal(carryOutStoryOrder(run, `withdraw~Aland~${kit.id(0, 1)}`, { played }).done, false);
  assert.equal(carryOutStoryOrder(run, "posture~Aland~defend", { played }).done, false);
  assert.equal(live(run, "Aland").length, 0);
  assert.equal(run.callups.some((callup) => callup.owner === "Aland"), false);
  // What befalls it still befalls it.
  assert.equal(carryOutStoryOrder(run, "lose~Aland~1", { played }).done, true);
});

test("an order that moves troops over the ground is refused a place at sea, with a reason, and moves nobody", () => {
  const { kit, cities } = kitOf();
  kit.stand("Aland", 0, 1);
  const sea = { name: "North Sea", aliases: [], point: [kit.place(0, 0)[0], kit.place(0, 0)[1] + 3] };
  const run = kit.begin({ cities, seas: [sea] });
  assert.equal(placeOf(run, "sea: North Sea").region, -1);
  for (const line of ["send~Aland~1~sea: North Sea~take", "send~Aland~1~sea: North Sea~take~pincer", "send~Aland~1~North Sea~hold", "send~Aland~1~sea: North Sea~hold~hedgehog", "send~Aland~1~sea: North Sea~attack", "withdraw~Aland~sea: North Sea", "land~Aland~1~sea: North Sea", "airlift~Aland~1~sea: North Sea"]) {
    const came = carryOutStoryOrder(run, line);
    assert.equal(came.done, false, line);
    assert.match(came.reason, /sea/, line);
  }
  assert.equal(live(run, "Aland").length, 0);
  // (Given as parts, with no place, a ground order says so: nothing is read off a place that is not there.)
  assert.deepEqual(carryOutStoryOrder(run, { op: "send", country: "Aland", count: 1, aim: "take" }), { done: false, reason: "no place said for its troops" });
});

test("on a map whose regions have no names, what the engine tells of a region names it by names, never by its id", () => {
  const map = squareMap({ layout: ["AABB"], legend, step: 1 });
  for (const region of map.regions) delete region.name;
  const kit = worldOf({ map, layout: ["AABB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  kit.stand("Aland", 0, 1, { north: 0.1 });
  kit.stand("Aland", 0, 1, { north: -0.1 });
  const cities = [{ name: "Brod", lng: kit.place(0, 3)[0], lat: kit.place(0, 3)[1], population: 500000, capital: true }];
  const run = kit.begin({ cities });
  assert.equal(run.regionName(kit.region(0, 2)), "Borduria 1");
  assert.equal(run.regionName(kit.region(0, 3)), "Brod");
  assert.equal(carryOutStoryOrder(run, `send~Aland~all~${kit.id(0, 2)}~take`).done, true);
  for (let day = 0; day < 40 && run.flips.length === 0; day += 1) run.step();
  assert.ok(run.flips.length > 0, "the region was taken");
  const ids = new Set(map.regions.map((region) => region.id));
  for (const flip of run.flips) assert.ok(flip.name && !ids.has(flip.name), `told by a name: ${flip.name}`);
  assert.equal(run.flips[0].name, "Borduria 1");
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

// ---- how the story's troops go: the formation a send names ------------------------------------------------
// "make it so the ai can direct other countries troops so it can for example make mexicos troops to independently
// attack me by doing a column or something" (the owner, 2026-11-28).

test("a send may name its formation, by its name or its kind, read whole; the line keeps it by its name", () => {
  for (const kind of FORMATION_KINDS) {
    const aim = ATTACKING_KINDS.includes(kind) ? "take" : "hold";
    const name = FORMATION_WORDS[kind].name;
    for (const written of [name, name.toLowerCase(), name.toUpperCase(), kind]) {
      const order = readForceOrder(`send~Mexico~40~region: Texas~${aim}~${written}`);
      assert.equal(order.formation, kind, written);
      assert.equal(order.aim, aim);
    }
    // Kept, it is written by its name, and read back the same.
    const [line] = normalizeForceOrders([`send~Mexico~40~region: Texas~${aim}~${kind}`]);
    assert.equal(line, `send~Mexico~40~region: Texas~${aim}~${name.toLowerCase()}`);
    assert.deepEqual(normalizeForceOrders([line]), [line]);
    assert.equal(readForceOrder(line).formation, kind);
  }
  assert.equal(readForceOrder("send~Mexico~40~region: Texas~take~Echelon-Left").formation, "echelon-left");
  assert.equal(readForceOrder("send~Mexico~40~region: Texas~take~feint  and main   thrust").formation, "feint");
  // The owner's own example, and its parts as an object.
  assert.deepEqual(readForceOrder("send~Mexico~40~region: Texas~take~column"), { op: "send", country: "Mexico", count: 40, place: "region: Texas", aim: "take", formation: "column" });
  assert.deepEqual(normalizeForceOrders([{ op: "send", country: "Mexico", count: 40, place: "region: Texas", aim: "take", formation: "pincer" }]), ["send~Mexico~40~region: Texas~take~pincer"]);
  // An aim and a formation are each known by being one: either may stand first, and a formation with no aim said
  // goes as it would.
  assert.deepEqual([readForceOrder("send~Mexico~40~region: Texas~column~attack").aim, readForceOrder("send~Mexico~40~region: Texas~column~attack").formation], ["attack", "column"]);
  assert.equal(readForceOrder("send~Mexico~40~region: Texas~column").aim, "take");
  assert.equal(readForceOrder("send~Mexico~40~region: Texas~hedgehog").aim, "hold");
  // A name the engine has not is no formation: the engine chooses. Nothing is looked for inside other words.
  for (const unknown of ["phalanx", "a column", "columns", "pincer movement", "column of tanks", ""]) {
    const order = readForceOrder(`send~Mexico~40~region: Texas~take~${unknown}`);
    assert.equal(order.formation, undefined, unknown);
    assert.equal(forceOrderWords(order), "send~Mexico~40~region: Texas~take");
  }
});

// Aland west of Borduria at war, three rows of squares a degree wide, Aland's twelve on its side of the border (four
// of them armour, two guns), Borduria's few on its own.
const frontOf = () => {
  const shape = { layout: ["AAAABBBB", "AAAABBBB", "AAAABBBB"], legend, step: 1, wars: [war("Aland", "Borduria")], era: 3 };
  const bare = worldOf(shape);
  const cities = [
    { name: "Alba", lng: bare.place(1, 0)[0], lat: bare.place(1, 0)[1], population: 900000, capital: true },
    { name: "Bordurgrad", lng: bare.place(1, 7)[0], lat: bare.place(1, 7)[1], population: 900000, capital: true },
  ];
  const kit = worldOf({ ...shape, cities });
  for (let at = 0; at < 12; at += 1) kit.stand("Aland", at % 3, 2 + (at % 2), { north: ((at % 5) - 2) * 0.08, kind: at < 4 ? "armor" : at < 6 ? "artillery" : "infantry" });
  for (const [row, col] of [[0, 4], [1, 4], [1, 4], [2, 4]]) kit.stand("Borduria", row, col);
  return kit;
};
const storyShapes = (run) => [...new Set(run.orders.filter((order) => order.by === "story").map((order) => order.shape))];

test("each formation a send names is the one its troops are laid out in, its blow falling on the place named", () => {
  for (const kind of FORMATION_KINDS.filter((each) => each !== "encirclement")) {
    const kit = frontOf();
    const run = kit.begin({ staff: createStaff() });
    const hold = DEFENDING_KINDS.includes(kind);
    const place = hold ? (kind === "hedgehog" ? "city: Alba" : kit.id(1, 3)) : kit.id(1, 4);
    const came = carryOutStoryOrder(run, `send~Aland~all~${place}~${hold ? "hold" : "take"}~${FORMATION_WORDS[kind].name.toLowerCase()}`);
    assert.deepEqual(came, { done: true, sent: 12, formation: kind }, kind);
    assert.deepEqual(storyShapes(run), [kind], `${kind}: every part of it marked so`);
    if (!hold) {
      // Laid across the front beside the place where the formation spreads over one, its blow there.
      if (["column", "blitzkrieg", "wedge", "pincer", "feint"].includes(kind)) assert.ok(run.orders.filter((order) => order.by === "story").every((order) => order.shapeAt === "Borduria 1-4"), `${kind}: told by the place named`);
      assert.ok(run.orders.some((order) => order.by === "story" && (order.kind === "take" || order.kind === "attack")), `${kind}: it goes for the enemy`);
    }
  }
  // The pincer: an arm in on either side of the place, meeting behind it, a holding force facing it.
  const kit = frontOf();
  const run = kit.begin({ staff: createStaff() });
  carryOutStoryOrder(run, `send~Aland~all~${kit.id(1, 4)}~take~pincer`);
  const arms = run.orders.filter((order) => order.by === "story" && order.kind === "take");
  assert.deepEqual(arms.map((order) => order.regions).sort(), [[kit.id(0, 4), kit.id(1, 5)], [kit.id(2, 4), kit.id(1, 5)]]);
  assert.ok(run.orders.some((order) => order.by === "story" && order.kind === "dig" && order.shape === "pincer"));
});

test("an encirclement is laid out round a pocket; where there is none, or the name is none the engine has, the engine chooses", () => {
  const kit = worldOf({ layout: ["AAAAB", "ABAAB", "AAAAB"], legend, step: 1, wars: [war("Aland", "Borduria")], era: 3 });
  for (let at = 0; at < 8; at += 1) kit.stand("Aland", at % 3, 2 + (at % 2));
  kit.stand("Borduria", 1, 1);
  const run = kit.begin({ staff: createStaff() });
  assert.deepEqual(carryOutStoryOrder(run, `send~Aland~all~${kit.id(1, 1)}~take~encirclement`), { done: true, sent: 8, formation: "encirclement" });
  assert.ok(run.orders.some((order) => order.by === "story" && order.kind === "move" && order.shape === "encirclement"), "a ring closing round it");
  // No pocket on an open front: the engine's own choice, as with no formation named, or one it does not have, or one
  // that does not suit the aim.
  const chosen = (line) => {
    const front = frontOf();
    const fresh = front.begin({ staff: createStaff() });
    return carryOutStoryOrder(fresh, line(front)).formation;
  };
  const own = chosen((front) => `send~Aland~all~${front.id(1, 4)}~take`);
  assert.ok(ATTACKING_KINDS.includes(own));
  assert.equal(chosen((front) => `send~Aland~all~${front.id(1, 4)}~take~encirclement`), own);
  assert.equal(chosen((front) => `send~Aland~all~${front.id(1, 4)}~take~phalanx`), own);
  assert.equal(chosen((front) => `send~Aland~all~${front.id(1, 4)}~take~hedgehog`), own);
  const held = chosen((front) => "send~Aland~all~city: Alba~hold");
  assert.equal(chosen((front) => "send~Aland~all~city: Alba~hold~pincer"), held);
});
