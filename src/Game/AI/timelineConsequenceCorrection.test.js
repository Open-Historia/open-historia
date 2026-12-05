import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,normalizeEvents,applyEventImpactsToWorld} from "../../runtime/gameState.js";
import {getPoliticalProfile} from "../../runtime/politicalActors.js";
import {preparePoliticalClaimContext} from "./politicalImpactCompleteness.js";
import {settleOrders} from "./playerFocus.js";
import {createJumpBudget,SKIP_SPENDERS} from "./requestBudget.js";
import {advancePoliticalActorPreview} from "../../runtime/politicalEventPreview.js";
import {journalTurn,truncateTurn} from "./intervene.js";
const R="Russian Federation", V="Venezuela", id="custom-party-mwye7o7m";
const fixture=()=>normalizeWorldState({customRegions:true,ownerCodes:[R,V],polityOverrides:{[R]:{name:R,status:"active"},[V]:{name:V,status:"active"}},politicalActors:{byPolity:{[R]:{polityKey:R,politicalSystem:{type:"semi_presidential_republic",representation:"electoral"},government:{headOfState:"President",headOfGovernment:"Premier",form:"Republic",rulingPartyIds:["ruling"],legislatureSeats:100},parties:[{id:"ruling",name:"Ruling party",aliases:["shared"],support:{percent:50},seats:80},{id,name:"Yabloko",aliases:["shared"],support:{percent:2},seats:20}]},[V]:{polityKey:V,government:{form:"Republic",headOfState:"Other President"}}}}});
const pack=(op,polityKey,args)=>({op,polityKey,argsJson:JSON.stringify(args)});
const ev=(id,ops=[],extra={})=>({id,date:"2026-01-03",title:"Development "+id,description:"A concrete political development "+id+".",impacts:{politicalActorOps:ops},...extra});
const prepare=(events,politicalClaims)=>{const c={events,politicalClaims};return {candidate:c,claimContext:preparePoliticalClaimContext(c)};};
test("STATS9-004 incomplete political event preserves its citation but cannot settle its action, including journal replay",()=>{
 const e=ev("e1",[],{politicalOutcomeIncomplete:true,impacts:{actionIds:["a"]}});
 const actions=[{id:"a",kind:"action",status:"planned"},{id:"b",kind:"action",status:"planned"}];
 const other=ev("e2",[],{impacts:{actionIds:["b"]}});
 const stored=normalizeEvents([e,other]);
 assert.equal(stored[0].politicalOutcomeIncomplete,true);
 assert.deepEqual(stored[0].impacts.actionIds,["a"]);
 const settled=settleOrders(actions,stored,{round:2});
 assert.equal(settled[0].status,"planned");assert.equal(settled[0].overdue,true);assert.equal(settled[1].status,"resolved");
 const cut=truncateTurn(journalTurn({events:stored}),1,{originDate:"2026-01-01"}).result;
 assert.equal(settleOrders(actions,cut.events)[0].status,"planned");
});
test("STATS9-004 exact independent political correction is admitted; invalid unrelated group leaves original event and accepted sibling intact",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),before=JSON.stringify(w);
 const good=ev("e1",[pack("set-party-support",R,{partyId:"invented-id",percent:44})],{description:"Yabloko rises to 44 percent in polling."});
 const bad=ev("e2",[],{date:"2026-01-04",description:"A new Venezuelan president takes office."});
 const quiet=ev("e3",[pack("set-party-support",R,{partyId:"ruling",percent:55})],{date:"2026-01-05"});
 const {candidate,claimContext}=prepare([good,bad,quiet],"1~"+R+"~parties\n2~"+V+"~head-of-state");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 assert.equal(plan.targets.length,2,JSON.stringify(plan.targets.map(t=>t.eventId)));
 const out=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[
  {eventId:"e1",eventNumber:1,reason:"Exact canonical party named by the event.",politicalActorOps:[pack("set-party-support",R,{partyId:id,percent:44})]},
  {eventId:"e2",eventNumber:2,reason:"Wrong country.",politicalActorOps:[pack("replace-leader",R,{office:"headOfState",leader:"Wrong"})]}
 ],summary:"Partial correction"});
 assert.equal(out.applied,1,JSON.stringify(out));
 assert.deepEqual(good.impacts.politicalActorOps,[pack("set-party-support",R,{partyId:id,percent:44})]);
 assert.deepEqual(bad.impacts.politicalActorOps,[]);
 const after=advancePoliticalActorPreview(w,[good,quiet]);
 assert.equal(getPoliticalProfile(after,R).parties.find(p=>p.id===id).support.percent,44);
 assert.equal(getPoliticalProfile(after,R).parties.find(p=>p.id==="ruling").support.percent,55);
 assert.equal(JSON.stringify(w),before);
});
test("STATS9-004 complete candidate costs no correction; budget exhaustion and repeated attempts preserve original",async()=>{
 const {buildTimelineConsequencePlan,runTimelineConsequenceCorrection}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),s={};
 const quiet=prepare([ev("e1")],"");
 assert.equal(buildTimelineConsequencePlan(quiet.candidate,w,quiet.claimContext).targets.length,0);
 const missing=prepare([ev("e1")],"1~"+R+"~parties");
 const plan=buildTimelineConsequencePlan(missing.candidate,w,missing.claimContext);
 const budget=createJumpBudget({cap:3,only:SKIP_SPENDERS});budget.take("jump");budget.reserve("jump",1);
 let calls=0;
 const execute=async()=>{calls++;return {eventRepairs:[],summary:"Nothing safe"}};
 await runTimelineConsequenceCorrection({state:s,candidate:quiet.candidate,plan:buildTimelineConsequencePlan(quiet.candidate,w,quiet.claimContext),budget,execute});
 assert.equal(calls,0);
 await runTimelineConsequenceCorrection({state:s,candidate:missing.candidate,plan,budget,execute});
 assert.equal(calls,1);assert.equal(budget.spent,2);assert.equal(budget.reserved,1);
 await runTimelineConsequenceCorrection({state:s,candidate:missing.candidate,plan,budget,execute});
 assert.equal(calls,1);assert.equal(budget.spent,2);
});
test("STATS9-004 correction cannot overwrite an accepted party reading or repair stale input",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture();
 const e=ev("e1",[pack("set-party-support",R,{partyId:id,percent:5})]);
 const {candidate,claimContext}=prepare([e],"1~"+R+"~head-of-state");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 const response={eventRepairs:[{eventId:"e1",eventNumber:1,reason:"Complete succession.",politicalActorOps:[pack("replace-leader",R,{office:"headOfState",leader:"Successor"}),pack("set-party-support",R,{partyId:id,percent:55})]}],summary:"Repair"};
 const before=JSON.stringify(e);
 assert.equal(applyTimelineConsequenceResponse(candidate,plan,response).applied,0);
 assert.equal(JSON.stringify(e),before);
 e.description="Changed after request";
 response.eventRepairs[0].politicalActorOps.pop();
 assert.equal(applyTimelineConsequenceResponse(candidate,plan,response).applied,0);
});

test("a later complete citation resolves an outstanding Action without erasing the earlier incomplete source",()=>{
 const actions=[{id:"a",kind:"action",status:"planned",overdue:true}];
 const events=[ev("e1",[],{politicalOutcomeIncomplete:true,impacts:{actionIds:["a"]}}),
  ev("e2",[],{date:"2026-01-04",impacts:{actionIds:["a"]}})];
 assert.equal(settleOrders(actions,events,{round:2})[0].status,"resolved");
 assert.equal(events[0].politicalOutcomeIncomplete,true);
});

test("pressure scope requires explicit claims AND admitted actor writes; existing scope is never overridden",async()=>{
 const {recoverPoliticalEventConcerns}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),op=pack("set-party-support",R,{partyId:id,percent:5});
 const event=ev("e",[op],{impacts:{politicalActorOps:[op],politicalPressureSignals:[R+"~corruption~negative~minor~true"]}});
 const {claimContext}=prepare([event],"1~"+R+"~parties");
 assert.deepEqual(recoverPoliticalEventConcerns(event,w,claimContext,[]),[]);
 assert.deepEqual(recoverPoliticalEventConcerns(event,w,null,[op]),[]);
 assert.deepEqual(recoverPoliticalEventConcerns(event,w,claimContext,[op]),[R]);
 assert.deepEqual(event.concerns,[R]);
 event.concerns=[V];assert.deepEqual(recoverPoliticalEventConcerns(event,w,claimContext,[op]),[]);
 assert.deepEqual(event.concerns,[V]);
 delete event.concerns;event.audience=[R];
 assert.deepEqual(recoverPoliticalEventConcerns(event,w,claimContext,[op]),[]);
});

test("one correction can recover a political ID and an authored source binding on the same response",async()=>{
 const {buildTimelineConsequencePlan,runTimelineConsequenceCorrection}=await import("./timelineConsequenceCorrection.js");
 const {buildScriptedSlotBindingPlan}=await import("./scriptedEventSlots.js");
 const w=fixture(),event=ev("e",[pack("set-party-support",R,{partyId:"invented",percent:44})],{description:"Yabloko's support rises to forty-four percent."});
 const beat={id:"author",date:"2026-01-03",title:"New polling",text:"A new poll places Yabloko at forty-four percent."};
 const {candidate,claimContext}=prepare([event],"1~"+R+"~parties");
 const bindingPlan=buildScriptedSlotBindingPlan(candidate.events,[beat]);
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext,{bindingPlan});
 const budget=createJumpBudget({cap:3,only:SKIP_SPENDERS});budget.take("jump");
 let calls=0;
 const out=await runTimelineConsequenceCorrection({state:{},candidate,plan,budget,execute:async()=>{calls++;return {
  eventRepairs:[{eventId:"e",eventNumber:1,reason:"Exact canonical party.",politicalActorOps:[pack("set-party-support",R,{partyId:id,percent:44})]}],
  bindings:[{beatId:beat.id,eventId:event.id,beatEvidence:beat.text,eventEvidence:event.description,reason:"Same polling result."}],summary:"Recovered two consequences."
 };}});
 assert.equal(out.applied,1,JSON.stringify(out));assert.equal(out.bindings.length,1);
 assert.equal(calls,1);assert.equal(budget.spent,2);assert.equal(event.scriptedBeat,beat.id);
});

test("cancelled or exhausted correction does not change original events",async()=>{
 const {buildTimelineConsequencePlan,runTimelineConsequenceCorrection}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),e=ev("e",[]);
 const {candidate,claimContext}=prepare([e],"1~"+R+"~head-of-state");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext),before=JSON.stringify(candidate);
 const response={eventRepairs:[{eventId:"e",eventNumber:1,reason:"Successor.",politicalActorOps:[pack("replace-leader",R,{office:"headOfState",leader:"Successor"})]}],summary:"Repair"};
 const exhausted=createJumpBudget({cap:1,only:SKIP_SPENDERS});exhausted.take("jump");
 assert.equal((await runTimelineConsequenceCorrection({state:{},candidate,plan,budget:exhausted,execute:async()=>{throw Error("must not call")}})).attempted,false);
 const budget=createJumpBudget({cap:3,only:SKIP_SPENDERS}),controller=new AbortController();
 await assert.rejects(runTimelineConsequenceCorrection({state:{},candidate,plan,budget,signal:controller.signal,execute:async()=>{controller.abort();return response;}}));
 assert.equal(JSON.stringify(candidate),before);
});


test("reference-only recovery requires a uniquely named source entity, not just another valid ID",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture();
 for(const [oldToken,description,replacement,expected] of [
  ["invented-id","Yabloko's support rises in polling.","ruling",0],
  ["invented-id","Yabloko's support rises in polling.",id,1],
  ["invented-id","The opposition gains support.",id,0],
  ["invented-id","Yablokovich gains support.",id,0],
  ["invented-id","Yabloko and Ruling party gain support.",id,0],
  ["shared","The shared alias is used without identifying the party.",id,0],
  ["shared","Yabloko gains support.",id,1],
 ]){
  const e=ev("e",[pack("set-party-support",R,{partyId:oldToken,percent:44})],{description});
  const {candidate,claimContext}=prepare([e],"1~"+R+"~parties");
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  const before=JSON.stringify(e);
  const outcome=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Exact canonical party.",politicalActorOps:[pack("set-party-support",R,{partyId:replacement,percent:44})]}],summary:"Reference repair"});
  assert.equal(outcome.applied,expected,JSON.stringify({oldToken,description,replacement,outcome}));
  if(!expected)assert.equal(JSON.stringify(e),before);
 }
});

test("STATS9 P05: missing party identity is repairable only with exact source evidence and unchanged non-reference fields",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),patch={publicPriorities:["Mobilized for the campaign."]};
 for(const [description,partyId,changed,expected] of [
  ["Yabloko mobilizes for the campaign.",id,false,1],
  ["Yabloko mobilizes for the campaign.","ruling",false,0],
  ["Yabloko mobilizes for the campaign.",id,true,0],
  ["Yabloko and Ruling party mobilize.",id,false,0],
  ["The opposition mobilizes.",id,false,0],
 ]){
  const e=ev("e",[pack("update-party",R,{patch})],{description});
  const {candidate,claimContext}=prepare([e],"1~"+R+"~party-policy");
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  assert.equal(plan.targets.length,1);
  const op=pack("update-party",R,{partyId,patch:changed?{publicPriorities:["Unrelated position"]}:patch});
  const before=JSON.stringify(e);
  const out=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete existing party reference.",politicalActorOps:[op]}],summary:"Repair"});
  assert.equal(out.applied,expected,JSON.stringify({description,partyId,changed,out}));
  if(!expected)assert.equal(JSON.stringify(e),before);
 }
});

test("STATS9 P05: reference recovery does not turn a description into a public policy claim",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),patch={publicDescription:"Mobilized for the campaign."};
 const e=ev("e",[pack("update-party",R,{patch})],{description:"Yabloko mobilizes for the campaign."});
 const {candidate,claimContext}=prepare([e],"1~"+R+"~party-policy");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 const before=JSON.stringify(e);
 const result=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete existing party reference.",politicalActorOps:[pack("update-party",R,{partyId:id,patch})]}],summary:"Repair"});
 assert.equal(result.applied,0);
 assert.match(result.rejected[0].reason,/Schedule\/policy/);
 assert.equal(JSON.stringify(e),before);
});

test("STATS9 P05: an intra-turn presidential election resolution gap reaches the bounded correction even without a declared claim",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),gov=getPoliticalProfile(w,R).government;
 gov.nextElection="14th March 2030";
 const schedule={status:"scheduled",kind:"presidential",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
 const first=ev("announcement",[pack("set-government",R,{patch:{nextElection:schedule}})],{date:"2026-01-23"});
 const next={status:"scheduled",kind:"presidential",earliestDate:"2031-03-14",latestDate:"2031-03-14"};
 const second=ev("result",[pack("set-government",R,{patch:{nextElection:next}}),
  pack("replace-leader",R,{office:"headOfState",leader:"President"})],{date:"2026-01-31",description:"The president wins the scheduled election."});
 const {candidate,claimContext}=prepare([first,second],"");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 assert.deepEqual(plan.targets.map(t=>t.eventId),["result"]);
 const payload={eventRepairs:[],electionRepairs:[{eventId:"result",eventNumber:2,operationNumber:1,argsJson:JSON.stringify({
  nextElection:next,electionResolution:{id:"election:head-of-state:2026-01-31..2026-01-31",outcome:"held",kind:"presidential",reason:"The scheduled election was held."}
 })}],summary:"Close the actual held obligation."};
 const out=applyTimelineConsequenceResponse(candidate,plan,payload);
 assert.equal(out.applied,1,JSON.stringify(out));
 const after=advancePoliticalActorPreview(w,[{...first,impacts:{politicalActorOps:[pack("set-government",R,{
  patch:{nextElection:{...schedule,kind:"head-of-state",reason:"Superseded by an explicitly scheduled earlier election."}},
  electionResolution:{id:"election:unspecified:2030-03-14..2030-03-14",kind:"head-of-state",outcome:"superseded",reason:"Superseded by an explicitly scheduled earlier election."}
 })]}},second]);
 assert.equal(getPoliticalProfile(after,R).government.nextElection.earliestDate,"2031-03-14");
 assert.equal(gov.nextElection,"14th March 2030");
});

