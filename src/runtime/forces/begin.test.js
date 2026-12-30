// Run: node --test src/runtime/forces/begin.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { encodeTroops } from "../fronts/codec.js";
import { projectorOf } from "../fronts/frame.js";
import { beginForces, forcesFromBattlefields, raiseStandingArmies } from "./begin.js";
import { FORMATIONS_MOST, MEN_PER_FORMATION } from "./constants.js";
import { FORMATIONS_PER_POINT, FORMATIONS_PER_POINT_FIRST, armySizeOf, standingSizeOf } from "./muster.js";
import { emptyForces, normalizeForces, renameInForces } from "./state.js";
import { worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria", C: "Cisland" };

// A battlefield record of the old engine laid over the test map, with troops stood at places of the map.
const battlefieldOf = (kit, sides, troops) => {
  const frame = { lng0: 19.5, lat0: 50.5, cell: 0.05, cols: 80, rows: 60, km: 4 };
  const place = projectorOf(frame);
  return {
    v: 1,
    name: "Aland - Borduria front",
    status: "active",
    sides,
    frame,
    troops: [0, 1].map((side) => encodeTroops(troops.filter((troop) => troop.side === side).map((troop) => {
      const [x, y] = place.toCell(troop.at[0], troop.at[1]);
      return { x, y, strength: troop.strength ?? 100, kind: troop.kind ?? "infantry", owner: troop.owner ?? 0, named: troop.named === true, dig: troop.dig ?? 0, state: "holding" };
    }))),
  };
};

test("a new game's countries are each given the army they keep in peace, at home", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  const forces = raiseStandingArmies(emptyForces(), { atlas: kit.atlas, holderOf, weightOf: (name) => (name === "Aland" ? 8 : 2), era: 2 });
  const of = (name) => forces.formations.filter((formation) => formation.owner === name);
  assert.equal(of("Aland").length, standingSizeOf(8));
  assert.equal(of("Borduria").length, standingSizeOf(2));
  assert.ok(forces.formations.every((formation) => holderOf(kit.atlas.regionAt(formation.lng, formation.lat)) === formation.owner));
  assert.ok(forces.formations.every((formation) => formation.strength === 100 && formation.stock === 10));
  // Asked again, nobody who has an army is given another.
  assert.equal(raiseStandingArmies(forces, { atlas: kit.atlas, holderOf, weightOf: () => 8, era: 2 }).formations.length, forces.formations.length);
});

test("an old save's battlefield troops become formations where they stood, with the world's own land units", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const record = battlefieldOf(kit, [["Aland", "Cisland"], ["Borduria"]], [
    { side: 0, owner: 0, at: kit.place(0, 1, 0.2), strength: 80, kind: "armor", dig: 1 },
    { side: 0, owner: 1, at: kit.place(1, 1, 0.2), strength: 55 },
    { side: 1, owner: 0, at: kit.place(0, 2, -0.2), strength: 100 },
    // A named troop is one of the world's own units standing there: it comes once, from the units.
    { side: 1, owner: 0, at: kit.place(1, 2), strength: 100, named: true },
    // One that stood in the sea of this map, far from any land, is left out.
    { side: 1, owner: 0, at: [23.2, 50.6], strength: 100 },
  ]);
  const units = [
    { id: "unit-1", name: "Borduria Field Army", type: "infantry", ownerCode: "Borduria", strength: 90, lng: kit.place(1, 2)[0], lat: kit.place(1, 2)[1], committedTo: record.name },
    { id: "fleet-1", name: "Borduria Home Fleet", type: "naval", ownerCode: "Borduria", strength: 50, lng: 22, lat: 50 },
  ];
  const [forces, carried] = forcesFromBattlefields(emptyForces(), { atlas: kit.atlas, battlefields: [record], units, era: 2 });
  assert.deepEqual(carried, { taken: 4, left: 1 });
  const by = (owner) => forces.formations.filter((formation) => formation.owner === owner);
  assert.equal(by("Aland").length, 1);
  assert.equal(by("Aland")[0].kind, "armor");
  assert.ok(Math.abs(by("Aland")[0].strength - 80) < 1.6, "to the old record's own fineness");
  assert.equal(by("Aland")[0].works, 2, "dug in then, dug in now");
  assert.ok(Math.abs(by("Aland")[0].lng - kit.place(0, 1, 0.2)[0]) < 0.01);
  assert.equal(by("Cisland").length, 1, "each member of a side keeps its own troops");
  assert.equal(by("Borduria").length, 2);
  assert.ok(by("Borduria").some((formation) => formation.name === "Borduria Field Army" && formation.strength === 90));
  assert.ok(forces.formations.every((formation) => kit.atlas.regionAt(formation.lng, formation.lat) >= 0));
});

