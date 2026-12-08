import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {installFakeIndexedDb} from "../../../runtime/web/fakeIndexedDb.js";
installFakeIndexedDb();
registerHooks({resolve(s,c,n){if(s.endsWith("/main.jsx")||s==="./main.jsx")return {url:"data:text/javascript,export const callAI=async()=>{throw Error('unexpected provider')}",shortCircuit:true};return n(s,c);}});
const {preparePoliticalActorReview}=await import("../politicalWorldV2/actorReview.js");
const {runFoundationComparison}=await import("./foundationComparisonRun.js");
const modelPin={id:"test-model",provider:"test",model:"model"};
const prepare=()=>preparePoliticalActorReview({details:{scenario:{id:"f2-test",name:"F2"},data:{game:{country:"A",startDate:"2026-01-01",gameDate:"2026-01-01"},world:{canonModelVersion:2,canonContext:{universe:{type:"custom"},referenceAuthority:"none"},ownerCodes:["A","B"],polityOverrides:{A:{name:"A",status:"active"},B:{name:"B",status:"active"}},politicalActors:{schemaVersion:1,byPolity:{}},institutions:{schemaVersion:1,byId:{}},agreements:[]}}},targets:["A"],fresh:true,evidencePolicy:"historical-authoring",modelPin});
const government={system:"parliamentary_republic",representation:"electoral",regime:"democratic",form:"Republic",headOfGovernment:{name:"PM"},legislature:"Assembly",capacity:100};
const parties=[{name:"Civic",role:"governing",seats:60,support:52},{name:"Rural",role:"opposition",seats:40,support:35}];
const answer=(opts)=>{
  Object.assign(opts.__metricsSink,{provider:modelPin.provider,model:modelPin.model,totalTokens:100,providerResponses:1});
  assert.deepEqual(opts.__pinnedModel,modelPin);
  assert.equal(opts.taskKey,"politicalWorldGeneration");
  assert.equal(opts.tool.name,"submit_political_facts");
  const f1=!!opts.tool.schema.properties.electoralParties;
  return {toolInput:f1?{government,electoralParties:parties.map(p=>({...p,entityKind:"distinct"})),accounting:{vacancies:0,independentSeats:0}}:{government:{...government,ruling:["Civic"],coalition:[]},entities:{parties,vacancies:0,independentSeats:0}}};
};
test("F2 interleaves three pinned acquisitions per arm without enrichment or mutation",async()=>{
  const prepared=prepare(),before=structuredClone(prepared),progress=[];
  const report=await runFoundationComparison({prepared,polityKey:"A",callModel:async(_s,_h,o)=>answer(o),onProgress:r=>progress.push(r)});
  assert.equal(report.status,"complete");
  assert.equal(report.attemptedCalls,6);
  assert.deepEqual(report.samples.map(s=>s.arm),["a3","f1","a3","f1","a3","f1"]);
  assert.ok(report.samples.every(s=>s.assessment.eligible&&s.calls===1&&s.metrics.totalTokens===100));
  assert.equal(progress[0].attemptedCalls,0);
  assert.deepEqual(prepared,before);
});
test("F2 provider failure retains completed samples and stops without replacement or retry",async()=>{
  const prepared=prepare();let calls=0;
  const report=await runFoundationComparison({prepared,polityKey:"A",callModel:async(_s,_h,o)=>{if(++calls===2)throw Error("provider unavailable");return answer(o);}});
  assert.equal(report.status,"failed");assert.equal(report.attemptedCalls,2);assert.equal(report.samples.length,1);assert.equal(report.failure.arm,"f1");assert.equal(calls,2);
});
test("F2 cancellation after a sample stops dispatch and preserves prior result",async()=>{
  const prepared=prepare(),controller=new AbortController();let calls=0;
  const report=await runFoundationComparison({prepared,polityKey:"A",signal:controller.signal,callModel:async(_s,_h,o)=>{calls++;return answer(o);},onProgress:r=>{if(r.samples.length===1)controller.abort();}});
  assert.equal(report.status,"cancelled");assert.equal(calls,1);assert.equal(report.samples.length,1);
});
test("F2 requires a pinned single-actor historical comparison",async()=>{
  const prepared=prepare();
  await assert.rejects(runFoundationComparison({prepared:{...prepared,modelPin:null},polityKey:"A",callModel:async()=>{throw Error("unreachable");}}),/pinned/);
});

