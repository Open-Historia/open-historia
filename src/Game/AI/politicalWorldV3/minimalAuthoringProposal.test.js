import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {installFakeIndexedDb} from "../../../runtime/web/fakeIndexedDb.js";
installFakeIndexedDb();
registerHooks({resolve(s,c,n){if(s.endsWith("/main.jsx")||s==="./main.jsx")return {url:"data:text/javascript,export const callAI=async()=>{throw Error('unexpected provider')}",shortCircuit:true};return n(s,c);}});
const {preparePoliticalActorReview,runMinimalPoliticalAuthoringReview,openPoliticalActorReview,runPoliticalActorReview,applyPoliticalActorReview}=await import("../politicalWorldV2/actorReview.js");
const {prepareFactActorTask}=await import("./factActorTask.js");
const {buildMinimalAuthoringRequest,compileMinimalAuthoringProposal}=await import("./minimalAuthoringProposal.js");

function fixture({policy="historical-authoring",actor=null,history="",rules="",benchmarkRun=1,fresh=!actor}={}){
  const details={scenario:{id:"minimal-prototype",name:"Scenario fixture"},data:{game:{country:"A",startDate:"2026-01-01",gameDate:"2026-01-01"},world:{canonModelVersion:2,canonContext:{universe:{type:policy==="simulation"?"fictional":"custom"},referenceAuthority:"none"},startingTimelineText:history,simulationRules:rules,ownerCodes:["A","B"],polityOverrides:{A:{name:"A",status:"active"},B:{name:"B",status:"active"}},politicalActors:{schemaVersion:1,byPolity:actor?{A:actor}:{}},institutions:{schemaVersion:1,byId:{}},agreements:[]}}};
  const prepared=preparePoliticalActorReview({details,targets:["A"],fresh,evidencePolicy:policy,benchmarkRun,allowEntityExpansion:true,modelPin:{id:"test",provider:"test",model:"model"}});
  const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint:{actorReviewOnly:true,actorEvidencePolicy:policy,stagedWorld:prepared.inputs.world},polityKey:"A",allowEntityExpansion:true});
  return {input:task.target,roundZeroContext:prepared.inputs.roundZeroContext,prepared};
}
const party=(name,role,support,seats)=>({name,abbreviation:name[0],role,support,seats,description:name+" represents a distinct constituency."});
const gov=()=>({system:"parliamentary_republic",regime:"democratic",form:"Republic",headOfState:{name:"President",title:"President"},headOfGovernment:{name:"Premier",title:"Prime Minister"},decisionMaker:{name:"Premier",title:"Prime Minister",office:"headOfGovernment"},legislature:"Assembly",capacity:100,overview:"Coalition bargaining shapes national politics.",nextElection:{kind:"legislative",date:"2029"}});
const wire=()=>({government:gov(),parties:[party("Civic","governing",55,60),party("Rural","opposition",40,40)]});
const compile=(w,f=fixture(),representation="electoral")=>compileMinimalAuthoringProposal({input:f.input,representation,wire:w});
test("minimal authoring retains complete authored context and exposes only the selected metric lane",()=>{
  const history="Intro ".repeat(600)+"Late authored fact: A is governed by Premier Ada.";
  const f=fixture({history,rules:"Preserve this rule."});
  const before=structuredClone(f.input);
  const a=buildMinimalAuthoringRequest({...f,representation:"electoral"});
  assert.ok(a.user.includes(history));assert.ok(a.user.includes("Preserve this rule."));
  assert.ok(a.user.includes("Explicit scenario facts take precedence"));
  const p=a.tool.schema.properties;
  assert.ok(p.parties.items.properties.support);
  assert.equal(p.parties.items.properties.influence,undefined);
  assert.equal(p.groups,undefined);
  assert.equal(p.parties.items.properties.entityKind,undefined);
  assert.equal(p.parties.items.properties.issues,undefined);
  const b=buildMinimalAuthoringRequest({...f,representation:"court_factions"});
  assert.ok(b.tool.schema.properties.groups.items.properties.influence);
  assert.equal(b.tool.schema.properties.parties,undefined);
  assert.deepEqual(f.input,before);
});
test("single proposal retains political substance, stable IDs, precision and year-level elections via native compilation",()=>{
  const f=fixture(),w=wire(),before=structuredClone(f.input);
  const r=compile(w,f);
  assert.equal(r.draft.patch.parties.length,2,JSON.stringify(r.draft.rejected));
  assert.equal(r.draft.patch.parties[0].publicDescription,w.parties[0].description);
  assert.equal(r.draft.patch.parties[0].support.percent,55);
  assert.deepEqual(r.draft.patch.government.rulingPartyIds,[r.draft.patch.parties[0].id]);
  assert.equal(r.draft.patch.government.nextElection.earliestDate,"2029-01-01");
  assert.equal(r.draft.patch.government.nextElection.latestDate,"2029-12-31");
  assert.equal(r.state.chamber.recorded,100);
  assert.equal(r.draft.authorReviewPending,true);
  assert.equal(r.state.actorReady,false); // full-depth requirements remain in force
  assert.equal(r.draft.aligned,false);
  assert.deepEqual(r.draft.records[0].prototypeEvidence.wire,w);
  assert.deepEqual(f.input,before);
});
test("combined rows do not become actors; unaccounted seats are not silently distributed",()=>{
  const w=wire();w.parties[1].seats=30;w.parties[1].support=39.96;
  w.parties.push({...party("Combined","opposition",5,10),combined:true});
  w.unlisted="Unresolved smaller parties.";
  const r=compile(w);
  assert.equal(r.draft.patch.parties.length,2);
  assert.equal(r.state.chamber.unaccounted,10);
  assert.equal(r.draft.patch.government.legislatureVacancies,undefined);
  assert.equal(r.draft.patch.government.legislatureIndependentSeats,undefined);
  assert.equal(r.draft.patch.parties[1].support.percent,40);
  assert.deepEqual(r.notes,[{path:"parties[1].support",before:39.96,after:40,reason:"Native one-decimal precision"}]);
  assert.ok(r.draft.rejected.some(x=>x.error.includes("Combined entity")));
  assert.equal(r.state.actorReady,false);
  assert.deepEqual(r.draft.records[0].prototypeEvidence.wire,w);
});
test("overallocated seat and support ledgers fail natively without deleting political descriptions",()=>{
  const w=wire();w.parties[1].seats=55;w.parties[1].support=55;
  const r=compile(w);
  assert.equal(r.draft.patch.parties.length,2);
  assert.ok(r.draft.patch.parties.every(p=>p.publicDescription));
  assert.ok(r.draft.patch.parties.every(p=>p.seats===undefined&&p.support===undefined));
  assert.equal(r.state.actorReady,false);
  assert.ok(r.draft.rejected.length>0);
});
test("court faction proposal uses independent influences rather than an electoral ledger",()=>{
  const w={government:{system:"absolute_monarchy",regime:"authoritarian",form:"Monarchy",headOfState:{name:"King"},headOfGovernment:{name:"Crown Prince"}},groups:[{name:"Royal Court",influence:95,role:"Ruling establishment",description:"Court appointments and patronage."},{name:"Merchant Families",influence:65,role:"Economic interests",description:"Commercial patronage and contracts."}],parties:[party("Invented party","governing",100,100)]};
  const r=compile(w,fixture(),"court_factions");
  assert.equal(r.draft.patch.parties?.length||0,0);
  assert.equal(r.draft.patch.powerBlocs.length,2,JSON.stringify(r.draft.rejected));
  assert.equal(r.draft.patch.powerBlocs[0].influence.percent,95);
  assert.equal(r.draft.patch.powerBlocs[1].influence.percent,65);
  assert.equal(r.draft.patch.powerBlocs[0].publicDescription,w.groups[0].description);
  assert.equal(r.draft.patch.government.rulingPartyIds,undefined);
  assert.ok(r.draft.rejected.some(x=>x.path==="parties"));
});
test("simulation authoring preserves authored alternate-history facts and does not authorize external history",()=>{
  const history="In this fictional timeline, Civic won 60 seats and Premier Ada leads the government.";
  const f=fixture({policy:"simulation",history});
  const a=buildMinimalAuthoringRequest({...f,representation:"electoral"});
  assert.ok(a.user.includes(history));
  assert.ok(a.user.includes("Do not import real-world events after a stated divergence"));
  const w=wire();w.government.headOfGovernment={name:"Premier Ada"};
  const r=compile(w,f);
  assert.equal(r.draft.patch.government.headOfGovernment.name,"Premier Ada");
  assert.deepEqual(r.draft.referenceDates,[]);
});
test("known chamber is protected even when the response contradicts it",()=>{
  const f=fixture();f.input.scope={legislature:"Authored Assembly",legislatureSeats:100};
  const w=wire();w.government.capacity=120;w.government.legislature="Wrong";
  const r=compile(w,f);
  assert.equal(r.draft.patch.government.legislatureSeats,100);
  assert.equal(r.draft.patch.government.legislature,"Authored Assembly");
  assert.ok(r.draft.rejected.some(x=>x.error.includes("Contradicts authored legislature")));
});
test("strict evidence cannot be silently converted into simulation estimates",()=>{
  const f=fixture();f.input.evidencePolicy="strict";
  assert.throws(()=>buildMinimalAuthoringRequest({...f,representation:"electoral"}),/Explicit detached simulation authoring/);
});

