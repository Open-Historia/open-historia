import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {installFakeIndexedDb} from "../../../runtime/web/fakeIndexedDb.js";
installFakeIndexedDb();
registerHooks({resolve(s,c,n){if(s.endsWith("/main.jsx")||s==="./main.jsx") return {url:"data:text/javascript,export const callAI=async()=>{throw Error('unexpected provider')}",shortCircuit:true};return n(s,c);}});
const {preparePoliticalActorReview,runPoliticalActorReview,applyPoliticalActorReview}=await import("./actorReview.js");
const {applyPoliticalWorldV2Checkpoint,applyCompletePoliticalWorldV2Work}=await import("./pipeline.js");
const {loadPoliticalWorldV2Checkpoint}=await import("./storage.js");
const actor={polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},government:{form:"Parliamentary republic",ideology:"Pragmatic constitutional government",rulingPartyIds:["gov"]},parties:[{id:"gov",name:"Government Party",support:{percent:90},ideology:"Pragmatic",publicDescription:"A reform party",publicPriorities:["Maintain stability"],politicalResponse:{issues:{reform:{position:-30,sensitivity:60,strainResponse:10},custom_axis:{position:20,sensitivity:40}}},goals:["Private goal"]}],traits:{pragmatism:60},goals:["Maintain national security"],fears:["Strategic isolation"],ambitions:["Improve regional influence"],domesticPressures:["Budget constraints"],perceptions:{B:{threat:25}}};
const details=()=>({scenario:{id:"review-source",name:"Review test"},data:{game:{country:"A",startDate:"2014-03-22",gameDate:"2014-03-22"},world:{canonModelVersion:2,canonContext:{universe:{type:"custom"},referenceAuthority:"none"},ownerCodes:["A","B"],polityOverrides:{A:{name:"A",status:"active"},B:{name:"B",status:"active"}},politicalActors:{schemaVersion:1,byPolity:{A:structuredClone(actor),B:{polityKey:"B",government:{form:"Other"}}}},institutions:{schemaVersion:1,byId:{}},agreements:[]}}});
test("detached Full enrichment uses actual V2 validation and retains authored fields, without global jobs",async()=>{
 const source=details(), before=structuredClone(source);
 const prepared=preparePoliticalActorReview({details:source,targets:["A"]});
 const calls=[];
 const review=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:async(_system,_history,opts)=>{
   calls.push(opts.tool.name);
   assert.equal(opts.tool.name,"submit_political_world_generation");
   return {toolInput:{proposals:[{polityKey:"A",confidence:"high",sourceAsOf:"",referenceDates:[],actorPatchJson:JSON.stringify({parties:[{id:"gov",name:"Government Party",publicForeignPolicy:["Maintain existing treaty obligations"]}]})}]}};
 }});
 assert.deepEqual(calls,["submit_political_world_generation"]);
 assert.deepEqual(review.report.ready,["A"],JSON.stringify(review.report.actors[0].afterReview));
 assert.equal(review.checkpoint.quality.canonicalReady,false);
 assert.equal(review.checkpoint.stages.institutionDiscovery,"pending");
 assert.deepEqual(source,before);
 assert.equal(await loadPoliticalWorldV2Checkpoint(source.scenario.id),null);
 assert.throws(()=>applyPoliticalWorldV2Checkpoint({checkpoint:review.checkpoint}),/Actor review/);
 assert.throws(()=>applyCompletePoliticalWorldV2Work({checkpoint:review.checkpoint}),/Actor review/);
 const ledger=applyPoliticalActorReview({review,freshDetails:source,polityKey:"A"});
 assert.deepEqual(ledger.byPolity.B,source.data.world.politicalActors.byPolity.B);
 assert.deepEqual(ledger.byPolity.A.parties[0].goals,actor.parties[0].goals);
 assert.deepEqual(ledger.byPolity.A.parties[0].politicalResponse.issues.custom_axis,actor.parties[0].politicalResponse.issues.custom_axis);
 assert.deepEqual(ledger.byPolity.A.parties[0].publicForeignPolicy,["Maintain existing treaty obligations"]);
 source.data.world.politicalActors.byPolity.B.government.form="changed";
 assert.throws(()=>applyPoliticalActorReview({review,freshDetails:source,polityKey:"A"}),/canon changed/);
});
test("fresh preview removes only selected actor and cannot apply; invalid output remains unresolved within cap",async()=>{
 const source=details(), before=structuredClone(source);
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true});
 assert.equal(prepared.inputs.world.politicalActors.byPolity.A,undefined);
 assert.deepEqual(prepared.inputs.world.politicalActors.byPolity.B,source.data.world.politicalActors.byPolity.B);
 const review=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>({toolInput:{proposals:[]}})});
 assert.equal(review.report.modelCalls,1);
 assert.deepEqual(review.report.ready,[]);
 assert.equal(review.checkpoint.quality.canonicalReady,false);
 assert.deepEqual(source,before);
 assert.throws(()=>applyPoliticalActorReview({review,freshDetails:source,polityKey:"A"}),/single-profile enrichment/);
 const again=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>{throw Error("unexpected additional call");}});
 assert.equal(again.report.modelCalls,1);
});

