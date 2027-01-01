// Run: node --test src/runtime/forces/theatres.test.js
// Wars fought each in a theatre of its own (theatres.js) are, day by day, the one run of the world for their
// countries; where one reaches into another's the two are fought together; and their results laid together are the one
// run's. (Each run here gives its new ids by country, `ids.of`, so that the same war gives the same ids however it is
// fought: a theatre's own ids are another matter, theatres.js.)
import test from "node:test";
import assert from "node:assert/strict";
import { nameKey } from "./parties.js";
import { createForcesRun } from "./run.js";
import { createStaff } from "./staff.js";
import { war, worldOf } from "./testKit.js";
import { localTheatres, memberTest, planTheatres, restrictInput, runTheatres, seasTogether, theatreName } from "./theatres.js";

const legend = { A: "Aland", B: "Borduria", C: "Carpathia", D: "Dalmatia", E: "Elbonia" };
const DAYS = 10;

// Two wars, each country with a few formations, the first of each war sent to take the other's ground; Elbonia, at
// peace, between them.
const setup = ({ layout = ["AABB~EE~CCDD", "AABB~EE~CCDD"] } = {}) => {
  const kit = worldOf({ layout, legend, wars: [war("Aland", "Borduria"), war("Carpathia", "Dalmatia")] });
  const cols = (letter) => [...layout[0]].map((at, col) => (at === letter ? col : -1)).filter((col) => col >= 0);
  const sent = { Aland: [], Carpathia: [] };
  for (const [letter, owner] of Object.entries(legend)) {
    for (const row of [0, 1]) {
      for (const col of cols(letter)) {
        for (const north of [-0.25, 0.25]) {
          const troop = kit.stand(owner, row, col, { north });
          if (sent[owner] && col === Math.max(...cols(letter))) sent[owner].push(troop.id);
        }
      }
    }
  }
  kit.order({ owner: "Aland", kind: "take", units: sent.Aland, regions: [kit.id(0, cols("B")[0]), kit.id(1, cols("B")[0])] });
  kit.order({ owner: "Carpathia", kind: "take", units: sent.Carpathia, regions: [kit.id(0, cols("D")[0]), kit.id(1, cols("D")[0])] });
  return kit;
};
// A run's input, its staff and its ids its own: ids given by country, the same however the war is fought.
const inputOf = (kit, more = {}) => {
  const counts = new Map();
  const of = (letter, owner) => {
    const key = `${letter}|${nameKey(owner)}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return `${nameKey(owner)}.${counts.get(key)}`;
  };
  return kit.input({ days: DAYS, staff: createStaff(), ids: { of }, ...more });
};
const stateOf = (run, mine) => JSON.stringify([
  run.troops.filter((troop) => mine(troop.owner)).map((troop) => [troop.id, troop.gone, troop.lng, troop.lat, troop.strength, troop.mode, troop.state, troop.orderId]).sort(),
  run.orders.filter((order) => mine(order.owner)).map(({ troops: _troops, ...order }) => order).sort((one, other) => (one.id < other.id ? -1 : 1)),
]);
// Lists in an order of their own, for what differs only in the order things happened in on one day in two theatres.
const canon = (value) => {
  if (Array.isArray(value)) return value.map(canon).map((entry) => JSON.stringify(entry)).sort();
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canon(value[key])]));
  return value;
};

// The theatres fought here, each day of each theatre's run against the one run's of its countries.
const againstOne = async (kit, more = {}) => {
  const days = new Map();
  const out = await runTheatres({
    input: inputOf(kit, more),
    least: 1,
    execute: (job, options) => {
      const mine = memberTest(job);
      const seen = [];
      days.set(theatreName(job), seen);
      return localTheatres(() => inputOf(kit, more))(job, {
        onDay: (record, run) => {
          seen.push(stateOf(run, mine));
          options.onDay(record);
        },
      });
    },
  });
  const one = createForcesRun(inputOf(kit, more));
  const tests = out.theatres.map((theatre) => memberTest(theatre));
  const ones = [];
  for (let day = 0; day < DAYS; day += 1) {
    one.step();
    ones.push(tests.map((mine) => stateOf(one, mine)));
  }
  // (Each theatre as it was fought in the end, every day of it, against the one run's of its countries.)
  out.theatres.forEach((theatre, at) => {
    const seen = days.get(theatreName(theatre));
    assert.equal(seen.length, DAYS);
    for (let day = 0; day < DAYS; day += 1) assert.equal(seen[day], ones[day][at], `${theatreName(theatre)} day ${day + 1}`);
  });
  return { out, one, ones };
};

test("two wars apart are two theatres and the rest, each its countries' formations and wars, and the theatres' ids apart", () => {
  const kit = setup();
  const input = inputOf(kit);
  const plan = planTheatres(input, { least: 1 });
  assert.deepEqual(plan.theatres.map((theatre) => (theatre.rest ? "rest" : theatre.keys.join("+"))), ["aland+borduria", "carpathia+dalmatia", "rest"]);
  assert.deepEqual(plan.theatres.map((theatre) => [theatre.offset, theatre.step]), [[0, 3], [1, 3], [2, 3]]);
  // (Elbonia borders both: it is the rest's. Theatres of fewer formations than THEATRE_LEAST: one run.)
  assert.equal(planTheatres(input), null);
  const first = restrictInput(input, plan.theatres[0]);
  assert.deepEqual([...new Set(first.forces.formations.map((formation) => formation.owner))].sort(), ["Aland", "Borduria"]);
  assert.deepEqual(first.wars.map((entry) => entry.id), ["war-Aland-Borduria"]);
  assert.deepEqual(first.ids.offset, 0);
  // (Ids a theatre gives are its own: from `next` plus its place, as many apart as there are theatres.)
  const run = createForcesRun({ ...restrictInput(kit.input({ days: DAYS, staff: createStaff() }), plan.theatres[1]) });
  const next = run.next;
  const raised = run.raise({ owner: "Carpathia", kind: "infantry", lng: kit.place(0, 8)[0], lat: kit.place(0, 8)[1], strength: 100 });
  const another = run.raise({ owner: "Carpathia", kind: "infantry", lng: kit.place(0, 9)[0], lat: kit.place(0, 9)[1], strength: 100 });
  assert.equal(raised.id, `f${next}`);
  assert.equal(another.id, `f${next + 3}`);
  assert.equal(next, kit.forces.next + 1);
});

test("each theatre's every day is the one run's of its countries, and the theatres laid together are the one run's result", async () => {
  const kit = setup();
  const { out, one } = await againstOne(kit);
  assert.equal(out.joined, 0);
  assert.equal(out.theatres.length, 3);
  const merged = out.result;
  const whole = one.result();
  for (const key of Object.keys(whole)) {
    if (key === "forces") continue;
    assert.deepEqual(canon(merged[key]), canon(whole[key]), key);
  }
  for (const key of Object.keys(whole.forces)) {
    if (key === "next") continue;
    assert.deepEqual(canon(merged.forces[key]), canon(whole.forces[key]), `forces.${key}`);
  }
  // (The ground written whole, region by region, the same to the byte.)
  assert.equal(JSON.stringify(merged.forces.tree), JSON.stringify(whole.forces.tree));
  assert.ok(Object.keys(whole.forces.tree.regions).length > 0, "ground was taken");
});

test("a war the story opens between two theatres on day 3 joins them: fought together from the first day, the same as the one run", async () => {
  const kit = setup();
  // (Borduria and Carpathia at war from day 3, which the plan does not know of: the runs find it.)
  const onDay = (run, day) => {
    if (day === 3) run.setWars([...run.wars, war("Borduria", "Carpathia")]);
  };
  const { out, one } = await againstOne(kit, { onDay });
  assert.equal(out.joined, 1);
  assert.deepEqual(out.theatres.map((theatre) => (theatre.rest ? "rest" : theatre.keys.join("+"))), ["aland+borduria+carpathia+dalmatia", "rest"]);
  const merged = out.result;
  const whole = one.result();
  assert.deepEqual(canon(merged.forces.formations), canon(whole.forces.formations));
  assert.equal(JSON.stringify(merged.forces.tree), JSON.stringify(whole.forces.tree));
});

test("theatres fought on any number of cores, in any order, are the same war: the joins and the result", async () => {
  const kit = setup();
  const onDay = (run, day) => {
    if (day === 5) run.setWars([...run.wars, war("Elbonia", "Dalmatia")]);
  };
  const fight = async (order) => {
    // (Each theatre's days handed over a few at a time, the theatres in turns, in the order given: as cores would.)
    const out = await runTheatres({
      input: inputOf(kit, { onDay }),
      least: 1,
      execute: (job, { onDay: tell }) => {
        const records = [];
        const done = localTheatres(() => inputOf(kit, { onDay }))(job, { onDay: (record) => records.push(record) }).done;
        const delay = order(theatreName(job));
        return {
          done: done.then(async (part) => {
            for (const record of records) {
              await new Promise((resolve) => setTimeout(resolve, delay));
              tell(record);
            }
            return part;
          }),
          abort: () => {},
        };
      },
    });
    return JSON.stringify([out.theatres, out.joined, out.result]);
  };
  const first = await fight(() => 0);
  const second = await fight((name) => (name.includes("carpathia") ? 0 : 2));
  const third = await fight((name) => (name.includes("aland") ? 0 : 1));
  assert.equal(second, first);
  assert.equal(third, first);
});

test("wars whose fleets could meet on one water, or whose wings could meet in the air, are one theatre", () => {
  const apart = setup();
  assert.equal(planTheatres(inputOf(apart), { least: 1 }).theatres.length, 3);
  // (A fleet of one war alone at sea: still two theatres.)
  const one = setup();
  one.fleet("Aland", 0, 4);
  assert.equal(planTheatres(inputOf(one), { least: 1 }).theatres.length, 3);
  // (Fleets of both wars on the sea round them: one.)
  const both = setup();
  both.fleet("Aland", 0, 4);
  both.fleet("Carpathia", 1, 7);
  assert.equal(planTheatres(inputOf(both), { least: 1 }), null);
  // (Wings of both within reach of each other: one.)
  const wings = setup();
  wings.wing("Borduria", 0, 3);
  wings.wing("Dalmatia", 1, 11);
  assert.equal(planTheatres(inputOf(wings), { least: 1 }), null);
});

// The applied run of a turn begins with the theatres its forecast ended with, whole: planned afresh, a joined theatre's
// ids and name were others, so no theatre found its forecast's checkpoints and every one was fought again from day 1.
test("a run begun with an earlier run's theatres fights exactly those, the same ids, and joins only what the period ties together besides", async () => {
  const kit = setup();
  const onDay = (run, day) => {
    if (day === 3) run.setWars([...run.wars, war("Borduria", "Carpathia")]);
  };
  const fight = async ({ begin = null, links = [] } = {}) => {
    const started = [];
    const out = await runTheatres({
      input: inputOf(kit, { onDay }),
      least: 1,
      links,
      begin,
      execute: (job, options) => {
        started.push(theatreName(job));
        return localTheatres(() => inputOf(kit, { onDay }))(job, options);
      },
    });
    return { out, started };
  };
  const forecast = await fight();
  assert.equal(forecast.out.joined, 1);
  const ended = forecast.out.theatres;
  assert.deepEqual(ended.map((theatre) => [theatre.offset, theatre.step]), [[0, 3], [2, 3]], "the joined theatre keeps the first one's ids");
  // (Begun with them: those theatres alone are fought, under the same names, and come to the same war.)
  const applied = await fight({ begin: ended });
  assert.deepEqual(applied.started, ended.map(theatreName));
  assert.equal(applied.out.joined, 0);
  assert.equal(JSON.stringify(applied.out.result), JSON.stringify(forecast.out.result));
  // (The theatres as first planned, and the period tying two of them together: joined before a day is fought, as a
  // run's own joins are, the first's ids kept; neither is begun alone.)
  const first = planTheatres(inputOf(kit, { onDay }), { least: 1 }).theatres;
  const tied = await fight({ begin: first, links: [["Borduria", "Carpathia"]] });
  assert.deepEqual(tied.started, ended.map(theatreName));
  assert.equal(JSON.stringify(tied.out.result), JSON.stringify(forecast.out.result));
});

// Sea battles are told apart by the fleets that fought them: counted by each run's own battles, two theatres fighting at
// sea on the same day both had the first battle of that day's id, and the world kept two battles of one id.
test("two theatres' battles at sea on the same day keep ids of their own, laid together as the one run's", async () => {
  const lakes = { A: "Aland", B: "Borduria", C: "Carpathia", D: "Dalmatia", N: "Neutralia" };
  // (Two lakes, a war on each, Neutralia round both: the fleets of the two wars can never meet, two theatres.)
  const layout = ["NNNNNNNNNNNNNNNNNNNNNNNN", "NAAAAABBBBBNNCCCCCDDDDDN", "NAA~~~~~~BBNNCC~~~~~~DDN", "NAA~~~~~~BBNNCC~~~~~~DDN", "NAAAAABBBBBNNCCCCCDDDDDN", "NNNNNNNNNNNNNNNNNNNNNNNN"];
  const kit = worldOf({ layout, legend: lakes, step: 1, wars: [war("Aland", "Borduria"), war("Carpathia", "Dalmatia")] });
  for (const [owner, col] of [["Aland", 1], ["Borduria", 10], ["Carpathia", 14], ["Dalmatia", 22]]) kit.stand(owner, 1, col);
  for (const [owner, col] of [["Aland", 4], ["Borduria", 6], ["Carpathia", 16], ["Dalmatia", 18]]) {
    for (const row of [2, 3]) {
      const fleet = kit.fleet(owner, row, col);
      kit.forces.fleets.find((entry) => entry.id === fleet.id).order = { kind: "attack", by: "player", state: "standing" };
    }
  }
  const input = () => kit.input({ days: 6, staff: createStaff() });
  const out = await runTheatres({ input: input(), least: 1, execute: (job, options) => localTheatres(input)(job, options) });
  assert.equal(out.theatres.length, 3);
  const battles = out.result.seas.battles;
  assert.ok(battles.filter((battle) => battle.day === battles[0].day).length >= 2, "both wars fought at sea on one day");
  assert.equal(new Set(battles.map((battle) => battle.id)).size, battles.length, "every battle an id of its own");
  assert.equal(new Set(out.result.forces.seas.battles.map((battle) => battle.id)).size, out.result.forces.seas.battles.length);
  const whole = createForcesRun(input());
  for (let day = 0; day < 6; day += 1) whole.step();
  assert.deepEqual(canon(battles), canon(whole.result().seas.battles), "the one run's battles");
});

test("the battles at sea of theatres laid together are as many as the one run keeps, the first fought", () => {
  const of = (theatre, count) => ({ battles: Array.from({ length: count }, (_, at) => ({ id: `${theatre}${at}`, day: at })), blockades: [] });
  const seas = seasTogether([of("a", 40), of("b", 40)]);
  assert.equal(seas.battles.length, 40);
  assert.deepEqual(seas.battles.slice(0, 4).map((battle) => battle.id), ["a0", "b0", "a1", "b1"]);
  assert.equal(seasTogether([null, null]), null);
});

// A strike waiting on named units was cut, in each theatre's run, to that theatre's units, and the merge kept the first
// theatre's leftovers: one on a unit of another theatre, due past the turn, was lost. And every theatre told every
// strike, so the log had one line of it per theatre, each with that theatre's count.
test("strikes waiting through theatres: one due past the turn on another theatre's unit waits on, one due in it lands once, each told once", async () => {
  const kit = setup();
  const of = (owner) => kit.forces.formations.filter((formation) => formation.owner === owner).map((formation) => formation.id);
  const [carpathian] = of("Carpathia");
  const [dalmatian] = of("Dalmatia");
  kit.forces = {
    ...kit.forces,
    strikes: [
      { ref: "Late", hits: "armies", power: 20, units: [carpathian], day: DAYS + 10 },
      { ref: "Soon", hits: "armies", power: 30, units: [dalmatian], day: 2 },
      { ref: "Wide", hits: "armies", power: 5, at: kit.place(0, 5), km: 500, day: 1 },
      { ref: "Nowhere", hits: "armies", power: 5, place: "region: Atlantis", day: 1 },
    ],
  };
  const { out, one } = await againstOne(kit);
  assert.equal(out.theatres.length, 3, "fought in theatres");
  const merged = out.result;
  const whole = one.result();
  assert.deepEqual(merged.forces.strikes?.map((entry) => [entry.ref, entry.day, entry.units]), [["Late", 10, [carpathian]]], "the late one waits, its days counted once");
  assert.deepEqual(merged.forces.strikes, whole.forces.strikes);
  const told = (result) => result.log.filter((entry) => entry.k === "strike" || entry.k === "strike refused");
  assert.equal(told(merged).filter((entry) => entry.ref === "Soon").length, 1, "the one due in the turn lands once");
  assert.equal(told(merged).find((entry) => entry.ref === "Soon").armies, 1);
  assert.ok(told(whole).find((entry) => entry.ref === "Wide").armies > 1, "the wide one hit more than one theatre's");
  assert.deepEqual(canon(told(merged)), canon(told(whole)), "each told once, with the whole count");
  assert.deepEqual(canon(merged.losses), canon(whole.losses));
});

test("strikesToldOnce: the n-th strike line of a day in every theatre is one line, counts together", async () => {
  const { strikesToldOnce } = await import("./theatres.js");
  const log = [
    { k: "strike", day: 0, ref: "a", armies: 1, fleets: 0 },
    { k: "strike", day: 0, ref: "b", armies: 0, fleets: 0 },
    { k: "moved", day: 0 },
    { k: "strike", day: 0, ref: "a", armies: 2, fleets: 1 },
    { k: "strike", day: 0, ref: "b", armies: 0, fleets: 3 },
  ];
  assert.deepEqual(strikesToldOnce(log, 2), [
    { k: "strike", day: 0, ref: "a", armies: 3, fleets: 1 },
    { k: "strike", day: 0, ref: "b", armies: 0, fleets: 3 },
    { k: "moved", day: 0 },
  ]);
  assert.equal(strikesToldOnce(log, 1), log);
});

test("a funded foreign plant keeps its builder and recipient in the same run", () => {
  const input = inputOf(setup());
  const industry = [{ owner: "Aland", access: { hosts: ["Carpathia"] }, state: { builds: [{ host: "Carpathia" }] } }];
  assert.ok(planTheatres(input, { least: 1 }));
  assert.equal(planTheatres({ ...input, industry }, { least: 1 }), null);
  assert.ok(planTheatres({ ...input, industry: [{ ...industry[0], access: {} }] }, { least: 1 }));
});
