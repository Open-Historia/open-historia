import test from "node:test";
import assert from "node:assert/strict";
import { salvageTaskAnswer } from "./answerImpactOps.js";
import { validateGameplayPayload } from "./gameplaySchemas.js";
import { prepareJumpAnswer } from "./jumpAnswerPipeline.js";
import { preparePoliticalClaimContext } from "./politicalImpactCompleteness.js";
import { validateScriptedEventBindings } from "./worldDirection.js";

const event=(extra={})=>({date:"2026-01-03",title:"A development",description:"A complete account of the development.",impacts:{},...extra});
const answer=(events,extra={})=>({events,stopDate:"2026-01-11",summary:"Developments.",clearActions:false,...extra});
const rows=[{key:"grain",kind:"index",minimum:0,maximum:100},{key:"nativeAlias",kind:"index",nativeMetric:"sovereignty"},{key:"internationalReputation",kind:"index",minimum:0,maximum:100}];
const check=(task,value)=>validateGameplayPayload(task,value,{customTurnRows:rows});
const change=stats=>({operation:"update",code:"Aland",stats});

test("production jump salvage cannot delete causal event addresses, political writes or Stats owners",()=>{
 for(const task of ["jumpForward","autoJumpForward"]){
  const cases=[
   answer([event(),event({title:undefined})],{politicalClaims:"2~Aland~leadership"}),
   answer([event({scriptedBeat:17}),event()]),
   answer([event()],{politicalClaims:17}),
   answer([event({impacts:{politicalActorOps:[{op:"set-government",polityKey:"Aland"}]}})]),
   answer([event({impacts:{polityChanges:[change({customStats:{grain:5},grain:8})]}})]),
   answer([event({impacts:{polityChanges:[change({customStats:{unknown:4}})]}})]),
   answer([event({impacts:{scriptedBeat:"one"}})]),
   answer([event()],{warUpdates:19}),
  ];
  for(const raw of cases){
   const before=structuredClone(raw);
   const result=salvageTaskAnswer(task,raw,value=>check(task,value));
   assert.equal(result.valid,false,JSON.stringify(before));
   assert.deepEqual(result.removed,[]);
   assert.deepEqual(raw,before);
  }
  // Existing deliberately partial unit-operation salvage is not broadened or removed.
  const optional=answer([event({impacts:{unitOps:[{op:"strength",unitId:"u-1",strength:5000},{op:"move",unitId:"u-2",toLng:30.5,toLat:50.4}]}})]);
  const result=salvageTaskAnswer(task,optional,value=>check(task,value));
  assert.equal(result.valid,true,result.error);
  assert.equal(optional.events.length,1);
  assert.ok(optional.events[0].impacts.unitOps.some(op=>op.unitId==="u-2"));
 }
});

test("exact independently authored scalar readings move to their declared custom owner, without guessing native aliases",()=>{
 for(const task of ["jumpForward","autoJumpForward"]){
  const raw=answer([event({polityChanges:[change({internationalReputation:65,grain:0})]})]);
  const before=structuredClone(raw),p=prepareJumpAnswer(task,raw,{customTurnRows:rows});
  assert.deepEqual(p.payload.events[0].impacts.polityChanges[0].stats,{customStats:{internationalReputation:65,grain:0}});
  assert.equal(check(task,p.payload).valid,true);
  assert.deepEqual(raw,before);
  assert.deepEqual(prepareJumpAnswer(task,p.payload,{customTurnRows:rows}).payload,p.payload);
  for(const stats of [{grain:101},{grain:12.5},{grain:"5"},{nativeAlias:5},{grain:8,customStats:{grain:8}},{grain:8,customStats:{grain:9}},{grain:8,customStats:null},{unknown:5}]){
   const bad=answer([event({impacts:{polityChanges:[change(stats)]}})]);
   const shaped=prepareJumpAnswer(task,bad,{customTurnRows:rows}).payload;
   assert.equal(check(task,shaped).valid,false,JSON.stringify(stats));
   assert.equal(salvageTaskAnswer(task,structuredClone(shaped),value=>check(task,value)).valid,false);
  }
  const ordinary=prepareJumpAnswer(task,answer([event({impacts:{polityChanges:[change({grain:5})]}})])).payload;
  assert.equal(validateGameplayPayload(task,ordinary).valid,false);
 }
});

test("the shared transport path retains nested scripted address only if unambiguous and never deletes conflicts",()=>{
 const raw=answer([event({impacts:{scriptedBeat:"one"},politicalClaims:"Aland~leadership"})]);
 const p=prepareJumpAnswer("jumpForward",raw).payload;
 assert.equal(p.events[0].scriptedBeat,"one");
 assert.equal(Object.hasOwn(p.events[0].impacts,"scriptedBeat"),false);
 assert.equal(validateScriptedEventBindings(p.events,[{id:"one"}]),"");
 assert.equal(preparePoliticalClaimContext(p).mode,"structured");
 for(const nested of ["two",4]){
  const conflict=prepareJumpAnswer("jumpForward",answer([event({scriptedBeat:"one",impacts:{scriptedBeat:nested}})])).payload;
  assert.equal(salvageTaskAnswer("jumpForward",conflict,v=>validateGameplayPayload("jumpForward",v)).valid,false);
 }
});

