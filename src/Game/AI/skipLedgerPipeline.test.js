/*! Open Historia — a skip's ledger records, segment to world: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/skipLedgerPipeline.test.js
//
// gameplay.js cannot be imported without the whole app, so this walks its main
// steps with the pieces it calls: each segment is validated and bound to its
// own temporary event ids, the segments are merged into one round, the round's
// events get their canonical ids and the records follow them, and the round is
// applied (a record tied to no event dated by the skip). The integrity screen and the
// curator, which only drop records whose events they drop, are left out. The
// hand-off between the merge and the apply (finishTimelineJump's result) is
// read as source, like checksHold.test.js does.
//
// A puppet line went missing in the merge and again in that hand-off: every
// Loyalty change, install and release a skip wrote was dropped, after it had
// already moved the in-turn ledger the next segment reads.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { extractJsonPayload } from "./jsonSalvage.js";
import { reshelveJumpAnswer } from "./jumpAnswerShelves.js";
import {
  applyDiplomaticUpdates,
  bindAgreementUpdatesToEvents,
  bindPuppetUpdatesToEvents,
  bindRelationUpdatesToEvents,
  decodeAgreementUpdates,
  decodePuppetUpdates,
  decodeRelationUpdates,
  validateDiplomaticLedgerPayload,
} from "./nativeDiplomaticDirector.js";
import { journalTurn, truncateTurn } from "./intervene.js";
import { pinLedgersToEvents } from "./ledgerPins.js";
import { mergeSegmentPayloads } from "./jumpSegments.js";
import { allocateCanonicalTurnEventIds, remapLedgerEventIds } from "../../runtime/eventIdentity.js";

const world = {
  polityOverrides: {
    "House Stark": { code: "House Stark", name: "House Stark" },
    "House Bolton": { code: "House Bolton", name: "House Bolton" },
    "House Lannister": { code: "House Lannister", name: "House Lannister" },
    "House Tully": { code: "House Tully", name: "House Tully" },
  },
  regionOwnershipOverrides: { r1: "House Stark", r2: "House Bolton", r3: "House Lannister", r4: "House Tully" },
  relations: [],
  agreements: [],
  puppets: [{
    id: "puppet-stark-bolton",
    overlord: "House Stark",
    puppet: "House Bolton",
    kind: "client",
    loyalty: 60,
    secrecy: "open",
    knownTo: [],
    status: "active",
    startedDate: "0298-06-01",
    endedDate: "",
    lastUpdatedDate: "0298-06-01",
    sourceEventIds: [],
  }],
};

// What the skip does to one accepted segment: its ledgers tied to its events
// (pinSegmentLedgers, ledgerPins.js), then validateSegmentLedgers.
const acceptSegment = (candidate, segmentIndex) => {
  pinLedgersToEvents(candidate, { segmentIndex });
  assert.equal(validateDiplomaticLedgerPayload(candidate, { world, authority: "skip" }), "");
  candidate.relationUpdates = bindRelationUpdatesToEvents(decodeRelationUpdates(candidate.relationUpdates), candidate.events);
  candidate.agreementUpdates = bindAgreementUpdatesToEvents(decodeAgreementUpdates(candidate.agreementUpdates), candidate.events);
  candidate.puppetUpdates = bindPuppetUpdatesToEvents(decodePuppetUpdates(candidate.puppetUpdates), candidate.events);
  return candidate;
};

// What finishTimelineJump and applySimulationResult do with the segments: the
// round, as it is applied and journaled for Intervene.
const joinRound = (segments, { round = 8 } = {}) => {
  const merged = mergeSegmentPayloads(segments, { targetDate: "0299-01-27" });
  const identity = allocateCanonicalTurnEventIds({ existingEvents: [], newEvents: merged.events, round });
  return {
    events: identity.events,
    warUpdates: remapLedgerEventIds(merged.warUpdates, identity.idMap),
    relationUpdates: remapLedgerEventIds(merged.relationUpdates, identity.idMap),
    agreementUpdates: remapLedgerEventIds(merged.agreementUpdates, identity.idMap),
    puppetUpdates: remapLedgerEventIds(merged.puppetUpdates, identity.idMap),
    storylineUpdates: [],
    stopDate: "0299-01-27",
  };
};

const applyJoined = (joined, { round = 8 } = {}) => applyDiplomaticUpdates({
  world,
  relationUpdates: joined.relationUpdates,
  agreementUpdates: joined.agreementUpdates,
  puppetUpdates: joined.puppetUpdates,
  puppetStates: true,
  events: joined.events,
  stopDate: joined.stopDate,
  round,
});

const applyRound = (segments, options) => applyJoined(joinRound(segments, options), options);

const quietSegment = () => ({
  events: [
    { date: "0298-12-04", kind: "world", title: "Daenerys Targaryen asserts authority over Viserys", description: "On the march to the Red Waste." },
    { date: "0298-12-10", kind: "world", title: "Lord Eddard Stark finds a royal bastard", description: "In a street of the capital." },
  ],
  relationUpdates: "",
  agreementUpdates: "",
  puppetUpdates: "",
});

// The playtest's turn: the model moved House Bolton's Loyalty without naming
// the event. It was tied to the one event whose words named both houses, and
// would have been thrown away had none (or two) done so; it is the skip's
// change all the same, dated by the skip.
const muster = () => ({
  events: [
    { date: "0298-12-13", kind: "world", title: "Lord Tywin's agent reaches the Dreadfort", description: "A Lannister envoy sizes up Roose Bolton." },
    {
      date: "0298-12-19",
      kind: "player",
      title: "House Stark demands the Dreadfort's levies from House Bolton",
      description: "Robb Stark sends a sharp raven to Roose Bolton: House Bolton has not sent its spearmen to the House Stark muster.",
    },
  ],
  relationUpdates: "",
  agreementUpdates: "",
  puppetUpdates: "loyalty~House Stark~House Bolton~~45~~~The Dreadfort holds back its levies",
});

test("a skip's Loyalty change with no event number reaches the world, dated by the skip", () => {
  const second = acceptSegment(muster(), 1);
  assert.deepEqual(second.puppetUpdates[0].eventIds, [], "tied to no event: none was named");

  const merge = applyRound([acceptSegment(quietSegment(), 0), second]);
  assert.deepEqual(merge.droppedPuppetUpdates, []);
  const row = merge.world.puppets.find((entry) => entry.puppet === "House Bolton");
  assert.equal(row.loyalty, 45);
  assert.deepEqual(row.sourceEventIds, [], "it cites no event");
  assert.equal(row.lastUpdatedDate, "0299-01-27", "the skip's date");
});

test("a puppet line naming its event is tied to it, through the round's ids", () => {
  const segment = muster();
  segment.puppetUpdates = "loyalty~House Stark~House Bolton~~45~~2~The Dreadfort holds back its levies";
  const merge = applyRound([acceptSegment(quietSegment(), 0), acceptSegment(segment, 1)]);
  const row = merge.world.puppets.find((entry) => entry.puppet === "House Bolton");
  assert.equal(row.loyalty, 45);
  assert.deepEqual(row.sourceEventIds, ["event-ai-r0008-02981219-004"]);
  assert.equal(row.lastUpdatedDate, "0298-12-19", "the muster's date");
});

test("a single-segment skip keeps its puppet lines too", () => {
  const merge = applyRound([acceptSegment(muster(), 0)]);
  assert.equal(merge.world.puppets.find((entry) => entry.puppet === "House Bolton").loyalty, 45);
});

// An event number is the segment's own. One that names no event in its segment
// can name some other segment's event once the round is joined, so a line no
// event of its own segment could be tied to stays tied to nothing: it is
// applied as a line that named none, dated by the skip.
test("a puppet line naming an event its segment does not have binds to no other segment's event", () => {
  const second = quietSegment();
  second.puppetUpdates = "loyalty~House Stark~House Bolton~~45~~4~Cited an event the segment does not have";
  const first = { ...muster(), puppetUpdates: "" };
  const merge = applyRound([acceptSegment(first, 0), acceptSegment(second, 1)]);
  const row = merge.world.puppets.find((entry) => entry.puppet === "House Bolton");
  assert.equal(row.loyalty, 45);
  assert.deepEqual(row.sourceEventIds, [], "not the muster, the round's fourth event");
  assert.deepEqual(merge.droppedPuppetUpdates, []);
});

// A record's event number counts its own segment's events; once its event ids
// are the round's, the number points at some other event of the round. An
// Intervene that cut the record's event must not keep it on that other one.
test("an Intervene that cuts a later segment's event cuts the records bound to it", () => {
  const second = muster();
  second.puppetUpdates = "loyalty~House Stark~House Bolton~~45~~2~The Dreadfort holds back its levies";
  second.relationUpdates = "House Stark~House Bolton~-20~strained~2~The levies are withheld";
  const joined = joinRound([acceptSegment(quietSegment(), 0), acceptSegment(second, 1)]);
  const { result } = truncateTurn(journalTurn(joined), 2, { originDate: "0298-11-28" });
  assert.deepEqual(result.puppetUpdates, [], "its event was the round's fourth");
  assert.deepEqual(result.relationUpdates, []);

  const merge = applyJoined(result);
  assert.equal(merge.world.puppets.find((entry) => entry.puppet === "House Bolton").loyalty, 60);
  assert.deepEqual(merge.relations, []);
});

test("relations and agreements naming an event their segment does not have bind to no other segment's event either", () => {
  const second = quietSegment();
  second.relationUpdates = "House Stark~House Bolton~-20~strained~4~Cited an event the segment does not have";
  second.agreementUpdates = "stark-bolton-levy~start~military_cooperation~House Stark,House Bolton~4~Levy Accord~Cited an event the segment does not have";
  const merge = applyRound([acceptSegment(muster(), 0), acceptSegment(second, 1)]);
  assert.deepEqual(merge.relations.map((relation) => [relation.score, relation.sourceEventIds, relation.lastUpdatedDate]), [[-20, [], "0299-01-27"]]);
  assert.deepEqual(merge.agreements.map((agreement) => [agreement.id, agreement.sourceEventIds, agreement.startedDate]), [["stark-bolton-levy", [], "0299-01-27"]]);
});

test("relations and agreements with no event number reach the world the same way, dated by the skip", () => {
  const segment = muster();
  segment.puppetUpdates = "";
  segment.relationUpdates = "House Stark~House Bolton~-20~strained~~The levies are withheld";
  segment.agreementUpdates = "stark-bolton-levy~start~military_cooperation~House Stark,House Bolton~~Levy Accord~House Bolton owes House Stark spearmen";
  const merge = applyRound([acceptSegment(quietSegment(), 0), acceptSegment(segment, 1)]);
  assert.equal(merge.relations.length, 1);
  assert.equal(merge.relations[0].score, -20);
  assert.deepEqual(merge.relations[0].sourceEventIds, []);
  assert.equal(merge.relations[0].lastUpdatedDate, "0299-01-27");
  assert.equal(merge.agreements.length, 1);
  assert.equal(merge.agreements[0].id, "stark-bolton-levy");
  assert.equal(merge.agreements[0].startedDate, "0299-01-27");
});

// The merge is handed to the apply as a result object built field by field, so
// a ledger the merge carries can still be left behind there.
test("the skip hands every ledger the merge carries on to the apply", () => {
  const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
  const finish = gameplay.slice(gameplay.indexOf("const finishTimelineJump = async"));
  const result = finish.slice(finish.indexOf("const result = {"), finish.indexOf("const applyArgs = {"));
  assert.ok(result.length > 0, "finishTimelineJump's result was not found");
  const ledgers = Object.keys(mergeSegmentPayloads([])).filter((key) => key.endsWith("Updates"));
  assert.ok(ledgers.includes("puppetUpdates"));
  for (const key of ledgers) {
    assert.match(result, new RegExp(`\\b${key}: merged\\.${key}\\b`), `${key} is not handed to the apply`);
  }
});

test("recovered nested effect escapes preserve the event and the native agreement obligation through the skip ledger", () => {
  const effects = { months: 12, onSign: [], perYear: [{ type: "stat", party: "House Stark", stat: "stability", change: 2 }], onEnd: [], onBreak: [] };
  const row = "winter-trade~start~trade_economic~House Stark,House Tully~1~Winter Trade Pact~Annual trade~" + JSON.stringify(effects);
  const expected = { summary: "The houses sign a pact.", stopDate: "0299-01-27", events: [
    { date: "0299-01-10", kind: "world", title: "House Stark and House Tully sign a pact", description: "The houses agree to trade.", impacts: { agreementUpdates: [row] } },
  ], relationUpdates: "", agreementUpdates: "", puppetUpdates: "" };
  const good = JSON.stringify(expected);
  const bad = good.replace('\\"onSign\\":', '\\"onSign":');
  assert.throws(() => JSON.parse(bad), SyntaxError);
  const recovered = extractJsonPayload(bad, { prefer: candidate => candidate?.summary && candidate?.stopDate && Array.isArray(candidate?.events) ? 4 : 0, minFit: 4, fullFit: 4 });
  assert.deepEqual(recovered, expected);
  const segment = acceptSegment(reshelveJumpAnswer(recovered).payload, 0);
  assert.equal(segment.agreementUpdates[0].eventIds.length, 1);
  assert.deepEqual(segment.agreementUpdates[0].effects, { months: 12, perYear: effects.perYear });
  const result = applyRound([segment]);
  const pact = result.world.agreements.find(item => item.id === "winter-trade");
  assert.ok(pact);
  assert.deepEqual(pact.effects, { months: 12, perYear: effects.perYear });
  assert.equal(pact.sourceEventIds.length, 1);
});
