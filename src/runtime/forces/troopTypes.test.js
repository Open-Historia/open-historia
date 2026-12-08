// Run: node --test src/runtime/forces/troopTypes.test.js
//
// "make there still be custom troop types, and make it so they have customizable area of land they can take" (the
// owner, 2026-11-29). A scenario's own unit types of a land kind are formations of the engine: each with its type's
// figures and the breadth of ground it takes, raised by a call-up, by the story, and as part of a country's army.
import test from "node:test";
import assert from "node:assert/strict";
import { forceOrderLine, readForceOrder } from "../forceOrders.js";
import { GROUND_MOST, normalizeUnitTypes } from "../unitTypes.js";
import { TAKE_KM } from "./constants.js";
import { formationLabels } from "./briefing.js";
import { kindsOf, makeupOf } from "./muster.js";
import { applyForcesOp } from "./ops.js";
import { formationRecord, formationRow, normalizeForces } from "./state.js";
import { carryOutStoryOrder } from "./storyOrders.js";
import { war, worldOf } from "./testKit.js";
import { ORDINARY_TROOP, mixTypesOf, troopFigures, troopTypesOf } from "./troopTypes.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];
const ERA = 2;
const east = (km) => km / (111.2 * Math.cos((51.5 * Math.PI) / 180));
const north = (km) => km / 111.2;

const GUARDS = { id: "guards", name: "Iron Guards", base: "infantry", attack: 2, toughness: 1.5, speed: 1.2, ground: 2, owners: ["Aland"] };
const SAPPERS = { id: "sappers", name: "Sappers", base: "infantry", ground: 0.5 };
const GUNS = { id: "siege-guns", name: "Siege Guns", base: "artillery", ground: 0 };
const LEVY = { id: "levy", name: "Levy", base: "infantry" };
const DRAGON = { id: "dragon", name: "Dragon", base: "air", attack: 5 };
const TYPES = [GUARDS, SAPPERS, GUNS, LEVY, DRAGON];

// A lone formation of Aland conquering in the middle of Borduria, standing: after a day, how far east of its place
// the ground it took reaches (km, to a tenth), and the area of it in Borduria (km2, on a net of half a kilometre).
// (Squares `step` degrees a side:
// a patch of no more than CLEAR_SHARE of its region is forgotten, constants.js, and a broad one must fit inside it.)
const standingPaint = (unitType, step = 1) => {
  // (Borduria's land runs on past the region measured: in a region half a degree across, a formation standing in its
  // middle all but cuts it in two between Aland's border and the sea, and a half of it with nobody in it falls: rings.test.js.)
  const kit = worldOf({ layout: ["ABB"], legend, step, wars: atWar, era: ERA });
  const [lng, lat] = kit.place(0, 1);
  kit.stand("Aland", 0, 1, { mode: "conquer", ...(unitType ? { unitType } : {}) });
  const run = kit.begin({ unitTypes: TYPES });
  run.step();
  let reach = 0;
  while (reach < 60 && run.ground.holderAt(lng + east(reach + 0.1), lat) === "Aland") reach += 0.1;
  let cells = 0;
  const region = kit.region(0, 1);
  for (let x = -30; x <= 30; x += 0.5) {
    for (let y = -30; y <= 30; y += 0.5) {
      const [px, py] = [lng + east(x), lat + north(y)];
      if (kit.atlas.regionAt(px, py) === region && run.ground.holderAt(px, py) === "Aland") cells += 1;
    }
  }
  return { reach: Math.round(reach * 10) / 10, share: cells * 0.25, run, kit };
};