test("STATS9 P05: exact refused held result may recover blank reason and absent successor without changing any decision",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const schedule={status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31",reason:"Snap election announced"};
 const res={id:"election:head-of-state:2026-01-31..2026-01-31",outcome:"held",kind:"head-of-state",reason:""};
 const patch={form:"Republic",ideology:"Existing policy"};
 const replacement={patch,electionResolution:{...res,reason:"The incumbent won the scheduled election."}};
 const cases=[
  {name:"exact",expected:1},
  {name:"different patch",reply:{...replacement,patch:{...patch,ideology:"Unrelated policy"}}},
  {name:"unrelated original change",sourcePatch:{...patch,ideology:"Unrelated policy"},reply:{...replacement,patch:{...patch,ideology:"Unrelated policy"}}},
  {name:"different kind",reply:{...replacement,electionResolution:{...replacement.electionResolution,kind:"legislative"}}},
  {name:"different id",reply:{...replacement,electionResolution:{...replacement.electionResolution,id:"election:head-of-state:2030-01-31..2030-01-31"}}},
  {name:"different result",reply:{...replacement,electionResolution:{...replacement.electionResolution,outcome:"superseded"}}},
  {name:"invented next date",reply:{...replacement,patch:{...patch,nextElection:{...schedule,earliestDate:"2030-01-31",latestDate:"2030-01-31"}}}},
  {name:"wrong actor",polity:V},
  {name:"early",date:"2026-01-23"},
  {name:"stale obligation",prior:{...schedule,earliestDate:"2026-02-01",latestDate:"2026-02-01"}},
  {name:"blank repaired reason",reply:{...replacement,electionResolution:{...res,reason:" "}}},
  {name:"long repaired reason",reply:{...replacement,electionResolution:{...res,reason:"x".repeat(501)}}},
  {name:"different original outcome",source:{...res,outcome:"deferred"}},
  {name:"nonblank original reason",source:{...res,reason:"Existing provenance"}},
  {name:"extra operation",extra:[pack("set-party-support",R,{partyId:id,percent:99})]},
  {name:"explicit null successor",sourcePatch:{...patch,nextElection:null}},
  {name:"duplicate source",duplicate:true},
  {name:"wrong event",eventId:"wrong"},
 ];
 for(const c of cases){
  const w=fixture();const gov=getPoliticalProfile(w,R).government;gov.nextElection=c.prior??schedule;gov.ideology=patch.ideology;
  const old=pack("set-government",R,{patch:c.sourcePatch??patch,electionResolution:c.source??res});
  const leader=pack("replace-leader",R,{office:"headOfState",leader:"President"});
  const e=ev("held",[old,leader,...(c.duplicate?[old]:[])],{date:c.date??"2026-01-31",description:"The incumbent won the scheduled election."});
  const {candidate,claimContext}=prepare([e],"1~"+R+"~head-of-state");
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  const before=JSON.stringify(e),worldBefore=JSON.stringify(w);
  const out=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:c.eventId??e.id,eventNumber:1,reason:"Recover explicit held resolution.",politicalActorOps:[pack("set-government",c.polity??R,c.reply??replacement),...(c.extra??[])]}],summary:"Repair"});
  assert.equal(out.applied,c.expected??0,JSON.stringify({name:c.name,out}));
  assert.equal(JSON.stringify(w),worldBefore);
  if(!c.expected){assert.equal(JSON.stringify(e),before);continue;}
  assert.equal(e.impacts.politicalActorOps.length,2);
  assert.deepEqual(e.impacts.politicalActorOps[1],leader);
  const fixed=JSON.parse(e.impacts.politicalActorOps[0].argsJson);
  assert.deepEqual({...fixed.electionResolution,reason:""},res);
  assert.equal(fixed.electionResolution.reason,"Election explicitly reported held in the source event.");
  assert.deepEqual({...fixed.patch,nextElection:undefined},{...patch,nextElection:undefined});
  assert.equal(fixed.patch.nextElection.status,"unknown");
  assert.equal(fixed.patch.nextElection.kind,"unspecified");
  assert.equal(Object.hasOwn(fixed.patch.nextElection,"earliestDate"),false);
  const after=advancePoliticalActorPreview(w,[e]);
  assert.equal(getPoliticalProfile(after,R).government.nextElection.status,"unknown");
 }
});

test("STATS9 P05: reason restoration cannot invalidate a later independently accepted resolution",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),gov=getPoliticalProfile(w,R).government;
 gov.nextElection={status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31",reason:"Snap election announced"};
 const res={id:"election:head-of-state:2026-01-31..2026-01-31",outcome:"held",kind:"head-of-state",reason:""};
 const patch={form:"Republic"};
 const e=ev("held",[pack("set-government",R,{patch,electionResolution:res}),pack("replace-leader",R,{office:"headOfState",leader:"President"})],{date:"2026-01-31"});
 const later=ev("certified",[pack("set-government",R,{patch:{nextElection:{status:"unknown",kind:"unspecified",reason:"Successor not set"}},electionResolution:{...res,reason:"Certified result"}}),pack("replace-leader",R,{office:"headOfState",leader:"President"})],{date:"2026-02-01"});
 const {candidate,claimContext}=prepare([e,later],"1~"+R+"~head-of-state");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 assert.deepEqual(plan.targets.map(t=>t.eventId),["held"]);
 const before=JSON.stringify(candidate),worldBefore=JSON.stringify(w);
 const out=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Recover explicit held resolution.",politicalActorOps:[pack("set-government",R,{patch,electionResolution:{...res,reason:"Held result"}})]}],summary:"Repair"});
 assert.equal(out.applied,0);
 assert.match(out.rejected[0].reason,/invalidate an independently admitted later operation/);
 assert.equal(JSON.stringify(candidate),before);
 assert.equal(JSON.stringify(w),worldBefore);
});

test("STATS9 P05: explicit held legacy result can receive a bounded, evidenced legislative completion without changing accepted peers",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const res={id:"election:unspecified:2026-01-31..2026-01-31",outcome:"held",kind:"unspecified",reason:"General election result"};
 const chamber="National Assembly",description="The Ruling party retains a majority in the National Assembly after the general election.";
 const sourcePatch={form:"Republic"};
 const resolution={...res,kind:"legislative"};
 const nextElection={status:"unknown",kind:"unspecified",reason:"Next election schedule was not established by this result."};
 const makeReply=(e,changes={})=>({eventId:e.id,eventNumber:1,operationNumber:2,argsJson:JSON.stringify({electionResolution:resolution,nextElection,resultEvidence:"The Ruling party retains a majority in the National Assembly",majorityPartyIds:["ruling"],...changes})});
 const seats=[pack("update-party",R,{partyId:"ruling",patch:{seats:65}}),pack("update-party",R,{partyId:id,patch:{seats:30}})];
 for(const c of [
  {name:"complete",expected:1},
  {name:"no evidence",reply:{resultEvidence:""}},
  {name:"fabricated evidence",reply:{resultEvidence:"Won a majority in the National Assembly"}},
  {name:"not the chamber",reply:{resultEvidence:"after the general election."}},
  {name:"wrong kind",reply:{electionResolution:{...resolution,kind:"head-of-state"}}},
  {name:"wrong obligation",reply:{electionResolution:{...resolution,id:"election:unspecified:2027-01-31..2027-01-31"}}},
  {name:"changed reason",reply:{electionResolution:{...resolution,reason:"Other event"}}},
  {name:"invented date",reply:{nextElection:{status:"scheduled",kind:"legislative",earliestDate:"2030-01-01",latestDate:"2030-01-01"}}},
  {name:"missing party",ops:[seats[0]]},
  {name:"duplicate party",ops:[seats[0],seats[0],seats[1]]},
  {name:"over capacity",ops:[pack("update-party",R,{partyId:"ruling",patch:{seats:80}}),seats[1]]},
  {name:"unrelated field",ops:[pack("update-party",R,{partyId:"ruling",patch:{seats:65,ideology:"Unrelated"}}),seats[1]]},
  {name:"unrelated strategy",ops:[...seats,pack("set-strategy",R,{patch:{goals:["Unrelated"]}})]},
  {name:"unknown party",ops:[seats[0],pack("update-party",R,{partyId:"invented",patch:{seats:30}})]},
  {name:"wrong actor",ops:[seats[0],pack("update-party",V,{partyId:id,patch:{seats:30}})]},
  {name:"wrong operation",operationNumber:1},
  {name:"unrelated original field",patch:{form:"Different constitution"}},
  {name:"stale obligation",prior:"1st February 2026"},
  {name:"too early",date:"2026-01-23"},
  {name:"chamber absent",description:"The governing party wins the election."},
  {name:"explicit executive claim",claims:"head-of-state"},
  {name:"explicit extras",extras:true},
  {name:"typed incompatible obligation",prior:{status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"}},
 ]){
  const w=fixture(),g=getPoliticalProfile(w,R).government;
  g.legislature=chamber;g.nextElection=c.prior??"31st January 2026";
  if(c.extras)g.legislatureVacancies=0;
  const leader=pack("replace-leader",R,{office:"headOfGovernment",leader:"Premier"});
  const old=pack("set-government",R,{patch:c.patch??sourcePatch,electionResolution:res});
  const e=ev("held",[leader,old],{description:c.description??description,date:c.date??"2026-01-31"});
  const {candidate,claimContext}=prepare([e],"1~"+R+"~"+(c.claims??"government"));
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  if(c.expected){
   const block=JSON.parse(plan.userMessage).politicalTargets[0];
   assert.equal(block.heldLegislativeResult.operationNumber,2);
   assert.equal(block.heldLegislativeResult.obligation.id,res.id);
  }
  const before=JSON.stringify(e),worldBefore=JSON.stringify(w);
  const out=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete the fixed result.",politicalActorOps:c.ops??seats}],electionRepairs:[{...makeReply(e,c.reply),operationNumber:c.operationNumber??2}],summary:"Legislative result"});
  assert.equal(out.applied,c.expected??0,JSON.stringify({name:c.name,out}));
  assert.equal(JSON.stringify(w),worldBefore);
  if(!c.expected){assert.equal(JSON.stringify(e),before);continue;}
  assert.deepEqual(e.impacts.politicalActorOps[0],leader);
  const after=getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R);
  assert.equal(after.government.nextElection.status,"unknown");
  assert.deepEqual(after.parties.map(p=>p.seats),[65,30]);
  assert.equal(after.government.legislatureSeats,100);
  assert.equal(after.government.form,"Republic");
 }
});

test("STATS9 P05: legislative completion guidance and full roster appear only on an eligible repair target",async()=>{
 const {buildTimelineConsequencePlan}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),actor=getPoliticalProfile(w,R);
 const normal=prepare([ev("normal",[])],"1~"+R+"~head-of-state");
 assert.ok(!buildTimelineConsequencePlan(normal.candidate,w,normal.claimContext).systemPrompt.includes("heldLegislativeResult"));
 actor.government.legislature="National Assembly";actor.government.nextElection="31st January 2026";
 for(let i=0;i<13;i++)actor.parties.push({id:"party-"+i,name:"Party "+i,seats:0});
 const e=ev("held",[pack("set-government",R,{patch:{form:"Republic"},electionResolution:{id:"election:unspecified:2026-01-31..2026-01-31",kind:"unspecified",outcome:"held",reason:"Result"}})],{date:"2026-01-31",description:"A legislative result was recorded for the National Assembly."});
 const c=prepare([e],"1~"+R+"~government");
 const plan=buildTimelineConsequencePlan(c.candidate,w,c.claimContext);
 const target=JSON.parse(plan.userMessage).politicalTargets[0].heldLegislativeResult;
 assert.equal(target.priorPartyRows.length,15);
 assert.deepEqual(target.priorPartyRows.map(p=>p.id),target.partyIds);
 assert.equal(target.priorPartyRows.at(-1).name,"Party 12");
 assert.ok(plan.systemPrompt.includes("heldLegislativeResult"));
});

test("STATS9 P05: typed held result without seats reaches bounded correction, preserving exact successor and independent peers",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse,runTimelineConsequenceCorrection}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),g=getPoliticalProfile(w,R).government;
 g.legislature="National Assembly";g.nextElection={status:"scheduled",kind:"legislative",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
 const res={id:"election:legislative:2026-01-31..2026-01-31",kind:"legislative",outcome:"held",reason:"General election result"};
 const successor={status:"scheduled",kind:"legislative",earliestDate:"2030-01-31",latestDate:"2030-01-31",reason:"Next regular election"};
 const held=pack("set-government",R,{patch:{nextElection:successor},electionResolution:res});
 const support=pack("set-party-support",R,{partyId:"ruling",percent:55});
 const independent=pack("replace-leader",V,{office:"headOfState",leader:"Independent successor"});
 const seats=[pack("update-party",R,{partyId:"ruling",patch:{seats:70}}),pack("update-party",R,{partyId:id,patch:{seats:25}})];
 const e=ev("held",[support,held,independent],{date:"2026-01-31"});
 const {candidate,claimContext}=prepare([e],"");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 const block=JSON.parse(plan.userMessage).politicalTargets[0];
 assert.equal(block.heldLegislativeResult.operationNumber,2);
 assert.equal(block.heldLegislativeResult.resolution.kind,"legislative");
 assert.deepEqual(block.heldLegislativeResult.successor,successor);
 const before=JSON.stringify(e),worldBefore=JSON.stringify(w);
 const good={eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete existing result.",politicalActorOps:seats}],electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:2,argsJson:JSON.stringify({nextElection:successor,electionResolution:res,resultEvidence:"",majorityPartyIds:[]})}],summary:"Result"};
 const bad=[
  {...good,eventRepairs:[{...good.eventRepairs[0],politicalActorOps:[seats[0]]}]},
  {...good,eventRepairs:[{...good.eventRepairs[0],politicalActorOps:[...seats,pack("set-party-support",R,{partyId:"ruling",percent:99})]}]},
  {...good,electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:2,argsJson:JSON.stringify({nextElection:{...successor,earliestDate:"2031-01-31"},electionResolution:res})}]},
 ];
 for(const response of bad){
  assert.equal(applyTimelineConsequenceResponse(candidate,plan,response).applied,0);
  assert.equal(JSON.stringify(e),before);
 }
 const exhausted=createJumpBudget({cap:1,only:SKIP_SPENDERS});exhausted.take("jump");
 const notRun=await runTimelineConsequenceCorrection({state:{},candidate,plan,budget:exhausted,execute:()=>{throw Error("Unexpected request");}});
 assert.equal(notRun.attempted,false);
 assert.equal(JSON.stringify(e),before);
 const out=applyTimelineConsequenceResponse(candidate,plan,good);
 assert.equal(out.applied,1,JSON.stringify(out));
 assert.deepEqual(e.impacts.politicalActorOps,[support,held,independent,...seats]);
 const next=advancePoliticalActorPreview(w,[e]),a=getPoliticalProfile(next,R);
 assert.deepEqual(a.government.nextElection,successor);
 assert.deepEqual(a.parties.map(p=>p.seats),[70,25]);
 assert.equal(a.parties[0].support.percent,55);
 assert.equal(JSON.stringify(w),worldBefore);
});

test("STATS9 P05: exact typed held result may restore an omitted successor and known extras, but cannot exceed capacity",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),g=getPoliticalProfile(w,R).government;
 getPoliticalProfile(w,R).parties[1].seats=15;
 g.legislature="Assembly";g.legislatureVacancies=0;g.nextElection={status:"scheduled",kind:"legislative",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
 const held=pack("set-government",R,{patch:{legislatureVacancies:5},electionResolution:{id:"election:legislative:2026-01-31..2026-01-31",kind:"legislative",outcome:"held",reason:"Election result"}});
 const e=ev("held",[held],{date:"2026-01-31"});
 const {candidate,claimContext}=prepare([e],"1~"+R+"~legislative-election-result");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 const target=JSON.parse(plan.userMessage).politicalTargets[0].heldLegislativeResult;
 assert.equal(target.successor.status,"unknown");
 const reply=(a,b)=>({eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Result",politicalActorOps:[pack("update-party",R,{partyId:"ruling",patch:{seats:a}}),pack("update-party",R,{partyId:id,patch:{seats:b}})]}],electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:1,argsJson:JSON.stringify({nextElection:target.successor,electionResolution:target.resolution,resultEvidence:"",majorityPartyIds:[]})}],summary:"Result"});
 const before=JSON.stringify(e);
 assert.equal(applyTimelineConsequenceResponse(candidate,plan,reply(70,30)).applied,0);
 assert.equal(JSON.stringify(e),before);
 assert.equal(applyTimelineConsequenceResponse(candidate,plan,reply(70,25)).applied,1);
 const a=getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R);
 assert.equal(a.government.legislatureVacancies,5);
 assert.equal(a.government.nextElection.status,"unknown");
 assert.deepEqual(a.parties.map(p=>p.seats),[70,25]);
});