test("one-call prototype persists detached evidence, reopens and cannot enter automatic enrichment or Apply",async()=>{
  for(const policy of ["historical-authoring","simulation"]){
    const {prepared}=fixture({policy});
    let calls=0;
    const run=await runMinimalPoliticalAuthoringReview({prepared,representation:"electoral",maxModelCalls:1,callModel:async(system,history,opts)=>{
      calls++;assert.equal(system,"");assert.equal(opts.tool.name,"submit_political_landscape");assert.deepEqual(opts.__pinnedModel,prepared.modelPin);
      return {toolInput:wire()};
    }});
    assert.equal(calls,1);
    assert.equal(run.report.modelCalls,1);
    assert.equal(run.report.totalModelCallCeiling,1);
    assert.equal(run.report.ready.length,0);
    assert.equal(run.checkpoint.stagedWorld.politicalActors.byPolity.A,undefined);
    const opened=await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId});
    assert.equal(opened.checkpoint.factDraftsByPolity.A.authorReviewPending,true);
    const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint:opened.checkpoint,polityKey:"A",allowEntityExpansion:true});
    assert.equal(task.draft.patch.parties.length,2);
    assert.deepEqual(task.draft.records[0].prototypeEvidence.wire,wire());
    const continued=await runPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId,continuation:{modelCalls:1,totalModelCallCeiling:1},callModel:async()=>{throw Error("unexpected call")}});
    assert.equal(continued.report.modelCalls,1);
    assert.throws(()=>applyPoliticalActorReview({review:opened,polityKey:"A"}),/Only a completed/);
  }
});
test("41 distinct parties survive native compilation without a roster quota",()=>{
  const w=wire();w.parties=Array.from({length:41},(_,i)=>({...party("Party "+(i+1),i===0?"governing":"opposition",i===0?50:1,i===0?60:1),abbreviation:"P"+(i+1)}));
  const r=compile(w);
  assert.equal(r.draft.patch.parties.length,41);
  assert.equal(r.draft.patch.parties.filter(p=>p.support!==undefined).length,41);
  assert.equal(r.state.chamber.recorded,100);
});
test("run #44 replay: restore rejected numerical proposal only in detached editor, then validate corrected ledger",async()=>{
  const {readFileSync}=await import("node:fs");
  const {openAuthorReviewSource,evaluateAuthorReview}=await import("./authorReviewDraft.js");
  const {detachedPoliticalEditorState,detachedPoliticalEditorChanges}=await import("../../GameUI/detachedPoliticalEditor.js");
  const w=JSON.parse(readFileSync(new URL("./fixtures/run44-minimal-proposal.json",import.meta.url),"utf8"));
  const {prepared}=fixture({benchmarkRun:44});
  prepared.inputs.actorLegislatureScopeByPolity={A:{legislature:"Lok Sabha",legislatureSeats:543}};
  let calls=0;
  const run=await runMinimalPoliticalAuthoringReview({prepared,representation:"electoral",maxModelCalls:1,callModel:async()=>{calls++;return {toolInput:w};}});
  const original=structuredClone(run.checkpoint.factDraftsByPolity.A);
  assert.equal(original.patch.parties.length,39);
  assert.ok(original.patch.parties.every(p=>p.seats===undefined&&p.support===undefined));
  assert.equal(original.patch.politicalSystem,undefined);
  const reopened=await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId});
  const source=openAuthorReviewSource(reopened,"A");
  assert.equal(source.raw.politicalSystem.type,"parliamentary_republic");
  assert.equal(source.raw.politicalSystem.representation,"electoral");
  assert.equal(source.raw.politicalSystem.regimeCharacter,undefined);
  assert.equal(source.raw.parties.reduce((n,p)=>n+p.seats,0),551);
  assert.equal(Math.round(source.raw.parties.reduce((n,p)=>n+p.support.percent,0)*10),949);
  assert.equal(source.raw.parties.filter(p=>p.support?.basis==="generated-estimate").length,39);
  const invalid=evaluateAuthorReview(source,[],{preview:true});
  assert.equal(invalid.valid,false);
  assert.equal(invalid.nativeComplete,false);
  assert.ok(invalid.errors.some(e=>e.includes("complete explicit system")));
  assert.ok(invalid.errors.some(e=>/seats|capacity/i.test(e)));
  assert.deepEqual(invalid.classificationFields,["regimeCharacter"]);
  assert.equal(invalid.chamber.status,"overallocated");
  assert.equal(invalid.chamber.recorded,551);
  assert.ok(invalid.needs.includes("political_system"));
  assert.ok(invalid.needs.includes("quantitative_landscape"));
  assert.ok(invalid.needs.includes("entity_public_context"));
  assert.ok(invalid.publicContext.length>0);
  const editor=detachedPoliticalEditorState(source,invalid.raw);
  assert.equal(editor.parties.length,39);
  assert.equal(Number(editor.parties.find(p=>p.name==="Bharatiya Janata Party").seats),241);
  assert.equal(Number(editor.parties.find(p=>p.name==="Bharatiya Janata Party").supportPercent),36.5);
  editor.regimeCharacter="democratic";
  const classified=detachedPoliticalEditorChanges(source,[],editor);
  assert.equal(evaluateAuthorReview(source,classified,{preview:true}).valid,false);
  // Synthetic edit solely to demonstrate the native gate; not a historical correction.
  editor.parties.find(p=>p.name==="Aam Aadmi Party").seats="3";
  const changes=detachedPoliticalEditorChanges(source,[],editor);
  const repaired=evaluateAuthorReview(source,changes,{preview:true});
  assert.equal(repaired.valid,true,JSON.stringify(repaired.errors));
  assert.equal(repaired.chamber.recorded,543);
  assert.equal(repaired.raw.parties.length,39);
  assert.equal(repaired.nativeComplete,false);
  assert.equal(repaired.canonicalApplyReady,false);
  assert.deepEqual(reopened.checkpoint.factDraftsByPolity.A,original);
  const {saveDetachedAuthorReview}=await import("../politicalWorldV2/actorReview.js");
  const args={review:reopened,polityKey:"A",sourceFingerprint:source.sourceFingerprint};
  await assert.rejects(saveDetachedAuthorReview({...args,changes:classified}),/capacity|seats/i);
  await assert.rejects(saveDetachedAuthorReview({...args,changes,accepted:true}),/native completeness/);
  const saved=await saveDetachedAuthorReview({...args,changes,accepted:false});
  assert.equal(saved.checkpoint.authorReviewsByPolity.A.nativeComplete,false);
  assert.deepEqual(saved.checkpoint.factDraftsByPolity.A,original);
  const again=await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId});
  const restored=evaluateAuthorReview(openAuthorReviewSource(again,"A"),again.checkpoint.authorReviewsByPolity.A.changes,{preview:true});
  assert.equal(restored.valid,true);
  assert.equal(restored.chamber.recorded,543);
  assert.equal(calls,1);
});
test("review-only evidence cannot restore explicitly combined or rejected identities",async()=>{
  const {openAuthorReviewSource,evaluateAuthorReview}=await import("./authorReviewDraft.js");
  const {prepared}=fixture({benchmarkRun:45});
  const w=wire();w.parties.push({...party("Combined","opposition",5,0),combined:true});
  w.parties[1].support=55;
  const run=await runMinimalPoliticalAuthoringReview({prepared,representation:"electoral",maxModelCalls:1,callModel:async()=>({toolInput:w})});
  const source=openAuthorReviewSource(run,"A");
  assert.equal(source.raw.parties.length,2);
  assert.ok(source.raw.parties.every(p=>p.name!=="Combined"));
  assert.equal(source.raw.parties.reduce((n,p)=>n+p.support.percent,0),110);
  assert.equal(evaluateAuthorReview(source,[],{preview:true}).valid,false);
});

