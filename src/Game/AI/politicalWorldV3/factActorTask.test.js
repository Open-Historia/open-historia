import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {installFakeIndexedDb} from "../../../runtime/web/fakeIndexedDb.js";
installFakeIndexedDb();
registerHooks({resolve(s,c,n){if(s.endsWith("/main.jsx")||s==="./main.jsx")return {url:"data:text/javascript,export const callAI=async()=>{throw Error('unexpected provider')}",shortCircuit:true};return n(s,c);}});
const {preparePoliticalActorReview,runPoliticalActorReview}=await import("../politicalWorldV2/actorReview.js");
const {executeFactActorTask}=await import("./factActorTask.js");
const {loadPoliticalWorldV2Checkpoint}=await import("../politicalWorldV2/storage.js");
const details=()=>({scenario:{id:"v3-review-source",name:"V3 review"},data:{game:{country:"A",startDate:"2026-01-01",gameDate:"2026-01-01"},world:{canonModelVersion:2,canonContext:{universe:{type:"custom"},referenceAuthority:"none"},ownerCodes:["A","B"],polityOverrides:{A:{name:"A",status:"active"},B:{name:"B",status:"active"}},politicalActors:{schemaVersion:1,byPolity:{}},institutions:{schemaVersion:1,byId:{}},agreements:[]}}});
const foundation={government:{system:"parliamentary_republic",representation:"electoral",regime:"democratic",form:"Republic",headOfGovernment:{name:"Fictional PM"},legislature:"Assembly",capacity:100,ruling:["Civic Party (CP)"],coalition:[]},entities:{parties:[{name:"Civic Party",aliases:["CP"],role:"governing",seats:60,support:52},{name:"Rural Party",role:"opposition",seats:40,support:35}],vacancies:0,independentSeats:0}};
const response=toolInput=>({toolInput});
test("V3 default actor review preserves acquired facts across durable resume and completes using missing-only enrichment",async()=>{
 const source=details(),before=structuredClone(source);
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true});
 assert.equal(prepared.generationContract,"facts-v3");
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async(_s,h,o)=>{
   assert.equal(o.tool.name,"submit_political_facts");
   return response(foundation);
 }});
 assert.equal(first.report.modelCalls,1);
 assert.deepEqual(first.report.ready,[]);
 const draft=first.checkpoint.factDraftsByPolity.A;
 assert.ok(draft,JSON.stringify(first.report));
 assert.equal(draft.phase,"enrichment",JSON.stringify(draft));
 assert.equal(draft.patch.parties.length,2);
 assert.equal(first.checkpoint.stagedWorld.politicalActors.byPolity.A,undefined);
 const saved=await loadPoliticalWorldV2Checkpoint(prepared.reviewId);
 assert.deepEqual(saved.factDraftsByPolity.A,draft);
 const next=await runPoliticalActorReview({prepared,maxModelCalls:4,callModel:async(_s,h,o)=>{
   assert.equal(o.tool.name,"submit_political_facts");
   const q=JSON.parse(h[0].parts[0].text);
   const p={};
   if(o.tool.schema.properties.national)p.national={ideology:"Constitutional reform",goals:["Security"],fears:["Isolation"],ambitions:["Prosperity"],domesticPressures:["Cost of living"]};
   if(o.tool.schema.properties.behavior)p.behavior={traits:{pragmatism:60},perceptions:[{target:"B",threat:25}]};
   if(o.tool.schema.properties.entities){
     const targets=q.requested.entities.targets;
     p.entities={parties:targets.filter(t=>t.collection==="parties").map(t=>({name:t.name,ideology:"Pragmatic reform",description:"A distinctive political constituency and program.",priorities:["Employment"],foreignPolicy:["Honor treaty obligations"],issues:[{issue:t.issueKeys?.[0]||"reform",position:25,sensitivity:60,strainResponse:-10}]}))};
   }
   return response(p);
 }});
 assert.deepEqual(next.report.ready,["A"],JSON.stringify(next.report));
 assert.equal(next.checkpoint.factDraftsByPolity.A,undefined);
 assert.equal(next.report.actors[0].after.parties[0].seats,60);
 assert.deepEqual(source,before);
});

const {generateOrResumePoliticalWorldV2}=await import("../politicalWorldV2/pipeline.js");
const directInputs=(source=details())=>preparePoliticalActorReview({details:source,targets:["A"]}).inputs;
test("normal whole-world generation creates V3 checkpoints and retains incomplete numeric transactions",async()=>{
 const source=details();source.scenario.id="v3-whole-world";
 const inputs=directInputs(source),before=structuredClone(source);
 const invalid=structuredClone(foundation);invalid.entities.parties[1].seats=41;
 const first=await generateOrResumePoliticalWorldV2({scenarioId:source.scenario.id,inputs,maxModelCalls:1,callModel:async()=>response(invalid)});
 assert.equal(first.actorGenerationContract,"facts-v3");
 assert.equal(first.modelCalls,1);
 const draft=first.factDraftsByPolity.A;
 assert.ok(draft,JSON.stringify(first.retryContext));
 assert.equal(draft.phase,"acquisition");
 assert.equal(draft.patch.parties.length,2);
 assert.ok(draft.patch.parties.every(p=>p.seats===undefined));
 assert.equal(first.stagedWorld.politicalActors.byPolity.A,undefined);
 const second=await generateOrResumePoliticalWorldV2({scenarioId:source.scenario.id,inputs,maxModelCalls:1,callModel:async(_s,h,o)=>{
   const requested=JSON.parse(h[0].parts[0].text).requested;
   assert.equal(o.tool.name,"submit_political_facts");
   assert.equal(requested.government,undefined);
   assert.equal(requested.entities.allowNew,false);
   return response({entities:{parties:[{name:"Civic Party",seats:60,support:52},{name:"Rural Party",seats:40,support:35}],vacancies:0,independentSeats:0}});
 }});
 assert.equal(second.modelCalls,2);
 assert.equal(second.factDraftsByPolity.A.phase,"enrichment",JSON.stringify(second.retryContext));
 assert.equal(second.factDraftsByPolity.A.patch.parties[0].seats,60);
 assert.deepEqual(source,before);
});
test("unapproved historical reference rejects the envelope before any accepted facts",async()=>{
 const inputs=directInputs();
 const checkpoint={stagedWorld:inputs.world};
 const result=await executeFactActorTask({inputs,checkpoint,polityKey:"A",callModel:async()=>response({...foundation,referenceDates:["2025-01-01"]})});
 assert.deepEqual(result.factDraft.draft.patch,{});
 assert.equal(result.factDraft.progress,false);
 assert.equal(result.factDraft.draft.rejected.length,1);
 assert.deepEqual(result.acceptedPolities,[]);
});
test("sparse authored government is hydrated using the native placeholder exception",async()=>{
 const source=details();
 source.data.world.politicalActors.byPolity.A={polityKey:"A",government:{form:"Republic"}};
 const inputs=directInputs(source);
 inputs.relevanceByPolity.A={depth:"minimal"};
 const checkpoint={stagedWorld:inputs.world};
 const result=await executeFactActorTask({inputs,checkpoint,polityKey:"A",callModel:async()=>response(foundation)});
 assert.deepEqual(result.acceptedPolities,["A"],JSON.stringify(result.generation.failures));
 assert.equal(result.generation.proposals[0].validation.actor.government.form,"Republic");
 assert.equal(result.generation.proposals[0].validation.actor.parties.length,2);
});
test("two no-progress answers defer the target without consuming more requests",async()=>{
 const source=details();source.scenario.id="v3-no-progress";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true});
 let calls=0;
 const r=await runPoliticalActorReview({prepared,maxModelCalls:5,callModel:async()=>{calls++;return response({});}});
 assert.equal(calls,2);
 assert.equal(r.report.pauseReason,"bounded-unresolved");
 assert.deepEqual(r.report.ready,[]);
 assert.equal(r.checkpoint.factDraftsByPolity.A.calls,2);
});


test("non-party Saudi acquisition retains actual offices and bloc without creating impossible party-reference work",async()=>{
 const source=details();source.scenario.id="v3-saudi-live-replay";
 const inputs=directInputs(source);inputs.relevanceByPolity.A={depth:"full"};
 inputs.actorLegislatureScopeByPolity={A:{legislature:"Consultative Assembly (Majlis al-Shura), appointed advisory body",legislatureSeats:150}};
 const checkpoint={stagedWorld:inputs.world};
 // First two exact tool payloads from live Saudi Arabia telemetry, 2026-11-28.
 const first={government:{decisionMaker:{name:"Mohammed bin Salman",title:"Crown Prince, Prime Minister"},election:{kind:"unspecified",reason:"No elective offices; monarchy is hereditary and Shura is appointed",status:"none"},form:"Absolute Islamic monarchy governed by Al Saud royal family under Sharia as constitution",headOfGovernment:{name:"Mohammed bin Salman",title:"Prime Minister"},headOfState:{name:"Salman bin Abdulaziz Al Saud",title:"King, Custodian of the Two Holy Mosques"},regime:"authoritarian",representation:"none",ruling:["House of Saud","Royal Court","Council of Ministers"]}};
 const second={entities:{blocs:[{influence:100,kind:"royal family and governing power bloc",name:"House of Saud",shortName:"Al Saud",status:"Sole governing authority; controls Royal Court and Council of Ministers"}]},government:{system:"absolute_monarchy",ruling:["King Salman bin Abdulaziz Al Saud (King, Custodian of the Two Holy Mosques)","Crown Prince Mohammed bin Salman (Prime Minister; de facto decision-maker)","Consultative Assembly (Majlis al-Shura) — 150 appointed advisory members"]}};
 const a=await executeFactActorTask({inputs,checkpoint,polityKey:"A",callModel:async()=>response(first)});
 assert.ok(a.factDraft.draft.pendingRefs.rulingPartyIds.length,"Unknown system must not discard references");
 const b=await executeFactActorTask({inputs,checkpoint:{...checkpoint,factDraftsByPolity:{A:a.factDraft.draft}},polityKey:"A",callModel:async()=>response(second)});
 const d=b.factDraft.draft;
 assert.equal(d.phase,"enrichment");
 assert.deepEqual(d.pendingRefs,{});
 assert.equal(d.patch.government.rulingPartyIds,undefined);
 assert.equal(d.patch.government.headOfState.name,"Salman bin Abdulaziz Al Saud");
 assert.equal(d.patch.powerBlocs[0].name,"House of Saud");
 assert.equal(d.patch.powerBlocs[0].influence.percent,100);
 assert.ok(d.rejected.some(x=>x.error.includes("inapplicable")));
 // A legacy saved detached draft with the old impossible obligation must
 // resume without repurchasing its already accepted foundations.
 const old=structuredClone(d);
 const {createDraft}=await import("./factCompiler.js");
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const initial=prepareFactActorTask({inputs,checkpoint,polityKey:"A"});
 old.phase="acquisition";old.inputHash=createDraft(initial.input).inputHash;
 old.pendingRefs={rulingPartyIds:["House of Saud","King Salman"],coalitionPartyIds:["Royal Court"]};
 const c=await executeFactActorTask({inputs,checkpoint:{...checkpoint,factDraftsByPolity:{A:old}},polityKey:"A",callModel:async(_s,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text);
   assert.equal(q.depth,"full");assert.deepEqual(q.missing.references,{});
   assert.ok(!q.requested.government?.fields?.includes("ruling"));
   const result={};
   if(o.tool.schema.properties.entities)result.entities={blocs:[{name:"House of Saud",description:"The dynastic governing circle.",ideology:"Dynastic monarchy",priorities:["Succession stability"],foreignPolicy:["Maintain regional ties"],issues:[{issue:"security",position:50,sensitivity:60,strainResponse:10}]}]};
   if(o.tool.schema.properties.national)result.national={ideology:"Dynastic monarchy",goals:["Security"],fears:["Succession crisis"],ambitions:["Diversification"],domesticPressures:["Fiscal strain"]};
   if(o.tool.schema.properties.behavior)result.behavior={traits:{pragmatism:60},perceptions:[{target:"B",threat:25}]};
   return response(result);
 }});
 assert.deepEqual(c.acceptedPolities,["A"],JSON.stringify(c.generation.failures));
 assert.equal(c.generation.proposals[0].validation.actor.powerBlocs[0].influence.percent,100);
});
test("party references remain strict for electoral, party-state and mixed faction rosters",async()=>{
 const {applyFacts,createDraft,inspect,buildRequest}=await import("./factCompiler.js");
 const base={key:"A",mode:"evidence",depth:"minimal",date:"2026-01-01",authority:{referenceAllowed:false},baseline:null,scope:{},sourceActor:null,knownPolities:["A","B"],sourceHash:"synthetic",acquisitionOnly:true};
 for(const [system,representation,partyMetric] of [["parliamentary_republic","electoral",{support:80}],["one_party_state","party_state",{influence:80}],["absolute_monarchy","court_factions",{}]]){
   const d=createDraft(base);
   applyFacts(base,d,{government:{system,representation,regime:"authoritarian",form:"Synthetic state",headOfState:{name:"Head"},ruling:["Unresolved Party"]},entities:{parties:[{name:"Actual Party",role:"governing",...partyMetric}],...(representation==="court_factions"?{blocs:[{name:"Court",kind:"court",influence:90}]}:{})}});
   assert.deepEqual(d.pendingRefs.rulingPartyIds,["Unresolved Party"],representation);
   assert.equal(inspect(base,d).actorReady,false);
 }
 for(const [system,representation] of [["absolute_monarchy","court_factions"],["military_regime","military_factions"],["personalist_regime","elite_factions"]]){
   const d=createDraft(base);
   applyFacts(base,d,{government:{system,representation,regime:"authoritarian",form:"Synthetic state",headOfState:{name:"Head"},ruling:["Court"],coalition:[]},entities:{blocs:[{name:"Court",kind:"faction",influence:80}]}});
   assert.deepEqual(d.pendingRefs,{},representation);
   assert.ok(d.accepted.some(x=>x.inapplicableEmpty===true));
   assert.equal(d.patch.government.rulingPartyIds,undefined);
   assert.equal(inspect(base,d).actorReady,true,JSON.stringify(inspect(base,d).needs));
 }
 // Known non-party representation missing its governing structure: schema
 // must not request the inapplicable fields even before roster discovery.
 const d=createDraft(base);
 applyFacts(base,d,{government:{system:"absolute_monarchy",representation:"court_factions",regime:"authoritarian"}});
 const q=buildRequest(base,d,"combined");
 assert.ok(!q.plan.government?.fields.includes("ruling"));
 assert.ok(!q.plan.government?.fields.includes("coalition"));
});


const saudiRun2={entities:{blocs:[{influence:70,kind:"royal_house ruling bloc",name:"House of Saud - Al Saud royal family",status:"dominant ruling dynasty controlling all state institutions"},{influence:45,kind:"clerical establishment",name:"Ulama religious establishment",status:"state-aligned clerical class providing religious legitimacy"},{influence:55,kind:"policy group",name:"Neom / Vision 2030 modernization circle",status:"crown prince's technocratic development agenda"}],independentSeats:150,parties:[{influence:0,name:"No political parties - Consultative Assembly members sit as appointed independents",role:"extraParliamentary"}],vacancies:0},government:{decisionMaker:{name:"Mohammed bin Salman",title:"Crown Prince and Prime Minister (de facto ruler)"},election:{kind:"head-of-state",reason:"Succession is hereditary within the House of Saud; no elections for national office",status:"none"},form:"Absolute monarchy under the House of Saud; king combines supreme executive, legislative and judicial authority with Quran and Sunnah as constitution; Crown Prince Mohammed bin Salman exercises day-to-day governing power as prime minister",headOfGovernment:{name:"Mohammed bin Salman",title:"Prime Minister"},headOfState:{name:"Salman bin Abdulaziz Al Saud",title:"King and Custodian of the Two Holy Mosques"},regime:"authoritarian",representation:"none",ruling:["House of Saud"],system:"absolute_monarchy"}};
test("actual Saudi run 2 rejects contradictory generated party identity and retains all three independent power blocs",async()=>{
 const source=details();source.scenario.id="v3-saudi-run2";
 const inputs=directInputs(source);inputs.relevanceByPolity.A={depth:"full"};
 inputs.actorLegislatureScopeByPolity={A:{legislature:"Consultative Assembly (Majlis al-Shura), appointed advisory body",legislatureSeats:150}};
 const result=await executeFactActorTask({inputs,checkpoint:{stagedWorld:inputs.world},polityKey:"A",callModel:async()=>response(saudiRun2)});
 const d=result.factDraft.draft;
 assert.equal(d.phase,"enrichment",JSON.stringify(result.generation.failures));
 assert.equal(d.patch.parties,undefined);
 assert.deepEqual(d.pendingRefs,{});
 assert.deepEqual(d.patch.powerBlocs.map(b=>b.influence.percent),[70,45,55]);
 assert.equal(d.patch.government.legislatureIndependentSeats,150);
 assert.equal(d.patch.politicalSystem.representation,"none");
 assert.ok(d.rejected.some(x=>x.discardedEntity?.name===saudiRun2.entities.parties[0].name));
});
test("explicit none cannot create a party roster, regardless of entity name; an authored mixed roster is not deleted",async()=>{
 const {applyFacts,createDraft,inspect,buildRequest,discardInapplicablePartyReferences}=await import("./factCompiler.js");
 const base={key:"A",mode:"evidence",depth:"minimal",date:"2026-01-01",authority:{referenceAllowed:false},baseline:null,scope:{},sourceActor:null,knownPolities:["A","B"],sourceHash:"synthetic",acquisitionOnly:true};
 const d=createDraft(base);
 applyFacts(base,d,{government:{system:"absolute_monarchy",representation:"none",regime:"authoritarian",form:"Synthetic monarchy",headOfState:{name:"Head"}},entities:{parties:[{name:"Any newly proposed party",role:"opposition"}],blocs:[{name:"Court",kind:"court",influence:80}]}});
 assert.equal(d.patch.parties,undefined);
 assert.equal(inspect(base,d).actorReady,true);
 const authored={politicalSystem:{type:"absolute_monarchy",representation:"none",regimeCharacter:"authoritarian"},government:{form:"Synthetic monarchy",headOfState:{name:"Head"}},parties:[{id:"actual-party",name:"Actual Party",role:"opposition"}],powerBlocs:[{id:"court",name:"Court",kind:"court",influence:{percent:80,basis:"authored"}}]};
 const closed={...base,baseline:authored,sourceActor:authored,mode:"enrich"};
 const saved=createDraft(closed);
 discardInapplicablePartyReferences(closed,saved);
 assert.equal(inspect(closed,saved).actor.parties[0].id,"actual-party");
 const missing=createDraft(base);applyFacts(base,missing,{government:{system:"absolute_monarchy",representation:"none",regime:"authoritarian"}});
 const q=buildRequest(base,missing,"combined");
 assert.ok(!q?.tool.schema.properties.entities?.properties.parties);
});
test("explicit retry reopens a deferred Saudi checkpoint, preserves cumulative budget, and repairs only detached roster",async()=>{
 const source=details();source.scenario.id="v3-saudi-run2-resume";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,benchmarkRun:2});
 prepared.inputs.actorLegislatureScopeByPolity={A:{legislature:"Consultative Assembly (Majlis al-Shura), appointed advisory body",legislatureSeats:150}};
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>response(saudiRun2)});
 const old=structuredClone(first.checkpoint),d=old.factDraftsByPolity.A;
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const initial=prepareFactActorTask({inputs:prepared.inputs,checkpoint:{stagedWorld:prepared.inputs.world},polityKey:"A",allowEntityExpansion:true});
 d.phase="acquisition";d.inputHash=initial.draft.inputHash;
 d.patch.parties=[{id:"party-no-political-parties-consultative-assembly-members-sit-as-appointed-independents",name:saudiRun2.entities.parties[0].name,role:"extraParliamentary"}];
 d.pendingRefs={rulingPartyIds:["No political parties exist"]};d.calls=3;
 old.modelCalls=3;old.totalModelCallCeiling=8;
 old.attempts["political-actor:A"]=2;old.pauseReason="bounded-unresolved";old.status="paused";
 const {savePoliticalWorldV2Checkpoint}=await import("../politicalWorldV2/storage.js");
 await savePoliticalWorldV2Checkpoint(old);
 await assert.rejects(runPoliticalActorReview({prepared,maxModelCalls:8,retryDeferred:true,expectedReviewId:"other-review",callModel:async()=>{throw Error("unexpected provider");}}),/checkpoint does not match/);
 const noRetry=await runPoliticalActorReview({prepared,maxModelCalls:8,callModel:async()=>{throw Error("unexpected provider");}});
 assert.equal(noRetry.report.modelCalls,3);assert.equal(noRetry.report.pauseReason,"bounded-unresolved");
 let calls=0;
 const r=await runPoliticalActorReview({prepared,maxModelCalls:8,retryDeferred:true,expectedReviewId:prepared.reviewId,callModel:async(_s,h,o)=>{
   calls++;const q=JSON.parse(h[0].parts[0].text);
   assert.equal(q.depth,"full");assert.deepEqual(q.missing.references,{});
   assert.deepEqual(q.currentState.entities.parties,[]);
   assert.ok(!o.tool.schema.properties.entities?.properties.parties);
   const p={};
   if(o.tool.schema.properties.entities)p.entities={blocs:q.requested.entities.targets.map(t=>({name:t.name,description:"Distinct political faction",ideology:"Dynastic monarchy",priorities:["Succession stability"],foreignPolicy:["Maintain ties"],issues:[{issue:"security",position:50,sensitivity:60,strainResponse:10}]}))};
   if(o.tool.schema.properties.national)p.national={ideology:"Dynastic monarchy",goals:["Security"],fears:["Succession crisis"],ambitions:["Diversification"],domesticPressures:["Fiscal strain"]};
   if(o.tool.schema.properties.behavior)p.behavior={traits:{pragmatism:60},perceptions:[{target:"B",threat:25}]};
   return response(p);
 }});
 assert.deepEqual(r.report.ready,["A"],JSON.stringify(r.report));
 assert.equal(r.report.modelCalls,3+calls);assert.equal(calls,1);
 assert.deepEqual(r.report.actors[0].after.parties,[]);
 assert.deepEqual(r.report.actors[0].after.powerBlocs.map(b=>b.influence.percent),[70,45,55]);
 assert.deepEqual(old.factDraftsByPolity.A.pendingRefs,{rulingPartyIds:["No political parties exist"]});
 assert.equal(r.checkpoint.factDraftsByPolity.A,undefined);
});


test("political-domain applicability and quantitative isolation cover all native system and representation enums",async()=>{
 const {POLITICAL_SYSTEM_TYPES,POLITICAL_REPRESENTATIONS}=await import("../../../runtime/politicalActors.js");
 const {politicalDomainContract}=await import("./politicalDomainContract.js");
 const {applyFacts,createDraft,inspect,buildRequest}=await import("./factCompiler.js");
 const base={key:"A",mode:"evidence",depth:"minimal",date:"2026-01-01",authority:{referenceAllowed:false},baseline:null,scope:{},sourceActor:null,knownPolities:["A","B"],sourceHash:"matrix",acquisitionOnly:true};
 for(const system of POLITICAL_SYSTEM_TYPES)for(const representation of Object.values(POLITICAL_REPRESENTATIONS)){
   const electoral=representation==="electoral",partyState=representation==="party_state",hasParties=electoral||partyState;
   const d=createDraft(base);
   const p={government:{system,representation,regime:"other",form:"Synthetic state",headOfState:{name:"Head"},headOfGovernment:{name:"Prime minister"},decisionMaker:{name:"Prime minister"}},entities:{blocs:[{name:"Bloc Alpha",kind:"faction",influence:80},{name:"Bloc Beta",kind:"faction",influence:75}]}};
   if(hasParties){p.government.ruling=["Party Alpha"];p.entities.parties=[{name:"Party Alpha",role:"governing",...(electoral?{seats:60,support:55}:{influence:80})},{name:"Party Beta",role:"opposition",...(electoral?{seats:40,support:35}:{influence:20})}];}
   if(electoral){p.government.legislature="Assembly";p.government.capacity=100;}
   applyFacts(base,d,p);
   const s=inspect(base,d),domain=politicalDomainContract(s.actor);
   assert.equal(s.actorReady,true,JSON.stringify({system,representation,needs:s.needs}));
   assert.equal(domain.partyReferences,hasParties);
   assert.equal(domain.metricAllowed("parties","support"),electoral);
   assert.equal(domain.metricAllowed("parties","influence"),partyState);
   assert.deepEqual(s.actor.powerBlocs.map(e=>e.influence.percent),[80,75]);
   if(hasParties){
     const bad=structuredClone(p);
     if(electoral)bad.entities.parties[1].seats=41;
     else bad.entities.parties[1].influence=60;
     const broken=createDraft(base);applyFacts(base,broken,bad);
     assert.equal(inspect(base,broken).actorReady,false);
     assert.ok(broken.patch.parties.every(e=>e.seats===undefined&&e.influence===undefined));
     assert.deepEqual(broken.patch.parties.map(e=>e.support?.percent),electoral?[55,35]:[undefined,undefined]);
     assert.deepEqual(broken.patch.powerBlocs.map(e=>e.influence.percent),[80,75]);
     const req=buildRequest(base,broken,"combined");
     assert.ok(req.plan.entities.targets.every(t=>t.collection==="parties"));
     assert.equal(req.tool.schema.properties.entities.properties.blocs,undefined);
   }
 }
});


