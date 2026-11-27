import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { electionDateWindow,electionObligationOf,planElectionAttention,describeElectionAttention } from "./electionObligations.js";

test("A3 exact calendar windows preserve precision, leap years, BC and explicit ranges",()=>{
  assert.deepEqual(electionDateWindow("2028"),{earliestDate:"2028-01-01",latestDate:"2028-12-31",precision:"year"});
  assert.deepEqual(electionDateWindow("2028-02"),{earliestDate:"2028-02-01",latestDate:"2028-02-29",precision:"month"});
  assert.deepEqual(electionDateWindow("-0001-02"),{earliestDate:"-0001-02-01",latestDate:"-0001-02-29",precision:"month"});
  assert.deepEqual(electionDateWindow("-0001-12-31..0001-01-02"),{earliestDate:"-0001-12-31",latestDate:"0001-01-02",precision:"range"});
  for(const value of ["","by September 2025","Suspended","No elections","0000","2026-02-29","2026-13","2026-01-01T00:00:00Z","2026-05-01..2026-04-01",2026])assert.equal(electionDateWindow(value),null,String(value));
  assert.equal(electionObligationOf({nextElection:"2026",nextElectionKind:"head-of-state"}).kind,"head-of-state");
  assert.equal(electionObligationOf({nextElection:"2026",legislature:"Assembly"}).kind,"unspecified");
});

const worldFor=rows=>({customRegions:true,ownerCodes:rows.map(r=>r[0]),polityOverrides:Object.fromEntries(rows.map(([name,,status])=>[name,{name,code:name,status:status??"active"}])),
  politicalActors:{byPolity:Object.fromEntries(rows.map(([name,nextElection])=>[name,{polityKey:name,government:{nextElection}}]))},
  powerStatus:{byPolity:{Power:{tier:"major-power"},Regional:{tier:"regional-power"}}}});

test("A3 window checks the segment end, distinguishes overdue from open and excludes inactive or undated actors",()=>{
  const world=worldFor([["Crossing","2026-02-15"],["Open","2026-02"],["Overdue","2026-01-01"],["Future","2026-03"],["Ambiguous","by February 2026"],["Ended","2026-02-15","dissolved"]]);
  const plan=planElectionAttention(world,{originDate:"2026-02-01",targetDate:"2026-02-20"});
  assert.deepEqual(Object.fromEntries(plan.selected.map(r=>[r.polity,r.status])),{Overdue:"overdue",Crossing:"deadline",Open:"open-window"});
  assert.match(describeElectionAttention(plan),/deadline in this segment/);
  assert.match(describeElectionAttention(plan),/not yet due/);
  assert.equal(planElectionAttention(world,{originDate:"2026-02-01",targetDate:"2026-02-10"}).selected.some(r=>r.polity==="Crossing"),false);
});

test("A3 bounded native attention reserves player, power, oldest and rotating low-power lanes",()=>{
  const rows=Array.from({length:35},(_,i)=>["Country "+String(i).padStart(2,"0"),"2026-02-10"]);
  rows.push(["Oldest","2025-01-01"],["Player","2026-02-10"],["Power","2026-02-10"],["Regional","2026-02-10"]);
  const world=worldFor(rows);
  const seen=new Set(),before=JSON.stringify(world);
  for(let round=0;round<40;round++){
    const plan=planElectionAttention(world,{originDate:"2026-02-01",targetDate:"2026-02-20",people:["Player"],round});
    assert.equal(plan.selected.length,12);
    assert.equal(plan.waiting,rows.length-12);
    for(const name of ["Oldest","Player","Power","Regional"])assert.ok(plan.selected.some(r=>r.polity===name),name);
    plan.selected.forEach(r=>seen.add(r.polity));
  }
  assert.equal(seen.size,rows.length);
  assert.equal(JSON.stringify(world),before);
});