const completionRow=(name,fields,raw={})=>({
  name,
  ...(fields.includes("ideology")?{ideology:"Simulation test ideology for "+name}:{}),
  ...(fields.includes("priorities")?{priorities:["Simulation test domestic priority for "+name]}:{}),
  ...(fields.includes("foreignPolicy")?{foreignPolicy:["Simulation test foreign-policy direction for "+name]}:{}),
  ...(fields.includes("issues")?{issues:[{issue:"reform",position:35,sensitivity:60,strainResponse:20}]}:{}),
  ...(fields.includes("seats")?{seats:raw.seats}:{}),
  ...(fields.includes("support")?{support:raw.support}:{}),
  ...(fields.includes("influence")?{influence:raw.influence}:{})
});
const nationalCompletion={ideology:"Simulation test government ideology",goals:["Goal"],fears:["Fear"],ambitions:["Ambition"],domesticPressures:["Pressure"],approval:55,stability:65};
const behaviorCompletion={traits:{pragmatism:60},perceptions:[{target:"B",threat:30,opportunity:55}]};

test("flat explicit classification rejects contradictory nested aliases without inventing a regime",()=>{
  const f=fixture();
  const request=buildMinimalAuthoringRequest({...f,representation:"electoral"});
  assert.ok(request.tool.schema.required.includes("system"));
  assert.ok(request.tool.schema.required.includes("regime"));
  assert.equal(request.tool.schema.properties.government.properties.system,undefined);
  const old=wire(),g=old.government;
  const w={...old,system:g.system,regime:g.regime,government:Object.fromEntries(Object.entries(g).filter(([k])=>!["system","regime"].includes(k)))};
  const good=compile(w,f);
  assert.equal(good.draft.patch.politicalSystem.type,"parliamentary_republic");
  assert.equal(good.draft.patch.politicalSystem.regimeCharacter,"democratic");
  assert.equal(good.draft.patch.parties.length,2);
  const bad=compile({...w,government:{...w.government,system:"absolute_monarchy"}},f);
  assert.equal(bad.draft.patch.politicalSystem,undefined);
  assert.ok(bad.draft.rejected.some(r=>r.error.includes("conflicting explicit classification")));
});

test("closed completion replays #44 and acquires missing behavior without rewriting the roster",async()=>{
  const {readFileSync}=await import("node:fs");
  const {buildMinimalCompletionRequest}=await import("./minimalAuthoringProposal.js");
  const {openAuthorReviewSource,evaluateAuthorReview}=await import("./authorReviewDraft.js");
  const {inspect}=await import("./factCompiler.js");
  const w=JSON.parse(readFileSync(new URL("./fixtures/run44-minimal-proposal.json",import.meta.url),"utf8"));
  const {prepared}=fixture({benchmarkRun:46});
  prepared.inputs.actorLegislatureScopeByPolity={A:{legislature:"Lok Sabha",legislatureSeats:543}};
  let calls=0;
  let before;
  const run=await runMinimalPoliticalAuthoringReview({prepared,representation:"electoral",maxModelCalls:2,callModel:async(_system,history,opts)=>{
    calls++;
    if(calls===1){assert.equal(opts.tool.name,"submit_political_landscape");return {toolInput:w};}
    assert.equal(calls,2);
    assert.equal(opts.tool.name,"complete_political_landscape");
    const {loadPoliticalWorldV2Checkpoint}=await import("../politicalWorldV2/storage.js");
    const saved=await loadPoliticalWorldV2Checkpoint(prepared.reviewId);
    assert.equal(saved.modelCalls,2);
    before=structuredClone(saved.factDraftsByPolity.A);
    assert.equal(before.calls,1);
    assert.equal(before.patch.parties.length,39);
    const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint:saved,polityKey:"A",allowEntityExpansion:true});
    const request=buildMinimalCompletionRequest({input:task.target,roundZeroContext:prepared.inputs.roundZeroContext,representation:"electoral",draft:before});
    assert.deepEqual(opts.tool,request.tool);
    assert.equal(request.plan.entities.allowNew,false);
    assert.equal(request.plan.entities.targets.length,39);
    assert.ok(history[0].parts[0].text.includes("Correct rejected numerical proposals only"));
    const parties=request.plan.entities.targets.map(t=>{
      const raw=w.parties.find(p=>p.name===t.name);
      const corrected={...raw};
      if(t.name==="Aam Aadmi Party")corrected.seats=3; // synthetic arithmetic correction, not a factual endorsement
      return completionRow(t.name,t.fields,corrected);
    });
    // The closed plan does not permit discovery from the second response.
    parties.push({name:"Unrequested party",ideology:"Should be rejected",seats:1,support:1});
    return {toolInput:{system:"parliamentary_republic",regime:"democratic",parties,national:nationalCompletion,...behaviorCompletion}};
  }});
  assert.equal(calls,2);
  assert.equal(run.report.modelCalls,2);
  assert.equal(run.report.totalModelCallCeiling,2);
  assert.equal(run.report.ready.length,0);
  assert.equal(run.checkpoint.stagedWorld.politicalActors.byPolity.A,undefined);
  const opened=await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId});
  const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint:opened.checkpoint,polityKey:"A",allowEntityExpansion:true});
  const d=task.draft;
  assert.equal(d.calls,2);
  assert.equal(d.records.length,2);
  assert.deepEqual(d.records[0].prototypeEvidence,before.records[0].prototypeEvidence);
  assert.deepEqual(d.patch.parties.map(p=>[p.id,p.name,p.publicDescription]),before.patch.parties.map(p=>[p.id,p.name,p.publicDescription]));
  assert.equal(d.patch.parties.length,39);
  assert.ok(d.rejected.some(r=>r.error==="Unknown or duplicate completion identity"));
  const source=openAuthorReviewSource(opened,"A");
  const result=evaluateAuthorReview(source,[],{preview:true});
  assert.equal(result.valid,true,JSON.stringify(result.errors));
  assert.equal(result.chamber.recorded,543);
  assert.equal(result.raw.parties.every(p=>p.support?.basis==="generated-estimate"),true);
  assert.equal(result.raw.parties.every(p=>p.publicPriorities?.length&&p.publicForeignPolicy?.length&&p.politicalResponse?.issues?.reform),true);
  assert.equal(result.raw.politicalSystem.regimeCharacter,"democratic");
  assert.equal(result.raw.perceptions.B.threat,30);
  assert.equal(result.raw.traits.pragmatism,60);
  assert.equal(result.canonicalApplyReady,false);
  const state=inspect(task.input,d);
  assert.equal(state.actorReady,true,JSON.stringify({needs:state.needs,missingMetrics:state.missingMetrics,missingSeats:state.missingSeats,pendingReferences:state.pendingReferences,chamber:state.chamber,representation:state.representation}));
  assert.equal(result.nativeComplete,true,JSON.stringify(result.needs));
  assert.throws(()=>applyPoliticalActorReview({review:opened,polityKey:"A"}),/Only a completed/);
});