test("STATS9 live: held unspecified legacy result with an explicit successor reaches the same bounded legislative repair",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),g=getPoliticalProfile(w,R).government;
 g.legislature="National Assembly";g.nextElection="31st January 2026";
 const resolution={id:"election:unspecified:2026-01-31..2026-01-31",kind:"unspecified",outcome:"held",reason:"General election"};
 const successor={status:"scheduled",kind:"unspecified",earliestDate:"2029-01-31",latestDate:"2029-01-31"};
 const description="The Ruling party secured enough seats in the National Assembly to retain its majority after the election.";
 const held=pack("set-government",R,{patch:{nextElection:successor},electionResolution:resolution});
 const e=ev("held",[held],{date:"2026-01-31",description});
 const {candidate,claimContext}=prepare([e],"");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 const target=JSON.parse(plan.userMessage).politicalTargets[0].heldLegislativeResult;
 assert.deepEqual(target.providedSuccessor,successor);
 assert.equal(target.operationNumber,1);
 assert.ok(plan.systemPrompt.includes("providedSuccessor"));
 const seats=[pack("update-party",R,{partyId:"ruling",patch:{seats:65}}),pack("update-party",R,{partyId:id,patch:{seats:30}})];
 const reply=changes=>({eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete existing result.",politicalActorOps:seats}],electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:1,argsJson:JSON.stringify({electionResolution:{...resolution,kind:"legislative"},nextElection:successor,resultEvidence:"The Ruling party secured enough seats in the National Assembly to retain its majority",majorityPartyIds:["ruling"],...changes})}],summary:"Result"});
 const before=JSON.stringify(e),worldBefore=JSON.stringify(w);
 for(const c of [
  {nextElection:{...successor,earliestDate:"2030-01-31",latestDate:"2030-01-31"}},
  {nextElection:{...successor,kind:"legislative"}},
  {nextElection:{status:"unknown",kind:"unspecified",reason:"Not established"}},
  {resultEvidence:"The coalition won."},
  {electionResolution:{...resolution,kind:"head-of-state"}}
 ]){
  assert.equal(applyTimelineConsequenceResponse(candidate,plan,reply(c)).applied,0);
  assert.equal(JSON.stringify(e),before);
 }
 assert.equal(applyTimelineConsequenceResponse(candidate,plan,reply({})).applied,1);
 const a=getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R);
 assert.deepEqual(a.government.nextElection,successor);
 assert.deepEqual(a.parties.map(p=>p.seats),[65,30]);
 assert.equal(JSON.stringify(w),worldBefore);
});

test("STATS9 live: matching OpenAI terminal consequence calls retain all addressed groups",async()=>{
 const fs=await import("node:fs/promises");
 const source=await fs.readFile(new URL("./main.jsx",import.meta.url),"utf8");
 const start=source.indexOf("function extractOpenAIToolInput("),end=source.indexOf("function extractOpenAIToolRaw(",start);
 assert.ok(start>=0&&end>start);
 const {TIMELINE_CONSEQUENCE_CORRECTION_TOOL:tool}=await import("./timelineConsequenceCorrection.js");
 // Execute the actual small transport seam with only its named dependencies.
 // No provider request, renderer or browser state.
 const deps=await import("./politicalWorldV2/stagedActorContract.js");
 const collector=source.includes("collectTimelineConsequenceToolCalls(")?
  (await import("./timelineConsequenceWire.js")).collectTimelineConsequenceToolCalls:null;
 const extract=Function("isPoliticalActorTool","collectPoliticalActorToolCalls","collectTimelineConsequenceToolCalls","TIMELINE_CONSEQUENCE_TOOL_NAME",source.slice(start,end)+"\nreturn extractOpenAIToolInput;")(deps.isPoliticalActorTool,deps.collectPoliticalActorToolCalls,collector,tool.name);
 const row=(eventId,eventNumber,politicalActorOps)=>({eventId,eventNumber,politicalActorOps,reason:"Result"});
 const a=row("e1",1,[pack("replace-leader",R,{office:"headOfState",leader:"Successor"})]);
 const b=row("e2",2,[pack("replace-leader",V,{office:"headOfState",leader:"Other Successor"})]);
 const call=(value,name=tool.name)=>({function:{name,arguments:typeof value==="string"?value:JSON.stringify(value)}});
 const data=(calls)=>({choices:[{message:{tool_calls:calls}}]});
 const first={eventRepairs:[a],summary:"A"},second={eventRepairs:[b],summary:"B"};
 const calls=[call(first),call({eventRepairs:[],summary:"Ignore"},"unrelated"),call(second)];
 const out=extract(data(calls),tool);
 assert.deepEqual(out.eventRepairs,[a,b]);
 const w=fixture(),{candidate,claimContext}=prepare([ev("e1"),ev("e2")],"1~"+R+"~head-of-state\n2~"+V+"~head-of-state");
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 assert.equal(applyTimelineConsequenceResponse(candidate,plan,out).applied,2);
 assert.equal(extract(data([call(first)]),tool).summary,"A");
 assert.equal(extract(data([call(first,"unrelated")]),tool),null);
 // Other structured tasks keep their first-match behavior.
 const other={name:"other"};
 assert.deepEqual(extract(data([call(first,"other"),call(second,"other")]),other),first);
});

test("STATS9 live: split terminal submissions remain bounded and conflicting event groups cannot win by order",async()=>{
 const {collectTimelineConsequenceToolCalls:collect}=await import("./timelineConsequenceWire.js");
 const {TIMELINE_CONSEQUENCE_CORRECTION_TOOL:tool,buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const call=(value)=>({function:{name:tool.name,arguments:value}});
 const row=(eventId,eventNumber,polityKey,leader)=>({eventId,eventNumber,reason:"Result",politicalActorOps:[pack("replace-leader",polityKey,{office:"headOfState",leader})]});
 const a=row("e1",1,R,"Successor"),b=row("e2",2,V,"Other Successor");
 const first={eventRepairs:[a],summary:"A"},second={eventRepairs:[b],summary:"B"};
 const conflict={eventRepairs:[row("e1",1,R,"Conflicting successor")],summary:"Conflict"};
 const w=fixture(),{candidate,claimContext}=prepare([ev("e1"),ev("e2")],"1~"+R+"~head-of-state\n2~"+V+"~head-of-state");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext),before=JSON.stringify(candidate),worldBefore=JSON.stringify(w);
 for(const invalid of ["{broken",{eventRepairs:[],summary:"",unknown:1},{eventRepairs:[],summary:"",electionRepairs:null},{eventRepairs:Array(8).fill(a),summary:""},{eventRepairs:[],summary:"",bindings:Array(9).fill({})},{eventRepairs:[],summary:"",electionRepairs:Array(13).fill({})}]){
  const merged=collect([call(first),call(invalid)],tool);
  assert.ok(merged.transportError);
  const out=applyTimelineConsequenceResponse(candidate,plan,merged);
  assert.equal(out.applied,0);
  assert.ok(out.error);
  assert.equal(JSON.stringify(candidate),before);
 }
 assert.ok(collect(Array(29).fill(call({eventRepairs:[],summary:""})),tool).transportError);
 const election={eventId:"e1",eventNumber:1,operationNumber:1,argsJson:"{}"};
 const binding={eventId:"e1",beatId:"beat",eventEvidence:"source",beatEvidence:"source",reason:"Proof"};
 const merged=collect([call({...first,electionRepairs:[election]}),call({...second,bindings:[binding]})],tool);
 assert.deepEqual(merged.eventRepairs,[a,b]);
 assert.deepEqual(merged.electionRepairs,[election]);
 assert.deepEqual(merged.bindings,[binding]);
 const out=applyTimelineConsequenceResponse(candidate,plan,collect([call(first),call(second),call(conflict)],tool));
 assert.equal(out.applied,1,JSON.stringify(out));
 assert.ok(out.rejected.some(r=>r.eventId==="e1"));
 assert.deepEqual(candidate.events[0].impacts.politicalActorOps,[]);
 assert.deepEqual(candidate.events[1].impacts.politicalActorOps,b.politicalActorOps);
 assert.equal(JSON.stringify(w),worldBefore);
});

test("STATS9 omitted legislative resolution uses an exact existing government anchor without replacing its fields",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),g=getPoliticalProfile(w,R).government;
 g.legislature="National Assembly";g.nextElection="31st January 2026";
 const prior=pack("set-government",R,{patch:{form:"Republic",ideology:"Existing policy"}});
 const peer=pack("set-party-support",V,{partyId:"absent",percent:44});
 const description="The election returned a new majority of seats in the National Assembly.";
 const e=ev("held",[prior],{date:"2026-01-31",description});
 const {candidate,claimContext}=prepare([e],"1~"+R+"~legislative-election-result,government");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 const t=JSON.parse(plan.userMessage).politicalTargets[0].omittedHeldResult;
 assert.equal(t.operationNumber,1);
 assert.equal(t.kind,"legislative");
 assert.equal(t.obligation.id,"election:unspecified:2026-01-31..2026-01-31");
 const successor={status:"unknown",kind:"unspecified",reason:"Next election schedule was not established by this result."};
 const resolution={id:t.obligation.id,kind:t.kind,outcome:"held",reason:"Election result"};
 const seats=[pack("update-party",R,{partyId:"ruling",patch:{seats:65}}),pack("update-party",R,{partyId:id,patch:{seats:30}})];
 const reply=(args={},ops=seats,n=1)=>({eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Result",politicalActorOps:ops}],electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:n,argsJson:JSON.stringify({electionResolution:resolution,nextElection:successor,resultEvidence:description,majorityPartyIds:[],...args})}],summary:"Result"});
 const before=JSON.stringify(e),worldBefore=JSON.stringify(w);
 for(const bad of [
  reply({electionResolution:{...resolution,id:"election:unspecified:2026-01-30..2026-01-30"}}),
  reply({electionResolution:{...resolution,kind:"head-of-state"}}),
  reply({electionResolution:{...resolution,outcome:"deferred"}}),
  reply({nextElection:{status:"scheduled",kind:"legislative",earliestDate:"2030-01-31",latestDate:"2030-01-31"}}),
  reply({resultEvidence:"The election ... National Assembly."}),
  reply({},[seats[0]]),reply({},[...seats,peer]),reply({},seats,2),
  reply({},[seats[0],pack("update-party",R,{partyId:id,patch:{seats:40}})]),
  reply({},[...seats,pack("set-government",R,{patch:{ideology:"Different"}})])
 ]){
  assert.equal(applyTimelineConsequenceResponse(candidate,plan,bad).applied,0);
  assert.equal(JSON.stringify(e),before);
 }
 assert.equal(applyTimelineConsequenceResponse(candidate,plan,reply()).applied,1);
 assert.deepEqual(e.impacts.politicalActorOps[0],prior);
 const a=getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R);
 assert.deepEqual(a.government.nextElection,successor);
 assert.deepEqual(a.parties.map(p=>p.seats),[65,30]);
 assert.equal(a.government.ideology,"Existing policy");
 assert.equal(JSON.stringify(w),worldBefore);
});
test("STATS9 omitted typed executive result requires an explicit matching office and exact source evidence",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),g=getPoliticalProfile(w,R).government;
 g.nextElection={status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
 const prior=pack("set-government",R,{patch:{form:"Republic"}});
 const other=pack("replace-leader",R,{office:"headOfGovernment",leader:"Premier"});
 const description="The electoral commission declared President the winner of the presidential election.";
 const e=ev("held",[prior,other],{date:"2026-01-31",description});
 const {candidate,claimContext}=prepare([e],"1~"+R+"~head-of-state,government");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 const t=JSON.parse(plan.userMessage).politicalTargets[0].omittedHeldResult;
 assert.equal(t.kind,"head-of-state");
 const successor={status:"unknown",kind:"unspecified",reason:"Next election schedule was not established by this result."};
 const resolution={id:t.obligation.id,kind:t.kind,outcome:"held",reason:"Result"};
 const op=pack("replace-leader",R,{office:"headOfState",leader:"President"});
 const reply=(ops=[op],args={})=>({eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Result",politicalActorOps:ops}],electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:1,argsJson:JSON.stringify({electionResolution:resolution,nextElection:successor,resultEvidence:description,...args})}],summary:"Result"});
 const before=JSON.stringify(e);
 for(const bad of [reply([pack("replace-leader",R,{office:"headOfGovernment",leader:"President"})]),reply([pack("replace-leader",R,{office:"headOfState",leader:"Not in source"})]),reply([op,pack("update-party",R,{partyId:id,patch:{seats:5}})]),reply([op],{resultEvidence:"Not in source"}),reply([])]){
  assert.equal(applyTimelineConsequenceResponse(candidate,plan,bad).applied,0);
  assert.equal(JSON.stringify(e),before);
 }
 assert.equal(applyTimelineConsequenceResponse(candidate,plan,reply()).applied,1);
 assert.deepEqual(e.impacts.politicalActorOps.slice(0,2),[prior,other]);
 const a=getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R);
 assert.deepEqual(a.government.nextElection,successor);
 assert.deepEqual(a.parties.map(p=>p.seats),[80,20]);
 assert.equal(a.government.headOfState,"President");
 assert.equal(a.government.headOfGovernment,"Premier");
});

test("STATS9 omitted result target is unavailable for ambiguous or already-complete election state",async()=>{
 const {buildTimelineConsequencePlan}=await import("./timelineConsequenceCorrection.js");
 const date="2026-01-31",desc="The National Assembly election established a result.";
 const prior=pack("set-government",R,{patch:{form:"Republic"}});
 const noTarget=(config)=>{
  const w=fixture(),g=getPoliticalProfile(w,R).government;
  g.legislature="National Assembly";g.nextElection=config.schedule??"31st January 2026";
  const e=ev("held",config.ops??[prior],{date:config.date??date,description:config.description??desc});
  const {candidate,claimContext}=prepare([e],"1~"+R+"~"+(config.claim??"legislative-election-result"));
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  if(plan.userMessage)assert.ok(JSON.parse(plan.userMessage).politicalTargets.every(t=>!t.omittedHeldResult),JSON.stringify(config));
 };
 for(const config of [
  {date:"2026-01-30"},{date:"2026-02-01"},{claim:"government"},{claim:"head-of-state"},
  {claim:"legislative-election-result,head-of-state"},{claim:"legislative-election-result,election-schedule"},
  {schedule:{status:"scheduled",kind:"head-of-state",earliestDate:date,latestDate:date}},
  {description:"Only the cabinet was discussed."},{ops:[]},{ops:[prior,prior]},
  {ops:[prior,pack("update-party",R,{partyId:"ruling",patch:{seats:75}})]},
  {ops:[prior,pack("update-party",R,{partyId:"unknown",patch:{seats:75}})]},
 ])noTarget(config);
});
test("STATS9 omitted result cannot invalidate a later independently admitted election transition",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),g=getPoliticalProfile(w,R).government;
 const date="2026-01-31",desc="The election returned a new majority of seats in the National Assembly.";
 g.legislature="National Assembly";g.nextElection={status:"scheduled",kind:"legislative",earliestDate:date,latestDate:date};
 const prior=pack("set-government",R,{patch:{form:"Republic"}});
 const e=ev("held",[prior],{date,description:desc});
 const later=ev("later",[pack("set-government",R,{patch:{nextElection:{status:"scheduled",kind:"legislative",earliestDate:"2026-03-01",latestDate:"2026-03-01",reason:"Delayed count"}},electionResolution:{id:"election:legislative:2026-01-31..2026-01-31",kind:"legislative",outcome:"deferred",reason:"Delayed count"}})],{date:"2026-02-01"});
 const {candidate,claimContext}=prepare([e,later],"1~"+R+"~legislative-election-result");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 const t=JSON.parse(plan.userMessage).politicalTargets[0].omittedHeldResult;
 assert.ok(t);
 const before=JSON.stringify(candidate);
 const out=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Result",politicalActorOps:[pack("update-party",R,{partyId:"ruling",patch:{seats:65}}),pack("update-party",R,{partyId:id,patch:{seats:30}})]}],electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:1,argsJson:JSON.stringify({electionResolution:{id:t.obligation.id,kind:t.kind,outcome:"held",reason:"Result"},nextElection:{status:"unknown",kind:"unspecified",reason:"Next election schedule was not established by this result."},resultEvidence:desc,majorityPartyIds:[]})}],summary:"Result"});
 assert.equal(out.applied,0);
 assert.ok(out.rejected.some(r=>r.reason.includes("later operation")),JSON.stringify(out));
 assert.equal(JSON.stringify(candidate),before);
});

test("STATS9 omitted legislative result must distinguish prior seats from new majority arithmetic",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),a=getPoliticalProfile(w,R),g=a.government;
 a.parties[0].seats=40;a.parties[1].seats=55;
 g.legislature="National Assembly";g.nextElection="31st January 2026";
 const prior=pack("set-government",R,{patch:{form:"Republic"}});
 const description="The Ruling party secured an outright majority in the National Assembly.";
 const e=ev("held",[prior],{date:"2026-01-31",description});
 const {candidate,claimContext}=prepare([e],"1~"+R+"~legislative-election-result");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 const t=JSON.parse(plan.userMessage).politicalTargets[0].omittedHeldResult;
 const successor={status:"unknown",kind:"unspecified",reason:"Next election schedule was not established by this result."};
 const resolution={id:t.obligation.id,kind:t.kind,outcome:"held",reason:"Result"};
 const reply=(a,b,majority)=>({eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Result",politicalActorOps:[pack("update-party",R,{partyId:"ruling",patch:{seats:a}}),pack("update-party",R,{partyId:id,patch:{seats:b}})]}],electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:1,argsJson:JSON.stringify({electionResolution:resolution,nextElection:successor,resultEvidence:description,...(majority===undefined?{}:{majorityPartyIds:majority})})}],summary:"Result"});
 const before=JSON.stringify(e),worldBefore=JSON.stringify(w);
 // Reproduces old fresh provider wire: copied prior values and no explicit
 // structured majority, while claiming an outright majority in evidence.
 assert.equal(applyTimelineConsequenceResponse(candidate,plan,reply(40,55,undefined)).applied,0);
 assert.equal(JSON.stringify(e),before);
 assert.equal(t.majorityAtFullCapacity,51);
 assert.deepEqual(t.priorPartyRows.map(p=>p.priorSeats),[40,55]);
 assert.ok(t.priorPartyRows.every(p=>!Object.hasOwn(p,"seats")));
 for(const bad of [reply(40,55,["ruling"]),reply(50,45,["ruling"]),reply(60,35,[id]),reply(60,35,["missing"]),reply(60,35,["ruling","ruling"]),reply(60,35,["ruling",id]),reply(60,35,null)]){
  assert.equal(applyTimelineConsequenceResponse(candidate,plan,bad).applied,0);
  assert.equal(JSON.stringify(e),before);
 }
 assert.equal(applyTimelineConsequenceResponse(candidate,plan,reply(60,35,["ruling"])).applied,1);
 assert.deepEqual(e.impacts.politicalActorOps[0],prior);
 assert.deepEqual(getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R).parties.map(p=>p.seats),[60,35]);
 assert.equal(JSON.stringify(w),worldBefore);
});

