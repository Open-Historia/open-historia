// Run: node --test src/runtime/forces/trials.test.js
// A war in seconds (the owner, 2026-11-28): the commanders' copies of the war worked out coarsely, tried on other
// cores together, and formations with nothing to do given a light day.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { FULL_FIDELITY, IDLE_WAKE_OF_SEEK, SEEK_KM, TRIAL_FIDELITY } from "./constants.js";
import { fightDay } from "./combat.js";
import { copyOf, createCommander, forgetTryouts } from "./planner.js";
import { createStaff } from "./staff.js";
import { createNodeTrialPool } from "./trialPoolNode.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const hashOf = (value) => createHash("sha1").update(JSON.stringify(value)).digest("hex");
const stateOf = (run) => hashOf([run.ground.write(), run.troops.map((troop) => [troop.id, troop.gone, troop.lng, troop.lat, troop.region, troop.strength, troop.stock, troop.mode, troop.orderId, troop.state]), run.orders.map(({ troops: _troops, ...order }) => order), run.flips, run.captures, run.log.length]);

// Aland's formations going forward into Borduria abreast, conquering, with nobody of his in the way.
const advance = (era = 2) => {
  const kit = worldOf({ layout: ["AAABBB", "AAABBB"], legend, step: 1, wars: [war("Aland", "Borduria")], era });
  const own = [0, 1].flatMap((row) => [-0.3, 0, 0.3].map((north) => kit.stand("Aland", row, 2, { north, mode: "conquer" })));
  kit.order({ owner: "Aland", kind: "take", units: own.map((troop) => troop.id), regions: [kit.id(0, 4), kit.id(1, 4)] });
  return kit;
};

test("a run works its ground out in full, and a commander's copy of the war coarsely: one band a formation, no lines swept, no narrow ground looked for", () => {
  const full = advance().begin();
  assert.equal(full.fidelity, FULL_FIDELITY);
  for (let day = 0; day < 3; day += 1) full.step();
  assert.ok(full.laidToday.length > 0, "a real day keeps the edges it laid, for the narrow ground they shut in to be looked for");
  assert.ok(full.atlas.netRegions instanceof Map, "and looks for narrow ground over the net");

  const kit = advance();
  const trial = kit.begin({ fidelity: TRIAL_FIDELITY });
  assert.equal(trial.fidelity, TRIAL_FIDELITY);
  for (let day = 0; day < 3; day += 1) {
    const before = new Map(trial.ground.regions().map((region) => [region, (trial.ground.write().claims[kit.atlas.regions[region].id] ?? []).length]));
    trial.step();
    assert.deepEqual(trial.laidToday, [], "a copy keeps no edges: nothing narrow is looked for round them");
    // (Each formation one band at most in a region a day, and a band between two abreast: no parts, webs or droplets.)
    const claims = trial.ground.write().claims;
    for (const [id, rows] of Object.entries(claims)) {
      const region = kit.atlas.indexOf.get(id);
      assert.ok(rows.length - (before.get(region) ?? 0) <= 2 * trial.troops.length, `${rows.length} bands in ${id}`);
    }
  }
  assert.equal(kit.atlas.netRegions, undefined, "no net was ever laid to look for narrow ground on");
  assert.equal(trial.lineEnds, undefined, "no line was swept between formations");
  assert.ok(trial.ground.shareOf(kit.region(0, 3), (name) => name === "Aland") > 0, "and it takes ground all the same");

  // The commander's copies are made so.
  const run = advance().begin();
  run.step();
  const copy = copyOf(run, new Map([["aland", "Aland"], ["borduria", "Borduria"]]), { staff: createStaff() });
  assert.equal(copy.fidelity, TRIAL_FIDELITY);
  assert.equal(run.fidelity, FULL_FIDELITY);
});

