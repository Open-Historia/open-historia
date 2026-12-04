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
