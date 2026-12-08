// Run: node --test src/runtime/forces/formationKinds.test.js
//
// "other countries should be able to make formations from a wide variety of built in selections including Border,
// Blitskreig, Pincer, and many more for when they initially deploy troops to a place" (the owner, 2026-11-27).
import test from "node:test";
import assert from "node:assert/strict";
import { shownWords } from "../../Game/AI/armyGeneral.js";
import { forcesLiveBlock } from "../../Game/AI/forcesApply.js";
import { talkLine } from "../generalTalks.js";
import { carryOutStoryOrder } from "./storyOrders.js";
import { buildBriefing } from "./briefing.js";
import { attackScene, defenceScene, deployAttack, deployDefence, giveDueParts } from "./deploy.js";
import { ATTACKING_KINDS, DEFENDING_KINDS, FEINT_DAYS, RING_DAYS, WAIT_MOST_OF_DAYS, chooseFormation, gapOf, layOutFormation, lineNeedOf, readScene } from "./formationKinds.js";
import { FORMATION_KINDS, FORMATION_WORDS, formationPhrase } from "./formationNames.js";
import { layOutGeneralOps, readingOf } from "./generalFormations.js";
import { kmBetween } from "./globe.js";
import { createStaff, readWar } from "./staff.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];

// ---- scenes made by hand, for the choosing ---------------------------------------------------------

// So many formations south of a front along latitude 50.2 (the enemy to the north), the first so many armour, then guns.
const unitsOf = (count, { armour = 0, guns = 0 } = {}) => Array.from({ length: count }, (_, at) => ({
  id: `u${String(at).padStart(3, "0")}`,
  kind: at < armour ? "armor" : at < armour + guns ? "artillery" : "infantry",
  lng: 20 + (at % 10) * 0.1,
  lat: 50 - Math.floor(at / 10) * 0.05,
  strength: 100,
  power: 1,
}));
// An attack on targets side by side along the front, west to east, with so much of the enemy in each.
const attackOf = ({ foe, units, era = 3, deep = 0, pocket = null, aim = "attack" }) => ({
  aim,
  front: { way: foe.map((_, at) => [20 + at * 0.5, 50.2]), facing: 0 },
  units,
  targets: foe.map((power, at) => ({ index: at, id: `T${at}`, at: [20 + at * 0.5, 50.5], door: [20 + at * 0.5, 50.2], foe: power })),
  deeper: () => Array.from({ length: deep }, (_, at) => ({ index: 100 + at, id: `D${at}` })),
  behind: () => ({ index: 99, id: "BEHIND" }),
  pocket,
  ground: { land: () => true, height: () => 0 },
  era,
});
// A border held along latitude 50.2 from 20 to 20 + span degrees, the enemy to the north.
const defenceOf = ({ units, span = 1, km = 0, era = 2, sea = false, point = false, height = 0 }) => ({
  aim: "defend",
  front: point ? { way: [[20.5, 50.2]], facing: 0, point: true } : { way: [[20, 50.2], [20 + span / 2, 50.2], [20 + span, 50.2]], facing: 0, km, sea },
  units,
  foe: [{ lng: 20.5, lat: 50.5, power: 3 }],
  ground: { land: () => true, height: () => height },
  era,
});

test("every formation has a name and a phrase in plain words, and an order is told by its place, never by its kind", () => {
  assert.equal(FORMATION_KINDS.length, 16);
  for (const kind of FORMATION_KINDS) {
    assert.ok(FORMATION_WORDS[kind]?.name, kind);
    const phrase = formationPhrase(kind, "Monterrey");
    assert.match(phrase, /Monterrey/);
    assert.ok(!phrase.includes(kind) || /^[a-z]+$/.test(kind), `${kind} is not told by its key`);
  }
  assert.equal(formationPhrase("pincer", "Monterrey"), "a pincer round Monterrey");
  assert.equal(formationPhrase("depth", "Tamaulipas"), "a defence in depth on the border at Tamaulipas");
  assert.equal(formationPhrase("no such", "Monterrey"), "");
  assert.deepEqual([...DEFENDING_KINDS, ...ATTACKING_KINDS].sort(), [...FORMATION_KINDS].sort());
});

