import assert from "node:assert/strict";
import test from "node:test";

import { createPoliticalWorldV2Checkpoint } from "./checkpoint.js";
import { acceptedPoliticalWorldV2ActorTargets, deriveNextPoliticalWorldV2Task, summarizePoliticalWorldV2Worklist } from "./simpleWorklist.js";

const inputs = { polities: ["A", "B", "C"] };
const completeActor = (polityKey) => ({
  polityKey,
  politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
  government: { form: "Parliamentary republic", ideology: "Pragmatic constitutional government", rulingPartyIds: ["gov"] },
  parties: [{ id: "gov", name: "Government Party", support: { percent: 55 }, ideology: "Pragmatic", publicPriorities: ["Maintain stability"], politicalResponse: { issues: { reform: { position: -30, sensitivity: 60, strainResponse: 10 } } } }],
  traits: { pragmatism: 60 },
  goals: ["Maintain national security"],
  fears: ["Strategic isolation"],
  ambitions: ["Improve regional influence"],
  domesticPressures: ["Budget constraints"],
  perceptions: { Neighbor: { threat: 25 } },
});
const base = (actorPolities = ["A", "B", "C"]) => createPoliticalWorldV2Checkpoint({
  scenarioId: "s",
  scenarioDate: "2014-03-22",
  stagedWorld: {
    institutions: { schemaVersion: 1, byId: {} },
    powerStatus: { byPolity: {} },
    politicalActors: { schemaVersion: 1, byPolity: Object.fromEntries(actorPolities.map((key) => [key, completeActor(key)])) },
  },
});

test("worklist does not grow when derived repeatedly from unchanged canon", () => {
  const checkpoint = base();
  const one = summarizePoliticalWorldV2Worklist({ checkpoint, inputs });
  const two = summarizePoliticalWorldV2Worklist({ checkpoint, inputs });
  assert.deepEqual(two, one);
});

test("201 of 202 actors would produce only the single missing actor task", () => {
  const polities = Array.from({ length: 202 }, (_, index) => `P${index + 1}`);
  const checkpoint = base(polities.slice(0, 201));
  checkpoint.coverage["political-actor"] = polities.slice(0, 201);
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs: { polities } });
  assert.equal(task.type, "political-actor");
  assert.deepEqual(task.targets, ["P202"]);
});


test("202 unresolved governing alignments use the proven 48-polity compact batch instead of nine undersized calls", () => {
  const polities = Array.from({ length: 202 }, (_, index) => `P${index + 1}`);
  const checkpoint = base(polities);
  checkpoint.coverage["political-actor"] = [...polities];
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs: { polities } });
  assert.equal(task.type, "governing-alignment");
  assert.equal(task.targets.length, 48);
  assert.deepEqual(task.targets, polities.slice(0, 48));
  const summary = summarizePoliticalWorldV2Worklist({ checkpoint, inputs: { polities } });
  assert.equal(summary.pending, 5);
});

test("after actors and alignment, reference-covered institutions cost no membership task", () => {
  const checkpoint = base();
  checkpoint.coverage["political-actor"] = ["A", "B", "C"];
  checkpoint.coverage["governing-alignment"] = ["A", "B", "C"];
  checkpoint.stages.institutionDiscovery = "complete";
  checkpoint.stagedWorld.institutions.byId.pact = { id: "pact", name: "Pact", foundedDate: "2000-01-01", members: {} };
  checkpoint.bootstrap = { referenceCoveredInstitutionIds: ["pact"] };
  checkpoint.membership.resolvedInstitutionIds = ["pact"];
  let task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "institution-governance", "reference-covered membership still requires the one global governance pass");
  checkpoint.stages.institutionGovernance = "complete";
  task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "agreement-resolution");
});

test("one uncovered institution creates exactly one institution-centric membership task", () => {
  const checkpoint = base();
  checkpoint.coverage["political-actor"] = ["A", "B", "C"];
  checkpoint.coverage["governing-alignment"] = ["A", "B", "C"];
  checkpoint.stages.institutionDiscovery = "complete";
  checkpoint.stagedWorld.institutions.byId.pact = { id: "pact", name: "Pact", foundedDate: "2000-01-01", members: {} };
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "institution-membership-resolution");
  assert.deepEqual(task.targets, ["pact"]);
});

