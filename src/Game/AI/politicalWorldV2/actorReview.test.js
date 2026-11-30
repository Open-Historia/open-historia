import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {installFakeIndexedDb} from "../../../runtime/web/fakeIndexedDb.js";
installFakeIndexedDb();
registerHooks({resolve(s,c,n){if(s.endsWith("/main.jsx")||s==="./main.jsx") return {url:"data:text/javascript,export const callAI=async()=>{throw Error('unexpected provider')}",shortCircuit:true};return n(s,c);}});
const {preparePoliticalActorReview:prepareReview,runPoliticalActorReview,applyPoliticalActorReview}=await import("./actorReview.js");
// G9.1 compatibility regressions explicitly use their original contract.
const preparePoliticalActorReview=options=>prepareReview({...options,generationContract:"staged-v1"});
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
   assert.equal(opts.tool.name,"submit_political_actor_substance");
   return {toolInput:{proposals:[{polityKey:"A",confidence:"high",sourceAsOf:"",referenceDates:[],actorPatch:{parties:[{id:"gov",publicForeignPolicy:["Maintain existing treaty obligations"]}]}}]}};
 }});
 assert.deepEqual(calls,["submit_political_actor_substance"]);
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
 const reply=patch=>({toolInput:{proposals:[{polityKey:"A",confidence:"high",sourceAsOf:"",referenceDates:[],actorPatch:patch}]}});
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>{calls++;return reply({parties:[{id:"gov",publicDescription:"Constitutional reform party rooted in municipal government"}]});}});
 assert.equal(first.report.modelCalls,1);
 assert.deepEqual(first.report.ready,[]);
 assert.equal(first.report.actors[0].after.parties[0].publicDescription,"Constitutional reform party rooted in municipal government");
 assert.throws(()=>applyPoliticalActorReview({review:first,freshDetails:source,polityKey:"A"}),/single-profile enrichment/);
 const second=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:async()=>{calls++;return reply({parties:[{id:"gov",publicPriorities:["Municipal fiscal reform"],publicForeignPolicy:["Maintain existing treaty obligations"]}]});}});
 assert.equal(calls,2);
 assert.deepEqual(second.report.ready,["A"],JSON.stringify(second.report.retryContext));
 assert.equal(second.report.actors[0].after.parties[0].publicDescription,"Constitutional reform party rooted in municipal government");
 assert.deepEqual(source,before);
});
test("structurally invalid proposal is never staged as partial",async()=>{
 const source=details(); source.scenario.id="review-invalid-g8"; delete source.data.world.politicalActors.byPolity.A.parties[0].publicDescription; delete source.data.world.politicalActors.byPolity.A.parties[0].politicalResponse;
 const prepared=preparePoliticalActorReview({details:source,targets:["A"]});
 const r=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>({toolInput:{proposals:[{polityKey:"A",confidence:"high",referenceDates:[],actorPatch:{parties:[{id:"gov",publicDescription:"Valid prose",politicalResponse:{issues:[{issue:"reform",position:999,sensitivity:60,strainResponse:10}]}}]}}]}})});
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