test("Full generation routes every native authorable field through actual request, fact compilation and native staged actor",async()=>{
 const {POLITICAL_GENERATION_FIELD_CONTRACT:fields}=await import("../../../runtime/politicalWorldGeneration.js");
 const {POLITICAL_RESPONSE_ATTRIBUTES}=await import("../../../runtime/politicalActors.js");
 const {POLITICAL_TRAIT_KEYS}=await import("../../../runtime/politicalTraitRegistry.js");
 const {POLITICAL_PERCEPTION_FAMILIES}=await import("../../../runtime/politicalPerceptionRegistry.js");
 const {politicalEvidence}=await import("./factCompiler.js");
 const source=details();source.scenario.id="v3-full-field-coverage";
 const before=structuredClone(source);
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true});
 const acquired=structuredClone(foundation);
 Object.assign(acquired.government,{systemLabel:"Synthetic parliamentary republic",systemNotes:"Synthetic constitution",status:"Active government",coalitionName:"Synthetic coalition",
   headOfState:{name:"Synthetic President",title:"President"},decisionMaker:{name:"Fictional PM",title:"Prime Minister",office:"headOfGovernment"},
   election:{status:"scheduled",kind:"legislative",date:"2027-10",reason:"Known fictional election window"}});
 acquired.government.ruling=["party-civic-party"];
 acquired.entities.parties[0].shortName="CP";
 acquired.entities.parties[0].nativeName="Civic Party Native";
 acquired.entities.parties[0].shortNameNative="CPN";
 acquired.entities.blocs=[{name:"Civic associations",kind:"civil society",status:"Active",influence:80}];
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async(_s,_h,o)=>{
   const g=o.tool.schema.properties.government.properties;
   for(const f of Object.keys(acquired.government))assert.ok(Object.hasOwn(g,f),f);
   return response(acquired);
 }});
 assert.equal(first.checkpoint.factDraftsByPolity.A.phase,"enrichment",JSON.stringify(first.report));
 const profile=Object.fromEntries(POLITICAL_RESPONSE_ATTRIBUTES.map((k,i)=>[k,i*25]));
 const traitValues=Object.fromEntries(POLITICAL_TRAIT_KEYS.map((k,i)=>[k,i*10]));
 const perceptions=Object.fromEntries(POLITICAL_PERCEPTION_FAMILIES.map((f,i)=>[f.key,i*25]));
 const next=await runPoliticalActorReview({prepared,maxModelCalls:2,callModel:async(_s,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text),p=o.tool.schema.properties;
   assert.equal(q.depth,"full");
   const national={ideology:"Synthetic ideology",goals:["Goal"],fears:["Fear"],ambitions:["Ambition"],domesticPressures:["Pressure"],approval:0,stability:100,name:"Synthetic state",tags:["synthetic"]};
   for(const f of Object.keys(national))assert.ok(Object.hasOwn(p.national.properties,f),"national."+f);
   for(const f of POLITICAL_TRAIT_KEYS)assert.ok(Object.hasOwn(p.behavior.properties.traits.properties,f),f);
   for(const f of Object.keys(perceptions))assert.ok(Object.hasOwn(p.behavior.properties.perceptions.items.properties,f),f);
   const entities={parties:{},blocs:{}};
   for(const target of q.requested.entities.targets){
     const isParty=target.collection==="parties",k=isParty?"parties":"blocs";
     const row={ideology:"Synthetic ideology",leader:{name:target.name+" leader",title:"Chair"},color:"#123456",
       goals:["Entity goal"],description:"Entity description",priorities:["Entity priority"],foreignPolicy:["Entity foreign policy"],
       internalStrategy:"Internal strategy",internalPressure:"Internal pressure",privateGoal:"Private goal",...profile,
       issues:[{issue:target.issueKeys?.[0]||"security",position:-25,sensitivity:0,strainResponse:50}],
       ...(isParty?{ideologyFamily:"socialLiberalism",subideology:"Social Liberalism",politicalPosition:"Synthetic centre",founded:"1900"}:{})};
     if(target.name==="Rural Party")Object.assign(row,{shortName:"RP",nativeName:"Rural Party Native",shortNameNative:"RPN"});
     if(target.name==="Civic associations")Object.assign(row,{shortName:"CA",aliases:["Civic groups"]});
     for(const f of Object.keys(row)){
       assert.ok(Object.hasOwn(p.entities.properties[k].properties[target.id].properties,f),k+"."+f);
       if(f!=="name")assert.ok(target.fields.includes(f),target.name+"."+f);
     }
     entities[k][target.id]=row;
   }
   return response({entities,national,behavior:{traits:traitValues,perceptions:[{target:"B",...perceptions}]}});
 }});
 assert.deepEqual(next.report.ready,["A"],JSON.stringify(next.report));
 assert.equal(next.report.modelCalls,2);
 const actor=next.report.actors[0].after;
 assert.equal(actor.government.approval,0);assert.equal(actor.government.stability,100);
 assert.deepEqual(actor.traits,traitValues);assert.deepEqual(actor.perceptions.B,perceptions);
 assert.equal(actor.leader.office,"headOfGovernment");
 assert.equal(actor.government.nextElection.earliestDate,"2027-10-01");
 assert.equal(actor.government.nextElection.latestDate,"2027-10-31");
 assert.deepEqual(actor.government.rulingPartyIds,["party-civic-party"]);
 assert.equal(actor.parties[0].shortNameNative,"CPN");
 assert.equal(actor.parties[1].seats,40);
 for(const e of [...actor.parties,...actor.powerBlocs]){
   for(const f of POLITICAL_RESPONSE_ATTRIBUTES)assert.equal(e.politicalResponse[f],profile[f]);
   assert.equal(e.leader.title,"Chair");assert.equal(e.color,"#123456");
 }
 // Native allowlist drift is an explicit test failure. Identity/provenance
 // and dynamic state are not free-form model fields.
 for(const f of fields.actor)assert.ok(Object.hasOwn(actor,f),"actor."+f);
 for(const f of fields.party)assert.ok(Object.hasOwn(actor.parties[0],f)||f==="influence","party."+f);
 for(const f of fields.bloc)assert.ok(Object.hasOwn(actor.powerBlocs[0],f),"bloc."+f);
 for(const f of fields.government)assert.ok(Object.hasOwn(actor.government,f),"government."+f);
 for(const f of fields.system)assert.ok(Object.hasOwn(actor.politicalSystem,f),"system."+f);
 for(const f of fields.forbidden)assert.equal(next.checkpoint.generationEntriesByPolity.A.proposal.actorPatch[f],undefined);
 const projection=politicalEvidence(actor);
 assert.equal(projection.entities.parties[0].shortNameNative,"CPN");
 assert.equal(projection.entities.parties[0].organization,0);
 assert.deepEqual(projection.behavior.perceptions,[{target:"B",...perceptions}]);
 assert.deepEqual(source,before);
});

test("perception and trait metric families preserve authored aliases, reject ambiguity, enforce bounds, and retain independent valid facts",async()=>{
 const {applyFacts,createDraft,inspect}=await import("./factCompiler.js");
 const base={key:"A",mode:"enrich",depth:"full",date:"2026-01-01",authority:{referenceAllowed:false},scope:{},knownPolities:["A","B","C","D"],sourceHash:"behavior-adversarial"};
 const baseline={polityKey:"A",politicalSystem:{type:"absolute_monarchy",representation:"none"},government:{form:"Synthetic monarchy"},traits:{pragmatic:0},perceptions:{B:{threatEstimate:0}}};
 const input={...base,baseline,sourceActor:baseline},before=structuredClone(baseline),d=createDraft(input);
 applyFacts(input,d,{behavior:{traits:{pragmatism:60,riskTolerance:50,risk_tolerance:30,recklessness:101,caution:0,unknownTrait:70},
   perceptions:[{target:"B",threat:80,opportunity:35,weakness:20,vulnerability:40,cohesion:0},
    {target:"C",threat:30,opportunity:-1,weakness:"25",cohesionEstimate:100},
    {target:"D",threat:20},{target:"D",cohesionEstimate:80},{target:"A",threat:90},{target:"Nonexistent",threat:80}]}});
 const a=inspect(input,d).actor;
 assert.deepEqual(a.traits,{pragmatic:0,caution:0});
 assert.deepEqual(a.perceptions,{B:{threatEstimate:0,opportunity:35,cohesionEstimate:0},C:{threat:30,cohesionEstimate:100}});
 assert.ok(d.rejected.some(x=>x.error.includes("Conflicting perception aliases")));
 assert.ok(d.rejected.some(x=>x.error.includes("Conflicting established perception metric")));
 assert.ok(d.rejected.some(x=>x.error.includes("Conflicting trait aliases")));
 assert.ok(d.rejected.some(x=>x.error.includes("Conflicting established leadership trait")));
 assert.deepEqual(baseline,before);
 const targets=Array.from({length:34},(_,i)=>"Target "+i);
 const bounded={...input,knownPolities:["A",...targets],baseline:{...baseline,perceptions:{}},sourceActor:null};
 const draft=createDraft(bounded);
 applyFacts(bounded,draft,{behavior:{perceptions:targets.slice(0,32).map(target=>({target,threat:0}))}});
 applyFacts(bounded,draft,{behavior:{perceptions:[{target:targets[32],threat:50},{target:targets[0],opportunity:0}]}});
 const a2=inspect(bounded,draft).actor;
 assert.equal(Object.keys(a2.perceptions).length,32);assert.equal(a2.perceptions[targets[32]],undefined);
 assert.equal(a2.perceptions[targets[0]].opportunity,0);
 assert.ok(draft.rejected.some(x=>x.error.includes("Native perception target limit")));
});


test("optional native field enrichment is bounded and does not manufacture obligations",async()=>{
 const {applyFacts,createDraft,inspect,buildRequest}=await import("./factCompiler.js");
 const input={key:"A",mode:"evidence",depth:"full",date:"2026-01-01",authority:{referenceAllowed:false},baseline:null,scope:{},sourceActor:null,knownPolities:["A","B"],sourceHash:"optional-field-audit"};
 const d=createDraft(input);
 applyFacts(input,d,foundation);
 applyFacts(input,d,{national:{ideology:"Synthetic",goals:["Goal"],fears:["Fear"],ambitions:["Ambition"],domesticPressures:["Pressure"]},
   behavior:{traits:{pragmatism:0},perceptions:[{target:"B",threat:0}]},
   entities:{parties:["Civic Party","Rural Party"].map(name=>({name,ideology:"Synthetic",description:"Description",priorities:["Priority"],foreignPolicy:["Policy"],issues:[{issue:"security",position:0,sensitivity:0,strainResponse:0}]}))}});
 assert.equal(inspect(input,d).actorReady,true);
 assert.equal(buildRequest(input,d,"combined"),null,"optional absences must not consume requests");
 assert.equal(d.patch.government.approval,undefined);
 const incomplete=structuredClone(d);
 delete incomplete.patch.traits;
 const q=buildRequest(input,incomplete,"combined");
 assert.ok(q.plan.behavior.fields.includes("traits"));
 assert.equal(q.plan.entities.optionalOnly,true);
 assert.ok(q.plan.entities.targets.every(t=>t.optionalOnly&&t.fields.includes("leader")&&t.fields.includes("organization")));
 assert.ok(Object.values(q.tool.schema.properties.entities.properties.parties.properties).every(s=>s.properties.support===undefined));
 assert.ok(q.plan.national.fields.includes("approval"));
 assert.equal(q.plan.national.optionalOnly,true);
 assert.ok(!q.plan.government.fields.includes("ruling"),"optional metadata must not introduce new governing-reference obligations");
 applyFacts(input,incomplete,{behavior:{traits:{pragmatism:0}}},q.groups,q.plan);
 assert.equal(inspect(input,incomplete).actorReady,true);
 assert.equal(buildRequest(input,incomplete,"combined"),null);
 assert.equal(incomplete.patch.government.approval,undefined);
});

test("adversarial optional fields reject independently; exact native abbreviations resolve without inventing identities",async()=>{
 const {applyFacts,createDraft,inspect}=await import("./factCompiler.js");
 const input={key:"A",mode:"evidence",depth:"full",date:"2026-01-01",authority:{referenceAllowed:false},baseline:null,scope:{},sourceActor:null,knownPolities:["A","B"],sourceHash:"field-adversarial"};
 const d=createDraft(input);
 const p=structuredClone(foundation);
 p.government.ruling=["CPN"];
 Object.assign(p.entities.parties[0],{shortNameNative:"CPN",color:"not a hex color",ideologyFamily:"invented taxonomy",founded:2000,leader:{name:"Valid Chair"},organization:101,credibility:0,inertia:-1,resilience:100,internalStrategy:"Valid strategy",internalPressure:{invalid:true},privateGoal:"Valid private goal"});
 p.national={approval:null,stability:0,goals:["Valid goal"]};
 p.entities.blocs=[{name:"Independent bloc",kind:"faction",influence:80,shortNameNative:"Party-only metadata",organization:0,internalStrategy:"Valid bloc strategy"}];
 applyFacts(input,d,p);
 const a=inspect(input,d).actor,e=a.parties[0];
 assert.deepEqual(a.government.rulingPartyIds,[e.id]);
 assert.equal(e.shortNameNative,"CPN");
 assert.equal(e.leader.name,"Valid Chair");
 assert.equal(e.color,undefined);assert.equal(e.ideologyFamily,undefined);assert.equal(e.founded,undefined);
 assert.deepEqual(e.politicalResponse,{credibility:0,resilience:100});
 assert.equal(e.internalStrategy,"Valid strategy");assert.equal(e.privateGoal,"Valid private goal");assert.equal(e.internalPressure,undefined);
 assert.equal(a.government.approval,undefined);assert.equal(a.government.stability,0);
 assert.equal(a.powerBlocs[0].shortNameNative,undefined);assert.equal(a.powerBlocs[0].politicalResponse.organization,0);
 assert.equal(a.powerBlocs[0].internalStrategy,"Valid bloc strategy");
 assert.equal(a.parties.length,2);
 assert.ok(d.rejected.length>=8);
});

test("declared unavailable facts pause the actual review and reopening does not spend",async()=>{
 const source=details();source.scenario.id="v3-evidence-gap";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true});
 const incomplete=structuredClone(foundation);
 for(const p of incomplete.entities.parties){delete p.seats;delete p.support;}
 delete incomplete.entities.vacancies;delete incomplete.entities.independentSeats;
 let calls=0;
 const r=await runPoliticalActorReview({prepared,maxModelCalls:8,callModel:async(_s,h)=>{
   calls++;
   if(calls===1)return response(incomplete);
   const q=JSON.parse(h[0].parts[0].text);
   return response({unavailable:{tasks:Object.values(q.requested).flatMap(g=>g.tasks),reason:"The scenario has no electoral figures."}});
 }});
 assert.equal(calls,2,JSON.stringify(r.report));
 assert.equal(r.report.pauseReason,"bounded-unresolved");
 assert.equal(r.checkpoint.factDraftsByPolity.A.evidenceGap.reason,"The scenario has no electoral figures.");
 const {listPoliticalActorReviewRuns,openPoliticalActorReview}=await import("../politicalWorldV2/actorReview.js");
 const listed=await listPoliticalActorReviewRuns(source.scenario.id);
 assert.equal(listed.length,1);assert.equal(listed[0].reviewId,prepared.reviewId);
 const opened=await openPoliticalActorReview({prepared,expectedReviewId:listed[0].reviewId});
 assert.equal(opened.report.modelCalls,2);
 await assert.rejects(runPoliticalActorReview({prepared,maxModelCalls:8,requireNew:true}),/already exists/);
 const paused=await runPoliticalActorReview({prepared,maxModelCalls:8,callModel:async()=>{throw Error("unexpected retry");}});
 assert.equal(paused.report.modelCalls,2);
 const resumed=await runPoliticalActorReview({prepared,maxModelCalls:3,retryDeferred:true,callModel:async(_s,h)=>{
   const q=JSON.parse(h[0].parts[0].text);
   return response({entities:{parties:Object.fromEntries(q.requested.entities.targets.map(t=>[t.id,{seats:t.name==="Civic Party"?60:40,support:t.name==="Civic Party"?52:35}])),vacancies:0,independentSeats:0}});
 }});
 assert.equal(resumed.report.modelCalls,3);
 assert.equal(resumed.checkpoint.factDraftsByPolity.A.phase,"enrichment");
 assert.equal(resumed.checkpoint.factDraftsByPolity.A.evidenceGap,undefined);
});
test("evidence policy is explicit and namespace-separated; saved actor evidence never becomes baseline or reference authority",async()=>{
 const source=details();source.scenario.id="v3-policy-review";
 source.data.world.politicalActors.byPolity.A={polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral"},government:{form:"Known republic"},parties:[{id:"saved-party",name:"Saved Party",seats:22,support:{percent:42,basis:"authored"}}]};
 const before=structuredClone(source);
 const strict=preparePoliticalActorReview({details:source,targets:["A"],fresh:true});
 const saved=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"saved-actor"});
 const simulation=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"simulation"});
 assert.equal(new Set([strict.reviewId,saved.reviewId,simulation.reviewId]).size,3);
 assert.equal(saved.inputs.world.politicalActors.byPolity.A,undefined);
 assert.equal(saved.inputs.historyAuthority.referenceAllowed,false);
 for(const prepared of [strict,saved,simulation]){
   await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async(system,h)=>{
     const q=JSON.parse(h[0].parts[0].text);
     assert.equal(q.evidencePolicy,prepared.evidencePolicy);
     if(prepared.evidencePolicy==="saved-actor")assert.equal(q.evidence.entities.parties[0].name,"Saved Party");
     else assert.equal(q.evidence,null);
     if(prepared.evidencePolicy==="simulation")assert.match(system,/explicitly authorizes provisional simulation estimates/);
     return response({});
   }});
 }
 assert.deepEqual(source,before);
});
test("keyed closed enrichment rejects unknown identity and conflicting names without guessing position",async()=>{
 const {applyFacts,createDraft,inspect,buildRequest,projectPoliticalRequestState}=await import("./factCompiler.js");
 const input={key:"A",mode:"evidence",depth:"full",date:"2026-01-01",authority:{referenceAllowed:false},baseline:null,scope:{},knownPolities:["A","B"],sourceHash:"v3-keyed-guard"};
 const d=createDraft(input);applyFacts(input,d,foundation);
 const q=buildRequest(input,d,"combined"),[a,b]=q.plan.entities.targets;
 assert.ok(a.id&&b.id);assert.equal(q.tool.schema.properties.entities.properties.parties.type,"object");
 applyFacts(input,d,{entities:{parties:{[a.id]:{description:"Accepted independent description"},[b.id]:{name:a.name,description:"Wrong identity"},"unknown-id":{description:"Unknown"}}}},q.groups,q.plan);
 const actor=inspect(input,d).actor;
 assert.equal(actor.parties.find(e=>e.id===a.id).publicDescription,"Accepted independent description");
 assert.equal(actor.parties.find(e=>e.id===b.id).publicDescription,undefined);
 assert.equal(actor.parties.length,2);
 assert.ok(d.rejected.some(e=>/Unknown or invalid keyed entity target/.test(e.error)));
 assert.ok(d.rejected.some(e=>/Conflicting keyed entity identity/.test(e.error)));
 const compact=projectPoliticalRequestState(actor,{behavior:{fields:["traits"]}});
 assert.ok(!compact.entities.parties[0].description);
 assert.ok(compact.entities.parties[0].name);
});

const fullExperimentReply=()=>{
 const reply=structuredClone(foundation);
 Object.assign(reply.government,{headOfState:{name:"Fictional President"},decisionMaker:{name:"Fictional PM",office:"headOfGovernment"},election:{status:"scheduled",kind:"legislative",date:"2027-10"}});
 for(const row of reply.entities.parties)Object.assign(row,{ideology:"Distinct reform platform",description:row.name+" seeks fiscal reform while retaining its constituency.",priorities:["Protect municipal services"],foreignPolicy:["Honor existing treaties"],leader:{name:row.name+" chair"},organization:60,credibility:50,inertia:40,resilience:70,issues:[{issue:"economic_intervention",position:35,sensitivity:60,strainResponse:-20}]});
 reply.entities.blocs=[{name:"Municipal association",kind:"civil society",influence:25,ideology:"Local autonomy",description:"Protects municipal budgets",priorities:["Local fiscal autonomy"],foreignPolicy:["Preserve regional links"],organization:70,credibility:65,inertia:50,resilience:40,issues:[{issue:"regionalism",position:65,sensitivity:70,strainResponse:20}]}];
 reply.national={ideology:"Constitutional parliamentary government",goals:["Maintain local services within fiscal limits"],fears:["Coalition fragmentation"],ambitions:["Reduce infrastructure backlog"],domesticPressures:["Cost of living competes with local investment"],approval:55,stability:70};
 reply.behavior={traits:{pragmatism:60},perceptions:[{target:"B",threat:25}]};
 return reply;
};
test("N025 strict and historically informed staged comparison arms have identical scope, schema and starting state",async()=>{
 const source=details();source.scenario.id="n025-comparison";
 const before=structuredClone(source);
 const results=[];
 for(const evidencePolicy of ["strict","historical-staged","historical-comprehensive"]){
   const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy});
   const r=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async(system,h,o)=>{
     results.push({system,user:JSON.parse(h[0].parts[0].text),schema:o.tool.schema});
     return response({});
   }});
   assert.equal(r.report.evidencePolicy,evidencePolicy);
   assert.equal(r.report.modelCalls,1);
   assert.equal(r.report.historyAuthority.referenceAllowed,false);
   assert.equal(r.report.historicalVerificationRequired,false);
   assert.deepEqual(r.report.ready,[]);
 }
 assert.equal(results.length,3);
 const [control,staged,full]=results;
 assert.deepEqual(staged.schema,control.schema);
 assert.deepEqual({...staged.user,evidencePolicy:"strict"},control.user);
 assert.match(staged.system,/Use your general historical knowledge of this polity through the scenario date/);
 assert.match(staged.system,/All new facts are unverified generated simulation proposals/);
 assert.equal(staged.user.depth,"minimal");
 assert.equal(full.user.depth,"full");
 assert.deepEqual(full.user.scenario,staged.user.scenario);
 assert.deepEqual(full.user.localContext,staged.user.localContext);
 assert.deepEqual(full.user.evidence,staged.user.evidence);
 assert.deepEqual(Object.keys(full.schema.properties).sort(),["behavior","entities","government","national"]);
 assert.equal(full.schema.properties.entities.properties.parties.items.properties.issues.type,"array");
 assert.equal(full.schema.properties.entities.properties.blocs.items.properties.resilience,undefined);
 assert.deepEqual(full.schema.required,["government","entities","national","behavior"]);
 assert.ok(full.schema.properties.entities.properties.parties.items.required.includes("foreignPolicy"));
 assert.ok(full.schema.properties.entities.properties.blocs.items.required.includes("issues"));
 assert.deepEqual(source,before);
 const {listPoliticalActorReviewRuns,openPoliticalActorReview}=await import("../politicalWorldV2/actorReview.js");
 const runs=await listPoliticalActorReviewRuns(source.scenario.id);
 assert.equal(runs.length,3);
 assert.equal(new Set(runs.map(r=>r.reviewId)).size,3);
 for(const row of runs){
   const prepared=preparePoliticalActorReview({details:source,targets:row.keys,fresh:row.fresh,evidencePolicy:row.evidencePolicy,benchmarkRun:row.benchmarkRun});
   const opened=await openPoliticalActorReview({prepared,expectedReviewId:row.reviewId});
   assert.equal(opened.report.modelCalls,1);
 }
});
test("N025 comprehensive one-call Full profile completes via actual detached runner and native finalization",async()=>{
 const source=details();source.scenario.id="n025-one-call";
 const before=structuredClone(source),prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 let calls=0;
 const r=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async(system,h,o)=>{
   calls++;
   assert.equal(JSON.parse(h[0].parts[0].text).depth,"full");
   assert.match(system,/Generate the complete requested political profile in this response/);
   assert.equal(o.tool.schema.properties.entities.properties.parties.type,"array");
   return response(fullExperimentReply());
 }});
 assert.equal(calls,1);
 assert.deepEqual(r.report.ready,["A"],JSON.stringify(r.report));
 assert.equal(r.report.modelCalls,1);
 assert.equal(r.report.factDraftsByPolity.A,undefined);
 const a=r.report.actors[0].after;
 assert.equal(a.parties.length,2);
 assert.equal(a.powerBlocs.length,1);
 assert.equal(a.parties[0].support.basis,"generated-estimate");
 assert.equal(a.parties.reduce((n,p)=>n+p.seats,0),100);
 assert.equal(a.parties[0].politicalResponse.resilience,70);
 assert.equal(a.powerBlocs[0].politicalResponse.resilience,40);
 assert.equal(a.perceptions.B.threat,25);
 assert.equal(a.traits.pragmatism,60);
 assert.deepEqual(a.government.rulingPartyIds,[a.parties[0].id]);
 assert.deepEqual(source,before);
});
test("N025 comprehensive invalid seat allocation retains independent rich facts and resumes with ID-record numerical repair",async()=>{
 const source=details();source.scenario.id="n025-atomic-repair";
 const before=structuredClone(source),prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const reply=fullExperimentReply();reply.entities.parties[1].seats=41;
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>response(reply)});
 assert.deepEqual(first.report.ready,[]);
 const draft=first.report.factDraftsByPolity.A;
 assert.ok(draft);assert.equal(draft.phase,"enrichment");assert.equal(draft.calls,1);
 assert.equal(draft.patch.parties.length,2);
 assert.ok(draft.patch.parties.every(p=>p.seats===undefined&&p.publicDescription&&p.politicalResponse.issues));
 assert.deepEqual(draft.patch.parties.map(p=>p.support?.percent),[52,35]);
 assert.equal(draft.patch.powerBlocs[0].influence.percent,25);
 assert.deepEqual(draft.patch.goals,reply.national.goals);
 assert.equal(draft.patch.traits.pragmatism,60);
 assert.equal(first.checkpoint.stagedWorld.politicalActors.byPolity.A,undefined);
 const next=await runPoliticalActorReview({prepared,maxModelCalls:2,callModel:async(_s,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text);
   assert.equal(q.requested.entities.allowNew,false);
   assert.equal(o.tool.schema.properties.entities.properties.parties.type,"array");
   assert.deepEqual(o.tool.schema.properties.entities.properties.parties.items.required,["id"]);
   assert.ok(q.requested.entities.targets.every(t=>t.fields.every(f=>["seats","support","influence"].includes(f))));
   assert.equal(q.requested.national?.fields.includes("goals")||false,false);
   assert.equal(q.requested.behavior?.fields.includes("traits")||false,false);
   return response({entities:{parties:q.requested.entities.targets.filter(t=>t.collection==="parties").map(t=>({id:t.id,seats:t.name==="Civic Party"?60:40,support:t.name==="Civic Party"?52:35})),vacancies:0,independentSeats:0}});
 }});
 assert.deepEqual(next.report.ready,["A"],JSON.stringify(next.report));
 assert.equal(next.report.modelCalls,2);
 assert.equal(next.report.actors[0].after.parties[0].publicDescription,draft.patch.parties[0].publicDescription);
 assert.deepEqual(source,before);
});
test("N025 author opt-in does not bypass reference authority or permit fictional/diverged/ordinary generation",async()=>{
 for(const evidencePolicy of ["historical-staged","historical-comprehensive"]){
   const source=details();source.scenario.id="n025-authority-"+evidencePolicy;
   assert.throws(()=>preparePoliticalActorReview({details:source,targets:["A"],fresh:false,evidencePolicy}),/fresh detached historical baseline/);
   for(const canonContext of [{universe:{type:"fictional"},referenceAuthority:"none"},{universe:{type:"alternate"},referenceAuthority:"none"},{universe:{type:"custom"},referenceAuthority:"none",divergence:{description:"Changed history"}},{universe:{type:"custom"},referenceAuthority:"none",divergence:{date:"1912-01-01"}},{universe:{type:"historical"},referenceAuthority:"pre-divergence-only"}]){
     const changed=structuredClone(source);changed.data.world.canonContext=canonContext;
     assert.throws(()=>preparePoliticalActorReview({details:changed,targets:["A"],fresh:true,evidencePolicy}),/fresh detached historical baseline/);
   }
   const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy});
   await assert.rejects(executeFactActorTask({inputs:prepared.inputs,checkpoint:{stagedWorld:prepared.inputs.world},polityKey:"A",callModel:async()=>{throw Error("unexpected provider");}}),/fresh detached historical baseline/);
   await assert.rejects(generateOrResumePoliticalWorldV2({scenarioId:source.scenario.id,inputs:prepared.inputs,actorEvidencePolicy:evidencePolicy,maxModelCalls:1,callModel:async()=>{throw Error("unexpected provider");}}),/Unsupported political evidence policy/);
   const r=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async(_s,_h,o)=>{
     assert.equal(o.tool.schema.properties.referenceDates,undefined);
     return response({...fullExperimentReply(),referenceDates:["2025-12-01"]});
   }});
   assert.deepEqual(r.report.ready,[]);
   assert.deepEqual(r.report.factDraftsByPolity.A.patch,{});
   assert.match(r.report.factDraftsByPolity.A.rejected[0].error,/External reference prohibited/);
 }
});