test("smaller institutions share a membership call; a global body and a retry go alone", () => {
  const checkpoint = base();
  checkpoint.coverage["political-actor"] = ["A", "B", "C"];
  checkpoint.coverage["governing-alignment"] = ["A", "B", "C"];
  checkpoint.stages.institutionDiscovery = "complete";
  checkpoint.stagedWorld.institutions.byId.aa = { id: "aa", name: "World Body", kind: "international_organization", foundedDate: "1945-10-24", members: {} };
  const regional = Array.from({ length: 8 }, (_, index) => `r${index + 1}`);
  for (const id of regional) checkpoint.stagedWorld.institutions.byId[id] = { id, name: `Pact ${id}`, kind: "regional_bloc", foundedDate: "2000-01-01", members: {} };

  let task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.deepEqual(task.targets, ["aa"]);
  assert.deepEqual(task.payload, { institutionId: "aa" });
  // 1 global body + 8 regional in batches of 6.
  assert.equal(summarizePoliticalWorldV2Worklist({ checkpoint, inputs }).total, 3);

  checkpoint.membership.resolvedInstitutionIds = ["aa"];
  task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.deepEqual(task.targets, regional.slice(0, 6));
  assert.deepEqual(task.payload, { institutionIds: regional.slice(0, 6) });

  checkpoint.attempts["institution-membership-resolution:r1"] = 1;
  task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.deepEqual(task.targets, ["r1"], "an institution dropped from a batch is retried on its own");
});

test("exhausted actor targets are deferred instead of blocking later polities", () => {
  const checkpoint = base();
  checkpoint.attempts = {
    "political-actor:A": 3,
    "political-actor:B": 3,
  };
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "political-actor");
  assert.deepEqual(task.targets, ["C"]);
  const summary = summarizePoliticalWorldV2Worklist({ checkpoint, inputs });
  assert.equal(summary.failed, 2);
  assert.deepEqual(summary.deferred, [
    { kind: "political-actor", target: "A" },
    { kind: "political-actor", target: "B" },
  ]);
});

test("actor retries use the full 12-polity first pass and a bounded 6-polity retry batch", () => {
  const polities = Array.from({ length: 18 }, (_, index) => `P${index + 1}`);
  const checkpoint = base();
  let task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs: { polities } });
  assert.equal(task.targets.length, 12);

  for (const polity of polities.slice(0, 6)) checkpoint.attempts[`political-actor:${polity}`] = 1;
  task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs: { polities } });
  assert.deepEqual(task.targets, polities.slice(0, 6));

  for (const polity of polities.slice(0, 6)) checkpoint.attempts[`political-actor:${polity}`] = 2;
  task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs: { polities } });
  assert.deepEqual(task.targets, polities.slice(6, 18));
});

test("a staged actor is not accepted merely because a patch applied when native completeness still says it is shallow", () => {
  const checkpoint = base(["A"]);
  checkpoint.stagedWorld.politicalActors.byPolity.A = {
    polityKey: "A",
    politicalSystem: { type: "unspecified", representation: "none" },
    government: { rulingPartyIds: [], coalitionPartyIds: [] },
    parties: [],
    powerBlocs: [],
    goals: ["Preserve stability"],
  };
  assert.deepEqual(acceptedPoliticalWorldV2ActorTargets({ checkpoint, inputs: { ...inputs, polities: ["A"], scenarioDate: "2014-03-22" }, targets: ["A"] }), []);

  checkpoint.stagedWorld.politicalActors.byPolity.A = completeActor("A");
  assert.deepEqual(acceptedPoliticalWorldV2ActorTargets({ checkpoint, inputs: { ...inputs, polities: ["A"], scenarioDate: "2014-03-22" }, targets: ["A"] }), ["A"]);
});

test("when every unresolved actor is exhausted the scheduler preserves failures and advances independent work", () => {
  const checkpoint = base();
  checkpoint.attempts = {
    "political-actor:A": 3,
    "political-actor:B": 3,
    "political-actor:C": 3,
  };
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "institution-discovery");
  const summary = summarizePoliticalWorldV2Worklist({ checkpoint, inputs });
  assert.equal(summary.pending, 1);
  assert.equal(summary.failed, 3);
  assert.equal(summary.deferred.length, 3);
});

test("deferred actor gaps do not head-of-line block alignment for actor-ready polities", () => {
  const checkpoint = base();
  checkpoint.coverage["political-actor"] = ["A", "B"];
  delete checkpoint.stagedWorld.politicalActors.byPolity.C;
  checkpoint.attempts["political-actor:C"] = 2;
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "governing-alignment");
  assert.deepEqual(task.targets, ["A", "B"]);
});