test("the choosing: an attack goes by the odds, the armour, the era and the shape of the enemy's front", () => {
  // Strong armour, the engine's era, and a weak place in his front: a blitzkrieg there.
  const tanks = unitsOf(12, { armour: 5, guns: 1 });
  assert.equal(chooseFormation(attackOf({ foe: [4, 1, 4], units: tanks })).kind, "blitzkrieg");
  // At good odds, the same before the engine (horse is no blitzkrieg), or with too little armour: a wedge at the weak middle.
  assert.equal(chooseFormation(attackOf({ foe: [2, 0.5, 2], units: tanks })).kind, "blitzkrieg");
  assert.equal(chooseFormation(attackOf({ foe: [2, 0.5, 2], units: tanks, era: 1 })).kind, "wedge");
  assert.equal(chooseFormation(attackOf({ foe: [2, 0.5, 2], units: unitsOf(12, { armour: 1 }) })).kind, "wedge");
  // The weak place at one end of his front: an echelon from that end.
  assert.equal(chooseFormation(attackOf({ foe: [0.5, 2, 2], units: unitsOf(12) })).kind, "echelon-left");
  assert.equal(chooseFormation(attackOf({ foe: [2, 2, 0.5], units: unitsOf(12) })).kind, "echelon-right");
  // At poor odds (12 against 9) the weak middle is struck after a feint has drawn him off elsewhere.
  assert.equal(chooseFormation(attackOf({ foe: [4, 1, 4], units: unitsOf(12) })).kind, "feint");
  // He is massed in the middle with open flanks, and the odds bear splitting the force: a pincer round him.
  assert.equal(chooseFormation(attackOf({ foe: [0.5, 6, 0.5], units: unitsOf(12) })).kind, "pincer");
  // ...but not at poor odds: then a feint draws him off before the main thrust.
  assert.equal(chooseFormation(attackOf({ foe: [3, 12, 3], units: unitsOf(12) })).kind, "feint");
  // A pocket and men enough to ring it: an encirclement.
  const pocket = { index: 1, id: "T1", at: [20.5, 50.5], radiusKm: 20, foe: 2 };
  assert.equal(chooseFormation(attackOf({ foe: [1, 2, 1], units: unitsOf(8), pocket })).kind, "encirclement");
  assert.notEqual(chooseFormation(attackOf({ foe: [1, 2, 1], units: unitsOf(4), pocket })).kind, "encirclement", "too few to ring it");
  // One way in, going deep: a column; with nothing beyond it, all abreast.
  assert.equal(chooseFormation(attackOf({ foe: [1], units: unitsOf(8), deep: 3 })).kind, "column");
  assert.equal(chooseFormation(attackOf({ foe: [1], units: unitsOf(8) })).kind, "line");
  // Even all along: a line abreast.
  assert.equal(chooseFormation(attackOf({ foe: [2, 2, 2], units: unitsOf(12) })).kind, "line");
  // Only what is allowed is chosen, and the plainest allowed where none of their rules holds.
  assert.equal(chooseFormation(attackOf({ foe: [4, 1, 4], units: tanks }), { allowed: ["column", "wedge"] }).kind, "wedge");
  assert.equal(chooseFormation(attackOf({ foe: [2, 2, 2], units: unitsOf(12) }), { allowed: ["blitzkrieg", "column"] }).kind, "column");
});