test("N025 malformed closed multi-entity response shrinks the next context batch without a new retry allowance",async()=>{
 const source=details();source.scenario.id="n025-adaptive";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const full=fullExperimentReply(),partial=structuredClone(full);
 for(const row of partial.entities.parties)for(const k of Object.keys(row))if(!["name","aliases","role","seats","support"].includes(k))delete row[k];
 for(const row of partial.entities.blocs)for(const k of Object.keys(row))if(!["name","kind","influence"].includes(k))delete row[k];
 let calls=0;
 const r=await runPoliticalActorReview({prepared,maxModelCalls:2,callModel:async(_s,h)=>{
   calls++;
   if(calls===1)return response(partial);
   const q=JSON.parse(h[0].parts[0].text);
   assert.equal(q.requested.entities.targets.length,3);
   return response({entities:{parties:"malformed JSON",blocs:"malformed JSON"}});
 }});
 assert.equal(r.report.modelCalls,2);
 assert.equal(r.report.factDraftsByPolity.A.entityRepairLimit,1);
 assert.equal(r.report.attempts["political-actor:A"],1);
 const resumed=await runPoliticalActorReview({prepared,maxModelCalls:5,callModel:async(_s,h)=>{
   const q=JSON.parse(h[0].parts[0].text);
   assert.equal(q.requested.entities.targets.length,1);
   const t=q.requested.entities.targets[0],k=t.collection==="parties"?"parties":"blocs";
   const row=full.entities[k].find(row=>row.name===t.name);
   const body=Object.fromEntries(t.fields.filter(f=>Object.hasOwn(row,f)).map(f=>[f,row[f]]));
   assert.equal(q.requested.entities.boundEntity,true);
   return response({entities:body});
 }});
 assert.equal(resumed.report.modelCalls,5);
 assert.deepEqual(resumed.report.ready,["A"],JSON.stringify(resumed.report));
 assert.equal(resumed.report.actors[0].after.parties[0].seats,60);
});

test("N025 failed first-profile roster discovery falls back to minimal acquisition while retaining national and behavioral facts",async()=>{
 const source=details();source.scenario.id="n025-open-fallback";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const full=fullExperimentReply();
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>response({...full,entities:"malformed JSON"})});
 const saved=first.report.factDraftsByPolity.A;
 assert.equal(saved.phase,"acquisition");
 assert.equal(saved.calls,1);
 assert.deepEqual(saved.patch.goals,full.national.goals);
 assert.equal(saved.patch.traits.pragmatism,60);
 assert.deepEqual(first.report.ready,[]);
 const second=await runPoliticalActorReview({prepared,maxModelCalls:2,callModel:async(_s,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text);
   assert.equal(q.depth,"minimal");
   assert.equal(o.tool.schema.properties.entities.properties.parties.items.properties.description,undefined);
   assert.equal(q.requested.national,undefined);
   assert.equal(q.requested.behavior,undefined);
   return response({entities:{...foundation.entities,blocs:[{name:"Municipal association",kind:"civil society",influence:25}]}});
 }});
 assert.equal(second.report.factDraftsByPolity.A.phase,"enrichment");
 assert.deepEqual(second.report.factDraftsByPolity.A.patch.goals,full.national.goals);
 const final=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:async(_s,h)=>{
   const q=JSON.parse(h[0].parts[0].text),entities=[];
   assert.equal(q.depth,"full");assert.equal(q.requested.entities.allowNew,false);
   assert.equal(q.requested.entities.flatRecords,true);
   assert.equal(q.requested.national,undefined);
   for(const t of q.requested.entities.targets){
     const k=t.collection==="parties"?"parties":"blocs";
     const row=full.entities[k].find(row=>row.name===t.name);
     entities.push({id:t.id,...Object.fromEntries(t.fields.filter(f=>Object.hasOwn(row,f)).map(f=>[f,row[f]]))});
   }
   return response({entities});
 }});
 assert.deepEqual(final.report.ready,["A"],JSON.stringify(final.report));
 assert.equal(final.report.modelCalls,3);
 assert.deepEqual(final.report.actors[0].after.goals,full.national.goals);
});

test("N025.1 closed repair uses exact ID records and keeps numeric work separate from missing political substance",async()=>{
 const source=details();source.scenario.id="n0251-id-contract";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const full=fullExperimentReply();full.entities.parties[1].seats=41;
 for(const p of full.entities.parties)delete p.foreignPolicy;
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>response(full)});
 const old=first.report.factDraftsByPolity.A;
 const second=await runPoliticalActorReview({prepared,maxModelCalls:2,callModel:async(_s,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text),p=o.tool.schema.properties.entities.properties.parties;
   assert.equal(q.requested.entities.recordIds,true);
   assert.deepEqual(Object.keys(q.requested),["entities"]);
   assert.deepEqual(Object.keys(p.items.properties).sort(),["id","seats"]);
   assert.deepEqual(p.items.properties.id.enum,old.patch.parties.map(x=>x.id));
   assert.ok(q.requested.entities.targets.every(t=>!t.fields.includes("foreignPolicy")));
   return response({entities:{parties:[...old.patch.parties].reverse().map(e=>({id:e.id,seats:e.name==="Civic Party"?60:40})),vacancies:0,independentSeats:0}});
 }});
 assert.deepEqual(second.report.ready,[]);
 const draft=second.report.factDraftsByPolity.A;
 assert.deepEqual(draft.patch.parties.map(p=>p.seats),[60,40]);
 assert.ok(draft.patch.parties.every(p=>!p.publicForeignPolicy));
 const final=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:async(_s,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text),p=o.tool.schema.properties.entities.properties.parties;
   assert.equal(p.type,"object");
   assert.deepEqual(Object.keys(p.properties),q.requested.entities.targets.map(t=>t.id));
   assert.ok(Object.values(p.properties).every(s=>Object.keys(s.properties).join(",")==="foreignPolicy"));
   assert.ok(q.requested.entities.targets.every(t=>t.fields.join(",")==="foreignPolicy"));
   return response({entities:{parties:Object.fromEntries(q.requested.entities.targets.map(t=>[t.id,{foreignPolicy:[t.name+" protects treaty commitments"]}]))}});
 }});
 assert.deepEqual(final.report.ready,["A"],JSON.stringify(final.report));
 assert.equal(final.report.modelCalls,3);
 assert.deepEqual(final.report.actors[0].after.parties.map(p=>p.seats),[60,40]);
});
test("N025.1 closed ID repair rejects malformed, anonymous, wrong, duplicate and conflicting identities without guessing",async()=>{
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {applyFacts,buildRequest,inspect}=await import("./factCompiler.js");
 const source=details();source.scenario.id="n0251-identity";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint:{actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();full.entities.parties[1].seats=41;
 const initial=buildRequest(task.input,task.draft,"combined");task.draft.calls++;
 applyFacts(task.input,task.draft,full,initial.groups,initial.plan);
 const saved=structuredClone(task.draft),req=buildRequest(task.input,saved,"combined");
 const [a,b]=req.plan.entities.targets;
 for(const entities of ["malformed JSON",{parties:{[a.id]:{seats:60,support:52}}},{parties:[{name:a.name,seats:60,support:52}]},{parties:[{id:"wrong",name:a.name,seats:60,support:52}]},{parties:[{id:a.id,name:b.name,seats:60,support:52}]},{parties:[{id:a.id,seats:60,support:52},{id:a.id,seats:60,support:52}]}]){
   const draft=structuredClone(saved);draft.calls++;
   const outcomes=applyFacts(task.input,draft,{entities},req.groups,req.plan);
   assert.deepEqual(draft.patch,saved.patch);
   assert.ok(outcomes.some(o=>!o.accepted));
   assert.equal(inspect(task.input,draft).actorReady,false);
 }
 for(const [seats,support] of [[41,35],[40,60]]){
   const draft=structuredClone(saved);draft.calls++;
   const outcomes=applyFacts(task.input,draft,{entities:{parties:[{id:a.id,seats:60,support:52},{id:b.id,seats,support}],vacancies:0,independentSeats:0}},req.groups,req.plan);
   assert.ok(outcomes.some(o=>o.error==="Unrequested established field"));
   assert.deepEqual(draft.patch.parties.map(p=>p.support),saved.patch.parties.map(p=>p.support));
   assert.equal(inspect(task.input,draft).actorReady,seats===40);
   if(seats===41)assert.deepEqual(draft.patch,saved.patch);
   else assert.deepEqual(draft.patch.parties.map(p=>p.seats),[60,40]);
 }
 const draft=structuredClone(saved);draft.calls++;
 const outcomes=applyFacts(task.input,draft,{entities:{parties:[{id:a.id,seats:60,support:52,description:"UNREQUESTED REWRITE"},{id:b.id,seats:40,support:35}],vacancies:0,independentSeats:0}},req.groups,req.plan);
 assert.ok(outcomes.some(o=>o.error==="Unrequested established field"));
 assert.equal(draft.patch.parties[0].publicDescription,saved.patch.parties[0].publicDescription);
 assert.equal(inspect(task.input,draft).actorReady,true);
});

test("N025.2 single context repair is engine-bound, preserves other entities and rejects extra identity or numeric fields",async()=>{
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {applyFacts,buildRequest,inspect}=await import("./factCompiler.js");
 const source=details();source.scenario.id="n0252-bound";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint,polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();for(const p of full.entities.parties)delete p.foreignPolicy;
 const initial=buildRequest(task.input,task.draft,"combined");task.draft.calls++;
 applyFacts(task.input,task.draft,full,initial.groups,initial.plan);
 task.draft.phase="enrichment";task.draft.entityRepairLimit=1;
 const saved=structuredClone(task.draft),req=buildRequest(task.input,saved,"combined");
 const t=req.plan.entities.targets[0];
 assert.equal(req.plan.entities.boundEntity,true);
 assert.equal(req.plan.entities.targets.length,1);
 assert.deepEqual(Object.keys(req.tool.schema.properties.entities.properties),["foreignPolicy"]);
 assert.match(req.system,/The engine already binds this response/);
 assert.ok(req.system.includes(t.name));
 for(const entities of ["malformed JSON",{parties:[{foreignPolicy:["anonymous"]}]},{id:t.id,foreignPolicy:["extraneous ID"]},{name:"Other party",foreignPolicy:["wrong party"]},{foreignPolicy:["unrequested rewrite"],seats:100},{foreignPolicy:"wrong type"}]){
   const draft=structuredClone(saved);draft.calls++;
   const outcomes=applyFacts(task.input,draft,{entities},req.groups,req.plan);
   assert.deepEqual(draft.patch,saved.patch);
   assert.ok(outcomes.some(o=>!o.accepted));
 }
 const result=await executeFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,factDraftsByPolity:{A:saved}},polityKey:"A",allowEntityExpansion:true,callModel:async()=>response({entities:{foreignPolicy:["First party's specific policy"]}})});
 const next=result.factDraft.draft;
 assert.equal(next.patch.parties.find(p=>p.id===t.id).publicForeignPolicy[0],"First party's specific policy");
 assert.deepEqual(next.patch.parties.filter(p=>p.id!==t.id),saved.patch.parties.filter(p=>p.id!==t.id));
 assert.equal(result.factDraft.complete,false);
 const nextReq=buildRequest(task.input,next,"combined");
 assert.notEqual(nextReq.plan.entities.targets[0].id,t.id);
 assert.equal(nextReq.plan.entities.boundEntity,true);
 const last=await executeFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,factDraftsByPolity:{A:next}},polityKey:"A",allowEntityExpansion:true,callModel:async()=>response({entities:{foreignPolicy:["Second party's specific policy"]}})});
 assert.equal(last.factDraft.complete,true);
 assert.equal(inspect(task.input,last.factDraft.draft).actorReady,true);
});

const coverageFixture=()=>{
 const reply=structuredClone(foundation);
 reply.entities.parties[1].support=20;
 reply.entities.parties[1].seats=30;
 reply.entities.independentSeats=10;
 return reply;
};
test("N025.3 sub-floor electoral roster reconciliation describes the actual deficit, optional revisions and joint chamber accounting",async()=>{
 const source=details();source.scenario.id="n0253-coverage-repair";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const f=coverageFixture();let calls=0;
 const stalled=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:async()=>response(++calls===1?{unexpected:true}:calls===2?f:{entities:{vacancies:0,independentSeats:10}})});
 const saved=stalled.report.factDraftsByPolity.A;
 assert.equal(saved.phase,"acquisition");
 assert.equal(saved.patch.government.legislatureIndependentSeats,10);
 assert.deepEqual(saved.patch.parties.map(p=>[p.seats,p.support.percent]),[[60,52],[30,20]]);
 const repeat=await runPoliticalActorReview({prepared,maxModelCalls:8,callModel:async(_s,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text),p=q.requested.entities;
   assert.equal(p.allowNew,true);
   assert.deepEqual(p.coverageRepair,{reliableNamedSupport:72,minimumNamedSupport:75,additionalNamedSupportRequired:3,residualSupport:28,revisableAccounting:["vacancies","independentSeats"],chamber:{capacity:100,partySeats:90,independentSeats:10,vacantSeats:0,unaccounted:0}});
   assert.deepEqual(p.tasks,["reconcile-roster"]);
   assert.ok(p.targets.every(t=>t.revisionFields.join(",")==="seats,support"));
   assert.ok(o.tool.schema.properties.entities.properties.independentSeats);
   assert.ok(o.tool.schema.properties.entities.properties.vacancies);
   assert.ok(o.tool.schema.properties.entities.properties.reconcileReason);
   assert.deepEqual(o.tool.schema.properties.unavailable.properties.tasks.items.enum,["reconcile-roster"]);
   return response({entities:{parties:f.entities.parties.map(p=>({name:p.name,support:p.support}))}});
 }});
 assert.equal(repeat.report.modelCalls,5);
 assert.equal(repeat.report.pauseReason,"bounded-unresolved");
 assert.deepEqual(repeat.report.factDraftsByPolity.A.patch,saved.patch);
 const repaired=await runPoliticalActorReview({prepared,maxModelCalls:6,retryDeferred:true,callModel:async(_s,h)=>{
   const q=JSON.parse(h[0].parts[0].text);
   assert.equal(q.requested.entities.coverageRepair.additionalNamedSupportRequired,3);
   return response({entities:{parties:[{name:"Social Reform Party",role:"opposition",seats:5,support:4}],independentSeats:5,reconcileReason:"The newly identified party holds five of the previously estimated independent seats."}});
 }});
 const d=repaired.report.factDraftsByPolity.A;
 assert.equal(d.phase,"enrichment",JSON.stringify(d));
 assert.equal(d.patch.government.legislatureIndependentSeats,5);
 assert.deepEqual(d.patch.parties.slice(0,2),saved.patch.parties);
 assert.equal(d.patch.parties[2].support.percent,4);
 assert.ok(d.revisions.some(r=>r.changes.some(c=>c.field==="legislatureIndependentSeats"&&c.before===10&&c.after===5)));
 const final=await runPoliticalActorReview({prepared,maxModelCalls:10,callModel:async(_s,h)=>{
   const q=JSON.parse(h[0].parts[0].text),p=q.requested,reply={};
   assert.equal(q.depth,"full");
   const full=fullExperimentReply();
   if(p.national)reply.national=Object.fromEntries(p.national.fields.filter(f=>Object.hasOwn(full.national,f)).map(f=>[f,full.national[f]]));
   if(p.behavior)reply.behavior=Object.fromEntries(p.behavior.fields.filter(f=>Object.hasOwn(full.behavior,f)).map(f=>[f,full.behavior[f]]));
   if(p.government)reply.government=Object.fromEntries(p.government.fields.filter(f=>Object.hasOwn(full.government,f)).map(f=>[f,full.government[f]]));
   if(p.entities){
     const rows=p.entities.targets.map(t=>{
       const values={...full.entities.parties[0],description:t.name+" protects its own constituency.",priorities:["Employment"],foreignPolicy:["Treaty continuity"]};
       return {id:t.id,...Object.fromEntries(t.fields.filter(f=>Object.hasOwn(values,f)).map(f=>[f,values[f]]))};
     });
     reply.entities=p.entities.boundEntity?Object.fromEntries(Object.entries(rows[0]).filter(([k])=>k!=="id")):{parties:rows};
   }
   return response(reply);
 }});
 assert.deepEqual(final.report.ready,["A"],JSON.stringify(final.report));
 assert.equal(final.report.actors[0].afterReview.representation.namedCoverage,76);
 assert.equal(final.report.actors[0].afterReview.legislative.recorded,100);
});
test("N025.3 partially accepted new identity retains a route to repair generated accounting without accepting overcapacity",async()=>{
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {inspect,buildRequest,applyFacts}=await import("./factCompiler.js");
 const source=details();source.scenario.id="n0253-atomic-expansion";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const run=(draft,reply)=>executeFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,...(draft?{factDraftsByPolity:{A:draft}}:{})},polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(reply)});
 const first=await run(null,{unexpected:true});
 const second=await run(first.factDraft.draft,coverageFixture());
 const third=await run(second.factDraft.draft,{entities:{vacancies:0,independentSeats:10}});
 const saved=third.factDraft.draft;
 assert.equal(saved.patch.government.legislatureIndependentSeats,10);
 const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,factDraftsByPolity:{A:saved}},polityKey:"A",allowEntityExpansion:true});
 const req=buildRequest(task.input,saved,"combined");
 for(const bad of [{parties:[{name:"Social Reform Party",seats:5,support:4}]},{parties:[{name:"Social Reform Party",seats:5,support:4}],independentSeats:5},{parties:[{name:"Social Reform Party",seats:5,support:40}],independentSeats:5,reconcileReason:"Test invalid support"},{parties:[{name:"Social Reform Party",seats:11,support:4}],independentSeats:0,reconcileReason:"Test overcapacity"}]){
   const draft=structuredClone(saved);draft.calls++;
   const outcomes=applyFacts(task.input,draft,{entities:bad},req.groups,req.plan);
   assert.ok(outcomes.some(o=>o.path==="entities.landscape"&&!o.accepted),JSON.stringify(outcomes));
   assert.deepEqual(draft.patch.parties.slice(0,2),saved.patch.parties);
   // Each ledger must reject its own invalid proposal; a valid independent
   // ledger survives. Authored and unchanged established quantities remain.
   const validSeats=bad.reconcileReason==="Test invalid support";
   const validSupport=bad.parties[0].support===4;
   assert.equal(draft.patch.parties[2].seats,validSeats?5:undefined);
   assert.equal(draft.patch.parties[2].support?.percent,validSupport?4:undefined);
   assert.equal(draft.patch.government.legislatureIndependentSeats,validSeats?5:10);
   assert.equal(inspect(task.input,draft).actorReady,false);
 }
 const rejected=await run(saved,{entities:{parties:[{name:"Social Reform Party",seats:5,support:4}]}});
 const draft=rejected.factDraft.draft;
 const resumed=prepareFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,factDraftsByPolity:{A:draft}},polityKey:"A",allowEntityExpansion:true});
 const repair=buildRequest(resumed.input,draft,"combined");
 assert.equal(repair.plan.entities.allowNew,false);
 assert.equal(repair.plan.entities.recordIds,true);
 assert.ok(repair.plan.entities.accounting.includes("independentSeats"));
 assert.ok(repair.plan.entities.accounting.includes("reconcileReason"));
 const missing=repair.plan.entities.targets.find(t=>t.name==="Social Reform Party");
 assert.ok(missing);
 assert.deepEqual(missing.fields,["seats"]);
 assert.ok(repair.plan.entities.targets.filter(t=>t.id!==missing.id).every(t=>t.revisionFields?.includes("seats")));
 const repaired=await run(draft,{entities:{parties:[{id:missing.id,seats:5}],independentSeats:5,reconcileReason:"Reassign five generated independent seats to this party."}});
 assert.equal(repaired.factDraft.draft.phase,"enrichment");
 assert.deepEqual(repaired.factDraft.draft.patch.parties.slice(0,2),saved.patch.parties);
 assert.equal(repaired.factDraft.draft.patch.government.legislatureIndependentSeats,5);
});

test("N025.3 coverage repair never authorizes or changes source-owned support or seat accounting",async()=>{
 const {createDraft,inspect,buildRequest,applyFacts}=await import("./factCompiler.js");
 const baseline={polityKey:"A",politicalSystem:{type:"parliamentary_republic",representation:"electoral",regimeCharacter:"democratic"},government:{form:"Republic",headOfGovernment:{name:"Fictional PM"},legislature:"Assembly",legislatureSeats:100,legislatureVacancies:0,legislatureIndependentSeats:10,rulingPartyIds:["authored-party"]},parties:[{id:"authored-party",name:"Authored Party",seats:90,support:{percent:72,basis:"generated-estimate"},role:"governing"}]};
 const original=structuredClone(baseline);
 const input={key:"A",mode:"evidence",depth:"minimal",acquisitionOnly:true,date:"2026-01-01",authority:{referenceAllowed:false},baseline,scope:{legislature:"Assembly",legislatureSeats:100},knownPolities:["A","B"],sourceHash:"n0253-source-ownership"};
 const draft=createDraft(input);
 const req=buildRequest(input,draft,"combined"),p=req.plan.entities;
 assert.equal(p.coverageRepair.additionalNamedSupportRequired,3);
 assert.deepEqual(p.coverageRepair.revisableAccounting,[]);
 assert.ok(!p.targets.some(t=>t.fields.includes("seats")||t.fields.includes("support")));
 assert.ok(!p.accounting.includes("independentSeats"));
 assert.ok(!p.accounting.includes("vacancies"));
 const outcomes=applyFacts(input,draft,{entities:{parties:[{name:"Authored Party",support:80},{name:"New Party",seats:5,support:4}],independentSeats:5,reconcileReason:"Unauthorized source rewrite"}},req.groups,p?req.plan:null);
 const state=inspect(input,draft);
 assert.deepEqual(baseline,original);
 assert.equal(state.actor.parties[0].seats,90);
 assert.equal(state.actor.parties[0].support.percent,72);
 assert.equal(state.actor.government.legislatureIndependentSeats,10);
 assert.ok(outcomes.some(o=>o.path==="entities.independentSeats"&&!o.accepted));
 assert.ok(outcomes.some(o=>o.path==="entities.landscape"&&!o.accepted));
 assert.equal(state.actorReady,false);
 const closed={...input,mode:"enrich"};
 const closedDraft=createDraft(closed);
 const closedReq=buildRequest(closed,closedDraft,"combined");
 assert.ok(!closedReq?.plan.entities?.allowNew);
 assert.ok(!closedReq?.plan.entities?.coverageRepair);
});