test("closed completion preserves accepted seats/support and first evidence on failed or malicious completion",async()=>{
  for(const [benchmarkRun,fail] of [[47,true],[48,false]]){
    const {prepared}=fixture({benchmarkRun});
    let calls=0;
    const run=await runMinimalPoliticalAuthoringReview({prepared,representation:"electoral",maxModelCalls:2,callModel:async(_s,_h,opts)=>{
      calls++;
      if(calls===1)return {toolInput:wire()};
      if(fail)throw Error("synthetic transport failure");
      assert.equal(opts.tool.schema.properties.parties.items.properties.seats,undefined);
      assert.equal(opts.tool.schema.properties.parties.items.properties.support,undefined);
      return {toolInput:{parties:[
        {...completionRow("Civic",["ideology","priorities","foreignPolicy","issues"]),seats:0,support:0},
        {...completionRow("Rural",["ideology","priorities","foreignPolicy","issues"]),seats:100,support:100}
      ],national:nationalCompletion,...behaviorCompletion}};
    }});
    assert.equal(calls,2);
    const opened=await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId});
    const draft=opened.checkpoint.factDraftsByPolity.A;
    assert.equal(draft.calls,2);
    assert.deepEqual(draft.records[0].prototypeEvidence.wire,wire());
    assert.equal(draft.patch.parties.length,2);
    assert.deepEqual(draft.patch.parties.map(p=>p.seats),[60,40]);
    assert.deepEqual(draft.patch.parties.map(p=>p.support.percent),[55,40]);
    assert.equal(draft.records[1].status,fail?"failed":"answered");
    assert.equal(run.report.ready.length,0);
    if(fail)assert.match(opened.checkpoint.pauseReason,/first proposal retained/);
    const continued=await runPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId,continuation:{modelCalls:2,totalModelCallCeiling:2},callModel:async()=>{throw Error("unexpected third call")}});
    assert.equal(continued.report.modelCalls,2);
  }
});

test("closed completion retains non-electoral representation and fictional scenario authority",async()=>{
  const {prepared}=fixture({policy:"simulation",benchmarkRun:49,history:"Authoritative fictional timeline: King Ada rules through a royal council."});
  const first={system:"absolute_monarchy",regime:"authoritarian",government:{form:"Royal council",headOfState:{name:"King Ada",title:"King"},headOfGovernment:{name:"King Ada",title:"King"},decisionMaker:{name:"King Ada",office:"headOfState",title:"King"}},groups:[{name:"Royal Council",influence:95,role:"ruling",description:"Dynastic leadership."},{name:"Merchants",influence:65,role:"organized interests",description:"Commercial network."}]};
  let calls=0;
  const run=await runMinimalPoliticalAuthoringReview({prepared,representation:"court_factions",maxModelCalls:2,callModel:async(_s,history,opts)=>{
    calls++;
    assert.ok(history[0].parts[0].text.includes("King Ada rules through a royal council."));
    assert.equal(opts.tool.schema.properties.parties,undefined);
    if(calls===1)return {toolInput:first};
    assert.equal(opts.tool.schema.properties.groups.items.properties.support,undefined);
    assert.equal(opts.tool.schema.properties.groups.items.properties.seats,undefined);
    assert.equal(opts.tool.schema.properties.groups.items.properties.influence,undefined);
    return {toolInput:{groups:first.groups.map(g=>completionRow(g.name,["ideology","priorities","foreignPolicy","issues"])),national:nationalCompletion,...behaviorCompletion}};
  }});
  assert.equal(calls,2);
  const draft=run.checkpoint.factDraftsByPolity.A;
  assert.equal(draft.patch.politicalSystem.representation,"court_factions");
  assert.deepEqual(draft.patch.powerBlocs.map(g=>g.influence.percent),[95,65]);
  assert.equal(draft.patch.parties?.length||0,0);
  assert.ok(draft.patch.powerBlocs.every(g=>g.publicForeignPolicy.length&&g.politicalResponse.issues.reform));
  assert.equal(draft.patch.government.legislatureSeats,undefined);
  assert.deepEqual(draft.referenceDates,[]);
});

test("run #45 exact quoted-array response recovers the roster and reaches the existing completion call",async()=>{
  const {readFileSync}=await import("node:fs");
  const {decodeMinimalProposalWire,minimalAuthoringSchema,buildMinimalCompletionRequest}=await import("./minimalAuthoringProposal.js");
  const {openAuthorReviewSource,evaluateAuthorReview}=await import("./authorReviewDraft.js");
  const {prepared,input}=fixture({benchmarkRun:50});
  prepared.inputs.actorLegislatureScopeByPolity={A:{legislature:"Lok Sabha",legislatureSeats:543}};
  const w=JSON.parse(readFileSync(new URL("./fixtures/run45-minimal-proposal.json",import.meta.url),"utf8"));
  const decoded=decodeMinimalProposalWire(w,minimalAuthoringSchema(input,"electoral"),{allowMisplacedMetadata:true});
  assert.equal(typeof w.parties,"string");
  assert.equal(decoded.wire.parties.length,27);
  assert.equal(decoded.wire.parties.reduce((n,p)=>n+p.seats,0),525);
  assert.equal(Math.round(decoded.wire.parties.reduce((n,p)=>n+p.support,0)*100),8525);
  assert.equal(decoded.wire.system,"parliamentary_republic");
  assert.equal(decoded.wire.regime,undefined);
  assert.deepEqual(decoded.notes,[{path:"parties",reason:"Decoded quoted JSON array",rows:27,movedFields:["system","uncertainties"]}]);
  let calls=0;
  const run=await runMinimalPoliticalAuthoringReview({prepared,representation:"electoral",maxModelCalls:2,callModel:async(_s,history,opts)=>{
    calls++;
    if(calls===1)return {toolInput:w};
    assert.equal(opts.tool.name,"complete_political_landscape");
    const {loadPoliticalWorldV2Checkpoint}=await import("../politicalWorldV2/storage.js");
    const saved=await loadPoliticalWorldV2Checkpoint(prepared.reviewId);
    const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint:saved,polityKey:"A",allowEntityExpansion:true});
    const first=task.draft;
    assert.equal(first.patch.parties.length,27,JSON.stringify(first.rejected));
    assert.deepEqual(first.records[0].prototypeEvidence.wire,w);
    const req=buildMinimalCompletionRequest({input:task.target,roundZeroContext:prepared.inputs.roundZeroContext,representation:"electoral",draft:first});
    assert.equal(req.plan.entities.targets.length,27);
    assert.ok(history[0].parts[0].text.includes('"proposed":{"seats":240,"support":36.5}'));
    assert.equal(req.plan.entities.allowNew,false);
    // Preserve the actual proposed numbers, including an invalid extra-
    // parliamentary allocation. The native compiler must still reject it.
    const parties=req.plan.entities.targets.map(t=>completionRow(t.name,t.fields,decoded.wire.parties.find(p=>p.name===t.name)));
    return {toolInput:{system:"parliamentary_republic",regime:"democratic",parties:JSON.stringify(parties),national:nationalCompletion,...behaviorCompletion}};
  }});
  assert.equal(calls,2);
  assert.equal(run.report.modelCalls,2);
  const reopened=await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId});
  const d=reopened.checkpoint.factDraftsByPolity.A;
  assert.equal(d.patch.parties.length,27);
  assert.deepEqual(d.records[0].prototypeEvidence.wire,w);
  assert.equal(d.records[1].completionEvidence.notes[0].rows,27);
  assert.equal(typeof d.records[1].completionEvidence.wire.parties,"string");
  assert.equal(d.patch.politicalSystem.regimeCharacter,"democratic");
  assert.ok(d.patch.parties.every(p=>p.publicForeignPolicy?.length));
  const result=evaluateAuthorReview(openAuthorReviewSource(reopened,"A"),[],{preview:true});
  assert.equal(result.nativeComplete,false);
  assert.equal(result.canonicalApplyReady,false);
  assert.equal(run.checkpoint.stagedWorld.politicalActors.byPolity.A,undefined);
});
test("quoted-array decoding is bounded and fails closed on malformed or conflicting siblings",async()=>{
  const {decodeMinimalProposalWire,minimalAuthoringSchema}=await import("./minimalAuthoringProposal.js");
  const schema=minimalAuthoringSchema(fixture().input,"electoral");
  const rows=[party('Civic [brackets] "quoted"', "governing",55,60)];
  const json=JSON.stringify(rows);
  const decode=wire=>decodeMinimalProposalWire(wire,schema,{allowMisplacedMetadata:true});
  assert.deepEqual(decode({parties:json}).wire.parties,rows);
  for(const w of [
    {parties:json+', "system":"parliamentary_republic"',system:"parliamentary_republic"},
    {parties:json+', "system":"parliamentary_republic", "system":"absolute_monarchy"'},
    {parties:json+', "__proto__":{"bad":true}'},
    {parties:json+', "government":{}'},
    {parties:json+', "regime":"imaginary"'},
    {parties:json+', "uncertainties":["incomplete"'},
    {parties:json+' trailing prose'},
    {parties:JSON.stringify(Array.from({length:129},()=>rows[0]))},
    {parties:json.slice(0,-1)}
  ]){
    assert.deepEqual(decode(w),{wire:w,notes:[]});
  }
  assert.equal(decodeMinimalProposalWire({parties:json+', "system":"parliamentary_republic"'},schema).notes.length,0);
});
test("unrecoverable roster is explicitly reported instead of silently appearing finished",async()=>{
  const {prepared}=fixture({benchmarkRun:51});
  let calls=0;
  const run=await runMinimalPoliticalAuthoringReview({prepared,representation:"electoral",maxModelCalls:2,callModel:async()=>{calls++;return {toolInput:{government:gov(),parties:"[invalid truncated"}};}});
  assert.equal(calls,1);
  assert.match(run.checkpoint.pauseReason,/Completion unavailable/);
  assert.equal(run.report.ready.length,0);
  assert.equal(run.checkpoint.factDraftsByPolity.A.records[0].prototypeEvidence.wire.parties,"[invalid truncated");
});

