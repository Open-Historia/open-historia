import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,applyEventImpactsToWorld,normalizeEvents} from "./gameState.js";
import {getPoliticalProfile} from "./politicalActors.js";
import {applyPoliticalActorOperation,validatePoliticalActorOperationShape} from "./politicalActorOps.js";
import {assessPoliticalLegislativeCoverage} from "./politicalLegislature.js";
import {advancePoliticalActorPreview} from "./politicalEventPreview.js";
import {settleGeneratedPoliticalEvent} from "../Game/AI/politicalClaimRepair.js";
import {missingLegislativeElectionResult,preparePoliticalClaimContext} from "../Game/AI/politicalImpactCompleteness.js";
import {buildTimelineConsequencePlan} from "../Game/AI/timelineConsequenceCorrection.js";
import {settleOrders} from "../Game/AI/playerFocus.js";
import {getGameplayTool,validateGameplayPayload} from "../Game/AI/gameplaySchemas.js";
const R="Republic",O="Other Republic";
const fixture=()=>normalizeWorldState({customRegions:true,ownerCodes:[R,O],polityOverrides:{[R]:{name:R,status:"active"},[O]:{name:O,status:"active"}},politicalActors:{byPolity:{[R]:{polityKey:R,politicalSystem:{type:"parliamentary_republic",representation:"electoral"},government:{form:"Republic",legislatureSeats:100,rulingPartyIds:["a"],approval:40},parties:[{id:"a",name:"First Party",seats:60,support:{percent:42}},{id:"b",name:"Second Party",seats:25},{id:"c",name:"Third Party",seats:5},{id:"unknown",name:"Unknown Party"}]},[O]:{polityKey:O,parties:[{id:"foreign",name:"Foreign Party",seats:10}]}}}});
const edge=(fromPartyId,toPartyId,seats)=>({fromPartyId,toPartyId,seats});
const pack=(op,args,polityKey=R)=>({op,polityKey,argsJson:JSON.stringify(args)});
const transfer=(transfers,newParties)=>pack("transfer-party-seats",{transfers,...(newParties?{newParties}:{})});
const event=(ops)=>({id:"transfer",date:"2026-02-01",title:"Deputies change parties",description:"First and Second Party deputies join the Third Party and form a new Civic Party.",impacts:{politicalActorOps:ops,actionIds:["act"]}});
const actor=w=>getPoliticalProfile(w,R);
const party=(w,id)=>actor(w).parties.find(p=>p.id===id);
const apply=(w,op)=>applyPoliticalActorOperation(w,{op:op.op,polityKey:op.polityKey,...JSON.parse(op.argsJson)});
test("multi-donor split and existing-party transfers are one atomic canonical write",()=>{
 const w=fixture(),before=structuredClone(w),coverage=assessPoliticalLegislativeCoverage(actor(w));
 const op=transfer([edge("a","c",3),edge("a","new",4),edge("b","new",6)],[{id:"new",name:"Civic Party",ideology:"Liberal",support:{percent:2}}]);
 assert.equal(validatePoliticalActorOperationShape({...JSON.parse(op.argsJson),op:op.op,polityKey:R},{allowNativeDerived:false}),"");
 const settled=settleGeneratedPoliticalEvent(w,event([op]));
 assert.deepEqual(settled.operations,[op]);assert.equal(settled.refused.length,0);
 const next=applyEventImpactsToWorld({world:w,events:normalizeEvents([event([op])]),requirePoliticalActorOps:true}).world;
 assert.deepEqual(next.politicalActors,settled.world.politicalActors);
 assert.deepEqual(next.politicalActors,advancePoliticalActorPreview(w,[event([op])]).politicalActors);
 assert.deepEqual(w,before);
 assert.deepEqual([party(next,"a").seats,party(next,"b").seats,party(next,"c").seats,party(next,"new").seats],[53,19,8,10]);
 assert.deepEqual(assessPoliticalLegislativeCoverage(actor(next)),coverage);
 assert.deepEqual(actor(next).government,actor(w).government);
 assert.deepEqual(party(next,"a").support,party(w,"a").support);
 assert.equal(party(next,"unknown").seats,undefined);
 assert.equal(party(next,"new").support.percent,2);
 assert.deepEqual(getPoliticalProfile(next,O),getPoliticalProfile(w,O));
 assert.equal(settleOrders([{id:"act",kind:"action",status:"planned"}],normalizeEvents([event([op])]))[0].status,"resolved");
});
test("invalid transfer batches leave all parties and seats unchanged; no implicit zero, aliases or incoming-seat borrowing",()=>{
 const bad=[
  transfer([]),transfer([edge("a","a",3)]),transfer([edge("a","b",0)]),transfer([edge("a","b",1.5)]),transfer([edge("a","b","3")]),
  transfer([edge("a","b",3),edge("a","foreign",1)]),transfer([edge("unknown","b",1)]),transfer([edge("a","unknown",1)]),
  transfer([edge("First Party","b",1)]),transfer([edge("a","b",30),edge("a","c",31)]),
  transfer([edge("a","b",3),edge("a","b",3)]),transfer([edge("a","b",60),edge("b","c",26)]),
  transfer([edge("a","new",1)],[{id:"new",name:"Civic",seats:0}]),
  transfer([edge("a","new",1)],[{id:"new",name:"First Party"}]),
  transfer([edge("a","new",1)],[{id:"new",name:"Civic",ruling:true}]),
  transfer([edge("a","b",1)],[{id:"new",name:"Civic"}]),
  transfer([edge("new","b",1)],[{id:"new",name:"Civic"}]),
  pack("transfer-party-seats",{transfers:[edge("a","b",1)],extra:true}),
 ];
 for(const op of bad){const w=fixture(),before=structuredClone(w),result=apply(w,op);assert.equal(result.applied,false,JSON.stringify(op));assert.deepEqual(w,before);}
});
test("a refused transfer uses graceful admission, not a fatal skip or extra repair",()=>{
 const w=fixture(),before=structuredClone(w),bad=transfer([edge("a","b",61)]),valid=pack("set-party-support",{partyId:"a",percent:44}),peer=pack("set-party-support",{partyId:"foreign",percent:20},O);
 const e=event([bad,valid,peer]),result=settleGeneratedPoliticalEvent(w,e);
 assert.deepEqual(result.operations,[valid,peer]);assert.equal(result.refused.length,1);
 assert.equal(party(result.world,"a").seats,60);
 const accepted={...e,politicalOutcomeIncomplete:true,impacts:{...e.impacts,politicalActorOps:result.operations}};
 const next=applyEventImpactsToWorld({world:w,events:[accepted],requirePoliticalActorOps:true}).world;
 assert.deepEqual(next.politicalActors,result.world.politicalActors);
 assert.equal(settleOrders([{id:"act",kind:"action",status:"planned"}],normalizeEvents([accepted]))[0].status,"planned");
 assert.deepEqual(w,before);
 const c={events:[e]},plan=buildTimelineConsequencePlan(c,w,preparePoliticalClaimContext(c));
 assert.equal(plan.targets.length,0);
});
test("native seat transfers never stand in for election results and are optional in the existing transport",()=>{
 const w=fixture(),op=transfer([edge("a","b",3)]);
 assert.equal(missingLegislativeElectionResult(actor(w),[op]),true);
 for(const task of ["jumpForward","autoJumpForward"]){
  const payload={events:[event([op])],stopDate:"2026-02-01",summary:"Transfer"};
  assert.equal(validateGameplayPayload(task,payload).valid,true,JSON.stringify(validateGameplayPayload(task,payload)));
  const legacy={events:[event([pack("update-party",{partyId:"a",patch:{seats:57}})])],stopDate:"2026-02-01",summary:"Legacy"};
  assert.equal(validateGameplayPayload(task,legacy).valid,true);
 }
});
test("existing absolute seat writes and dissolutions retain priority over overlapping optional transfers",()=>{
 const w=fixture(),absolute=pack("update-party",{partyId:"a",patch:{seats:58}});
 for(const ops of [[transfer([edge("a","b",3)]),absolute],[absolute,transfer([edge("a","b",3)])]]){
  const settled=settleGeneratedPoliticalEvent(w,event(ops));
  assert.deepEqual(settled.operations,[absolute]);assert.equal(party(settled.world,"a").seats,58);assert.equal(party(settled.world,"b").seats,25);
 }
});