test("once ready-polity alignment is done, a deferred actor does not block independent institution work", () => {
  const checkpoint = base();
  checkpoint.coverage["political-actor"] = ["A", "B"];
  checkpoint.coverage["governing-alignment"] = ["A", "B"];
  delete checkpoint.stagedWorld.politicalActors.byPolity.C;
  checkpoint.attempts["political-actor:C"] = 2;
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "institution-discovery");
});


test("an exhausted institution-discovery gate does not run dependent institution stages but allows independent power work", () => {
  const checkpoint = base();
  checkpoint.coverage["political-actor"] = ["A", "B", "C"];
  checkpoint.coverage["governing-alignment"] = ["A", "B", "C"];
  checkpoint.attempts["institution-discovery:global"] = 2;
  checkpoint.stagedWorld.powerStatus.byPolity = {};
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "power-evidence");
  assert.deepEqual(task.targets, ["A", "B", "C"]);
});

test("null fallback power scores remain actionable instead of counting as completed evidence", () => {
  const checkpoint = base();
  checkpoint.coverage["political-actor"] = ["A", "B", "C"];
  checkpoint.coverage["governing-alignment"] = ["A", "B", "C"];
  checkpoint.stages.institutionDiscovery = "complete";
  checkpoint.stages.institutionGovernance = "complete";
  checkpoint.stages.agreements = "complete";
  checkpoint.stagedWorld.powerStatus.byPolity = {
    A: { tier: "minor-power", score: null, baselineScore: null, basis: "native-fallback" },
    B: { tier: "regional-power", score: 58, baselineScore: 58, basis: "generated-relative-baseline" },
    C: { tier: "minor-power", score: null, baselineScore: null, basis: "native-fallback" },
  };
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "power-evidence");
  assert.deepEqual(task.targets, ["A", "C"]);
});


// An actor missing only party support goes to the generator's separate fast
// call; a task mixing it with a new actor made two calls against a one-call
// ceiling and failed every time.
const landscapeOnlyActor = (polityKey) => ({
  ...completeActor(polityKey),
  parties: [{ id: "gov", name: "Government Party", ideology: "Pragmatic", publicPriorities: ["Maintain stability"], politicalResponse: { issues: { reform: { position: -30, sensitivity: 60, strainResponse: 10 } } } }],
});

test("actors missing only their landscape never share a task with other actors", () => {
  const checkpoint = base(["A", "C"]);
  checkpoint.stagedWorld.politicalActors.byPolity.A = landscapeOnlyActor("A");
  delete checkpoint.stagedWorld.politicalActors.byPolity.C;
  checkpoint.stagedWorld.politicalActors.byPolity.B = completeActor("B");
  checkpoint.coverage["political-actor"] = ["B"];
  let task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "political-actor");
  assert.deepEqual(task.targets, ["A"]);

  checkpoint.attempts["political-actor:A"] = 2;
  task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.deepEqual(task.targets, ["C"]);

  delete checkpoint.attempts["political-actor:A"];
  const summary = summarizePoliticalWorldV2Worklist({ checkpoint, inputs });
  assert.equal(summary.total, 2, "one landscape call and one generation call");
});

test("landscape-only actors take the fast call's 48-polity batch", () => {
  const polities = Array.from({ length: 60 }, (_, index) => `P${index + 1}`);
  const checkpoint = base([]);
  checkpoint.stagedWorld.politicalActors.byPolity = Object.fromEntries(polities.map((polity) => [polity, landscapeOnlyActor(polity)]));
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs: { polities } });
  assert.deepEqual(task.targets, polities.slice(0, 48));
});

test("a verification task carries the sentinel's challenged paths, not only its one-line issue", () => {
  const checkpoint = base();
  checkpoint.historicalVerificationRequired = true;
  checkpoint.coverage["political-actor"] = ["A", "B", "C"];
  checkpoint.coverage["governing-alignment"] = ["A", "B", "C"];
  checkpoint.stages.institutionDiscovery = "complete";
  checkpoint.stages.institutionGovernance = "complete";
  checkpoint.stages.agreements = "complete";
  checkpoint.stagedWorld.powerStatus.byPolity = Object.fromEntries(["A", "B", "C"].map((polity) => [polity, { tier: "minor-power", score: 30, baselineScore: 30, basis: "generated-relative-baseline" }]));
  checkpoint.verification.challenges.B = {
    issue: "The head of government changed before the scenario date.",
    challengedFacts: [{ id: "F2", path: "government.headOfGovernment", display: "Leader Old" }],
    temporalCorrectionEstablished: true,
  };
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "historical-verification");
  assert.deepEqual(task.targets, ["B"]);
  assert.equal(task.payload.reviewContextByPolity.B, [
    "The head of government changed before the scenario date.",
    "CHALLENGED GENERATED TEMPORAL PATHS:",
    "- government.headOfGovernment = Leader Old",
  ].join("\n"));
  assert.deepEqual(task.payload.correctionRequiredPolities, ["B"]);
});