test("authoring rule scope preserves history, political/diplomatic/general and unknown sections",async()=>{
  const {scopePoliticalAuthoringRules}=await import("./minimalAuthoringProposal.js");
  const rules=["Unheaded constraint.","--- General Simulation Rules ---","General fact.","--- Military/War Rules ---","Unit sizes.","---Political World Rules---","Keep the parliament.","--- National Stats sheet rules ---","Runtime stat milestones.","--- Custom starting canon ---","Keep this unknown section.","--- Rostra rules ---","Runtime post count.","--- Diplomacy Rules ---","Keep diplomatic restrictions."].join("\n");
  const r=scopePoliticalAuthoringRules(rules);
  assert.deepEqual(r.omitted.map(x=>x.heading),["Military/War Rules","National Stats sheet rules","Rostra rules"]);
  for(const s of ["Unheaded constraint.","General fact.","Keep the parliament.","Keep this unknown section.","Keep diplomatic restrictions."])assert.ok(r.text.includes(s));
  for(const s of ["Unit sizes.","Runtime stat milestones.","Runtime post count."])assert.ok(!r.text.includes(s));
  assert.equal(scopePoliticalAuthoringRules("Unstructured canon must remain.").text,"Unstructured canon must remain.");
  const f=fixture({history:"Authoritative historical divergence.",rules});
  const request=buildMinimalAuthoringRequest({...f,representation:"electoral"});
  assert.ok(request.user.includes("Authoritative historical divergence."));
  assert.deepEqual(request.contextScope.omittedRuleSections,r.omitted);
});
test("explicit source classification is protected without copying the old roster",async()=>{
  const {authorFieldProtected,openAuthorReviewSource}=await import("./authorReviewDraft.js");
  const {explicitSourceClassification}=await import("./minimalAuthoringProposal.js");
  const s={type:"parliamentary_republic",representation:"electoral",regimeCharacter:"hybrid"};
  const actor={politicalSystem:s,government:{legislature:"Assembly",legislatureSeats:100},parties:[{id:"old",name:"Old source party",role:"governing"}]};
  const f=fixture({actor,fresh:true,benchmarkRun:52});
  assert.deepEqual(f.input.authoringClassification,s);
  assert.equal(f.input.baseline,null);
  assert.equal(explicitSourceClassification({type:s.type,regimeCharacter:s.regimeCharacter}),null);
  const request=buildMinimalAuthoringRequest({...f,representation:"electoral"});
  assert.equal(request.tool.schema.properties.system,undefined);
  assert.equal(request.tool.schema.properties.regime,undefined);
  assert.ok(request.user.includes('"regimeCharacter":"hybrid"'));
  assert.ok(!request.user.includes("Old source party"));
  assert.throws(()=>buildMinimalAuthoringRequest({...f,representation:"court_factions"}),/conflicts with authored classification/);
  const w=wire();delete w.government.regime;delete w.government.system;
  w.regime="democratic"; // hostile model echo, not source authority
  const run=await runMinimalPoliticalAuthoringReview({prepared:f.prepared,representation:"electoral",maxModelCalls:1,callModel:async()=>({toolInput:w})});
  const d=run.checkpoint.factDraftsByPolity.A;
  assert.equal(d.patch.politicalSystem.regimeCharacter,"hybrid");
  assert.equal(d.patch.parties.length,2);
  assert.deepEqual(d.patch.parties.map(p=>p.seats),[60,40]);
  assert.ok(d.rejected.some(r=>r.error.includes("conflicts with authored")));
  const reopened=await openPoliticalActorReview({prepared:f.prepared,expectedReviewId:f.prepared.reviewId});
  const source=openAuthorReviewSource(reopened,"A");
  for(const k of Object.keys(s))assert.equal(authorFieldProtected(source,"politicalSystem",null,k),true);
  assert.deepEqual(d.records[0].prototypeEvidence.sourceClassification,s);
  assert.equal(authorFieldProtected(source,"politicalSystem",null,"notes"),false);
});
test("exact #46 source classification and scoped completion keep quantitative lanes independent",async()=>{
  const {readFileSync}=await import("node:fs");
  const {buildMinimalCompletionRequest,compileMinimalCompletion,decodeMinimalProposalWire,minimalAuthoringSchema}=await import("./minimalAuthoringProposal.js");
  const {inspect}=await import("./factCompiler.js");
  const data=JSON.parse(readFileSync(new URL("./fixtures/run46-scoped-proposal.json",import.meta.url),"utf8"));
  const f=fixture({actor:{politicalSystem:data.classification,government:data.scope},fresh:true,history:data.history,rules:data.rules,benchmarkRun:53});
  const original=decodeMinimalProposalWire(data.wires[0],minimalAuthoringSchema(f.input,"electoral"),{allowMisplacedMetadata:true}).wire;
  assert.equal(original.parties.length,28);
  assert.equal(original.parties.reduce((n,p)=>n+p.seats,0),537);
  const request=buildMinimalAuthoringRequest({...f,representation:"electoral"});
  assert.ok(request.user.includes(data.history));
  assert.ok(request.user.includes("Political World Rules"));
  assert.ok(!request.user.includes("Modern Military hierarchy"));
  assert.ok(!request.user.includes("Rostra should ALWAYS"));
  assert.ok(request.user.length<data.originalUserChars[0]*0.65);
  const first=compile(data.wires[0],f);
  assert.equal(first.draft.patch.politicalSystem.regimeCharacter,"hybrid");
  assert.equal(first.draft.patch.parties.length,28);
  assert.equal(first.draft.patch.parties.filter(p=>p.support!==undefined).length,28,JSON.stringify(first.draft.rejected.slice(-6)));
  assert.equal(first.draft.patch.parties.filter(p=>p.seats!==undefined).length,0);
  const structure=buildMinimalCompletionRequest({...f,representation:"electoral",draft:first.draft,phase:"structure"});
  assert.ok(structure.user.includes('"knownProposedTotal":544'));
  assert.ok(structure.user.includes('"excess":1'));
  assert.ok(!structure.user.includes("Allowed perception targets"));
  assert.equal(structure.tool.schema.properties.regime,undefined);
  assert.equal(structure.tool.schema.properties.national,undefined);
  assert.equal(structure.tool.schema.properties.parties.items.properties.support,undefined);
  assert.equal(structure.tool.schema.properties.parties.items.properties.foreignPolicy,undefined);
  // Actual #46 second reply, projected through the structural scope, must
  // not override accepted source classification or bypass ledger validation.
  const second=compileMinimalCompletion({input:f.input,draft:first.draft,representation:"electoral",request:structure,wire:data.wires[1]});
  assert.equal(second.draft.patch.politicalSystem.regimeCharacter,"hybrid");
  assert.equal(second.draft.patch.parties.filter(p=>p.support!==undefined).length,28);
  assert.equal(second.draft.patch.parties.find(p=>p.name.startsWith("Unlisted smaller parties")).seats,undefined);
  assert.equal(second.state.actorReady,false);
  assert.deepEqual(second.draft.records[1].completionEvidence.wire,data.wires[1]);
  // New live path: distinct scoped calls; synthetic correction is a test
  // fixture only, not a historically endorsed allocation.
  const phases=[],lengths=[];
  const run=await runMinimalPoliticalAuthoringReview({prepared:f.prepared,representation:"electoral",callModel:async(_s,history,opts)=>{
    lengths.push(history[0].parts[0].text.length);
    if(phases.length===0){phases.push("foundation");return {toolInput:data.wires[0]};}
    const props=opts.tool.schema.properties;
    if(props.parties?.items.properties.seats){
      phases.push("structure");
      assert.equal(props.parties.items.properties.ideology,undefined);
      assert.equal(props.parties.items.properties.support,undefined);
      return {toolInput:{parties:original.parties.map(p=>({name:p.name,seats:p.abbreviation==="AAP"?p.seats-1:p.seats})),independentSeats:7,vacancies:0}};
    }
    if(props.parties){
      phases.push("entities");
      assert.equal(props.national,undefined);
      assert.equal(props.traits,undefined);
      assert.equal(props.parties.items.properties.seats,undefined);
      assert.ok(props.parties.items.required.includes("foreignPolicy"));
      const rows=data.wires[1].parties.map(({name,ideology,priorities,issues})=>({name,ideology,priorities,issues,foreignPolicy:["Synthetic fixture foreign-policy outlook for "+name]}));
      return {toolInput:{parties:rows}};
    }
    phases.push("national");
    assert.ok(props.national);
    assert.ok(props.traits);
    assert.equal(props.parties,undefined);
    return {toolInput:{national:nationalCompletion,...behaviorCompletion}};
  }});
  assert.deepEqual(phases,["foundation","structure","entities","national"]);
  assert.equal(run.report.modelCalls,4);
  assert.equal(run.report.totalModelCallCeiling,4);
  const opened=await openPoliticalActorReview({prepared:f.prepared,expectedReviewId:f.prepared.reviewId});
  const task=prepareFactActorTask({inputs:f.prepared.inputs,checkpoint:opened.checkpoint,polityKey:"A",allowEntityExpansion:true});
  assert.equal(task.draft.records.length,4);
  assert.equal(task.draft.patch.politicalSystem.regimeCharacter,"hybrid");
  assert.equal(task.draft.patch.parties.length,28);
  assert.equal(task.draft.patch.parties.filter(p=>p.support!==undefined).length,28);
  assert.equal(task.draft.patch.parties.filter(p=>p.seats!==undefined).length,28);
  assert.equal(task.draft.patch.parties.filter(p=>p.publicForeignPolicy?.length).length,28);
  const state=inspect(task.input,task.draft);
  assert.equal(state.chamber.recorded,543);
  assert.equal(state.actorReady,true,JSON.stringify({needs:state.needs,missingMetrics:state.missingMetrics,missingSeats:state.missingSeats,chamber:state.chamber}));
  assert.equal(run.report.ready.length,0);
  assert.equal(run.checkpoint.stagedWorld.politicalActors.byPolity.A,undefined);
  assert.deepEqual(task.draft.records[0].prototypeEvidence.wire,data.wires[0]);
  assert.ok(lengths.slice(1).every(n=>n<data.originalUserChars[1]));
  console.log("Exact #46 scoped request chars (fixture context):",lengths.join(", "));
});
test("scoped runner skips unnecessary structural phase and stops after a failed later phase",async()=>{
  for(const [benchmarkRun,fail] of [[54,false],[55,true]]){
    const f=fixture({benchmarkRun});
    let calls=0;
    const run=await runMinimalPoliticalAuthoringReview({prepared:f.prepared,representation:"electoral",callModel:async(_s,_h,opts)=>{
      calls++;
      if(calls===1)return {toolInput:wire()};
      if(calls===2){
        assert.ok(opts.tool.schema.properties.parties.items.properties.foreignPolicy);
        assert.equal(opts.tool.schema.properties.parties.items.properties.seats,undefined);
        return {toolInput:{parties:["Civic","Rural"].map(name=>completionRow(name,["ideology","priorities","foreignPolicy","issues"]))}};
      }
      assert.equal(calls,3);
      assert.equal(opts.tool.schema.properties.parties,undefined);
      if(fail)throw Error("synthetic national failure");
      return {toolInput:{national:nationalCompletion,...behaviorCompletion}};
    }});
    assert.equal(calls,3);
    const opened=await openPoliticalActorReview({prepared:f.prepared,expectedReviewId:f.prepared.reviewId});
    const d=opened.checkpoint.factDraftsByPolity.A;
    assert.equal(d.records.length,3);
    assert.deepEqual(d.patch.parties.map(p=>p.seats),[60,40]);
    assert.ok(d.patch.parties.every(p=>p.publicForeignPolicy?.length));
    assert.equal(d.records[2].status,fail?"failed":"answered");
    assert.equal(run.report.ready.length,0);
  }
});