test("new receiving parties cannot implicitly resolve previously unresolved governing membership",()=>{
 const w=fixture(),a=actor(w);
 a.government.rulingParties.push("Civic Party");
 const before=structuredClone(w),op=transfer([edge("a","new",3)],[{id:"new",name:"Civic Party"}]);
 const result=apply(w,op);
 assert.equal(result.applied,false);assert.match(result.error,/membership/);assert.deepEqual(w,before);
});
test("overlapping new transfers and lifecycle operations preserve independent legacy writes",()=>{
 const w=fixture(),peer=pack("set-party-support",{partyId:"a",percent:44});
 const dissolve=pack("dissolve-party",{partyId:"b"});
 const create=pack("create-party",{party:{id:"new",name:"Civic Party",seats:0}});
 for(const [ops,expected] of [
  [[transfer([edge("a","b",3)]),transfer([edge("b","c",1)]),peer],[peer]],
  [[transfer([edge("a","b",3)]),dissolve,peer],[dissolve,peer]],
  [[transfer([edge("a","new",3)],[{id:"new",name:"Civic Party"}]),create,peer],[create,peer]],
 ]){
  const settled=settleGeneratedPoliticalEvent(w,event(ops));
  assert.deepEqual(settled.operations,expected);assert.equal(party(settled.world,"a").seats,60);
 }
 // Absolute seat assignment remains valid even when the new transfer
 // would make the combined event exceed a fully accounted legislature.
 const accounted=fixture();actor(accounted).government.legislatureVacancies=10;
 const absolute=pack("update-party",{partyId:"a",patch:{seats:60}});
 const settled=settleGeneratedPoliticalEvent(accounted,event([transfer([edge("a","b",3)]),absolute,peer]));
 assert.deepEqual(settled.operations,[absolute,peer]);
 assert.equal(assessPoliticalLegislativeCoverage(actor(settled.world)).recorded,100);
});