test("the call estimate covers every stage still to run, not only the current one", () => {
  const polities = Array.from({ length: 30 }, (_, index) => `P${index + 1}`);
  const checkpoint = base([]);
  checkpoint.historicalVerificationRequired = true;
  checkpoint.stagedWorld.institutions.byId.pact = { id: "pact", name: "Pact", foundedDate: "2000-01-01", members: {} };
  const summary = summarizePoliticalWorldV2Worklist({ checkpoint, inputs: { polities } });
  // actors 3 (12 a call) + alignment 1 (48) + discovery 1 + one known
  // institution's membership 1 + governance 1 + agreements 1 + power 2 (24)
  // + sentinel 3 (12).
  assert.equal(summary.pending, 3, "the work queue still counts only the actor stage");
  assert.equal(summary.estimatedCallsRemaining, 13);
});

test("the call estimate is zero for a finished world and skips stages behind an exhausted gate", () => {
  const checkpoint = base();
  checkpoint.coverage["political-actor"] = ["A", "B", "C"];
  checkpoint.coverage["governing-alignment"] = ["A", "B", "C"];
  checkpoint.stagedWorld.powerStatus.byPolity = Object.fromEntries(["A", "B", "C"].map((polity) => [polity, { tier: "minor-power", score: 30, baselineScore: 30, basis: "generated-relative-baseline" }]));
  checkpoint.attempts["institution-discovery:global"] = 2;
  assert.equal(summarizePoliticalWorldV2Worklist({ checkpoint, inputs }).estimatedCallsRemaining, 0);
  delete checkpoint.attempts["institution-discovery:global"];
  checkpoint.stages.institutionDiscovery = "complete";
  checkpoint.stages.institutionGovernance = "complete";
  checkpoint.stages.agreements = "complete";
  assert.equal(summarizePoliticalWorldV2Worklist({ checkpoint, inputs }).estimatedCallsRemaining, 0);
});

test("stale 202/202 coverage reopens an Other-heavy generated electoral roster", () => {
  const checkpoint = base();
  checkpoint.coverage["political-actor"] = ["A", "B", "C"];
  checkpoint.stagedWorld.politicalActors.byPolity.B = {
    ...completeActor("B"),
    parties: [
      { id: "gov", name: "Government Party", support: { percent: 50, basis: "generated-estimate" }, ideology: "Pragmatic", publicPriorities: ["Maintain stability"], politicalResponse: { issues: { reform: { position: -30, sensitivity: 60, strainResponse: 10 } } } },
      { id: "opp", name: "Opposition Party", support: { percent: 15, basis: "generated-estimate" }, ideology: "Conservative", publicPriorities: ["Oppose government"], politicalResponse: { issues: { reform: { position: 45, sensitivity: 60, strainResponse: 10 } } } },
    ],
  };
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "political-actor");
  assert.deepEqual(task.targets, ["B"]);
});

test("stale 202/202 actor coverage reopens a behaviorally shallow STANDARD actor", () => {
  const checkpoint = base();
  checkpoint.coverage["political-actor"] = ["A", "B", "C"];
  checkpoint.stagedWorld.politicalActors.byPolity.B = {
    polityKey: "B",
    politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
    government: { form: "Parliamentary republic", rulingPartyIds: ["gov"] },
    parties: [{ id: "gov", name: "Government Party", support: { percent: 55 } }],
  };
  const task = deriveNextPoliticalWorldV2Task({ checkpoint, inputs });
  assert.equal(task.type, "political-actor");
  assert.deepEqual(task.targets, ["B"]);
});

