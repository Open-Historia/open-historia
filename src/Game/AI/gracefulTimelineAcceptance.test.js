import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,applyEventImpactsToWorld,normalizeEvents} from "../../runtime/gameState.js";
import {getPoliticalProfile} from "../../runtime/politicalActors.js";
import {settleGeneratedPoliticalEvent} from "./politicalClaimRepair.js";
import {preparePoliticalClaimContext} from "./politicalImpactCompleteness.js";
import {prepareJumpAnswer} from "./jumpAnswerPipeline.js";
import {salvageTaskAnswer} from "./answerImpactOps.js";
import {validateGameplayPayload} from "./gameplaySchemas.js";
import {settleGeneratedStorylineUpdates,validateWorldStorylinePayload} from "./nativeWorldDirector.js";
import {reconcileScriptedEventBindings,validateScriptedEventBindings} from "./worldDirection.js";
import {ensureScriptedEventsWithImpacts} from "./scriptedEventImpacts.js";
import {prepareNativeScriptedOutcomes,bindNativeScriptedOutcomes,verifyNativeScriptedOutcomes,verifyNativeScriptedRecords} from "./scriptedNativeOutcomes.js";
import {giveSegmentEventIds} from "./ledgerPins.js";
import {decodeRelationUpdates} from "./nativeDiplomaticDirector.js";
import {resetPoliticalOutcomeAnnotations} from "./timelineConsequenceCorrection.js";
import {settleOrders} from "./playerFocus.js";
const date="2026-01-03", country="Test Republic", other="Other Republic";
const world=()=>normalizeWorldState({customRegions:true,ownerCodes:[country,other],polityOverrides:{[country]:{code:country,name:country,status:"active"},[other]:{code:other,name:other,status:"active"}},politicalActors:{byPolity:{[country]:{
 polityKey:country,politicalSystem:{type:"presidential_republic",representation:"electoral"},government:{form:"Republic",headOfState:"Outgoing Person",headOfGovernment:"Outgoing Person",nextElection:"2030-03-14",legislatureSeats:100,legislatureVacancies:0,rulingPartyIds:["party-a"]},
 parties:[{id:"party-a",name:"Ruling Party",seats:60,support:{percent:60}},{id:"party-b",name:"Opposition Party",shortName:"OPP",seats:40,support:{percent:40}}],powerBlocs:[{id:"governing-core",name:"Governing core",leader:"Outgoing Person"}],traits:{pragmatism:40}
},[other]:{polityKey:other,government:{form:"Republic",headOfState:"Other Leader"}}}}});
const pack=(op,args,polityKey=country)=>({op,polityKey,argsJson:JSON.stringify(args)});
const event=(ops=[],extra={})=>({id:"e1",date,title:"Developments",description:"A complete development.",impacts:{politicalActorOps:ops},...extra});
const actor=(w,c=country)=>getPoliticalProfile(w,c);
const name=x=>typeof x==="string"?x:x?.name;
const commit=(base,events,requirements=[])=>applyEventImpactsToWorld({world:base,events,requirePoliticalActorOps:true,scriptedPoliticalOutcomes:requirements});

test("reported GLM wire errors cannot erase valid election, party or independent leader changes",()=>{
 const base=world(),before=JSON.stringify(base);
 const e=event([
  pack("update-party",{partyId:"nonexistent",patch:{seats:5}}),
  pack("set-government",{patch:{nextElection:{status:"scheduled",kind:"presidential",earliestDate:"2026-01-31",latestDate:"2026-01-31"}}}),
  pack("set-party-leader",{partyId:"OPP",leader:{name:"New Chair"}}),
  pack("set-power-bloc-influence",{blocId:"governing-core"}),
  pack("replace-leader",{office:"headOfState",leader:{name:"Incoming Person"}}),
  pack("replace-leader",{office:"headOfGovernment",leader:{name:"Incoming Person"}}),
  pack("set-traits",{patch:{pragmatism:75}}),
  pack("replace-leader",{office:"headOfState",leader:{name:"Independent Successor"}},other)
 ]);
 const settled=settleGeneratedPoliticalEvent(base,e);
 assert.equal(settled.refused.length,2,JSON.stringify(settled.refused));
 assert.equal(settled.operations.length,6);
 assert.equal(JSON.stringify(base),before);
 e.impacts.politicalActorOps=settled.operations;
 const applied=commit(base,[e]).world;
 assert.equal(actor(applied).government.nextElection.kind,"head-of-state");
 assert.equal(actor(applied).government.nextElection.earliestDate,"2026-01-31");
 assert.equal(name(actor(applied).parties.find(p=>p.id==="party-b").leader),"New Chair");
 assert.equal(name(actor(applied).government.headOfState),"Incoming Person");
 assert.equal(name(actor(applied).government.headOfGovernment),"Incoming Person");
 assert.equal(name(actor(applied,other).government.headOfState),"Independent Successor");
 assert.equal(actor(applied).traits.pragmatism,75);
 assert.equal(name(actor(applied).powerBlocs[0].leader),"Outgoing Person","no speculative bloc leader write");
});

