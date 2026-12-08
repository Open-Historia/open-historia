import test from "node:test";
import assert from "node:assert/strict";
import {buildScriptedBindingRepair,applyScriptedBindingRepair} from "./scriptedBindingRepair.js";
import {validateScriptedEventBindings} from "./worldDirection.js";
import {ensureScriptedEventsWithImpacts} from "./scriptedEventImpacts.js";
import {completeFixedJumpMetadata} from "./timelineDates.js";
import {validateGameplayPayload} from "./gameplaySchemas.js";
const beat={id:"authored-a",date:"2026-01-02",title:"Declaration",text:"A council declares its new transition timetable."};
const due=[beat,{id:"authored-b",date:"2026-01-04",text:"A charter is signed."}];
const event=(date,title,description,scriptedBeat,impacts={})=>({date,title,description,scriptedBeat,impacts});
const fixture=()=>[
 event("2026-01-02","Declaration","Council announces its timetable.",beat.id),
 event("2026-01-03","Response","Neighbouring government rejects the declaration.",beat.id),
 event("2026-01-04","Charter","A charter is signed.",due[1].id),
];
const reply=()=>({bindings:[{beatId:beat.id,eventNumber:1,relatedEvents:[2],reason:"The declaration is the authored telling; the rejection is a distinct consequence."}]});
test("duplicate authored binding correction preserves both events, impacts and object identity",()=>{
 const events=fixture(),refs=[...events],before=structuredClone(events);
 assert.match(validateScriptedEventBindings(events,due),/More than one/);
 const request=buildScriptedBindingRepair(events,due);
 assert.ok(request);assert.match(request.userMessage,/transition timetable/);
 assert.equal(applyScriptedBindingRepair(events,request,reply()),true);
 assert.equal(validateScriptedEventBindings(events,due),"");
 assert.equal(events[1].scriptedBeat,"");
 assert.deepEqual(events,[before[0],{...before[1],scriptedBeat:""},before[2]]);
 assert.ok(events.every((e,i)=>e===refs[i]));
 const applied=ensureScriptedEventsWithImpacts(events,due);
 assert.deepEqual(applied.inserted,[]);
 assert.equal(applied.events.length,3);
});
test("duplicate repair cannot claim missing, ineligible or repeated events or duplicate canonical operations",()=>{
 for(const bad of [
   fixture().slice(0,2),
   [...fixture(),event("2026-01-05","Unknown","Unrelated","not-due")],
   [fixture()[0],{...fixture()[0]},fixture()[2]],
   [event("2026-01-02","One","First.",beat.id,{actionIds:["same-action"]}),event("2026-01-03","Two","Second.",beat.id,{actionIds:["same-action"]}),fixture()[2]]
 ])assert.equal(buildScriptedBindingRepair(bad,due),null);
});
test("invalid binding corrections are rejected atomically",()=>{
 for(const change of [
  p=>p.bindings=[],
  p=>p.bindings[0].beatId="unknown",
  p=>p.bindings[0].eventNumber=3,
  p=>p.bindings[0].relatedEvents=[1],
  p=>p.bindings[0].relatedEvents=[],
  p=>p.bindings[0].reason="",
  p=>p.bindings[0].impacts={},
  p=>p.bindings.push(p.bindings[0])
 ]){
   const events=fixture(),before=JSON.stringify(events),request=buildScriptedBindingRepair(events,due),p=reply();change(p);
   assert.equal(applyScriptedBindingRepair(events,request,p),false);
   assert.equal(JSON.stringify(events),before);
 }
 const events=fixture(),request=buildScriptedBindingRepair(events,due);
 events[1].description="Different in-flight event.";
 assert.equal(applyScriptedBindingRepair(events,request,reply()),false);
});
test("fixed skip fills only absent engine-owned date and deterministic summary, with unchanged event refs",()=>{
 const events=fixture(),value={events},window={mode:"jump",originDate:"2026-01-01",targetDate:"2026-01-11"};
 const next=completeFixedJumpMetadata(value,window);
 assert.equal(next.stopDate,"2026-01-11");assert.equal(next.summary,"Declaration; Response; Charter");
 assert.equal(next.events,events);assert.equal(Object.hasOwn(value,"stopDate"),false);
 assert.equal(validateGameplayPayload("jumpForward",next).valid,true);
 assert.match(validateScriptedEventBindings(next.events,due),/More than one/);
 for(const w of [{...window,mode:"auto"},{...window,mode:undefined},{...window,targetDate:"bad"},{...window,targetDate:"2026-01-01"}]) assert.equal(completeFixedJumpMetadata(value,w),value);
 for(const bad of [{events:"[broken"},{events:[]},{events:[{...events[0],date:"2026-01-12"}]},{events:[{title:"Only title"}]}])assert.equal(completeFixedJumpMetadata(bad,window),bad);
 const explicit={...value,stopDate:"conflicting date",summary:null};
 assert.equal(completeFixedJumpMetadata(explicit,window),explicit);
});