test("the choosing: a defence goes by the ground, the water, and the front's length against how many hold it", () => {
  const era = 2;
  const need = lineNeedOf(400, era);
  assert.ok(need >= 10);
  // A wide front and few to hold it: a screen with a mobile reserve.
  assert.equal(chooseFormation(defenceOf({ units: unitsOf(Math.ceil(need / 2)), km: 400 })).kind, "screen");
  // Enough for more than one line: belts in depth.
  assert.equal(chooseFormation(defenceOf({ units: unitsOf(2 * need), km: 400 })).kind, "depth");
  // As many as one line wants: the border held.
  assert.equal(chooseFormation(defenceOf({ units: unitsOf(need), km: 400 })).kind, "border");
  // A place held all round; the enemy across the water; high ground.
  assert.equal(chooseFormation(defenceOf({ units: unitsOf(6), point: true })).kind, "hedgehog");
  assert.equal(chooseFormation(defenceOf({ units: unitsOf(6), sea: true })).kind, "coastal");
  assert.equal(chooseFormation(defenceOf({ units: unitsOf(6), height: 6 })).kind, "mountain");
  // A reserve is only ever asked for, never chosen.
  assert.notEqual(chooseFormation(defenceOf({ units: unitsOf(3) })).kind, "reserve");
  const reading = readScene(defenceOf({ units: unitsOf(need), km: 400 }));
  assert.equal(reading.need, need);
  assert.equal(reading.count, need);
});

test("the laying out is the same every time for the same scene", () => {
  const scenes = [attackOf({ foe: [4, 1, 4], units: unitsOf(12, { armour: 5, guns: 1 }) }), defenceOf({ units: unitsOf(24), km: 400 }), attackOf({ foe: [0.5, 6, 0.5], units: unitsOf(12) })];
  for (const scene of scenes) {
    for (const kind of FORMATION_KINDS) {
      // (And the formations handed in in another order make no difference.)
      const one = JSON.stringify(layOutFormation(scene, kind));
      const two = JSON.stringify(layOutFormation({ ...scene, units: [...scene.units].reverse() }, kind));
      assert.equal(one, two, kind);
    }
  }
});

// ---- on a map ----------------------------------------------------------------------------------------

// Aland west of Borduria, three rows of squares a degree wide, a town in each of Borduria's border squares.
const mapOf = ({ era = 3, wars = atWar, aland = 12, armour = 0, guns = 0, borduria = [] } = {}) => {
  const shape = { layout: ["AAAABBBB", "AAAABBBB", "AAAABBBB"], legend, step: 1, wars, era };
  const bare = worldOf(shape);
  const cities = [
    { name: "Alba", lng: bare.place(1, 0)[0], lat: bare.place(1, 0)[1], population: 900000, capital: true },
    ...[0, 1, 2].map((row) => ({ name: `Brod${row}`, lng: bare.place(row, 4)[0], lat: bare.place(row, 4)[1], population: 100000 * (row + 1) })),
    { name: "Bordurgrad", lng: bare.place(1, 7)[0], lat: bare.place(1, 7)[1], population: 900000, capital: true },
  ];
  const kit = worldOf({ ...shape, cities });
  const ours = [];
  for (let at = 0; at < aland; at += 1) ours.push(kit.stand("Aland", at % 3, 2 + (at % 2), { north: ((at % 5) - 2) * 0.08, kind: at < armour ? "armor" : at < armour + guns ? "artillery" : "infantry" }));
  for (const [row, col, more] of borduria) kit.stand("Borduria", row, col, more ?? {});
  return { kit, ours };
};
const troopsOf = (run, owner) => run.troops.filter((troop) => !troop.gone && troop.owner === owner);
const holderAt = (run, place) => run.holders.holder(run.atlas.regionAt(place[0], place[1]));

