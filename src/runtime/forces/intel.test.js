// Run: node --test src/runtime/forces/intel.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { FAIR_EDGE } from "../fronts/handicap.js";
import { edgePercent, forcesEdgeOf } from "./edge.js";
import { kmBetween } from "./globe.js";
import { MADE_UP_FAR_KM, digInAgainst, forewarnStaff, hasDoubleAgent, knownPlans, plansOf, runKnownPlans } from "./intel.js";
import { applyForcesOp, cleanForcesOp } from "./ops.js";
import { createStaff } from "./staff.js";
import { FEINTS_PER_OWNER_MOST, forcesForViewer, normalizeForces, withKnownPlans } from "./state.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria", C: "Carpania" };
const spy = (owner, target, status = "active") => ({ id: `spy-${owner}-${target}`, owner, target, status });

// Aland (two columns) faces Borduria (two columns); Aland means to take Borduria's far region.
const scene = () => {
  const world = worldOf({ layout: ["AABB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const attackers = [world.stand("Aland", 0, 0), world.stand("Aland", 0, 1)];
  const order = world.order({ owner: "Aland", by: "player", kind: "take", units: attackers.map((troop) => troop.id), regions: [world.id(0, 3)] });
  const defenders = Array.from({ length: 8 }, (_, at) => world.stand("Borduria", 0, 3, { north: (at - 3.5) * 0.08 }));
  const placeOfRegion = (id) => world.atlas.regions[world.atlas.indexOf.get(id)].at;
  return { world, attackers, order, defenders, placeOfRegion };
};

test("an agent alive inside a country sends its plans as they stand; with none, nothing is known", () => {
  const { world, order, placeOfRegion } = scene();
  const forces = normalizeForces(world.forces);
  const truth = plansOf(forces, "Aland", { placeOfRegion });
  assert.equal(truth.length, 1);
  assert.equal(truth[0].kind, "take");
  assert.equal(truth[0].troops, 2);
  assert.deepEqual(truth[0].regions, order.regions);
  // Drawn from where its formations stand to the region it goes for.
  assert.deepEqual(truth[0].ways[0].at(-1), placeOfRegion(world.id(0, 3)));

  const none = knownPlans({ forces, spies: [], viewer: "Borduria", placeOfRegion });
  assert.deepEqual(none.plans, []);
  assert.deepEqual(none.sources, []);

  const told = knownPlans({ forces, spies: [spy("Borduria", "Aland")], viewer: "Borduria", placeOfRegion });
  assert.equal(told.plans.length, 1);
  assert.equal(told.plans[0].owner, "Aland");
  assert.deepEqual(told.plans[0].regions, order.regions);
  assert.deepEqual(told.sources, [{ inside: "Aland", by: "agent" }]);
  // (A dead, recalled or caught agent sends nothing.)
  for (const status of ["dead", "recalled", "exposed", "discovered"]) {
    assert.deepEqual(knownPlans({ forces, spies: [spy("Borduria", "Aland", status)], viewer: "Borduria", placeOfRegion }).plans, [], status);
  }
  // Aircraft over its troops see what an agent would (the war in the air's watch, where there is one).
  const seen = knownPlans({ forces, watched: ["Aland"], viewer: "Borduria", placeOfRegion });
  assert.equal(seen.plans.length, 1);
  assert.deepEqual(seen.sources, [{ inside: "Aland", by: "air" }]);
});

test("a turned agent inside a country nobody plays is fed a plan of its staff's making, well away from its real attack", () => {
  const { world, placeOfRegion } = scene();
  // The viewer is Aland's enemy here: Borduria's attack, and an agent of Aland's turned by Borduria.
  const [forces] = [world.forces];
  const borduria = forces.formations.filter((formation) => formation.owner === "Borduria").map((formation) => formation.id);
  world.order({ owner: "Borduria", by: "staff", kind: "take", units: borduria.slice(0, 4), regions: [world.id(0, 1)] });
  // An Aland formation far from the real blow, for the made-up one to be aimed at.
  world.stand("Aland", 0, 0, { north: 3 });
  const all = normalizeForces(world.forces);
  const fed = knownPlans({ forces: all, spies: [spy("Aland", "Borduria", "turned")], viewer: "Aland", played: ["Aland"], placeOfRegion, seed: "1940-05-10" });
  assert.equal(fed.plans.length, 1);
  const end = fed.plans[0].ways[0].at(-1);
  const real = placeOfRegion(world.id(0, 1));
  assert.ok(kmBetween(end[0], end[1], real[0], real[1]) >= MADE_UP_FAR_KM, "aimed well away from the real attack");
  // Nothing in it says it is false, and its source reads as an agent's.
  assert.deepEqual(fed.sources, [{ inside: "Borduria", by: "agent" }]);
  assert.equal(Object.hasOwn(fed.plans[0], "false"), false);
  // The same day, the same story.
  assert.deepEqual(knownPlans({ forces: all, spies: [spy("Aland", "Borduria", "turned")], viewer: "Aland", played: ["Aland"], placeOfRegion, seed: "1940-05-10" }), fed);
  // A turned agent inside a country a person plays is fed only what that player drew to be stolen (none here).
  assert.deepEqual(knownPlans({ forces: all, spies: [spy("Aland", "Borduria", "turned")], viewer: "Aland", played: ["Aland", "Borduria"], placeOfRegion }).plans, []);
  // Who holds a double agent to feed: the country that turned another's.
  assert.equal(hasDoubleAgent([spy("Aland", "Borduria", "turned")], "Borduria"), true);
  assert.equal(hasDoubleAgent([spy("Aland", "Borduria", "turned")], "Aland"), false);
  assert.equal(hasDoubleAgent([spy("Aland", "Borduria")], "Borduria"), false);
});

test("a country nobody plays digs in where an attack it learnt of comes onto its ground", () => {
  const { world, defenders } = scene();
  const run = world.begin({ players: ["Aland"] });
  const spies = [spy("Borduria", "Aland")];
  const plans = runKnownPlans(run, "Borduria", { spies });
  assert.equal(plans.length, 1);
  // Not without an agent, and not of a country it is not at war with.
  assert.deepEqual(runKnownPlans(run, "Borduria", { spies: [] }), []);
  assert.deepEqual(runKnownPlans(run, "Borduria", { spies: [spy("Borduria", "Carpania")] }), []);
  const set = digInAgainst(run, "Borduria", plans);
  // A quarter of its eight at most.
  assert.equal(set, 2);
  const dug = run.orders.filter((order) => order.owner === "Borduria" && order.kind === "dig");
  assert.equal(dug.length, 1);
  assert.equal(dug[0].by, "staff");
  // Where the blow comes onto its ground: its region next to Aland's.
  assert.equal(run.atlas.regionAt(dug[0].to[0], dug[0].to[1]), world.region(0, 2));
  assert.ok(dug[0].troops.every((troop) => defenders.some((formation) => formation.id === troop.id)));
});

test("a staff that has spies reads its enemies' plans at each of its looks, after its own orders", () => {
  const { world } = scene();
  const quiet = () => {};
  const look = (spies) => {
    const run = world.begin({ players: ["Aland"], staff: createStaff({ players: ["Aland"], command: quiet, forewarn: forewarnStaff({ spies }) }) });
    run.step();
    return run.orders.filter((order) => order.owner === "Borduria" && order.kind === "dig").length;
  };
  assert.equal(look([spy("Borduria", "Aland")]), 1);
  assert.equal(look([]), 0);
  // An agent turned by the other side sends nothing true: here, what it is fed (nothing drawn).
  assert.equal(look([spy("Borduria", "Aland", "turned")]), 0);
});

test("a government is sent only what its own agents carried off of other countries' plans", () => {
  const { world, placeOfRegion } = scene();
  const forces = normalizeForces(world.forces);
  const spies = [spy("Borduria", "Aland")];
  const forBorduria = withKnownPlans(forcesForViewer(forces, "Borduria"), knownPlans({ forces, spies, viewer: "Borduria", placeOfRegion }).plans);
  assert.equal(forBorduria.orders.length, 0, "the orders themselves are not sent");
  assert.equal(forBorduria.known.length, 1);
  assert.equal(forBorduria.known[0].owner, "Aland");
  // Read again (as a shared game's page reads what it is sent), it is still there.
  assert.equal(normalizeForces(JSON.parse(JSON.stringify(forBorduria))).known.length, 1);
  const forCarpania = withKnownPlans(forcesForViewer(forces, "Carpania"), knownPlans({ forces, spies, viewer: "Carpania", placeOfRegion }).plans);
  assert.equal(forCarpania.known, undefined);
  // And one government's is never passed on in another's.
  assert.equal(forcesForViewer(forBorduria, "Carpania").known, undefined);
});

test("a diversion is drawn, kept as its maker's own, fed to a turned agent, believed, and spent when time passes", () => {
  const world = worldOf({ layout: ["AABB", "AABB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const attackers = [world.stand("Aland", 0, 0), world.stand("Aland", 0, 1)];
  world.order({ owner: "Aland", by: "player", kind: "take", units: attackers.map((troop) => troop.id), regions: [world.id(0, 3)] });
  for (let at = 0; at < 8; at += 1) world.stand("Borduria", at < 4 ? 0 : 1, 3, { north: ((at % 4) - 1.5) * 0.1 });
  // Drawn in the war room: along the lower row, made to look like the two picked out.
  const way = [world.place(1, 0), world.place(1, 3)];
  assert.deepEqual(cleanForcesOp({ op: "feint", way: [way[0]] }), null, "a way of one place is none");
  const drawn = applyForcesOp(world.forces, { op: "feint", way, troops: 2 }, { player: "Aland", date: "d0" });
  assert.ok(drawn.feint && drawn.forces.feints.length === 1);
  assert.equal(drawn.feint.troops, 2);
  // Nobody moves for it.
  assert.deepEqual(drawn.forces.orders, normalizeForces(world.forces).orders);
  // Only so many a country.
  let many = drawn.forces;
  for (let at = 0; at < FEINTS_PER_OWNER_MOST; at += 1) many = applyForcesOp(many, { op: "feint", way }, { player: "Aland" }).forces ?? many;
  assert.equal(many.feints.length, FEINTS_PER_OWNER_MOST);
  assert.ok(applyForcesOp(many, { op: "feint", way }, { player: "Aland" }).error);
  // Another's is not another's to take off; its maker's is.
  assert.ok(applyForcesOp(drawn.forces, { op: "unfeint", feint: drawn.feint.id }, { player: "Borduria" }).error);
  assert.equal(applyForcesOp(drawn.forces, { op: "unfeint", feint: drawn.feint.id }, { player: "Aland" }).forces.feints, undefined);
  // Seen by its maker only.
  assert.equal(forcesForViewer(drawn.forces, "Aland").feints.length, 1);
  assert.equal(forcesForViewer(drawn.forces, "Borduria").feints, undefined);
  world.forces = drawn.forces;

  // Borduria's agent in Aland, turned by Aland, sends the diversion home as Aland's plan; one alive sends the truth.
  const turned = [spy("Borduria", "Aland", "turned")];
  const fed = knownPlans({ forces: world.forces, spies: turned, viewer: "Borduria", played: ["Aland"] });
  assert.deepEqual(fed.plans.map((plan) => plan.ways), [[way]]);
  assert.deepEqual(fed.sources, [{ inside: "Aland", by: "agent" }]);
  assert.equal(knownPlans({ forces: world.forces, spies: [spy("Borduria", "Aland")], viewer: "Borduria", played: ["Aland"] }).plans[0].kind, "take");
  // Believed: Borduria digs in where the diversion would come onto its ground, the lower row, not where the blow falls.
  const dugAt = (spies) => {
    const run = world.begin({ players: ["Aland"], staff: createStaff({ players: ["Aland"], command: () => {}, forewarn: forewarnStaff({ spies, feints: world.forces.feints, played: ["Aland"] }) }) });
    run.step();
    return { run, rows: run.orders.filter((order) => order.owner === "Borduria" && order.kind === "dig").map((order) => run.atlas.regionAt(order.to[0], order.to[1])) };
  };
  assert.deepEqual(dugAt(turned).rows, [world.region(1, 2)]);
  assert.deepEqual(dugAt([spy("Borduria", "Aland")]).rows, [world.region(0, 2)]);
  // A period passed over it is its end.
  const { run } = dugAt(turned);
  assert.equal(run.result().forces.feints, undefined);
});

test("the difficulty's edge goes to a country nobody plays at war with a player, and to nobody else", () => {
  const wars = [war("Aland", ["Borduria", "Carpania"]), war("Carpania", "Dacia")];
  const edgeOf = forcesEdgeOf({ difficulty: "hard", players: ["Aland"], wars });
  assert.equal(edgeOf("Borduria").power, 1.15);
  assert.equal(edgeOf("Carpania").power, 1.15);
  assert.equal(edgeOf("Aland"), FAIR_EDGE);
  // Dacia fights only Carpania, which nobody plays.
  assert.equal(edgeOf("Dacia"), FAIR_EDGE);
  // One beside a player is given nothing, whatever else it fights.
  const beside = forcesEdgeOf({ difficulty: "hard", players: ["Aland"], wars: [war(["Aland", "Erebia"], "Borduria"), war("Erebia", "Aland")] });
  assert.equal(beside("Erebia"), FAIR_EDGE);
  assert.equal(forcesEdgeOf({ difficulty: "medium", players: ["Aland"], wars })("Borduria"), FAIR_EDGE);
  assert.equal(forcesEdgeOf({ difficulty: "easy", players: ["Aland"], wars })("Borduria").power, 0.93);
  assert.deepEqual(edgePercent(edgeOf("Borduria")), { power: 115 });
  assert.equal(edgePercent(FAIR_EDGE), null);
});