test("older detached proposals remain reopenable without retroactively adopting source classification",async()=>{
  const {authorFieldProtected,openAuthorReviewSource}=await import("./authorReviewDraft.js");
  const actor={politicalSystem:{type:"parliamentary_republic",representation:"electoral",regimeCharacter:"hybrid"},government:{legislature:"Assembly",legislatureSeats:100}};
  const f=fixture({actor,fresh:true,benchmarkRun:56});
  const source=f.prepared.inputs.actorClassificationByPolity;
  delete f.prepared.inputs.actorClassificationByPolity; // old prepare path
  const run=await runMinimalPoliticalAuthoringReview({prepared:f.prepared,representation:"electoral",maxModelCalls:1,callModel:async()=>({toolInput:wire()})});
  const before=structuredClone(run.checkpoint.factDraftsByPolity.A);
  f.prepared.inputs.actorClassificationByPolity=source;
  const reopened=await openPoliticalActorReview({prepared:f.prepared,expectedReviewId:f.prepared.reviewId});
  assert.deepEqual(reopened.checkpoint.factDraftsByPolity.A,before);
  const review=openAuthorReviewSource(reopened,"A");
  assert.equal(review.raw.politicalSystem.regimeCharacter,"democratic");
  assert.equal(authorFieldProtected(review,"politicalSystem",null,"regimeCharacter"),false);
});
test("default scoped authoring respects explicit non-electoral source classification",async()=>{
  const f=fixture({policy:"simulation",actor:{politicalSystem:{type:"absolute_monarchy",representation:"court_factions",regimeCharacter:"authoritarian"}},fresh:true,history:"Authoritative canon: King Ada rules through the Royal Council.",benchmarkRun:57});
  const first={government:{form:"Royal council",headOfState:{name:"King Ada",title:"King"},headOfGovernment:{name:"King Ada",title:"King"},decisionMaker:{name:"King Ada",office:"headOfState",title:"King"}},groups:[{name:"Royal Council",influence:95,role:"ruling",description:"Dynastic leadership."},{name:"Merchants",influence:65,role:"organized interests",description:"Commercial network."}]};
  let calls=0;
  const run=await runMinimalPoliticalAuthoringReview({prepared:f.prepared,representation:"court_factions",callModel:async(_s,history,opts)=>{
    calls++;
    assert.ok(history[0].parts[0].text.includes("King Ada rules through the Royal Council."));
    const p=opts.tool.schema.properties;
    assert.equal(p.parties,undefined);
    assert.equal(p.regime,undefined);
    if(calls===1)return {toolInput:first};
    if(calls===2){
      assert.ok(p.groups.items.properties.foreignPolicy);
      assert.equal(p.groups.items.properties.influence,undefined);
      return {toolInput:{groups:first.groups.map(g=>completionRow(g.name,["ideology","priorities","foreignPolicy","issues"]))}};
    }
    assert.equal(calls,3);
    assert.equal(p.groups,undefined);
    return {toolInput:{national:nationalCompletion,...behaviorCompletion}};
  }});
  assert.equal(calls,3);
  assert.equal(run.checkpoint.factDraftsByPolity.A.patch.politicalSystem.regimeCharacter,"authoritarian");
  assert.deepEqual(run.checkpoint.factDraftsByPolity.A.patch.powerBlocs.map(g=>g.influence.percent),[95,65]);
  assert.equal(run.checkpoint.factDraftsByPolity.A.patch.government.legislatureSeats,undefined);
});