test("a unit type keeps the ground it takes and the share of armies it is raised as, each only where it is not the ordinary", () => {
  const [guards, sappers, guns, levy, dragon] = normalizeUnitTypes([...TYPES, { name: "Giants", base: "infantry", ground: 99, share: 7 }, { name: "Odd", base: "infantry", ground: -2, share: "x" }]).slice(0, 5);
  assert.equal(guards.ground, 2);
  assert.equal(sappers.ground, 0.5);
  assert.equal(guns.ground, 0, "0 is kept: it takes no ground");
  assert.equal("ground" in levy, false, "an ordinary breadth is not written");
  assert.equal("share" in levy, false);
  assert.equal("ground" in dragon, false);
  const [giants, odd] = normalizeUnitTypes([{ name: "Giants", base: "infantry", ground: 99, share: 7 }, { name: "Odd", base: "infantry", ground: -2, share: "x" }]);
  assert.equal(giants.ground, GROUND_MOST);
  assert.equal(giants.share, 1);
  assert.equal(odd.ground, 0);
  assert.equal("share" in odd, false);
  // Kept as it is, it is the same again.
  const kept = normalizeUnitTypes(TYPES);
  assert.deepEqual(normalizeUnitTypes(JSON.parse(JSON.stringify(kept))), kept);
  // Only those of a land kind are troop types of the engine; their figures are their type's.
  assert.deepEqual(troopTypesOf(TYPES).map((type) => type.id), ["guards", "sappers", "siege-guns", "levy"]);
  assert.deepEqual(troopFigures(troopTypesOf(TYPES)[0]), { attack: 2, toughness: 1.5, speed: 1.2, ground: 2 });
  assert.deepEqual(troopFigures(null), ORDINARY_TROOP);
});

test("the ground a troop type takes is as broad as its type says: twice as broad, half as broad, or none", () => {
  const plain = standingPaint("");
  const levy = standingPaint("levy");
  const wide = standingPaint("guards");
  const none = standingPaint("siege-guns");
  // (Half as broad is a quarter of the area: measured in a smaller region, against an ordinary formation in one.)
  const small = standingPaint("", 0.5);
  const narrow = standingPaint("sappers", 0.5);
  // (The same within a front leaf of the ground tree, 0.9 km, whose leaves lie otherwise over a smaller region.)
  assert.ok(Math.abs(small.reach - plain.reach) <= 1, `${small.reach} against ${plain.reach}`);
  assert.ok(plain.reach > 0.3 * TAKE_KM[ERA], `an ordinary formation takes ground round it: ${plain.reach} km`);
  assert.equal(levy.reach, plain.reach, "a type of ordinary breadth takes what an ordinary formation does");
  assert.equal(levy.share, plain.share);
  // Standing, its parts lie across its front as far apart, and paint as far round each, as its breadth: twice the
  // breadth reaches twice as far, and its ground is four times the area.
  assert.ok(Math.abs(wide.reach / plain.reach - 2) < 0.03, `twice as broad: ${wide.reach} against ${plain.reach}`);
  assert.ok(Math.abs(narrow.reach / small.reach - 0.5) < 0.03, `half as broad: ${narrow.reach} against ${small.reach}`);
  assert.ok(Math.abs(wide.share / plain.share - 4) < 0.6, `${wide.share} against ${plain.share}`);
  assert.ok(Math.abs(narrow.share / small.share - 0.25) < 0.1, `${narrow.share} against ${small.share}`);
  assert.equal(none.reach, 0, "a type that takes no ground takes none");
  assert.equal(none.share, 0);
  const [lng, lat] = none.kit.place(0, 1);
  assert.equal(none.run.ground.holderAt(lng, lat), "Borduria", "not even what it stands on");
});

test("a formation of no type of the scenario's takes exactly what it did before there were any", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: atWar, era: ERA });
  const troop = kit.stand("Aland", 0, 0, { mode: "conquer" });
  kit.order({ owner: "Aland", kind: "take", units: [troop.id], regions: [kit.id(0, 1)] });
  const days = (run) => {
    const written = [];
    for (let day = 0; day < 8; day += 1) {
      run.step();
      written.push(JSON.stringify(run.ground.write()));
    }
    return written;
  };
  const without = days(kit.begin());
  assert.deepEqual(days(kit.begin({ unitTypes: TYPES })), without, "the scenario's types change nothing of a formation of none");
  // Of a type of ordinary figures, it is as one of none.
  const typed = worldOf({ layout: ["AB"], legend, step: 1, wars: atWar, era: ERA });
  const levy = typed.stand("Aland", 0, 0, { mode: "conquer", unitType: "levy" });
  typed.order({ owner: "Aland", kind: "take", units: [levy.id], regions: [typed.id(0, 1)] });
  assert.deepEqual(days(typed.begin({ unitTypes: TYPES })), without);
});

