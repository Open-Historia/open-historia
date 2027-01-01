/*! Open Historia — player-visible intelligence for the chief advisor. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  ADVISOR_INTELLIGENCE_MAX_CHARS, buildAdvisorIntelligenceContext as brief,
} from "./advisorIntelligenceContext.js";

const game = { country: "Russia" };
const network = { id: "our-1", owner: "Russia", target: "Kazakhstan", status: "active" };
const caseFile = { id: "case-1", owner: "France", target: "Russia", status: "discovered" };
const plan = { kind: "recruit", instructions: "PRIVATE instructions" };
const traffic = {
  reportId: "PRIVATE id", planted: true, politicalAssessment: { cipher: "PRIVATE assessment" },
  exchanges: [
    { counterpart: "PRIVATE side", subject: "PRIVATE topic", messages: [{ cipher: "PRIVATE message" }] },
    { counterpart: "PRIVATE side", messages: [{ text: "PRIVATE legacy text" }] },
    { id: "doc-paper", counterpart: "PRIVATE side", messages: [{ text: "PRIVATE paper" }] },
  ],
};

test("own networks show exact addresses, visible quality, focus, pending orders and concerns, never a hidden turn", () => {
  const agent = {
    ...network, suspected: true, focus: "research", assets: [{ who: "Analyst" }],
    mission: { kind: "recruit", instructions: "Find a translator" },
  };
  const make = row => brief({ game, world: { intelligence: { Russia: 97, Kazakhstan: 73 }, spies: [row] } });
  const result = make(agent);
  assert.equal(result, make({ ...agent, status: "turned", turnedAt: "PRIVATE date", coverStory: "PRIVATE story" }));
  assert.match(result, /Service: Advanced.*Active networks: 1\/3/);
  assert.match(result, /"Kazakhstan" agentId="our-1": Strong, focus=research, sources=1, pending=recruit, source integrity concern/);
  assert.match(result, /Queued for next skip.*Find a translator/);
  assert.doesNotMatch(result, /turned|97|73|PRIVATE/);
});

test("only identified live counterintel cases reach the advisor, with no foreign plans, assets or operation details", () => {
  const foreign = {
    ...caseFile, mission: plan, focus: "military", assets: [{ who: "PRIVATE source" }], coverStory: "PRIVATE cover",
    operations: [{ kind: "recruit", outcome: "success", date: "PRIVATE date" }],
  };
  const world = {
    spies: [
      foreign, { ...foreign, owner: "China", id: "case-2", status: "turned" },
      { ...foreign, owner: "PRIVATE undetected", status: "active" },
      { ...foreign, owner: "PRIVATE another state", target: "Poland" },
      { ...foreign, owner: "PRIVATE unidentified", identified: false, id: "PRIVATE identifying id" },
      { ...foreign, owner: "PRIVATE lost", status: "dead" },
      { ...foreign, owner: "PRIVATE old", status: "exposed" },
    ],
    secretPlans: ["PRIVATE plan"], spySeal: "PRIVATE seal", intelligence: { France: 98 },
  };
  const result = brief({ game, world });
  assert.match(result, /Active networks: 0\/3.*Counterintel alerts: 2/);
  assert.match(result, /"France" agentId="case-1" discovered/);
  assert.match(result, /"China" agentId="case-2" turned/);
  assert.doesNotMatch(result, /PRIVATE|military|recruit|success|98/);
});

test("the top-level Intelligence index counts visible reports and traffic without opening or quoting intercepts and other seats", () => {
  const args = {
    game,
    intercepts: { Kazakhstan: traffic, "@seats": { France: { "PRIVATE target": traffic } } },
    world: { reports: [
      { visibleTo: ["France"], interceptedBy: ["Russia"], title: "PRIVATE title", body: "PRIVATE text" },
      { visibleTo: ["France"], interceptedBy: ["China"], body: "PRIVATE foreign" },
      { visibleTo: null, body: "Public document" },
    ] },
  };
  const original = structuredClone(args);
  const result = brief(args);
  assert.match(result, /Current reports: 2\. Intercepted traffic: 2/);
  assert.match(result, /File on "Kazakhstan": 2 exchanges, political assessment on file/);
  assert.doesNotMatch(result, /PRIVATE|France|China|planted|cipher|Public document/);
  assert.deepEqual(args, original);
  assert.equal(result, brief({ ...args, intercepts: { Kazakhstan: { ...traffic, planted: false } } }));
});

test("no snapshot from an unrevealed turn, active event, shared session or unspecified player", () => {
  const args = { game, world: { spies: [network] }, intercepts: { Kazakhstan: traffic } };
  for (const extra of [
    { unseen: new Set(["event"]) }, { unseen: ["event"] }, { world: { ...args.world, activeInteractive: {} } },
    { multiplayer: true }, { game: { ...game, humanCountries: ["Russia", "France"] } }, { game: {} }, { world: null },
  ]) assert.equal(brief({ ...args, ...extra }), "");
  assert.equal(brief(), "");
});

test("ownerless legacy agents are never reassigned to a new actor", () => {
  const world = { spies: [{ ...network, owner: "" }] };
  assert.match(brief({ game, world }), /our-1/);
  assert.doesNotMatch(brief({ game: { ...game, playerControl: {} }, world }), /our-1|Kazakhstan/);
});

test("reports respect the Operations tab's outcome wording and latest eight records across all networks", () => {
  const rows = Array.from({ length: 10 }, (_, round) => ({
    ...network, id: "old-" + round, status: "recalled", target: "Place" + round,
    operations: [{ kind: "operation", round, date: "day-" + round, outcome: "foiled", identified: true }],
  }));
  const result = brief({ game, world: { spies: rows }, question: "Place0 Place2" });
  assert.match(result, /Place2.*reported failure/);
  assert.match(result, /Place9/);
  assert.doesNotMatch(result, /Place0|Place1|foiled|identified|old-/);
});

test("localized questions prioritize a dossier within a strict character budget and preserve actionable ids", () => {
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => ["Other " + i, { ...traffic, round: i + 1 }]));
  const spies = [network, { ...network, id: "our-2", target: "Germany" }, { ...network, id: "our-3", target: "Italy" }]
    .map(row => ({ ...row, mission: { kind: "operation", instructions: "x".repeat(9000) } }));
  for (const question of ["Сводка по Казахстану", "哈萨克斯坦的情报"]) {
    const result = brief({ game, question, world: { spies: [...spies, caseFile] }, intercepts: { ...many, Kazakhstan: traffic } });
    assert.ok(result.length <= ADVISOR_INTELLIGENCE_MAX_CHARS && result.length <= 2200);
    assert.match(result, /File on "Kazakhstan"/);
    for (const spy of [...spies, caseFile]) assert.ok(result.includes('agentId="' + spy.id + '"'));
    assert.doesNotMatch(result, /PRIVATE/);
  }
  const overloaded = brief({ game, world: { spies: spies.concat(Array.from({ length: 50 }, (_, i) => ({ ...caseFile, id: "case-" + i }))) } });
  assert.ok(overloaded.length <= 2200);
});