test("each formation, laid out on a map: every formation used once, each place on the right side, each part's order in the mode its role asks", () => {
  const { kit } = mapOf({ aland: 18, armour: 5, guns: 2, borduria: [[0, 4], [1, 4], [1, 4], [1, 4], [2, 4], [1, 5]] });
  const run = kit.begin();
  const war = readWar(run, "Aland");
  const troops = troopsOf(run, "Aland");
  const ids = new Set(troops.map((troop) => troop.id));
  const entry = [...war.threatened].sort((one, other) => other.km - one.km)[0];
  const gap = gapOf(run.era);
  const used = (layout) => {
    const all = layout.parts.flatMap((part) => part.units);
    assert.equal(all.length, new Set(all).size, `${layout.kind}: nobody in two parts`);
    assert.deepEqual(new Set(all), ids, `${layout.kind}: everybody in a part`);
  };
  for (const kind of DEFENDING_KINDS) {
    const scene = defenceScene(run, "Aland", kind === "hedgehog" ? { place: { region: kit.region(1, 2), at: kit.place(1, 2) }, troops, war } : { entry, troops, war });
    const layout = layOutFormation(scene, kind);
    assert.ok(layout, kind);
    used(layout);
    for (const part of layout.parts) {
      assert.ok(["dig", "hold"].includes(part.order.kind), `${kind} ${part.role}: it stands`);
      assert.equal(part.mode, undefined);
      for (const place of Object.values(part.order.slots ?? {})) {
        assert.equal(holderAt(run, place), "Aland", `${kind} ${part.role}: on its own side`);
        if (kind !== "hedgehog") assert.ok(place[0] <= kit.place(1, 3)[0] + 0.5 + 1e-6, `${kind}: behind the border`);
      }
    }
    // (The line of a border, a screen and the first belt of a depth stand along the border, within the front.)
    if (["border", "screen", "depth", "coastal"].includes(kind)) {
      const line = layout.parts[0];
      for (const place of Object.values(line.order.slots)) assert.ok(kmBetween(place[0], place[1], kit.place(1, 3)[0] + 0.5, place[1]) < 3 * gap + 15, `${kind}: its line at the border`);
    }
    if (kind === "hedgehog") {
      const ring = layout.parts.find((part) => part.role === "ring");
      const at = kit.place(1, 2);
      const far = Object.values(ring.order.slots).map((place) => kmBetween(place[0], place[1], at[0], at[1]));
      assert.ok(Math.max(...far) - Math.min(...far) < 1, "a hedgehog's ring is round its place");
    }
  }
  const regions = [kit.region(0, 4), kit.region(1, 4), kit.region(2, 4)];
  for (const kind of ATTACKING_KINDS) {
    for (const aim of ["attack", "strike"]) {
      const scene = attackScene(run, "Aland", { regions, troops, aim, war });
      if (kind === "encirclement") scene.pocket = { index: kit.region(1, 4), id: kit.id(1, 4), at: kit.place(1, 4), radiusKm: 30, foe: 3 };
      const layout = layOutFormation(scene, kind);
      assert.ok(layout, `${kind} (${aim})`);
      used(layout);
      const enemy = new Set(run.atlas.regions.filter((region) => run.holders.holder(region.index) === "Borduria").map((region) => region.id));
      for (const part of layout.parts) {
        if (part.order.kind === "take" || part.order.kind === "attack") {
          for (const id of part.order.regions) assert.ok(enemy.has(id), `${kind} ${part.role}: goes for the enemy's ground (${id})`);
          // To take is to conquer; striking takes nothing; a feint only ever strikes.
          if (part.role === "feint") assert.equal(part.order.kind, "attack");
          else assert.equal(part.order.kind, aim === "strike" ? "attack" : "take", `${kind} ${part.role}`);
        } else if (part.order.kind === "move") {
          assert.equal(part.mode, aim === "strike" ? "attack" : "conquer", `${kind}: a ring goes round conquering`);
        } else assert.ok(["hold", "dig"].includes(part.order.kind), `${kind} ${part.role}`);
        if (part.after > 0) assert.ok(part.wait === undefined || ["hold", "dig"].includes(part.wait.kind));
      }
    }
  }
  // The blitzkrieg: all the armour goes first, through the weakest place, and deep; the infantry a day behind; the
  // guns behind the breach on its own side.
  const blitz = layOutFormation(attackScene(run, "Aland", { regions, troops, war }), "blitzkrieg");
  const spear = blitz.parts.find((part) => part.role === "spearhead");
  assert.deepEqual(new Set(spear.units), new Set(troops.filter((troop) => troop.kind === "armor").map((troop) => troop.id)));
  assert.equal(spear.order.regions[0], kit.id(0, 4), "through the weakest place (one of his, against three)");
  assert.ok(spear.order.regions.length >= 2, "and deep beyond it");
  assert.ok(blitz.parts.filter((part) => part.role.endsWith("shoulder")).every((part) => part.after === 1));
  for (const place of Object.values(blitz.parts.find((part) => part.role === "guns").order.slots)) assert.equal(holderAt(run, place), "Aland");
  // The pincer: an arm either side of where he is massed, meeting behind him, and a force holding his front.
  const pincer = layOutFormation(attackScene(run, "Aland", { regions, troops, war }), "pincer");
  const [left, right] = ["left arm", "right arm"].map((role) => pincer.parts.find((part) => part.role === role));
  assert.ok(left.order.regions.includes(kit.id(0, 4)) || left.order.regions.includes(kit.id(2, 4)));
  assert.notDeepEqual(left.order.regions, right.order.regions);
  assert.equal(left.order.regions.at(-1), right.order.regions.at(-1), "the arms meet behind him");
  assert.ok(!left.order.regions.includes(kit.id(1, 4)) && !right.order.regions.includes(kit.id(1, 4)), "neither goes at his body");
  assert.equal(pincer.parts.find((part) => part.role === "holding force").order.kind, "dig");
  // The feint: the main body waits two days at its jump-off.
  const feint = layOutFormation(attackScene(run, "Aland", { regions, troops, war }), "feint");
  assert.equal(feint.parts.find((part) => part.role === "main thrust").after, FEINT_DAYS);
});