test("historical classification rejects democratic party-state before numeric acquisition and repairs without losing valid profiles",async()=>{
 const source=details();source.scenario.id="hardening-democratic-representation";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const full=fullExperimentReply(),bad=structuredClone(full);
 bad.government.representation="party_state";
 bad.government.systemLabel="Incorrect party-state classification";
 for(const party of bad.entities.parties){party.influence=party.support;delete party.support;}
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>response(bad)});
 const d=first.report.factDraftsByPolity.A;
 assert.equal(d.phase,"acquisition",JSON.stringify(d));
 assert.equal(d.patch.politicalSystem?.type,undefined);
 assert.equal(d.patch.politicalSystem?.representation,undefined);
 assert.equal(d.patch.politicalSystem?.label,undefined);
 assert.ok(d.rejected.some(x=>x.error.includes("Democratic political competition")));
 assert.equal(d.patch.parties.length,2);
 assert.ok(d.patch.parties.every(p=>p.influence===undefined&&p.support===undefined&&p.publicDescription));
 assert.deepEqual(d.patch.goals,full.national.goals);
 assert.equal(d.patch.government.headOfGovernment.name,full.government.headOfGovernment.name);
 const second=await runPoliticalActorReview({prepared,maxModelCalls:2,callModel:async(system,h)=>{
   const q=JSON.parse(h[0].parts[0].text);
   assert.match(system,/dominant party in a competitive democracy uses electoral/);
   assert.ok(["system","representation","regime"].every(f=>q.requested.government.fields.includes(f)));
   assert.ok(q.feedback.some(f=>f.error.includes("Democratic political competition")));
   return response({government:{system:full.government.system,representation:"electoral",regime:"democratic"},entities:{parties:full.entities.parties.map(p=>({name:p.name,seats:p.seats,support:p.support})),blocs:[{name:full.entities.blocs[0].name,influence:25}]}});
 }});
 assert.deepEqual(second.report.ready,["A"],JSON.stringify(second.report));
 const a=second.report.actors[0].after;
 assert.equal(a.politicalSystem.representation,"electoral");
 assert.equal(a.parties.reduce((n,p)=>n+p.seats,0),100);
 assert.deepEqual(a.parties.map(p=>p.id),d.patch.parties.map(p=>p.id));
 assert.deepEqual(a.parties.map(p=>p.publicDescription),d.patch.parties.map(p=>p.publicDescription));
 assert.ok(a.parties.every(p=>p.influence===undefined));
});
test("historical classification distinguishes real factions from no primary roster without changing authored or ambiguous cases",async()=>{
 const {applyFacts,createDraft,inspect,buildRequest}=await import("./factCompiler.js");
 const base={key:"A",mode:"evidence",depth:"minimal",date:"2026-01-01",authority:{referenceAllowed:false},baseline:null,scope:{},sourceActor:null,knownPolities:["A","B"],sourceHash:"hardening-classification",acquisitionOnly:true,evidencePolicy:"historical-comprehensive"};
 const monarchy={government:{system:"absolute_monarchy",representation:"none",regime:"authoritarian",form:"Monarchy",headOfState:{name:"King"}},entities:{blocs:[{name:"Royal Court",kind:"court",influence:80}]}};
 const d=createDraft(base);
 applyFacts(base,d,monarchy);
 assert.equal(d.patch.politicalSystem?.type,undefined);
 assert.equal(d.patch.powerBlocs[0].name,"Royal Court");
 assert.equal(d.patch.powerBlocs[0].influence,undefined);
 assert.equal(inspect(base,d).actorReady,false);
 assert.ok(d.rejected.some(x=>x.error.includes("none conflicts with the proposed material factions")));
 d.calls=1;
 const req=buildRequest(base,d,"combined");
 applyFacts(base,d,{government:{system:"absolute_monarchy",representation:"court_factions",regime:"authoritarian"},entities:{blocs:[{name:"Royal Court",influence:80}]}},req.groups,req.plan);
 assert.equal(inspect(base,d).actorReady,true,JSON.stringify(inspect(base,d).needs));
 assert.equal(d.patch.powerBlocs[0].influence.percent,80);
 const noRoster=createDraft(base);
 applyFacts(base,noRoster,{government:monarchy.government});
 assert.equal(inspect(base,noRoster).actorReady,true);
 assert.equal(noRoster.patch.politicalSystem.representation,"none");
 const partial=createDraft(base);
 applyFacts(base,partial,{government:{system:"parliamentary_republic",representation:"party_state",headOfGovernment:{name:"PM"}}});
 assert.equal(partial.patch.politicalSystem?.type,undefined);
 assert.equal(partial.patch.government.headOfGovernment.name,"PM");
 assert.ok(partial.rejected.some(x=>x.error.includes("complete explicit system")));
 const partyState=createDraft(base);
 applyFacts(base,partyState,{government:{system:"parliamentary_republic",representation:"party_state",regime:"authoritarian",form:"Republic",headOfGovernment:{name:"PM"}},entities:{parties:[{name:"Ruling Party",influence:100}]}});
 assert.equal(inspect(base,partyState).actorReady,true);
 const strict={...base,evidencePolicy:"strict"};
 const legacy=createDraft(strict);
 applyFacts(strict,legacy,monarchy);
 assert.equal(inspect(strict,legacy).actorReady,true);
 assert.equal(legacy.patch.politicalSystem.representation,"none");
});
test("answer envelope failures distinguish reasoning-only, empty and malformed content without retaining private reasoning",async()=>{
 const source=details();source.scenario.id="hardening-empty-answer";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const run=(draft,reply)=>executeFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,...(draft?{factDraftsByPolity:{A:draft}}:{})},polityKey:"A",allowEntityExpansion:true,callModel:async()=>reply});
 for(const [reply,error] of [[{rawText:"",toolInput:null,reasoningText:"private reasoning example"},/reasoning without usable structured political facts/],[{rawText:"",toolInput:null},/no usable structured political facts/],[{rawText:"not JSON",toolInput:null},/text without a complete JSON political fact object/]]){
   const r=await run(null,reply),d=r.factDraft.draft;
   assert.equal(d.phase,"acquisition");assert.equal(d.calls,1);
   assert.equal(r.factDraft.progress,false);
   assert.deepEqual(d.patch,{});
   assert.match(d.rejected[0].error,error);
   assert.doesNotMatch(JSON.stringify(d),/private reasoning example/);
 }
 const first=await run(null,{rawText:"",toolInput:null,reasoningText:"private reasoning example"});
 const resumed=await executeFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,factDraftsByPolity:{A:first.factDraft.draft}},polityKey:"A",allowEntityExpansion:true,callModel:async(_s,h)=>{
   const q=JSON.parse(h[0].parts[0].text);
   assert.match(q.feedback[0].error,/reasoning without usable/);
   assert.doesNotMatch(JSON.stringify(q),/private reasoning example/);
   return {rawText:JSON.stringify(foundation),toolInput:null};
 }});
 assert.equal(resumed.factDraft.draft.phase,"enrichment");
 assert.equal(resumed.factDraft.draft.patch.parties.length,2);
 const direct=await run(null,fullExperimentReply());
 assert.equal(direct.factDraft.complete,true);
});
test("historical fallback keeps known non-electoral chamber accounting optional and states percentage units explicitly",async()=>{
 const source=details();source.scenario.id="hardening-appointed-chamber";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 prepared.inputs.actorLegislatureScopeByPolity={A:{legislature:"Appointed Assembly",legislatureSeats:150}};
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const run=(draft,callModel)=>executeFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,...(draft?{factDraftsByPolity:{A:draft}}:{})},polityKey:"A",allowEntityExpansion:true,callModel});
 const first=await run(null,async()=>({rawText:"",toolInput:null,reasoningText:"No answer"}));
 const reply={government:{system:"absolute_monarchy",representation:"court_factions",regime:"authoritarian",form:"Monarchy",headOfState:{name:"King"}},entities:{blocs:[{name:"Royal Court",kind:"court",influence:80},{name:"Small faction",kind:"court",influence:0.8}],independentSeats:150,vacancies:0}};
 const second=await run(first.factDraft.draft,async(system,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text);
   assert.match(system,/write 80 for eighty percent, not 0\.8/);
   assert.match(system,/Independent bloc influence is not a pooled/);
   assert.match(system,/Known chamber accounting is optional/);
   assert.ok(q.requested.entities.accounting.includes("independentSeats"));
   assert.ok(q.requested.entities.accounting.includes("vacancies"));
   assert.ok(!q.requested.entities.tasks.some(t=>t.startsWith("accounting:")));
   assert.ok(o.tool.schema.properties.entities.properties.independentSeats);
   return response(reply);
 });
 const d=second.factDraft.draft;
 assert.equal(d.phase,"enrichment");
 assert.equal(d.patch.government.legislatureIndependentSeats,150);
 assert.deepEqual(d.patch.powerBlocs.map(b=>b.influence.percent),[80,0.8]);
 const omitted=structuredClone(reply);
 delete omitted.entities.independentSeats;delete omitted.entities.vacancies;
 const alternative=await run(first.factDraft.draft,async()=>response(omitted));
 assert.equal(alternative.factDraft.draft.phase,"enrichment");
 assert.equal(alternative.factDraft.draft.patch.government.legislatureIndependentSeats,undefined);
 const bad=structuredClone(omitted);bad.entities.blocs[1].influence=0.15;
 const rejected=await run(first.factDraft.draft,async()=>response(bad));
 assert.equal(rejected.factDraft.draft.patch.powerBlocs[1].influence,undefined);
 const corrected=await run(rejected.factDraft.draft,async(system,h)=>{
   const q=JSON.parse(h[0].parts[0].text);
   assert.match(system,/write 80 for eighty percent, not 0\.8/);
   const target=q.requested.entities.targets[0];
   assert.equal(target.name,"Small faction");
   return response({entities:{blocs:[{id:target.id,influence:15}],independentSeats:150,vacancies:0}});
 });
 assert.equal(corrected.factDraft.draft.phase,"enrichment");
 assert.deepEqual(corrected.factDraft.draft.patch.powerBlocs.map(b=>b.influence.percent),[80,15]);
 assert.equal(corrected.factDraft.draft.patch.government.legislatureIndependentSeats,150);
});

test("wide rejected historical rosters preserve causal classification feedback within bounded diagnostics",async()=>{
 const source=details();source.scenario.id="hardening-wide-classification-feedback";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest}=await import("./factCompiler.js");
 const reply=structuredClone(foundation);
 reply.government.representation="party_state";
 reply.government.ruling=[];reply.government.coalition=[];
 reply.entities.parties=Array.from({length:65},(_,i)=>({name:"Party "+i,seats:1,influence:1,support:1}));
 const r=await executeFactActorTask({inputs:prepared.inputs,checkpoint,polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(reply)});
 const d=r.factDraft.draft;
 assert.equal(d.patch.parties.length,65);
 assert.equal(d.rejected.length,128);
 assert.equal(d.rejected[0].code,"political-classification");
 const resumed=prepareFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,factDraftsByPolity:{A:d}},polityKey:"A",allowEntityExpansion:true});
 const request=buildRequest(resumed.input,d,"combined"),feedback=JSON.parse(request.user).feedback;
 assert.ok(feedback.length>0&&feedback.length<=8);
 assert.match(feedback[0].error,/Democratic political competition/);
 assert.ok(feedback.every(e=>!e.path?.includes("[")),"Do not repeat stale row-index errors into a different request");
});
test("invalid optional system description does not discard a coherent historical classification",async()=>{
 const {applyFacts,createDraft,inspect}=await import("./factCompiler.js");
 const base={key:"A",mode:"evidence",depth:"minimal",date:"2026-01-01",authority:{referenceAllowed:false},baseline:null,scope:{},sourceActor:null,knownPolities:["A","B"],sourceHash:"hardening-description",acquisitionOnly:true,evidencePolicy:"historical-comprehensive"};
 const d=createDraft(base),reply=structuredClone(foundation);
 reply.government.systemLabel="";reply.government.systemNotes="Valid notes.";
 applyFacts(base,d,reply);
 assert.equal(d.patch.politicalSystem.representation,"electoral");
 assert.equal(d.patch.politicalSystem.label,undefined);
 assert.equal(d.patch.politicalSystem.notes,"Valid notes.");
 assert.equal(inspect(base,d).actorReady,true);
});

test("mixed historical context repair uses one flat exact-ID array and preserves collection identity",async()=>{
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {applyFacts,buildRequest,inspect}=await import("./factCompiler.js");
 const source=details();source.scenario.id="mixed-flat-context";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...checkpoint,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply(),partial=structuredClone(full);
 for(const row of [...partial.entities.parties,...partial.entities.blocs])delete row.foreignPolicy;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(partial)});
 const saved=first.factDraft.draft;
 assert.equal(saved.phase,"enrichment");
 const t=prepareFactActorTask(resume(saved)),req=buildRequest(t.input,t.draft,"combined");
 assert.equal(req.plan.entities.flatRecords,true);
 assert.equal(req.plan.entities.allowNew,false);
 assert.equal(req.plan.entities.targets.length,3);
 assert.deepEqual(req.plan.entities.accounting,[]);
 assert.equal(req.tool.schema.properties.entities.type,"array");
 assert.equal(req.tool.schema.properties.entities.maxItems,3);
 assert.deepEqual(Object.keys(req.tool.schema.properties.entities.items.properties).sort(),["foreignPolicy","id"]);
 assert.deepEqual(req.tool.schema.properties.entities.items.properties.id.enum,req.plan.entities.targets.map(t=>t.id));
 assert.match(req.system,/ONE JSON array of records/);
 const [a,b,c]=req.plan.entities.targets;
 for(const entities of ["[]",{parties:[{id:a.id,foreignPolicy:["Wrong wire"]}]},[{foreignPolicy:["Anonymous"]}],[{id:"not-a-target",foreignPolicy:["Unknown"]}],[{id:a.id,name:b.name,foreignPolicy:["Conflict"]}],[{id:a.id,foreignPolicy:["First duplicate"]},{id:a.id,foreignPolicy:["Second duplicate"]}],Array.from({length:4},()=>({id:a.id,foreignPolicy:["Oversize"]}))]){
   const draft=structuredClone(saved);draft.calls++;
   const outcomes=applyFacts(t.input,draft,{entities},req.groups,req.plan);
   assert.deepEqual(draft.patch,saved.patch);
   assert.ok(outcomes.some(o=>!o.accepted));
 }
 const rows=[c,b,a].map(t=>({id:t.id,foreignPolicy:[t.name+" protects its own interests"],seats:999,support:100}));
 const result=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:rows})});
 for(const encoded of [JSON.stringify(rows),JSON.stringify(rows)+"}"]){
   const recovered=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:encoded})});
   assert.equal(recovered.factDraft.complete,true);
   assert.deepEqual(recovered.factDraft.draft.patch,result.factDraft.draft.patch);
   assert.match(recovered.factDraft.draft.records[0].transportNormalization,/serialized-flat-array/);
 }
 for(const encoded of [JSON.stringify(rows).slice(0,-1),JSON.stringify(rows)+"}}",JSON.stringify(rows)+" trailing",JSON.stringify([{id:"unknown",foreignPolicy:["Wrong"]}]),JSON.stringify([{id:a.id,foreignPolicy:["First"]},{id:a.id,foreignPolicy:["Second"]}]),JSON.stringify([{id:a.id,foreignPolicy:["Forbidden"],sourceDates:["2027-01-01"]}]),JSON.stringify(Array.from({length:4},()=>rows[0]))]){
   const rejected=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:encoded})});
   assert.equal(rejected.factDraft.complete,false);
   assert.deepEqual(rejected.factDraft.draft.patch,saved.patch);
 }
 const stale=structuredClone(saved);
 stale.rejected.push({section:"entities",path:"entities",error:"Expected object",call:stale.calls});
 const staleTask=prepareFactActorTask(resume(stale)),staleRequest=buildRequest(staleTask.input,staleTask.draft,"combined");
 assert.equal(staleRequest.plan.entities.flatRecords,true);
 assert.ok(!JSON.parse(staleRequest.user).feedback.some(f=>f.error==="Expected object"));
 assert.equal(result.factDraft.complete,true);
 const after=inspect(t.input,result.factDraft.draft).actor;
 assert.deepEqual(after.parties.map(e=>[e.id,e.seats,e.support.percent]),saved.patch.parties.map(e=>[e.id,e.seats,e.support.percent]));
 assert.deepEqual(after.powerBlocs.map(e=>[e.id,e.influence.percent]),saved.patch.powerBlocs.map(e=>[e.id,e.influence.percent]));
 for(const e of [...after.parties,...after.powerBlocs])assert.deepEqual(e.publicForeignPolicy,[e.name+" protects its own interests"]);
});
test("legacy grouped repair limit permits the new mixed wire once, and a flat failure keeps its bounded fallback",async()=>{
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest}=await import("./factCompiler.js");
 const source=details();source.scenario.id="mixed-flat-legacy-limit";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...checkpoint,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();
 for(const row of [...full.entities.parties,...full.entities.blocs])delete row.foreignPolicy;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const legacy={...first.factDraft.draft,entityRepairLimit:1};
 const t=prepareFactActorTask(resume(legacy)),req=buildRequest(t.input,t.draft,"combined");
 assert.equal(req.plan.entities.flatRecords,true);
 assert.equal(req.plan.entities.targets.length,3);
 const failed=await executeFactActorTask({...resume(legacy),callModel:async()=>response({entities:"malformed"})});
 assert.equal(failed.factDraft.progress,false);
 assert.equal(failed.factDraft.draft.calls,legacy.calls+1);
 assert.equal(failed.factDraft.draft.entityRepairFormat,"flat");
 assert.equal(failed.factDraft.draft.entityRepairLimit,1);
 const resumed=prepareFactActorTask(resume(failed.factDraft.draft)),next=buildRequest(resumed.input,resumed.draft,"combined");
 assert.equal(next.plan.entities.boundEntity,true);
 assert.equal(next.plan.entities.targets.length,1);
 assert.deepEqual(failed.factDraft.draft.patch,legacy.patch);
});
test("historical chamber-only reconciliation communicates the deficit and keeps generated revisions optional",async()=>{
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {applyFacts,buildRequest,inspect}=await import("./factCompiler.js");
 const source=details();source.scenario.id="chamber-deficit-repair";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...checkpoint,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();
 full.entities.parties[1].seats=25;full.entities.independentSeats=5;full.entities.vacancies=0;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const saved=first.factDraft.draft,t=prepareFactActorTask(resume(saved)),req=buildRequest(t.input,t.draft,"combined"),p=req.plan.entities;
 assert.equal(p.allowNew,true);
 assert.deepEqual(p.newCollections,["parties"]);
 assert.deepEqual(p.chamberRepair,{chamber:{capacity:100,partySeats:85,independentSeats:5,vacantSeats:0,unaccounted:10},revisableAccounting:["vacancies","independentSeats"]});
 assert.ok(p.targets.every(t=>t.revisionFields.join(",")==="seats"));
 assert.deepEqual(p.tasks,["reconcile-roster"]);
 assert.equal(req.tool.schema.properties.entities.properties.blocs,undefined);
 assert.match(req.system,/actual numeric fields with reconcileReason/);
 const missingReason=structuredClone(saved);missingReason.calls++;
 applyFacts(t.input,missingReason,{entities:{independentSeats:15}},req.groups,req.plan);
 assert.equal(missingReason.patch.government.legislatureIndependentSeats,5);
 const addition=structuredClone(saved);addition.calls++;
 applyFacts(t.input,addition,{entities:{parties:[{name:"New material party",role:"opposition",seats:10,support:2}],blocs:[{name:"Unrelated bloc",kind:"faction",influence:80}]}},req.groups,req.plan);
 assert.equal(inspect(t.input,addition).chamber.recorded,100);
 assert.equal(addition.patch.parties.length,3);
 assert.deepEqual(addition.patch.powerBlocs,saved.patch.powerBlocs);
 const correction=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:{independentSeats:15,reconcileReason:"The prior provisional estimate omitted ten unaffiliated seats.",blocs:[{name:"Unrelated bloc",kind:"faction",influence:80}]}})});
 assert.equal(correction.factDraft.complete,true);
 assert.deepEqual(correction.factDraft.draft.patch.parties,saved.patch.parties);
 assert.deepEqual(correction.factDraft.draft.patch.powerBlocs,saved.patch.powerBlocs);
 assert.equal(correction.factDraft.draft.patch.government.legislatureIndependentSeats,15);
});

test("PW efficiency: schema-directed transport recovery preserves exact facts and rejects ambiguous containers",async()=>{
 const source=details();source.scenario.id="pw-e2-transport";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...checkpoint,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();
 full.entities.parties[0].color="#123ABC";
 const control=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 for(const suffix of ["","}","`"]){
   const wire=structuredClone(full);
   wire.entities.parties[0].color="123ABC";
   wire.entities=JSON.stringify(wire.entities)+suffix;
   wire.behavior=JSON.stringify(wire.behavior)+"}";
   const recovered=await executeFactActorTask({...resume(null),callModel:async()=>response(wire)});
   assert.deepEqual(recovered.factDraft.draft.patch,control.factDraft.draft.patch);
   assert.match(recovered.factDraft.draft.records[0].transportNormalization,/serialized-object/);
   assert.match(recovered.factDraft.draft.records[0].transportNormalization,/hex-prefix/);
 }
 for(const suffix of ["}}"," trailing"," {}"]){
   const wire={...full,entities:JSON.stringify(full.entities)+suffix};
   const rejected=await executeFactActorTask({...resume(null),callModel:async()=>response(wire)});
   assert.equal(rejected.factDraft.complete,false);
   assert.equal(rejected.factDraft.draft.patch.parties,undefined);
 }
 const duplicate={...full,entities:JSON.stringify(full.entities).replace('"parties":','"parties":[],"parties":')};
 const rejectedDuplicate=await executeFactActorTask({...resume(null),callModel:async()=>response(duplicate)});
 assert.equal(rejectedDuplicate.factDraft.draft.patch.parties,undefined);
 assert.equal(rejectedDuplicate.factDraft.complete,false);
 const partial=structuredClone(full);
 partial.entities.parties[1].seats=25;partial.entities.independentSeats=5;partial.entities.vacancies=0;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(partial)});
 const saved=first.factDraft.draft;
 const accounting={independentSeats:15,reconcileReason:"The prior provisional estimate omitted ten unaffiliated seats."};
 const normal=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:accounting})});
 const recovered=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:{},accounting})});
 assert.equal(recovered.factDraft.complete,true);
 assert.deepEqual(recovered.factDraft.draft.patch,normal.factDraft.draft.patch);
 assert.match(recovered.factDraft.draft.records[0].transportNormalization,/accounting-wrapper/);
 for(const wire of [{entities:{independentSeats:5},accounting},{entities:{},accounting:{...accounting,unknown:1}},{accounting}]){
   const rejected=await executeFactActorTask({...resume(saved),callModel:async()=>response(wire)});
   assert.deepEqual(rejected.factDraft.draft.patch,saved.patch);
   assert.equal(rejected.factDraft.complete,false);
 }
});
test("PW efficiency: a newly generated next election cannot end before scenario start",async()=>{
 const source=details();source.scenario.id="pw-e2-election";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 for(const date of ["2025-09-28","2026-01-01","2026","2027-10"]){
   const full=fullExperimentReply();
   full.government.election={status:"scheduled",kind:"legislative",date};
   const result=await executeFactActorTask({inputs:prepared.inputs,checkpoint,polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(full)});
   const draft=result.factDraft.draft;
   if(date==="2025-09-28"){
     assert.equal(draft.patch.government.nextElection,undefined);
     assert.ok(draft.rejected.some(e=>e.path==="government.election"&&e.error.includes("before the scenario start date")));
     assert.equal(draft.patch.government.headOfGovernment.name,full.government.headOfGovernment.name);
   }else assert.equal(draft.patch.government.nextElection.status,"scheduled");
 }
});

test("PW compact issue wire is lossless and preserves native per-row checks",async()=>{
 const source=details();source.scenario.id="pw-e3-compact";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const checkpoint={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const run=(reply,prev)=>executeFactActorTask({inputs:prepared.inputs,checkpoint:{...checkpoint,...(prev?{factDraftsByPolity:{A:prev}}:{})},polityKey:"A",allowEntityExpansion:true,callModel:async(_s,_h,o)=>{
   assert.equal(Object.hasOwn(o,"reasoningEnabled"),false);
   const schema=o.tool.schema.properties.entities?.properties?.parties?.items?.properties?.issues;
   if(schema)assert.deepEqual(schema.items.required,["i","p","s","r"]);
   assert.equal(o.politicalFactPreferJsonSchema,Boolean(prev));
   return reply;
 }});
 const verbose=fullExperimentReply();
 const compact=structuredClone(verbose);
 for(const row of [...compact.entities.parties,...compact.entities.blocs])row.issues=row.issues.map(r=>({i:r.issue,p:r.position,s:r.sensitivity,r:r.strainResponse}));
 const a=await run(response(verbose)),b=await run(response(compact));
 assert.equal(a.factDraft.complete,true);
 assert.deepEqual(b.factDraft.draft.patch,a.factDraft.draft.patch);
 const encoded=structuredClone(compact);encoded.entities=JSON.stringify(encoded.entities);
 assert.deepEqual((await run(response(encoded))).factDraft.draft.patch,a.factDraft.draft.patch);
 for(const bad of [{i:"economic_intervention",p:999,s:60,r:10},{i:"economic_intervention",p:10,s:60},{i:"economic_intervention",p:10,s:60,r:10,position:30},{i:"economic_intervention",p:10,s:60,r:10,sourceDates:[]}]){
   const wire=structuredClone(compact);wire.entities.parties[0].issues=[bad];
   const r=await run(response(wire));
   assert.notDeepEqual(r.factDraft.draft.patch,a.factDraft.draft.patch);
   assert.ok(r.factDraft.draft.rejected.length);
 }
 const first=await run({rawText:"",toolInput:null});
 assert.equal(first.factDraft.progress,false);
 const resumed=await run(response(compact),first.factDraft.draft);
 const resumedVerbose=await run(response(verbose),first.factDraft.draft);
 assert.equal(resumed.factDraft.progress,true);
 assert.deepEqual(resumed.factDraft.draft.patch,resumedVerbose.factDraft.draft.patch);
});

test("PW-E4 retains actor-local automatic transport recovery through malformed and partial answers, without counting recovery as progress",async()=>{
 const source=details();source.scenario.id="pw-e4-sticky-recovery";
 const prepared=preparePoliticalActorReview({details:source,targets:["A","B"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const {politicalFactRetryMode}=await import("../transportDiagnostics.js");
 const modes=[];
 const run=(reply,prev,key="A")=>executeFactActorTask({inputs:prepared.inputs,checkpoint:{...base,...(prev?{factDraftsByPolity:{A:structuredClone(prev)}}:{})},polityKey:key,allowEntityExpansion:true,callModel:async(_s,_h,o)=>{
   modes.push(politicalFactRetryMode({configured:"auto",compatible:true,toolName:o.tool.name,preferJsonSchema:o.politicalFactPreferJsonSchema}));
   return reply;
 }});
 const first=await run({rawText:"",toolInput:null,reasoningText:"internal"});
 assert.equal(first.factDraft.progress,false);
 assert.equal(first.factDraft.draft.preferJsonSchema,true);
 const second=await run({rawText:"not JSON",toolInput:null},first.factDraft.draft);
 assert.equal(second.factDraft.progress,false);
 assert.equal(second.factDraft.draft.preferJsonSchema,true);
 const third=await run(response({government:{form:"Republic"}}),second.factDraft.draft);
 assert.equal(third.factDraft.progress,true);
 assert.equal(third.factDraft.draft.preferJsonSchema,true);
 const fourth=await run({rawText:"",toolInput:null},third.factDraft.draft);
 assert.equal(fourth.factDraft.progress,false);
 assert.equal(fourth.factDraft.draft.preferJsonSchema,true);
 assert.deepEqual(modes,["auto","json_schema","json_schema","json_schema"]);
 const legacy=structuredClone(second.factDraft.draft);delete legacy.preferJsonSchema;
 await run({rawText:"",toolInput:null},legacy);
 assert.equal(modes.at(-1),"json_schema");
 await run({rawText:"",toolInput:null},fourth.factDraft.draft,"B");
 assert.equal(modes.at(-1),"auto");
 await run({rawText:"",toolInput:null});
 assert.equal(modes.at(-1),"auto");
 const invalid=structuredClone(fourth.factDraft.draft);invalid.preferJsonSchema="yes";
 await assert.rejects(run(response({}),invalid),/Invalid saved fact transport preference/);
});

const tenActorFixture=id=>{
 const source=details();source.scenario.id=id;
 const keys=Array.from({length:10},(_,i)=>String.fromCharCode(65+i));
 source.data.world.ownerCodes=keys;
 source.data.world.polityOverrides=Object.fromEntries(keys.map(key=>[key,{name:key,status:"active"}]));
 const prepared=preparePoliticalActorReview({details:source,targets:keys,fresh:true,evidencePolicy:"historical-comprehensive"});
 return {source,keys,prepared};
};
const countryReply=(key,keys)=>{
 const p=fullExperimentReply();
 p.government.headOfState.name=key+" President";
 p.government.headOfGovernment.name=key+" Prime Minister";
 p.government.decisionMaker.name=p.government.headOfGovernment.name;
 for(const row of p.entities.parties)row.leader.name=key+" "+row.name+" chair";
 p.behavior.perceptions=[{target:keys.find(k=>k!==key),threat:25}];
 return response(p);
};
test("PW-C1 real detached runner overlaps ten distinct actor calls, keeps out-of-order metrics and all durable results", {timeout:15000},async()=>{
 const {source,keys,prepared}=tenActorFixture("pw-c1-ten-overlap");
 const before=structuredClone(source),started=[],gates=[];
 let active=0,peak=0;
 const r=await runPoliticalActorReview({prepared,maxModelCalls:10,callModel:async(_s,h,o)=>{
   const key=JSON.parse(h[0].parts[0].text).polity;
   assert.equal(o.tool.name,"submit_political_facts");
   started.push(key);active++;peak=Math.max(peak,active);
   const saved=await loadPoliticalWorldV2Checkpoint(prepared.reviewId);
   assert.ok(saved.modelCalls>=started.indexOf(key)+1,"call must be durably reserved");
   o.__metricsSink.promptTokens=100+keys.indexOf(key);
   await new Promise(resolve=>{gates.push(resolve);if(gates.length===10)for(const release of [...gates].reverse())release();});
   active--;
   return countryReply(key,keys);
 }});
 assert.equal(peak,10);
 assert.equal(new Set(started).size,10);
 assert.equal(r.report.actorConcurrency,10);
 assert.equal(r.report.modelCalls,10);
 assert.deepEqual([...r.report.ready].sort(),keys,JSON.stringify(r.report.actors.map(x=>({key:x.polityKey,needs:x.afterReview.needs}))));
 assert.equal(r.report.callMetrics.length,10);
 for(const row of r.report.callMetrics){
   assert.deepEqual(row.targets,[started[row.call-1]]);
   assert.equal(row.promptTokens,100+keys.indexOf(row.targets[0]));
 }
 assert.deepEqual(r.report.factDraftsByPolity,{});
 const saved=await loadPoliticalWorldV2Checkpoint(prepared.reviewId);
 assert.equal(saved.currentTask,null);
 assert.deepEqual(saved.modelCallMetrics,r.report.callMetrics);
 assert.deepEqual(saved.stagedWorld,r.checkpoint.stagedWorld);
 assert.deepEqual(source,before);
 const {listPoliticalActorReviewRuns,openPoliticalActorReview}=await import("../politicalWorldV2/actorReview.js");
 assert.ok((await listPoliticalActorReviewRuns(source.scenario.id)).some(row=>row.reviewId===prepared.reviewId&&row.keys.length===10));
 assert.deepEqual((await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId})).report.ready,r.report.ready);
});
test("PW-C1 provider rate limit drains successful siblings and resumes only failed actor", {timeout:15000},async()=>{
 const {keys,prepared}=tenActorFixture("pw-c1-rate-limit");
 const started=[],gates=[];
 const first=await runPoliticalActorReview({prepared,maxModelCalls:20,callModel:async(_s,h)=>{
   const key=JSON.parse(h[0].parts[0].text).polity;started.push(key);
   await new Promise(resolve=>{gates.push(resolve);if(gates.length===10)for(const release of [...gates].reverse())release();});
   if(key==="C")throw Object.assign(new Error("provider limit"),{providerFailure:{kind:"rateLimited"}});
   return countryReply(key,keys);
 }});
 assert.equal(started.length,10);
 assert.equal(first.report.pauseReason,"provider-rate-limit");
 assert.equal(first.report.modelCalls,10);
 assert.equal(first.report.callMetrics.length,10);
 assert.equal(first.report.callMetrics.filter(x=>x.outcome==="error").length,1);
 assert.equal(first.report.callMetrics.find(x=>x.outcome==="error").targets[0],"C");
 assert.equal(first.checkpoint.stagedWorld.politicalActors.byPolity.C,undefined);
 assert.equal(first.checkpoint.attempts["political-actor:C"],undefined);
 assert.equal(first.checkpoint.coverage["political-actor"].length,9);
 assert.equal(first.checkpoint.currentTask,null);
 const resumed=[];
 const next=await runPoliticalActorReview({prepared,maxModelCalls:20,callModel:async(_s,h)=>{
   const key=JSON.parse(h[0].parts[0].text).polity;resumed.push(key);return countryReply(key,keys);
 }});
 assert.deepEqual(resumed,["C"]);
 assert.equal(next.report.modelCalls,11);
 assert.deepEqual([...next.report.ready].sort(),keys);
});
test("PW-C1 shared cap limits the first wave; no paid work beyond the selected budget", {timeout:15000},async()=>{
 const {keys,prepared}=tenActorFixture("pw-c1-budget");
 const started=[];
 const r=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:async(_s,h)=>{
   const key=JSON.parse(h[0].parts[0].text).polity;started.push(key);return countryReply(key,keys);
 }});
 assert.equal(started.length,3);
 assert.equal(r.report.modelCalls,3);
 assert.equal(r.report.callMetrics.length,3);
 assert.equal(r.report.pauseReason,"total-model-call-budget");
 assert.equal(r.checkpoint.coverage["political-actor"].length,3);
});
test("PW-C1 concurrent checkpoint writes are serialized; failed durable reservation prevents later sends", {timeout:15000},async()=>{
 const {keys,prepared}=tenActorFixture("pw-c1-storage");
 const {createPoliticalWorldV2Checkpoint}=await import("../politicalWorldV2/checkpoint.js");
 const {runSimplePoliticalWorldV2}=await import("../politicalWorldV2/simpleRunner.js");
 const checkpoint=createPoliticalWorldV2Checkpoint({scenarioId:prepared.reviewId,scenarioDate:prepared.inputs.scenarioDate,inputFingerprint:prepared.sourceFingerprint,stagedWorld:prepared.inputs.world,totalModelCallCeiling:10,maxModelCalls:10});
 Object.assign(checkpoint,{actorReviewOnly:true,actorGenerationContract:"facts-v3",actorEvidencePolicy:"historical-comprehensive",allowEntityExpansion:true,historicalVerificationRequired:false});
 let activeSaves=0,peakSaves=0;
 const sent=[];
 const r=await runSimplePoliticalWorldV2({checkpoint,inputs:prepared.inputs,maxModelCalls:10,actorConcurrency:10,allowEntityExpansion:true,
  onCheckpoint:async c=>{activeSaves++;peakSaves=Math.max(peakSaves,activeSaves);await new Promise(resolve=>setTimeout(resolve,1));activeSaves--;return {durable:c.modelCalls<2};},
  callModel:async(_s,h)=>{const key=JSON.parse(h[0].parts[0].text).polity;sent.push(key);return countryReply(key,keys);}
 });
 assert.equal(peakSaves,1);
 assert.equal(sent.length,1);
 assert.equal(r.modelCalls,2);
 assert.equal(r.pauseReason,"storage-unavailable");
 assert.equal(r.modelCallMetrics.length,1);
 assert.equal(r.coverage["political-actor"].length,1);
 assert.equal(r.currentTask,null);
});
test("PW-C1 cancellation drains the wave without penalizing targets or dispatching more work", {timeout:15000},async()=>{
 const {prepared}=tenActorFixture("pw-c1-abort");
 const controller=new AbortController(),started=[],gates=[];
 const r=await runPoliticalActorReview({prepared,maxModelCalls:20,signal:controller.signal,callModel:async(_s,h)=>{
  started.push(JSON.parse(h[0].parts[0].text).polity);
  await new Promise(resolve=>{gates.push(resolve);if(gates.length===10){controller.abort();for(const release of gates)release();}});
  throw new DOMException("Aborted","AbortError");
 }});
 assert.equal(started.length,10);
 assert.equal(r.report.pauseReason,"aborted");
 assert.equal(r.report.modelCalls,10);
 assert.equal(r.report.callMetrics.length,10);
 assert.deepEqual(r.checkpoint.attempts,{});
 assert.equal(r.checkpoint.currentTask,null);
});