test("PW-G2 the V2 staging gate applies uniform Full rather than accepting Standard coverage",()=>{
  const checkpoint=base(["A"]);
  const actor=checkpoint.stagedWorld.politicalActors.byPolity.A;
  const full={polities:["A"],scenarioDate:"2014-03-22",relevanceByPolity:{A:{depth:"full"}}};
  const rich={...full,relevanceByPolity:{A:{depth:"rich"}}};
  const accept=inputs=>acceptedPoliticalWorldV2ActorTargets({checkpoint,inputs,targets:["A"]});
  assert.deepEqual(accept({...full,relevanceByPolity:{A:{depth:"standard"}}}),["A"]);
  assert.deepEqual(accept(rich),[]);
  assert.deepEqual(accept(full),[]);
  actor.parties[0].publicDescription="A governing reform party";
  assert.deepEqual(accept(rich),["A"]);
  assert.deepEqual(accept(full),[]);
  actor.parties[0].publicForeignPolicy=["Maintain treaty commitments"];
  assert.deepEqual(accept(full),["A"]);
});

test("PW-G4 workload packing keeps Full requests small and preserves the exact call estimate",()=>{
  const polities=Array.from({length:10},(_,i)=>"F"+i);
  const checkpoint=base([]);
  const inputs={polities,scenarioDate:"2014-03-22",relevanceByPolity:Object.fromEntries(polities.map(key=>[key,{depth:"full"}]))};
  const task=deriveNextPoliticalWorldV2Task({checkpoint,inputs});
  assert.deepEqual(task.targets,polities.slice(0,2));
  assert.equal(summarizePoliticalWorldV2Worklist({checkpoint,inputs}).pending,5);
  checkpoint.attempts["political-actor:F0"]=1;
  assert.deepEqual(deriveNextPoliticalWorldV2Task({checkpoint,inputs}).targets,["F0"]);
  assert.equal(summarizePoliticalWorldV2Worklist({checkpoint,inputs}).pending,6);
  checkpoint.stagedWorld.politicalActors.byPolity.F0={polityKey:"F0",goals:["x".repeat(90000)]};
  assert.deepEqual(deriveNextPoliticalWorldV2Task({checkpoint,inputs}).targets,["F0"]);
});

test("PW-G4 large existing Standard actor context also reduces batch size without splitting its roster",()=>{
  const polities=["A","B","C","D"];
  const checkpoint=base([]);
  for(const key of polities)checkpoint.stagedWorld.politicalActors.byPolity[key]={polityKey:key,goals:["x".repeat(20000)]};
  const inputs={polities,scenarioDate:"2014-03-22"};
  assert.deepEqual(deriveNextPoliticalWorldV2Task({checkpoint,inputs}).targets,["A","B"]);
  assert.equal(summarizePoliticalWorldV2Worklist({checkpoint,inputs}).pending,2);
});

test("historical worklist isolates large candidates and counts verification batches consistently",()=>{
  const checkpoint=base();
  checkpoint.historicalVerificationRequired=true;
  checkpoint.coverage["political-actor"]=[...inputs.polities];
  checkpoint.coverage["governing-alignment"]=[...inputs.polities];
  for(const key of ["institutionDiscovery","institutionGovernance","agreements"])checkpoint.stages[key]="complete";
  checkpoint.stagedWorld.powerStatus.byPolity=Object.fromEntries(inputs.polities.map(key=>[key,{score:50}]));
  checkpoint.stagedWorld.politicalActors.byPolity.A.goals=["x".repeat(90000)];
  const task=deriveNextPoliticalWorldV2Task({checkpoint,inputs});
  assert.equal(task.type,"temporal-sentinel");
  assert.deepEqual(task.targets,["A"]);
  const summary=summarizePoliticalWorldV2Worklist({checkpoint,inputs});
  assert.equal(summary.pending,2);
  assert.equal(summary.estimatedCallsRemaining,2);
});

test("Facts V3 remaining-call estimates account for completed multi-call actors", async () => {
  const { FACT_ACTOR_CONTRACT } = await import("../politicalWorldV3/factActorTask.js");
  const checkpoint = base(["A"]);
  checkpoint.actorGenerationContract = FACT_ACTOR_CONTRACT;
  checkpoint.coverage["political-actor"] = ["A"];
  checkpoint.coverage["governing-alignment"] = ["A"];
  const initial = summarizePoliticalWorldV2Worklist({checkpoint,inputs});
  checkpoint.modelCallMetrics = Array.from({length:5},(_,i)=>({call:i+1,type:"political-actor",targets:["A"]}));
  checkpoint.modelCallMetrics.push({call:6,type:"political-actor",targets:["B"]});
  const revised = summarizePoliticalWorldV2Worklist({checkpoint,inputs});
  assert.equal(revised.pending,initial.pending);
  assert.equal(revised.estimatedCallsRemaining-initial.estimatedCallsRemaining,7);
});