test("STATS9 omitted legislative majority permits coherent unchanged and explicitly named coalition results",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 for(const [description,majority,counts] of [
  ["The National Assembly election returned the same seat distribution.",[],[40,55]],
  ["The Ruling party and Yabloko together secured a full-chamber majority in the National Assembly.",["ruling",id],[40,55]],
 ]){
  const w=fixture(),a=getPoliticalProfile(w,R),g=a.government;
  a.parties[0].seats=40;a.parties[1].seats=55;
  g.legislature="National Assembly";g.nextElection="31st January 2026";
  const prior=pack("set-government",R,{patch:{form:"Republic"}});
  const e=ev("held",[prior],{date:"2026-01-31",description});
  const {candidate,claimContext}=prepare([e],"1~"+R+"~legislative-election-result");
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  const t=JSON.parse(plan.userMessage).politicalTargets[0].omittedHeldResult;
  const response={eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Result",politicalActorOps:t.partyIds.map((partyId,i)=>pack("update-party",R,{partyId,patch:{seats:counts[i]}}))}],electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:1,argsJson:JSON.stringify({electionResolution:{id:t.obligation.id,kind:t.kind,outcome:"held",reason:"Result"},nextElection:{status:"unknown",kind:"unspecified",reason:"Next election schedule was not established by this result."},resultEvidence:description,majorityPartyIds:majority})}],summary:"Result"};
  assert.equal(applyTimelineConsequenceResponse(candidate,plan,response).applied,1);
  const after=getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R);
  assert.deepEqual(after.parties.map(p=>p.seats),counts);
  assert.deepEqual(after.government.rulingPartyIds,a.government.rulingPartyIds);
  assert.deepEqual(after.government.coalitionPartyIds,a.government.coalitionPartyIds);
 }
});

test("STATS9 final: omitted executive evidence reconciles only unique source-initial letter case",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const desc="The electoral commission declared President the winner of the presidential election.";
 const trial=(description,evidence)=>{
  const w=fixture(),g=getPoliticalProfile(w,R).government;
  g.nextElection={status:"scheduled",kind:"head-of-state",earliestDate:"2026-01-31",latestDate:"2026-01-31"};
  const prior=pack("set-government",R,{patch:{form:"Republic"}});
  const e=ev("held",[prior],{date:"2026-01-31",description});
  const {candidate,claimContext}=prepare([e],"1~"+R+"~head-of-state");
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  const t=JSON.parse(plan.userMessage).politicalTargets[0].omittedHeldResult;
  const before=JSON.stringify(e),worldBefore=JSON.stringify(w);
  const out=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Result",politicalActorOps:[pack("replace-leader",R,{office:"headOfState",leader:"President"})]}],electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:1,argsJson:JSON.stringify({electionResolution:{id:t.obligation.id,kind:t.kind,outcome:"held",reason:"Result"},nextElection:{status:"unknown",kind:"unspecified",reason:"Next election schedule was not established by this result."},resultEvidence:evidence})}],summary:"Result"});
  assert.equal(JSON.stringify(w),worldBefore);
  if(!out.applied)assert.equal(JSON.stringify(e),before);
  else {assert.equal(e.description,description);assert.deepEqual(e.impacts.politicalActorOps[0],prior);}
  return out.applied;
 };
 const lower="t"+desc.slice(1);
 assert.equal(trial(desc,lower),1);
 assert.equal(trial(desc,desc),1);
 assert.equal(trial(desc+" "+desc,lower),0);
 assert.equal(trial("Earlier reports. "+desc,lower),0);
 assert.equal(trial(desc,lower.replace("President","president")),0);
 assert.equal(trial(desc,lower.replace("winner","loser")),0);
 assert.equal(trial(desc,lower.replace("declared","declared ...")),0);
});

test("STATS9 latest live: all held legislative repairs require an explicit coherent majority attestation",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 for(const typed of [false,true]){
  const w=fixture(),a=getPoliticalProfile(w,R),g=a.government;
  a.parties[0].seats=40;a.parties[1].seats=9;a.parties.push({id:"opposition",name:"Third party",seats:45});
  g.legislature="National Assembly";g.coalitionPartyIds=[id];
  const date="2026-01-31",kind=typed?"legislative":"unspecified";
  g.nextElection=typed?{status:"scheduled",kind,earliestDate:date,latestDate:date}:"31st January 2026";
  const resolution={id:"election:"+kind+":"+date+".."+date,kind,outcome:"held",reason:"Result"};
  const successor={status:"unknown",kind:"unspecified",reason:"Next election schedule was not established by this result."};
  const source=pack("set-government",R,{patch:typed?{nextElection:successor}:{form:"Republic"},electionResolution:resolution});
  const description="The Ruling party and its coalition partners won a majority in the National Assembly.";
  const e=ev("held",[source],{date,description});
  const {candidate,claimContext}=prepare([e],"1~"+R+"~legislative-election-result");
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  const target=JSON.parse(plan.userMessage).politicalTargets[0].heldLegislativeResult;
  assert.ok(target);
  const reply=(counts,assertion={},legacy=false)=>({eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Result",politicalActorOps:target.partyIds.map((partyId,i)=>pack("update-party",R,{partyId,patch:{seats:counts[i]}}))}],...(typed&&legacy?{}:{electionRepairs:[{eventId:e.id,eventNumber:1,operationNumber:1,argsJson:JSON.stringify({electionResolution:{...resolution,kind:"legislative"},nextElection:successor,resultEvidence:description,...assertion})}]}),summary:"Result"});
  const before=JSON.stringify(e),worldBefore=JSON.stringify(w);
  assert.equal(applyTimelineConsequenceResponse(candidate,plan,reply([40,9,45],{},true)).applied,0);
  assert.equal(target.majorityAtFullCapacity,51);
  assert.deepEqual(target.priorPartyRows.map(p=>p.priorSeats),[40,9,45]);
  assert.deepEqual(target.governingPartyIds,["ruling",id]);
  const majority={majorityPartyIds:["ruling",id],majorityBasis:"governing-coalition"};
  for(const bad of [
   reply([40,9,45],majority),
   reply([43,10,45],{...majority,majorityPartyIds:["ruling"]}),
   reply([43,10,45],{...majority,majorityPartyIds:["ruling","opposition"]}),
   reply([43,10,45],{...majority,majorityPartyIds:["ruling",id,"opposition"]}),
   reply([43,10,45],{...majority,majorityBasis:"unknown"}),
   reply([43,10,45],{...majority,resultEvidence:"in the National Assembly."}),
   reply([43,10,45],{...majority,nextElection:{...successor,reason:"Different"}})
  ]){
   assert.equal(applyTimelineConsequenceResponse(candidate,plan,bad).applied,0);
   assert.equal(JSON.stringify(e),before);
  }
  assert.equal(applyTimelineConsequenceResponse(candidate,plan,reply([43,10,45],majority)).applied,1);
  const after=getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R);
  assert.deepEqual(after.parties.map(p=>p.seats),[43,10,45]);
  assert.deepEqual(after.government.coalitionPartyIds,[id]);
  assert.deepEqual(after.government.nextElection,successor);
  assert.equal(JSON.stringify(w),worldBefore);
 }
});

test("QA9 iszlev: exact accepted Yabloko ideology restatement must not block missing policy; contradictory writes still refuse",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture();
 // Captured accepted operations (log line 655). The original raw repair
 // response and claim ledger are not retained; proposals below are controlled.
 const leader=pack("set-party-leader",R,{partyId:id,leader:{name:"Aleksei Sokolov"}});
 const ideology=pack("update-party",R,{partyId:id,patch:{ideology:"Centrist Neoliberalism"}});
 const policy=["Pursue market-oriented reforms within a stable political framework."];
 for(const [name,ops,expected] of [
  ["whole duplicate",[ideology,pack("update-party",R,{partyId:id,patch:{publicPriorities:policy}})],1],
  ["mixed exact restatement",[pack("update-party",R,{partyId:id,patch:{ideology:"Centrist Neoliberalism",publicPriorities:policy}})],1],
  ["contradictory restatement",[pack("update-party",R,{partyId:id,patch:{ideology:"Other ideology",publicPriorities:policy}})],0],
  ["wrong party",[pack("update-party",R,{partyId:"ruling",patch:{ideology:"Centrist Neoliberalism",publicPriorities:policy}})],0],
  ["wrong party policy only",[pack("update-party",R,{partyId:"ruling",patch:{publicPriorities:policy}})],0],
  ["unrelated support beside valid policy",[pack("update-party",R,{partyId:id,patch:{publicPriorities:policy}}),pack("set-party-support",R,{partyId:"ruling",percent:80})],0],
  ["unrelated leader beside valid policy",[pack("update-party",R,{partyId:id,patch:{publicPriorities:policy}}),pack("set-party-leader",R,{partyId:"ruling",leader:"Unrelated chair"})],0],
  ["duplicate only",[ideology],0],
  ["invalid field",[pack("update-party",R,{partyId:id,patch:{ideology:"Centrist Neoliberalism",publicPriorities:policy,nonexistentField:1}})],0],
 ]){
  const e=ev("segment-1-event-1",[leader,ideology],{date:"2026-02-01",title:"Yabloko Pivots to Neoliberalism under Aleksei Sokolov",description:"The Russian United Democratic Party 'Yabloko' has undergone a fundamental ideological shift following the appointment of Aleksei Sokolov as its new leader. Moving away from its traditional centre-left social democratic roots, the party has formally adopted a centrist neoliberal platform. Sokolov's strategy aims to distance the party from the fragmented left and instead court the urban middle class and business interests who seek market-oriented reforms within a stable political framework."});
  const claims="1~"+R+"~party-policy";
  const {candidate,claimContext}=prepare([e],claims);
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  assert.equal(plan.targets.length,1);
  const before=JSON.stringify(e),worldBefore=JSON.stringify(w);
  const result=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete the public platform.",politicalActorOps:ops}],summary:"Policy completion"});
  assert.equal(result.applied,expected,JSON.stringify({name,result}));
  if(expected){
   assert.deepEqual(e.impacts.politicalActorOps.slice(0,2),[leader,ideology]);
   assert.deepEqual(e.impacts.politicalActorOps.slice(2),[pack("update-party",R,{partyId:id,patch:{publicPriorities:policy}})]);
   const after=getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R).parties.find(p=>p.id===id);
   assert.equal(after.ideology,"Centrist Neoliberalism");
   assert.deepEqual(after.publicPriorities,policy);
   assert.equal(after.seats,20);
  }else assert.equal(JSON.stringify(e),before);
  assert.equal(JSON.stringify(w),worldBefore);
 }
});

test("iszlev captured party split: preserve prior unknown seats, recover only the exact missing new-party allocation",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const {settleGeneratedPoliticalEvent}=await import("./politicalClaimRepair.js");
 const {assessPoliticalLegislativeCoverage}=await import("../../runtime/politicalLegislature.js");
 // Exact captured party IDs and seats from the diagnostic R1 reference;
 // the original complete campaign and pre-R3 state are not available.
 const w=normalizeWorldState({customRegions:true,ownerCodes:[R,V],polityOverrides:{[R]:{name:R,status:"active"},[V]:{name:V,status:"active"}},
  politicalActors:{byPolity:{[R]:{polityKey:R,politicalSystem:{type:"semi_presidential_republic",representation:"electoral"},
   government:{form:"Semi-Presidential Republic",legislature:"State Duma",legislatureSeats:450,rulingPartyIds:["united-russia"]},
   parties:[{id:"united-russia",name:"United Russia",seats:324},{id:"kprf",name:"Communist Party of the Russian Federation",seats:57},
    {id:"ldpr",name:"Liberal-Democratic Party of Russia",seats:21},{id:"a-just-russia",name:"A Just Russia",seats:27},
    {id:"custom-party-muocg1n7",name:"New People",seats:13},{id,name:"Yabloko",seats:0}]},
   [V]:{polityKey:V,government:{form:"Republic",headOfState:"Other President"}}}}});
 const created="conservatives-for-russia",donor="a-just-russia";
 const create=pack("create-party",R,{party:{id:created,name:"Conservatives for Russia",ideology:"Right-wing Conservatism"}});
 const reduction=pack("update-party",R,{partyId:donor,patch:{seats:24}});
 const support=pack("set-party-support",R,{partyId:created,percent:2});
 const sibling=pack("replace-leader",V,{office:"headOfState",leader:"Independent successor"});
 const make=(ops=[create,reduction,support,sibling])=>ev("segment-1-event-2",ops,{date:"2026-02-03",title:"Conservatives for Russia Party Formed from Just Russia Split",description:"A new political force has emerged in the State Duma as three deputies from 'A Just Russia' officially broke away to found 'Conservatives for Russia'. The splinter group accused the leadership of 'A Just Russia' of drifting too far toward a lukewarm centrism and failing to defend traditional Russian values."});
 const before=JSON.stringify(w);
 assert.equal(assessPoliticalLegislativeCoverage(getPoliticalProfile(w,R)).unaccounted,8);
 // No corrective provider/budget: keep the original roster and seat accounting.
 const original=make(),held=settleGeneratedPoliticalEvent(w,original);
 assert.deepEqual(held.operations,[sibling]);assert.equal(held.refused.length,3);
 assert.deepEqual(getPoliticalProfile(held.world,R),getPoliticalProfile(w,R));
 assert.equal(held.partySplitGaps.length,1);
 const pendingAction={id:"split-action",kind:"action",status:"planned"};
 const heldEvent={...original,politicalOutcomeIncomplete:true,impacts:{...original.impacts,actionIds:[pendingAction.id],politicalActorOps:held.operations}};
 const heldWorld=applyEventImpactsToWorld({world:w,events:[heldEvent],requirePoliticalActorOps:true}).world;
 assert.deepEqual(getPoliticalProfile(heldWorld,R),getPoliticalProfile(w,R));
 assert.equal(getPoliticalProfile(heldWorld,V).government.headOfState,"Independent successor");
 assert.equal(settleOrders([pendingAction],normalizeEvents([heldEvent]))[0].status,"planned");
 for(const [label,proposal,expected] of [
  ["exact missing seats",pack("update-party",R,{partyId:created,patch:{seats:3}}),1],
  ["inflated allocation",pack("update-party",R,{partyId:created,patch:{seats:11}}),0],
  ["zero",pack("update-party",R,{partyId:created,patch:{seats:0}}),0],
  ["wrong party",pack("update-party",R,{partyId:donor,patch:{seats:3}}),0],
  ["unrelated field",pack("update-party",R,{partyId:created,patch:{seats:3,ideology:"Other"}}),0],
 ]){
  const e=make(),raw=JSON.stringify(e);
  // No explicit claim needed: admitted structured seat/lifecycle writes
  // themselves establish the missing transaction guard.
  const {candidate,claimContext}=prepare([e],"");
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  assert.equal(plan.targets.length,1,label);
  const target=JSON.parse(plan.userMessage).politicalTargets[0].partySplit;
  assert.equal(target.expectedSeats,3);
  assert.equal(target.partyId,created);
  const result=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete the reported transfer of deputies.",politicalActorOps:[proposal]}],summary:"Repair"});
  assert.equal(result.applied,expected,JSON.stringify({label,result}));
  if(!expected){assert.equal(JSON.stringify(e),raw);continue;}
  assert.deepEqual(e.impacts.politicalActorOps.slice(1),[reduction,support,sibling]);
  assert.deepEqual(JSON.parse(e.impacts.politicalActorOps[0].argsJson).party,{...JSON.parse(create.argsJson).party,seats:3});
  const admitted=settleGeneratedPoliticalEvent(w,e);
  assert.equal(admitted.refused.length,0);
  const after=getPoliticalProfile(admitted.world,R);
  assert.equal(after.parties.find(p=>p.id===created).seats,3);
  assert.equal(after.parties.find(p=>p.id===created).support.percent,2);
  assert.equal(after.parties.find(p=>p.id===donor).seats,24);
  assert.equal(assessPoliticalLegislativeCoverage(after).unaccounted,8);
  assert.equal(assessPoliticalLegislativeCoverage(after).recorded,442);
  assert.deepEqual(getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R),after);
  const completed={...e,impacts:{...e.impacts,actionIds:[pendingAction.id]}};
  const committed=applyEventImpactsToWorld({world:w,events:[completed],requirePoliticalActorOps:true}).world;
  assert.deepEqual(getPoliticalProfile(committed,R),after);
  assert.equal(settleOrders([pendingAction],normalizeEvents([completed]))[0].status,"resolved");
 }
 // Controlled supplementary source sentence, not a reconstruction of
 // an unstated platform in the captured historical event.
 const evidence="Conservatives for Russia adopted a platform of protecting traditional cultural institutions.";
 const profile={publicDescription:evidence,publicPriorities:["protecting traditional cultural institutions"]};
 for(const [label,metadata,priorPatch,profileAccepted] of [
  ["exact source",profile,null,true],
  ["fabricated source",{publicDescription:"Conservatives for Russia will abolish elections."},null,false],
  ["unsupported policy",{...profile,publicPriorities:["abolish elections"]},null,false],
  ["explicit later disposition",profile,{publicDescription:"Existing description"},false]
 ]){
  const linked=priorPatch?pack("update-party",R,{partyId:created,patch:priorPatch}):null;
  const e=make([create,reduction,support,...(linked?[linked]:[]),sibling]);
  e.description+=" "+evidence;
  const {candidate,claimContext}=prepare([e],"");
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  assert.equal(plan.targets.length,1,label);
  const out=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete the stated split and quoted platform",politicalActorOps:[pack("update-party",R,{partyId:created,patch:{seats:3,...metadata}})]}],summary:"Controlled profile"});
  assert.equal(out.applied,1,JSON.stringify({label,out}));
  assert.equal(out.rejected.length,profileAccepted?0:1,label);
  assert.deepEqual(e.impacts.politicalActorOps.slice(1),[reduction,support,...(linked?[linked]:[]),sibling]);
  const after=getPoliticalProfile(advancePoliticalActorPreview(w,[e]),R),party=after.parties.find(p=>p.id===created);
  assert.equal(party.seats,3);assert.equal(party.support.percent,2);
  assert.equal(party.publicDescription,profileAccepted?evidence:priorPatch?.publicDescription);
  assert.deepEqual(party.publicPriorities,profileAccepted?profile.publicPriorities:undefined);
  assert.equal(after.parties.find(p=>p.id===donor).seats,24);
  assert.equal(assessPoliticalLegislativeCoverage(after).recorded,442);
  assert.equal(assessPoliticalLegislativeCoverage(after).unaccounted,8);
 }
 assert.equal(JSON.stringify(w),before);
 // Ordinary party formation, unrelated seat losses, and explicit allocations
 // are not treated as this narrow omission.
 for(const ops of [[create,support],[reduction],[pack("create-party",R,{party:{...JSON.parse(create.argsJson).party,seats:3}}),reduction,support]]){
  assert.equal(settleGeneratedPoliticalEvent(w,make(ops)).refused.length,0);
 }
 const uncertain=make();uncertain.description="An unrelated political development.";uncertain.title="Political developments";
 const {candidate,claimContext}=prepare([uncertain],"");
 const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
 assert.equal(plan.targets.length,0);
 assert.equal(settleGeneratedPoliticalEvent(w,uncertain).refused.length,3);
});