test("a formation of a troop type fights and moves with its type's figures", () => {
  const kit = worldOf({ layout: ["AB"], legend, wars: atWar });
  const guards = kit.stand("Aland", 0, 0, { unitType: "guards" });
  const plain = kit.stand("Aland", 0, 0, { north: 0.2 });
  const dragon = kit.stand("Aland", 0, 0, { north: -0.2, unitType: "dragon" });
  const run = kit.begin({ unitTypes: TYPES });
  const of = (formation) => run.troops.find((troop) => troop.id === formation.id);
  assert.deepEqual([of(guards).attack, of(guards).toughness, of(guards).speed, of(guards).brush], [2, 1.5, 1.2, 2]);
  assert.deepEqual([of(plain).attack, of(plain).toughness, of(plain).speed, of(plain).brush], [1, 1, 1, 1]);
  assert.equal(of(dragon).brush, 1, "a type that is no troop type (an air one) is no formation's");
});

test("a call-up may be all of one troop type the country may field, and comes in of that type's kind", () => {
  const kit = worldOf({ layout: ["AA", "BB"], legend });
  kit.stand("Aland", 0, 0);
  const run = kit.begin({ unitTypes: TYPES, armySizeOf: () => 20, musterOf: () => ({ table: [1] }) });
  assert.equal(run.callUp("Aland", 3, { unitType: "Siege Guns" }), 3, "by its name");
  assert.equal(run.callUp("Aland", 2, { unitType: "guards" }), 2, "or its id");
  assert.equal(run.callUp("Aland", 4), 4, "and one of no type beside them");
  assert.equal(run.callUp("Borduria", 2, { unitType: "Iron Guards" }), 0, "a type only Aland may field calls up nobody of Borduria's");
  assert.equal(run.callUp("Aland", 2, { unitType: "Dragon" }), 0, "an air type is no formation");
  assert.equal(run.callUp("Aland", 2, { unitType: "Wyverns" }), 0, "nor one the scenario has not");
  assert.deepEqual(run.callups.map((callup) => [callup.want, callup.unitType ?? ""]), [[3, "siege-guns"], [2, "guards"], [4, ""]]);
  run.step();
  const raised = run.troops.filter((troop) => !troop.gone && troop.id !== "f1");
  assert.equal(raised.length, 9);
  const guns = raised.filter((troop) => troop.unitType === "siege-guns");
  assert.equal(guns.length, 3);
  assert.ok(guns.every((troop) => troop.kind === "artillery" && troop.brush === 0));
  const guards = raised.filter((troop) => troop.unitType === "guards");
  assert.ok(guards.length === 2 && guards.every((troop) => troop.kind === "infantry" && troop.attack === 2 && troop.brush === 2));
  assert.equal(raised.filter((troop) => !troop.unitType).length, 4);
});

test("a player's call-up names a troop type by its id: one his country may field, kept with the world until it has come in", () => {
  const kit = worldOf({ layout: ["AA", "BB"], legend });
  kit.stand("Aland", 0, 0);
  const asked = applyForcesOp(kit.forces, { op: "callup", count: 3, unitType: "guards" }, { player: "Aland", date: "d0", fieldable: 20, unitTypes: TYPES });
  assert.deepEqual(asked.forces.callups, [{ owner: "Aland", since: "d0", want: 3, raised: 0, unitType: "guards" }]);
  const more = applyForcesOp(asked.forces, { op: "callup", count: 2 }, { player: "Aland", date: "d0", fieldable: 20, unitTypes: TYPES });
  assert.deepEqual(more.forces.callups.map((callup) => [callup.want, callup.unitType ?? ""]), [[3, "guards"], [2, ""]], "a call-up of no type is another");
  assert.match(applyForcesOp(kit.forces, { op: "callup", count: 3, unitType: "guards" }, { player: "Borduria", date: "d0", fieldable: 20, unitTypes: TYPES }).error, /may not field/);
  assert.match(applyForcesOp(kit.forces, { op: "callup", count: 3, unitType: "dragon" }, { player: "Aland", date: "d0", fieldable: 20, unitTypes: TYPES }).error, /no such unit type/);
  // Saved and read again, and run on.
  const saved = normalizeForces(JSON.parse(JSON.stringify(more.forces)));
  assert.deepEqual(saved.callups, more.forces.callups);
  kit.forces = saved;
  const run = kit.begin({ unitTypes: TYPES, armySizeOf: () => 20, musterOf: () => ({ table: [1] }) });
  run.step();
  const result = run.result();
  assert.equal(result.forces.formations.filter((formation) => formation.unitType === "guards").length, 3);
  assert.deepEqual(result.forces.callups, []);
  // A formation's type is kept as a row is written and read.
  const formation = result.forces.formations.find((entry) => entry.unitType === "guards");
  assert.deepEqual(formationRecord(formationRow(formation)), formation);
  assert.deepEqual(normalizeForces(JSON.parse(JSON.stringify(result.forces))).formations, result.forces.formations);
});