test("selected outcome may occur after its authored parent; keep the parent and bind the actual outcome",()=>{
 const branch={...beat,parentText:"The council announces a transition.",text:"On the following day, the neighbouring government rejects the announcement."};
 const events=fixture(),before=structuredClone(events),request=buildScriptedBindingRepair(events,[branch,due[1]]);
 assert.ok(request);assert.match(request.systemPrompt,/not merely the parent announcement/);
 const result={bindings:[{beatId:beat.id,eventNumber:2,relatedEvents:[1],reason:"The selected outcome is the next-day response; the earlier declaration establishes the parent."}]};
 assert.equal(applyScriptedBindingRepair(events,request,result),true);
 assert.deepEqual(events,[{...before[0],scriptedBeat:""},before[1],before[2]]);
 assert.equal(validateScriptedEventBindings(events,[branch,due[1]]),"");
});

test("missing binding reconciliation binds selected outcomes atomically without moving or rewriting events",async()=>{
 const {buildMissingScriptedBindingRepair,applyMissingScriptedBindingRepair}=await import("./scriptedBindingRepair.js");
 const selected={...beat,parentText:"The council announces a transition.",text:"The neighbouring government rejects the announcement."};
 const events=fixture().map(e=>({...e,scriptedBeat:""})),refs=[...events],before=structuredClone(events);
 const missing=[selected,due[1]],request=buildMissingScriptedBindingRepair(events,missing);
 assert.ok(request);assert.match(request.systemPrompt,/not merely the parent/);
 const reply={bindings:[
  {beatId:beat.id,eventNumber:2,beatEvidence:"The neighbouring government rejects the announcement.",eventEvidence:events[1].description,reason:"The actual rejection, not the setup."},
  {beatId:due[1].id,eventNumber:3,beatEvidence:due[1].text,eventEvidence:events[2].description,reason:"The charter is signed."}
 ]};
 assert.equal(applyMissingScriptedBindingRepair(events,request,reply),true);
 assert.equal(validateScriptedEventBindings(events,missing),"");
 assert.deepEqual(events,[before[0],{...before[1],scriptedBeat:beat.id},{...before[2],scriptedBeat:due[1].id}]);
 assert.ok(events.every((e,i)=>e===refs[i]));
 assert.equal(ensureScriptedEventsWithImpacts(events,missing).inserted.length,0);
});
test("missing binding repair refuses missing evidence, stale input, unbound shortage, duplicate and foreign ids",async()=>{
 const {buildMissingScriptedBindingRepair,applyMissingScriptedBindingRepair}=await import("./scriptedBindingRepair.js");
 const make=()=>fixture().map(e=>({...e,scriptedBeat:""}));
 const reply=()=>({bindings:[
  {beatId:beat.id,eventNumber:1,beatEvidence:beat.text,eventEvidence:make()[0].description,reason:"The declaration is present."},
  {beatId:due[1].id,eventNumber:3,beatEvidence:due[1].text,eventEvidence:make()[2].description,reason:"The charter is present."}
 ]});
 for(const change of [
  p=>p.bindings.pop(),p=>p.bindings[0].beatId="unknown",p=>p.bindings[0].eventEvidence="fabricated sentence",
  p=>p.bindings[0].beatEvidence="not authored",p=>p.bindings[0].eventEvidence="Council",
  p=>p.bindings[1].eventNumber=1,p=>p.bindings[0].impacts={},p=>p.bindings[0].reason="",
 ]){
  const events=make(),before=JSON.stringify(events),request=buildMissingScriptedBindingRepair(events,due),p=reply();assert.ok(request);change(p);
  assert.equal(applyMissingScriptedBindingRepair(events,request,p),false);assert.equal(JSON.stringify(events),before);
 }
 const events=make(),request=buildMissingScriptedBindingRepair(events,due);events[2].description="Different narrative.";assert.equal(applyMissingScriptedBindingRepair(events,request,reply()),false);
 for(const bad of [make().slice(0,1),fixture().slice(0,2),[...make(),event("2026-01-05","Unknown","Unrelated","not-due")], [make()[0],{...make()[0]},make()[2]]])assert.equal(buildMissingScriptedBindingRepair(bad,due),null);
 const partial=make();partial[0].scriptedBeat=beat.id;
 const partialRequest=buildMissingScriptedBindingRepair(partial,due);assert.ok(partialRequest);
 assert.equal(applyMissingScriptedBindingRepair(partial,partialRequest,{bindings:[reply().bindings[1]]}),true);
 assert.equal(partial[0].scriptedBeat,beat.id);
 const early=make();early[2].date="2026-01-03";assert.equal(applyMissingScriptedBindingRepair(early,buildMissingScriptedBindingRepair(early,due),reply()),false);
});
test("early binding correction reserves room for a further correctness request without expanding the cap",async()=>{
 const {mayRepairScriptedBindings}=await import("./scriptedBindingRepair.js");
 const {createJumpBudget}=await import("./requestBudget.js");
 const budget=createJumpBudget({cap:3,only:["jump"]});assert.equal(budget.take("jump"),true);
 assert.equal(mayRepairScriptedBindings({finalAttempt:false,budget}),true);
 assert.equal(budget.take("jumpRetry"),true);
 assert.equal(mayRepairScriptedBindings({finalAttempt:false,budget}),false);
 assert.equal(mayRepairScriptedBindings({finalAttempt:true,budget}),true);
 assert.equal(budget.take("jumpRetry"),true);assert.equal(budget.take("jumpRetry"),false);
 assert.equal(mayRepairScriptedBindings({finalAttempt:false}),false);
});

test("missing binding repair admits a complete 18-event answer within its existing request size bound",async()=>{
 const {buildMissingScriptedBindingRepair,applyMissingScriptedBindingRepair}=await import("./scriptedBindingRepair.js");
 const events=Array.from({length:18},(_,i)=>event("2026-01-04","Distinct event "+i,"An independent documented development number "+i+".",""));
 events[17]=event("2026-01-04","Charter","A charter is signed.","");
 const before=structuredClone(events),request=buildMissingScriptedBindingRepair(events,[due[1]]);
 assert.ok(request);assert.ok(request.userMessage.length<=40000);
 assert.equal(applyMissingScriptedBindingRepair(events,request,{bindings:[{beatId:due[1].id,eventNumber:18,beatEvidence:due[1].text,eventEvidence:events[17].description,reason:"The final event tells the authored charter."}]}),true);
 assert.deepEqual(events,[...before.slice(0,17),{...before[17],scriptedBeat:due[1].id}]);
 const oversized=structuredClone(before);oversized[0].description="X".repeat(40001);
 assert.equal(buildMissingScriptedBindingRepair(oversized,[due[1]]),null);
});