test("author-specified legacy succession survives a malformed generated political write",()=>{
 const base=world(),e=event([pack("set-power-bloc-influence",{blocId:"governing-core"})]);
 const settled=settleGeneratedPoliticalEvent(base,e,{authoredChanges:[{operation:"update",code:country,stats:{leader:"Incoming Person"}}]});
 assert.equal(settled.refused.length,1);
 e.impacts.politicalActorOps=settled.operations;
 const applied=commit(base,[e]).world;
 assert.equal(name(actor(applied).government.headOfState),"Incoming Person");
 assert.equal(name(actor(applied).government.headOfGovernment),"Incoming Person");
 assert.equal(name(actor(applied).powerBlocs[0].leader),"Outgoing Person");
});

test("missing and repeated bindings do not defeat authored seats or unrelated native writes",()=>{
 const base=world();
 const beats=[{id:"scripted-unique-parties-abc",date,title:"Election",text:"Election result.",impactRows:[{type:"set_party_seats",polity:country,partyId:"party-a",seats:"55"},{type:"set_party_seats",polity:country,partyId:"party-b",seats:"45"}]},{id:"scripted-other-def",date:"2026-01-04",title:"Another milestone",text:"Another milestone."}];
 const events=[event([pack("update-party",{partyId:"nonexistent",patch:{seats:1}}),pack("replace-leader",{office:"headOfState",leader:{name:"Independent Successor"}},other)],{scriptedBeat:"scripted-unique-parties"}),event([],{id:"e2",title:"Follow-up",date:"2026-01-04",scriptedBeat:beats[0].id}),event([],{id:"e3",title:"Ordinary news",scriptedBeat:"unrecognized"})];
 const notes=reconcileScriptedEventBindings(events,beats);
 assert.ok(notes.length>=3);
 const result=ensureScriptedEventsWithImpacts(events,beats);
 assert.equal(result.inserted.length,1);
 assert.equal(result.events.length,4);
 assert.equal(validateScriptedEventBindings(result.events,beats),"");
 const candidate={events:result.events};giveSegmentEventIds(candidate.events);
 const req=prepareNativeScriptedOutcomes(beats,base);
 const bound=bindNativeScriptedOutcomes(candidate,beats,req,base,{onPoliticalRefused:()=>{}});
 let current=base;
 for(const e of candidate.events){
  const settled=settleGeneratedPoliticalEvent(current,e,{scriptedNativeOutcomes:bound});
  current=settled.world;e.impacts.politicalActorOps=settled.operations;
 }
 verifyNativeScriptedRecords(bound,candidate,base);
 const applied=commit(base,candidate.events,bound);
 verifyNativeScriptedOutcomes(bound,applied.world,normalizeEvents(candidate.events),{appliedPoliticalOutcomes:applied.appliedScriptedPoliticalOutcomes});
 assert.equal(actor(applied.world).parties.find(p=>p.id==="party-a").seats,55);
 assert.equal(actor(applied.world).parties.find(p=>p.id==="party-b").seats,45);
 assert.equal(name(actor(applied.world,other).government.headOfState),"Independent Successor");
});