test("a world comes to the engine once: an old save is carried over, and whoever had no troops is given an army", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const record = battlefieldOf(kit, [["Aland"], ["Borduria"]], [{ side: 0, at: kit.place(0, 1), strength: 70 }]);
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  const began = beginForces({ world: { battlefields: [record], units: [] }, atlas: kit.atlas, holderOf, weightOf: () => 2, era: 2 });
  assert.equal(began.carried.taken, 1);
  assert.equal(began.raised, standingSizeOf(2), "Borduria, which had nobody on the battlefield, has its peacetime army");
  assert.equal(began.forces.formations.filter((formation) => formation.owner === "Aland").length, 1, "Aland keeps what it had there, and is not given a second army");
  // A world that already has forces is left as it is.
  const again = beginForces({ world: { forces: began.forces, battlefields: [record] }, atlas: kit.atlas, holderOf, weightOf: () => 2, era: 2 });
  assert.deepEqual(again.forces, began.forces);
  assert.equal(again.carried.taken, 0);
  assert.equal(again.raised, 0);
});

test("nobody is given a peacetime army twice: one that is destroyed, or stood down, is not there again the next turn", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  const began = beginForces({ world: {}, atlas: kit.atlas, holderOf, weightOf: () => 2, era: 2 });
  assert.deepEqual([...began.forces.mustered].sort(), ["Aland", "Borduria"]);
  assert.equal(began.raised, 2 * standingSizeOf(2));
  // Borduria's army is destroyed to the last formation.
  const beaten = normalizeForces({ ...began.forces, formations: began.forces.formations.filter((formation) => formation.owner !== "Borduria") });
  assert.deepEqual([...beaten.mustered].sort(), ["Aland", "Borduria"], "who was given an army is kept with the forces");
  const next = beginForces({ world: { forces: beaten }, atlas: kit.atlas, holderOf, weightOf: () => 2, era: 2 });
  assert.equal(next.raised, 0);
  assert.equal(next.forces.formations.some((formation) => formation.owner === "Borduria"), false, "it has no army, and is given none for nothing");
  // A country that comes to hold ground for the first time is given its own.
  const risen = beginForces({ world: { forces: beaten }, atlas: kit.atlas, holderOf: (region) => (region === kit.region(0, 2) ? "Cisland" : holderOf(region)), weightOf: () => 2, era: 2 });
  assert.equal(risen.raised, standingSizeOf(2));
  assert.ok(risen.forces.formations.some((formation) => formation.owner === "Cisland"));
  assert.ok(risen.forces.mustered.includes("Cisland"));
  // A save from before this was kept: whoever has formations has its army, and is written down as having it.
  const old = normalizeForces({ ...began.forces, mustered: undefined });
  assert.deepEqual(old.mustered, []);
  const read = beginForces({ world: { forces: old }, atlas: kit.atlas, holderOf, weightOf: () => 2, era: 2 });
  assert.equal(read.raised, 0);
  assert.deepEqual([...read.forces.mustered].sort(), ["Aland", "Borduria"]);
  // And a country renamed keeps its place in the list.
  assert.deepEqual([...renameInForces(began.forces, "Borduria", "Syldavia").mustered].sort(), ["Aland", "Syldavia"]);
});

test("a peacetime army is four times what it was, and never more than its country's people can give", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  const raise = (menOf) => raiseStandingArmies(emptyForces(), { atlas: kit.atlas, holderOf, weightOf: (name) => (name === "Aland" ? 8 : 2), menOf, era: 2 });
  const of = (forces, name) => forces.formations.filter((formation) => formation.owner === name).length;
  const plenty = raise(() => Infinity);
  assert.equal(of(plenty, "Aland"), standingSizeOf(8));
  assert.equal(of(plenty, "Aland"), 4 * standingSizeOf(8, FORMATIONS_PER_POINT_FIRST));
  assert.equal(plenty.perPoint, FORMATIONS_PER_POINT);
  // Borduria's people can give five formations' men: it has five, not the twelve its weight would give it.
  const few = raise((name) => (name === "Borduria" ? 5.5 * MEN_PER_FORMATION[2] : Infinity));
  assert.equal(of(few, "Borduria"), 5);
  assert.equal(of(few, "Aland"), standingSizeOf(8));
  // A country whose people cannot give one formation's men still has one.
  const small = raise(() => 100);
  assert.equal(of(small, "Borduria"), 1);
  assert.equal(small.formations.find(row => row.owner === "Borduria").strength, 0.83);
});