test("G9 fresh actor completes all stages across a durable pause and entity-specific repairs",async()=>{
 const source=details(); source.scenario.id="g9-fresh-stages";
 Object.assign(source.data.world.politicalActors.byPolity.A.government,{legislature:"Assembly",legislatureSeats:100});
 const before=structuredClone(source);
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true});
 const calls=[];
 const reply=actorPatch=>({toolInput:{proposals:[{actorPatch}]}});
 const foundation={politicalSystem:{type:"parliamentary_republic",representation:"electoral",regimeCharacter:"democratic"},government:{form:"Parliamentary republic",nextElection:{status:"scheduled",kind:"legislative",date:"2018"},rulingPartyIds:["gov"],headOfGovernment:{name:"Prime Minister A"}},parties:["gov","p2","p3","p4","p5"].map((id,i)=>({id,name:"Party "+id,ideology:"Distinct ideology "+id,seats:[40,25,15,10,10][i],supportEstimate:[35,27,15,13,8][i]})),powerBlocs:[{id:"labor",name:"Labor movement",ideology:"Labor rights",influenceEstimate:35}]};
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async(_s,_h,o)=>{
   calls.push(o.tool.name);
   const {collectPoliticalActorToolCalls}=await import("./stagedActorContract.js");
   const row=o.tool.schema.properties.proposals.items;
   assert.deepEqual(row.required,["actorPatch"]);
   assert.deepEqual(row.properties.polityKey.enum,["A"]);
   assert.equal(row.properties.referenceDates,undefined);
   assert.equal(row.properties.sourceAsOf,undefined);
   assert.equal(row.properties.actorPatch.properties.government.properties.legislatureSeats.minimum,100);
   return {toolInput:collectPoliticalActorToolCalls([{function:{name:o.tool.name,arguments:JSON.stringify(reply(foundation).toolInput)}}],o.tool)};
 }});
 assert.deepEqual(calls,["submit_political_actor_foundations"]);
 assert.deepEqual(first.report.ready,[]);
 assert.equal(first.report.actors[0].after.parties.length,5,JSON.stringify(first.report.actorStageFeedback));
 assert.equal(first.report.actors[0].after.government.legislatureSeats,100);
 assert.deepEqual(first.report.actors[0].after.government.nextElection,{status:"scheduled",kind:"legislative",earliestDate:"2018-01-01",latestDate:"2018-12-31"});
 assert.equal(first.report.actorStageDiagnostics[0].rows[0].units[0].progress,true);
 assert.equal(Object.keys(first.report.attempts).filter(k=>k.startsWith("political-actor-stage:")).length,0);
 let omitted=false, invalid=false;
 const next=await runPoliticalActorReview({prepared,maxModelCalls:16,callModel:async(_s,h,o)=>{
   calls.push(o.tool.name);
   const prompt=h[0].parts[0].text;
   const targetsLine=prompt.split("\n").find(l=>l.startsWith("EXACT ENTITY TARGETS AND MISSING FIELDS: "));
   const targets=targetsLine?JSON.parse(targetsLine.slice("EXACT ENTITY TARGETS AND MISSING FIELDS: ".length)):[];
   const needs=prompt.split("\n").find(l=>l.startsWith("NEEDS: "))||"";
   const patch={};
   if(o.tool.name.endsWith("_substance")){
     if(needs.includes("strategic_context"))Object.assign(patch,{government:{ideology:"Constitutional reform"},goals:["Build durable alliances"],fears:["External instability"],ambitions:["Develop domestic institutions"]});
     if(needs.includes("domestic_context"))patch.domesticPressures=["Budget pressures"];
     for(const [index,t] of targets.entries()){
       if(!omitted&&index===0)continue;
       const row={id:t.id};
       for(const f of t.fields)row[f]=f==="publicDescription"?"A distinctive political constituency and program for "+t.id:f==="ideology"?"Reformist":["Policy of "+t.id+" on "+f];
       (patch[t.collection]||=[]).push(row);
     }
     omitted=true;
   }else if(o.tool.name.endsWith("_behavior")){
     if(needs.includes("leadership_traits"))patch.traits={pragmatism:60};
     if(needs.includes("perceptions"))patch.perceptions={entries:[{target:"B",threat:25}]};
     for(const t of targets)(patch[t.collection]||=[]).push({id:t.id,politicalResponse:{issues:[{issue:"reform",position:invalid?25:999,sensitivity:60,strainResponse:10}]}});
     invalid=true;
   }else throw new Error("Unexpected tool "+o.tool.name);
   return reply(patch);
 }});
 assert.deepEqual(next.report.ready,["A"],JSON.stringify({feedback:next.report.actorStageFeedback,needs:next.report.actors[0].afterReview.needs,calls,diagnostics:next.report.actorStageDiagnostics}));
 assert.ok(calls.filter(n=>n.endsWith("_substance")).length>=2);
 assert.ok(calls.filter(n=>n.endsWith("_behavior")).length>=2);
 assert.ok(next.report.actorStageDiagnostics.some(d=>d.rows.some(r=>r.units.some(u=>u.attempts>0))));
 assert.ok(next.report.actorStageDiagnostics.some(d=>d.stage==="behavior"&&d.rows.some(r=>r.errors.some(e=>e.includes("numeric")))));
 const {rebasePoliticalWorldVerificationEntry}=await import("./verificationEntry.js");
 const staged=next.checkpoint.stagedWorld.politicalActors.byPolity.A;
 const rebased=rebasePoliticalWorldVerificationEntry(next.checkpoint.generationEntriesByPolity.A,staged,{baselineActor:null});
 assert.equal(rebased.proposal.actorPatch.government.legislatureSeats,100);
 assert.equal(rebased.proposal.actorPatch.parties.length,5);
 assert.ok(rebased.proposal.actorPatch.parties.every(p=>p.publicDescription&&p.politicalResponse?.issues?.reform));
 assert.equal(next.report.modelCalls,calls.length);
 assert.deepEqual(source,before);
 assert.throws(()=>applyPoliticalActorReview({review:next,freshDetails:source,polityKey:"A"}),/single-profile enrichment/);
});

