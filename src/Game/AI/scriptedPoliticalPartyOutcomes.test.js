/*! Open Historia - PW-A2b authored party outcomes. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeScriptedEvents } from "../../../server/gameFeatures.js";
import { impactRowProblems, nativeScriptedImpactRows, scriptedImpactProblems } from "../../../server/scriptedImpacts.js";
import { normalizeWorldState, normalizeEvents, applyEventImpactsToWorld } from "../../runtime/gameState.js";
import { getPoliticalProfile, resolvePoliticalParty } from "../../runtime/politicalActors.js";
import { scriptedEventPartyOptions } from "../GameUI/scriptedEventAuthoring.js";
import { ensureScriptedEventsWithImpacts, buildScriptedImpactsInstruction } from "./scriptedEventImpacts.js";
import { prepareNativeScriptedOutcomes, bindNativeScriptedOutcomes, verifyNativeScriptedRecords, verifyNativeScriptedOutcomes, verifyNativeScriptedCoverage, partitionPreparedNativeScriptedOutcomes } from "./scriptedNativeOutcomes.js";
import { giveSegmentEventIds } from "./ledgerPins.js";

const country = "Test Republic";
const date = "1914-03-21";
const partyId = "party-a";
const world = normalizeWorldState({
  customRegions: true, ownerCodes: [country, "Other Republic"],
  polityOverrides: {[country]: {code: country, name: country, status: "active", aliases: ["Old Republic"]}, "Other Republic": {code: "Other Republic", name: "Other Republic", status: "active"}},
  politicalActors: {byPolity: {
    [country]: {polityKey: country, government: {form: "Republic", legislatureSeats: 100, rulingPartyIds: [partyId], coalitionPartyIds: ["party-b"]},
      parties: [{id: "party-b", name: "Other Party", aliases: [partyId], seats: 40, support: {percent: 40}},
        {id: partyId, name: "Reform Party", seats: 60, support: {percent: 60}, influence: {percent: 20}}]},
    "Other Republic": {polityKey: "Other Republic", parties: [{id: partyId, name: "Foreign Party", seats: 10}]}
  }}
});
const seats = {type: "set_party_seats", polity: country, partyId, seats: "0"};
const support = {type: "set_party_support", polity: country, partyId, percent: "12.5"};
const dissolve = {type: "dissolve_party", polity: country, partyId};
const beat = (id, rows, extra = {}) => normalizeScriptedEvents([{id, date, text: id, impactRows: rows, ...extra}])[0];
const packed = (op, args, polityKey = country) => ({op, polityKey, argsJson: JSON.stringify(args)});
const actor = w => getPoliticalProfile(w, country);
const party = (w,id=partyId) => actor(w).parties.find(p=>p.id===id);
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
  return result.world;
};
const generated = ops => ({id:"generated", date, scriptedBeat:"result", title:"Result", description:"Result", impacts:{politicalActorOps:ops}});

test("A2b authoring roundtrip, selected branch, exact ID and independent explicit zero seats", () => {
  const event = beat("result", [seats], {outcomes: [
    {id:"yes",text:"Support changes",weight:1,impactRows:[support]},
    {id:"no",text:"Party ends",weight:0,impactRows:[dissolve]}
  ]});
  assert.deepEqual(normalizeScriptedEvents([event]), [event]);
  assert.equal(event.impacts, undefined);
  const selected = {...event, selectedOutcomeId:"yes"};
  assert.equal(nativeScriptedImpactRows(selected).length,2);
  assert.match(buildScriptedImpactsInstruction([selected]), /12.5/);
  const before=JSON.stringify(world);
  const {candidate,bound}=candidateFor([selected]);
  const next=apply(candidate,bound);
  assert.equal(party(next).seats,0);
  assert.equal(party(next).support.percent,12.5);
  assert.equal(party(next).influence.percent,20);
  assert.equal(party(next,"party-b").seats,40);
  assert.deepEqual(actor(next).government.rulingPartyIds,[partyId]);
  assert.equal(getPoliticalProfile(next,"Other Republic").parties[0].seats,10);
  assert.equal(JSON.stringify(world),before);
});

test("A2b exact party IDs take precedence over aliases; picker is scoped to the selected polity", () => {
  assert.equal(resolvePoliticalParty(actor(world),partyId).id,partyId);
  assert.deepEqual(scriptedEventPartyOptions(world,"Old Republic").map(p=>p.id).sort(),["party-a","party-b"]);
  assert.deepEqual(scriptedEventPartyOptions(world,"Other Republic"),[{id:partyId,label:"Foreign Party"}]);
  assert.deepEqual(scriptedEventPartyOptions(world,"Unknown"),[]);
  assert.throws(()=>partitionPreparedNativeScriptedOutcomes([beat("missing",[{...seats,partyId:"Reform Party"}])],world),/exact party ID/i);
});

test("A2b validates numbers and overlapping authored fields without conflating support and seats", () => {
  for (const value of ["","-1","1.5","1e3","9007199254740992",null,true]) assert.ok(impactRowProblems({...seats,seats:value}).includes("seats"));
  for (const value of ["","-1","100.1","1.25","1e1",null,true]) assert.ok(impactRowProblems({...support,percent:value}).includes("percent"));
  assert.deepEqual(impactRowProblems({...support,percent:"0"}),[]);
  assert.throws(()=>partitionPreparedNativeScriptedOutcomes([beat("conflict",[seats,{...seats,seats:"10"}])],world),/conflict|only one/i);
  assert.throws(()=>partitionPreparedNativeScriptedOutcomes([beat("conflict",[dissolve,support])],world),/conflict/i);
  assert.equal(scriptedImpactProblems([seats,support])[1].repeated.length,0);
  assert.ok(scriptedImpactProblems([seats,dissolve])[1].repeated.length);
});

test("A2b authoritative field merge preserves unrelated patch data and other polities", () => {
  const {candidate,bound}=candidateFor([beat("result",[seats,support])],[generated([
    packed("update-party",{partyId,patch:{seats:80,support:{percent:80},ideology:"reform"}}),
    packed("set-party-support",{party:"Reform Party",percent:90}),
    packed("update-party",{partyId:"party-b",patch:{seats:20}}),
    packed("update-party",{partyId,patch:{seats:99}},"Other Republic")
  ])]);
  const next=apply(candidate,bound);
  assert.equal(party(next).seats,0);
  assert.equal(party(next).support.percent,12.5);
  assert.equal(party(next).ideology,"reform");
  assert.equal(party(next,"party-b").seats,20);
  assert.equal(getPoliticalProfile(next,"Other Republic").parties[0].seats,99);
  assert.equal(candidate.events[0].impacts.politicalActorOps.length,5);
});

test("A2b dissolution uses native membership removal; duplicate AI dissolution is replaced", () => {
  const {candidate,bound}=candidateFor([beat("result",[dissolve])],[generated([packed("dissolve-party",{party:"Reform Party"})])]);
  assert.equal(candidate.events[0].impacts.politicalActorOps.length,1);
  const next=apply(candidate,bound);
  assert.equal(party(next),undefined);
  assert.deepEqual(actor(next).government.rulingPartyIds,[]);
  assert.deepEqual(actor(next).government.coalitionPartyIds,["party-b"]);
  assert.equal(party(next,"party-b").seats,40);
});

test("A2b competing model destruction or recreation refuses instead of erasing independent structural effects", () => {
  assert.throws(()=>candidateFor([beat("result",[seats])],[generated([packed("dissolve-party",{partyId})])]),/conflict/i);
  assert.throws(()=>candidateFor([beat("result",[dissolve])],[generated([packed("create-party",{party:{id:partyId,name:"Replacement"}})])]),/conflict/i);
  assert.throws(()=>candidateFor([beat("result",[support])],[generated([{op:"set-party-support",polityKey:country,argsJson:"bad"}])]),/JSON/i);
});

test("A2b later changes supersede earlier receipt, but same-event changes and tampered payload hold", () => {
  const source=beat("result",[seats]);
  const {candidate,bound}=candidateFor([source,beat("later",[dissolve],{date:"1914-03-24"})]);
  const next=apply(candidate,bound);
  assert.equal(party(next),undefined);
  assert.throws(()=>verifyNativeScriptedCoverage([source],[{...bound[0],seats:8}]),/receipt/i);
  assert.throws(()=>verifyNativeScriptedCoverage([source],[{...bound[0],partyId:"party-b"}]),/receipt/i);
  const single=candidateFor([source]);
  single.candidate.events[0].impacts.politicalActorOps.push(packed("update-party",{partyId,patch:{seats:9}}));
  assert.throws(()=>apply(single.candidate,single.bound),/authored party/i);
});

test("A2b same-event polity rename and earlier generated party rename preserve stable IDs", () => {
  const newName="Renamed Republic";
  const first={id:"earlier",date:"1914-03-20",title:"Party changes its name",description:"Party renames",impacts:{politicalActorOps:[packed("update-party",{partyId,patch:{name:"New Reform Party"}})]}};
  const evt=generated([packed("update-party",{party:"New Reform Party",patch:{seats:80,ideology:"renewal"}},newName)]);
  const source=beat("result",[{type:"rename",polity:country,name:newName},seats]);
  const {candidate,bound}=candidateFor([source],[first,evt]);
  const next=apply(candidate,bound);
  const a=getPoliticalProfile(next,newName);
  assert.deepEqual(Object.keys(next.politicalActors.byPolity).sort(),["Other Republic",newName].sort());
  assert.equal(a.parties.find(p=>p.id===partyId).name,"New Reform Party");
  assert.equal(a.parties.find(p=>p.id===partyId).seats,0);
  assert.equal(a.parties.find(p=>p.id===partyId).ideology,"renewal");
  assert.equal(bound[0].a,newName);
});

test("A2b missing exact party at application cannot fall back to another party's matching alias", () => {
  const {candidate,bound}=candidateFor([beat("result",[seats])]);
  candidate.events[0].impacts.politicalActorOps.unshift(packed("dissolve-party",{partyId}));
  assert.throws(()=>apply(candidate,bound),/authored party/i);
  assert.equal(party(world,"party-b").seats,40);
});

test("A2b known chamber capacity bounds an authored seat reading after the event's other political changes", () => {
  const source=beat("result",[{...seats,seats:"120"}]);
  const impossible=candidateFor([source]);
  assert.throws(()=>apply(impossible.candidate,impossible.bound),/legislature/i);
  const expanded=candidateFor([source],[generated([packed("set-government",{patch:{legislatureSeats:150}})])]);
  const next=apply(expanded.candidate,expanded.bound);
  assert.equal(party(next).seats,120);
  assert.equal(actor(next).government.legislatureSeats,150);
});

test("A2b mixed office and party outcomes share the native receipt path", () => {
  const source=beat("result",[seats,support,{type:"appoint_officeholder",polity:country,office:"headOfGovernment",leader:"New PM"}]);
  const {candidate,bound}=candidateFor([source]);
  const next=apply(candidate,bound);
  assert.equal(party(next).seats,0);
  assert.equal(party(next).support.percent,12.5);
  assert.equal(actor(next).government.headOfGovernment.name,"New PM");
});
