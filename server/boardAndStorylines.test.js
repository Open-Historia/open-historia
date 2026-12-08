/*! Open Historia — portions (the Board and Storylines working together: world director tests) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Board and Storylines working together (world director side).
//
// The Board reads every Canonical event, so the cleanup can keep routine Board
// progress off the timeline without the Board losing it; and a major event whose
// only consequence is a Board entry passes the consequence check provisionally,
// to be proven by the board pass after the segments. These tests pin the
// director's half of that contract.
import test from "node:test";
import assert from "node:assert/strict";

import {
  boardProvisionalConsequenceIndexes,
  buildWorldInitiativeContext,
  validateWorldEventConsequencePayload,
} from "../src/Game/AI/nativeWorldDirector.js";
import { screenGeneratedWorldEvents } from "../src/Game/AI/nativeWorldIntegrity.js";
import { buildJumpProjectsDirective } from "../src/Game/AI/projectsDirective.js";
import { curateGeneratedEvents, curateGeneratedEventsWithHidden } from "../src/Game/AI/nativeTimelineCurator.js";

const baseImpacts = () => ({
  actionIds: [],
  createdChats: [],
  markerOps: [],
  polityChanges: [],
  regionTransfers: [],
  regionClaims: [],
  unitOps: [],
});

const boardEntry = (overrides = {}) => ({
  id: "kingfisher",
  name: "Operation Kingfisher",
  kind: "operation",
  ownerCode: "",
  summary: "Covert interceptor development.",
  status: "active",
  ...overrides,
});

const payloadWith = (event) => ({
  events: [{ date: "2019-11-01", impacts: baseImpacts(), storylineIds: [], ...event }],
  storylineUpdates: [],
  warUpdates: [],
  relationUpdates: [],
  agreementUpdates: [],
});

// The Board entry an event moves is the one its own board op addresses
// (runtime/projects.js boardEntriesConcernedByEvent): its words used to be
// matched against the entry's name and summary, which a telling in another
// language, or a paraphrase, never matched.
const kingfisherOp = () => ({ projectOps: [{ op: "milestone", projectId: "kingfisher", milestone: { title: "First flight", status: "done" } }] });

const majorBoardEvent = ({ op = true } = {}) => payloadWith({
  importance: "major",
  kind: "military",
  title: "Operation Kingfisher's prototype interceptor flies for the first time",
  description: "The covert interceptor completes its first full flight over the test range.",
  impacts: { ...baseImpacts(), ...(op ? kingfisherOp() : {}) },
});

test("a major event whose only consequence is a Board entry passes provisionally", () => {
  assert.equal(
    validateWorldEventConsequencePayload(majorBoardEvent(), { board: [boardEntry()], strict: true }),
    "",
  );
  assert.deepEqual(
    boardProvisionalConsequenceIndexes(majorBoardEvent(), { board: [boardEntry()] }),
    [0],
    "the pass is provisional: the turn must know which event the board pass has to back",
  );
  // Naming the entry in its words, with no op on it, is no Board consequence.
  assert.match(
    validateWorldEventConsequencePayload(majorBoardEvent({ op: false }), { board: [boardEntry()], strict: true }),
    /no canonical consequence/i,
  );
});

test("without the Board, the same event is rejected exactly as before", () => {
  assert.match(
    validateWorldEventConsequencePayload(majorBoardEvent(), { strict: true }),
    /no canonical consequence/i,
  );
});

test("a closed Board entry earns no provisional pass", () => {
  assert.match(
    validateWorldEventConsequencePayload(majorBoardEvent(), { board: [boardEntry({ status: "complete" })], strict: true }),
    /no canonical consequence/i,
  );
});

// A crisis owes a Storyline, and the skip is told to open one for every
// process that runs on (jumpSegments.js STORYLINE_INSTRUCTION). Which event
// was a crisis used to be read from English words ("standoff", "ultimatum"),
// so the same event in another language passed: now no event is judged by its
// words, and one tied to its storyline has a consequence of its own.
test("a crisis's words decide nothing: a major event on an open Board entry passes provisionally, in any language", () => {
  for (const [title, description] of [
    ["Operation Kingfisher's exposure triggers a standoff over the test range", "Both governments move forces towards the range and neither backs down."],
    ["La révélation de l'opération Kingfisher déclenche une crise autour du champ d'essai", "Les deux gouvernements déplacent des forces vers le champ d'essai et aucun ne recule."],
    ["Утечка об операции «Зимородок» вызывает противостояние у полигона", "Обе стороны стягивают силы к полигону."],
  ]) {
    const impacts = { ...baseImpacts(), ...kingfisherOp() };
    const crisis = payloadWith({ importance: "major", kind: "military", title, description, impacts });
    assert.equal(validateWorldEventConsequencePayload(crisis, { board: [boardEntry()], strict: true }), "", title);
    assert.deepEqual(boardProvisionalConsequenceIndexes(crisis, { board: [boardEntry()] }), [0], title);
    const told = payloadWith({ importance: "major", kind: "military", title, description, impacts, storylineIds: ["storyline-kingfisher"] });
    assert.deepEqual(boardProvisionalConsequenceIndexes(told, { board: [boardEntry()] }), [], `${title}: tied to its storyline`);
    // Without its op, every telling is judged alike: no Board consequence.
    const unmoved = payloadWith({ importance: "major", kind: "military", title, description });
    assert.deepEqual(boardProvisionalConsequenceIndexes(unmoved, { board: [boardEntry()] }), [], `${title}: no op`);
  }
});

test("an event with a consequence of its own is never provisional", () => {
  const withStats = majorBoardEvent();
  withStats.countryStatPatches = [{ eventIndexes: [0] }];
  assert.deepEqual(boardProvisionalConsequenceIndexes(withStats, { board: [boardEntry()] }), []);
});

// --- The screen keeps every event on the timeline that its words alone would have hidden ---

const screenOne = (event, world = {}, game = { country: "Republic of Latvia" }) =>
  screenGeneratedWorldEvents({ events: [{ impacts: baseImpacts(), ...event }], world, game });

// The screen kept "routine administrative" cards off the timeline by English
// words (ROUTINE_ADMINISTRATIVE_CUE_RE), and kept their twins in any other
// language on it. Nothing in an event says "paperwork" in every language: the
// skip is told to write no filler, and the screen keeps what it writes.
test("an administrative card stays on the timeline, as its twin in another language does", () => {
  for (const [title, description] of [
    ["Canada Finalizes Streamlined Agricultural Inspection Standards", "Officials finalize technical inspection standards and a compliance tracking protocol after a committee review."],
    ["Le Canada finalise des normes d'inspection agricole simplifiées", "Les fonctionnaires finalisent des normes techniques d'inspection et un protocole de suivi de conformité après un examen en comité."],
  ]) {
    const screened = screenOne({ id: "event-admin-whole", date: "2019-10-12", importance: "minor", title, description });
    assert.deepEqual(screened.events.map((event) => event.title), [title]);
    assert.deepEqual(screened.hidden, []);
    assert.deepEqual(screened.dropped, []);
  }
});

// No word list reads an event for the war any more (nativeWorldIntegrity.js):
// a patrol was hidden, and a homefront under war conditions rejected, by
// English words only.
const patrolIn = (title, description) => ({ id: `event-patrol-${title.length}`, date: "2019-10-12", importance: "minor", title, description });
test("a patrol is kept as written, in English or not: no word hides it", () => {
  for (const patrol of [
    patrolIn("Operation Kingfisher patrols continue along the northern coast", "Reconnaissance flights maintain a heightened posture with continued surveillance."),
    patrolIn("Les patrouilles de l'opération Kingfisher se poursuivent le long de la côte nord", "Les vols de reconnaissance maintiennent une posture renforcée sous une surveillance continue."),
  ]) {
    const screened = screenOne(patrol);
    assert.deepEqual(screened.events.map((event) => event.id), [patrol.id], patrol.title);
    assert.deepEqual(screened.hidden, []);
  }
});

test("a homefront under war conditions is kept as written, in English or not: the skip is told who lives under them", () => {
  for (const [title, description] of [
    ["Latvia introduces wartime rationing", "The Latvian government imposes wartime rationing and war taxation across the country."],
    ["Latvija ievieš kara laika normēšanu", "Latvijas valdība visā valstī ievieš kara laika normēšanu un kara nodokli."],
  ]) {
    const screened = screenOne({ id: "event-war-economy", date: "2019-10-12", importance: "minor", title, description }, {}, { country: "Latvia" });
    assert.deepEqual(screened.events.map((event) => event.title), [title]);
    assert.deepEqual(screened.dropped, [], "nothing rejects it for its words");
    assert.deepEqual(screened.hidden, []);
  }
});

// --- The curator hides; only duplicates and contradictions are withheld ---

const priorCanal = [{
  id: "p0",
  date: "1930-04-01",
  title: "Ruritania rejects the Bordurian canal proposal",
  description: "The cabinet formally rejects Borduria's proposal for a joint canal authority, citing sovereignty concerns.",
  storylineIds: ["canal-dispute"],
}];

const curatorCandidates = [
  {
    id: "c0",
    date: "1930-04-20",
    title: "Ruritania again rejects the Bordurian canal proposal",
    description: "The cabinet formally rejects Borduria's proposal for a joint canal authority once more, citing the same sovereignty concerns.",
    storylineIds: ["canal-dispute"],
    impacts: {},
  },
  {
    id: "c2",
    date: "1930-04-28",
    title: "New irrigation canal opens in the Zenda valley",
    description: "A 40 km irrigation canal enters service, doubling the irrigated area of the valley.",
    impacts: {},
  },
];

const curatorJudgment = (index, overrides = {}) => ({
  index,
  verdict: "KEEP",
  confidence: 0.9,
  materialStateChange: "x",
  matchedPriorIndexes: [],
  materiallyNewDimensions: ["something"],
  recurrenceMatters: false,
  newTriggerAfterPriorPosture: "",
  worthwhile: true,
  substantive: true,
  personalityTexture: false,
  storyline: "canal",
  qualitativeAdvance: true,
  incrementalProcess: false,
  processFramePresent: false,
  observableOutcomeEvidence: "",
  pureProcessFiller: false,
  reason: "test",
  ...overrides,
});

const curateWith = (firstJudgment) => curateGeneratedEventsWithHidden({
  events: curatorCandidates,
  priorEvents: priorCanal,
  game: { gameDate: "1930-04-28", round: 5 },
  world: {},
  actions: [],
  mode: "jump",
  analyzeBatch: async () => ({
    payload: {
      judgments: [firstJudgment, curatorJudgment(1)],
      recentHistoryMechanical: false,
      storylineSaturation: [],
      underrepresentedDomains: [],
    },
  }),
});

// A word-for-word repeat of the record never reaches the curator: the record's
// own dedupe (runtime/eventDedup.js) takes it out first, and files it.
test("an event the curator calls redundant is Hidden", async () => {
  const { events, hidden } = await curateWith(curatorJudgment(0, {
    verdict: "REDUNDANT",
    confidence: 0.95,
    matchedPriorIndexes: [0],
    materiallyNewDimensions: [],
    worthwhile: false,
    qualitativeAdvance: false,
    incrementalProcess: true,
  }));
  assert.deepEqual(events.map((event) => event.id), ["c2"]);
  assert.deepEqual(hidden.map((row) => [row.event.id, row.route]), [["c0", "EVIDENCED_REDUNDANCY"]]);
});

test("an unsupported reversal is rejected, never Hidden", async () => {
  const { events, hidden } = await curateWith(curatorJudgment(0, {
    verdict: "UNSUPPORTED_REVERSAL",
    confidence: 0.99,
    matchedPriorIndexes: [0],
    newTrigger: false,
  }));
  assert.deepEqual(events.map((event) => event.id), ["c2"]);
  assert.deepEqual(hidden, [], "a contradiction never happened, so the Board must never read it");
});

test("the timeline the curator returns is unchanged by handing on Hidden events", async () => {
  const args = {
    events: curatorCandidates,
    priorEvents: priorCanal,
    game: { gameDate: "1930-04-28", round: 5 },
    world: {},
    actions: [],
    mode: "jump",
    analyzeBatch: async () => ({ payload: { judgments: [], storylineSaturation: [] } }),
  };
  const plain = await curateGeneratedEvents(args);
  const { events } = await curateGeneratedEventsWithHidden(args);
  assert.deepEqual(events.map((event) => event.id), plain.map((event) => event.id));
});

// --- What the jump is told ---------------------------------------------------

const directorText = () => buildWorldInitiativeContext({
  game: { country: "France", gameDate: "1914-09-01", round: 3 },
  events: [],
  chats: [],
  world: { polityOverrides: {}, countryStats: {}, regionOwnershipOverrides: {}, regionClaimants: {}, storylines: [], wars: [], relations: [], agreements: [], units: [], consolidatedHistory: [] },
}, { targetDate: "1914-10-01" }).text;

test("the director tells the jump that a polity's own Project is a Board entry, not a Storyline", () => {
  assert.match(directorText(), /Open a new storyline[^.]*never for an effort on the Projects board/);
});

// The director used to say this too; the board's own block says it once now,
// beside the entries it is about. The engine runs the board: what the skip
// tells is what the engine decided for the period, on its dates.
test("the jump is told to tell what the engine decided, by name, on its date", () => {
  const board = buildJumpProjectsDirective("- \"Bridge at Remagen\" · ours · 40% · done ~1945-04-01 · nothing a month · funding normal · active", {
    forecast: "- 1945-03-07: France · \"Bridge at Remagen\" reaches \"Bridge taken\".",
  });
  assert.match(board, /every line happens on its date, as written/);
  assert.match(board, /names the project exactly/);
  assert.match(board, /reaches "Bridge taken"/);
  assert.doesNotMatch(board, /\[id /);
});

test("fiscal-only major event needs an independently admitted native source ID, not a raw field",()=>{
 const candidate=payloadWith({id:"fiscal-only",importance:"major",title:"Tax receipts",description:"The government records an actual fiscal result.",fiscalEffect:{actionId:"tax",effectiveDate:"2019-11-01",revenueDeltaMinor:"10",ordinaryExpenditureDeltaMinor:"0",cashDeltaMinor:"0",basis:"The government records an actual fiscal result."}});
 assert.match(validateWorldEventConsequencePayload(candidate,{strict:true}),/no canonical consequence/);
 assert.equal(validateWorldEventConsequencePayload(candidate,{strict:true,fiscalConsequenceIds:new Set(["fiscal-only"])}),"");
 assert.match(validateWorldEventConsequencePayload(candidate,{strict:true,fiscalConsequenceIds:new Set(["unrelated"])}),/no canonical consequence/);
});

test("native provisional fiscal source defeats only filler removal, not grounded contradiction or duplicate",async()=>{
 const events=curatorCandidates.map((event,index)=>index?event:{...event,fiscalEffect:{actionId:"",effectiveDate:event.date,revenueDeltaMinor:"10",ordinaryExpenditureDeltaMinor:"0",cashDeltaMinor:"0",basis:event.description}});
 const run=(judgment,admitted)=>curateGeneratedEventsWithHidden({events,priorEvents:priorCanal,game:{gameDate:"1930-04-28",round:5},world:{},actions:[],mode:"jump",
  fiscalConsequenceIds:admitted?new Set(["c0"]):new Set(),analyzeBatch:async()=>({payload:{judgments:[judgment,curatorJudgment(1)],storylineSaturation:[]}})});
 const filler=curatorJudgment(0,{confidence:0.99,pureProcessFiller:true,processFramePresent:true,observableOutcomeEvidence:"",
  materiallyNewDimensions:[],worthwhile:false,qualitativeAdvance:false,incrementalProcess:true});
 assert.deepEqual((await run(filler,false)).events.map(e=>e.id),["c2"]);
 assert.deepEqual((await run(filler,true)).events.map(e=>e.id),["c0","c2"]);
 for(const judgment of [curatorJudgment(0,{verdict:"UNSUPPORTED_REVERSAL",confidence:0.99,matchedPriorIndexes:[0],newTrigger:false}),
 curatorJudgment(0,{verdict:"REDUNDANT",confidence:0.95,matchedPriorIndexes:[0],materiallyNewDimensions:[],worthwhile:false,qualitativeAdvance:false,incrementalProcess:true})]){
  assert.deepEqual((await run(judgment,true)).events.map(e=>e.id),["c2"]);
 }
});
