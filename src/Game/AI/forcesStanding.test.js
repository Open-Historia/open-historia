// Run: node --test src/Game/AI/forcesStanding.test.js
//
// What the story tells a staff stands until it says otherwise: a posture holds "from then" (as [Directing the War]
// tells the model), and a withdraw is not undone by the staff's first look of the next run (world.forces postures and
// holdOff, runtime/forces/state.js; forcesTurn.js forcesInput).
import test from "node:test";
import assert from "node:assert/strict";
import { createForcesRun } from "../../runtime/forces/run.js";
import { readWar } from "../../runtime/forces/staff.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { forcesInput, runTurnForces } from "./forcesTurn.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria", { startedDate: "1941-06-01" })];

// (A staff that only notes the posture it is given at each look.)
const watching = (seen) => (run, owner, posture) => seen.push([run.day, owner, posture]);

const turnOf = (kit, forces, more = {}) => ({
  world: { forces, wars: kit.wars, fortifications: kit.fortifications, unitTypes: [] },
  atlas: kit.atlas,
  cities: [],
  readers: {
    controllerOf: (id) => kit.map.owners.get(id) ?? "",
    sovereignOf: (id) => kit.map.owners.get(id) ?? "",
    groupAreas: {},
    isGroup: () => false,
    groupOwnerOf: () => "",
    strengthOf: () => 0,
    militaryOf: () => null,
  },
  fromDate: "1941-06-22",
  toDate: "1941-06-27",
  seed: "campaign|4|1941-06-22",
  era: 2,
  ...more,
});

const told = (date, ...lines) => [{ id: `e-${date}`, date, title: "Orders", impacts: { forces: lines } }];

test("a posture the story gives stands in the turns after, until it gives another", async () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  kit.stand("Aland", 0, 0);
  kit.stand("Borduria", 0, 2);
  const first = await runTurnForces(turnOf(kit, kit.forces, { command: watching([]), events: told("1941-06-23", "posture~Aland~defend") }));
  assert.deepEqual(first.forces.postures.map(({ owner, posture }) => [owner, posture]), [["Aland", "defend"]]);
  assert.equal(first.forces.postures[0].since, "1941-06-23");
  // The next turn, with nothing said: its staff is still told to defend, from its first look.
  const seen = [];
  const second = await runTurnForces(turnOf(kit, first.forces, { command: watching(seen), fromDate: "1941-06-27", toDate: "1941-07-02" }));
  const aland = seen.filter(([, owner]) => owner === "Aland");
  assert.ok(aland.length > 0 && aland.every(([, , posture]) => posture === "defend"), JSON.stringify(aland));
  assert.equal(second.forces.postures[0].posture, "defend", "and it is kept on");
  // Until the story says otherwise.
  const third = await runTurnForces(turnOf(kit, second.forces, { command: watching([]), fromDate: "1941-07-02", toDate: "1941-07-07", events: told("1941-07-03", "posture~Aland~all-out") }));
  assert.equal(third.forces.postures[0].posture, "all-out");
});

test("ground the story pulled a country's troops back from is not where its staff sends them, on any look, until the story sends them", async () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  kit.stand("Aland", 0, 1);
  kit.stand("Aland", 0, 0);
  const taken = kit.id(0, 1);
  const first = await runTurnForces(turnOf(kit, kit.forces, { command: () => {}, events: told("1941-06-23", `withdraw~Aland~${taken}`) }));
  assert.deepEqual(first.forces.holdOff.map(({ owner, regionId }) => [owner, regionId]), [["Aland", taken]]);
  // The next run's staff reads its war without that region among what it could take.
  const input = forcesInput(turnOf(kit, first.forces, { fromDate: "1941-06-27", toDate: "1941-07-02" }));
  const run = createForcesRun(input);
  const region = kit.atlas.indexOf.get(taken);
  assert.equal(readWar(run, "Aland").targets.some((target) => target.region === region), false);
  // While another of Borduria's beside it is a target as ever.
  assert.ok(readWar(createForcesRun(forcesInput(turnOf(kit, kit.forces))), "Aland").targets.some((target) => target.region === region), "without the withdraw it is one");
  // The story sending them there again lifts it; so does telling the staff to fight again.
  const sent = await runTurnForces(turnOf(kit, first.forces, { command: () => {}, fromDate: "1941-06-27", toDate: "1941-07-02", events: told("1941-06-28", `send~Aland~1~${taken}~take`) }));
  assert.deepEqual(sent.forces.holdOff, []);
  const fight = await runTurnForces(turnOf(kit, first.forces, { command: () => {}, fromDate: "1941-06-27", toDate: "1941-07-02", events: told("1941-06-28", "posture~Aland~attack") }));
  assert.deepEqual(fight.forces.holdOff, []);
  const defend = await runTurnForces(turnOf(kit, first.forces, { command: () => {}, fromDate: "1941-06-27", toDate: "1941-07-02", events: told("1941-06-28", "posture~Aland~defend") }));
  assert.equal(defend.forces.holdOff.length, 1, "told to defend, it stays out");
});