test("ideological realignment requires explicit disposition of established classification, without inventing unknown fields",async()=>{
 const {settleGeneratedPoliticalEvent}=await import("./politicalClaimRepair.js");
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),party=getPoliticalProfile(w,R).parties.find(p=>p.id===id);
 Object.assign(party,{ideology:"Social democracy",ideologyFamily:"socialDemocracy",subideology:"Social Democracy",politicalPosition:"Centre-left",publicPriorities:["Existing policy"]});
 const prior=structuredClone(party),frozen=JSON.stringify(w);
 const ideology=pack("update-party",R,{partyId:id,patch:{ideology:"Centrist Neoliberalism"}});
 const leader=pack("set-party-leader",R,{partyId:id,leader:{name:"Aleksei Sokolov"}});
 const make=(ops=[leader,ideology])=>ev("realignment",ops,{title:"Yabloko adopts a new ideology",description:"Yabloko formally adopts Centrist Neoliberalism under its new leader."});
 const initial=settleGeneratedPoliticalEvent(w,make());
 assert.deepEqual(initial.operations,[leader]);
 assert.equal(initial.refused.length,1);
 assert.deepEqual(initial.ideologyGaps[0].missing,["ideologyFamily","subideology","politicalPosition"]);
 assert.equal(getPoliticalProfile(initial.world,R).parties.find(p=>p.id===id).ideology,prior.ideology);
 const complete={ideologyFamily:"marketLiberalism",subideology:null,politicalPosition:"Centre"};
 for(const [label,proposal,ok,claims=""] of [
  ["complete",pack("update-party",R,{partyId:id,patch:complete}),true],
  ["exact restatement",pack("update-party",R,{partyId:id,patch:{...complete,ideology:"Centrist Neoliberalism"}}),true],
  ["retain",pack("update-party",R,{partyId:id,patch:{ideologyFamily:prior.ideologyFamily,subideology:prior.subideology,politicalPosition:prior.politicalPosition}}),true],
  ["unknown",pack("update-party",R,{partyId:id,patch:{ideologyFamily:null,subideology:null,politicalPosition:null}}),true],
  ["partial",pack("update-party",R,{partyId:id,patch:{ideologyFamily:"marketLiberalism"}}),false],
  ["invalid family",pack("update-party",R,{partyId:id,patch:{...complete,ideologyFamily:"invented"}}),false],
  ["wrong party",pack("update-party",R,{partyId:"ruling",patch:complete}),false],
  ["different ideology",pack("update-party",R,{partyId:id,patch:{...complete,ideology:"Different"}}),false],
  ["unrelated seats",pack("update-party",R,{partyId:id,patch:{...complete,seats:50}}),false],
  ["policy without claim",pack("update-party",R,{partyId:id,patch:{...complete,publicPriorities:["New policy"]}}),false],
  ["explicit policy",pack("update-party",R,{partyId:id,patch:{...complete,publicPriorities:["New policy"]}}),true,"1~"+R+"~party-policy"],
 ]){
  const e=make(),before=JSON.stringify(e),{candidate,claimContext}=prepare([e],claims);
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  assert.equal(plan.targets.length,1,label);
  const target=JSON.parse(plan.userMessage).politicalTargets[0].ideologyChange;
  assert.equal(target.partyId,id);assert.deepEqual(target.missing,["ideologyFamily","subideology","politicalPosition"]);
  const result=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Explicit classification disposition based on the event.",politicalActorOps:[proposal]}],summary:"Controlled test"});
  assert.equal(result.applied,Number(ok),JSON.stringify({label,result}));
  if(!ok){assert.equal(JSON.stringify(e),before);continue;}
  const settled=settleGeneratedPoliticalEvent(w,e);assert.equal(settled.refused.length,0);
  const next=applyEventImpactsToWorld({world:w,events:[e],requirePoliticalActorOps:true}).world;
  const after=getPoliticalProfile(next,R).parties.find(p=>p.id===id);
  assert.equal(after.ideology,"Centrist Neoliberalism");
  assert.equal(after.seats,prior.seats);assert.deepEqual(after.support,prior.support);
  assert.deepEqual(after.publicPriorities,claims?["New policy"]:prior.publicPriorities);
  for(const field of ["ideologyFamily","subideology","politicalPosition"])assert.equal(after[field],JSON.parse(proposal.argsJson).patch[field]??undefined,label+" "+field);
 }
 // Complete explicit source operations need no correction; same-event
 // separate classification update is just as valid as one combined patch.
 for(const ops of [[leader,pack("update-party",R,{partyId:id,patch:{ideology:"Centrist Neoliberalism",...complete}})],
 [leader,ideology,pack("update-party",R,{partyId:id,patch:complete})],
 [pack("update-party",R,{partyId:id,patch:{ideology:"social democracy"}})]]){
  assert.equal(settleGeneratedPoliticalEvent(w,make(ops)).refused.length,0);
 }
 const invalid=make([leader,pack("update-party",R,{partyId:id,patch:{ideology:"Centrist Neoliberalism",...complete,ideologyFamily:"invalid"}})]);
 assert.equal(settleGeneratedPoliticalEvent(w,invalid).refused.length,1);
 const partial=make([leader,ideology,pack("update-party",R,{partyId:id,patch:{ideologyFamily:"marketLiberalism"}})]);
 const partialResult=settleGeneratedPoliticalEvent(w,partial);
 assert.deepEqual(partialResult.operations,[leader]);assert.equal(partialResult.refused.length,2);
 const ambiguous=make();ambiguous.title="Political development";ambiguous.description="A change occurs.";
 const ambiguity=prepare([ambiguous],"");
 assert.equal(buildTimelineConsequencePlan(ambiguity.candidate,w,ambiguity.claimContext).targets.length,0);
 const sparse=fixture();assert.equal(settleGeneratedPoliticalEvent(sparse,make()).refused.length,0);
 assert.equal(JSON.stringify(w),frozen);
});

test("iszlev session 11: full dissolution into two successors is one conserved political transaction",async()=>{
 const {settleGeneratedPoliticalEvent}=await import("./politicalClaimRepair.js");
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const {assessPoliticalLegislativeCoverage}=await import("../../runtime/politicalLegislature.js");
 const donor="a-just-russia",first="social-justice-party",second="traditional-values-party";
 // Exact observed roster and known seats from the supplied R2 snapshot.
 const w=normalizeWorldState({customRegions:true,ownerCodes:[R,V],polityOverrides:{[R]:{name:R,status:"active"},[V]:{name:V,status:"active"}},politicalActors:{byPolity:{[R]:{polityKey:R,politicalSystem:{type:"semi_presidential_republic",representation:"electoral"},government:{form:"Semi-Presidential Republic",legislature:"State Duma",legislatureSeats:450,rulingPartyIds:["united-russia"]},parties:[
  {id:"united-russia",name:"United Russia",seats:324},{id:"kprf",name:"Communist Party of the Russian Federation",seats:57},{id:"ldpr",name:"Liberal-Democratic Party of Russia",seats:21},{id:donor,name:"A Just Russia",seats:27},{id:"custom-party-muocg1n7",name:"New People",seats:13},{id,name:"Yabloko",seats:0}]},[V]:{polityKey:V,government:{form:"Republic",headOfState:"Other President"}}}}});
 const p1={id:first,name:"Social Justice Party",ideology:"Left-wing Nationalism"},p2={id:second,name:"Traditional Values Party",ideology:"Social Conservatism"};
 const create1=pack("create-party",R,{party:p1}),create2=pack("create-party",R,{party:p2}),dissolve=pack("dissolve-party",R,{partyId:donor});
 const sibling=pack("replace-leader",V,{office:"headOfState",leader:"Independent successor"});
 const make=(ops=[create1,create2,dissolve,sibling])=>ev("segment-1-event-1",ops,{date:"2026-01-17",title:"A Just Russia Splinters Into Rival Factions",description:"After weeks of internal ideological warfare, the party 'A Just Russia' formally dissolved, splitting into two distinct entities. The first, the Social Justice Party, has positioned itself as a left-wing nationalist force, emphasizing state-led economic redistribution and a hardline 'Russia First' approach to sovereignty. The second, the Traditional Values Party, has embraced a socially conservative platform, focusing on the preservation of Orthodox Christian ethics and the reversal of liberal social trends. The split has left the smaller opposition fragmented, with the two new parties dividing the previous party's 27 Duma seats based on a negotiated settlement between the departing factions."});
 const initial=JSON.stringify(w);
 const held=settleGeneratedPoliticalEvent(w,make());
 assert.deepEqual(held.operations,[sibling]);
 assert.equal(held.refused.length,3);
 assert.deepEqual(getPoliticalProfile(held.world,R),getPoliticalProfile(w,R));
 const pending={id:"split-action",kind:"action",status:"planned"};
 const heldEvent={...make(),politicalOutcomeIncomplete:true,impacts:{actionIds:[pending.id],politicalActorOps:held.operations}};
 const native=applyEventImpactsToWorld({world:w,events:[heldEvent],requirePoliticalActorOps:true}).world;
 assert.deepEqual(getPoliticalProfile(native,R),getPoliticalProfile(w,R));
 assert.equal(settleOrders([pending],normalizeEvents([heldEvent]))[0].status,"planned");
 const alloc=(partyId,seats)=>pack("update-party",R,{partyId,patch:{seats}});
 // Controlled test allocations only; the captured narrative did not specify the proportions.
 for(const [label,proposal,ok] of [
  ["complete conserved allocation",[alloc(first,15),alloc(second,12)],true],
  ["missing successor",[alloc(first,27)],false],
  ["lost seat",[alloc(first,15),alloc(second,11)],false],
  ["invented seat",[alloc(first,15),alloc(second,13)],false],
  ["duplicate",[alloc(first,15),alloc(first,12)],false],
  ["wrong recipient",[alloc(first,15),alloc(id,12)],false],
  ["zero",[alloc(first,27),alloc(second,0)],false],
  ["extra field",[pack("update-party",R,{partyId:first,patch:{seats:15,ideology:"Changed"}}),alloc(second,12)],false]
 ]){
  const e=make(),before=JSON.stringify(e),{candidate,claimContext}=prepare([e],"1~"+R+"~parties");
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  assert.equal(plan.targets.length,1,label);
  const target=JSON.parse(plan.userMessage).politicalTargets[0].partyReorganization;
  assert.equal(target.donor.seats,27);
  const result=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete the stated split and allocation.",politicalActorOps:proposal}],summary:"Controlled correction"});
  assert.equal(result.applied,Number(ok),JSON.stringify({label,result}));
  if(!ok){assert.equal(JSON.stringify(e),before);continue;}
  assert.equal(e.impacts.politicalActorOps[0].op,"transfer-party-seats");
  assert.deepEqual(e.impacts.politicalActorOps.slice(1),[sibling]);
  const final=settleGeneratedPoliticalEvent(w,e);
  assert.equal(final.refused.length,0);
  const actor=getPoliticalProfile(final.world,R);
  assert.equal(actor.parties.some(p=>p.id===donor),false);
  assert.deepEqual(actor.parties.find(p=>p.id===first),{...p1,seats:15});
  assert.deepEqual(actor.parties.find(p=>p.id===second),{...p2,seats:12});
  assert.equal(assessPoliticalLegislativeCoverage(actor).recorded,442);
  assert.equal(assessPoliticalLegislativeCoverage(actor).unaccounted,8);
  assert.deepEqual(getPoliticalProfile(applyEventImpactsToWorld({world:w,events:[e],requirePoliticalActorOps:true}).world,R),actor);
 }
 assert.equal(JSON.stringify(w),initial);
 // Explicit, conserved legacy allocations and standalone dissolution retain their behavior.
 assert.equal(settleGeneratedPoliticalEvent(w,make([pack("create-party",R,{party:{...p1,seats:15}}),pack("create-party",R,{party:{...p2,seats:12}}),dissolve])).refused.length,0);
 assert.equal(settleGeneratedPoliticalEvent(w,make([dissolve])).refused.length,0);
 assert.equal(settleGeneratedPoliticalEvent(w,make([create1,create2])).refused.length,0);
 // A different actor and unrelated same-actor facts may survive a held transaction.
 const independent=pack("set-party-support",R,{partyId:"united-russia",percent:48});
 const withIndependent=settleGeneratedPoliticalEvent(w,make([create1,create2,dissolve,independent,sibling]));
 assert.deepEqual(withIndependent.operations,[independent,sibling]);
 assert.equal(getPoliticalProfile(withIndependent.world,R).parties.find(p=>p.id==="united-russia").support.percent,48);
 assert.equal(assessPoliticalLegislativeCoverage(getPoliticalProfile(withIndependent.world,R)).recorded,442);
 for(const ops of [
  [create1,create2,pack("dissolve-party",R,{partyId:donor}),pack("update-party",R,{partyId:first,patch:{seats:8}})],
  [pack("create-party",R,{party:{...p1,seats:14}}),pack("create-party",R,{party:{...p2,seats:14}}),dissolve],
  [pack("create-party",R,{party:{id:"united-russia",name:"Duplicate"}}),dissolve]
 ]){
  const held=settleGeneratedPoliticalEvent(w,make(ops));
  assert.deepEqual(getPoliticalProfile(held.world,R),getPoliticalProfile(w,R));
  assert.ok(held.refused.length);
 }
 // The already specified half of a split cannot be overwritten by correction.
 const partiallySpecified=make([pack("create-party",R,{party:{...p1,seats:15}}),create2,dissolve,sibling]);
 const partial=prepare([partiallySpecified],"1~"+R+"~parties");
 const partialPlan=buildTimelineConsequencePlan(partial.candidate,w,partial.claimContext);
 assert.equal(partialPlan.targets.length,1);
 const reply=ops=>({eventRepairs:[{eventId:partiallySpecified.id,eventNumber:1,reason:"Complete the stated split.",politicalActorOps:ops}],summary:"Correction"});
 assert.equal(applyTimelineConsequenceResponse(partial.candidate,partialPlan,reply([alloc(first,16),alloc(second,11)])).applied,0);
 assert.equal(applyTimelineConsequenceResponse(partial.candidate,partialPlan,reply([alloc(second,12)])).applied,1);
 const complete=settleGeneratedPoliticalEvent(w,partiallySpecified);
 assert.equal(complete.refused.length,0);
 assert.equal(getPoliticalProfile(complete.world,R).parties.find(p=>p.id===first).seats,15);
 assert.equal(getPoliticalProfile(complete.world,R).parties.find(p=>p.id===second).seats,12);

 // Source-backed optional public profile completion belongs inside the same
 // conserved transfer, not a second update of an uncreated identity.
 const firstProfile={publicDescription:"The first, the Social Justice Party, has positioned itself as a left-wing nationalist force, emphasizing state-led economic redistribution and a hardline 'Russia First' approach to sovereignty.",publicPriorities:["state-led economic redistribution"],publicForeignPolicy:["'Russia First' approach to sovereignty"]};
 const secondProfile={publicDescription:"The second, the Traditional Values Party, has embraced a socially conservative platform, focusing on the preservation of Orthodox Christian ethics and the reversal of liberal social trends.",publicPriorities:["preservation of Orthodox Christian ethics","reversal of liberal social trends"]};
 const profileOp=(partyId,seats,profile)=>pack("update-party",R,{partyId,patch:{...(seats===null?{}:{seats}),...profile}});
 const cases=[
  ["both profiles",[profileOp(first,15,firstProfile),profileOp(second,12,secondProfile)],true,true],
  ["cross-party source",[profileOp(first,15,secondProfile),profileOp(second,12,secondProfile)],true,false],
  ["invented source",[profileOp(first,15,{...firstProfile,publicDescription:"Social Justice Party wants to abolish elections."}),profileOp(second,12,secondProfile)],true,false],
  ["unsupported policy",[profileOp(first,15,{...firstProfile,publicPriorities:["abolish elections"]}),profileOp(second,12,secondProfile)],true,false],
  ["unrelated field",[profileOp(first,15,{...firstProfile,leader:{name:"Invented leader"}}),alloc(second,12)],false,false]
 ];
 for(const [label,proposal,ok,profileOK] of cases){
  const e=make(),before=JSON.stringify(e),{candidate,claimContext}=prepare([e],"1~"+R+"~parties");
  const plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  const result=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete the stated split and quoted public platforms.",politicalActorOps:proposal}],summary:"Controlled profile completion"});
  assert.equal(result.applied,Number(ok),JSON.stringify({label,result}));
  if(!ok){assert.equal(JSON.stringify(e),before);continue;}
  const final=settleGeneratedPoliticalEvent(w,e);
  assert.equal(final.refused.length,0);
  const actor=getPoliticalProfile(final.world,R);
  assert.deepEqual(actor.parties.find(p=>p.id===first),{...p1,...(profileOK?firstProfile:{}),seats:15});
  assert.deepEqual(actor.parties.find(p=>p.id===second),{...p2,...secondProfile,seats:12});
  assert.equal(result.rejected.length,profileOK?0:1);
  assert.equal(assessPoliticalLegislativeCoverage(actor).recorded,442);
  assert.equal(assessPoliticalLegislativeCoverage(actor).unaccounted,8);
  assert.deepEqual(getPoliticalProfile(applyEventImpactsToWorld({world:w,events:[e],requirePoliticalActorOps:true}).world,R),actor);
 }
 // A pre-established seat allocation is not authority to replace any
 // authored profile field; optional additions are only for absent fields.
 for(const [label,party,proposal,ok] of [
  ["known seats can acquire missing profile",{...p1,seats:15},[profileOp(first,null,firstProfile),profileOp(second,12,secondProfile)],true],
  ["known description stays intact",{...p1,seats:15,publicDescription:"Established description"},[profileOp(first,null,firstProfile),profileOp(second,12,secondProfile)],false]
 ]){
  const e=make([pack("create-party",R,{party}),create2,dissolve,sibling]),before=JSON.stringify(e);
  const {candidate,claimContext}=prepare([e],"1~"+R+"~parties"),plan=buildTimelineConsequencePlan(candidate,w,claimContext);
  const result=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[{eventId:e.id,eventNumber:1,reason:"Complete quoted platforms.",politicalActorOps:proposal}],summary:"Controlled completion"});
  assert.equal(result.applied,1,JSON.stringify({label,result}));
  assert.notEqual(JSON.stringify(e),before);
  assert.equal(result.rejected.length,ok?0:1);
  const actor=getPoliticalProfile(settleGeneratedPoliticalEvent(w,e).world,R);
  assert.deepEqual(actor.parties.find(p=>p.id===first),{...party,...(ok?firstProfile:{}),seats:15});
  assert.deepEqual(actor.parties.find(p=>p.id===second),{...p2,...secondProfile,seats:12});
 }
 const unnamed=make();unnamed.title="Political developments";unnamed.description="A change in the legislature.";
 const unresolved=prepare([unnamed],"1~"+R+"~parties");
 assert.equal(buildTimelineConsequencePlan(unresolved.candidate,w,unresolved.claimContext).targets.length,0);
 assert.equal(settleGeneratedPoliticalEvent(w,unnamed).refused.length,3);

});