const merger=(transfers,dissolvePartyIds,governmentMembership,newParties)=>pack("transfer-party-seats",{
 transfers,dissolvePartyIds,...(governmentMembership?{governmentMembership}:{}),...(newParties?{newParties}:{})
});
test("atomic merger transfers all seats, removes only named donors, explicitly settles governing membership",()=>{
 const w=fixture(),before=structuredClone(w),coverage=assessPoliticalLegislativeCoverage(actor(w));
 const op=merger([edge("a","new",60),edge("b","new",25)],["a","b"],{rulingPartyIds:["new"],coalitionPartyIds:[]},[{id:"new",name:"Unified Party"}]);
 const e=event([op]),settled=settleGeneratedPoliticalEvent(w,e);
 assert.deepEqual(settled.operations,[op]);assert.equal(settled.refused.length,0);
 const next=applyEventImpactsToWorld({world:w,events:normalizeEvents([e]),requirePoliticalActorOps:true}).world;
 assert.deepEqual(next.politicalActors,settled.world.politicalActors);
 assert.deepEqual(next.politicalActors,advancePoliticalActorPreview(w,[e]).politicalActors);
 assert.equal(party(next,"a"),undefined);assert.equal(party(next,"b"),undefined);assert.equal(party(next,"new").seats,85);
 assert.equal(party(next,"new").support,undefined);assert.equal(party(next,"new").leader,undefined);
 assert.deepEqual(actor(next).government.rulingPartyIds,["new"]);assert.deepEqual(actor(next).government.coalitionPartyIds,[]);
 assert.equal(actor(next).government.approval,undefined);
 assert.deepEqual(assessPoliticalLegislativeCoverage(actor(next)),coverage);
 assert.deepEqual(w,before);
});
test("opposition merger leaves government intact; surviving coalition members are not silently reassigned",()=>{
 const w=fixture();actor(w).government.coalitionPartyIds=["c"];
 const op=merger([edge("b","c",25)],["b"]);
 const next=structuredClone(w),r=apply(next,op);assert.equal(r.applied,true,r.error);
 assert.equal(party(next,"b"),undefined);assert.equal(party(next,"c").seats,30);
 assert.deepEqual(actor(next).government.rulingPartyIds,["a"]);assert.deepEqual(actor(next).government.coalitionPartyIds,["c"]);
 assert.equal(actor(next).government.approval,40);
});
test("incomplete or overreaching mergers refuse atomically without inventing allocation or government",()=>{
 const bad=[
  merger([edge("a","b",59)],["a"],{rulingPartyIds:["b"],coalitionPartyIds:[]}),
  merger([edge("a","b",60)],["a"]),
  merger([edge("a","b",60)],["a"],{rulingPartyIds:["a"],coalitionPartyIds:[]}),
  merger([edge("a","b",60)],["a"],{rulingPartyIds:["c"],coalitionPartyIds:[]}),
  merger([edge("a","b",60)],["a"],{rulingPartyIds:["b"],coalitionPartyIds:["b"]}),
  merger([edge("a","b",60)],["a"],{rulingPartyIds:["b"],coalitionPartyIds:[],approval:90}),
  merger([edge("a","b",60)],["a","a"],{rulingPartyIds:["b"],coalitionPartyIds:[]}),
  merger([edge("a","b",60)],["a","unknown"],{rulingPartyIds:["b"],coalitionPartyIds:[]}),
  merger([edge("a","b",60),edge("b","c",25)],["a","b"],{rulingPartyIds:["c"],coalitionPartyIds:[]}),
  merger([edge("a","b",60)],["a"],{rulingPartyIds:["Second Party"],coalitionPartyIds:[]}),
  merger([edge("b","c",25)],["b"],{rulingPartyIds:["c"],coalitionPartyIds:[]}),
 ];
 for(const op of bad){const w=fixture(),before=structuredClone(w),r=apply(w,op);assert.equal(r.applied,false,JSON.stringify(op));assert.deepEqual(w,before);}
 const w=fixture();actor(w).government.coalitionPartyIds=["c"];
 const before=structuredClone(w);
 assert.equal(apply(w,merger([edge("a","b",60)],["a"],{rulingPartyIds:["b"],coalitionPartyIds:[]})).applied,false);
 assert.deepEqual(w,before);
});
test("invalid merger leaves independent operations playable and no extra correction target",()=>{
 const w=fixture(),bad=merger([edge("a","b",59)],["a"],{rulingPartyIds:["b"],coalitionPartyIds:[]}),valid=pack("set-party-support",{partyId:"a",percent:44});
 const e=event([bad,valid]),settled=settleGeneratedPoliticalEvent(w,e);
 assert.deepEqual(settled.operations,[valid]);assert.equal(settled.refused.length,1);assert.equal(party(settled.world,"a").seats,60);
 const c={events:[e]},plan=buildTimelineConsequencePlan(c,w,preparePoliticalClaimContext(c));
 assert.equal(plan.targets.length,0);
 const accepted={...e,politicalOutcomeIncomplete:true,impacts:{...e.impacts,politicalActorOps:settled.operations}};
 const next=applyEventImpactsToWorld({world:w,events:[accepted],requirePoliticalActorOps:true}).world;
 assert.deepEqual(next.politicalActors,settled.world.politicalActors);
 assert.equal(settleOrders([{id:"act",kind:"action",status:"planned"}],normalizeEvents([accepted]))[0].status,"planned");
});