// Two countries nobody plays at war, each with a commander that searches: every few days both look.
const twoStaffs = () => {
  const kit = worldOf({ layout: ["AAABBB", "AAABBB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const cities = [
    { name: "Alba", lng: kit.place(0, 0)[0], lat: kit.place(0, 0)[1], population: 500000, capital: true },
    { name: "Brod", lng: kit.place(1, 5)[0], lat: kit.place(1, 5)[1], population: 500000, capital: true },
  ];
  for (const row of [0, 1]) {
    for (const north of [-0.3, 0.3]) kit.stand("Aland", row, 2, { north });
    kit.stand("Borduria", row, 3, { north: 0.1 });
    kit.stand("Borduria", row, 4);
  }
  return { kit, cities };
};
const fought = async (days, pool = null) => {
  forgetTryouts();
  const { kit, cities } = twoStaffs();
  const command = createCommander({ search: { shortlist: 3, days: 2 }, pool });
  assert.equal(typeof command.prepare, "function", "the commander searches");
  const run = kit.begin({ cities, staff: createStaff({ command }) });
  const states = [];
  for (let day = 0; day < days; day += 1) {
    if (pool) await run.stepAsync();
    else run.step();
    states.push(stateOf(run));
  }
  return { days: states, result: hashOf(run.result()) };
};

test("the commanders' copies tried on other cores come to the very same war as tried here, on any number of cores", async () => {
  const serial = await fought(8);
  assert.deepEqual(await fought(8), serial, "the same war twice, here");
  const regions = twoStaffs().kit.map.regions;
  for (const size of [1, 3]) {
    const cores = createNodeTrialPool({ size, regions });
    let had = 0;
    const pool = { trials: async (entries) => {
      const afters = await cores.trials(entries);
      had += afters.filter(Boolean).length;
      return afters;
    } };
    try {
      const parallel = await fought(8, pool);
      assert.ok(had > 0, "the copies were tried on the pool's cores");
      assert.deepEqual(parallel, serial, `the same war on ${size} core${size > 1 ? "s" : ""}`);
    } finally {
      cores.close();
    }
  }
});

test("a pool that cannot try a copy leaves it to the run's own core, and the war is the same", async () => {
  const serial = await fought(6);
  const broken = { trials: async (entries) => entries.map(() => null) };
  assert.deepEqual(await fought(6, broken), serial);
});

// Aland and Borduria, each with a formation, `apart` squares from each other; both played, so nobody orders anything.
const pair = ({ wars = [], apart = 8, onDay = null } = {}) => {
  const kit = worldOf({ layout: ["AAAAABBBBBB"], legend, step: 1, wars });
  const a = kit.stand("Aland", 0, 0);
  const a2 = kit.stand("Aland", 0, 0, { north: 0.3 });
  const b = kit.stand("Borduria", 0, Math.min(10, apart));
  const run = kit.begin({ players: ["Aland", "Borduria"], onDay, armySizeOf: () => 10, menLeft: () => Infinity, musterOf: () => ({ table: [1] }) });
  return { kit, run, a, a2, b };
};
const idleOf = (run, id) => run.troops.find((troop) => troop.id === id).idle;

test("a formation under no order with no enemy near it is idle, and wakes when the enemy comes within reach", () => {
  // At peace: everybody idle.
  const peace = pair();
  peace.run.step();
  assert.equal(peace.run.idleCount, 3);
  // At war, far apart (beyond IDLE_WAKE_OF_SEEK of SEEK_KM), still idle; near, not.
  const far = pair({ wars: [war("Aland", "Borduria")], apart: 10 });
  far.run.step();
  const km = IDLE_WAKE_OF_SEEK * SEEK_KM[2];
  assert.ok(km < 600, "the squares lie farther apart than a formation looks");
  assert.equal(idleOf(far.run, far.a.id), true);
  const near = pair({ wars: [war("Aland", "Borduria")], apart: 1 });
  near.run.step();
  assert.equal(idleOf(near.run, near.a.id), false);
  assert.equal(idleOf(near.run, near.b.id), false);
  // One under an order is never idle.
  const { kit, run, a } = pair();
  kit.forces = run.input.forces;
  run.give({ owner: "Aland", kind: "move", units: [a.id], to: kit.place(0, 2) });
  run.step();
  assert.equal(idleOf(run, a.id), false);
});

test("an idle formation is woken the day a war is declared on its country, it is called up, or the story orders it", () => {
  const triggers = {
    war: (run, day) => {
      if (day === 2) run.setWars([war("Aland", "Borduria")]);
    },
    callUp: (run, day) => {
      if (day === 2) assert.ok(run.callUp("Aland", 1, { beyond: true }) > 0);
    },
    mode: (run, day) => {
      if (day === 2) run.setMode("Aland", [run.troops[1].id], "defend");
    },
    holder: (run, day) => {
      if (day === 2) run.setHolder(run.atlas.regions[4].id, { land: "Borduria" });
    },
  };
  for (const [name, onDay] of Object.entries(triggers)) {
    const { run, a } = pair({ apart: 10, onDay });
    const seen = [];
    for (let day = 0; day < 4; day += 1) {
      run.step();
      seen.push(idleOf(run, a.id));
    }
    assert.deepEqual(seen, [true, true, false, true], `${name}: idle, woken that day, idle again (${seen})`);
  }
});

test("idle formations fight whoever comes within contact of them by evening, the same fights in the same order", () => {
  // Aland's formations stand in a row; Borduria's are put in contact with some of them, after the morning: those
  // of Aland's marked idle are found by Borduria's own looking, and the day's fighting is the very same.
  const dayOf = (idle) => {
    const kit = worldOf({ layout: ["AAAB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
    const own = [-0.3, -0.1, 0.1, 0.3].map((north) => kit.stand("Aland", 0, 1, { north, east: 0.3 }));
    const foes = [-0.25, 0, 0.2].map((north) => kit.stand("Borduria", 0, 1, { north, east: 0.4, mode: "attack" }));
    const run = kit.begin({ players: ["Aland", "Borduria"] });
    run.step();
    for (const troop of run.troops) troop.idle = idle && own.some((formation) => formation.id === troop.id);
    fightDay(run);
    assert.ok(foes.length > 0);
    return JSON.stringify([run.troops.map((troop) => [troop.id, troop.strength, troop.fought, troop.pairs, troop.out]), run.battles.map((battle) => [battle.region, [...battle.sides.values()].map((side) => [side.owner, side.lost, side.formations.size])]), run.log.length]);
  };
  const before = dayOf(false);
  assert.ok(before.includes("true"), "they fought");
  assert.equal(dayOf(true), before);
});

test("an idle formation is woken by an enemy marching on it, and stays awake while he is near", () => {
  const kit = worldOf({ layout: ["AAAAB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const a = kit.stand("Aland", 0, 0);
  const b = kit.stand("Borduria", 0, 4, { mode: "attack" });
  kit.order({ owner: "Borduria", kind: "attack", units: [b.id], to: kit.place(0, 0) });
  const run = kit.begin({ players: ["Aland", "Borduria"] });
  const seen = [];
  for (let day = 0; day < 40; day += 1) {
    run.step();
    const troop = run.troops.find((one) => one.id === a.id);
    // (While he is there: deep in Aland with nothing reaching him, he may starve before he gets to it, marching at the
    // road's pace until he is near, march.js wary. Gone, he wakes nobody.)
    if (run.troops.find((one) => one.id === b.id).gone) break;
    seen.push(troop.idle ? "idle" : troop.fought ? "fought" : "awake");
  }
  assert.equal(seen[0], "idle");
  const woke = seen.indexOf("awake");
  assert.ok(woke > 0 && seen.slice(woke).every((state) => state !== "idle"), seen.join(" "));
  // (It woke as the enemy came within IDLE_WAKE_OF_SEEK of SEEK_KM of it.)
  assert.ok(seen.slice(0, woke).every((state) => state === "idle"));
});