const VENEZUELA_R2_PROFILE={"polityKey":"Bolivarian Republic of Venezuela","politicalSystem":{"type":"personalist_regime","representation":"elite_factions","regimeCharacter":"authoritarian","label":"Bolivarian presidential republic under a personalist authoritarian regime","notes":"Formally a presidential republic with a National Assembly and regular elections, but power is concentrated in President Nicol\u00e1s Maduro, the PSUV apparatus, the FANB high command and armed colectivos. The 2024 presidential result is rejected as fraudulent by the opposition and by much of the hemisphere, and the Unitary Platform's competing victory claim remains the central unresolved fact of Venezuelan politics. A United States military build-up in the Caribbean has raised external pressure to its highest level in years."},"goals":["Preserve the incumbent leadership and the Bolivarian project against external and internal challenges","Break the sanctions regime and restore oil export volumes through licensing and allied buyers","Deter any foreign military action and keep the FANB high command loyal and united","Prevent the opposition from converting its 2024 election claim into an alternative centre of authority"],"fears":["A United States strike or decapitation operation following the Caribbean force build-up","Fracture inside the FANB and the loss of armed forces loyalty","Renewed mass opposition mobilisation with foreign backing","Collapse of oil revenues, the currency and the patronage system"],"ambitions":["Consolidate a multipolar alignment with Russia, China, Iran and Cuba as a durable counterweight to United States pressure"],"government":{"form":"Personalist authoritarian regime (presidential republic)","headOfState":{"name":"Nicol\u00e1s Maduro Moros","title":"President of the Bolivarian Republic of Venezuela"},"headOfGovernment":{"name":"Nicol\u00e1s Maduro Moros","title":"President of the Bolivarian Republic of Venezuela"},"ideology":"Bolivarian socialism and anti-imperialist nationalism: preservation of the incumbent leadership, state control of oil rents, and alignment with Russia, China and Iran against the United States","legislature":"National Assembly","legislatureSeats":277,"rulingPartyIds":[],"coalitionPartyIds":[]},"powerBlocs":[{"id":"chavista-core","name":"Chavista core (PSUV and Maduro loyalists)","leader":"Nicol\u00e1s Maduro Moros"},{"id":"fanb-high-command","name":"FANB high command and military economic complex","leader":"Vladimir Padrino L\u00f3pez"},{"id":"unitary-platform","name":"Unitary Platform and democratic opposition","leader":"Mar\u00eda Corina Machado"},{"id":"colectivos","name":"Colectivos and armed party militias","leader":"Colectivo command networks"},{"id":"private-business","name":"Private business and agro-industrial associations","leader":"Business federation leadership"}]};
const VENEZUELA_R2_US={"polityKey":"United States of America","government":{"form":"Federal Presidential Republic","headOfState":"Donald Trump","headOfGovernment":"Donald Trump"}};
const VENEZUELA_R2_CAPTURE={"id":"event-ai-r0002-20260103-005","date":"2026-01-03","title":"Operation Absolute Resolve: Maduro Captured","description":"In a stunning midnight operation, United States Special Operations Forces infiltrated Caracas and captured President Nicol\u00e1s Maduro in a high-stakes raid known as Operation Absolute Resolve. The operation was a joint effort involving intelligence from defecting Venezuelan military officers and tactical precision from JSOC. Maduro was swiftly extracted from the country and transported to a secure US military facility for interrogation. The vacuum left by his sudden disappearance was immediately filled by Vice President Delcy Rodriguez, who assumed the presidency under the oversight of the Venezuelan military high command. The US government framed the operation as a necessary step to remove a 'dictator' and restore stability to the region, though the act was widely condemned as a kidnapping by the Global South.","importance":"major","kind":"military","playerRelated":false,"notable":true,"concerns":["United States of America","Bolivarian Republic of Venezuela"],"impacts":{"politicalActorOps":[{"op":"replace-leader","polityKey":"Bolivarian Republic of Venezuela","argsJson":"{\"office\":\"headOfGovernment\",\"leader\":{\"name\":\"Delcy Rodriguez\"}}"},{"op":"replace-leader","polityKey":"Bolivarian Republic of Venezuela","argsJson":"{\"office\":\"headOfState\",\"leader\":{\"name\":\"Delcy Rodriguez\"}}"}]}};
const VENEZUELA_R2_PIVOT={"id":"event-ai-r0002-20260108-009","date":"2026-01-08","title":"President Rodriguez Pivots Venezuela Toward Washington","description":"In a dramatic reversal of Venezuelan foreign policy, President Delcy Rodriguez announced a new era of 'pragmatic cooperation' with the United States. Under the guidance of US advisors, Rodriguez began a process of minimal democratization, including the release of thousands of political prisoners and the invitation of international observers to monitor the electoral process. In exchange, the Trump administration began lifting the draconian economic sanctions that had crippled the Venezuelan economy and signed a series of preferential trade deals to resume the purchase of Venezuelan oil. This shift effectively turned Venezuela into a client state of the United States, trading political autonomy for an influx of American investment and economic stability, thereby securing US dominance over the Caribbean basin.","importance":"major","kind":"diplomacy","playerRelated":false,"notable":true,"concerns":["Bolivarian Republic of Venezuela","United States of America"],"impacts":{"polityChanges":[{"code":"Bolivarian Republic of Venezuela","operation":"update","stats":{"customStats":{"internationalReputation":35}}}],"politicalActorOps":[]}};

test("session 11: omitted strategic realignment can use the existing bounded correction without a new call",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse,runTimelineConsequenceCorrection,timelineConsequenceCorrectionTool,TIMELINE_CONSEQUENCE_CORRECTION_TOOL}=await import("./timelineConsequenceCorrection.js");
 const {collectTimelineConsequenceToolCalls:collect}=await import("./timelineConsequenceWire.js");
 const VEN=VENEZUELA_R2_PROFILE.polityKey,US=VENEZUELA_R2_US.polityKey;
 const w=normalizeWorldState({customRegions:true,ownerCodes:[R,VEN,US],polityOverrides:Object.fromEntries([R,VEN,US].map(key=>[key,{name:key,status:"active"}])),politicalActors:{byPolity:{[R]:{polityKey:R,government:{form:"Republic"}},[VEN]:VENEZUELA_R2_PROFILE,[US]:VENEZUELA_R2_US}}});
 const before=JSON.stringify(w),make=()=>prepare([structuredClone(VENEZUELA_R2_CAPTURE),structuredClone(VENEZUELA_R2_PIVOT)],"");
 const original=VENEZUELA_R2_PROFILE.ambitions[0],newPriority="Pursue pragmatic cooperation with the United States";
 const evidence=VENEZUELA_R2_PIVOT.description.split(". ")[0]+".";
 const linked={eventId:VENEZUELA_R2_CAPTURE.id,eventNumber:1,reason:"Explicit linked-role disposition.",politicalActorOps:[pack("update-power-bloc",VEN,{blocId:"chavista-core",patch:{leader:null}})]};
 const repair={eventId:VENEZUELA_R2_PIVOT.id,eventNumber:2,polityKey:VEN,amendments:[{field:"ambitions",previous:original,next:newPriority,evidence}]};
 const planFor=({candidate,claimContext},playerPolity=R)=>buildTimelineConsequencePlan(candidate,w,claimContext,{playerPolity});
 const quiet=prepare([{...structuredClone(VENEZUELA_R2_PIVOT),importance:"minor"}],"");
 const quietPlan=planFor(quiet);
 assert.equal(quietPlan.targets.length,0);
 assert.equal(quietPlan.strategyTargets?.length??0,0,"quiet skip must not trigger a review request");
 assert.equal(timelineConsequenceCorrectionTool(quietPlan),TIMELINE_CONSEQUENCE_CORRECTION_TOOL);
 assert.equal(Object.hasOwn(TIMELINE_CONSEQUENCE_CORRECTION_TOOL.schema.properties,"strategyRepairs"),false);
 let calls=0;
 const budget=createJumpBudget({cap:3,only:SKIP_SPENDERS});
 const quietRun=await runTimelineConsequenceCorrection({state:{},candidate:quiet.candidate,plan:quietPlan,budget,execute:async()=>{calls++;return {eventRepairs:[],summary:""};}});
 assert.equal(quietRun.attempted,false);assert.equal(calls,0);
 for(const [label,variant,ok] of [
  ["exact prior and source",repair,true],
  ["wrong prior",{...repair,amendments:[{...repair.amendments[0],previous:"not a recorded ambition"}]},false],
  ["fabricated evidence",{...repair,amendments:[{...repair.amendments[0],evidence:"Delcy Rodriguez declares a completely invented strategy."}]},false],
  ["unrelated field",{...repair,amendments:[{...repair.amendments[0],field:"domesticPressures"}]},false],
  ["wrong actor",{...repair,polityKey:US},false],
  ["wrong event number",{...repair,eventNumber:1},false],
  ["unattributed excerpt",{...repair,amendments:[{...repair.amendments[0],evidence:"In exchange, the Trump administration began lifting the draconian economic sanctions that had crippled the Venezuelan economy"}]},false],
  ["duplicate mutation",{...repair,amendments:[repair.amendments[0],repair.amendments[0]]},false]
 ]){
  const state=make(),plan=planFor(state);
  assert.equal(plan.targets.length,1,label);
  assert.deepEqual(plan.strategyTargets.map(t=>[t.eventId,t.polityKey]),[[repair.eventId,VEN]],label);
  const result=applyTimelineConsequenceResponse(state.candidate,plan,{eventRepairs:[linked],strategyRepairs:[variant],summary:"Controlled correction"});
  assert.equal(result.applied,ok?2:1,JSON.stringify({label,result}));
  const pivot=state.candidate.events[1];
  assert.equal(pivot.impacts.politicalActorOps.length,ok?1:0);
  const final=advancePoliticalActorPreview(w,state.candidate.events);
  const a=getPoliticalProfile(final,VEN);
  assert.deepEqual(a.goals,VENEZUELA_R2_PROFILE.goals);
  assert.deepEqual(a.fears,VENEZUELA_R2_PROFILE.fears);
  assert.deepEqual(a.ambitions,ok?[newPriority]:[original]);
  assert.equal(a.powerBlocs.find(b=>b.id==="chavista-core").leader,undefined);
  assert.deepEqual(getPoliticalProfile(final,US),getPoliticalProfile(w,US));
  assert.deepEqual(getPoliticalProfile(applyEventImpactsToWorld({world:w,events:state.candidate.events,requirePoliticalActorOps:true}).world,VEN),a);
 }
 const human=make(),humanPlan=planFor(human,VEN);assert.equal(humanPlan.strategyTargets.length,0);
 assert.equal(applyTimelineConsequenceResponse(human.candidate,humanPlan,{eventRepairs:[linked],strategyRepairs:[repair],summary:"No player strategy"}).applied,1);
 assert.deepEqual(human.candidate.events[1].impacts.politicalActorOps,[]);
 const call=value=>({function:{name:TIMELINE_CONSEQUENCE_CORRECTION_TOOL.name,arguments:value}});
 for(const [label,optional,ok] of [
  ["valid split terminal",[repair],true],
  ["malformed optional",null,false],
  ["oversized optional",Array(4).fill(repair),false]
 ]){
  const state=make(),plan=planFor(state),tool=timelineConsequenceCorrectionTool(plan);
  assert.ok(tool.schema.properties.strategyRepairs,label);
  const merged=collect([call({eventRepairs:[linked],summary:"Required correction"}),call({eventRepairs:[],strategyRepairs:optional,summary:"Optional review"})],tool);
  assert.equal(merged.transportError,undefined,label);
  const result=applyTimelineConsequenceResponse(state.candidate,plan,merged);
  assert.equal(result.applied,ok?2:1,JSON.stringify({label,result}));
  assert.equal(result.rejected.length,ok?0:1);
 }
 const badDirect=make(),badDirectPlan=planFor(badDirect);
 assert.equal(applyTimelineConsequenceResponse(badDirect.candidate,badDirectPlan,{eventRepairs:[linked],strategyRepairs:{bad:true},summary:"Malformed optional"}).applied,1);
 const explicit=make();explicit.candidate.events[1].impacts.politicalActorOps=[pack("set-strategy",VEN,{patch:{ambitions:["Existing write"]}})];
 assert.equal(planFor(explicit).strategyTargets.length,0);
 const state=make(),plan=planFor(state),s={};
 const run=await runTimelineConsequenceCorrection({state:s,candidate:state.candidate,plan,budget,execute:async()=>{calls++;return {eventRepairs:[linked],strategyRepairs:[repair],summary:"Controlled"};}});
 assert.equal(run.applied,2);assert.equal(calls,1);
 await runTimelineConsequenceCorrection({state:s,candidate:state.candidate,plan,budget,execute:async()=>{calls++;}});
 assert.equal(calls,1);
 assert.equal(JSON.stringify(w),before);
});