test("a save whose armies were raised a quarter the size calls up the rest once, as far as its people give", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  // The armies as they were raised before: a quarter of what they are now, with nothing to say what they were raised at.
  const raised = raiseStandingArmies(emptyForces(), { atlas: kit.atlas, holderOf, weightOf: () => 8, era: 2 });
  const quarter = (name) => raised.formations.filter((formation) => formation.owner === name).slice(0, standingSizeOf(8, FORMATIONS_PER_POINT_FIRST));
  const thin = normalizeForces({ ...raised, formations: [...quarter("Aland"), ...quarter("Borduria")], perPoint: undefined });
  assert.equal(thin.perPoint, FORMATIONS_PER_POINT_FIRST, "a save with armies and nothing to say what they were raised at was raised at the first size");
  const aland = thin.formations.filter((formation) => formation.owner === "Aland").length;
  // Aland's people can give twenty formations' men more than those under arms; Borduria's as many as it likes.
  const menOf = (name) => (name === "Aland" ? (aland + 20) * MEN_PER_FORMATION[2] : Infinity);
  const began = beginForces({ world: { forces: thin }, atlas: kit.atlas, holderOf, weightOf: () => 8, menOf, era: 2 });
  assert.equal(began.raised, 0, "nobody is given formations for nothing: they are called up");
  assert.equal(began.forces.perPoint, FORMATIONS_PER_POINT);
  const want = (name) => began.forces.callups.find((callup) => callup.owner === name)?.want ?? 0;
  assert.equal(want("Borduria"), standingSizeOf(8) - standingSizeOf(8, FORMATIONS_PER_POINT_FIRST));
  assert.equal(want("Aland"), Math.min(20, standingSizeOf(8) - standingSizeOf(8, FORMATIONS_PER_POINT_FIRST)));
  // Once: the forces it leaves are read as raised at the size they are now.
  const again = beginForces({ world: { forces: began.forces }, atlas: kit.atlas, holderOf, weightOf: () => 8, menOf, era: 2 });
  assert.deepEqual(again.forces.callups, began.forces.callups);
  // A country whose army is gone is not made up: it is given nothing for nothing.
  const beaten = normalizeForces({ ...thin, formations: thin.formations.filter((formation) => formation.owner !== "Borduria") });
  assert.equal(beginForces({ world: { forces: beaten }, atlas: kit.atlas, holderOf, weightOf: () => 8, era: 2 }).forces.callups.some((callup) => callup.owner === "Borduria"), false);
  // The call-up comes in by the door every call-up comes by, dated the run's first day, forming up at home.
  const world = worldOf({ layout: ["AAB", "AAB"], legend });
  world.forces = began.forces;
  const result = world.run(3, { musterOf: () => ({ table: [1] }) });
  assert.equal(result.forces.formations.filter((formation) => formation.owner === "Borduria").length, standingSizeOf(8));
  assert.equal(result.forces.callups.some((callup) => callup.owner === "Borduria"), false);
  assert.ok(result.log.some((entry) => entry.k === "called-up" && entry.owner === "Borduria" && entry.date === "d0"));
  // And who was given an army, and at what size, goes on through the run to the next turn.
  assert.deepEqual([...result.forces.mustered].sort(), ["Aland", "Borduria"]);
  assert.equal(result.forces.perPoint, FORMATIONS_PER_POINT);
});