test("partial native-valid enrichment is staged, then only missing context is repaired",async()=>{
 const source=details(); source.scenario.id="review-partial-g8"; const a=source.data.world.politicalActors.byPolity.A;
 delete a.parties[0].publicDescription; delete a.parties[0].publicPriorities;
 const before=structuredClone(source);
 const prepared=preparePoliticalActorReview({details:source,targets:["A"]});
 let calls=0;
 const reply=patch=>({toolInput:{proposals:[{polityKey:"A",confidence:"high",sourceAsOf:"",referenceDates:[],actorPatchJson:JSON.stringify(patch)}]}});
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>{calls++;return reply({parties:[{id:"gov",name:"Government Party",publicDescription:"Constitutional reform party rooted in municipal government"}]});}});
 assert.equal(first.report.modelCalls,1);
 assert.deepEqual(first.report.ready,[]);
 assert.equal(first.report.actors[0].after.parties[0].publicDescription,"Constitutional reform party rooted in municipal government");
 assert.throws(()=>applyPoliticalActorReview({review:first,freshDetails:source,polityKey:"A"}),/single-profile enrichment/);
 const second=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:async()=>{calls++;return reply({parties:[{id:"gov",name:"Government Party",publicDescription:"Do not overwrite",publicPriorities:["Municipal fiscal reform"],publicForeignPolicy:["Maintain existing treaty obligations"]}]});}});
 assert.equal(calls,2);
 assert.deepEqual(second.report.ready,["A"],JSON.stringify(second.report.retryContext));
 assert.equal(second.report.actors[0].after.parties[0].publicDescription,"Constitutional reform party rooted in municipal government");
 assert.deepEqual(source,before);
});
test("structurally invalid proposal is never staged as partial",async()=>{
 const source=details(); source.scenario.id="review-invalid-g8"; delete source.data.world.politicalActors.byPolity.A.parties[0].publicDescription; delete source.data.world.politicalActors.byPolity.A.parties[0].politicalResponse;
 const prepared=preparePoliticalActorReview({details:source,targets:["A"]});
 const r=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>({toolInput:{proposals:[{polityKey:"A",confidence:"high",referenceDates:[],actorPatchJson:JSON.stringify({parties:[{id:"gov",publicDescription:"Valid prose",politicalResponse:{issues:{reform:{position:999}}}}]})}]}})});
 assert.deepEqual(r.report.ready,[]);
 assert.equal(r.report.actors[0].after.parties[0].publicDescription,undefined);
});

test("benchmark run and model identity isolate checkpoints, and the call receives only the pin",async()=>{
 const source=details(); source.scenario.id="review-pin-g8";
 const pin={id:"primary",provider:"openai-compatible",model:"glm",apiKey:"SECRET"};
 const prepare=(modelPin,benchmarkRun)=>preparePoliticalActorReview({details:source,targets:["A","B"],fresh:true,modelPin,benchmarkRun});
 const first=prepare(pin,1),second=prepare(pin,2),other=prepare({...pin,model:"gemma"},1);
 assert.notEqual(first.reviewId,second.reviewId);
 assert.notEqual(first.reviewId,other.reviewId);
 assert.equal(prepare(pin,1).reviewId,first.reviewId);
 assert.deepEqual(first.modelPin,{id:"primary",provider:"openai-compatible",model:"glm"});
 const review=await runPoliticalActorReview({prepared:first,maxModelCalls:1,callModel:async(_s,_h,opts)=>{
   assert.deepEqual(opts.__pinnedModel,first.modelPin);
   return {toolInput:{proposals:[]}};
 }});
 assert.equal(review.report.modelCalls,1);
 assert.deepEqual(review.report.modelPin,first.modelPin);
 assert.equal(await loadPoliticalWorldV2Checkpoint(second.reviewId),null);
 assert.equal(await loadPoliticalWorldV2Checkpoint(other.reviewId),null);
});