test("PW-C1 an early provider failure stops unsent reservations and retains the original error", {timeout:15000},async()=>{
 const {prepared}=tenActorFixture("pw-c1-early-limit");
 const {createPoliticalWorldV2Checkpoint}=await import("../politicalWorldV2/checkpoint.js");
 const {runSimplePoliticalWorldV2}=await import("../politicalWorldV2/simpleRunner.js");
 const checkpoint=createPoliticalWorldV2Checkpoint({scenarioId:prepared.reviewId,scenarioDate:prepared.inputs.scenarioDate,inputFingerprint:prepared.sourceFingerprint,stagedWorld:prepared.inputs.world,totalModelCallCeiling:20,maxModelCalls:20});
 Object.assign(checkpoint,{actorReviewOnly:true,actorGenerationContract:"facts-v3",actorEvidencePolicy:"historical-comprehensive",allowEntityExpansion:true,historicalVerificationRequired:false});
 const sent=[];
 const r=await runSimplePoliticalWorldV2({checkpoint,inputs:prepared.inputs,maxModelCalls:20,actorConcurrency:10,allowEntityExpansion:true,
  onCheckpoint:async()=>{await new Promise(resolve=>setTimeout(resolve,2));return {durable:true};},
  callModel:async(_s,h)=>{sent.push(JSON.parse(h[0].parts[0].text).polity);throw Object.assign(new Error("provider limit"),{providerFailure:{kind:"rateLimited"}});}
 });
 assert.equal(sent.length,1);
 // A slot already durably reserved while the provider failure arrives remains
 // conservatively counted; it is not misrepresented as a provider response.
 assert.ok(r.modelCalls===1||r.modelCalls===2);
 assert.equal(r.modelCallMetrics.length,1);
 assert.equal(r.modelCallMetrics[0].outcome,"error");
 assert.equal(r.pauseReason,"provider-rate-limit");
 assert.equal(r.lastError,"provider limit");
 assert.deepEqual(r.attempts,{});
 assert.equal(r.currentTask,null);
});

test("PW-C2 queued provider sends recheck the checkpoint owner after a terminal sibling failure", {timeout:15000},async()=>{
 const {prepared}=tenActorFixture("pw-c2-wave-send-guard");
 const started=[],sent=[],gates=[];
 let releaseQueued;
 const waitForPause=new Promise(resolve=>{releaseQueued=resolve;});
 const result=await runPoliticalActorReview({prepared,maxModelCalls:20,
   onProgress:checkpoint=>{if(checkpoint.modelCallMetrics.some(r=>r.outcome==="error"))releaseQueued();},
   callModel:async(_s,h,o)=>{
     const key=JSON.parse(h[0].parts[0].text).polity;
     started.push(key);
     assert.equal(typeof o.politicalWorldBeforeProviderRequest,"function");
     await new Promise(resolve=>{gates.push(resolve);if(gates.length===10)for(const r of gates)r();});
     if(key==="A"){
       o.politicalWorldBeforeProviderRequest();sent.push(key);
       throw Object.assign(new Error("provider exhausted allowance"),{providerFailure:{kind:"spent"}});
     }
     await waitForPause;
     o.politicalWorldBeforeProviderRequest();sent.push(key);
     assert.fail("queued send escaped the paused wave");
   }
 });
 assert.equal(started.length,10);
 assert.deepEqual(sent,["A"]);
 assert.equal(result.report.modelCalls,10);
 assert.equal(result.report.pauseReason,"provider-quota");
 assert.equal(result.report.lastError,"provider exhausted allowance");
 assert.deepEqual(result.checkpoint.attempts,{});
 assert.equal(result.checkpoint.currentTask,null);
});

test("PW-C4 replenishes a completed request before an unrelated slow peer finishes, without exceeding concurrency", {timeout:15000},async()=>{
 const {prepared,keys}=tenActorFixture("pw-c4-continuous");
 const started=[],active=new Set(),counts=new Map();
 let peak=0,releaseSlow,slowDone=false,secondBeforeSlow=false;
 const slow=new Promise(resolve=>{releaseSlow=resolve;});
 const result=await runPoliticalActorReview({prepared,maxModelCalls:11,callModel:async(_s,h)=>{
   const q=JSON.parse(h[0].parts[0].text),key=q.polity;
   assert.ok(!active.has(key),"same actor already in flight");
   active.add(key);peak=Math.max(peak,active.size);
   const count=(counts.get(key)||0)+1;counts.set(key,count);started.push(key);
   try{
     if(key==="J"){await slow;slowDone=true;return countryReply(key,keys);}
     if(key==="A"&&count===1){const first=countryReply(key,keys);delete first.toolInput.entities.parties[0].foreignPolicy;return first;}
     if(key==="A"&&count===2){
       secondBeforeSlow=!slowDone;
       const target=q.requested.entities.targets[0];
       assert.equal(target.fields.includes("foreignPolicy"),true);
       releaseSlow();
       return response({entities:q.requested.entities.boundEntity?{foreignPolicy:["Honor treaty commitments"]}:{parties:[{id:target.id,foreignPolicy:["Honor treaty commitments"]}]}});
     }
     return countryReply(key,keys);
   }finally{active.delete(key);}
 }});
 assert.equal(secondBeforeSlow,true);
 assert.ok(peak<=10);
 assert.equal(started.length,11);
 assert.equal(counts.get("A"),2);
 assert.deepEqual([...result.report.ready].sort(),keys);
 assert.equal(result.report.modelCalls,11);
 assert.equal(result.checkpoint.currentTask,null);
});

test("PW-C4 at the call ceiling completed detached profiles are independently ready",async()=>{
 const {prepared,keys}=tenActorFixture("pw-c4-partial-ready");
 const r=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:async(_s,h)=>countryReply(JSON.parse(h[0].parts[0].text).polity,keys)});
 assert.equal(r.report.modelCalls,3);
 assert.equal(r.report.pauseReason,"total-model-call-budget");
 assert.deepEqual([...r.report.ready].sort(),keys.slice(0,3));
 assert.equal(r.checkpoint.coverage["governing-alignment"].length,3);
});

test("PW-E5 party-state competitive influence is pooled but independent bloc influence is not",async()=>{
 const source=details();source.scenario.id="pw-e5-party-metric";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const full=fullExperimentReply();
 Object.assign(full.government,{representation:"party_state",regime:"authoritarian"});
 for(const [i,p] of full.entities.parties.entries()){delete p.support;p.influence=i?60:80;}
 full.entities.blocs[0].influence=90;
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>response(full)});
 const draft=first.report.factDraftsByPolity.A;
 assert.deepEqual(draft.patch.parties.map(p=>p.seats),[60,40]);
 assert.ok(draft.patch.parties.every(p=>p.influence===undefined));
 assert.equal(draft.patch.powerBlocs[0].influence.percent,90);
 assert.ok(draft.rejected.some(r=>/competitive party influence exceeds/.test(r.error)));
 const result=await runPoliticalActorReview({prepared,maxModelCalls:2,callModel:async(s,h,o)=>{
   const p=JSON.parse(h[0].parts[0].text).requested.entities;
   assert.deepEqual(p.partyMetricRepair,{metric:"influence",recorded:0,maximum:100,remaining:100});
   assert.match(s,/party-state party influence/);
   assert.match(s,/independent bloc influence is not (?:a pooled allocation|pooled)/i);
   assert.equal(o.tool.schema.properties.entities.properties.parties.items.properties.seats,undefined);
   return response({entities:{parties:p.targets.filter(t=>t.collection==="parties").map(t=>({id:t.id,influence:t.name==="Civic Party"?80:20}))}});
 }});
 assert.deepEqual(result.report.ready,["A"],JSON.stringify(result.report.actors.map(x=>x.afterReview.needs)));
 assert.deepEqual(result.report.actors[0].after.parties.map(p=>p.influence.percent),[80,20]);
 assert.equal(result.report.actors[0].after.powerBlocs[0].influence.percent,90);
});

test("PW-E5 missing support and a one-seat chamber deficit allow coordinated generated seat corrections only with a reason",async()=>{
 const source=details();source.scenario.id="pw-e5-closed-seat-revision";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,applyFacts,inspect}=await import("./factCompiler.js");
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();full.entities.parties[1].seats=39;delete full.entities.parties[1].support;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const saved=first.factDraft.draft;
 const task=prepareFactActorTask(resume(saved)),req=buildRequest(task.input,task.draft,"combined"),p=req.plan.entities;
 assert.equal(p.allowNew,false);
 assert.equal(p.chamberRepair.chamber.unaccounted,1);
 assert.deepEqual(p.partyMetricRepair,{metric:"support",recorded:52,maximum:100,remaining:48});
 const second=p.targets.find(t=>t.name==="Rural Party");
 assert.deepEqual(second.revisionFields,["seats"]);
 assert.ok(req.tool.schema.properties.entities.required.includes("reconcileReason"));
 assert.ok(p.targets.find(t=>t.name==="Civic Party").revisionFields.includes("support"));
 const without=structuredClone(saved);without.calls++;
 applyFacts(task.input,without,{entities:{parties:[{id:second.id,seats:40,support:35}]}},req.groups,req.plan);
 assert.equal(without.patch.parties[1].seats,39);
 assert.ok(without.rejected.some(e=>/draft-generated numeric revision requires entities\.reconcileReason/.test(e.error)));
 assert.equal(without.patch.parties[1].support.percent,35);
 assert.equal(inspect(task.input,without).actorReady,false);
 const fixed=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:{parties:[{id:second.id,seats:40,support:35}],reconcileReason:"Correct the earlier provisional seat estimate."}})});
 assert.equal(fixed.factDraft.complete,true);
 assert.equal(fixed.factDraft.draft.patch.parties[1].seats,40);
 assert.equal(fixed.factDraft.draft.patch.parties[1].support.percent,35);
 assert.equal(fixed.factDraft.draft.revisions[0].changes[0].before,39);
});

test("PW-E6 recovers a complete misplaced root envelope without accepting overlapping, unknown or ambiguous siblings",async()=>{
 const source=details();source.scenario.id="pw-e6-parent-envelope";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const run=(reply,d=null)=>executeFactActorTask({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(reply)});
 const full=fullExperimentReply(),ordered={entities:full.entities,government:full.government,national:full.national,behavior:full.behavior};
 const encoded=JSON.stringify(ordered).slice('{"entities":'.length);
 const control=await run(full),recovered=await run({entities:encoded});
 assert.equal(control.factDraft.complete,true);
 assert.equal(recovered.factDraft.complete,true);
 assert.deepEqual(recovered.factDraft.draft.patch,control.factDraft.draft.patch);
 assert.match(recovered.factDraft.draft.records[0].transportNormalization,/serialized-parent-envelope/);
 for(const wire of [
   {entities:encoded,government:full.government},
   {entities:encoded.slice(0,-1)+',"referenceDates":["2025-01-01"]}'},
   {entities:encoded.slice(0,-1)+',"government":{}}'},
   {entities:encoded+" trailing"},
   {entities:encoded.replace('"parties":','"parties":[],"parties":')},
   {entities:encoded.replace('"parties":','"parties":BROKEN,')}
 ]){
   const bad=await run(wire);
   assert.equal(bad.factDraft.complete,false);
   assert.equal(bad.factDraft.draft.patch.parties,undefined);
   assert.equal(bad.factDraft.draft.preferJsonSchema,true);
   assert.deepEqual(bad.factDraft.draft.records[0].transportMalformedContainers,["entities"]);
 }
});

test("PW-E6 invalid nested serialized containers select sticky compatible recovery, without repairing malformed facts",async()=>{
 const source=details();source.scenario.id="pw-e6-malformed-transport";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const full=fullExperimentReply();
 const wire={...full,entities:JSON.stringify(full.entities).replace('"position":35','"position":35:0')};
 const first=await executeFactActorTask({inputs:prepared.inputs,checkpoint:base,polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(wire)});
 const saved=first.factDraft.draft;
 assert.equal(saved.patch.parties,undefined);
 assert.ok(saved.patch.government.headOfGovernment);
 assert.ok(saved.patch.goals?.length);
 assert.equal(saved.preferJsonSchema,true);
 assert.deepEqual(saved.records[0].transportMalformedContainers,["entities"]);
 const second=await executeFactActorTask({inputs:prepared.inputs,checkpoint:{...base,factDraftsByPolity:{A:saved}},polityKey:"A",allowEntityExpansion:true,callModel:async(_s,_h,o)=>{
   assert.equal(o.politicalFactPreferJsonSchema,true);
   return response({});
 }});
 assert.equal(second.factDraft.draft.preferJsonSchema,true);
 assert.equal(second.factDraft.draft.patch.parties,undefined);
 assert.deepEqual(second.factDraft.draft.patch,saved.patch);
});

test("PW-E6 a balanced fresh roster can acquire genuinely missing governing parties without reopening unrelated discovery",async()=>{
 const source=details();source.scenario.id="pw-e6-governing-roster";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();
 full.government.coalition=["Civic Party","Missing Coalition Partner"];
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const saved=first.factDraft.draft;
 assert.equal(first.factDraft.complete,false);
 assert.deepEqual(saved.pendingRefs.coalitionPartyIds,["Civic Party","Missing Coalition Partner"]);
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect,applyFacts}=await import("./factCompiler.js");
 const task=prepareFactActorTask(resume(saved)),req=buildRequest(task.input,task.draft,"combined"),p=req.plan.entities;
 assert.equal(p.allowNew,true);
 assert.deepEqual(p.newCollections,["parties"]);
 assert.deepEqual(p.referenceRepair.missingNames,["Missing Coalition Partner"]);
 assert.deepEqual(p.newEntityFields,{publicContext:["description","priorities","foreignPolicy"],represented:["issues"],governing:["ideology"],partyMetric:"support",partySeats:true});
 assert.match(req.system,/native completeness for NEW records/);
 assert.deepEqual(req.plan.government.fields,["coalition"]);
 assert.equal(p.chamberRepair.chamber.unaccounted,0);
 assert.equal(p.partyMetricRepair.remaining,13);
 assert.ok(p.targets.every(t=>t.revisionFields.includes("support")&&t.revisionFields.includes("seats")));
 assert.ok(JSON.parse(req.user).currentState.entities.parties.every(e=>e.id));
 const extra={...full.entities.parties[1],name:"Unrelated party",role:"opposition",seats:0,support:0};
 const bad=structuredClone(saved);bad.calls++;
 applyFacts(task.input,bad,{entities:{parties:[extra]}},req.groups,req.plan);
 assert.equal(bad.patch.parties.length,2);
 assert.ok(bad.rejected.some(x=>x.error==="New entity is outside unresolved governing reference scope"));
 const corrected=await executeFactActorTask({...resume(saved),callModel:async()=>response({government:{coalition:["party-civic-party","party-rural-party"]}})});
 assert.equal(corrected.factDraft.complete,true);
 assert.deepEqual(corrected.factDraft.draft.patch.parties,saved.patch.parties);
 const partner={...full.entities.parties[1],name:"Distinct Partner",aliases:["Missing Coalition Partner"],role:"coalition",seats:5,support:4};
 const invalidIds=structuredClone(saved);invalidIds.calls++;
 applyFacts(task.input,invalidIds,{entities:{parties:[
   {...partner,id:"party-nonexistent"},
   {id:"party-civic-party",name:"Rural Party",seats:55}
 ],reconcileReason:"Conflicting identity test."}},req.groups,req.plan);
 assert.deepEqual(invalidIds.patch,saved.patch);
 assert.ok(invalidIds.rejected.some(x=>x.error==="Unknown or missing repair entity ID"));
 assert.ok(invalidIds.rejected.some(x=>x.error==="Conflicting repair entity identity"));
 const without=structuredClone(saved);without.calls++;
 applyFacts(task.input,without,{entities:{parties:[partner,{name:"Civic Party",seats:55}]}},req.groups,req.plan);
 assert.equal(without.patch.parties[0].seats,60);
 assert.equal(inspect(task.input,without).actorReady,false);
 const resolved=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:{parties:[partner,{id:"party-civic-party",seats:55}],reconcileReason:"Allocate five seats to the genuinely missing coalition partner."}})});
 assert.equal(resolved.factDraft.complete,true,JSON.stringify(resolved.factDraft.draft.rejected.slice(-8)));
 assert.deepEqual(resolved.factDraft.draft.pendingRefs,{});
 assert.deepEqual(resolved.factDraft.draft.patch.parties.map(e=>e.seats),[55,40,5]);
 assert.deepEqual(resolved.factDraft.draft.patch.government.coalitionPartyIds,["party-civic-party","party-distinct-partner"]);
 const sparse={...partner};delete sparse.priorities;delete sparse.issues;
 const partial=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:{parties:[sparse,{id:"party-civic-party",seats:55}],reconcileReason:"Allocate five seats to the actual coalition partner."}})});
 assert.equal(partial.factDraft.complete,false);
 assert.equal(partial.factDraft.draft.patch.parties.length,3);
 assert.deepEqual(partial.factDraft.draft.patch.parties.map(e=>e.seats),[55,40,5]);
 const pending=prepareFactActorTask(resume(partial.factDraft.draft));
 assert.ok(inspect(pending.input,pending.draft).needs.includes("entity_public_context"));
 assert.ok(inspect(pending.input,pending.draft).needs.includes("entity_response_profiles"));
});

test("PW-E6 pure numeric projection keeps exact ledger and scenario authority while omitting unrelated political prose",async()=>{
 const source=details();source.scenario.id="pw-e6-projection";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const full=fullExperimentReply();full.entities.parties[1].seats=41;
 const first=await executeFactActorTask({inputs:prepared.inputs,checkpoint:base,polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(full)});
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect,projectPoliticalRequestState}=await import("./factCompiler.js");
 const task=prepareFactActorTask({inputs:prepared.inputs,checkpoint:{...base,factDraftsByPolity:{A:first.factDraft.draft}},polityKey:"A",allowEntityExpansion:true});
 const req=buildRequest(task.input,task.draft,"combined"),q=JSON.parse(req.user);
 const actor=inspect(task.input,task.draft).actor;
 const previous=projectPoliticalRequestState(actor,req.plan);
 assert.equal(q.scenario,task.input.scenarioContext);
 assert.equal(q.currentState.government.capacity,100);
 assert.equal(q.currentState.government.system,"parliamentary_republic");
 assert.deepEqual(q.currentState.entities.parties.map(e=>e.support),[52,35]);
 assert.equal(q.currentState.entities.parties[0].ideology,undefined);
 assert.equal(q.currentState.entities.blocs.length,0);
 assert.equal(q.currentState.national,undefined);
 assert.ok(JSON.stringify(q.currentState).length<JSON.stringify(previous).length);
});

test("PW-E7 repairs only complete serialized object boundaries without reconstructing missing facts",async()=>{
 const source=details();source.scenario.id="pw-e7-object-boundaries";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const run=reply=>executeFactActorTask({inputs:prepared.inputs,checkpoint:base,polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(reply)});
 const full=fullExperimentReply();
 const encoded=JSON.stringify({entities:full.entities,government:full.government,national:full.national}).slice('{"entities":'.length);
 const control=await run(full);
 assert.equal(control.factDraft.complete,true);
 for(const [wire,tag] of [
   [{behavior:full.behavior,entities:encoded.slice(0,-1)},"serialized-parent-envelope-missing-outer-brace"],
   [{...full,entities:JSON.stringify(full.entities)+"]"},"serialized-object-surplus-bracket"]
 ]){
   const fixed=await run(wire);
   assert.equal(fixed.factDraft.complete,true);
   assert.deepEqual(fixed.factDraft.draft.patch,control.factDraft.draft.patch);
   assert.deepEqual(fixed.factDraft.draft.pendingRefs,control.factDraft.draft.pendingRefs);
   assert.ok(fixed.factDraft.draft.records[0].transportNormalization.includes(tag));
 }
 for(const wire of [
   {behavior:full.behavior,entities:encoded.slice(0,-2)},
   {behavior:full.behavior,government:full.government,entities:encoded.slice(0,-1)},
   {behavior:full.behavior,entities:encoded.slice(0,-1)+',"unexpected":1}'},
   {...full,entities:JSON.stringify(full.entities)+"]]"},
   {...full,entities:JSON.stringify(full.entities).replace('"parties":','"parties":[],"parties":')+"]"},
   {...full,entities:JSON.stringify(full.entities).replace('"parties":','"parties":BROKEN,')+"]"}
 ]){
   const bad=await run(wire);
   assert.equal(bad.factDraft.complete,false);
   assert.equal(bad.factDraft.draft.patch.parties,undefined);
   assert.equal(bad.factDraft.draft.preferJsonSchema,true);
 }
});