test("a deployment's parts are given as orders marked with the formation, and those that wait step off on their day", () => {
  const { kit } = mapOf({ aland: 12, borduria: [[0, 4], [1, 4], [1, 4], [1, 4], [2, 4]] });
  const run = kit.begin();
  const war = readWar(run, "Aland");
  const troops = troopsOf(run, "Aland");
  const regions = [kit.region(0, 4), kit.region(1, 4), kit.region(2, 4)];
  // A feint chosen outright: its main body stands at its jump-off, under an order the staff does not take back.
  const given = deployAttack(run, "Aland", { regions, troops, war, allowed: ["feint"] });
  assert.equal(given.kind, "feint");
  assert.ok(given.orders.every((order) => order.shape === "feint" && order.shapeAt === "Brod0"), "each told by the formation and its place");
  const jumpOff = given.orders.find((order) => order.kind === "hold");
  assert.ok(jumpOff);
  assert.ok(!readWar(run, "Aland").free.some((troop) => troop.orderId === jumpOff.id), "a part waiting to step off is not free");
  // One of them is given something else meanwhile: it is left to that.
  const strayed = jumpOff.troops[0];
  run.give({ owner: "Aland", by: "player", kind: "hold", units: [strayed.id] });
  // It waits for the feint to draw the enemy into a fight; with none, it goes all the same after so many times its days.
  for (let day = 0; day < FEINT_DAYS * WAIT_MOST_OF_DAYS; day += 1) {
    giveDueParts(run);
    assert.ok(!run.orders.some((order) => order.kind === "take" && order.shape === "feint"), `not yet on day ${day}`);
    run.day += 1;
  }
  giveDueParts(run);
  const thrust = run.orders.find((order) => order.kind === "take" && order.shape === "feint");
  assert.ok(thrust, "the main thrust steps off at the latest");
  assert.equal(thrust.troops.length, jumpOff.units.length - 1);
  assert.ok(!thrust.troops.includes(strayed));
  assert.equal(run.formationParts.length, 0);
  // The day the feint is in a fight, the main thrust goes.
  {
    const drawn = mapOf({ aland: 12, borduria: [[0, 4], [1, 4], [1, 4], [1, 4], [2, 4]] }).kit.begin();
    const laid = deployAttack(drawn, "Aland", { regions: [kit.region(0, 4), kit.region(1, 4), kit.region(2, 4)], troops: troopsOf(drawn, "Aland"), war: readWar(drawn, "Aland"), allowed: ["feint"] });
    const feint = laid.orders.find((order) => order.kind === "attack");
    giveDueParts(drawn);
    assert.ok(!drawn.orders.some((order) => order.kind === "take" && order.shape === "feint"), "not while the feint has drawn nobody");
    feint.troops[0].fought = true;
    giveDueParts(drawn);
    assert.ok(drawn.orders.some((order) => order.kind === "take" && order.shape === "feint"), "and at once when it has");
  }
  // A defence given the same twice is not given again: an order is not started over for nothing.
  const fresh = mapOf({ aland: 8 }).kit.begin();
  const holding = readWar(fresh, "Aland");
  const first = deployDefence(fresh, "Aland", { entry: holding.threatened[0], troops: troopsOf(fresh, "Aland"), war: holding });
  const again = deployDefence(fresh, "Aland", { entry: holding.threatened[0], troops: troopsOf(fresh, "Aland"), war: holding });
  assert.ok(first.orders.length > 0);
  assert.deepEqual(again.orders.map((order) => order.id), first.orders.map((order) => order.id));
});