test("a world keeps what the story told the staffs, each once", () => {
  const forces = normalizeForces({
    postures: [{ owner: "Aland", posture: "defend", since: "1941-06-23" }, { owner: "aland", posture: "attack", since: "1941-06-24" }, { owner: "Borduria", posture: "panic" }],
    holdOff: [{ owner: "Aland", regionId: "r1", since: "1941-06-23" }, { owner: "Aland", regionId: "r1" }, { owner: "", regionId: "r2" }],
  });
  assert.deepEqual(forces.postures, [{ owner: "Aland", posture: "attack", since: "1941-06-24" }]);
  assert.equal(forces.holdOff.length, 1);
});

test("a staff's stance has one source each, in turn: what the story told it (the world's postures), else the scenario's stance for its side, else its own judgement", async () => {
  const kit = worldOf({ layout: ["AAABBB"], legend, wars: atWar });
  kit.stand("Aland", 0, 1);
  kit.stand("Aland", 0, 0);
  kit.stand("Borduria", 0, 4);
  const fronts = [{ name: "The border", sides: [["Aland"], ["Borduria"]], war: true, troops: [0, 0], stance: ["dig in", "advance"] }];
  const postureOf = (seen, owner) => [...new Set(seen.filter(([, who]) => who === owner).map(([, , posture]) => posture))];
  // Nothing told: the scenario's stance for each side.
  const scenarioSeen = [];
  const first = await runTurnForces(turnOf(kit, kit.forces, { command: watching(scenarioSeen), world: { forces: kit.forces, wars: kit.wars, fortifications: kit.fortifications, unitTypes: [], scenarioFronts: fronts } }));
  assert.deepEqual([postureOf(scenarioSeen, "Aland"), postureOf(scenarioSeen, "Borduria")], [["defend"], ["attack"]]);
  assert.deepEqual(first.forces.postures, [], "the scenario's stance is read from the scenario, not kept as told");
  // Told: it stands over the scenario's, this turn and the next.
  const toldSeen = [];
  const second = await runTurnForces(turnOf(kit, first.forces, { command: watching(toldSeen), world: { forces: first.forces, wars: kit.wars, fortifications: kit.fortifications, unitTypes: [], scenarioFronts: fronts }, fromDate: "1941-06-27", toDate: "1941-07-02", events: told("1941-06-27", "posture~Aland~all-out") }));
  assert.deepEqual(postureOf(toldSeen, "Aland"), ["all-out"]);
  const standsSeen = [];
  await runTurnForces(turnOf(kit, second.forces, { command: watching(standsSeen), world: { forces: second.forces, wars: kit.wars, fortifications: kit.fortifications, unitTypes: [], scenarioFronts: fronts }, fromDate: "1941-07-02", toDate: "1941-07-07" }));
  assert.deepEqual(postureOf(standsSeen, "Aland"), ["all-out"]);
  // Neither: its own judgement (Aland began the war, two to one: it attacks; Borduria, outmatched, holds).
  const judgedSeen = [];
  await runTurnForces(turnOf(kit, kit.forces, { command: watching(judgedSeen) }));
  assert.deepEqual([postureOf(judgedSeen, "Aland"), postureOf(judgedSeen, "Borduria")], [["attack"], ["defend"]]);
});