test("PW-E7 exact requested root accounting and canonical integer strings route losslessly, ambiguous and noninteger inputs fail closed",async()=>{
 const source=details();source.scenario.id="pw-e7-root-accounting";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const run=reply=>executeFactActorTask({inputs:prepared.inputs,checkpoint:base,polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(reply)});
 const full=fullExperimentReply();
 full.entities.parties[1].seats=31;
 full.entities.vacancies=9;full.entities.independentSeats=0;
 const control=await run(full);
 assert.equal(control.factDraft.complete,true);
 const wire=structuredClone(full);delete wire.entities.vacancies;wire.vacancies="9";
 wire.entities.parties[0].seats="60";
 const fixed=await run(wire);
 assert.equal(fixed.factDraft.complete,true);
 assert.deepEqual(fixed.factDraft.draft.patch,control.factDraft.draft.patch);
 assert.match(fixed.factDraft.draft.records[0].transportNormalization,/entities\.vacancies:integer-string/);
 assert.match(fixed.factDraft.draft.records[0].transportNormalization,/root-accounting-fields/);
 for(const v of ["09","9.0","+9","9e0"," 9","9007199254740992","10000001","-1",false]){
   const bad=await run({...wire,vacancies:v});
   assert.equal(bad.factDraft.complete,false,String(v));
   assert.equal(bad.factDraft.draft.patch.government.legislatureVacancies,undefined,String(v));
 }
 for(const conflict of [{...wire,entities:{...wire.entities,vacancies:0}},{...wire,accounting:{independentSeats:0}}]){
   const bad=await run(conflict);
   assert.equal(bad.factDraft.complete,false);
   assert.equal(bad.factDraft.draft.patch.parties,undefined);
 }
 const shares=structuredClone(full);shares.entities.parties[0].support="52";
 const untyped=await run(shares);
 assert.equal(untyped.factDraft.complete,false);
 assert.equal(untyped.factDraft.draft.patch.parties[0].support,undefined);
});

test("PW-E8 joins only a single premature synthetic root brace across complete requested sibling groups",async()=>{
 const source=details();source.scenario.id="pw-e8-premature-root";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const run=reply=>executeFactActorTask({inputs:prepared.inputs,checkpoint:base,polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(reply)});
 const full=fullExperimentReply();
 const prefix=JSON.stringify({entities:full.entities,government:full.government}).slice('{"entities":'.length);
 const suffix=JSON.stringify({national:full.national,behavior:full.behavior}).slice(1);
 const control=await run(full),fixed=await run({entities:prefix+","+suffix});
 assert.equal(control.factDraft.complete,true);
 assert.equal(fixed.factDraft.complete,true);
 assert.deepEqual(fixed.factDraft.draft.patch,control.factDraft.draft.patch);
 assert.deepEqual(fixed.factDraft.draft.pendingRefs,control.factDraft.draft.pendingRefs);
 assert.match(fixed.factDraft.draft.records[0].transportNormalization,/serialized-parent-envelope-premature-root-brace/);
 for(const wire of [
   {entities:prefix+"},"+suffix},
   {entities:prefix+","+suffix.slice(0,-1)},
   {entities:prefix+","+suffix+",{}"},
   {entities:prefix+","+suffix,government:full.government},
   {entities:prefix+',"government":{},"national":'+JSON.stringify(full.national)+'}'},
   {entities:prefix+',"unknown":{},"national":'+JSON.stringify(full.national)+'}'},
   {entities:prefix.replace('"parties":','"parties":[], "parties":')+","+suffix},
   {entities:prefix.replace('"parties":','"parties":BROKEN,')+","+suffix},
   {entities:JSON.stringify({entities:full.entities}).slice('{"entities":'.length)+","+suffix}
 ]){
   const bad=await run(wire);
   assert.equal(bad.factDraft.complete,false);
   assert.equal(bad.factDraft.draft.patch.parties,undefined);
   assert.equal(bad.factDraft.draft.preferJsonSchema,true);
 }
});

test("PW-E9 coupled open roster repair resolves the foundation first and still requires all deferred context",async()=>{
 const source=details();source.scenario.id="pw-e9-foundation";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();
 full.entities.parties[1].seats=20;full.entities.parties[1].support=15;
 full.government.coalition=["Civic Party","New Coalition Party"];
 for(const row of full.entities.parties){delete row.issues;delete row.foreignPolicy;}
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const saved=first.factDraft.draft;
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect}=await import("./factCompiler.js");
 const task=prepareFactActorTask(resume(saved)),req=buildRequest(task.input,task.draft,"combined"),p=req.plan.entities;
 assert.equal(p.foundationRepair,true);
 assert.equal(p.allowNew,true);
 assert.equal(p.coverageRepair.chamber.unaccounted,20);
 assert.equal(p.coverageRepair.additionalNamedSupportRequired,8);
 assert.deepEqual(p.partyMetricRepair,{metric:"support",recorded:67,maximum:100,remaining:33});
 assert.deepEqual(req.groups,["government","entities"]);
 assert.ok(p.targets.every(t=>t.fields.every(f=>["seats","support","influence"].includes(f))&&!t.issueKeys));
 assert.ok(p.targets.every(t=>t.revisionFields.includes("seats")));
 assert.equal(p.newEntityFields,undefined);
 const props=req.tool.schema.properties.entities.properties.parties.items.properties;
 for(const f of ["issues","description","priorities","foreignPolicy","ideology"])assert.equal(props[f],undefined);
 assert.ok(props.name&&props.role&&props.seats&&props.support);
 const request=JSON.parse(req.user);
 assert.ok(request.currentState.entities.parties.every(e=>e.id));
 assert.equal(request.currentState.entities.blocs.length,1,"Do not hide existing coalition/bloc identities");
 assert.equal(request.scenario,task.input.scenarioContext);
 assert.ok(!request.missing.needs.includes("entity_public_context"));
 // Cheap prose-only gaps can still ride an open ledger correction; the
 // expensive issue profiles are what warrant preemptive decomposition.
 const cheap=structuredClone(full);
 for(const row of cheap.entities.parties)row.issues=[{issue:"economic_intervention",position:35,sensitivity:60,strainResponse:-20}];
 const cheapFirst=await executeFactActorTask({...resume(null),callModel:async()=>response(cheap)});
 const cheapTask=prepareFactActorTask(resume(cheapFirst.factDraft.draft));
 const cheapReq=buildRequest(cheapTask.input,cheapTask.draft,"combined");
 assert.equal(cheapReq.plan.entities.foundationRepair,undefined);
 assert.ok(cheapReq.plan.entities.newEntityFields);
 assert.ok(cheapReq.plan.entities.targets.some(t=>t.fields.includes("foreignPolicy")));
 const repaired=await executeFactActorTask({...resume(saved),callModel:async()=>response({
   entities:{parties:[{name:"New Coalition Party",role:"coalition",seats:20,support:10,description:"Unrequested context"}],reconcileReason:"No established allocations revised."}
 })});
 const after=repaired.factDraft.draft;
 assert.equal(repaired.factDraft.complete,false);
 assert.equal(after.patch.parties.length,3);
 assert.deepEqual(after.patch.parties.map(e=>e.seats),[60,20,20]);
 assert.deepEqual(after.patch.parties.map(e=>e.support.percent),[52,15,10]);
 assert.deepEqual(after.pendingRefs,{});
 assert.equal(after.patch.parties[2].publicDescription,undefined);
 assert.deepEqual(after.patch.goals,saved.patch.goals);
 assert.deepEqual(after.patch.traits,saved.patch.traits);
 const next=prepareFactActorTask(resume(after)),nextState=inspect(next.input,next.draft),nextReq=buildRequest(next.input,next.draft,"combined");
 assert.equal(nextState.chamber.recorded,100);
 assert.equal(nextState.representation.complete,true);
 assert.ok(nextState.needs.includes("entity_public_context"));
 assert.ok(nextState.needs.includes("entity_response_profiles"));
 assert.equal(nextReq.plan.entities.allowNew,false);
 assert.equal(nextReq.plan.entities.foundationRepair,undefined);
 assert.ok(nextReq.plan.entities.targets.every(t=>!t.fields.some(f=>["seats","support","influence"].includes(f))));
 const final=await executeFactActorTask({...resume(after),callModel:async()=>response({entities:{parties:nextReq.plan.entities.targets.map(t=>{
   const row={id:t.id};
   for(const f of t.fields){
     if(f==="description")row[f]="A distinct constituency with an independent political program.";
     else if(f==="priorities")row[f]=["Preserve affordable public services"];
     else if(f==="foreignPolicy")row[f]=["Honor existing treaties"];
     else if(f==="ideology")row[f]="Regional constitutional reform";
     else if(f==="issues")row[f]=[{issue:t.issueKeys[0],position:25,sensitivity:60,strainResponse:-10}];
     else assert.fail("Unexpected missing context "+f);
   }
   return row;
 })}})});
 assert.equal(final.factDraft.complete,true,JSON.stringify(final.factDraft.draft.rejected.slice(-6)));
 assert.deepEqual(final.factDraft.draft.patch.parties.map(e=>e.seats),[60,20,20]);
});

test("PW-E9 provider output exhaustion reaches the durable fact planner and narrows a subsequent request without changing depth",async()=>{
 const source=details();source.scenario.id="pw-e9-output";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 let firstDraft,exhaustedDraft,calls=0;
 const r=await runPoliticalActorReview({prepared,maxModelCalls:3,onProgress:current=>{
   const d=current.factDraftsByPolity?.A;
   if(d?.calls===1)firstDraft=structuredClone(d);
   if(d?.calls===2)exhaustedDraft=structuredClone(d);
 },callModel:async(_s,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text);calls++;
   assert.equal(q.depth,"full");assert.equal(o.maxTokens,16384);
   if(calls===1){
     const full=fullExperimentReply();
     for(const row of full.entities.parties){delete row.issues;delete row.foreignPolicy;}
     delete full.national.goals;
     return response(full);
   }
   if(calls===2){
     assert.ok(q.requested.entities.targets.length>1);
     assert.ok(q.requested.national);
     o.__metricsSink.stoppedAtOutputLimit=true;
     return {rawText:'{"entities": ',toolInput:null};
   }
   assert.deepEqual(Object.keys(q.requested),["entities"]);
   assert.equal(q.requested.entities.targets.length,1);
   assert.equal(o.politicalFactPreferJsonSchema,true);
   const t=q.requested.entities.targets[0];
   assert.ok(q.requested.entities.boundEntity);
   return response({entities:{foreignPolicy:["Honor existing treaties"],issues:[{issue:t.issueKeys[0],position:25,sensitivity:60,strainResponse:-10}]}});
 }});
 assert.equal(calls,3);
 assert.equal(r.report.modelCalls,3);
 assert.deepEqual(r.report.ready,[]);
 assert.equal(exhaustedDraft.records[0].outputExhausted,true);
 assert.equal(exhaustedDraft.preferJsonSchema,true);
 assert.equal(exhaustedDraft.entityRepairLimit,1);
 assert.deepEqual(exhaustedDraft.patch,firstDraft.patch);
 assert.equal(r.report.callMetrics[1].stoppedAtOutputLimit,true);
 assert.equal(r.report.factDraftsByPolity.A.records[0].outputExhausted,undefined);
 assert.equal(r.report.factDraftsByPolity.A.preferJsonSchema,true);
});

test("PW-E9 shared budget protects a less-served in-flight repair and still replenishes ordinary workers", {timeout:15000},async()=>{
 const {prepared,keys}=tenActorFixture("pw-e9-fair-budget");
 const counts=new Map();
 let releaseSlow,markSlowStarted,slowReturned=false,observedHold=false,scheduled=false,fastFourthBeforeSlow=false;
 const slow=new Promise(resolve=>{releaseSlow=resolve;});
 const slowStarted=new Promise(resolve=>{markSlowStarted=resolve;});
 const r=await runPoliticalActorReview({prepared,maxModelCalls:14,onProgress:current=>{
   if(current.factDraftsByPolity?.B?.calls===3&&!scheduled){
     scheduled=true;
     // Allow the runner to refill all legal slots before releasing A.
     setTimeout(()=>{
       observedHold=(counts.get("B")===3&&!slowReturned);
       releaseSlow();
     },40);
   }
 },callModel:async(_s,h)=>{
   const q=JSON.parse(h[0].parts[0].text),key=q.polity,count=(counts.get(key)||0)+1;counts.set(key,count);
   if(key!=="A"&&key!=="B")return countryReply(key,keys);
   if(count===1){
     const full=countryReply(key,keys);
     delete full.toolInput.entities.parties[0].priorities;
     delete full.toolInput.entities.parties[0].foreignPolicy;
     if(key==="B")delete full.toolInput.entities.parties[0].description;
     return full;
   }
   assert.equal(q.requested.entities.boundEntity,true);
   if(key==="A"){
     if(count===2){markSlowStarted();await slow;slowReturned=true;return response({entities:{priorities:["Preserve public services"]}});}
     assert.equal(count,3);
     return response({entities:{foreignPolicy:["Honor treaties"]}});
   }
   if(count===2){await slowStarted;return response({entities:{description:"A distinct political constituency."}});}
   if(count===3)return response({entities:{priorities:["Protect public services"]}});
   fastFourthBeforeSlow=!slowReturned;
   return response({entities:{foreignPolicy:["Honor treaties"]}});
 }});
 assert.equal(observedHold,true);
 assert.equal(fastFourthBeforeSlow,false);
 assert.equal(counts.get("A"),3);
 assert.equal(counts.get("B"),3);
 assert.equal(r.report.modelCalls,14);
 assert.equal(r.report.callMetrics.length,14);
 assert.deepEqual([...r.report.ready].sort(),keys.filter(k=>k!=="B"));
 assert.equal(r.report.pauseReason,"total-model-call-budget");
 assert.equal(r.checkpoint.currentTask,null);
});

test("PW-C5 exhausted saved benchmark grants exactly 32 calls on explicit matching continuation, preserving accepted profiles and metrics",async()=>{
 const {source,keys,prepared}=tenActorFixture("pw-c5-continue");
 const original=structuredClone(source);
 const first=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:async(_s,h)=>countryReply(JSON.parse(h[0].parts[0].text).polity,keys)});
 assert.equal(first.report.modelCalls,3);
 assert.equal(first.report.totalModelCallCeiling,3);
 assert.deepEqual(first.report.ready,keys.slice(0,3));
 assert.deepEqual(first.report.ceilingGrants,[]);
 const {openPoliticalActorReview}=await import("../politicalWorldV2/actorReview.js");
 const opened=await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId});
 assert.deepEqual(opened.report,first.report);
 const continuation={modelCalls:3,totalModelCallCeiling:3};
 const opts={prepared,expectedReviewId:prepared.reviewId,continuation};
 const noCall=async()=>{assert.fail("Unexpected provider call");};
 await assert.rejects(runPoliticalActorReview({...opts,maxModelCalls:32,callModel:noCall}),/Invalid actor review continuation/);
 await assert.rejects(runPoliticalActorReview({...opts,expectedReviewId:null,callModel:noCall}),/Invalid actor review continuation/);
 const unchanged=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:noCall});
 assert.equal(unchanged.report.modelCalls,3);
 assert.deepEqual(unchanged.report.ceilingGrants,[]);
 const resumed=[];
 const second=await runPoliticalActorReview({...opts,callModel:async(_s,h)=>{
   const key=JSON.parse(h[0].parts[0].text).polity;resumed.push(key);
   const durable=await loadPoliticalWorldV2Checkpoint(prepared.reviewId);
   assert.equal(durable.totalModelCallCeiling,35);
   assert.equal(durable.ceilingGrants.length,1);
   return countryReply(key,keys);
 }});
 assert.deepEqual(resumed.sort(),keys.slice(3));
 assert.deepEqual(second.report.ready,keys);
 assert.equal(second.report.modelCalls,10);
 assert.equal(second.report.totalModelCallCeiling,35);
 assert.deepEqual(second.report.ceilingGrants.map(({from,to,amount})=>({from,to,amount})),[{from:3,to:35,amount:32}]);
 assert.deepEqual(second.report.callMetrics.slice(0,3),first.report.callMetrics);
 for(const key of first.report.ready)assert.deepEqual(second.checkpoint.stagedWorld.politicalActors.byPolity[key],first.checkpoint.stagedWorld.politicalActors.byPolity[key]);
 await assert.rejects(runPoliticalActorReview({...opts,callModel:noCall}),/Saved actor review changed/);
 const done=await runPoliticalActorReview({...opts,continuation:{modelCalls:10,totalModelCallCeiling:35},callModel:noCall});
 assert.deepEqual(done.report,second.report);
 assert.deepEqual(source,original);
});

test("PW-C5 interrupted continuation reuses the unspent grant and preserves retained facts",async()=>{
 const {keys,prepared}=tenActorFixture("pw-c5-interrupted");
 const first=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>{
   const p=countryReply("A",keys);delete p.toolInput.entities.parties[0].foreignPolicy;return p;
 }});
 assert.equal(first.report.modelCalls,1);
 assert.ok(first.report.factDraftsByPolity.A);
 const controller=new AbortController();
 const second=await runPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId,continuation:{modelCalls:1,totalModelCallCeiling:1},signal:controller.signal,onProgress:c=>{
   if(c.totalModelCallCeiling===33)controller.abort();
 },callModel:async()=>assert.fail("Abort before reservation should not send")});
 assert.equal(second.report.modelCalls,1);
 assert.equal(second.report.totalModelCallCeiling,33);
 assert.deepEqual(second.report.factDraftsByPolity,first.report.factDraftsByPolity);
 assert.equal(second.report.ceilingGrants.length,1);
 const controller2=new AbortController();
 const third=await runPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId,continuation:{modelCalls:1,totalModelCallCeiling:33},signal:controller2.signal,onProgress:c=>{if(c.totalModelCallCeiling===33)controller2.abort();},callModel:async()=>assert.fail("Abort before reservation should not send")});
 assert.equal(third.report.modelCalls,1);
 assert.equal(third.report.totalModelCallCeiling,33);
 assert.deepEqual(third.report.ceilingGrants,second.report.ceilingGrants);
 assert.deepEqual(third.report.factDraftsByPolity,first.report.factDraftsByPolity);
});

test("PW-E10 opens a named electoral reference repair before a missing numeric ledger can close, without filling unknown seats",async()=>{
 const source=details();source.scenario.id="pw-e10-reference-before-ledger";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();
 full.government.coalition=["Missing Coalition Partner"];
 full.entities.parties[1].seats=20;delete full.entities.parties[1].support;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect,applyFacts}=await import("./factCompiler.js");
 const saved=first.factDraft.draft;
 const t=prepareFactActorTask(resume(saved)),req=buildRequest(t.input,t.draft,"combined"),p=req.plan.entities;
 assert.equal(p.allowNew,true);
 assert.deepEqual(p.referenceRepair,{missingNames:["Missing Coalition Partner"],beforeLedgerClosure:true});
 assert.equal(p.chamberRepair.chamber.unaccounted,20);
 assert.ok(req.plan.government.fields.includes("coalition"));
 assert.ok(req.tool.schema.properties.entities.properties.parties.items.properties.name);
 const bad=structuredClone(saved);bad.calls++;
 applyFacts(t.input,bad,{entities:{vacancies:20,reconcileReason:"Temporary placeholder for omitted parties."}},req.groups,req.plan);
 assert.equal(bad.patch.government.legislatureVacancies,0);
 assert.ok(bad.rejected.some(e=>e.error==="Resolve named governing parties before increasing vacancy or independent accounting"));
 const partner={...full.entities.parties[0],name:"Missing Coalition Partner",aliases:["MCP"],role:"coalition",seats:20,support:10};
 const repaired=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:{parties:[partner,{id:"party-rural-party",support:25}],reconcileReason:"Allocate the missing coalition seats and estimate rural party support."}})});
 const next=prepareFactActorTask(resume(repaired.factDraft.draft)),state=inspect(next.input,next.draft);
 assert.equal(state.chamber.recorded,100);
 assert.deepEqual(next.draft.pendingRefs,{});
 assert.equal(next.draft.patch.government.legislatureVacancies,0);
 assert.equal(next.draft.patch.parties.length,3);
 assert.equal(repaired.factDraft.complete,true,JSON.stringify(next.draft.rejected.slice(-8)));
});

test("PW-E10 explicitly corrects an overlapping generated aggregate, preserves constituent facts, and rejects unsafe corrections",async()=>{
 const source=details();source.scenario.id="pw-e10-overlap";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();
 full.entities.parties.push({name:"Civic-Rural electoral alliance",role:"opposition",seats:100,support:87,description:"An aggregate description of the same two parties."});
 const initial=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const saved=initial.factDraft.draft;
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect,applyFacts}=await import("./factCompiler.js");
 const t=prepareFactActorTask(resume(saved)),req=buildRequest(t.input,t.draft,"combined"),p=req.plan.entities;
 assert.ok(p.overlapRepair.aggregateIds.includes("party-civic-rural-electoral-alliance"));
 assert.ok(!p.overlapRepair.aggregateIds.includes("party-civic-party"));
 assert.ok(req.tool.schema.properties.entities.properties.overlapCorrection);
 const correction={aggregateId:"party-civic-rural-electoral-alliance",constituentIds:["party-civic-party","party-rural-party"],reason:"Non-additive aggregate of the two already listed party records."};
 for(const bad of [{...correction,aggregateId:"party-civic-party"},{...correction,constituentIds:["party-rural-party"]},{...correction,constituentIds:["party-rural-party","party-rural-party"]},{...correction,constituentIds:["party-rural-party","party-unknown"]},{...correction,constituentIds:["party-rural-party",correction.aggregateId]}]){
   const d=structuredClone(saved);d.calls++;
   applyFacts(t.input,d,{entities:{overlapCorrection:bad}},req.groups,req.plan);
   assert.deepEqual(d.patch,saved.patch);
   assert.equal(d.overlapCorrections,undefined);
   assert.ok(d.rejected.some(e=>e.path==="entities.overlapCorrection"));
 }
 const protectedDraft=structuredClone(saved);protectedDraft.calls++;
 protectedDraft.pendingRefs.coalitionPartyIds=["Civic-Rural electoral alliance"];
 applyFacts(t.input,protectedDraft,{entities:{overlapCorrection:correction}},req.groups,req.plan);
 assert.equal(protectedDraft.patch.parties.length,3);
 assert.equal(protectedDraft.overlapCorrections,undefined);
 const authored=structuredClone(saved);authored.calls++;
 const authoredInput={...t.input,baseline:{parties:[structuredClone(saved.patch.parties[2])]}};
 applyFacts(authoredInput,authored,{entities:{overlapCorrection:correction}},req.groups,req.plan);
 assert.deepEqual(authored.patch,saved.patch);
 assert.equal(authored.overlapCorrections,undefined);
 const resolved=await executeFactActorTask({...resume(saved),callModel:async()=>response({entities:{overlapCorrection:correction,
   parties:[{id:"party-civic-party",seats:60,support:52},{id:"party-rural-party",seats:40,support:35}],vacancies:0,independentSeats:0,reconcileReason:"Only genuine parties participate in the ledger."}})});
 const d=resolved.factDraft.draft;
 assert.equal(resolved.factDraft.complete,true,JSON.stringify(d.rejected.slice(-10)));
 assert.equal(d.patch.parties.length,2);
 assert.equal(d.overlapCorrections.length,1);
 assert.deepEqual(d.overlapCorrections[0].discardedEntity,saved.patch.parties[2]);
 assert.deepEqual(d.patch.parties.map(e=>e.seats),[60,40]);
 assert.deepEqual(d.patch.parties.map(e=>e.support.percent),[52,35]);
 assert.deepEqual(d.patch.parties.map(e=>e.politicalResponse),saved.patch.parties.slice(0,2).map(e=>e.politicalResponse));
 assert.deepEqual(d.patch.powerBlocs,saved.patch.powerBlocs);
 assert.deepEqual(d.patch.government.rulingPartyIds,saved.patch.government.rulingPartyIds);
 assert.equal(inspect(t.input,d).chamber.recorded,100);
 const restored=prepareFactActorTask(resume(d));
 assert.deepEqual(restored.draft.overlapCorrections,d.overlapCorrections);
 const invalid=structuredClone(d);invalid.overlapCorrections[0].constituentIds=["party-rural-party"];
 assert.throws(()=>prepareFactActorTask(resume(invalid)),/Invalid saved generated overlap corrections/);
 const reopen=structuredClone(d);reopen.calls++;reopen.accepted=[];
 applyFacts(t.input,reopen,{entities:{parties:[{name:"Civic-Rural electoral alliance",seats:0,support:0}]}},["entities"],{entities:{allowNew:true,targets:[],accounting:[]}});
 assert.equal(reopen.patch.parties.length,2);
 assert.ok(reopen.rejected.some(e=>e.error==="Previously corrected overlapping party cannot be reintroduced"));
});

test("PW-E14 open chamber with unresolved references keeps discovery named and requests the missing complete profile",async()=>{
 const source=details();source.scenario.id="pw-e11-open";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();full.entities.parties[1].seats=20;full.government.coalition=["Missing Coalition Partner"];
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect}=await import("./factCompiler.js");
 const t=prepareFactActorTask(resume(first.factDraft.draft)),req=buildRequest(t.input,t.draft,"combined"),p=req.plan.entities,q=JSON.parse(req.user).requested.entities;
 assert.equal(p.foundationRepair,undefined);assert.equal(q.foundationRepair,undefined);
 assert.deepEqual(p.referenceRepair,{missingNames:["Missing Coalition Partner"],beforeLedgerClosure:true});
 assert.deepEqual(q.referenceRepair,p.referenceRepair);
 assert.equal(p.chamberRepair.chamber.unaccounted,20);
 assert.deepEqual(q.targets,[]);assert.deepEqual(q.optionalRevisions.seats,p.targets.map(t=>t.id));
 assert.ok(req.tool.schema.properties.entities.properties.parties.items.properties.issues);
 assert.ok(q.newEntityFields.publicContext.includes("foreignPolicy"));
 const second=await executeFactActorTask({...resume(first.factDraft.draft),callModel:async()=>response({entities:{parties:[{name:"Missing Coalition Partner",role:"coalition",seats:20,support:10}]}})});
 assert.equal(second.factDraft.complete,false);
 const next=prepareFactActorTask(resume(second.factDraft.draft)),state=inspect(next.input,next.draft);
 assert.equal(state.chamber.recorded,100);assert.deepEqual(next.draft.pendingRefs,{});
 assert.ok(state.needs.includes("entity_public_context"));
 assert.equal(buildRequest(next.input,next.draft,"combined").plan.entities.allowNew,false);
});