test("exact #47 replay recovers nonempty entity context and preserves missing fields",async()=>{
  const {readFileSync}=await import("node:fs");
  const {decodeMinimalProposalWire,buildMinimalCompletionRequest}=await import("./minimalAuthoringProposal.js");
  const {openAuthorReviewSource,evaluateAuthorReview}=await import("./authorReviewDraft.js");
  const data=JSON.parse(readFileSync(new URL("./fixtures/run47-minimal-proposal.json",import.meta.url),"utf8"));
  const f=fixture({actor:{politicalSystem:data.classification,government:data.scope},fresh:true,benchmarkRun:58});
  let calls=0;
  const run=await runMinimalPoliticalAuthoringReview({prepared:f.prepared,representation:"electoral",callModel:async()=>({toolInput:data.wires[calls++]})});
  assert.equal(calls,4);
  const reopened=await openPoliticalActorReview({prepared:f.prepared,expectedReviewId:f.prepared.reviewId});
  const d=reopened.checkpoint.factDraftsByPolity.A;
  assert.equal(d.patch.parties.length,23);
  assert.equal(d.patch.parties.filter(p=>p.seats!==undefined&&p.support!==undefined).length,23);
  assert.equal(d.patch.parties.filter(p=>p.ideology&&p.publicPriorities?.length&&Object.keys(p.politicalResponse?.issues||{}).length).length,23);
  assert.equal(d.patch.parties.filter(p=>p.publicForeignPolicy?.length).length,17);
  assert.equal(d.patch.parties.filter(p=>!Object.hasOwn(p,"publicForeignPolicy")).length,6);
  assert.equal(d.patch.parties.reduce((n,p)=>n+Object.keys(p.politicalResponse.issues).length,0),84);
  assert.deepEqual(d.records[2].completionEvidence.wire,data.wires[2]);
  assert.equal(d.records[2].completionEvidence.notes[0].suffix,"surplus-brace");
  assert.equal(d.patch.politicalSystem.regimeCharacter,"hybrid");
  const result=evaluateAuthorReview(openAuthorReviewSource(reopened,"A"),[],{preview:true});
  assert.equal(result.chamber.recorded,543);
  // Full-depth native rules intentionally reject generated empty lists.
  assert.equal(result.nativeComplete,false);
  assert.equal(result.publicContext.filter(t=>t.fields.includes("publicForeignPolicy")).length,6);
  assert.equal(result.canonicalApplyReady,false);
  assert.equal(run.report.ready.length,0);
  // A second surplus brace or duplicate JSON key remains ambiguous.
  const task=prepareFactActorTask({inputs:f.prepared.inputs,checkpoint:reopened.checkpoint,polityKey:"A",allowEntityExpansion:true});
  const first=compile(data.wires[0],f);
  const req=buildMinimalCompletionRequest({input:task.target,roundZeroContext:f.prepared.inputs.roundZeroContext,representation:"electoral",draft:first.draft,phase:"entities"});
  for(const parties of [data.wires[2].parties+"}",'[{"name":"Civic","name":"Rural"}]}','[{"name":"Civic"}] trailing']){
    assert.deepEqual(decodeMinimalProposalWire({parties},req.tool.schema),{wire:{parties},notes:[]});
  }
});

test("shared decoder handles quoted requested nested containers without changing text or unknown fields",async()=>{
  const {decodeMinimalProposalWire,minimalAuthoringSchema}=await import("./minimalAuthoringProposal.js");
  const schema=minimalAuthoringSchema(fixture().input,"electoral");
  const w={government:JSON.stringify(gov()),parties:JSON.stringify([JSON.stringify(party("Civic","governing",55,60))])+"}",unlisted:"[1,2]",unknown:'{"name":"Never promote"}'};
  const r=decodeMinimalProposalWire(w,schema);
  assert.deepEqual(r.wire.government,gov());
  assert.deepEqual(r.wire.parties,[party("Civic","governing",55,60)]);
  assert.equal(r.wire.unlisted,w.unlisted);
  assert.equal(r.wire.unknown,w.unknown);
  assert.equal(typeof w.government,"string");
});

function batchFixture(run){
  const keys=Array.from({length:10},(_,i)=>"Fixture Polity "+i);
  const byPolity=Object.fromEntries(keys.map((key,i)=>{
    const faction=i===8,oneParty=i===9;
    const politicalSystem=faction?{type:"absolute_monarchy",representation:"court_factions",regimeCharacter:"authoritarian"}:oneParty?{type:"one_party_state",representation:"party_state",regimeCharacter:"authoritarian"}:{type:"parliamentary_republic",representation:"electoral",regimeCharacter:"democratic"};
    return [key,{politicalSystem,...(!faction&&!oneParty?{government:{legislature:"Assembly",legislatureSeats:100}}:{})}];
  }));
  const details={scenario:{id:"scoped-ten-actor-fixture",name:"Ten actor synthetic test"},data:{game:{country:keys[0],startDate:"2026-01-01",gameDate:"2026-01-01"},world:{canonModelVersion:2,canonContext:{universe:{type:"custom"},referenceAuthority:"none"},startingTimelineText:"Established fixture canon.",ownerCodes:keys,polityOverrides:Object.fromEntries(keys.map(key=>[key,{name:key,status:"active"}])),politicalActors:{schemaVersion:1,byPolity},institutions:{schemaVersion:1,byId:{}},agreements:[]}}};
  const prepared=preparePoliticalActorReview({details,targets:keys,fresh:true,evidencePolicy:"historical-authoring",benchmarkRun:run,modelPin:{id:"test",provider:"test",model:"model"}});
  return {keys,details,prepared};
}
function batchProvider(keys,counts,{malformedKey=null,failKey=null,emptyKeys=[]}={}){
  return async(_s,history,opts)=>{
    const text=history[0].parts[0].text;
    const key=keys.find(k=>text.includes("for "+k+" on 2026-01-01"));
    assert.ok(key,"Unexpected batch task or alignment request: "+opts.tool.name);
    assert.equal(opts.__pinnedModel.id,"test");
    const count=(counts.get(key)||0)+1;counts.set(key,count);
    assert.ok(count<=(emptyKeys.includes(key)?4:3));
    const i=keys.indexOf(key),faction=i===8,oneParty=i===9,p=opts.tool.schema.properties;
    // Give out-of-order results to the real scheduler.
    await new Promise(resolve=>setTimeout(resolve,(9-i)%3));
    if(failKey===key&&count===2)throw Error("synthetic transport failure");
    const names=faction?["Royal Council","Merchants"]:oneParty?["Civic","Rural"]:["Civic","Rural"];
    if(count===1){
      assert.equal(opts.tool.name,"submit_political_landscape");
      if(key===malformedKey)return {toolInput:{government:gov(),parties:"[truncated"}};
      const g=faction?{form:"Royal council",headOfState:{name:key+" Monarch",title:"King"},headOfGovernment:{name:key+" Premier",title:"Premier"},decisionMaker:{name:key+" Premier",office:"headOfGovernment",title:"Premier"}}:{...gov(),headOfState:{name:key+" President",title:"President"},headOfGovernment:{name:key+" Premier",title:"Premier"},decisionMaker:{name:key+" Premier",office:"headOfGovernment",title:"Premier"}};
      delete g.system;delete g.regime;
      if(faction||oneParty){delete g.legislature;delete g.capacity;delete g.nextElection;}
      const groups=names.map((name,j)=>({name,influence:j?45:90,role:j?"organized interests":"ruling",description:name+" is a distinct political force."}));
      const parties=oneParty?names.map((name,j)=>({name,abbreviation:name[0],influence:j?10:90,role:j?"opposition":"governing",description:name+" is a distinct party."})):names.map((name,j)=>party(name,j?"opposition":"governing",j?40:55,j?40:60));
      const w=faction?{government:g,groups}:oneParty?{government:g,parties,groups:[{name:"Trade Unions",influence:25,role:"organized interests",description:"Independent labor influence."}]}:{government:g,parties};
      // Exercise transport recovery across multiple representations, not just India.
      const field=faction?"groups":"parties";
      w[field]=JSON.stringify(w[field])+(i%2===0?"}":"");
      if(i%3===0)w.government=JSON.stringify(g);
      return {toolInput:w};
    }
    if(count===2){
      assert.ok(!p.national&&!p.traits);
      const rows=names.map(name=>completionRow(name,["ideology","priorities","foreignPolicy","issues"]));
      if(emptyKeys.includes(key))rows[0].foreignPolicy=[];
      const reply=faction?{groups:JSON.stringify(rows)+"}"}:oneParty?{parties:JSON.stringify(rows)+"}",groups:[completionRow("Trade Unions",["ideology","priorities","foreignPolicy","issues"])]}:{parties:JSON.stringify(rows)+"}"};
      return {toolInput:reply};
    }
    if(count===4){
      assert.ok(keys.every(k=>counts.get(k)>=3),"Repair dispatched before all core work");
      const field=faction?"groups":"parties";
      assert.deepEqual(Object.keys(p[field].items.properties).sort(),["foreignPolicy","name"]);
      assert.ok(!p.national&&!p.traits);
      return {toolInput:{[field]:[{name:names[0],foreignPolicy:["Synthetic missing-only foreign-policy observation"]}]}};
    }
    assert.ok(p.national&&p.traits);
    assert.equal(p.parties?.items.properties.foreignPolicy,undefined);
    assert.equal(p.groups?.items.properties.foreignPolicy,undefined);
    return {toolInput:{national:nationalCompletion,traits:{pragmatism:60},perceptions:[{target:keys[(i+1)%10],threat:30,opportunity:55}]}};
  };
}