test("a staff deploys in formations: its lines, its attacks and its reserve, each order told by the formation", () => {
  const { kit } = mapOf({ aland: 30, armour: 9, guns: 3, borduria: [[0, 4], [1, 4], [1, 4], [2, 4]] });
  const result = kit.run(12, { staff: createStaff() });
  const shaped = result.forces.orders.filter((order) => order.owner === "Aland" && order.by === "staff");
  assert.ok(shaped.length > 0);
  assert.ok(shaped.every((order) => order.shape && order.shapeAt), "every order of its staff is part of a formation");
  // The war goes on: Aland, three to one, takes ground.
  assert.ok(result.run.ground.regions().length > 0 || result.flips.length > 0);
  // The same world and seed, the same orders.
  const again = mapOf({ aland: 30, armour: 9, guns: 3, borduria: [[0, 4], [1, 4], [1, 4], [2, 4]] }).kit.run(12, { staff: createStaff() });
  assert.deepEqual(again.forces.orders.map((order) => [order.id, order.kind, order.shape, order.shapeAt, order.units.join(",")]), result.forces.orders.map((order) => [order.id, order.kind, order.shape, order.shapeAt, order.units.join(",")]));
  // The time skip's [Forces] block says how each deployed, in words.
  const text = forcesLiveBlock({ result: { ...result, captures: [], incidents: [], incursions: [] }, fromDate: "d0", toDate: "d12" });
  assert.match(text, /How troops were deployed: .*Aland in a /);
  for (const kind of FORMATION_KINDS) assert.ok(!new RegExp(`\\bin ${kind}\\b`).test(text) || /^[a-z]+$/.test(kind), "never a kind as kept");
});

test("a general's order to several formations is laid out in a formation; his briefing says how the enemy near him has deployed", () => {
  const { kit, ours } = mapOf({ aland: 9, borduria: [[0, 4], [1, 4], [1, 4], [2, 4]] });
  const army = kit.army({ owner: "Aland", name: "First Army", general: "Ash", units: ours.map((troop) => troop.id) });
  const run = kit.begin();
  // Borduria's staff has deployed: a line along its border.
  const bord = troopsOf(run, "Borduria");
  deployDefence(run, "Borduria", { entry: readWar(run, "Borduria").threatened[0], troops: bord, war: readWar(run, "Borduria") });
  const forces = run.result().forces;
  const setting = { atlas: kit.atlas, era: 3, cities: kit.input().cities, forces, wars: kit.wars, controllerOf: (id) => kit.map.owners.get(id), sovereignOf: (id) => kit.map.owners.get(id) };
  const briefing = buildBriefing({ ...setting, army: forces.armies.find((entry) => entry.id === army.id) ?? army, date: "d1" });
  assert.match(briefing.text, /How the enemy near you has deployed: Borduria deploys in a /);
  const answer = {
    say: "Yes.",
    ops: [
      { op: { op: "order", kind: "take", units: ours.map((troop) => troop.id), regions: [kit.id(0, 4), kit.id(1, 4), kit.id(2, 4)] }, shown: { what: "take", count: 9, place: "", placeTo: "", regions: ["Borduria 0-4", "Borduria 1-4", "Borduria 2-4"], target: "", mode: "" }, quiet: false },
      { op: { op: "order", kind: "hold", units: [ours[0].id, ours[1].id] }, shown: { what: "hold", count: 2, place: "", placeTo: "", regions: [], target: "", mode: "" }, quiet: false },
    ],
    notes: [],
  };
  const laid = layOutGeneralOps(answer, readingOf(setting), "Aland");
  const orders = laid.ops.filter((entry) => entry.op.op === "order" && entry.op.shape);
  assert.ok(orders.length >= 2, "his one order is the parts of a formation");
  assert.ok(orders.every((entry) => entry.shown.formation === entry.op.shape && entry.op.shapeAt));
  assert.equal(laid.ops.filter((entry) => !entry.quiet && entry.op.shape).length, 1, "his order told once");
  assert.equal(laid.ops.filter((entry) => !entry.quiet && entry.op.shape)[0].shown.count, 9);
  // An order of two formations goes as he gave it.
  assert.deepEqual(laid.ops.at(-1), answer.ops[1]);
  const all = laid.ops.filter((entry) => entry.op.op === "order" && entry.op.shape).flatMap((entry) => entry.op.units);
  assert.deepEqual(new Set(all), new Set(ours.map((troop) => troop.id)));
});