test("PW-E11 separates open repair missing fields from optional revisions without changing native authority",async()=>{
 const source=details();source.scenario.id="pw-e11-wire";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const full=fullExperimentReply();full.entities.parties[1].seats=39;delete full.entities.parties[1].priorities;
 const first=await executeFactActorTask({inputs:prepared.inputs,checkpoint:base,polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(full)});
 const saved=first.factDraft.draft;
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,applyFacts,inspect}=await import("./factCompiler.js");
 const t=prepareFactActorTask({inputs:prepared.inputs,checkpoint:{...base,factDraftsByPolity:{A:saved}},polityKey:"A",allowEntityExpansion:true});
 const req=buildRequest(t.input,t.draft,"combined"),q=JSON.parse(req.user);
 assert.equal(req.plan.entities.allowNew,true);
 assert.deepEqual(q.requested.entities.targets.map(t=>[t.id,t.fields]),[["party-rural-party",["priorities"]]]);
 assert.deepEqual(q.requested.entities.optionalRevisions.seats,["party-civic-party","party-rural-party"]);
 assert.ok(q.currentState.entities.parties.every(e=>e.id));
 assert.ok(req.system.includes("Include priorities explicitly where requested"));
 const next=structuredClone(saved);next.calls++;
 applyFacts(t.input,next,{entities:{parties:[{name:"Rural Party",priorities:["Support rural livelihoods"],seats:40}],reconcileReason:"Correct provisional rural allocation."}},req.groups,req.plan);
 assert.equal(inspect(t.input,next).actorReady,true);
 assert.equal(inspect(t.input,next).chamber.recorded,100);
 const invalid=structuredClone(saved);invalid.calls++;
 applyFacts(t.input,invalid,{entities:{parties:[{name:"Rural Party",seats:40}]}},req.groups,req.plan);
 assert.equal(inspect(t.input,invalid).chamber.recorded,99);
 assert.equal(inspect(t.input,invalid).actorReady,false);
});

test("PW-E11 cheap homogeneous context batch survives first malformed tool envelope but repeated failure shrinks",async()=>{
 const source=details();source.scenario.id="pw-e11-format";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const full=fullExperimentReply();for(const row of full.entities.parties)delete row.priorities;
 const run=(d,reply,metrics)=>executeFactActorTask({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true,callModel:async()=>reply,getCallMetrics:()=>metrics});
 const first=await run(null,response(full));
 const bad=await run(first.factDraft.draft,response({entities:"malformed JSON"}),{transportEvents:[{stage:"answer",structuredMode:"tool"}]});
 assert.equal(bad.factDraft.progress,false);assert.equal(bad.factDraft.draft.preferJsonSchema,true);
 assert.equal(bad.factDraft.draft.entityRepairLimit,undefined);
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest}=await import("./factCompiler.js");
 const t=prepareFactActorTask({inputs:prepared.inputs,checkpoint:{...base,factDraftsByPolity:{A:bad.factDraft.draft}},polityKey:"A",allowEntityExpansion:true});
 const req=buildRequest(t.input,t.draft,"combined");
 assert.equal(req.plan.entities.targets.length,2);
 const corrected=await run(bad.factDraft.draft,response({entities:{parties:req.plan.entities.targets.map(t=>({id:t.id,priorities:[t.name+" protects constituents"]}))}}),{transportEvents:[{stage:"answer",structuredMode:"json_schema"}]});
 assert.equal(corrected.factDraft.complete,true);
 const repeated=await run(bad.factDraft.draft,response({entities:"malformed JSON"}),{transportEvents:[{stage:"answer",structuredMode:"json_schema"}]});
 assert.equal(repeated.factDraft.draft.entityRepairLimit,1);
});

test("Authoring A1 repairs retained generated empty public lists without overwriting authored empty or established facts",async()=>{
 const source=details();source.scenario.id="pw-a1-empty";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();full.entities.parties[0].foreignPolicy=[];full.entities.parties[1].priorities=[];
 const initial=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 assert.equal(initial.factDraft.complete,false);
 const saved=structuredClone(initial.factDraft.draft);
 assert.equal(Object.hasOwn(saved.patch.parties[0],"publicForeignPolicy"),false);
 assert.equal(Object.hasOwn(saved.patch.parties[1],"publicPriorities"),false);
 // Exact legacy saved shape from #39.
 saved.patch.parties[0].publicForeignPolicy=[];saved.patch.parties[1].publicPriorities=[];
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect,applyFacts}=await import("./factCompiler.js");
 const t=prepareFactActorTask(resume(saved)),req=buildRequest(t.input,t.draft,"combined");
 assert.deepEqual(req.plan.entities.targets.map(x=>[x.id,x.fields]),[["party-civic-party",["foreignPolicy"]],["party-rural-party",["priorities"]]]);
 const payload={entities:{parties:[{id:"party-civic-party",foreignPolicy:["Maintain regional partnerships"]},{id:"party-rural-party",priorities:["Support rural livelihoods"]}]}};
 const repaired=await executeFactActorTask({...resume(saved),callModel:async()=>response(payload)});
 assert.equal(repaired.factDraft.complete,true,JSON.stringify(repaired.factDraft.draft.rejected.slice(-8)));
 assert.deepEqual(repaired.factDraft.draft.patch.parties[0].publicForeignPolicy,["Maintain regional partnerships"]);
 assert.deepEqual(repaired.factDraft.draft.patch.parties[1].publicPriorities,["Support rural livelihoods"]);
 assert.deepEqual(repaired.factDraft.draft.patch.government,saved.patch.government);
 assert.deepEqual(repaired.factDraft.draft.patch.parties.map(p=>p.seats),saved.patch.parties.map(p=>p.seats));
 const authored={...t.input,baseline:{parties:[{id:"party-civic-party",name:"Civic Party",publicForeignPolicy:[]}]}};
 const protectedDraft=structuredClone(saved);protectedDraft.calls++;
 applyFacts(authored,protectedDraft,payload,req.groups,req.plan);
 assert.deepEqual(protectedDraft.patch.parties[0].publicForeignPolicy,[]);
 assert.ok(protectedDraft.rejected.some(r=>r.error?.includes("Explicit empty authored field")));
 const changed=structuredClone(repaired.factDraft.draft);changed.calls++;
 applyFacts(t.input,changed,{entities:{parties:[{id:"party-civic-party",foreignPolicy:["Replace established policy"]}]}},req.groups,req.plan);
 assert.deepEqual(changed.patch.parties[0].publicForeignPolicy,["Maintain regional partnerships"]);
 assert.equal(inspect(t.input,changed).actorReady,true);
});

test("Authoring candidate enriches known roster despite unresolved seats, then stops without pretending readiness",async()=>{
 const source=details();source.scenario.id="pw-authoring-candidate";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-authoring"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-authoring",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();
 const foundation={government:full.government,entities:{parties:full.entities.parties.map(({name,role,seats,support})=>({name,role,seats,support})),vacancies:0,independentSeats:0}};
 foundation.entities.parties[1].seats=20;
 const first=await executeFactActorTask({...resume(null),callModel:async(_s,_h,o)=>{
   assert.equal(o.tool.schema.properties.entities.properties.parties.items.properties.issues,undefined);
   return response(foundation);
 }});
 assert.equal(first.factDraft.complete,false);assert.equal(first.factDraft.draft.phase,"enrichment");
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect}=await import("./factCompiler.js");
 const task=prepareFactActorTask(resume(first.factDraft.draft)),req=buildRequest(task.input,task.draft,"combined");
 assert.equal(req.plan.entities.allowNew,false);assert.equal(req.plan.entities.recordIds,undefined);
 assert.ok(req.plan.entities.targets.every(t=>!t.fields.some(f=>["seats","support","influence"].includes(f))));
 assert.equal(req.plan.government,undefined);
 assert.ok(!Object.hasOwn(JSON.parse(req.user).missing,"seats"));
 const payload={entities:{parties:Object.fromEntries(req.plan.entities.targets.map(t=>{const {ideology,description,priorities,foreignPolicy,issues}=full.entities.parties.find(p=>p.name===t.name);return [t.id,{ideology,description,priorities,foreignPolicy,issues}];}))},national:full.national,behavior:full.behavior};
 const second=await executeFactActorTask({...resume(first.factDraft.draft),callModel:async()=>response(payload)});
 assert.equal(second.factDraft.complete,false);
 assert.equal(second.factDraft.draft.authorReviewPending,true);
 const next=prepareFactActorTask(resume(second.factDraft.draft)),state=inspect(next.input,next.draft);
 assert.equal(state.chamber.recorded,80);assert.equal(state.actorReady,false);
 assert.ok(next.draft.patch.parties.every(p=>p.publicDescription&&p.publicForeignPolicy?.length));
 assert.equal(buildRequest(next.input,next.draft,"combined"),null);
 const noMore=await executeFactActorTask({...resume(second.factDraft.draft),callModel:async()=>{throw Error("unexpected recursive repair");}});
 assert.equal(noMore.factDraft.draft.calls,2);
 assert.equal(noMore.factDraft.complete,false);
});

test("Authoring candidate stops after unusable acquisition, not an automatic reconstruction loop",async()=>{
 const source=details();source.scenario.id="pw-authoring-no-foundation";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-authoring"});
 const first=await executeFactActorTask({inputs:prepared.inputs,checkpoint:{actorReviewOnly:true,actorEvidencePolicy:"historical-authoring",stagedWorld:prepared.inputs.world},polityKey:"A",allowEntityExpansion:true,callModel:async()=>response({})});
 assert.equal(first.factDraft.complete,false);assert.equal(first.factDraft.draft.authorReviewPending,true);assert.equal(first.factDraft.draft.calls,1);
});

test("Authoring-first run saves valid human corrections separately, blocks incomplete acceptance, and never mutates the benchmark or source",async()=>{
 const source=details();source.scenario.id="pw-a1-review-durable";
 const before=structuredClone(source);
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-authoring"});
 const f=fullExperimentReply(),minimal=structuredClone(foundation);
 minimal.entities.parties[1].seats=20;
 const review=await runPoliticalActorReview({prepared,maxModelCalls:2,callModel:async(_s,h)=>{
   const q=JSON.parse(h[0].parts[0].text);
   if(q.depth==="minimal")return response(minimal);
   const p={entities:{parties:Object.fromEntries(q.requested.entities.targets.map(t=>[t.id,Object.fromEntries(t.fields.filter(k=>Object.hasOwn(f.entities.parties.find(e=>e.name===t.name),k)).map(k=>[k,f.entities.parties.find(e=>e.name===t.name)[k]]))]))},national:f.national,behavior:f.behavior};
   return response(p);
 }});
 assert.equal(review.report.modelCalls,2);
 assert.equal(review.report.ready.length,0);
 assert.equal(review.checkpoint.factDraftsByPolity.A.authorReviewPending,true);
 const {openAuthorReviewSource,evaluateAuthorReview,authorReviewEntityId}=await import("./authorReviewDraft.js");
 const {saveDetachedAuthorReview,openPoliticalActorReview,applyPoliticalActorReview}=await import("../politicalWorldV2/actorReview.js");
 const draft=openAuthorReviewSource(review,"A"),initial=evaluateAuthorReview(draft);
 assert.equal(initial.valid,true);
 assert.equal(initial.chamber.recorded,80);assert.equal(initial.nativeComplete,false);
 assert.equal(initial.raw.parties.length,2);
 const settings={review,polityKey:"A",sourceFingerprint:draft.sourceFingerprint};
 await assert.rejects(saveDetachedAuthorReview({...settings,changes:[],accepted:true}),/Resolve native completeness/);
 const over=[{op:"set",collection:"parties",id:"party-rural-party",field:"seats",value:50}];
 assert.throws(()=>evaluateAuthorReview(draft,over),/seat|legislature/i);
 assert.equal(evaluateAuthorReview(draft,over,{preview:true}).valid,false);
 assert.throws(()=>evaluateAuthorReview(draft,[{op:"remove",collection:"parties",id:"party-civic-party"}]),/Unknown governing party|reference/i);
 const changes=[
   {op:"set",collection:"parties",id:"party-civic-party",field:"seats",value:65},
   {op:"set",collection:"parties",id:"party-rural-party",field:"seats",value:35},
   {op:"set",collection:"parties",id:"party-rural-party",field:"support",value:36},
   {op:"issue",collection:"parties",id:"party-rural-party",issue:"economic_intervention",field:"position",value:42}
 ];
 const final=evaluateAuthorReview(draft,changes);
 assert.equal(final.chamber.recorded,100);assert.equal(final.nativeComplete,true,JSON.stringify(final.needs));
 assert.equal(final.raw.parties[1].support.basis,"authored");
 assert.equal(final.raw.parties[1].politicalResponse.issues.economic_intervention.position,42);
 assert.equal(final.raw.parties[1].politicalResponse.issues.economic_intervention.sensitivity,60);
 assert.deepEqual(final.raw.parties[1].publicForeignPolicy,initial.raw.parties[1].publicForeignPolicy);
 const saved=await saveDetachedAuthorReview({...settings,changes,accepted:true,elapsedReviewMs:42000});
 assert.deepEqual(saved.checkpoint.factDraftsByPolity,review.checkpoint.factDraftsByPolity);
 assert.deepEqual(saved.report.callMetrics,review.report.callMetrics);
 assert.deepEqual(saved.report.ready,[]);
 assert.equal(saved.report.authorReviewsByPolity.A.accepted,true);
 assert.equal(saved.report.authorReviewsByPolity.A.canonicalApplyReady,false);
 assert.deepEqual(source,before);
 const reopened=await openPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId});
 assert.deepEqual(reopened.report.authorReviewsByPolity,saved.report.authorReviewsByPolity);
 assert.deepEqual(evaluateAuthorReview(openAuthorReviewSource(reopened,"A"),reopened.report.authorReviewsByPolity.A.changes).patch,final.patch);
 await assert.rejects(saveDetachedAuthorReview({...settings,changes:[]}),/Saved author review changed/);
 assert.throws(()=>applyPoliticalActorReview({review:reopened,freshDetails:source,polityKey:"A"}),/single-profile enrichment/);
 const again=await runPoliticalActorReview({prepared,expectedReviewId:prepared.reviewId,continuation:{modelCalls:2,totalModelCallCeiling:2},callModel:async()=>{throw Error("unexpected provider call");}});
 assert.equal(again.report.modelCalls,2);assert.equal(again.report.totalModelCallCeiling,2);
 assert.deepEqual(again.report.authorReviewsByPolity,saved.report.authorReviewsByPolity);
 const id=authorReviewEntityId("parties","New Party");
 const add=evaluateAuthorReview(draft,[{op:"add",collection:"parties",id,name:"New Party"},{op:"set",collection:"parties",id,field:"seats",value:20}]);
 assert.equal(add.raw.parties.length,3);assert.equal(add.chamber.recorded,100);assert.equal(add.nativeComplete,false);
 assert.throws(()=>evaluateAuthorReview(draft,[{op:"set",collection:"parties",id:"party-rural-party",field:"aliases",value:["CP"]}]),/Duplicate or ambiguous/);
});

test("Completed V3 proposal has an independent author review; re-entering same share does not alter generated provenance",async()=>{
 const source=details();source.scenario.id="pw-a1-complete-review";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const run=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>response(fullExperimentReply())});
 assert.deepEqual(run.report.ready,["A"]);
 const {openAuthorReviewSource,evaluateAuthorReview}=await import("./authorReviewDraft.js");
 const draft=openAuthorReviewSource(run,"A");
 assert.equal(draft.sourceKind,"generated-proposal");
 const initial=evaluateAuthorReview(draft);
 assert.equal(initial.nativeComplete,true);
 const same=evaluateAuthorReview(draft,[{op:"set",collection:"parties",id:"party-civic-party",field:"support",value:52}]);
 assert.deepEqual(same.patch,initial.patch);
 assert.equal(same.audit.length,0);
 assert.throws(()=>evaluateAuthorReview(draft,[{op:"set",collection:"government",id:null,field:"rulingPartyIds",value:["party-missing"]}]),/existing party IDs/);
});

test("Detached review protects the actual compilation baseline and fixed chamber scope",async()=>{
 const source=details();source.scenario.id="pw-a1-protected-review";
 source.data.world.politicalActors.byPolity.A={polityKey:"A",government:{form:"Republic",legislature:"Assembly",legislatureSeats:100,rulingPartyIds:["civic"]},politicalSystem:{type:"parliamentary_republic",representation:"electoral",regimeCharacter:"democratic"},parties:[{id:"civic",name:"Civic Party",role:"governing",seats:100,support:{percent:100,basis:"authored"},publicPriorities:[]}]};
 const prepared=preparePoliticalActorReview({details:source,targets:["A"]});
 const run=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>response({national:{goals:["Maintain services"]}})});
 const {openAuthorReviewSource,evaluateAuthorReview}=await import("./authorReviewDraft.js");
 const draft=openAuthorReviewSource(run,"A");
 assert.ok(draft);
 assert.throws(()=>evaluateAuthorReview(draft,[{op:"set",collection:"parties",id:"civic",field:"publicPriorities",value:["Replace authored empty"]}]),/protected/);
 assert.throws(()=>evaluateAuthorReview(draft,[{op:"set",collection:"government",id:null,field:"legislatureSeats",value:101}]),/protected/);
 assert.throws(()=>evaluateAuthorReview(draft,[{op:"remove",collection:"parties",id:"civic"}]),/closed enrichment/);
});

test("A2 rejected anonymous enrichment remains eligible for exactly one keyed recovery",async()=>{
 const source=details();source.scenario.id="pw-a2-enrichment-retry";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-authoring"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-authoring",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply(),minimal=structuredClone(foundation);minimal.entities.parties[1].seats=20;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(minimal)});
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect}=await import("./factCompiler.js");
 const get=d=>{const t=prepareFactActorTask(resume(d));return {t,req:buildRequest(t.input,t.draft,"combined")};};
 const r=await executeFactActorTask({...resume(first.factDraft.draft),callModel:async()=>response({entities:{parties:full.entities.parties.map(({description,priorities,foreignPolicy,issues})=>({description,priorities,foreignPolicy,issues}))},national:full.national,behavior:full.behavior})});
 assert.equal(r.factDraft.draft.authorReviewPending,undefined);
 assert.ok(r.factDraft.draft.preferJsonSchema);
 assert.equal(r.factDraft.draft.authoringAttempted.filter(k=>k.startsWith("parties:")).length,0);
 assert.equal(r.factDraft.draft.authoringFirstPass.filter(k=>k.startsWith("parties:")).length,2);
 assert.ok(r.factDraft.draft.patch.parties.every(p=>!p.publicDescription));
 const {req}=get(r.factDraft.draft);
 assert.equal(req.plan.entities.recordIds,undefined);
 assert.equal(req.plan.entities.targets.length,2);
 const parties=Object.fromEntries(req.plan.entities.targets.map(t=>[t.id,Object.fromEntries(t.fields.filter(f=>Object.hasOwn(full.entities.parties.find(p=>p.name===t.name),f)).map(f=>[f,full.entities.parties.find(p=>p.name===t.name)[f]]))]));
 const done=await executeFactActorTask({...resume(r.factDraft.draft),callModel:async()=>response({entities:{parties}})});
 assert.equal(done.factDraft.draft.authorReviewPending,true);
 assert.equal(done.factDraft.complete,false);
 assert.ok(done.factDraft.draft.patch.parties.every(p=>p.publicDescription&&p.publicPriorities?.length&&p.publicForeignPolicy?.length));
 assert.equal(inspect(get(done.factDraft.draft).t.input,done.factDraft.draft).chamber.recorded,80);
 const twice=await executeFactActorTask({...resume(r.factDraft.draft),callModel:async()=>response({})});
 assert.equal(twice.factDraft.draft.authorReviewPending,true);
 assert.equal(get(twice.factDraft.draft).req,null);
});

test("A2 shared dossier adapter preserves untouched facts and applies only explicit detached edits",async()=>{
 const source=details();source.scenario.id="pw-a2-editor";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const run=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>response(fullExperimentReply())});
 const {openAuthorReviewSource,evaluateAuthorReview}=await import("./authorReviewDraft.js");
 const {detachedPoliticalEditorState,detachedPoliticalEditorChanges}=await import("../../GameUI/detachedPoliticalEditor.js");
 const opened=openAuthorReviewSource(run,"A"),initial=evaluateAuthorReview(opened),draft=detachedPoliticalEditorState(opened,initial.raw);
 assert.deepEqual(detachedPoliticalEditorChanges(opened,[],draft),[]);
 draft.parties[1].publicDescription="A specific revised description.";
 draft.parties[1].seats="35";draft.parties[0].seats="65";
 draft.parties[1]._reviewIssues.economic_intervention.position=42;
 const ops=detachedPoliticalEditorChanges(opened,[],draft);
 assert.equal(ops.length,4);
 const final=evaluateAuthorReview(opened,ops);
 assert.equal(final.chamber.recorded,100);assert.equal(final.nativeComplete,true);
 assert.equal(final.raw.parties[1].publicDescription,"A specific revised description.");
 assert.equal(final.raw.parties[1].politicalResponse.issues.economic_intervention.position,42);
 assert.deepEqual(final.raw.parties[1].publicForeignPolicy,initial.raw.parties[1].publicForeignPolicy);
 assert.deepEqual(final.raw.government,initial.raw.government);
 assert.deepEqual(final.raw.parties[1].support,initial.raw.parties[1].support);
 const over=structuredClone(draft);over.parties[1].seats="99";
 assert.throws(()=>evaluateAuthorReview(opened,detachedPoliticalEditorChanges(opened,[],over)),/seat|legislature/i);
 const wrong=structuredClone(draft);wrong.parties[1].id="other";
 assert.throws(()=>detachedPoliticalEditorChanges(opened,[],wrong),/Stable entity IDs/);
});

test("A3 keyed authoring retains partial required progress after an unsuccessful first pass",async()=>{
 const source=details();source.scenario.id="pw-a3-partial-context";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-authoring"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-authoring",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply(),minimal=structuredClone(foundation);minimal.entities.parties[1].seats=20;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(minimal)});
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect}=await import("./factCompiler.js");
 const get=d=>{const t=prepareFactActorTask(resume(d));return {t,req:buildRequest(t.input,t.draft,"combined")};};
 const initial=get(first.factDraft.draft).req;
 assert.equal(initial.plan.entities.recordIds,undefined);
 assert.ok(initial.tool.schema.properties.entities.properties.parties.properties);
 const rejected=await executeFactActorTask({...resume(first.factDraft.draft),callModel:async()=>response({entities:{parties:[{description:"Anonymous"}]},national:full.national,behavior:full.behavior})});
 const request=get(rejected.factDraft.draft).req;
 const rows=Object.fromEntries(request.plan.entities.targets.map(t=>{const {ideology,description,priorities,issues}=full.entities.parties.find(p=>p.name===t.name);return [t.id,{ideology,description,priorities,issues}];}));
 const partial=await executeFactActorTask({...resume(rejected.factDraft.draft),callModel:async()=>response({entities:{parties:rows}})});
 assert.equal(partial.factDraft.draft.authorReviewPending,undefined);
 assert.equal(partial.factDraft.draft.authoringAttempted.filter(k=>k.startsWith("parties:")).length,0);
 const next=get(partial.factDraft.draft).req;
 assert.equal(next.plan.entities.allowNew,false);
 assert.equal(next.plan.government,undefined);
 assert.deepEqual(next.plan.entities.accounting,[]);
 assert.equal(next.plan.entities.targets.length,2);
 assert.ok(next.plan.entities.targets.every(t=>t.fields.includes("foreignPolicy")&&!t.fields.some(f=>["seats","support","influence","description","priorities","issues","ideology"].includes(f))));
 const finalRows=Object.fromEntries(next.plan.entities.targets.map(t=>[t.id,{foreignPolicy:full.entities.parties.find(p=>p.name===t.name).foreignPolicy}]));
 const done=await executeFactActorTask({...resume(partial.factDraft.draft),callModel:async()=>response({entities:{parties:finalRows}})});
 assert.equal(done.factDraft.draft.authorReviewPending,true);
 assert.equal(done.factDraft.complete,false);
 assert.equal(inspect(get(done.factDraft.draft).t.input,done.factDraft.draft).chamber.recorded,80);
 assert.deepEqual(done.factDraft.draft.patch.parties.map(({publicForeignPolicy,...p})=>p),partial.factDraft.draft.patch.parties);
 const stalled=await executeFactActorTask({...resume(partial.factDraft.draft),callModel:async()=>response({})});
 assert.equal(stalled.factDraft.draft.authorReviewPending,true);
 assert.equal(get(stalled.factDraft.draft).req,null);
});