test("a save whose armies were raised four times the size is brought down once: call-ups cut, then those idle at home", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  // Raised at four times the size there is now (a point standing for 96): Aland's army at home, plus more coming.
  const size = standingSizeOf(8);
  const raised = raiseStandingArmies(emptyForces(), { atlas: kit.atlas, holderOf, weightOf: () => 32, era: 2 });
  const large = normalizeForces({ ...raised, perPoint: 4 * FORMATIONS_PER_POINT, callups: [{ owner: "Aland", since: "d0", want: 50, raised: 10 }] });
  const of = (forces, name) => forces.formations.filter((formation) => formation.owner === name);
  assert.ok(of(large, "Aland").length > size);
  // One of Aland's formations is out in the field under an order: it is never stood down.
  const out = of(large, "Aland")[0];
  const marching = normalizeForces({ ...large, formations: large.formations.map((formation) => (formation.id === out.id ? { ...formation, mode: "conquer" } : formation)) });
  const began = beginForces({ world: { forces: marching }, atlas: kit.atlas, holderOf, weightOf: () => 8, era: 2 });
  assert.equal(began.forces.perPoint, FORMATIONS_PER_POINT);
  assert.equal(began.forces.callups.some((callup) => callup.owner === "Aland"), false, "what was still coming is cut first");
  assert.equal(of(began.forces, "Aland").length, size);
  assert.equal(of(began.forces, "Borduria").length, size);
  assert.ok(of(began.forces, "Aland").some((formation) => formation.id === out.id), "the one in the field stays");
  // Once: read again, nothing more changes, and a country with fewer than it would be given is given none.
  const again = beginForces({ world: { forces: began.forces }, atlas: kit.atlas, holderOf, weightOf: () => 8, era: 2 });
  assert.equal(of(again.forces, "Aland").length, size);
  const thinned = normalizeForces({ ...marching, formations: marching.formations.filter((formation) => formation.owner !== "Borduria" || formation.id.endsWith("1")) });
  const fewer = of(thinned, "Borduria").length;
  assert.equal(of(beginForces({ world: { forces: thinned }, atlas: kit.atlas, holderOf, weightOf: () => 8, era: 2 }).forces, "Borduria").length, fewer);
});

test("bringing an older save's armies down stands down only those at home among their bases: never the field, a played country's, nor a country at war below its whole army", () => {
  // Aland's one town is in the far west; its border with Borduria is in the far east.
  const kit = worldOf({ layout: ["AAAAAB", "AAAAAB"], legend, step: 1 });
  const cities = [{ name: "Acity", lng: kit.place(0, 0)[0], lat: kit.place(0, 0)[1], population: 1e6, capital: true }, { name: "Bcity", lng: kit.place(1, 5)[0], lat: kit.place(1, 5)[1], population: 1e6, capital: true }];
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  const raised = raiseStandingArmies(emptyForces(), { atlas: kit.atlas, cities, holderOf, weightOf: () => 32, era: 2 });
  const large = normalizeForces({ ...raised, perPoint: 4 * FORMATIONS_PER_POINT });
  const of = (forces, name) => forces.formations.filter((formation) => formation.owner === name);
  // Forty of Aland's, stationed, under no order, were marched to the border and left there.
  const field = new Set(of(large, "Aland").slice(0, 40).map((formation) => formation.id));
  const [lng, lat] = kit.place(0, 4, 0.3);
  const moved = normalizeForces({ ...large, formations: large.formations.map((formation) => (field.has(formation.id) ? { ...formation, lng, lat } : formation)) });
  const begin = ({ world = {}, ...more } = {}) => beginForces({ world: { forces: moved, ...world }, atlas: kit.atlas, cities, holderOf, weightOf: () => 8, era: 2, ...more }).forces;
  const peace = begin();
  assert.equal(of(peace, "Aland").filter((formation) => field.has(formation.id)).length, field.size, "those at the border are in the field: none stood down");
  assert.equal(of(peace, "Aland").length, Math.max(standingSizeOf(8), field.size), "the rest brought down at home");
  assert.equal(of(begin({ players: ["Aland"] }), "Aland").length, of(moved, "Aland").length, "a played country's army is left as it is");
  const atWar = of(begin({ world: { wars: [{ id: "w", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }] } }), "Aland").length;
  assert.equal(atWar, armySizeOf(8), "a country at war keeps its whole army");
});

test("forces raised at a larger size are read whole until they are brought down, not cut at the most a world keeps", () => {
  const formations = Array.from({ length: FORMATIONS_MOST + 10 }, (_, at) => ({ id: `f${at + 1}`, owner: "Aland", lng: 20, lat: 50 }));
  assert.equal(normalizeForces({ formations, perPoint: 4 * FORMATIONS_PER_POINT }).formations.length, formations.length);
  assert.equal(normalizeForces({ formations, perPoint: FORMATIONS_PER_POINT }).formations.length, FORMATIONS_MOST);
});