test("standalone source-named party formation can complete missing public profile in its original native creation",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse,runTimelineConsequenceCorrection}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),before=JSON.stringify(w),partyId="civic-reform",party={id:partyId,name:"Civic Reform Party",ideology:"Social Liberalism",seats:0};
 const evidence="The Civic Reform Party has adopted a platform of independent courts and transparent public procurement.";
 const description=evidence+" A separate group, Yabloko, advocates rural subsidies.";
 const profile={publicDescription:evidence,publicPriorities:["independent courts","transparent public procurement"]};
 const create=pack("create-party",R,{party}),support=pack("set-party-support",R,{partyId,percent:4});
 const make=(ops=[create,support],extra={},claims="")=>prepare([ev("formation",ops,{kind:"politics",importance:"minor",concerns:[R],title:"New political organization",description,...extra})],claims);
 const planFor=s=>buildTimelineConsequencePlan(s.candidate,w,s.claimContext,{playerPolity:R});
 const op=(patch=profile,quote=evidence,id=partyId)=>pack("update-party",R,{partyId:id,patch,evidence:quote});
 const response=(ops=[op()])=>({eventRepairs:[{eventId:"formation",eventNumber:1,reason:"Complete stated public platform",politicalActorOps:ops}],summary:"Controlled profile"});
 const s=make(),plan=planFor(s);
 assert.equal(plan.targets.length,0);
 assert.equal(plan.profileTargets?.length??0,1,"admitted sparse formation must have an exact review address");
 const early=buildTimelineConsequencePlan(s.candidate,w,s.claimContext,{playerPolity:R,allowStandaloneReview:false});
 assert.equal(early.profileTargets.length,0,"optional formation must not preempt a later segment's native correction");
 const earlyClaim=make([create],{description:evidence},"1~"+R+"~party-policy");
 assert.equal(buildTimelineConsequencePlan(earlyClaim.candidate,w,earlyClaim.claimContext,{playerPolity:R,allowStandaloneReview:false}).profileTargets.length,1,"explicit missing policy still has required priority");
 const budget=createJumpBudget({cap:3,only:SKIP_SPENDERS}),state={};let calls=0;
 const run=await runTimelineConsequenceCorrection({state,candidate:s.candidate,plan,budget,execute:async()=>{calls++;return response();}});
 assert.equal(run.applied,1,JSON.stringify(run));assert.equal(calls,1);assert.equal(budget.spent,1);
 await runTimelineConsequenceCorrection({state,candidate:s.candidate,plan,budget,execute:async()=>{calls++;return response();}});assert.equal(calls,1);
 const result=s.candidate.events[0].impacts.politicalActorOps;
 assert.deepEqual(result,[pack("create-party",R,{party:{...party,...profile}}),support]);
 const actual=getPoliticalProfile(advancePoliticalActorPreview(w,s.candidate.events),R).parties.find(p=>p.id===partyId);
 assert.deepEqual(actual,{...party,...profile,support:{percent:4,basis:"campaign-derived"}});
 assert.deepEqual(getPoliticalProfile(applyEventImpactsToWorld({world:w,events:s.candidate.events,requirePoliticalActorOps:true}).world,R).parties.find(p=>p.id===partyId),actual);
 for(const [label,ops] of [
  ["wrong party",[op(profile,evidence,id)]],
  ["fabricated quote",[op(profile,"Civic Reform Party will abolish elections.")]],
  ["cross-party quote",[op({publicDescription:"Yabloko, advocates rural subsidies.",publicPriorities:["rural subsidies"]},"Yabloko, advocates rural subsidies.")]],
  ["invented priority",[op({...profile,publicPriorities:["abolish elections"]})]],
  ["explicit reading",[op({...profile,seats:15})]],
  ["duplicate",[op(),op()]]
 ]){
  const next=make(),p=planFor(next),initial=JSON.stringify(next.candidate);
  const out=applyTimelineConsequenceResponse(next.candidate,p,response(ops));
  assert.equal(out.applied,0,label);assert.ok(out.rejected.length,label);assert.equal(JSON.stringify(next.candidate),initial,label);
 }
 for(const [label,ops,extra] of [
  ["unnamed",[create],{description:"A group has been founded."}],
  ["unscoped",[create],{concerns:[]}],
  ["private",[create],{audience:["recipient"]}],
  ["already described",[pack("create-party",R,{party:{...party,publicDescription:"Known platform"}})],{}],
  ["same-event explicit disposition",[create,pack("update-party",R,{partyId,patch:{publicDescription:null,publicPriorities:[],goals:[],publicForeignPolicy:[]}})],{}]
 ]){
  const p=planFor(make(ops,extra));assert.equal(p.profileTargets?.length??0,0,label);
 }
 const noResult=make(),none=applyTimelineConsequenceResponse(noResult.candidate,planFor(noResult),{eventRepairs:[],summary:"Nothing established"});
 assert.equal(none.applied,0);assert.deepEqual(noResult.candidate.events[0].impacts.politicalActorOps,[create,support]);
 const blocked=make(),noBudget=createJumpBudget({cap:1,only:SKIP_SPENDERS});noBudget.take("jump");
 assert.equal((await runTimelineConsequenceCorrection({state:{},candidate:blocked.candidate,plan:planFor(blocked),budget:noBudget,execute:async()=>{throw Error("unexpected call");}})).attempted,false);
 assert.equal(JSON.stringify(w),before);
});

test("explicit new-party policy and already-conserved transfers enrich creation without overlapping native lifecycle writes",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),partyId="rural-reform",party={id:partyId,name:"Rural Reform Party",ideology:"Agrarianism"};
 const evidence="The Rural Reform Party has adopted a programme to protect small farmers.";
 const profile={publicDescription:evidence,publicPriorities:["protect small farmers"]};
 const make=(op,claims)=>prepare([ev("new", [op], {kind:"politics",importance:"major",concerns:[R],description:evidence,title:"Party organization"})],claims);
 const proposed=pack("update-party",R,{partyId,patch:profile,evidence});
 for(const [label,operation,claims,expected] of [
  ["explicit policy",pack("create-party",R,{party}),"1~"+R+"~party-policy",pack("create-party",R,{party:{...party,...profile}})],
  ["conserved transfer",pack("transfer-party-seats",R,{newParties:[party],transfers:[{fromPartyId:"ruling",toPartyId:partyId,seats:5}]}),"1~"+R+"~parties",pack("transfer-party-seats",R,{newParties:[{...party,...profile}],transfers:[{fromPartyId:"ruling",toPartyId:partyId,seats:5}]})]
 ]){
  const s=make(operation,claims),plan=buildTimelineConsequencePlan(s.candidate,w,s.claimContext,{playerPolity:R});
  assert.equal(plan.profileTargets?.length??0,1,label);
  const out=applyTimelineConsequenceResponse(s.candidate,plan,{eventRepairs:[{eventId:"new",eventNumber:1,reason:"Exact source",politicalActorOps:[proposed]}],summary:"Controlled"});
  assert.equal(out.applied,1,JSON.stringify({label,out}));
  assert.deepEqual(s.candidate.events[0].impacts.politicalActorOps,[expected]);
  const final=getPoliticalProfile(advancePoliticalActorPreview(w,s.candidate.events),R);
  assert.deepEqual(final.parties.find(p=>p.id===partyId),{...party,...profile,...(label==="conserved transfer"?{seats:5}:{})});
  assert.equal(final.parties.find(p=>p.id==="ruling").seats,label==="conserved transfer"?75:80);
 }
});

test("standalone major strategic realignment uses one available correction slot, not a mandatory review",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse,runTimelineConsequenceCorrection}=await import("./timelineConsequenceCorrection.js");
 const VEN=VENEZUELA_R2_PROFILE.polityKey,US=VENEZUELA_R2_US.polityKey;
 const actor={...VENEZUELA_R2_PROFILE,government:{...VENEZUELA_R2_PROFILE.government,headOfState:{name:"Delcy Rodriguez"},headOfGovernment:{name:"Delcy Rodriguez"}}};
 const w=normalizeWorldState({customRegions:true,ownerCodes:[R,VEN,US],polityOverrides:Object.fromEntries([R,VEN,US].map(key=>[key,{name:key,status:"active"}])),politicalActors:{byPolity:{[R]:{polityKey:R,government:{form:"Republic"}},[VEN]:actor,[US]:VENEZUELA_R2_US}}});
 const previous=actor.ambitions[0],next="Pursue pragmatic cooperation with the United States",evidence=VENEZUELA_R2_PIVOT.description.split(". ")[0]+".";
 const make=(changes={})=>prepare([{...structuredClone(VENEZUELA_R2_PIVOT),...changes}],"");
 const planFor=(s,playerPolity=R)=>buildTimelineConsequencePlan(s.candidate,w,s.claimContext,{playerPolity});
 const s=make(),plan=planFor(s),budget=createJumpBudget({cap:3,only:SKIP_SPENDERS});let calls=0;
 assert.equal(plan.targets.length,0);assert.equal(plan.strategyTargets.length,1);
 const repair={eventId:s.candidate.events[0].id,eventNumber:1,polityKey:VEN,amendments:[{field:"ambitions",previous,next,evidence}]};
 const run=await runTimelineConsequenceCorrection({state:{},candidate:s.candidate,plan,budget,execute:async()=>{calls++;return {eventRepairs:[],strategyRepairs:[repair],summary:"Controlled"};}});
 assert.equal(run.applied,1,JSON.stringify(run));assert.equal(calls,1);
 const actual=getPoliticalProfile(advancePoliticalActorPreview(w,s.candidate.events),VEN);
 assert.deepEqual(actual.ambitions,[next]);assert.deepEqual(actual.goals,actor.goals);
 // Other major political/diplomatic events can have an explicit decision
 // maker even when no polity-stat mutation happens.
 for(const kind of ["politics","diplomacy"]){
  const s=make({kind,actors:[VEN],impacts:{politicalActorOps:[]}}),p=planFor(s);
  assert.equal(p.strategyTargets.length,1,kind);
  assert.equal(applyTimelineConsequenceResponse(s.candidate,p,{eventRepairs:[],strategyRepairs:[repair],summary:"Controlled"}).applied,1);
 }
 for(const [label,changes] of [
  ["no anchor",{impacts:{politicalActorOps:[]}}],
  ["ambiguous chooser",{actors:[VEN,US],impacts:{politicalActorOps:[]}}],
  ["conflicting chooser",{actors:[US]}],
  ["no source attribution",{title:"Diplomatic development",description:"A change was announced."}],
  ["minor",{importance:"minor"}],
  ["player related",{playerRelated:true}],
  ["unknown actor",{actors:["Unknown"],impacts:{politicalActorOps:[]}}]
 ])assert.equal(planFor(make(changes)).strategyTargets.length,0,label);
 assert.equal(planFor(make(),VEN).strategyTargets.length,0);
 const multi=make();assert.equal(buildTimelineConsequencePlan(multi.candidate,w,multi.claimContext,{playerPolity:R,playerPolities:[R,VEN]}).strategyTargets.length,0,"other human countries are protected");
 assert.equal(buildTimelineConsequencePlan(multi.candidate,w,multi.claimContext,{playerPolity:R,playerPolities:[R,"Unknown human"]}).strategyTargets.length,0,"unresolved human identity fails closed");
 assert.equal(buildTimelineConsequencePlan(multi.candidate,w,multi.claimContext,{playerPolity:R,allowStandaloneReview:false}).strategyTargets.length,0,"optional strategy must not spend before the final segment");
 const linked=prepare([structuredClone(VENEZUELA_R2_CAPTURE),structuredClone(VENEZUELA_R2_PIVOT)],"");
 // Use the pre-capture world for the previous regression's same-turn
 // piggyback case; a required repair is permitted even on an early segment.
 const earlier=normalizeWorldState({customRegions:true,ownerCodes:[R,VEN,US],polityOverrides:Object.fromEntries([R,VEN,US].map(key=>[key,{name:key,status:"active"}])),politicalActors:{byPolity:{[R]:{polityKey:R,government:{form:"Republic"}},[VEN]:VENEZUELA_R2_PROFILE,[US]:VENEZUELA_R2_US}}});
 const piggyback=buildTimelineConsequencePlan(linked.candidate,earlier,linked.claimContext,{playerPolity:R,allowStandaloneReview:false});
 assert.equal(piggyback.targets.length,1);assert.equal(piggyback.strategyTargets.length,1);
 const denied=make(),b=createJumpBudget({cap:1,only:SKIP_SPENDERS});b.take("jump");
 assert.equal((await runTimelineConsequenceCorrection({state:{},candidate:denied.candidate,plan:planFor(denied),budget:b,execute:async()=>{throw Error("unexpected call");}})).attempted,false);
});

test("new-party public evidence is uniquely attributed across concerned polities even with identical local IDs",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),party={id:"civic-reform",name:"Civic Reform Party"};
 const evidence="The Civic Reform Party adopted a programme to protect small farmers.";
 const make=(a=party,b=party,description=evidence)=>prepare([ev("ambiguous",[
  pack("create-party",R,{party:a}),pack("create-party",V,{party:b})
 ],{kind:"politics",concerns:[R,V],title:"New political organizations",description})],"");
 const planFor=s=>buildTimelineConsequencePlan(s.candidate,w,s.claimContext,{playerPolity:R});
 const response=(polityKey,quote)=>({eventRepairs:[{eventId:"ambiguous",eventNumber:1,reason:"Exact source",politicalActorOps:[pack("update-party",polityKey,{partyId:party.id,patch:{publicDescription:quote,publicPriorities:["protect small farmers"]},evidence:quote})]}],summary:"Controlled"});
 const ambiguous=make(),before=JSON.stringify(ambiguous.candidate),plan=planFor(ambiguous);
 assert.equal(plan.profileTargets.length,0,"same display name in two countries is not a unique evidence address");
 assert.equal(applyTimelineConsequenceResponse(ambiguous.candidate,plan,response(V,evidence)).applied,0);
 assert.equal(JSON.stringify(ambiguous.candidate),before);
 const quote="The Rural Civic Alliance adopted a programme to protect small farmers.";
 const named=()=>make({...party,aliases:["Rural Civic Alliance"]},{...party,aliases:["Coastal Civic Alliance"]},quote);
 const correct=named(),p=planFor(correct);
 assert.equal(p.profileTargets.length,1);assert.deepEqual(p.profileTargets[0].parties.map(row=>row.polityKey),[R]);
 assert.equal(applyTimelineConsequenceResponse(correct.candidate,p,response(R,quote)).applied,1);
 const final=advancePoliticalActorPreview(w,correct.candidate.events);
 assert.equal(getPoliticalProfile(final,R).parties.find(x=>x.id===party.id).publicDescription,quote);
 assert.equal(getPoliticalProfile(final,V).parties.find(x=>x.id===party.id).publicDescription,undefined);
 const wrong=named(),wrongBefore=JSON.stringify(wrong.candidate);
 assert.equal(applyTimelineConsequenceResponse(wrong.candidate,planFor(wrong),response(V,quote)).applied,0);
 assert.equal(JSON.stringify(wrong.candidate),wrongBefore);
});