test("authored reference preflight refusal remains incomplete after main validation begins",()=>{
 const base=world();
 const beats=[{id:"authored-seats",date:"2026-01-04",title:"Election",text:"Election result.",impactRows:[{type:"set_party_seats",polity:country,partyId:"party-a",seats:"55"},{type:"set_party_seats",polity:country,partyId:"party-b",seats:"45"}]}];
 const e=event([pack("update-party",{partyId:"nonexistent",patch:{seats:1}})]);
 e.impacts.actionIds=["a"]; const quiet=event([],{id:"quiet",politicalOutcomeIncomplete:true});
 const candidate={events:[e,quiet,event([],{id:"authored",date:beats[0].date,scriptedBeat:beats[0].id})]};
 const refused=new Set();
 const bound=bindNativeScriptedOutcomes(candidate,beats,prepareNativeScriptedOutcomes(beats,base),base,{onPoliticalRefused:event=>refused.add(event.id)});
 assert.deepEqual([...refused],[e.id]);
 assert.deepEqual(e.impacts.politicalActorOps,[]);
 resetPoliticalOutcomeAnnotations(candidate.events,refused);
 assert.equal(e.politicalOutcomeIncomplete,true);
 assert.equal(quiet.politicalOutcomeIncomplete,undefined);
 assert.equal(settleOrders([{id:"a",kind:"action",status:"planned"}],normalizeEvents(candidate.events))[0].status,"planned");
 verifyNativeScriptedRecords(bound,candidate,base);
 const applied=commit(base,candidate.events,bound);
 assert.equal(actor(applied.world).parties.find(p=>p.id==="party-a").seats,55);
 assert.equal(actor(applied.world).parties.find(p=>p.id==="party-b").seats,45);
});

test("inapplicable generated seat batch leaves parliament intact, independent country survives",()=>{
 const base=world(),e=event([pack("update-party",{partyId:"party-b",patch:{seats:95}}),pack("replace-leader",{office:"headOfState",leader:{name:"Independent Successor"}},other)]);
 const settled=settleGeneratedPoliticalEvent(base,e);
 assert.equal(settled.refused.length,1);
 e.impacts.politicalActorOps=settled.operations;
 const applied=commit(base,[e]).world;
 assert.equal(actor(applied).parties.find(p=>p.id==="party-b").seats,40);
 assert.equal(name(actor(applied,other).government.headOfState),"Independent Successor");
});

test("Haze's mixed stats and claim representations recover before schema; malformed claims do not erase valid siblings",()=>{
 const rows=[{key:"nationalStability",kind:"index",nativeMetric:"nationalStability"},{key:"internalSecurity",kind:"index",nativeMetric:"internalSecurity"},{key:"economicIndependence",kind:"index",nativeMetric:"economicIndependence"},{key:"energyAutonomy",kind:"index",nativeMetric:"energyAutonomy"},{key:"internationalReputation",kind:"index",minimum:0,maximum:100}];
 const raw={events:[{date,title:"Development",description:"Complete event.",impacts:{politicalClaims:["Islamic Union~election"],polityChanges:[{operation:"update",code:country,stats:{customStats:{nationalStability:51,economicIndependence:33,energyAutonomy:60},internalSecurity:17,indices:{internationalReputation:35},military:{nonsense:1}}}]}}],stopDate:"2026-01-12",summary:"Developments.",clearActions:false,politicalClaims:"bad claim"};
 const {payload}=prepareJumpAnswer("jumpForward",raw,{customTurnRows:rows});
 const checked=salvageTaskAnswer("jumpForward",payload,v=>validateGameplayPayload("jumpForward",v,{customTurnRows:rows}));
 assert.equal(checked.valid,true,checked.error);
 assert.deepEqual(checked.value.events[0].impacts.polityChanges[0].stats,{stability:51,indices:{economicIndependence:33,energyAutonomy:60,internalSecurity:17},customStats:{internationalReputation:35}});
 const claims=preparePoliticalClaimContext(checked.value,{partial:true});
 assert.equal(claims.error,"");assert.equal(claims.ignored.length,1);
 assert.deepEqual(claims.byEvent.get(checked.value.events[0]),[{polityKey:"Islamic Union",effects:["election"]}]);
 assert.equal(decodeRelationUpdates("United States~Eurasian Federation~-80~hostile~2,3")[0].summary,"");
 assert.deepEqual(decodeRelationUpdates("United States~Eurasian Federation~-80~hostile~2,3")[0].eventIndexes,[1,2]);
 assert.equal(decodeRelationUpdates("A~B~-10~neutral~Description")[0].summary,"Description");
});