test("ten-actor scoped review uses existing concurrent scheduler and native publication gates within shared 32-call ceiling",async()=>{
  const {keys,details,prepared}=batchFixture(1);
  const before=structuredClone(details),counts=new Map();
  const review=await runPoliticalActorReview({prepared,maxModelCalls:32,requireNew:true,scopedAuthoring:true,callModel:batchProvider(keys,counts)});
  assert.equal(review.report.authoringStrategy,"scoped-batch");
  assert.equal(review.report.modelCalls,30,JSON.stringify({counts:[...counts],pause:review.report.pauseReason,error:review.report.lastError}));
  assert.equal(review.report.totalModelCallCeiling,32);
  assert.deepEqual(review.report.ready,[...keys].sort(),JSON.stringify({unready:review.report.actors.filter(a=>!a.ready).map(a=>({key:a.polityKey,quality:a.afterQuality,draft:review.report.factDraftsByPolity[a.polityKey]?.rejected})),pause:review.report.pauseReason,error:review.report.lastError}));
  assert.equal(review.report.callMetrics.length,30);
  assert.equal(new Set(review.report.callMetrics.map(m=>m.call)).size,30);
  assert.ok(keys.every(k=>counts.get(k)===3));
  assert.deepEqual(details,before);
  assert.equal(review.checkpoint.quality.canonicalReady,false);
  assert.throws(()=>applyPoliticalActorReview({review,freshDetails:details,polityKey:keys[0]}),/single-profile enrichment/);
  const opened=await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId});
  assert.deepEqual(opened.report.ready,review.report.ready);
});
test("scoped batch respects a smaller shared budget and resumes the same actor phases without repeating foundation",async()=>{
  const {keys,prepared}=batchFixture(2),counts=new Map();
  const callModel=batchProvider(keys,counts);
  const first=await runPoliticalActorReview({prepared,maxModelCalls:12,requireNew:true,scopedAuthoring:true,callModel});
  assert.equal(first.report.modelCalls,12);
  assert.equal(first.report.totalModelCallCeiling,12);
  assert.ok(keys.every(k=>counts.get(k)>=1));
  assert.ok(first.report.ready.length<10);
  const resumed=await runPoliticalActorReview({prepared,maxModelCalls:32,callModel,expectedReviewId:prepared.reviewId});
  assert.equal(resumed.report.modelCalls,30,JSON.stringify({counts:[...counts],reason:resumed.report.pauseReason,error:resumed.report.lastError}));
  assert.equal(resumed.report.ready.length,10,JSON.stringify(resumed.report.actors.filter(a=>!a.ready).map(a=>a.polityKey)));
  assert.ok(keys.every(k=>counts.get(k)===3));
});
test("scoped batch isolates malformed foundation and does not waste budget regenerating it",async()=>{
  const {keys,prepared}=batchFixture(3),counts=new Map();
  const run=await runPoliticalActorReview({prepared,maxModelCalls:32,requireNew:true,scopedAuthoring:true,callModel:batchProvider(keys,counts,{malformedKey:keys[0]})});
  assert.equal(run.report.modelCalls,28);
  assert.equal(run.report.ready.length,9,JSON.stringify({unready:run.report.actors.filter(a=>!a.ready).map(a=>a.polityKey),error:run.report.lastError,reason:run.report.pauseReason}));
  assert.equal(counts.get(keys[0]),1);
  assert.equal(run.checkpoint.factDraftsByPolity[keys[0]].authorReviewPending,true);
  assert.equal(run.checkpoint.stagedWorld.politicalActors.byPolity[keys[0]],undefined);
});

test("ten-actor scoped batch uses the 32-call ceiling for two actual missing-context repairs",async()=>{
  const {keys,prepared}=batchFixture(4),counts=new Map();
  const run=await runPoliticalActorReview({prepared,maxModelCalls:32,requireNew:true,scopedAuthoring:true,callModel:batchProvider(keys,counts,{emptyKeys:keys.slice(0,2)})});
  assert.equal(run.report.modelCalls,32);
  assert.equal(run.report.ready.length,10,JSON.stringify({unready:run.report.actors.filter(a=>!a.ready).map(a=>a.polityKey),error:run.report.lastError,reason:run.report.pauseReason}));
  assert.equal(counts.get(keys[0]),4);
  assert.equal(counts.get(keys[1]),4);
  assert.ok(keys.slice(2).every(k=>counts.get(k)===3));
});
test("three missing-context repairs cannot exceed the shared 32-call ceiling",async()=>{
  const {keys,prepared}=batchFixture(5),counts=new Map();
  const run=await runPoliticalActorReview({prepared,maxModelCalls:32,requireNew:true,scopedAuthoring:true,callModel:batchProvider(keys,counts,{emptyKeys:keys.slice(0,3)})});
  assert.equal(run.report.modelCalls,32);
  assert.equal(run.report.ready.length,9,JSON.stringify({unready:run.report.actors.filter(a=>!a.ready).map(a=>a.polityKey),error:run.report.lastError,reason:run.report.pauseReason}));
  assert.ok(keys.every(k=>counts.get(k)>=3));
  assert.equal([...counts.values()].filter(n=>n===4).length,2);
  assert.equal(run.report.totalModelCallCeiling,32);
  assert.equal(run.report.ceilingGrants.length,0);
});

test("scoped batch provider failure pauses new work and preserves previously compiled actor facts",async()=>{
  const {keys,prepared}=batchFixture(6),counts=new Map();
  const run=await runPoliticalActorReview({prepared,maxModelCalls:32,requireNew:true,scopedAuthoring:true,callModel:batchProvider(keys,counts,{failKey:keys[0]})});
  assert.ok(run.report.modelCalls<32);
  assert.match(run.report.lastError,/synthetic transport failure/);
  const reopened=await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId});
  assert.equal(reopened.checkpoint.factDraftsByPolity[keys[0]].patch.parties.length,2);
  assert.equal(reopened.checkpoint.factDraftsByPolity[keys[0]].calls,1);
  assert.equal(reopened.checkpoint.factDraftsByPolity[keys[0]].patch.parties[0].seats,60);
  assert.equal(reopened.checkpoint.stagedWorld.politicalActors.byPolity[keys[0]],undefined);
});