test("the story says where and with what aim; the engine picks the formation", () => {
  const { kit } = mapOf({ aland: 12, borduria: [[0, 4], [1, 4], [2, 4]] });
  const run = kit.begin({ staff: createStaff() });
  // To hold a place on the border: that border held. To hold one well inside: all round it.
  assert.equal(carryOutStoryOrder(run, `send~Aland~4~${kit.id(1, 3)}~hold`).done, true);
  assert.equal(carryOutStoryOrder(run, "send~Aland~4~city: Alba~hold").done, true);
  assert.equal(carryOutStoryOrder(run, `send~Aland~4~${kit.id(1, 4)}~take`).done, true);
  const story = run.orders.filter((order) => order.by === "story");
  assert.ok(story.every((order) => order.shape), "each of the story's orders part of a formation");
  const shapes = new Set(story.map((order) => order.shape));
  assert.ok(["border", "screen", "depth"].some((kind) => shapes.has(kind)), "the border held");
  assert.ok(shapes.has("hedgehog"), "Alba held all round");
  assert.ok(story.some((order) => order.kind === "take" && order.regions.includes(kit.id(1, 4))));
  // None of the story's formations is the staff's to take back.
  run.step();
  assert.ok(run.orders.filter((order) => order.by === "story").every((order) => order.troops.every((troop) => troop.orderId === order.id) || order.state === "done"));
});

test("a general's order laid out in a formation is told with it, and kept so in his talk", () => {
  const shown = { what: "take", count: 9, place: "", placeTo: "", regions: ["Coahuila"], target: "", mode: "", formation: "pincer", formationAt: "Monterrey" };
  assert.equal(shownWords(shown), "take Coahuila, as a pincer round Monterrey (9 formations)");
  const line = talkLine({ who: "general", text: "Done.", orders: [shown] });
  assert.equal(line.orders[0].formation, "pincer");
  assert.equal(line.orders[0].formationAt, "Monterrey");
  assert.equal(talkLine({ who: "general", text: "Done.", orders: [{ ...shown, formation: "nonsense" }] }).orders[0].formation, undefined);
});

test("a ring closes round a pocket and the blow goes in once it is ringed", () => {
  const { kit } = mapOf({ aland: 9, borduria: [[1, 4]] });
  const run = kit.begin();
  const troops = troopsOf(run, "Aland");
  const scene = attackScene(run, "Aland", { regions: [kit.region(1, 4)], troops, war: readWar(run, "Aland") });
  scene.pocket = scene.pocket ?? { index: kit.region(1, 4), id: kit.id(1, 4), at: kit.place(1, 4), radiusKm: 30, foe: 1 };
  const layout = layOutFormation(scene, "encirclement");
  const ring = layout.parts.find((part) => part.role === "ring");
  const blow = layout.parts.find((part) => part.role === "blow");
  assert.equal(ring.mode, "conquer");
  assert.equal(blow.after, RING_DAYS);
  assert.deepEqual(blow.order.regions, [kit.id(1, 4)]);
  const at = kit.place(1, 4);
  const far = Object.values(ring.order.slots).map((place) => kmBetween(place[0], place[1], at[0], at[1]));
  assert.ok(Math.min(...far) > 30, "round the pocket, not in it");
});