test("an invalid storyline status is omitted while independent valid row remains",()=>{
 const candidate={events:[event()],storylineUpdates:[{id:"bad",status:"activeS",state:"Invalid update",eventIndexes:[0]},{id:"good",status:"active",state:"A valid state",eventIndexes:[0]}]};
 const options={enforceAntiStasis:false,enforceSelectedCoverage:false,originDate:date,stopDate:"2026-01-12"};
 const rejected=settleGeneratedStorylineUpdates(candidate,options);
 assert.equal(rejected.length,1);
 assert.equal(rejected[0].id,"bad");
 assert.deepEqual(candidate.storylineUpdates.map(r=>r.id),["good"]);
 assert.equal(validateWorldStorylinePayload(candidate,options),"");
});

test("STATS8-005: authored singular succession follows the same titled executive even in a personalist regime, but never invents a bloc successor",()=>{
 const base=world(),p=actor(base);
 p.politicalSystem.type="personalist_regime";
 p.government.headOfState={name:"Outgoing Person",title:"President",id:"old-president"};
 p.government.headOfGovernment={name:"Outgoing Person",title:"President",id:"old-president"};
 const authoredChanges=[{operation:"update",code:country,stats:{leader:"Incoming Person"}}];
 const e=event([pack("replace-leader",{office:"headOfState",leader:"Incoming Person"})]);
 const frozen=JSON.stringify(base);const settled=settleGeneratedPoliticalEvent(base,e,{authoredChanges});
 assert.equal(JSON.stringify(base),frozen);assert.deepEqual(settled.refused,[]);
 assert.equal(settled.operations.length,2);e.impacts.politicalActorOps=settled.operations;
 const actual=commit(base,[e]).world;
 assert.equal(name(actor(actual).government.headOfState),"Incoming Person");
 assert.equal(name(actor(actual).government.headOfGovernment),"Incoming Person");
 assert.equal(name(actor(actual).powerBlocs[0].leader),"Outgoing Person");
 const variants=[
   {holder:{name:"Outgoing Person",title:"Prime Minister",id:"old-president"}},
   {holder:{name:"Outgoing Person",title:"President",id:"different-person"}},
   {holder:"Outgoing Person"},
   {holder:p.government.headOfGovernment,ops:[pack("replace-leader",{office:"headOfGovernment",leader:"Outgoing Person"})]},
   {holder:p.government.headOfGovernment,ops:[pack("set-government",{patch:{headOfGovernment:null}})]},
   {holder:p.government.headOfGovernment,ops:[pack("set-government",{patch:{form:"Provisional council"}})]},
 ];
 for(const v of variants){
   const b=structuredClone(base);actor(b).government.headOfGovernment=v.holder;
   const proposed=event([pack("replace-leader",{office:"headOfState",leader:"Incoming Person"}),...(v.ops||[])]);
   const result=settleGeneratedPoliticalEvent(b,proposed,{authoredChanges});
   assert.equal(result.operations.length,proposed.impacts.politicalActorOps.length,JSON.stringify(v));
   assert.notEqual(name(actor(result.world).government.headOfGovernment),"Incoming Person");
 }
 const generatedOnly=settleGeneratedPoliticalEvent(base,event([pack("replace-leader",{office:"headOfState",leader:"Incoming Person"})]));
 assert.equal(name(actor(generatedOnly.world).government.headOfGovernment),"Outgoing Person","no speculative promotion without authored authority");
});