test("the story raises troops of a type by its name, after the place; a type a country may not field raises none", () => {
  const line = "raise~Aland~3~~Iron Guards";
  const order = readForceOrder(line);
  assert.deepEqual(order, { op: "raise", country: "Aland", count: 3, unitType: "Iron Guards" });
  assert.equal(forceOrderLine(order), line);
  assert.deepEqual(readForceOrder("raise~Aland~3~city: Alba~Iron Guards"), { op: "raise", country: "Aland", count: 3, place: "city: Alba", unitType: "Iron Guards" });
  assert.deepEqual(readForceOrder("raise~Aland~3~city: Alba"), { op: "raise", country: "Aland", count: 3, place: "city: Alba" }, "without one, as it was");
  const kit = worldOf({ layout: ["AA", "BB"], legend });
  kit.stand("Aland", 0, 0);
  kit.stand("Borduria", 1, 0);
  const run = kit.begin({ unitTypes: TYPES, armySizeOf: () => 20, musterOf: () => ({ table: [1] }) });
  assert.deepEqual(carryOutStoryOrder(run, line), { done: true, raised: 3 });
  const refused = carryOutStoryOrder(run, "raise~Borduria~3~~Iron Guards");
  assert.equal(refused.done, false);
  assert.equal(refused.reason, "Borduria may not field Iron Guards", "said by the type's name");
  assert.equal(carryOutStoryOrder(run, "raise~Aland~3~~Wyverns").reason, "the scenario has no troop type called Wyverns");
  run.step();
  const guards = run.troops.filter((troop) => !troop.gone && troop.unitType === "guards");
  assert.equal(guards.length, 3);
  assert.ok(guards.every((troop) => troop.owner === "Aland" && troop.kind === "infantry"));
});

test("a country's army is partly of the troop types the scenario gives a share of its fielders' armies", () => {
  const types = troopTypesOf([{ id: "panzer", name: "Panzer Grenadiers", base: "armor", share: 0.3, owners: ["Aland"] }, { id: "militia", name: "Militia", base: "infantry", share: 0.2 }, GUARDS]);
  assert.deepEqual(mixTypesOf(types, "Aland").map((type) => type.id), ["panzer", "militia"], "a type of no share is raised only when it is named");
  assert.deepEqual(mixTypesOf(types, "Borduria").map((type) => type.id), ["militia"]);
  const makeup = makeupOf(20, ERA, null, mixTypesOf(types, "Aland"));
  assert.equal(makeup.filter((entry) => entry.unitType === "panzer").length, 6);
  assert.equal(makeup.filter((entry) => entry.unitType === "militia").length, 4);
  assert.ok(makeup.filter((entry) => entry.unitType === "panzer").every((entry) => entry.kind === "armor"));
  // Without any, it is kindsOf's kinds exactly.
  assert.deepEqual(makeupOf(20, ERA, null, []).map((entry) => entry.kind), kindsOf(20, ERA, null));
  assert.ok(makeupOf(20, ERA, null, []).every((entry) => entry.unitType === ""));
  // A call-up of no type comes in so.
  const kit = worldOf({ layout: ["AA", "BB"], legend });
  kit.stand("Aland", 0, 0);
  const run = kit.begin({ unitTypes: types, armySizeOf: () => 30, musterOf: () => ({ table: [1] }) });
  run.callUp("Aland", 20);
  run.step();
  assert.equal(run.troops.filter((troop) => troop.unitType === "panzer").length, 6);
  assert.equal(run.troops.filter((troop) => troop.unitType === "militia").length, 4);
});

test("a general's briefing calls a formation of a troop type by the type's name, never by the id it keeps", () => {
  const labels = formationLabels([
    { id: "f1", kind: "infantry", unitType: "guards", name: "" },
    { id: "f2", kind: "infantry", unitType: "guards", name: "" },
    { id: "f3", kind: "infantry", unitType: "gone-type", name: "" },
  ], TYPES);
  assert.deepEqual([...labels.values()], ["Iron Guards 1", "Iron Guards 2", "Infantry 1"]);
});