test("user deletion is limited to selected detached runs, including their recovery copies",async()=>{
 const {deletePoliticalActorReviewRuns,listPoliticalActorReviewRuns}=await import("./actorReview.js");
 const {savePoliticalWorldV2Checkpoint}=await import("./storage.js");
 const {createPoliticalWorldV2Checkpoint}=await import("./checkpoint.js");
 const source=details();source.scenario.id="deletion-scope";
 const one=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,benchmarkRun:1});
 const two=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,benchmarkRun:2});
 const separate=details();separate.scenario.id="other-deletion-scope";
 const other=preparePoliticalActorReview({details:separate,targets:["A"],fresh:true});
 const checkpoint=prepared=>({...createPoliticalWorldV2Checkpoint({scenarioId:prepared.reviewId,scenarioDate:prepared.inputs.scenarioDate,inputFingerprint:prepared.sourceFingerprint,stagedWorld:prepared.inputs.world}),actorReviewOnly:true,actorGenerationContract:prepared.generationContract});
 for(const prepared of [one,two,other])await savePoliticalWorldV2Checkpoint(checkpoint(prepared));
 await savePoliticalWorldV2Checkpoint(checkpoint(one)); // previous backup
 await savePoliticalWorldV2Checkpoint(createPoliticalWorldV2Checkpoint({scenarioId:source.scenario.id,scenarioDate:one.inputs.scenarioDate,inputFingerprint:"ordinary",stagedWorld:source.data.world}));
 const before=structuredClone(source);
 assert.deepEqual((await listPoliticalActorReviewRuns(source.scenario.id)).map(r=>r.benchmarkRun).sort(),[1,2]);
 await assert.rejects(deletePoliticalActorReviewRuns({scenarioId:source.scenario.id,reviewIds:[one.reviewId,other.reviewId]}),/does not belong/);
 assert.equal(await deletePoliticalActorReviewRuns({scenarioId:source.scenario.id,reviewIds:[one.reviewId]}),1);
 assert.equal(await loadPoliticalWorldV2Checkpoint(one.reviewId),null);
 assert.deepEqual((await listPoliticalActorReviewRuns(source.scenario.id)).map(r=>r.benchmarkRun),[2]);
 assert.equal(await deletePoliticalActorReviewRuns({scenarioId:source.scenario.id,reviewIds:[two.reviewId]}),1);
 assert.deepEqual(await listPoliticalActorReviewRuns(source.scenario.id),[]);
 assert.ok(await loadPoliticalWorldV2Checkpoint(other.reviewId));
 assert.ok(await loadPoliticalWorldV2Checkpoint(source.scenario.id));
 assert.deepEqual(source,before);
});