test("protected schema rejection retains the held-turn route, while ordinary presentation and provider errors do not",async()=>{
 const {protectedJumpSchemaFailure}=await import("./answerImpactOps.js");
 const {timelineTransactionHoldError,jumpAnswerContractFit}=await import("./jumpAnswerPipeline.js");
 const {shouldPreventDeterministicFallback}=await import("./politicalClaimRepair.js");
 const {JUMP_FORWARD_TOOL}=await import("./gameplaySchemas.js");
 for(const error of ["$.events must be array; received string.","$.events[0].title is required.","$.events[0].impacts.polityChanges[0].stats.grain is not allowed.","$.politicalClaims must be string.","$.events[0].impacts.scriptedBeat is not allowed."]){
  assert.equal(protectedJumpSchemaFailure(error),true,error);
  assert.equal(shouldPreventDeterministicFallback(timelineTransactionHoldError(error)),true);
 }
 for(const error of ["$.events[0].places must be array.","$.events[0].impacts.unitOps[0].strength must be at most 1000.","Provider unavailable."])assert.equal(protectedJumpSchemaFailure(error),false,error);
 assert.equal(shouldPreventDeterministicFallback(new Error("Provider unavailable")),false);
 const raw=answer([event({impacts:{polityChanges:[change({grain:5})]}})]);
 assert.equal(jumpAnswerContractFit(raw,{taskKey:"jumpForward",tool:JUMP_FORWARD_TOOL,customTurnRows:rows}),JUMP_FORWARD_TOOL.schema.required.length+1);
});
test("the encoded event array rejects duplicate keys even on the direct parse path",async()=>{
 const {decodeCompleteJumpEventArray}=await import("./jsonSalvage.js");
 assert.equal(decodeCompleteJumpEventArray('[{"date":"2026-01-03","title":"A","title":"B","description":"An event."}]'),null);
});
test("the live task ranks and prepares with the same seam, and protects the final fallback after retry",async()=>{
 const {readFileSync}=await import("node:fs");
 const source=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
 const runner=source.slice(source.indexOf("const runJsonTask = async"),source.indexOf("// ---- Storyline motion repair"));
 assert.match(runner,/return jumpAnswerContractFit\(value,/);
 assert.match(runner,/const prepared=prepareJumpAnswer\(taskKey,parsed,/);
 assert.match(runner,/protectedJumpSchemaFailure\(validation.error\)/);
 const hold=runner.indexOf("if (timelineIntegrityFailure) throw timelineIntegrityFailure;");
 assert.ok(hold>runner.indexOf("if (salvageCandidate)")&&hold<runner.indexOf('if (typeof fallback !== "function")'));
});

test("unaddressed canonical root operations cannot be silently removed from Timeline",()=>{
 for(const task of ["jumpForward","autoJumpForward"]){
  const raw=answer([event()],{politicalActorOps:JSON.stringify([{op:"set-government",polityKey:"Aland",argsJson:'{"patch":{"status":"permanent"}}'}])});
  const before=structuredClone(raw);
  const result=salvageTaskAnswer(task,raw,value=>check(task,value));
  assert.equal(result.valid,false);
  assert.deepEqual(result.removed,[]);
  assert.deepEqual(raw,before);
 }
});
test("complete spilled timeline with a single redundant final array closer is decoded losslessly",async()=>{
 const {decodeSpilledJumpEnvelope}=await import("./jsonSalvage.js");
 const expected=answer([event()],{politicalClaims:"1~Aland~government"});
 const inner=JSON.stringify(expected).slice('{"events":'.length);
 assert.deepEqual(decodeSpilledJumpEnvelope({events:inner+" ] "}),expected);
 for(const tail of ["]]","] extra","] {}"]){
  assert.equal(decodeSpilledJumpEnvelope({events:inner+tail}),null);
 }
 assert.deepEqual(decodeSpilledJumpEnvelope({events:inner+" ]",stopDate:expected.stopDate}),expected);
 assert.equal(decodeSpilledJumpEnvelope({events:inner+" ]",stopDate:"2026-01-12"}),null);
 const incomplete=JSON.stringify(answer([event({description:undefined})])).slice('{"events":'.length);
 assert.equal(decodeSpilledJumpEnvelope({events:incomplete+" ]"}),null);
});

test("complete spilled envelope may repeat identical fields and presentation summary without losing canonical writes",async()=>{
 const {decodeSpilledJumpEnvelope}=await import("./jsonSalvage.js");
 const expected=answer([event()],{politicalClaims:"1~Aland~government",warUpdates:""});
 const inner=JSON.stringify(expected).slice('{"events":'.length);
 const raw={events:inner+" ]",stopDate:expected.stopDate,summary:"Outer presentation.",clearActions:false};
 const before=structuredClone(raw);
 assert.deepEqual(decodeSpilledJumpEnvelope(raw),{...expected,summary:raw.summary});
 assert.deepEqual(raw,before);
 for(const conflict of [{stopDate:"2026-01-12"},{clearActions:true},{politicalClaims:"2~Aland~government"},{warUpdates:"conflicting operation"},{summary:17}]){
  assert.equal(decodeSpilledJumpEnvelope({...raw,...conflict}),null);
 }
});