test("PW-E12 complete encoded sibling objects preserve exact facts and reject ambiguity",async()=>{
 const source=details();source.scenario.id="pw-e12-object-sequence";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const run=wire=>executeFactActorTask({inputs:prepared.inputs,checkpoint:base,polityKey:"A",allowEntityExpansion:true,callModel:async()=>response(wire)});
 const full=fullExperimentReply(),{vacancies,independentSeats,...entities}=full.entities;
 const encoded=JSON.stringify({...entities,accounting:{vacancies,independentSeats}})+"\n"+["government","national","behavior"].map(k=>JSON.stringify({[k]:full[k]})).join("\n");
 const normal=await run(full),recovered=await run({entities:encoded});
 assert.equal(recovered.factDraft.complete,true);
 assert.deepEqual(recovered.factDraft.draft.patch,normal.factDraft.draft.patch);
 assert.match(recovered.factDraft.draft.records[0].transportNormalization,/serialized-complete-object-sequence/);
 for(const bad of [
   {entities:encoded+"\n{}"},{entities:encoded+"\ntrailing text"},
   {entities:encoded.replace("\n{","{")},{entities:encoded,government:full.government},
   {entities:encoded.replace('"accounting":','"vacancies":1,"accounting":')},
   {entities:encoded.replace('"parties":','"parties":[],"parties":')},
   {entities:encoded.replace('{"national":','{"unknown":')},
   {entities:encoded.slice(0,-1)}
 ]){
   const r=await run(bad);
   assert.equal(r.factDraft.complete,false);
   assert.equal(r.factDraft.draft.patch.parties,undefined);
 }
});
test("PW-E12 known fallback roster progresses to full context despite a stalled ledger",async()=>{
 const source=details();source.scenario.id="pw-e12-fallback-progress";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const full=fullExperimentReply(),minimal=structuredClone(foundation);
 minimal.entities.parties[1].seats=35;delete minimal.entities.vacancies;
 let calls=0;
 const provider=async(_s,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text),p=q.requested;calls++;
   if(calls===1)return response({entities:"malformed JSON"});
   if(calls===2){assert.equal(q.depth,"minimal");return response(minimal);}
   assert.equal(q.depth,"full");
   if(calls===3){assert.equal(p.entities.allowNew,true);return response({entities:{reconcileReason:"No defensible accounting change supplied."}});}
   if(calls===4){
     assert.equal(p.entities.allowNew,false);
     assert.deepEqual(p.entities.accounting,[]);
     assert.ok(p.entities.targets.every(t=>t.fields.every(f=>!["seats","support","influence"].includes(f))));
     const reply={};
     for(const g of ["government","national","behavior"])if(p[g])reply[g]=Object.fromEntries(p[g].fields.filter(f=>Object.hasOwn(full[g],f)).map(f=>[f,full[g][f]]));
     const rows=p.entities.targets.map(t=>({id:t.id,...Object.fromEntries(t.fields.filter(f=>Object.hasOwn(full.entities.parties.find(r=>r.name===t.name),f)).map(f=>[f,full.entities.parties.find(r=>r.name===t.name)[f]]))}));
     reply.entities={parties:rows};
     return response(reply);
   }
   assert.equal(calls,5);
   assert.equal(p.entities.accountingOnly,true);
   assert.equal(p.entities.allowNew,false);
   assert.deepEqual(p.entities.targets,[]);
   assert.equal(o.tool.schema.properties.entities.properties.parties,undefined);
   assert.equal(p.entities.chamberRepair.chamber.unaccounted,5);
   return response({entities:{vacancies:5,reconcileReason:"Synthetic fixture vacancy estimate."}});
 };
 const initial=await runPoliticalActorReview({prepared,maxModelCalls:3,callModel:provider});
 const d=initial.report.factDraftsByPolity.A;
 assert.equal(d.phase,"enrichment");
 assert.equal(d.structuralRecovery.accountingOnlyAttempted,false);
 assert.equal(d.patch.government.legislatureVacancies,undefined);
 assert.deepEqual(d.patch.parties.map(p=>p.seats),[60,35]);
 assert.equal(initial.report.ready.length,0);
 const context=await runPoliticalActorReview({prepared,maxModelCalls:4,callModel:provider});
 const c=context.report.factDraftsByPolity.A;
 assert.deepEqual(c.patch.parties.map(p=>p.seats),[60,35]);
 assert.ok(c.patch.parties.every(p=>p.publicForeignPolicy?.length&&p.publicPriorities?.length));
 assert.deepEqual(c.structuralRecovery,d.structuralRecovery);
 assert.equal(context.report.ready.length,0);
 const done=await runPoliticalActorReview({prepared,maxModelCalls:5,callModel:provider});
 assert.deepEqual(done.report.ready,["A"],JSON.stringify(done.report.factDraftsByPolity.A?.rejected.slice(-8)));
 assert.equal(done.report.modelCalls,5);
});
test("PW-E12 open repair binds exact existing IDs, keeps context progress independent of ledger stall",async()=>{
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect}=await import("./factCompiler.js");
 const source=details();source.scenario.id="pw-e12-open-ids";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();full.entities.parties[1].seats=39;delete full.entities.parties[1].priorities;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const d=first.factDraft.draft,task=prepareFactActorTask(resume(d)),req=buildRequest(task.input,task.draft,"combined");
 assert.equal(req.plan.entities.allowNew,true);
 const id="party-rural-party",row={id,priorities:["Defend rural transport"]};
 for(const parties of [[{...row,id:"party-unknown"}],[{...row,name:"Civic Party"}],[row,row]]){
   const rejected=await executeFactActorTask({...resume(d),callModel:async()=>response({entities:{parties}})});
   assert.deepEqual(rejected.factDraft.draft.patch,d.patch);
 }
 const repaired=await executeFactActorTask({...resume(d),callModel:async()=>response({entities:{parties:[row]}})});
 const rd=repaired.factDraft.draft;
 assert.equal(rd.patch.parties.length,2);
 assert.deepEqual(rd.patch.parties[1].publicPriorities,row.priorities);
 assert.equal(rd.structuralRecovery.accountingOnlyAttempted,false);
 assert.equal(inspect(task.input,rd).chamber.unaccounted,1);
 const next=prepareFactActorTask(resume(rd)),plan=buildRequest(next.input,next.draft,"combined");
 assert.equal(plan.plan.entities.accountingOnly,true);
 assert.equal(plan.plan.entities.allowNew,false);
 assert.equal(plan.tool.schema.properties.entities.properties.parties,undefined);
 const invalid=await executeFactActorTask({...resume(rd),callModel:async()=>response({entities:{parties:[{name:"New invented filler",seats:1,support:1}],vacancies:2,reconcileReason:"Invalid synthetic over-allocation"}})});
 assert.deepEqual(invalid.factDraft.draft.patch,rd.patch);
 assert.equal(invalid.factDraft.draft.structuralRecovery.accountingOnlyAttempted,true);
 assert.equal(invalid.factDraft.complete,false);
 const alternate=prepareFactActorTask(resume(invalid.factDraft.draft));
 assert.notEqual(buildRequest(alternate.input,alternate.draft,"combined").plan.entities.accountingOnly,true);
 const done=await executeFactActorTask({...resume(rd),callModel:async()=>response({entities:{vacancies:1,reconcileReason:"Synthetic fixture vacancy estimate."}})});
 assert.equal(done.factDraft.complete,true);
 assert.equal(done.factDraft.draft.structuralRecovery,undefined);
 assert.deepEqual(done.factDraft.draft.patch.parties,rd.patch.parties);
});
test("PW-E12 named-reference wrapper retains complete new actors but cannot escape requested identity scope",async()=>{
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect}=await import("./factCompiler.js");
 const source=details();source.scenario.id="pw-e12-reference-wrapper";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();full.entities.parties[1].seats=20;delete full.entities.parties[1].support;
 const name="Missing Coalition Partner";full.government.coalition=[name];
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const d=first.factDraft.draft,t=prepareFactActorTask(resume(d)),req=buildRequest(t.input,t.draft,"combined");
 assert.ok(req.plan.entities.referenceRepair);
 assert.ok(!req.plan.entities.foundationRepair);
 const newParty={...full.entities.parties[0],name,aliases:[],role:"coalition",seats:20,support:10,description:"Synthetic distinct coalition party",priorities:["Synthetic domestic position"],foreignPolicy:["Synthetic foreign-policy position"]};
 const body={government:{coalition:[name]},entities:{newCollections:{parties:[newParty]},parties:[{id:"party-rural-party",support:35}]}};
 const recovered=await executeFactActorTask({...resume(d),callModel:async()=>response({entities:JSON.stringify(body.entities)+',"government":'+JSON.stringify(body.government)+'}'})});
 const next=recovered.factDraft.draft;
 assert.equal(next.patch.parties.length,3,JSON.stringify(next.rejected.slice(-8)));
 const actor=next.patch.parties.find(p=>p.name===name);
 assert.ok(actor.publicDescription&&actor.publicPriorities?.length&&actor.publicForeignPolicy?.length);
 assert.equal(actor.seats,20);
 assert.equal(inspect(t.input,next).chamber.recorded,100);
 assert.deepEqual(next.pendingRefs,{});
 assert.match(next.records[0].transportNormalization,/new-collections-reference-wrapper/);
 for(const newCollections of [{parties:[{...newParty,name:"Unrequested party"}]},{parties:[{...newParty,id:"made-up"}]},{parties:[newParty],blocs:[]}]){
   const bad=await executeFactActorTask({...resume(d),callModel:async()=>response({entities:{newCollections}})});
   assert.equal(bad.factDraft.draft.patch.parties.length,2);
 }
});

test("PW-E13 authorized roster discovery ignores redundant unknown IDs but never reassigns established identities",async()=>{
 const source=details();source.scenario.id="pw-e13-discovery-identity";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();full.entities.parties[1].seats=35;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const d=first.factDraft.draft;
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect}=await import("./factCompiler.js");
 const task=prepareFactActorTask(resume(d)),req=buildRequest(task.input,task.draft,"combined");
 assert.equal(req.plan.entities.allowNew,true);
 assert.equal(req.plan.entities.referenceRepair,undefined);
 const row={...full.entities.parties[1],name:"New Distinct Party",shortName:"NDP",aliases:[],role:"opposition",seats:5,support:3};
 delete row.nativeName;delete row.shortNameNative;
 const attempt=parties=>executeFactActorTask({...resume(d),callModel:async()=>response({entities:{parties}})});
 const accepted=await attempt([{...row,id:"model-invented-id"}]);
 const patch=accepted.factDraft.draft.patch;
 assert.equal(patch.parties.length,3,JSON.stringify(accepted.factDraft.draft.rejected.slice(-8)));
 assert.equal(patch.parties[2].id,"party-new-distinct-party");
 assert.equal(inspect(task.input,accepted.factDraft.draft).chamber.recorded,100);
 assert.deepEqual(patch.parties.slice(0,2),d.patch.parties);
 for(const parties of [
  [{...row,id:d.patch.parties[0].id}],
  [{...row,id:d.patch.powerBlocs[0].id}],
  [{...row,id:"unknown",name:d.patch.parties[0].name}],
  [{id:"unknown",seats:5,support:3}],
  [{...row,id:"unknown"},{...row,id:"different"}]
 ]){
  const bad=await attempt(parties);
  assert.deepEqual(bad.factDraft.draft.patch,d.patch,JSON.stringify(parties));
 }
 const over=await attempt([{...row,id:"unknown",seats:6}]);
 assert.equal(over.factDraft.complete,false);
 assert.equal(over.factDraft.draft.patch.parties[2].seats,undefined);
});
test("PW-E13 anonymous closed repair retries through existing keyed schema without guessing any identity",async()=>{
 const source=details();source.scenario.id="pw-e13-keyed-repair";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();for(const p of full.entities.parties){delete p.foreignPolicy;delete p.priorities;}
 const run=(d,reply)=>executeFactActorTask({...resume(d),callModel:async()=>response(reply)});
 const first=await run(null,full);
 const d=first.factDraft.draft;
 const bad=await run(d,{entities:{parties:[{priorities:["Ambiguous"]},{id:d.patch.parties[0].id,foreignPolicy:["Existing party policy"]}]}});
 assert.equal(bad.factDraft.complete,false);
 assert.equal(bad.factDraft.draft.patch.parties[0].publicPriorities,undefined);
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest}=await import("./factCompiler.js");
 const task=prepareFactActorTask(resume(bad.factDraft.draft)),req=buildRequest(task.input,task.draft,"combined");
 assert.equal(req.plan.entities.recordIds,undefined);
 const schema=req.tool.schema.properties.entities.properties.parties;
 assert.equal(schema.type,"object");
 const [a,b]=req.plan.entities.targets;
 assert.deepEqual(Object.keys(schema.properties),[a.id,b.id]);
 const rejected=await run(bad.factDraft.draft,{entities:{parties:{[a.id]:{id:b.id,priorities:["Wrong identity"]},[b.id]:{name:a.name,foreignPolicy:["Wrong name"]},"unknown":{priorities:["Unknown"]}}}});
 assert.deepEqual(rejected.factDraft.draft.patch,bad.factDraft.draft.patch);
 const repaired=await run(bad.factDraft.draft,{entities:{parties:{[a.id]:{priorities:["Civic priorities"]},[b.id]:{priorities:["Rural priorities"],foreignPolicy:["Rural foreign policy"]}}}});
 assert.equal(repaired.factDraft.complete,true,JSON.stringify(repaired.factDraft.draft.rejected.slice(-8)));
 assert.deepEqual(repaired.factDraft.draft.patch.parties[0].publicForeignPolicy,["Existing party policy"]);
});

test("PW-E13 a closed keyed recovery retains exact-ID array facts, never binds an anonymous row",async()=>{
 const source=details();source.scenario.id="pw-e13-keyed-array";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();for(const p of full.entities.parties){delete p.issues;delete p.foreignPolicy;}
 const run=(d,reply)=>executeFactActorTask({...resume(d),callModel:async()=>response(reply)});
 const first=await run(null,full),d=first.factDraft.draft;
 const bad=await run(d,{entities:{parties:[{id:d.patch.parties[0].id,foreignPolicy:["Exact addressed facts"]},{foreignPolicy:["Unaddressed"]}]}});
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest}=await import("./factCompiler.js");
 const t=prepareFactActorTask(resume(bad.factDraft.draft)),req=buildRequest(t.input,t.draft,"combined");
 assert.equal(req.tool.schema.properties.entities.properties.parties.type,"object");
 const a=req.plan.entities.targets.find(t=>t.id===d.patch.parties[0].id),b=req.plan.entities.targets.find(t=>t.id===d.patch.parties[1].id);
 assert.ok(a&&b);
 const issue={i:a.issueKeys[0],p:25,s:50,r:-10};
 const repaired=await run(bad.factDraft.draft,{entities:{parties:[
  {id:a.id,foreignPolicy:["Exact addressed facts"],issues:[issue]},
  {foreignPolicy:["Anonymous facts"],issues:[{...issue,i:b.issueKeys[0]}]}
 ]}});
 const patch=repaired.factDraft.draft.patch;
 assert.deepEqual(patch.parties[0].publicForeignPolicy,["Exact addressed facts"]);
 assert.deepEqual(patch.parties[0].politicalResponse.issues[issue.i],{position:25,sensitivity:50,strainResponse:-10});
 assert.equal(patch.parties[1].publicForeignPolicy,undefined);
 assert.ok(repaired.factDraft.draft.rejected.some(r=>r.error==="Unknown or missing repair entity ID"));
 assert.equal(repaired.factDraft.complete,false);
 const legacy=await run(bad.factDraft.draft,{entities:{parties:[
  {name:a.name,issues:[issue]},
  {name:b.name,foreignPolicy:["Named policy"],issues:[{...issue,i:b.issueKeys[0]}]}
 ]}});
 assert.equal(legacy.factDraft.complete,true,JSON.stringify(legacy.factDraft.draft.rejected.slice(-8)));
 assert.deepEqual(legacy.factDraft.draft.patch.parties[0].politicalResponse.issues[issue.i],{position:25,sensitivity:50,strainResponse:-10});
 assert.deepEqual(legacy.factDraft.draft.patch.parties[1].publicForeignPolicy,["Named policy"]);
});
test("PW-E13 first transport-only failure on a small single-collection context batch retains its scope with keyed schema",async()=>{
 const source=details();source.scenario.id="pw-e13-format-recovery";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();for(const p of full.entities.parties){delete p.issues;delete p.foreignPolicy;}
 const run=(d,reply,metrics)=>executeFactActorTask({...resume(d),callModel:async()=>response(reply),getCallMetrics:()=>metrics});
 const initial=await run(null,full),d=initial.factDraft.draft;
 const metrics={transportEvents:[{stage:"answer",structuredMode:"tool"}]};
 const bad=await run(d,{entities:"malformed JSON"},metrics);
 assert.equal(bad.factDraft.draft.entityRepairLimit,undefined);
 assert.equal(bad.factDraft.draft.preferJsonSchema,true);
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest}=await import("./factCompiler.js");
 const t=prepareFactActorTask(resume(bad.factDraft.draft)),req=buildRequest(t.input,t.draft,"combined");
 assert.equal(req.plan.entities.targets.length,2);
 assert.equal(req.tool.schema.properties.entities.properties.parties.type,"object");
 const corrected=await run(bad.factDraft.draft,{entities:{parties:Object.fromEntries(req.plan.entities.targets.map(t=>[t.id,{foreignPolicy:[t.name+" protects its own interests"],issues:[{i:t.issueKeys[0],p:30,s:40,r:10}]}]))}},{transportEvents:[{stage:"answer",structuredMode:"json_schema"}]});
 assert.equal(corrected.factDraft.complete,true,JSON.stringify(corrected.factDraft.draft.rejected.slice(-8)));
 const exhausted=await run(d,{entities:"malformed JSON"},{...metrics,stoppedAtOutputLimit:true});
 assert.equal(exhausted.factDraft.draft.entityRepairLimit,1);
 const repeated=await run(bad.factDraft.draft,{entities:"malformed JSON"},{transportEvents:[{stage:"answer",structuredMode:"json_schema"}]});
 assert.equal(repeated.factDraft.draft.entityRepairLimit,1);
});
test("PW-E13 failed overlap with a complete named roster requests only missing accounting and context together",async()=>{
 const source=details();source.scenario.id="pw-e13-closed-gap-context";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();
 full.entities.parties[1].seats=39;delete full.entities.vacancies;
 delete full.entities.parties[0].ideology;delete full.entities.parties[1].foreignPolicy;
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const d=first.factDraft.draft;
 // Reproduce the observed prior overlap rejection in an otherwise valid
 // persisted draft; no automatic removal or synthesized accounting.
 d.rejected.push({call:d.calls,section:"entities",path:"entities.overlapCorrection",accepted:false,progress:false,error:"Overlap correction requires distinct existing constituent IDs"});
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest}=await import("./factCompiler.js");
 const t=prepareFactActorTask(resume(d)),req=buildRequest(t.input,t.draft,"combined");
 assert.equal(req.plan.entities.allowNew,false);
 assert.equal(req.plan.entities.recordIds,undefined);
 assert.ok(req.plan.entities.accounting.includes("vacancies"));
 assert.ok(req.plan.entities.targets.every(t=>t.fields.every(f=>!["seats","support","influence"].includes(f))));
 assert.equal(req.tool.schema.properties.entities.properties.parties.type,"object");
 const rows=Object.fromEntries(req.plan.entities.targets.map(t=>[t.id,Object.fromEntries(t.fields.map(f=>[f,f==="ideology"?"Distinct reform platform":["Honor existing treaties"]]))]));
 const repaired=await executeFactActorTask({...resume(d),callModel:async()=>response({entities:{parties:rows,vacancies:1,reconcileReason:"Synthetic fixture vacancy estimate."}})});
 assert.equal(repaired.factDraft.complete,true,JSON.stringify(repaired.factDraft.draft.rejected.slice(-8)));
 assert.deepEqual(repaired.factDraft.draft.patch.parties.map(e=>e.seats),[60,39]);
 assert.equal(repaired.factDraft.draft.patch.government.legislatureVacancies,1);
 const invalid=await executeFactActorTask({...resume(d),callModel:async()=>response({entities:{parties:{...rows,"party-unrequested":{name:"Unrequested party",seats:1}},vacancies:2,reconcileReason:"Invalid over-allocation"}})});
 assert.equal(invalid.factDraft.complete,false);
 assert.equal(invalid.factDraft.draft.patch.parties.length,2);
 assert.deepEqual(invalid.factDraft.draft.patch.parties.map(e=>e.seats),[60,39]);
 assert.equal(invalid.factDraft.draft.patch.government.legislatureVacancies,undefined);
});

test("PW-E14 complete compact profile has no optional-field dependency and passes the unchanged native gate",async()=>{
 const source=details();source.scenario.id="pw-e14-core-profile";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume={inputs:prepared.inputs,checkpoint:base,polityKey:"A",allowEntityExpansion:true};
 const full=fullExperimentReply();
 const project=(value,schema)=>{
   if(schema.type==="object")return Object.fromEntries(Object.entries(value).filter(([k])=>Object.hasOwn(schema.properties,k)).map(([k,v])=>[k,project(v,schema.properties[k])]));
   if(schema.type==="array")return value.map(v=>project(v,schema.items));
   return value;
 };
 for(const row of [...full.entities.parties,...full.entities.blocs])row.issues=row.issues.map(r=>({i:r.issue,p:r.position,s:r.sensitivity,r:r.strainResponse}));
 let compact;
 const ready=await executeFactActorTask({...resume,callModel:async(system,h,o)=>{
   const q=JSON.parse(h[0].parts[0].text),s=o.tool.schema;
   const parties=s.properties.entities.properties.parties.items,blocs=s.properties.entities.properties.blocs.items;
   assert.deepEqual(s.required,["government","entities","national","behavior"]);
   assert.deepEqual(s.properties.government.required,["system","representation","regime","form"]);
   assert.deepEqual(s.properties.national.required,["ideology","goals","fears","ambitions","domesticPressures"]);
   assert.deepEqual(s.properties.behavior.required,["traits","perceptions"]);
   assert.ok(parties.required.includes("description")&&parties.required.includes("priorities")&&parties.required.includes("foreignPolicy")&&parties.required.includes("issues")&&parties.required.includes("ideology"));
   assert.ok(blocs.required.includes("influence"));
   for(const f of ["leader","goals","internalStrategy","internalPressure","privateGoal","organization","credibility","inertia","resilience","founded","ideologyFamily","subideology","politicalPosition"])assert.equal(parties.properties[f],undefined);
   for(const f of ["systemNotes","systemLabel","status"])assert.equal(s.properties.government.properties[f],undefined);
   for(const f of ["name","tags"])assert.equal(s.properties.national.properties[f],undefined);
   assert.deepEqual(q.requested.government.fields,Object.keys(s.properties.government.properties));
   assert.deepEqual(q.requested.national.fields,Object.keys(s.properties.national.properties));
   assert.match(system,/Do not enumerate every axis/);
   assert.equal(q.scenario,prepared.inputs.scenarioContext);
   compact=project(full,s);
   return response(compact);
 }});
 assert.equal(ready.factDraft.complete,true,JSON.stringify(ready.factDraft.draft.rejected));
 assert.equal(ready.factDraft.draft.patch.parties[0].politicalResponse.resilience,undefined);
 assert.ok(ready.factDraft.draft.patch.parties[0].publicForeignPolicy.length);
 assert.equal(ready.factDraft.draft.patch.parties.reduce((n,p)=>n+p.seats,0),100);
 for(const missing of ["foreignPolicy","priorities","description","issues"]){
   const bad=structuredClone(compact);delete bad.entities.parties[0][missing];
   const r=await executeFactActorTask({...resume,callModel:async()=>response(bad)});
   assert.equal(r.factDraft.complete,false,missing);
   assert.equal(r.factDraft.draft.patch.parties.length,2);
 }
 const over=structuredClone(compact);over.entities.parties[1].seats=41;
 const bad=await executeFactActorTask({...resume,callModel:async()=>response(over)});
 assert.equal(bad.factDraft.complete,false);
 assert.ok(bad.factDraft.draft.rejected.some(r=>/exceed legislature capacity/.test(r.error)));
 const standard={...prepared.inputs,relevanceByPolity:{...prepared.inputs.relevanceByPolity,A:{...prepared.inputs.relevanceByPolity?.A,depth:"standard"}}};
 const standardResult=await executeFactActorTask({...resume,inputs:standard,callModel:async(system,h,o)=>{
   assert.equal(JSON.parse(h[0].parts[0].text).depth,"standard");
   const row=o.tool.schema.properties.entities.properties.parties.items;
   assert.ok(row.required.includes("priorities"));
   assert.equal(row.properties.foreignPolicy,undefined);
   assert.equal(row.properties.description,undefined);
   assert.doesNotMatch(system,/foreign-policy positions in their own array/);
   return response(project(full,o.tool.schema));
 }});
 assert.equal(standardResult.factDraft.complete,true,JSON.stringify(standardResult.factDraft.draft.rejected));
});
test("PW-E14 incomplete named governing reference cannot turn into unrestricted discovery even with complete explicit readings and ledger gaps",async()=>{
 const source=details();source.scenario.id="pw-e14-scoped-reference";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const base={actorReviewOnly:true,actorEvidencePolicy:"historical-comprehensive",stagedWorld:prepared.inputs.world};
 const resume=d=>({inputs:prepared.inputs,checkpoint:{...base,...(d?{factDraftsByPolity:{A:d}}:{})},polityKey:"A",allowEntityExpansion:true});
 const full=fullExperimentReply();
 full.entities.parties[1].seats=20;full.entities.parties[1].support=15;
 full.government.coalition=["Missing Coalition Partner"];
 const first=await executeFactActorTask({...resume(null),callModel:async()=>response(full)});
 const d=first.factDraft.draft;
 const {prepareFactActorTask}=await import("./factActorTask.js");
 const {buildRequest,inspect}=await import("./factCompiler.js");
 const t=prepareFactActorTask(resume(d)),req=buildRequest(t.input,t.draft,"combined");
 assert.deepEqual(req.plan.entities.referenceRepair,{missingNames:["Missing Coalition Partner"],beforeLedgerClosure:true});
 assert.equal(req.plan.entities.foundationRepair,undefined);
 assert.equal(req.plan.entities.coverageRepair.additionalNamedSupportRequired,8);
 assert.equal(req.plan.entities.chamberRepair,undefined);
 assert.match(req.system,/No unrelated party discovery/);
 const partner={...full.entities.parties[1],name:"Missing Coalition Partner",role:"coalition",seats:5,support:5};
 const unrelated=Array.from({length:30},(_,i)=>({...partner,name:"Unrelated party "+i,role:"opposition",seats:1,support:1}));
 const second=await executeFactActorTask({...resume(d),callModel:async()=>response({entities:{parties:[partner,...unrelated]}})});
 const next=prepareFactActorTask(resume(second.factDraft.draft)),state=inspect(next.input,next.draft);
 assert.equal(next.draft.patch.parties.length,3);
 assert.deepEqual(next.draft.patch.parties.map(p=>p.seats),[60,20,5]);
 assert.deepEqual(next.draft.pendingRefs,{});
 assert.equal(state.chamber.recorded,85);
 assert.equal(state.representation.reliableNamedCoverage,72);
 assert.equal(second.factDraft.complete,false);
 assert.equal(next.draft.rejected.filter(r=>r.error==="New entity is outside unresolved governing reference scope").length,30);
 const coverage=buildRequest(next.input,next.draft,"combined");
 assert.equal(coverage.plan.entities.referenceRepair,undefined);
 assert.ok(coverage.plan.entities.coverageRepair);
 const third=await executeFactActorTask({...resume(next.draft),callModel:async()=>response({entities:{parties:[{...partner,name:"Other distinct represented party",role:"opposition",seats:15,support:8}]}})});
 assert.equal(third.factDraft.complete,true,JSON.stringify(third.factDraft.draft.rejected.slice(-8)));
 assert.equal(third.factDraft.draft.patch.parties.length,4);
});

test("N055: detached review uses the same canonical ideology family and rejects unsupported IDs",async()=>{
 const source=details();source.scenario.id="n055-detached-family";
 const prepared=preparePoliticalActorReview({details:source,targets:["A"],fresh:true,evidencePolicy:"historical-comprehensive"});
 const run=await runPoliticalActorReview({prepared,maxModelCalls:1,callModel:async()=>response(fullExperimentReply())});
 const {openAuthorReviewSource,evaluateAuthorReview}=await import("./authorReviewDraft.js");
 const {detachedPoliticalEditorState,detachedPoliticalEditorChanges}=await import("../../GameUI/detachedPoliticalEditor.js");
 const opened=openAuthorReviewSource(run,"A"),initial=evaluateAuthorReview(opened),draft=detachedPoliticalEditorState(opened,initial.raw);
 const party=draft.parties[0];
 party.ideologyFamily="socialLiberalism";
 const ops=detachedPoliticalEditorChanges(opened,[],draft);
 assert.equal(ops.length,1);
 assert.equal(ops[0].field,"ideologyFamily");
 const final=evaluateAuthorReview(opened,ops);
 assert.equal(final.raw.parties[0].ideologyFamily,"socialLiberalism");
 assert.equal(final.raw.parties[0].ideology,initial.raw.parties[0].ideology);
 assert.deepEqual(final.raw.government,initial.raw.government);
 party.ideologyFamily="invalid-family";
 assert.throws(()=>evaluateAuthorReview(opened,detachedPoliticalEditorChanges(opened,[],draft)),/Invalid selected value/);
});
