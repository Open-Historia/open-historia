/*! Open Historia — territorial losses in peace talks: tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { TERRITORY_AS_HELD, TERRITORY_RESTORED, termsWorth, wouldAccept, peaceSession, previousSettlement } from "../../runtime/peaceTerms.js";
import { buildWarStatsBlock, describePeaceTalk, describeWarStats, peaceContext } from "./warStatsPrompt.js";

const front = { territory: TERRITORY_AS_HELD };
const restored = { territory: TERRITORY_RESTORED };
const puppet = { subject: "B", overlord: "A", kind: "satellite" };
const war = { id: "ab", sideA: ["A"], sideB: ["B"], status: "active" };

const scenario = (lost, terms = front) => ({
  customRegions: true,
  wars: [war],
  regionOwnershipOverrides: { a: "A", ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => ["b" + i, i < lost ? "A" : "B"])) },
  regionSovereigntyOverrides: Object.fromEntries(Array.from({ length: lost }, (_, i) => ["b" + i, "B"])),
  warWeariness: [{ country: "B", value: 30 }],
  peaceOffers: [{ id: "offer", warId: war.id, from: "A", to: "B", terms, status: "open" }],
});
const talk = (world, form = "line") => describePeaceTalk({ world, player: "A", speaker: "B", form });

test("at equal weariness, losing most of the home regions changes the advice on peace as held", () => {
  assert.match(talk(scenario(1)), /serve B worse/);
  const world = scenario(8);
  const before = structuredClone(world);
  assert.match(talk(world), /80% by count.*serve B better/);
  assert.match(describeWarStats(world, "B").join("\n"), /old borders or as the ground now lies would both/);
  assert.doesNotMatch(describeWarStats(world, "A").join("\n"), /Enemy control of home regions/);
  assert.deepEqual(world, before);
});

test("short supplies increase pressure on a losing government, without reversing a winner's outlook", () => {
  const world = scenario(3);
  assert.match(talk(world), /serve B worse/);
  world.warResources = [{ country: "B", value: 5 }];
  assert.match(talk(world), /serve B better/);
  assert.equal(wouldAccept({ terms: front, country: "A", standing: 0.6, weariness: 25, shortage: 1 }), false);
  assert.equal(wouldAccept({ terms: front, country: "B", standing: -0.2, weariness: 70 }), true);
});

test("private and group talks can suggest milder terms without conceding independence or submitting a decision", () => {
  const world = scenario(4, { ...restored, puppet });
  for (const form of ["line", "field"]) {
    const advice = talk(world, form);
    assert.match(advice, /serve B worse/);
    assert.match(advice, /counteroffer with the old borders/);
    assert.match(advice, /the decision is still its own/);
    assert.match(advice, form === "line" ? /PEACE:counter/ : /peaceAnswers/);
  }
  assert.equal(world.peaceOffers[0].status, "open");
  assert.match(talk(scenario(6, { ...front, puppet })), /counteroffer with each side keeping/);
});

test("losing the final region does not erase the cost of further concessions", () => {
  for (const extra of [{ puppet }, { annexed: { country: "B", by: "A" } }, { reparations: { payer: "B", receiver: "A", share: 0.02, years: 5 } }]) {
    const terms = { ...front, ...extra };
    assert.equal(termsWorth(terms, "B", -1), -1);
    assert.equal(wouldAccept({ terms, country: "B", standing: -1, weariness: 50 }), false);
  }
});

test("sparse stock overrides without a map show known losses without guessing a percentage", () => {
  const world = { ...scenario(0), regionOwnershipOverrides: { "BBB.1_1": "A" }, regionSovereigntyOverrides: { "BBB.1_1": "B" } };
  const lines = describeWarStats(world, "B").join("\n");
  assert.match(lines, /enemy holds 1 of its own/);
  assert.doesNotMatch(lines, /reckoning|% by count/);
  assert.match(talk(world), /extent of occupation is uncertain/);
  const catalog = Array.from({ length: 100 }, (_, i) => ({ id: "BBB." + (i + 1) + "_1", country: "B" }));
  const context = peaceContext(world, { catalog });
  assert.equal(context.read("ab", "B").lost, 0.01);
  assert.match(describeWarStats(world, "B", { context }).join("\n"), / 1% by count/);
  assert.equal(Object.keys(world.regionOwnershipOverrides).length, 1);
});

test("split regions use their map owner, keeping explicit vacant land out of the denominator", () => {
  const world = { wars: [war], forces: { shares: { b: { A: 0.5, B: 0.5 } }, bases: { b: "B" } } };
  const catalog = [{ id: "b", country: "C", bakedOwner: "B" }, { id: "c", country: "B", bakedOwner: "" }, { id: "d", country: "B" }];
  const context = peaceContext(world, { catalog });
  assert.equal(context.read("ab", "B").lost, 0.25);
  assert.match(describeWarStats(world, "B", { context }).join("\n"), /enemy holds 0.5 of its own[\s\S]*25% by count/);
  assert.equal(world.regionOwnershipOverrides, undefined);
});

test("the same home territory is counted independently of who occupies it in another war", () => {
  const world = scenario(7);
  world.wars.push({ id: "cb", sideA: ["C"], sideB: ["B"] });
  for (const id of ["b4", "b5", "b6"]) world.regionOwnershipOverrides[id] = "C";
  const { read } = peaceContext(world);
  assert.equal(read("ab", "B").lost, 0.4);
  assert.equal(read("cb", "B").lost, 0.3);
  assert.equal(read("ab", "A").taken, 0.4);
});

test("a long war report keeps the speaker's own losses, weariness and supplies within the chat budget", () => {
  const world = scenario(5);
  world.wars = [{ ...war, title: "Long war name ".repeat(200) }, { id: "cb", sideA: ["C"], sideB: ["B"] }];
  world.warResources = [{ country: "B", value: 20 }];
  const block = buildWarStatsBlock({ world, countries: ["B"], max: 1800 });
  assert.ok(block.length <= 1800);
  assert.match(block, /against A.*weariness 30/);
  assert.match(block, /50% by count/);
  assert.match(block, /Supplies.*20 of 100/);
  assert.equal(block.match(/reckoning/g)?.length, 1);
  assert.equal(buildWarStatsBlock({ world, countries: ["B"], max: 20 }), "");
});

test("late answers cannot accept revised terms or a second war", () => {
  const world = scenario(3);
  const a = peaceSession(world, "B", "A");
  assert.ok(a);
  assert.equal(peaceSession({ ...world, round: 5 }, "B", "A"), a);
  assert.equal(peaceSession({ ...world, wars: [] }, "B", "A"), "");
  assert.notEqual(peaceSession(world, "A", "B"), a);
  for (const change of [{ id: "another" }, { terms: restored }, { status: "declined" }]) {
    const after = { ...world, peaceOffers: [{ ...world.peaceOffers[0], ...change }] };
    assert.notEqual(peaceSession(after, "B", "A"), a);
  }
  world.wars[0] = { ...war, id: "second" };
  assert.equal(peaceSession(world, "B", "A"), "");
  world.peaceOffers[0].warId = "second";
  assert.notEqual(peaceSession(world, "B", "A"), a);
});

test("negotiations distinguish a prior settlement and retain coalition losses for this war alone", () => {
  const world = scenario(7, restored);
  world.peaceTreaties = [{ id: "t", warId: "first", date: "2016-09-30", from: "B", to: "A", terms: front }];
  world.forcesWarLog = { first: { lost: [7, 9] },
    ab: { lost: [800, 3600], strength: [["2016-10-12", 86, 20, 98, 68]] } };
  world.peaceOffers.unshift({ id: "last", warId: "ab", from: "B", to: "A", terms: front, status: "declined" });
  assert.equal(previousSettlement(world, war, "B", "A").warId, "first");
  const offer = talk(world);
  assert.match(offer, /concerns this war only/);
  assert.match(offer, /declined\) by A/);
  assert.match(offer, /figure and duration/);
  assert.doesNotMatch(offer, /declined\) by B/);
  const status = describeWarStats(world, "B").join("\n");
  assert.match(status, /its side 3600, opposing side 800/);
  assert.match(status, /outnumbered/);
  assert.doesNotMatch(status, /its side 9,/);
  world.peaceTreaties[0].from = "C";
  assert.equal(previousSettlement(world, war, "A", "B"), null);
});

test("the treaty desk shows what each coalition has taken of the other's own land", () => {
  const coalition = { ...war, sideA: ["A", "A2", "A", "Exile"], sideB: ["B", "B2"] };
  const world = {
    wars: [coalition, { id: "cb", sideA: ["C"], sideB: ["B"] }], customRegions: true,
    regionOwnershipOverrides: { a: "B", a2: "A2", b: "A2", b2: "B2", b3: "C", c: "A", d: "A" },
    regionSovereigntyOverrides: { a: "A", b: "B", b3: "B", c: "C", d: "A2" },
    forces: { bases: { b2: "B2" }, shares: { b2: { A: .3, A2: .1, B2: .6 } } },
  };
  const read = peaceContext(world, { catalog: null }).read;
  assert.deepEqual(read("ab", "A", { coalition: true }), { taken: 1.4, total: 3 });
  assert.deepEqual(read("ab", "A2", { coalition: true }), { taken: 1.4, total: 3 });
  assert.deepEqual(read("ab", "B2", { coalition: true }), { taken: 1, total: 3 });
  assert.deepEqual(read("cb", "C", { coalition: true }), { taken: 1, total: 2 });
  assert.deepEqual(read("ab", "C", { coalition: true }), { taken: 0, total: 0 });
  assert.equal(read("ab", "A", { counts: true }).taken, .3);
});