test("STATS9 P05: incomplete held legislative closure is withheld, not the turn; admitted peers replay normally",()=>{
 const base=world(),gov=actor(base).government;
 gov.nextElection={status:"scheduled",kind:"legislative",earliestDate:date,latestDate:date};
 const prior=structuredClone(gov.nextElection),before=JSON.stringify(base);
 const resolution={id:"election:legislative:"+date+".."+date,kind:"legislative",outcome:"held",reason:"Result"};
 const held=pack("set-government",{patch:{nextElection:{status:"unknown",kind:"unspecified",reason:"Next date unknown"},legislatureVacancies:0},electionResolution:resolution});
 const support=pack("set-party-support",{partyId:"party-a",percent:55});
 const otherOp=pack("replace-leader",{office:"headOfState",leader:"Independent Successor"},other);
 const seats=[pack("update-party",{partyId:"party-a",patch:{seats:55}}),pack("update-party",{partyId:"party-b",patch:{seats:45}})];
 for(const ops of [[held,support,otherOp],[support,held,otherOp]]){
  const e=event(ops);e.impacts.actionIds=["a"];
  const original=JSON.stringify(e),settled=settleGeneratedPoliticalEvent(base,e);
  assert.deepEqual(settled.operations,[support,otherOp]);
  assert.equal(settled.refused.length,1);
  assert.deepEqual(settled.refused[0].source,held);
  assert.equal(JSON.stringify(e),original);
  assert.deepEqual(actor(settled.world).government.nextElection,prior);
  e.politicalOutcomeIncomplete=Boolean(settled.refused.length);e.impacts.politicalActorOps=settled.operations;
  const applied=commit(base,[e]).world;
  assert.deepEqual(actor(applied).government.nextElection,prior);
  assert.equal(actor(applied).parties[0].support.percent,55);
  assert.equal(name(actor(applied,other).government.headOfState),"Independent Successor");
  assert.equal(settleOrders([{id:"a",kind:"action",status:"planned"}],normalizeEvents([e]))[0].status,"planned");
 }
 for(const ops of [[held,...seats,otherOp],[...seats,held,otherOp]]){
  const e=event(ops),settled=settleGeneratedPoliticalEvent(base,e);
  assert.equal(settled.refused.length,0,JSON.stringify(settled.refused));
  assert.deepEqual(settled.operations,ops);
  e.impacts.politicalActorOps=settled.operations;
  const applied=commit(base,[e]).world;
  assert.equal(actor(applied).government.nextElection.status,"unknown");
  assert.deepEqual(actor(applied).parties.map(p=>p.seats),[55,45]);
 }
 const invalid=pack("update-party",{partyId:"missing",patch:{seats:50}});
 const settled=settleGeneratedPoliticalEvent(base,event([held,invalid,otherOp]));
 assert.deepEqual(settled.operations,[otherOp]);
 assert.equal(settled.refused.length,2);
 assert.deepEqual(actor(settled.world).government.nextElection,prior);
 assert.equal(JSON.stringify(base),before);
});

test("STATS9 P05: generated legislative closure requires admitted results, including unknown-chamber representation, without changing historical replay",()=>{
 const base=world(),gov=actor(base).government;
 const prior={status:"scheduled",kind:"legislative",earliestDate:date,latestDate:date};
 gov.nextElection=prior;
 const res={id:"election:legislative:"+date+".."+date,kind:"legislative",outcome:"held",reason:"Result"};
 const successor={status:"unknown",kind:"unspecified",reason:"Not established"};
 const held=pack("set-government",{patch:{nextElection:successor,legislatureVacancies:0},electionResolution:res});
 // Existing history replays exactly; the new admission rule applies to generated candidates.
 const historic=commit(base,[event([held])]).world;
 assert.deepEqual(actor(historic).government.nextElection,successor);
 // Without a known chamber capacity, the existing completeness contract
 // permits an explicit quantified result rather than inventing seats.
 delete gov.legislatureSeats;delete gov.legislatureVacancies;
 const support=pack("set-party-support",{partyId:"party-a",percent:48});
 const unknown=settleGeneratedPoliticalEvent(base,event([held,support]));
 assert.equal(unknown.refused.length,0);
 assert.deepEqual(actor(unknown.world).government.nextElection,successor);
 const missing=settleGeneratedPoliticalEvent(base,event([held]));
 assert.equal(missing.operations.length,0);
 assert.equal(missing.refused.length,1);
 assert.deepEqual(actor(missing.world).government.nextElection,prior);
});
