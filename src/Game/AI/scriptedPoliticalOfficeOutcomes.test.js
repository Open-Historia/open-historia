/*! Open Historia - PW-A2a authored officeholder authority. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeScriptedEvents } from "../../../server/gameFeatures.js";
import { nativeScriptedImpactRows, impactRowProblems } from "../../../server/scriptedImpacts.js";
import { normalizeWorldState, normalizeEvents, applyEventImpactsToWorld } from "../../runtime/gameState.js";
import { getPoliticalProfile } from "../../runtime/politicalActors.js";
import { ensureScriptedEventsWithImpacts, buildScriptedImpactsInstruction } from "./scriptedEventImpacts.js";
import { prepareNativeScriptedOutcomes, bindNativeScriptedOutcomes, verifyNativeScriptedRecords, verifyNativeScriptedOutcomes, verifyNativeScriptedCoverage, partitionPreparedNativeScriptedOutcomes } from "./scriptedNativeOutcomes.js";
import { giveSegmentEventIds } from "./ledgerPins.js";
import { journalTurn, truncateTurn } from "./intervene.js";

const country = "Test Republic";
const date = "1914-03-21";
const laterDate = "1914-03-24";
const world = normalizeWorldState({
  customRegions: true,
  ownerCodes: [country],
  polityOverrides: {[country]: {code: country, name: country, status: "active"}},
  politicalActors: {byPolity: {[country]: {
    polityKey: country,
    government: {form: "Republic", headOfState: "Old President", headOfGovernment: "Prime Minister"},
    leader: {name: "Old President", office: "headOfState"}
  }}},
  countryStats: {[country]: {leader: "Old President", population: {total: 1000000}}}
});
const appointment = {type: "appoint_officeholder", polity: country, office: "headOfState", leader: "New President"};
const vacancy = {type: "vacate_office", polity: country, office: "headOfState"};
const beat = (id, rows, extra = {}) => normalizeScriptedEvents([{id, date, text: id, impactRows: rows, ...extra}])[0];
const packed = (op, args, polityKey = country) => ({op, polityKey, argsJson: JSON.stringify(args)});
const holder = (w, office = "headOfState") => {
  const value = getPoliticalProfile(w, country)?.government?.[office];
  return typeof value === "string" ? value : value?.name;
};
const candidateFor = (beats, events = []) => {
  const req = prepareNativeScriptedOutcomes(beats, world);
  const candidate = {events: ensureScriptedEventsWithImpacts(events, beats).events};
  giveSegmentEventIds(candidate.events);
  const bound = bindNativeScriptedOutcomes(candidate, beats, req, world);
  verifyNativeScriptedCoverage(beats, bound);
  verifyNativeScriptedRecords(bound, candidate, world);
  return {candidate, bound};
};
const apply = (candidate, bound) => {
  const result = applyEventImpactsToWorld({world, events: candidate.events, requirePoliticalActorOps: true, scriptedPoliticalOutcomes: bound});
  verifyNativeScriptedOutcomes(bound, result.world, normalizeEvents(candidate.events), {appliedPoliticalOutcomes: result.appliedScriptedPoliticalOutcomes});
  return result;
};

test("A2a rows round-trip and only selected outcome supplies native office changes", () => {
  const event = beat("branch", [appointment], {outcomes: [
    {id: "yes", text: "Cabinet change", weight: 1, impactRows: [{...appointment, office: "headOfGovernment", leader: "New PM"}]},
    {id: "no", text: "No cabinet change", weight: 0, impactRows: [vacancy]}
  ]});
  assert.deepEqual(normalizeScriptedEvents([event]), [event]);
  assert.equal(event.impacts, undefined);
  const selected = {...event, selectedOutcomeId: "yes"};
  assert.equal(nativeScriptedImpactRows(selected).length, 2);
  assert.match(buildScriptedImpactsInstruction([selected]), /New President/);
  const {candidate, bound} = candidateFor([selected]);
  const result = apply(candidate, bound);
  assert.equal(holder(result.world), "New President");
  assert.equal(holder(result.world, "headOfGovernment"), "New PM");
});

test("A2a authoritative appointment replaces same-event duplicate or competing office fields only", () => {
  const before = JSON.stringify(world);
  const {candidate, bound} = candidateFor([beat("appoint", [appointment])], [{
    id: "generated", date, scriptedBeat: "appoint", title: "Appointment", description: "New president",
    impacts: {politicalActorOps: [
      packed("replace-leader", {office: "headOfState", leader: "Wrong President"}),
      packed("set-government", {patch: {headOfState: "Another Wrong President", ideology: "reformist", headOfGovernment: "Other PM"}}),
      packed("set-strategy", {patch: {goals: ["Trade"]}})
    ]}
  }]);
  assert.equal(bound.length, 1);
  assert.equal(candidate.events[0].impacts.politicalActorOps.length, 3);
  const result = apply(candidate, bound);
  assert.equal(holder(result.world), "New President");
  assert.equal(holder(result.world, "headOfGovernment"), "Other PM");
  assert.equal(getPoliticalProfile(result.world, country).government.ideology, "reformist");
  assert.deepEqual(getPoliticalProfile(result.world, country).goals, ["Trade"]);
  assert.equal(result.world.countryStats[country].leader, "New President");
  assert.equal(JSON.stringify(world), before);
});

test("A2a chronological appointment and vacancy both verified even after supersession", () => {
  const beats = [beat("appoint", [appointment]), beat("vacate", [vacancy], {date: laterDate})];
  const {candidate, bound} = candidateFor(beats);
  const result = apply(candidate, bound);
  assert.equal(holder(result.world), undefined);
  assert.equal(holder(result.world, "headOfGovernment"), "Prime Minister");
  assert.equal(result.appliedScriptedPoliticalOutcomes.length, 2);
  assert.notEqual(result.world.countryStats[country].leader, "New President");
  assert.equal(result.world.countryStats[country].population.total, 1000000);
  assert.throws(() => verifyNativeScriptedOutcomes(bound, result.world, normalizeEvents(candidate.events)), /applied|receipt/i);
  const journal = journalTurn({events: candidate.events, scriptedNativeOutcomes: bound, scriptedEventState: {appoint: {date, outcome: "fired"}, vacate: {date: laterDate, outcome: "fired"}}});
  const first = truncateTurn(journal, 1, {originDate: "1914-03-20"});
  assert.equal(first.result.scriptedNativeOutcomes.length, 1);
  assert.equal(holder(apply(first.result, first.result.scriptedNativeOutcomes).world), "New President");
});

test("A2a malformed or competing authored rows hold; drift skips; missing canonical operation is fatal", () => {
  assert.ok(impactRowProblems({...appointment, office: "leader"}).includes("office"));
  assert.ok(impactRowProblems({...appointment, leader: ""}).includes("leader"));
  assert.ok(impactRowProblems({...appointment, leader: {name: "Malformed"}}).includes("leader"));
  assert.throws(() => partitionPreparedNativeScriptedOutcomes([beat("invalid-name", [{...appointment, leader: {name: "Malformed"}}])], world), /leader/i);
  assert.throws(() => partitionPreparedNativeScriptedOutcomes([beat("invalid", [{...appointment, office: "leader"}])], world), /office/i);
  assert.throws(() => partitionPreparedNativeScriptedOutcomes([beat("conflict", [appointment, vacancy])], world), /office/i);
  const drift = partitionPreparedNativeScriptedOutcomes([beat("drift", [{...appointment, polity: "Nonexistent"}])], world);
  assert.equal(drift.skippedBeats.length, 1);
  const {candidate, bound} = candidateFor([beat("appoint", [appointment])]);
  candidate.events[0].impacts.politicalActorOps = [];
  assert.throws(() => verifyNativeScriptedRecords(bound, candidate, world), /authored|office/i);
  assert.throws(() => apply(candidate, bound), /authored|office/i);
});

test("A2a same-event and earlier-event polity renames retain the exact authored office identity", () => {
  const newName = "Renamed Republic";
  const rename = {operation: "rename", code: country, name: newName};
  const competing = packed("replace-leader", {office: "headOfState", leader: "Wrong President"}, newName);
  for (const earlier of [false, true]) {
    const source = beat("appoint", earlier ? [appointment] : [{type: "rename", polity: country, name: newName}, appointment]);
    const generated = {
      id: "generated", date, scriptedBeat: "appoint", title: "Appointment", description: "New president",
      impacts: {politicalActorOps: [competing]}
    };
    const events = earlier ? [{id: "rename", date: "1914-03-20", title: "Renamed", description: "Renamed", impacts: {polityChanges: [rename]}}, generated] : [generated];
    const {candidate, bound} = candidateFor([source], events);
    const authored = candidate.events.find(event => event.id === bound[0].eventId);
    assert.equal(authored.impacts.politicalActorOps.length, 1);
    assert.equal(authored.impacts.politicalActorOps[0].polityKey, newName);
    const result = apply(candidate, bound);
    assert.equal(getPoliticalProfile(result.world, newName).government.headOfState.name, "New President");
    assert.deepEqual(Object.keys(result.world.politicalActors.byPolity), [newName]);
    assert.equal(result.world.countryStats[newName].leader, "New President");
  }
});

test("A2a rejects changed author payloads, malformed competing operations and a superseding operation on the same event", () => {
  const source = beat("appoint", [appointment]);
  const {candidate, bound} = candidateFor([source]);
  assert.throws(() => verifyNativeScriptedCoverage([source], [{...bound[0], leader: "Invented"}]), /receipt/i);
  assert.throws(() => verifyNativeScriptedCoverage([source], [{...bound[0], office: "headOfGovernment"}]), /receipt/i);
  const event = {id: "bad", date, scriptedBeat: "appoint", title: "Appointment", description: "Appointment",
    impacts: {politicalActorOps: [{op: "replace-leader", polityKey: country, argsJson: "not json"}]}};
  assert.throws(() => candidateFor([source], [event]), /invalid JSON/);
  candidate.events[0].impacts.politicalActorOps.push(packed("replace-leader", {office: "headOfState", leader: "Wrong"}));
  assert.throws(() => apply(candidate, bound), /authored office/);
});

test("A2a canonical ID remapping and actual later generated succession do not lose an authored receipt", async () => {
  const {remapNativeScriptedOutcomes} = await import("./scriptedNativeOutcomes.js");
  const source = beat("appoint", [appointment]);
  const {candidate, bound} = candidateFor([source]);
  const id = "event-ai-r0002-19140321-001";
  const remapped = remapNativeScriptedOutcomes(bound, new Map([[bound[0].eventId, id]]));
  candidate.events[0].id = id;
  candidate.events.push({id: "later-generated", date: laterDate, title: "Later change", description: "Later change",
    impacts: {politicalActorOps: [packed("replace-leader", {office: "headOfState", leader: "Later President"})]}});
  const result = apply(candidate, remapped);
  assert.equal(holder(result.world), "Later President");
  assert.equal(result.appliedScriptedPoliticalOutcomes[0].eventId, id);
  assert.throws(() => apply({events: candidate.events.slice(1)}, remapped), /missing its source event/);
});

test("A2a legacy generic authored leader remains compatible but cannot conflict with an exact office on the same event", () => {
  const legacy = {type: "leader", polity: country, leader: "Ambiguous leader"};
  const legacyBeat = beat("legacy", [legacy]);
  assert.equal(nativeScriptedImpactRows(legacyBeat).length, 0);
  assert.equal(legacyBeat.impacts.polityChanges[0].stats.leader, legacy.leader);
  assert.throws(() => partitionPreparedNativeScriptedOutcomes([beat("mixed", [legacy, appointment])], world), /legacy.*office|office.*legacy/i);
});