test("A3 fresh segment state and actual dates replace the stale persisted-date election context",()=>{
  const world=worldFor([["Country","2026-02-15"]]);
  const opts={originDate:"2026-02-01",targetDate:"2026-02-20"};
  assert.equal(planElectionAttention(world,opts).selected.length,1);
  world.politicalActors.byPolity.Country.government.nextElection="2030";
  assert.equal(planElectionAttention(world,{originDate:"2026-02-20",targetDate:"2026-03-20"}).selected.length,0);
  const source=fs.readFileSync(new URL("../Game/AI/gameplay.js",import.meta.url),"utf8");
  assert.match(source,/planElectionAttention\(ledgerWorld,\s*\{[\s\S]*?originDate: state\.segmentOrigin,[\s\S]*?targetDate: segmentTarget/);
  assert.match(source,/electionObligationsContext: describeElectionAttention\(electionAttention\)/);
  assert.doesNotMatch(source,/describeElectionsDue\(world\.politicalActors/);
});

import { normalizeElectionSchedule, electionScheduleLabel } from "./electionSchedule.js";
import { applyPoliticalActorOperation, validatePoliticalActorOperationShape } from "./politicalActorOps.js";
import { normalizePoliticalActors } from "./politicalActors.js";
import { applyEventImpactsToWorld, normalizeWorldState } from "./gameState.js";
import { advancePoliticalActorPreview } from "./politicalEventPreview.js";
import { politicalImpactCompletenessFailure } from "../Game/AI/politicalImpactCompleteness.js";
import { politicalActorToEditorState, applyPoliticalEditorStateToWorld } from "../Game/GameUI/countryEditorPolitical.js";
import { foldLandscapeIntoActor } from "./politicalLandscapeFold.js";

const scheduled=(earliestDate="2026-02-15",latestDate=earliestDate,kind="head-of-state",reason)=>({status:"scheduled",kind,earliestDate,latestDate,...(reason?{reason}:{})});
const electionWorld=(schedule=scheduled())=>{
  const world=worldFor([["Country",schedule]]);
  world.politicalActors=normalizePoliticalActors({byPolity:{Country:{polityKey:"Country",government:{form:"Republic",headOfState:"Old President",nextElection:schedule}}}});
  return world;
};
const currentSchedule=w=>w.politicalActors.byPolity.Country.government.nextElection;
const change=(world,outcome,next,kind="head-of-state",reason="Canonical event explanation")=>({
  op:"set-government",polityKey:"Country",patch:{nextElection:next},
  electionResolution:{id:electionObligationOf(world.politicalActors.byPolity.Country.government).id,outcome,kind,reason},
});
const packed=({op,polityKey,...args})=>({op,polityKey,argsJson:JSON.stringify(args)});
const datedEvent=(...ops)=>({id:"election-event",date:"2026-02-15",title:"Election event",description:"The canonical decision.",impacts:{politicalActorOps:ops.map(packed)}});

test("A3 typed schedules are canonical, reject malformed bounds and preserve old free text without treating it as a date",()=>{
  assert.deepEqual(normalizeElectionSchedule(scheduled()),scheduled());
  assert.equal(normalizeElectionSchedule(scheduled("2026-02-30")),null);
  assert.equal(normalizeElectionSchedule(scheduled("2026-03-01","2026-02-01")),null);
  assert.equal(normalizeElectionSchedule({status:"suspended",kind:"head-of-state"}),null);
  assert.equal(normalizeElectionSchedule({...scheduled(),madeUp:true}),null);
  assert.equal(normalizeElectionSchedule("by September 2025"),"by September 2025");
  assert.equal(electionObligationOf({nextElection:{status:"suspended",kind:"head-of-state",reason:"War"}}),null);
  assert.match(electionScheduleLabel({status:"unknown",kind:"head-of-state",reason:"No date established"}),/unknown/);
});

test("A3 native transitions preserve the prior obligation on refusal, including stale ids and unjustified date changes",()=>{
  const world=electionWorld(), before=JSON.stringify(world);
  const reason="Polling sites destroyed";
  const next=scheduled("2026-03-15","2026-03-31","head-of-state",reason);
  for(const operation of [
    {op:"set-government",polityKey:"Country",patch:{nextElection:next}},
    {...change(world,"deferred",next,"head-of-state",reason),electionResolution:{...change(world,"deferred",next).electionResolution,id:"wrong"}},
    change(world,"deferred",scheduled("2026-02-01","2026-02-01","head-of-state",reason),"head-of-state",reason),
    change(world,"deferred",scheduled("2026-03-01","2026-03-01","legislative",reason),"head-of-state",reason),
    change(world,"deferred",scheduled("2026-03-01"),"head-of-state",reason),
    change(world,"suspended",{status:"none",kind:"head-of-state",reason},"head-of-state",reason),
    {op:"set-government",polityKey:"Country",patch:{nextElectionKind:"legislative"}},
  ]){
    assert.equal(applyPoliticalActorOperation(world,operation,{eventDate:"2026-02-15"}).applied,false);
    assert.equal(JSON.stringify(world),before);
  }
  assert.equal(applyPoliticalActorOperation(world,change(world,"deferred",next,"head-of-state",reason),{eventDate:"2026-02-15"}).applied,true);
  assert.deepEqual(currentSchedule(world),next);
  assert.equal(planElectionAttention(world,{originDate:"2026-02-15",targetDate:"2026-03-01"}).total,0);
});

test("A3 held, suspended, superseded and unknown successor states replay without manufacturing a term",()=>{
  for(const [outcome,next] of [
    ["held",{status:"unknown",kind:"head-of-state",reason:"Next date not established"}],
    ["suspended",{status:"suspended",kind:"head-of-state",reason:"Canonical event explanation"}],
    ["superseded",{status:"none",kind:"head-of-state",reason:"Canonical event explanation"}],
  ]){
    const world=electionWorld(), before=JSON.stringify(world);
    const operation=change(world,outcome,next);
    const events=[datedEvent(operation)];
    const result=advancePoliticalActorPreview(world,events);
    assert.equal(JSON.stringify(world),before);
    assert.deepEqual(currentSchedule(result),next);
    assert.deepEqual(currentSchedule(JSON.parse(JSON.stringify(result))),next);
    assert.equal(planElectionAttention(result,{originDate:"2026-02-15",targetDate:"2030-01-01"}).total,0);
  }
});

test("A3 new generated writes cannot silently move legacy dates, but old string-only event replay remains compatible",()=>{
  const world=electionWorld("2026-02-15"),before=JSON.stringify(world);
  const operation={op:"set-government",polityKey:"Country",patch:{nextElection:"2030"}};
  assert.equal(applyPoliticalActorOperation(world,operation,{strictElectionTransitions:true}).applied,false);
  assert.equal(JSON.stringify(world),before);
  assert.equal(applyPoliticalActorOperation(world,operation).applied,true);
  assert.equal(currentSchedule(world),"2030");
});

test("A3 a held result derives the existing structural claim, even with no provider claims ledger",()=>{
  const world=electionWorld();
  const operation=change(world,"held",{status:"unknown",kind:"head-of-state",reason:"Next date not established"});
  const candidate=(...ops)=>({events:[datedEvent(operation,...ops)]});
  assert.match(politicalImpactCompletenessFailure(candidate(),{world}).issue.message,/named headOfState/);
  assert.match(politicalImpactCompletenessFailure(candidate({op:"set-government",polityKey:"Country",patch:{headOfState:null}}),{world}).issue.message,/not a vacancy/);
  assert.equal(politicalImpactCompletenessFailure(candidate({op:"replace-leader",polityKey:"Country",office:"headOfState",leader:{name:"New President"}}),{world}),null);
  assert.match(politicalImpactCompletenessFailure(candidate({op:"replace-leader",polityKey:"Country",office:"headOfState",leader:{name:"New President"}},{op:"set-government",polityKey:"Country",patch:{headOfState:null}}),{world}).issue.message,/not a vacancy/);
  const legislative=electionWorld(scheduled("2026-02-15","2026-02-15","legislative"));
  const leg=change(legislative,"held",{status:"unknown",kind:"legislative",reason:"Date not established"},"legislative");
  assert.equal(politicalImpactCompletenessFailure({events:[datedEvent(leg)]},{world:legislative}).issue.kind,"election-result");
});

test("A3 malformed or non-government resolution shapes are rejected before writes",()=>{
  const world=electionWorld();
  const op=change(world,"held",{status:"unknown",kind:"head-of-state",reason:"No date"});
  assert.match(validatePoliticalActorOperationShape({...op,op:"replace-leader"}),/Only set-government/);
  assert.match(validatePoliticalActorOperationShape({...op,electionResolution:{...op.electionResolution,kind:"unspecified"}}),/actual election kind/);
  assert.match(validatePoliticalActorOperationShape({...op,patch:{nextElection:null}}),/typed schedule/);
  const missing=electionWorld();
  delete missing.politicalActors.byPolity.Country;
  const before=JSON.stringify(missing);
  assert.equal(applyPoliticalActorOperation(missing,op).applied,false);
  assert.equal(JSON.stringify(missing),before);
});

test("A3 secondary assessment and unrelated editor save do not reopen or flatten a structured schedule",()=>{
  const schedule={status:"suspended",kind:"legislative",reason:"Emergency law"};
  const world=electionWorld(schedule), actor=world.politicalActors.byPolity.Country;
  const editor=politicalActorToEditorState(actor);
  assert.match(editor.nextElection,/Suspended/);
  editor.governmentForm="Republic";
  const saved=applyPoliticalEditorStateToWorld(world,"Country",editor);
  assert.deepEqual(saved.government.nextElection,schedule);
  const compiled=foldLandscapeIntoActor(saved,{government:"Republic",nextElection:"2030",parties:[]},{newer:true});
  assert.deepEqual(compiled.government.nextElection,schedule);
});

test("A3 actual native event application rejects a successor in the past and preserves explicit suspension through world normalization",()=>{
  const world=electionWorld(), before=JSON.stringify(world);
  const reason="Emergency law";
  const next={status:"suspended",kind:"head-of-state",reason};
  const suspended=change(world,"suspended",next,"head-of-state",reason);
  const applied=applyEventImpactsToWorld({world,events:[datedEvent(suspended)],requirePoliticalActorOps:true}).world;
  assert.equal(JSON.stringify(world),before);
  assert.deepEqual(currentSchedule(normalizeWorldState(JSON.parse(JSON.stringify(applied)))),next);
  const wrong=change(world,"deferred",scheduled("2026-02-15","2026-03-01","head-of-state",reason),"head-of-state",reason);
  assert.throws(()=>applyEventImpactsToWorld({world,events:[datedEvent(wrong)],requirePoliticalActorOps:true}),/after the resolution event date/);
  assert.equal(JSON.stringify(world),before);
});

import {electionCorrectionReview,outstandingElectionObligations,refreshElectionCoverageReceipt,verifyElectionResolutionSources} from "./electionObligations.js";
import {createApplicationReceipt,noteReceipt} from "./applicationReceipt.js";
import {journalTurn,truncateTurn} from "../Game/AI/intervene.js";

test("A3c correction is bounded by the actual stop and event allowance; omission never changes canon",()=>{
  const world=electionWorld(), before=JSON.stringify(world);
  const plan=planElectionAttention(world,{originDate:"2026-02-01",targetDate:"2026-02-20"});
  const opts={stopDate:"2026-02-20",eventCeiling:2,authoredCount:1};
  assert.equal(electionCorrectionReview(plan,world,[],opts).missing,1);
  assert.match(electionCorrectionReview(plan,world,[],opts).feedback,/Redo the same interval/);
  assert.equal(electionCorrectionReview(plan,world,[],{...opts,stopDate:"2026-02-14"}).missing,0);
  assert.equal(electionCorrectionReview(plan,world,[],{...opts,authoredCount:2}).missing,0);
  const reason="Emergency law";
  const operation=change(world,"suspended",{status:"suspended",kind:"head-of-state",reason},"head-of-state",reason);
  assert.equal(electionCorrectionReview(plan,world,[datedEvent(operation)],opts).missing,0);
  assert.equal(JSON.stringify(world),before);
});

test("A3c final coverage reports only still-current obligations and recomputes for Intervene",()=>{
  const world=electionWorld();
  const originDate="2026-02-01";
  const plan=planElectionAttention(world,{originDate,targetDate:"2026-02-20"});
  const rows=plan.selected.map(row=>({...row,originDate}));
  const receipt=createApplicationReceipt();
  noteReceipt(receipt,"adjusted","Unrelated note");
  refreshElectionCoverageReceipt(receipt,rows,world,"2026-02-20");
  assert.equal(receipt.notes.length,2);
  assert.match(receipt.notes[1].text,/No canonical resolution was applied/);
  const early={id:"early",date:"2026-02-10",title:"Earlier",impacts:{}};
  const reason="Emergency law";
  const resolution=datedEvent(change(world,"suspended",{status:"suspended",kind:"head-of-state",reason},"head-of-state",reason));
  const later={id:"later",date:"2026-02-20",title:"Later",impacts:{}};
  const full=applyEventImpactsToWorld({world,events:[early,resolution,later],requirePoliticalActorOps:true}).world;
  refreshElectionCoverageReceipt(receipt,rows,full,"2026-02-20");
  assert.deepEqual(receipt.notes.map(n=>n.text),["Unrelated note"]);
  const journal=journalTurn({events:[early,resolution,later],electionAttention:rows,receipt});
  const cut=truncateTurn(journal,1,{originDate});
  assert.deepEqual(cut.result.electionAttention,rows);
  const prefix=applyEventImpactsToWorld({world,events:cut.result.events,requirePoliticalActorOps:true}).world;
  refreshElectionCoverageReceipt(receipt,cut.result.electionAttention,prefix,cut.closingDate);
  assert.equal(receipt.notes.length,1);
  const afterDeadline={id:"after",date:"2026-02-16",title:"After",impacts:{}};
  const dueCut=truncateTurn(journalTurn({events:[early,afterDeadline,{...resolution,date:"2026-02-18"}],electionAttention:rows}),2,{originDate});
  refreshElectionCoverageReceipt(receipt,dueCut.result.electionAttention,world,dueCut.closingDate);
  assert.equal(receipt.notes.length,2);
  assert.equal(outstandingElectionObligations(rows,full,"2026-02-20").length,0);
  const dissolved=structuredClone(world);dissolved.polityOverrides.Country.status="dissolved";
  assert.equal(outstandingElectionObligations(rows,dissolved,"2026-02-20").length,0);
});

test("A3c applied explicit election resolutions require exact surviving source operations",()=>{
  const world=electionWorld(),reason="Emergency law";
  const source=datedEvent(change(world,"suspended",{status:"suspended",kind:"head-of-state",reason},"head-of-state",reason));
  assert.doesNotThrow(()=>verifyElectionResolutionSources([source],[structuredClone(source)]));
  assert.throws(()=>verifyElectionResolutionSources([source],[]),/lost its canonical source event/);
  const tampered=structuredClone(source);tampered.impacts.politicalActorOps[0].argsJson=JSON.stringify({...JSON.parse(source.impacts.politicalActorOps[0].argsJson),electionResolution:{...JSON.parse(source.impacts.politicalActorOps[0].argsJson).electionResolution,reason:"Different"}});
  assert.throws(()=>verifyElectionResolutionSources([source],[tampered]),/lost its canonical source event/);
  assert.doesNotThrow(()=>verifyElectionResolutionSources([],[]));
});