test("the parts of a formation still waiting at the end of a turn step off in the next, on their own day", () => {
  const kit = worldOf({ layout: ["AAABBBB", "AAABBBB"], legend, wars: atWar });
  for (let at = 0; at < 12; at += 1) kit.stand("Aland", at % 2, at % 3, { east: (((at * 7) % 10) - 5) / 12 });
  kit.stand("Borduria", 0, 4);
  const run = kit.begin();
  carryOutStoryOrder(run, `send~Aland~12~region: ${run.atlas.regions[kit.region(0, 3)].name}~take~column`);
  const waiting = run.formationParts.length;
  assert.ok(waiting > 0, "a column's rows wait their turn");
  run.step();
  const saved = run.result().forces;
  assert.equal(saved.parts.length, waiting, "kept with the world");
  assert.ok(saved.parts.every((part) => part.due && part.units.length > 0 && part.order.kind === "take"));
  kit.forces = saved;
  const next = kit.begin();
  for (let day = 0; day < 10; day += 1) next.step();
  const out = next.result().forces;
  assert.equal(out.parts.length, 0, "every row stepped off");
  assert.equal(out.orders.filter((order) => order.by === "story" && order.kind === "take").length, waiting + 1, "each row given its own order to take");
});

test("a formation is never laid out on a third country's ground: a ring round a pocket by a border, a hedgehog near one", () => {
  // A ring laid round a pocket put a third of its places on a neutral's land, and as it was conquering it made an
  // incursion on him and took his regions; a hedgehog's ring left formations stranded on a neutral's ground for good.
  const layout = ["NNNNN", "NAAAN", "NABAN", "NAAAN", "NNNNN"];
  const three = { A: "Aland", B: "Borduria", N: "Neutralia" };
  const holderOf = (run, place) => run.holders.holder(run.atlas.regionAt(place[0], place[1]));
  {
    const kit = worldOf({ layout, legend: three, wars: atWar });
    kit.stand("Borduria", 2, 2);
    const mine = [];
    for (let at = 0; at < 45; at += 1) mine.push(kit.stand("Aland", [1, 3][at % 2], 1 + (at % 3), { east: (((at * 7) % 10) - 5) / 12, north: (((at * 3) % 10) - 5) / 12 }).id);
    const run = kit.begin();
    const given = deployAttack(run, "Aland", { regions: [kit.region(2, 2)], troops: run.troops.filter((troop) => mine.includes(troop.id)), allowed: ["encirclement"] });
    const ring = given.orders.find((order) => order.kind === "move");
    assert.ok(Object.values(ring.slots).every((place) => holderOf(run, place) !== "Neutralia"), "no place of the ring on the neutral's land");
    for (let day = 0; day < 7; day += 1) run.step();
    assert.deepEqual([...run.incursionLog.values()].map((entry) => entry.on), [], "and no incursion made on him");
    assert.equal(run.flips.filter((flip) => flip.from === "Neutralia").length, 0, "nor any of his ground taken");
  }
  {
    const kit = worldOf({ layout, legend: three, wars: atWar });
    for (let at = 0; at < 30; at += 1) kit.stand("Aland", 1 + (at % 3 === 0 ? 0 : 2), 1 + (at % 3), { east: (((at * 7) % 10) - 5) / 12, north: (((at * 3) % 10) - 5) / 12 });
    const run = kit.begin();
    carryOutStoryOrder(run, `send~Aland~30~region: ${run.atlas.regions[kit.region(3, 3)].name}~hold`);
    const places = run.orders.filter((order) => order.by === "story").flatMap((order) => Object.values(order.slots ?? {}));
    assert.ok(places.length > 0 && places.every((place) => holderOf(run, place) === "Aland"), "a hedgehog's places on its own ground");
    for (let day = 0; day < 10; day += 1) run.step();
    assert.equal(run.troops.filter((troop) => troop.stuck).length, 0, "nobody stranded");
  }
});
