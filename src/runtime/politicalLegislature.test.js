import test from "node:test";
import assert from "node:assert/strict";
import { assessPoliticalLegislativeCoverage } from "./politicalLegislature.js";
import { normalizePoliticalActorRecord } from "./politicalActors.js";
import { advancePoliticalActorPreview } from "./politicalEventPreview.js";
import { applyEventImpactsToWorld } from "./gameState.js";
import { electionDateWindow, electionObligationOf } from "./electionSchedule.js";
const actor = () => ({polityKey:"Republic", government:{form:"Republic",legislatureSeats:100,legislatureVacancies:2,legislatureIndependentSeats:3}, politicalSystem:{type:"parliamentary_republic",representation:"electoral"},parties:[{id:"a",name:"A Party",seats:95}]});
const world = () => ({polityOverrides:{Republic:{code:"Republic",name:"Republic"}},politicalActors:{byPolity:{Republic:actor()}}});
const op=(op,args)=>({op,polityKey:"Republic",argsJson:JSON.stringify(args)});
const event=(ops)=>({id:"seats",date:"2026-02-01",title:"Seat change",description:"Seat change",impacts:{politicalActorOps:ops}});
test("known vacancies and non-party independents account for seats without assigning popularity",()=>{
  const a=actor();
  assert.equal(assessPoliticalLegislativeCoverage(a).status,"accounted");
  assert.equal(assessPoliticalLegislativeCoverage(a).recorded,100);
  delete a.government.legislatureVacancies;
  assert.equal(assessPoliticalLegislativeCoverage(a).vacantSeats,null);
  assert.equal(assessPoliticalLegislativeCoverage(a).unaccounted,2);
  a.government.legislatureVacancies=0;
  assert.equal(normalizePoliticalActorRecord(a).government.legislatureVacancies,0);
  assert.equal(assessPoliticalLegislativeCoverage(a).unaccounted,2);
});
test("event preview and commit reject overcapacity but permit an atomic reallocation",()=>{
  const base=world(), before=structuredClone(base);
  const increase=op("update-party",{partyId:"a",patch:{seats:98}});
  const settle=op("set-government",{patch:{legislatureVacancies:0,legislatureIndependentSeats:2}});
  const commit=events=>applyEventImpactsToWorld({world:base,events,requirePoliticalActorOps:true}).world;
  assert.throws(()=>advancePoliticalActorPreview(base,[event([increase])]),/exceed legislature capacity/);
  assert.throws(()=>commit([event([increase])]),/exceed legislature capacity/);
  const preview=advancePoliticalActorPreview(base,[event([increase,settle])]);
  assert.deepEqual(preview.politicalActors,commit([event([increase,settle])]).politicalActors);
  assert.equal(assessPoliticalLegislativeCoverage(preview.politicalActors.byPolity.Republic).recorded,100);
  assert.deepEqual(base,before);
});
test("exact authored English election dates become obligations without guessing ambiguous dates",()=>{
  assert.equal(electionObligationOf({nextElection:"3rd October 2026"}).earliestDate,"2026-10-03");
  assert.equal(electionDateWindow("29th February 2028").earliestDate,"2028-02-29");
  for(const date of ["3th October 2026","29th February 2026","Around October 2026","11st October 2026"])assert.equal(electionDateWindow(date),null);
});
test("held legislative election must explicitly retire or update old independent and vacancy counts",()=>{
  const base=world();
  const gov=base.politicalActors.byPolity.Republic.government;
  gov.nextElection={status:"scheduled",kind:"legislative",earliestDate:"2026-02-01",latestDate:"2026-02-01"};
  const electionResolution={id:electionObligationOf(gov).id,outcome:"held",kind:"legislative",reason:"Election held"};
  const patch={nextElection:{status:"unknown",kind:"legislative",reason:"Next date not established"}};
  assert.throws(()=>advancePoliticalActorPreview(base,[event([op("set-government",{patch,electionResolution})])]),/legislatureVacancies|legislatureIndependentSeats/);
  const next=advancePoliticalActorPreview(base,[event([op("set-government",{patch:{...patch,legislatureVacancies:null,legislatureIndependentSeats:0},electionResolution})])]);
  assert.equal(next.politicalActors.byPolity.Republic.government.legislatureVacancies,undefined);
  assert.equal(next.politicalActors.byPolity.Republic.government.legislatureIndependentSeats,0);
});

test("secondary party compilation cannot overfill a chamber with explicit extra seats",async()=>{
  const {foldLandscapeIntoActor}=await import("./politicalLandscapeFold.js");
  const base=actor(), snapshot=structuredClone(base);
  const compiled={government:"Republic",legislatureSeats:100,parties:[{nameEn:"A Party",role:"governing",seats:100}]};
  assert.throws(()=>foldLandscapeIntoActor(base,compiled),/exceed legislature capacity/);
  assert.deepEqual(foldLandscapeIntoActor(base,compiled,{newer:true}),snapshot);
  assert.deepEqual(base,snapshot);
});