test("a refused exact-source party reference is a bounded correction target even without a separate political claim",async()=>{
 const {buildTimelineConsequencePlan,applyTimelineConsequenceResponse,runTimelineConsequenceCorrection}=await import("./timelineConsequenceCorrection.js");
 const w=fixture(),before=JSON.stringify(w),patch={publicPriorities:["Independent courts"]};
 const refused=pack("update-party",R,{patch}),fixed=pack("update-party",R,{patch,partyId:id});
 const peer=pack("set-party-support",R,{partyId:"ruling",percent:48});
 const make=(ops=[refused],description="Yabloko adopts a platform of independent courts.",extra={})=>prepare([ev("reference",ops,{description,concerns:[R],...extra})],"");
 const planFor=s=>buildTimelineConsequencePlan(s.candidate,w,s.claimContext);
 const response=ops=>({eventRepairs:[{eventId:"reference",eventNumber:1,reason:"Exact source-named reference only",politicalActorOps:ops}],summary:"Controlled"});
 const s=make(),plan=planFor(s);
 assert.equal(plan.targets.length,1,"refusal itself establishes the repair obligation");
 assert.equal(JSON.parse(plan.userMessage).politicalTargets[0].referenceOnly.operationNumber,1);
 let calls=0;
 const budget=createJumpBudget({cap:3,only:SKIP_SPENDERS});budget.take("jump");
 const state={},result=await runTimelineConsequenceCorrection({state,candidate:s.candidate,plan,budget,execute:async()=>{calls++;return response([fixed]);}});
 assert.equal(result.applied,1,JSON.stringify(result));assert.equal(calls,1);assert.equal(budget.spent,2);
 assert.deepEqual(s.candidate.events[0].impacts.politicalActorOps,[fixed]);
 assert.deepEqual(getPoliticalProfile(applyEventImpactsToWorld({world:w,events:s.candidate.events,requirePoliticalActorOps:true}).world,R).parties.find(p=>p.id===id).publicPriorities,patch.publicPriorities);
 const sibling=make([refused,peer]),siblingPlan=planFor(sibling);
 assert.equal(applyTimelineConsequenceResponse(sibling.candidate,siblingPlan,response([fixed])).applied,1);
 assert.deepEqual(sibling.candidate.events[0].impacts.politicalActorOps,[fixed,peer],"original operation order retained");
 for(const [label,proposal] of [
  ["wrong ID",[pack("update-party",R,{partyId:"ruling",patch})]],
  ["changed payload",[pack("update-party",R,{partyId:id,patch:{publicPriorities:["Different policy"]}})]],
  ["extra mutation",[fixed,pack("set-party-support",R,{partyId:"ruling",percent:99})]],
  ["wrong polity",[pack("update-party",V,{partyId:id,patch})]],
  ["duplicate",[fixed,fixed]]
 ]){
  const next=make(),p=planFor(next),initial=JSON.stringify(next.candidate);
  const out=applyTimelineConsequenceResponse(next.candidate,p,response(proposal));
  assert.equal(out.applied,0,label);assert.equal(JSON.stringify(next.candidate),initial,label);
 }
 for(const [label,ops,description,extra] of [
  ["unnamed",[refused],"The opposition adopts a new platform.",{}],
  ["ambiguous",[refused],"Yabloko and Ruling party adopt a new platform.",{}],
  ["malformed payload",[pack("update-party",R,{patch:[]})],"Yabloko adopts a platform.",{}],
  ["competing write",[refused,pack("update-party",R,{partyId:id,patch:{publicPriorities:["Established policy"]}})],"Yabloko adopts a platform.",{}],
  ["private",[refused],"Yabloko adopts a platform.",{audience:["recipient"]}],
  ["multiple refusals",[refused,pack("update-party",R,{patch:{goals:["Another"]}})],"Yabloko adopts a platform.",{}]
 ]){
  const next=make(ops,description,extra),p=planFor(next);
  assert.equal(JSON.parse(p.userMessage).politicalTargets?.some(t=>t.referenceOnly),false,label);
 }
 const exhausted=make(),b=createJumpBudget({cap:1,only:SKIP_SPENDERS});b.take("jump");
 assert.equal((await runTimelineConsequenceCorrection({state:{},candidate:exhausted.candidate,plan:planFor(exhausted),budget:b,execute:async()=>{throw Error("unexpected call");}})).attempted,false);
 assert.equal(JSON.stringify(w),before);
});

test("omitted fiscal consequence uses the same bounded correction, preserves prose, and is admitted by native fiscal authority",async()=>{
 const {buildTimelineConsequencePlan,timelineConsequenceCorrectionTool,runTimelineConsequenceCorrection}=await import("./timelineConsequenceCorrection.js");
 const world=normalizeWorldState({nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner:"France",cashAsOfDate:"2026-01-01",liquidCashMinor:1000,source:{kind:"scenario",id:"finance"},monthlyCashFlows:{revenueMinor:300,ordinaryExpenditureMinor:150}}],settlement:{version:1,receipts:[]}}});
 const action={id:"tax-reform",kind:"action",source:"advisor",status:"planned",text:"Enact the specified tax reform."};
 const basis="The government has increased monthly revenue by 30 cents under the authorized reform.";
 const event=ev("fiscal-reform",[],{source:"ai",description:basis,kind:"player",playerRelated:true,tags:["Economy"],agency:{principal:"France",principalKind:"polity",sovereignPolity:"France",authority:"player-order",authorityRef:action.id},
  impacts:{actionIds:[action.id]},fiscalClaim:{lane:"rates",basis}});
 const {candidate,claimContext}=prepare([event],"");
 const inputs={world,game:{country:"France",gameDate:"2026-01-01",round:1},actions:[action],mode:"jump",shared:false,unseen:false,clearActions:true,toDate:"2026-01-04",priorEvents:[],previousEvents:[],directive:"Own Treasury current rates"};
 const plan=buildTimelineConsequencePlan(candidate,world,claimContext,{playerPolity:"France",fiscalContext:inputs});
 assert.equal(plan.fiscalReview.targets.length,1);
 assert.ok(timelineConsequenceCorrectionTool(plan).schema.properties.fiscalRepairs);
 const budget=createJumpBudget({cap:2,only:SKIP_SPENDERS});budget.take("jump");
 const state={},effect={actionId:action.id,effectiveDate:event.date,revenueDeltaMinor:"30",ordinaryExpenditureDeltaMinor:"0",cashDeltaMinor:"0",basis};
 const response={eventRepairs:[],summary:"Complete the fiscal consequence.",fiscalRepairs:[{eventId:event.id,eventNumber:1,effect}]};
 const result=await runTimelineConsequenceCorrection({state,candidate,plan,budget,execute:async()=>response});
 assert.equal(result.fiscalApplied,1,JSON.stringify(result));
 assert.equal(result.applied,0);
 assert.deepEqual(event.fiscalEffect,effect);assert.equal(event.description,basis);assert.equal(budget.spent,2);
});

test("fiscal correction is bounded, refuses stale or forged effects, and preserves independent political repairs",async()=>{
 const {buildTimelineConsequencePlan,timelineConsequenceCorrectionTool,applyTimelineConsequenceResponse}=await import("./timelineConsequenceCorrection.js");
 const {collectTimelineConsequenceToolCalls}=await import("./timelineConsequenceWire.js");
 const world=normalizeWorldState({...fixture(),nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner:"France",cashAsOfDate:"2026-01-01",liquidCashMinor:1000,source:{kind:"scenario",id:"finance"},monthlyCashFlows:{revenueMinor:300,ordinaryExpenditureMinor:150}}],settlement:{version:1,receipts:[]}}});
 const action={id:"tax-reform",kind:"action",source:"advisor",status:"planned",text:"Enact the specified tax reform."};
 const basis="The government has increased monthly revenue by 30 cents under the authorized reform.";
 const make=(extra={})=>ev("fiscal-reform",[],{source:"ai",description:basis,kind:"player",playerRelated:true,tags:["Economy"],agency:{principal:"France",principalKind:"polity",sovereignPolity:"France",authority:"player-order",authorityRef:action.id},
  impacts:{actionIds:[action.id]},...extra});
 const inputs={world,game:{country:"France",gameDate:"2026-01-01",round:1},actions:[action],mode:"jump",shared:false,unseen:false,clearActions:true,toDate:"2026-01-04",priorEvents:[],previousEvents:[],directive:"Own Treasury current rates"};
 const build=(events,claims="",opts={})=>{
  const {candidate,claimContext}=prepare(events,claims);
  const plan=buildTimelineConsequencePlan(candidate,world,claimContext,{playerPolity:"France",fiscalContext:inputs,...opts});
  return {candidate,plan};
 };
 const effect={actionId:action.id,effectiveDate:"2026-01-03",revenueDeltaMinor:"30",ordinaryExpenditureDeltaMinor:"0",cashDeltaMinor:"0",basis};
 assert.equal(build([make()]).plan.fiscalReview,null,"a tag alone cannot spend a request");
 assert.equal(build([make({impacts:{actionIds:[action.id],polityChanges:[{code:"France",stats:{backend:{budgetBalance:2}}}]}})]).plan.fiscalReview.targets.length,1);
 assert.equal(build([make({fiscalClaim:{lane:"rates",basis}})],"",{allowStandaloneReview:false}).plan.fiscalReview.targets.length,1,"explicit incomplete assertion may be repaired before final segment");
 assert.equal(build([make({fiscalEffect:effect,fiscalClaim:{lane:"rates",basis}})]).plan.fiscalReview,null,"no rewriting existing valid effects");
 for(const bad of [{...effect,actionId:"not-authorized"},{...effect,basis:"Unsupported invented realized monetary consequence."},{...effect,revenueDeltaMinor:"100"},{...effect,revenueDeltaMinor:"0",cashDeltaMinor:"30"}]){
  const event=make({fiscalClaim:{lane:"rates",basis}}),{candidate,plan}=build([event]);
  const result=applyTimelineConsequenceResponse(candidate,plan,{eventRepairs:[],summary:"bad",fiscalRepairs:[{eventId:event.id,eventNumber:1,effect:bad}]});
  assert.equal(result.fiscalApplied,0,JSON.stringify(result));assert.equal(event.fiscalEffect,undefined);
 }
 const political=ev("political",[pack("set-party-support",R,{partyId:"invented-id",percent:44})],{description:"Yabloko rises to 44 percent in polling."});
 const event=make({fiscalClaim:{lane:"rates",basis}}),{candidate,plan}=build([political,event],"1~"+R+"~parties");
 const tool=timelineConsequenceCorrectionTool(plan);
 const response={eventRepairs:[{eventId:political.id,eventNumber:1,reason:"Exact canonical party named by source.",politicalActorOps:[pack("set-party-support",R,{partyId:id,percent:44})]}],summary:"Repair",fiscalRepairs:Array.from({length:4},()=>({eventId:event.id,eventNumber:2,effect}))};
 const merged=collectTimelineConsequenceToolCalls([{function:{name:tool.name,arguments:JSON.stringify(response)}}],tool);
 assert.equal(merged.fiscalRepairs,null);
 const result=applyTimelineConsequenceResponse(candidate,plan,merged);
 assert.equal(result.applied,1,JSON.stringify(result));assert.equal(result.fiscalApplied,0);assert.equal(event.fiscalEffect,undefined);
});

test("F6 live regression: misplaced mixed-lane fiscal effect is reviewed with its exact second cited order",async()=>{
 const {normalizeGameplayPayload}=await import("./gameplaySchemas.js");
 const {buildFiscalConsequenceReview,applyFiscalConsequenceReview,admittedFiscalConsequenceIds}=await import("./fiscalConsequenceReview.js");
 const {bindWorldEventAuthorityRefs}=await import("./nativeWorldIntegrity.js");
 const world=normalizeWorldState({nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner:"France",cashAsOfDate:"2026-01-01",liquidCashMinor:1000,source:{kind:"scenario",id:"finance"},monthlyCashFlows:{revenueMinor:300,ordinaryExpenditureMinor:150}}],settlement:{version:1,receipts:[]}}});
 const actions=["broad-reform","specific-decree"].map(id=>({id,kind:"action",source:"advisor",status:"planned",text:"Enact the specified tax reform."}));
 const basis="Effective immediately, monthly revenue is raised by 30 cents and ordinary expenditure reduced by 10 cents; no exceptional cash receipt.";
 const effect={actionId:actions[1].id,effectiveDate:"2026-01-03",revenueDeltaMinor:"30",ordinaryExpenditureDeltaMinor:"-10",cashDeltaMinor:"0",basis};
 const malformed={...effect,cashDeltaMinor:"40",basis:"Paraphrased rates and savings."};
 const raw=ev("fiscal-reform",[],{description:basis,kind:"player",playerRelated:true,tags:["Economy"],impacts:{actionIds:actions.map(a=>a.id),fiscalEffect:malformed}});
 const context={world,game:{country:"France",gameDate:"2026-01-01",round:1},actions,mode:"jump",shared:false,unseen:false,clearActions:true,toDate:"2026-01-04",priorEvents:[],previousEvents:[],directive:"Own Treasury current rates"};
 const candidate=normalizeGameplayPayload("jumpForward",{events:[raw],clearActions:true,stopDate:context.toDate,summary:"Decree"});
 const e=candidate.events[0];
 assert.deepEqual(e.fiscalEffect,malformed);
 assert.equal(e.impacts.fiscalEffect,undefined);
 assert.equal(normalizeEvents([e])[0].fiscalEffectIncomplete,true);
 assert.equal(admittedFiscalConsequenceIds(context,[e]).size,0);
 const review=buildFiscalConsequenceReview(candidate,context,{allowStandaloneReview:true});
 assert.equal(review.targets.length,1);
 assert.equal(review.targets[0].scope.actionId,actions[1].id);
 assert.equal(e.agency,undefined,"projection must not mutate source provenance");
 const row={eventId:e.id,eventNumber:1,effect};
 assert.equal(applyFiscalConsequenceReview(candidate,review,[{...row,effect:{...effect,actionId:actions[0].id}}]).applied,0);
 assert.equal(applyFiscalConsequenceReview(candidate,review,[{...row,effect:{...effect,cashDeltaMinor:"40"}}]).applied,0);
 assert.equal(applyFiscalConsequenceReview(candidate,review,[row]).applied,1);
 assert.deepEqual(e.fiscalEffect,effect);
 assert.deepEqual([...admittedFiscalConsequenceIds(context,[e])],[e.id]);
 bindWorldEventAuthorityRefs(candidate,{world,gameCountry:"France",actions,chats:[]});
 assert.equal(candidate.events[0].agency.sovereignActors[0].authorityRef,actions[1].id);
 assert.equal(buildFiscalConsequenceReview(candidate,context,{allowStandaloneReview:true}),null);
 const foreign={...raw,impacts:{...raw.impacts,fiscalEffect:{...malformed,actionId:"not-authorized"}}};
 const rejected=normalizeGameplayPayload("jumpForward",{events:[foreign]});
 assert.equal(buildFiscalConsequenceReview(rejected,context,{allowStandaloneReview:true}),null);
 const forged=normalizeGameplayPayload("jumpForward",{events:[{...raw,agency:{principal:"France",principalKind:"polity",sovereignPolity:"France",authority:"player-order",authorityRef:"not-authorized"}}]});
 assert.equal(buildFiscalConsequenceReview(forged,context,{allowStandaloneReview:true}),null);
 const conflict=normalizeGameplayPayload("jumpForward",{events:[{...raw,fiscalEffect:effect}]}).events[0];
 assert.equal(conflict.fiscalEffect,undefined);
 assert.equal(conflict.fiscalEffectIncomplete,true);
 assert.equal(admittedFiscalConsequenceIds(context,[conflict]).size,0);
});


test("F6C omitted clearActions uses the same fiscal review and commit semantics",async()=>{
 const {segmentClearsActions,mergeSegmentPayloads}=await import("./jumpSegments.js");
 const {normalizeGameplayPayload}=await import("./gameplaySchemas.js");
 const {buildFiscalConsequenceReview}=await import("./fiscalConsequenceReview.js");
 const {readFileSync}=await import("node:fs");
 const world=normalizeWorldState({nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner:"France",cashAsOfDate:"2026-01-01",liquidCashMinor:1000,source:{kind:"scenario",id:"finance"},monthlyCashFlows:{revenueMinor:300,ordinaryExpenditureMinor:150}}],settlement:{version:1,receipts:[]}}});
 const actions=["broad-reform","specific-decree"].map(id=>({id,kind:"action",source:"advisor",status:"planned",text:"Enact the specified tax reform."}));
 const raw=ev("fiscal-reform",[],{description:"The government enacted the fiscal decree, improving the ordinary net position.",kind:"economy",playerRelated:true,impacts:{actionIds:actions.map(a=>a.id),fiscalEffect:{actionId:actions[1].id,effectiveDate:"2026-01-03",revenueDeltaMinor:"30",ordinaryExpenditureDeltaMinor:"-10",cashDeltaMinor:"40",basis:"Paraphrased rates and savings."}}});
 const candidate=normalizeGameplayPayload("jumpForward",{events:[raw],stopDate:"2026-01-04",summary:"Decree"});
 assert.equal(candidate.clearActions,undefined);
 const context={world,game:{country:"France",gameDate:"2026-01-01",round:1},actions,mode:"jump",shared:false,unseen:false,toDate:candidate.stopDate,priorEvents:[],previousEvents:[],directive:"Own Treasury current rates"};
 for(const value of [undefined,true,false]){
  const input={...candidate,clearActions:value};
  const clears=segmentClearsActions(input);
  assert.equal(clears,mergeSegmentPayloads([input]).clearActions);
  const review=buildFiscalConsequenceReview(input,{...context,clearActions:clears},{allowStandaloneReview:true});
  assert.equal(review?.targets.length??0,value===false?0:1);
 }
 assert.equal(segmentClearsActions(candidate,{clearActions:false}),false);
 assert.equal(segmentClearsActions({...candidate,clearActions:false},{clearActions:true}),true);
 const gameplay=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
 assert.match(gameplay,/clearActions:segmentClearsActions\(candidate,context\.amend\)/);
});