test("an army raised while nobody knew its country's people is put right once its figures come", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  // Nobody's people are known: both are counted at the same stand-in weight, and given the same army.
  const guess = () => 6;
  const began = beginForces({ world: {}, atlas: kit.atlas, holderOf, weightOf: guess, weighed: () => false, era: 2 });
  const of = (forces, name) => forces.formations.filter((formation) => formation.owner === name);
  assert.equal(of(began.forces, "Aland").length, of(began.forces, "Borduria").length);
  assert.deepEqual([...began.forces.guessed].sort(), ["Aland", "Borduria"], "both were raised on a guess");
  // While still nobody knows, nothing changes.
  assert.deepEqual(beginForces({ world: { forces: began.forces }, atlas: kit.atlas, holderOf, weightOf: guess, weighed: () => false, era: 2 }).forces, began.forces);

  // Their figures come: Aland weighs 12, Borduria's people can give two formations' men. One of Borduria's
  // formations has been sent somewhere, and stays whatever it is.
  const sent = of(began.forces, "Borduria")[0].id;
  const forces = normalizeForces({ ...began.forces, formations: began.forces.formations.map((formation) => (formation.id === sent ? { ...formation, mode: "conquer" } : formation)) });
  const known = { weightOf: (name) => (name === "Aland" ? 12 : 1), weighed: () => true, menOf: (name) => (name === "Borduria" ? 2.5 * MEN_PER_FORMATION[2] : Infinity) };
  const righted = beginForces({ world: { forces }, atlas: kit.atlas, holderOf, ...known, era: 2 }).forces;
  const want = (name) => righted.callups.find((callup) => callup.owner === name)?.want ?? 0;
  assert.equal(want("Aland"), standingSizeOf(12) - standingSizeOf(6), "Aland calls up the difference, through the door every call-up comes by");
  assert.equal(of(righted, "Aland").length, standingSizeOf(6), "nobody is given formations for nothing");
  assert.equal(of(righted, "Borduria").length, 2, "Borduria stands down all its people cannot give");
  assert.ok(of(righted, "Borduria").some((formation) => formation.id === sent), "a formation sent somewhere is never stood down here");
  assert.deepEqual(righted.guessed, [], "each is put right once");
  assert.deepEqual(beginForces({ world: { forces: righted }, atlas: kit.atlas, holderOf, ...known, era: 2 }).forces, righted);
  // A country known from the start is never on the list.
  assert.deepEqual(beginForces({ world: {}, atlas: kit.atlas, holderOf, ...known, era: 2 }).forces.guessed, []);
});

test("land 0 is no army: a country whose people give no men at all is given no peacetime army, nor counted as given one", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  // (Game/AI/forcesTurn.js menOfPeople gives 0 for a country whose land figure is 0.)
  const menOf = (name) => (name === "Borduria" ? 0 : Infinity);
  const forces = raiseStandingArmies(emptyForces(), { atlas: kit.atlas, holderOf, weightOf: () => 2, menOf, era: 2 });
  assert.equal(forces.formations.filter((formation) => formation.owner === "Borduria").length, 0);
  assert.equal(forces.formations.filter((formation) => formation.owner === "Aland").length, standingSizeOf(2));
  assert.deepEqual(forces.mustered, ["Aland"]);
  // Given an army's figures later, it is given its army then.
  const later = raiseStandingArmies(forces, { atlas: kit.atlas, holderOf, weightOf: () => 2, menOf: () => Infinity, era: 2 });
  assert.equal(later.formations.filter((formation) => formation.owner === "Borduria").length, standingSizeOf(2));
  // A country that keeps none but has troops its author placed keeps them as placed: none stood down, none called up.
  const placed = worldOf({ layout: ["AAB", "AAB"], legend });
  for (let at = 0; at < 9; at += 1) placed.stand("Borduria", at % 2, 2);
  const older = normalizeForces({ ...placed.forces, perPoint: FORMATIONS_PER_POINT * 4, mustered: ["Borduria"] });
  const kept = raiseStandingArmies(older, { atlas: placed.atlas, holderOf: (region) => placed.map.owners.get(placed.atlas.regions[region].id), weightOf: () => 2, menOf, era: 2 });
  assert.equal(kept.formations.filter((formation) => formation.owner === "Borduria").length, 9);
  assert.ok(!kept.callups.some((callup) => callup.owner === "Borduria"));
});