test("explicit merger membership satisfies coalition claims without inventing elections",()=>{
 const w=fixture(),op=merger([edge("a","b",60)],["a"],{rulingPartyIds:["b"],coalitionPartyIds:[]});
 const e=event([op]),candidate={events:[e],politicalClaims:"1~"+R+"~coalition,parties"};
 const plan=buildTimelineConsequencePlan(candidate,w,preparePoliticalClaimContext(candidate));
 assert.equal(plan.targets.length,0);
 assert.equal(missingLegislativeElectionResult(actor(w),[op]),true);
 const pure=transfer([edge("a","b",3)]);
 const pureCandidate={events:[event([pure])],politicalClaims:"1~"+R+"~coalition"};
 // A mere transfer does not satisfy the governing-membership obligation.
 assert.equal(buildTimelineConsequencePlan(pureCandidate,w,preparePoliticalClaimContext(pureCandidate)).targets.length,1);
});
test("merger never discards unresolved government references, and separate membership writes retain priority",()=>{
 const w=fixture();actor(w).government.rulingParties.push("Unresolved incumbent");
 const before=structuredClone(w),op=merger([edge("a","b",60)],["a"],{rulingPartyIds:["b"],coalitionPartyIds:[]});
 const result=apply(w,op);assert.equal(result.applied,false);assert.deepEqual(w,before);
 const established=fixture(),coalition=pack("form-coalition",{rulingPartyIds:["b"],coalitionPartyIds:["c"]});
 for(const ops of [[op,coalition],[coalition,op]]){
  const settled=settleGeneratedPoliticalEvent(established,event(ops));
  assert.deepEqual(settled.operations,[coalition]);assert.equal(settled.refused.length,1);
  assert.equal(party(settled.world,"a").seats,60);assert.equal(party(settled.world,"b").seats,25);
 }
});

test("approval continuity stays native for pure transfers and opposition mergers; ruling-core replacement invalidates it",async()=>{
 const {governmentApprovalWindows}=await import("./governmentApproval.js");
 for(const [op,wanted] of [
  [transfer([edge("a","b",3)]),true],
  [merger([edge("b","c",25)],["b"]),true],
  [merger([edge("a","b",60)],["a"],{rulingPartyIds:["b"],coalitionPartyIds:[]}),false],
 ]){
  const before=fixture(),after=structuredClone(before);
  assert.equal(apply(after,op).applied,true);
  const e={...event([op]),id:"event-ai-r0003-20260201-001"};
  const result=governmentApprovalWindows({world:after,previousWorld:before,events:[e],fromDate:"2026-01-01",toDate:"2026-02-01",round:3});
  assert.equal(Object.hasOwn(result,R),wanted);
  assert.equal(actor(after).government.approval,wanted?40:undefined);
 }
});
