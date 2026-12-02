/*! Open Historia - existing Proceed -> accepted fiscal outcome regressions. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeWorldState,normalizeActions,normalizeActionEntry,normalizeEvents,applyEventImpactsToWorld,prepareProjectTurn } from "./gameState.js";
import { approveAdvisorAction } from "../Game/GameUI/advisorActionApproval.js";
import { actionProposalsFromReply,planApprovedAdvisorAction,advisorActionCardState } from "../Game/GameUI/advisorActionReview.js";
import { rewordAction,orderEditBlock } from "./actionEdit.js";
import { acceptedFiscalActionReview } from "./fiscalActionTurn.js";
import { fiscalActionPrompt,fiscalActionDirective,createManualFiscalDraft,approveManualFiscalAction,APPROVE_FISCAL_DRAFT,isApprovedFiscalAction } from "./fiscalAction.js";
import { getGameplayTool,withFiscalActionOutcomes,normalizeGameplayPayload,validateGameplayPayload } from "../Game/AI/gameplaySchemas.js";
const fromDate="1912-01-01",toDate="1912-01-31",host="France",round=2;
const game={country:host,gameDate:fromDate,round:1};
const period={fromDate,toDate,host,round};
const messageId="advisor-reply-fiscal-test-0001";
const base=()=>normalizeWorldState({countryStats:{France:{economy:{gdp:12000000,budgetBalance:0,publicDebt:0}}},
 projects:[{id:"roads",name:"Roads",ownerCode:host,status:"active",funding:"normal",spent:0,progress:0,plan:{durationDays:365,monthlyCost:1,milestones:[],effects:[]}}],
 nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner:host,cashAsOfDate:fromDate,liquidCashMinor:300,
 source:{kind:"scenario",id:"fixture:France"},monthlyCashFlows:{revenueMinor:300,ordinaryExpenditureMinor:150}}],
 settlement:{version:1,receipts:[]}}});
const propose=(metric="ordinaryExpenditureMinor",maxDeltaMinor="-90")=>actionProposalsFromReply([{title:"Fiscal reform",text:"Implement the proposed fiscal reform.",kind:"action",fiscalIntent:{metric,maxDeltaMinor}}],messageId).proposals[0];
const queue=(metric,limit)=>normalizeActions(planApprovedAdvisorAction([],propose(metric,limit),normalizeActionEntry).next);
const eventFor=(action,deltaMinor="-60",patch={})=>normalizeEvents([{id:"reform",date:"1912-01-12",title:"Fiscal reform implemented",description:"The government implements its approved reform.",playerRelated:true,agency:{principal:host},impacts:{actionIds:[action.id]},fiscalOutcome:{actionId:action.id,deltaMinor,effectiveDate:"1912-01-12"},...patch}]);
const inputs=(world,actions,events,patch={})=>({world,game,actions,events,mode:"jump",shared:false,unseen:false,clearActions:true,toDate,...patch});
const run=(world,actions,events)=>{
 const fiscal=acceptedFiscalActionReview(inputs(world,actions,events));
 const token=prepareProjectTurn({baseWorld:world,...period,fiscalRateReview:fiscal?.review});
 const eventWorld=applyEventImpactsToWorld({world,events,motion:{originDate:fromDate,statsToDate:toDate,round},projectTurn:token}).world;
 const next=token.finish(eventWorld,{events}).released.world;
 fiscal?.verifyEvents(normalizeEvents(JSON.parse(JSON.stringify(events))));
 return next;
};
test("ordinary Proceed is sole approval; queue persistence, same-ID retry and cancellation keep exact bound",async()=>{
 const proposal=propose();let actions=[],writes=0,checks=0;
 let saved=[{id:messageId,role:"advisor",text:"Proposal",actionProposals:[proposal]}];
 const options={threadId:"chief",messageId,proposalId:proposal.id,normalizeAction:normalizeActionEntry,
 readAdvisorMessages:async()=>saved,mutateActionsState:async fn=>{const next=fn(actions);if(next){actions=normalizeActions(next);writes++;}},
 mutateAdvisorState:async fn=>{saved=fn(saved);},assertFiscalAvailable:async()=>{checks++;}};
 assert.deepEqual(actions,[]);
 await assert.rejects(approveAdvisorAction({...options,assertFiscalAvailable:null}),/available solo/);
 await assert.rejects(approveAdvisorAction({...options,sharedGame:true}),/available solo/);
 assert.equal(writes,0);
 const receipt=await approveAdvisorAction(options);
 assert.equal(receipt.status,"queued");assert.equal(writes,1);assert.equal(checks,1);
 actions=normalizeActions(JSON.parse(JSON.stringify(actions)));
 assert.deepEqual(actions[0].fiscalIntent,proposal.fiscalIntent);
 assert.equal(advisorActionCardState(proposal,receipt,actions[0]),"queued");
 assert.deepEqual(await approveAdvisorAction(options),receipt);
 assert.equal(writes,1);
 assert.match(fiscalActionPrompt(actions[0]),/Approved fiscal limit: ordinaryExpenditureMinor -90/);
 assert.equal(fiscalActionPrompt({...actions[0],status:"resolved"}),"");
 assert.match(orderEditBlock(actions[0]),/Cancel this fiscal Action/);
 assert.equal(rewordAction(actions[0],{text:"Different terms"}).fiscalIntent,undefined);
 assert.throws(()=>planApprovedAdvisorAction([{...actions[0],fiscalIntent:{...proposal.fiscalIntent,maxDeltaMinor:"-91"}}],proposal,normalizeActionEntry),/different contents/);
});
test("actual partial changes in all four directions use the same native daily payment clock",()=>{
 for(const [metric,limit,actual,expectedRevenue,expectedExpenditure] of [
 ["revenueMinor","90","60",340,150],["revenueMinor","-90","-60",260,150],
 ["ordinaryExpenditureMinor","90","60",300,190],["ordinaryExpenditureMinor","-90","-60",300,110]]){
   const world=base(),before=structuredClone(world),actions=queue(metric,limit),events=eventFor(actions[0],actual);
   const next=run(world,actions,events);
   const row=next.nationalTreasury.settlement.receipts[0];
   assert.equal(row.revenueMinor,expectedRevenue);assert.equal(row.ordinaryExpenditureMinor,expectedExpenditure);
   const amendment=next.nationalTreasury.settlement.rateAmendments[0];
   assert.equal(amendment.monthlyCashFlows[metric],(metric==="revenueMinor"?300:150)+Number(actual));
   assert.equal(amendment.sourceEventId,"reform");
   assert.ok(next.projects[0].spent>0);
   assert.deepEqual(world,before);
   assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury,next.nationalTreasury);
 }
});
test("failed or deferred policy can explicitly enact zero; unanswered order has no native effect",()=>{
 const world=base(),actions=queue(),events=eventFor(actions[0],"0");
 const fiscal=acceptedFiscalActionReview(inputs(world,actions,events));
 assert.equal(fiscal.review,null);
 const next=run(world,actions,events);
 assert.equal(next.nationalTreasury.settlement.rateAmendments,undefined);
 assert.equal(next.nationalTreasury.settlement.receipts[0].ordinaryExpenditureMinor,150);
 assert.equal(acceptedFiscalActionReview(inputs(world,actions,[])),null);
 assert.throws(()=>fiscal.verifyEvents([]),/source changed/);
});
test("unapproved, missing, duplicated, excessive and opposite outcomes fail before any settlement",()=>{
 const world=base(),actions=queue(),events=eventFor(actions[0]);
 const cases=[
 inputs(world,[],events),inputs(world,actions,eventFor(actions[0],"-91")),inputs(world,actions,eventFor(actions[0],"1")),
 inputs(world,actions,events,{shared:true}),inputs(world,actions,events,{unseen:true}),inputs(world,actions,events,{mode:"gm"}),
 inputs(world,actions,events,{clearActions:false}),inputs(world,actions,[{...events[0],fiscalOutcome:undefined}]),
 inputs(world,actions,[...events,{...events[0],id:"another"}]),
 inputs(world,actions,eventFor(actions[0],"-60",{playerRelated:false})),
 inputs(world,actions,eventFor(actions[0],"-60",{date:"1912-01-13"})),
 inputs(world,actions.map(a=>({...a,source:"manual"})),events),
 ];
 for(const candidate of cases)assert.throws(()=>acceptedFiscalActionReview(candidate),/Fiscal Action:/);
 const fiscal=acceptedFiscalActionReview(inputs(world,actions,events));
 assert.throws(()=>fiscal.verifyEvents([{...events[0],fiscalOutcome:{...events[0].fiscalOutcome,deltaMinor:"-80"}}]),/source changed/);
 assert.throws(()=>fiscal.verifyEvents([]),/source changed/);
 assert.throws(()=>normalizeEvents([{...events[0],fiscalOutcome:{...events[0].fiscalOutcome,deltaMinor:3}}]),/invalid dated outcome/);
});
test("malformed proposal metadata is refused rather than silently discarded",()=>{
 for(const raw of [{metric:"debt",maxDeltaMinor:"1"},{metric:"revenueMinor",maxDeltaMinor:1},{metric:"revenueMinor",maxDeltaMinor:"0"},{metric:"revenueMinor",maxDeltaMinor:"001"},{metric:"revenueMinor",maxDeltaMinor:"1",approved:true}]){
   const result=actionProposalsFromReply([{title:"Reform",fiscalIntent:raw}],messageId);
   assert.equal(result.proposals.length,0);assert.equal(result.problems.length,1);
 }
 assert.equal(actionProposalsFromReply([{title:"Talks",kind:"chat",fiscalIntent:propose().fiscalIntent}],messageId).proposals.length,0);
});
test("the actual gameplay caller verifies final event identity before commit and passes the native review before forecasting",()=>{
 const src=readFileSync(new URL("../Game/AI/gameplay.js",import.meta.url),"utf8");
 assert.match(src,/acceptedFiscalActionReview\(\{world:baseWorld,game:baseGame,events:freshEvents,actions:plannedActionSnapshot/);
 assert.match(src,/prepareProjectTurn\(\{[^\n]+fiscalRateReview:fiscal\?\.review/);
 assert.match(src,/projectTurn\?\.finish\(world,\{events:fiscalEvents\}\)/);
 assert.match(src,/fiscal\?\.verifyEvents\(dedupeEventLog\(normalizeEvents\(nextEvents\)\)\)/);
 const schema=readFileSync(new URL("../Game/AI/gameplaySchemas.js",import.meta.url),"utf8");
 assert.match(schema,/const fiscalOutcomeSchema=\{[\s\S]*?required:\["actionId","deltaMinor","effectiveDate"\]/);
 assert.match(src,/withFiscalActionOutcomes\(taskTool,/);
 assert.match(src,/segmentVariables.fiscalActionDirective/);
});

test("default skip contract is unchanged; fiscal fields ride only a skip with a pending reviewed fiscal Action",()=>{
 const actions=queue(),lean=getGameplayTool("jumpForward");
 assert.equal(lean.schema.properties.events.items.properties.fiscalOutcome,undefined);
 assert.equal(withFiscalActionOutcomes(lean,false),lean);
 const sent=withFiscalActionOutcomes(lean,Boolean(fiscalActionDirective(actions)));
 assert.deepEqual(sent.schema.properties.events.items.properties.fiscalOutcome.required,["actionId","deltaMinor","effectiveDate"]);
 assert.ok(JSON.stringify(sent.schema).length-JSON.stringify(lean.schema).length<400);
 assert.equal(fiscalActionDirective(actions,eventFor(actions[0])), "");
 assert.equal(fiscalActionDirective([]),"");
 const directive=fiscalActionDirective(actions,[],{asOfDate:fromDate,monthlyCashFlows:{revenueMinor:300,ordinaryExpenditureMinor:150},pendingRates:[{effectiveDate:"1912-02-01",monthlyCashFlows:{revenueMinor:400,ordinaryExpenditureMinor:100}}]});
 assert.match(directive,/"revenueMinor":400,"ordinaryExpenditureMinor":100/);
 assert.match(directive,/must follow 1912-02-01/);
 const ui=readFileSync(new URL("../Game/GameUI/actions.jsx",import.meta.url),"utf8");
 assert.match(ui,/if \(movesUnit\(taken.removed\)\) return \{next:null,outcome:ORDER_NOT_REMOVED\}/);
 assert.match(ui,/if \(taken.removed\?\.fiscalIntent && isSimulationBusy\(\)\) return \{next:null,outcome:TURN_RUNNING_NOTE\}/);
});

test("actual checked jump contract retains the optional fiscal outcome through provider normalization",()=>{
 const action=queue()[0];
 const outcome={actionId:action.id,deltaMinor:"-60",effectiveDate:"1912-01-12"};
 const raw={summary:"Fiscal reform",stopDate:toDate,clearActions:true,events:[{
  date:"1912-01-12",title:"Reform enacted",description:"The government reduces spending.",
  importance:"major",kind:"player",playerRelated:true,notable:true,tags:["Economy"],
  warId:"",combatants:[],impacts:{actionIds:[action.id],regionTransfers:[],polityChanges:[],
  createdChats:[],unitOps:[],markerOps:[],spyOps:[],regionClaims:[]},fiscalOutcome:outcome,
 }],storylineUpdates:"",warUpdates:"",relationUpdates:"",agreementUpdates:""};
 for(const task of ["jumpForward","autoJumpForward"]){
  const normalized=normalizeGameplayPayload(task,raw);
  const checked=validateGameplayPayload(task,normalized);
  assert.equal(checked.valid,true,checked.error);
  assert.deepEqual(normalized.events[0].fiscalOutcome,outcome);
  assert.deepEqual(normalizeEvents(normalized.events)[0].fiscalOutcome,outcome);
  assert.equal(validateGameplayPayload(task,{...normalized,events:[{...normalized.events[0],fiscalOutcome:{...outcome,approved:true}}]}).valid,false);
 }
});

test("one-off reviewed Actions settle actual income/expense once, with zero leaving no cash movement",()=>{
 for(const [limit,actual,expected] of [["90","60",410],["-90","-60",290],["90","90",440],["-90","-90",260],["-90","0",350]]){
   const world=base(),before=structuredClone(world),actions=queue("cashDeltaMinor",limit),events=eventFor(actions[0],actual);
   assert.match(fiscalActionPrompt(actions[0]),/once, positive income\/negative expense/);
   assert.doesNotMatch(fiscalActionPrompt(actions[0]),/per 30 days/);
   const fiscal=acceptedFiscalActionReview(inputs(world,actions,events));
   const next=run(world,actions,events),receipt=next.nationalTreasury.settlement.receipts[0];
   assert.equal(receipt.closingCashMinor,expected);
   assert.equal(receipt.revenueMinor,300);assert.equal(receipt.ordinaryExpenditureMinor,150);
   assert.equal(receipt.ordinaryProjectMinor,100);
   assert.equal(next.nationalTreasury.settlement.rateAmendments,undefined);
   if(actual==="0"){
     assert.equal(fiscal.review,null);assert.equal(receipt.exceptionalTransactions,undefined);
   }else{
     assert.equal(fiscal.review.cashOutcomes.length,1);
     assert.equal(fiscal.review.outcomes.length,0);
     assert.deepEqual(receipt.exceptionalTransactions.map(({actionId,sourceEventId,date,deltaMinor})=>({actionId,sourceEventId,date,deltaMinor})),
       [{actionId:actions[0].id,sourceEventId:"reform",date:"1912-01-12",deltaMinor:actual}]);
   }
   assert.equal(next.countryStats.France.economy.publicDebt,world.countryStats.France.economy.publicDebt);
   assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury,next.nationalTreasury);
   assert.deepEqual(world,before);
   assert.deepEqual(run(world,actions,events).nationalTreasury,next.nationalTreasury);
 }
});
test("same-day cash and recurring outcomes remain distinct in the same accepted settlement",()=>{
 const world=base(),cash=queue("cashDeltaMinor","50")[0],rate={...queue("revenueMinor","60")[0],id:"other-reviewed-rate"};
 const events=[...eventFor(cash,"40"),...eventFor(rate,"60",{id:"second"})];
 const fiscal=acceptedFiscalActionReview(inputs(world,[cash,rate],events));
 assert.equal(fiscal.review.outcomes.length,1);assert.equal(fiscal.review.cashOutcomes.length,1);
 const next=run(world,[cash,rate],events),receipt=next.nationalTreasury.settlement.receipts[0];
 assert.equal(receipt.revenueMinor,340);assert.equal(receipt.closingCashMinor,430);
 assert.equal(next.nationalTreasury.settlement.rateAmendments.length,1);
 assert.equal(receipt.exceptionalTransactions.length,1);
 assert.equal(receipt.exceptionalTransactions[0].sourceEventId,"reform");
 assert.equal(next.nationalTreasury.settlement.rateAmendments[0].sourceEventId,"second");
});
test("one-off limits, date, scope, source and native review cannot be forged",()=>{
 const world=base(),actions=queue("cashDeltaMinor","-90"),events=eventFor(actions[0],"-60");
 const inputsFor=(events,patch={})=>inputs(world,actions,events,patch);
 for(const candidate of [
   inputsFor(eventFor(actions[0],"-91")),inputsFor(eventFor(actions[0],"1")),
   inputsFor(eventFor(actions[0],"-60",{fiscalOutcome:{actionId:actions[0].id,deltaMinor:"-60",effectiveDate:"1912-02-01"}})),
   inputsFor(events,{shared:true}),inputsFor(events,{unseen:true}),inputsFor(events,{mode:"gm"}),
   inputsFor([...events,...eventFor(actions[0],"-20",{id:"second"})])
 ])assert.throws(()=>acceptedFiscalActionReview(candidate),/Fiscal Action:/);
 const fiscal=acceptedFiscalActionReview(inputsFor(events)),r=fiscal.review;
 const prepare=review=>prepareProjectTurn({baseWorld:world,...period,fiscalRateReview:review});
 for(const review of [
   {...r,authorizeCash:undefined},{...r,authorizeCash:()=>false},
   {...r,cashOutcomes:[{...r.cashOutcomes[0],deltaMinor:"-80"}]},
   {...r,events:[{...events[0],description:"Rejected"}]},
   {...r,actions:[{...actions[0],fiscalIntent:{metric:"revenueMinor",maxDeltaMinor:"-90"}}]},
   {...r,cashOutcomes:[],outcomes:[{actionId:actions[0].id,sourceEventId:"reform",effectiveDate:"1912-01-12",monthlyCashFlows:{revenueMinor:1,ordinaryExpenditureMinor:1}}],authorize:()=>true}
 ])assert.throws(()=>prepare(review),/Treasury:|Fiscal Action:/);
 const token=prepare(r);
 const eventWorld=applyEventImpactsToWorld({world,events,motion:{originDate:fromDate,statsToDate:toDate,round},projectTurn:token}).world;
 assert.deepEqual(eventWorld.nationalTreasury,world.nationalTreasury);
 assert.throws(()=>token.finish(eventWorld,{events:[]}),/fiscal source changed/);
 assert.throws(()=>fiscal.verifyEvents([{...events[0],fiscalOutcome:{...events[0].fiscalOutcome,deltaMinor:"-80"}}]),/source changed/);
 assert.equal(token.finish(eventWorld,{events}).released.world.nationalTreasury.settlement.receipts[0].closingCashMinor,290);
});
test("one-off authorization stays conditional and describes a single cash movement, not a rate",()=>{
 const actions=queue("cashDeltaMinor","100"),lean=getGameplayTool("jumpForward");
 const directive=fiscalActionDirective(actions,[],{liquidCashMinor:"12345",monthlyCashFlows:{revenueMinor:10,ordinaryExpenditureMinor:10},asOfDate:fromDate});
 assert.match(directive,/One-off cashDeltaMinor/);assert.match(directive,/12345/);
 assert.match(directive,/effective within this accepted time advance/);
 assert.doesNotMatch(directive,/Native fiscal rates/);
 assert.equal(fiscalActionDirective(actions,eventFor(actions[0],"0")),"");
 const sent=withFiscalActionOutcomes(lean,Boolean(directive));
 assert.deepEqual(sent.schema.properties.events.items.properties.fiscalOutcome.required,["actionId","deltaMinor","effectiveDate"]);
});
test("unaffordable accepted exceptional expense holds the entire prepared turn without changing the base",()=>{
 const world=base();
 world.nationalTreasury.accounts[0].liquidCashMinor=0;
 world.nationalTreasury.accounts[0].monthlyCashFlows={revenueMinor:0,ordinaryExpenditureMinor:0};
 const before=structuredClone(world),actions=queue("cashDeltaMinor","-5"),events=eventFor(actions[0],"-5");
 assert.throws(()=>run(world,actions,events),/insufficient cash for accepted exceptional expenditure/);
 assert.deepEqual(world,before);
});

test("reviewed direct fiscal orders settle through the same bounded accepted-turn contract",()=>{
 const w=base(),manual=normalizeActionEntry({kind:"action",source:"manual",status:"planned",text:"Improve tax collection with a quantified recurring revenue limit."});
 const draft=createManualFiscalDraft({intent:{metric:"revenueMinor",maxDeltaMinor:"90"},text:manual.text,game,campaignId:"campaign"});
 const approve=(patch={})=>approveManualFiscalAction({action:manual,draft,game,campaignId:"campaign",approval:APPROVE_FISCAL_DRAFT,...patch});
 for(const patch of [{approval:""},{campaignId:"wrong"},{game:{...game,round:2}},{action:{...manual,text:"changed"}}])assert.throws(()=>approve(patch),/reviewed fiscal order changed/);
 const action=normalizeActionEntry(approve());assert.equal(action.source,"reviewed-fiscal");assert.equal(isApprovedFiscalAction(action,game),true);
 assert.equal(isApprovedFiscalAction({...action,text:"different"},game),false);
 assert.equal(isApprovedFiscalAction({...action,fiscalIntent:{...action.fiscalIntent,maxDeltaMinor:"900"}},game),false);
 assert.equal(isApprovedFiscalAction(action,{...game,country:"Germany"}),false);
 assert.equal(isApprovedFiscalAction(action,{...game,playerControl:{revision:1}}),false);
 const n=run(w,[action],eventFor(action,"60"));
 assert.equal(n.nationalTreasury.settlement.rateAmendments[0].monthlyCashFlows.revenueMinor,360);
 for(const changed of [{...action,fiscalApproval:undefined},{...action,text:"different"},{...action,source:"manual"}])
  assert.throws(()=>acceptedFiscalActionReview(inputs(w,[changed],eventFor(changed,"60"))),/Fiscal Action:/);
 assert.equal(rewordAction(action,{text:"Changed"}).fiscalApproval,undefined);
 const cashDraft=createManualFiscalDraft({intent:{metric:"cashDeltaMinor",maxDeltaMinor:"90"},text:manual.text,game,campaignId:"campaign"});
 const cash=normalizeActionEntry(approve({draft:cashDraft})),paid=run(w,[cash],eventFor(cash,"60"));
 assert.equal(paid.nationalTreasury.settlement.receipts[0].exceptionalTransactions[0].deltaMinor,"60");
});
test("action refinement offers optional fiscal terms, without making ordinary output require them",()=>{
 const ordinary={kind:"action",title:"Reform",text:"Improve services."};
 assert.equal(validateGameplayPayload("descriptionToAction",ordinary).valid,true);
 assert.equal(validateGameplayPayload("descriptionToAction",{...ordinary,fiscalIntent:{metric:"revenueMinor",maxDeltaMinor:"90"}}).valid,true);
 assert.equal(validateGameplayPayload("descriptionToAction",{...ordinary,fiscalIntent:{metric:"debt",maxDeltaMinor:"90"}}).valid,false);
 const ui=readFileSync(new URL("../Game/GameUI/actions.jsx",import.meta.url),"utf8");
 assert.match(ui,/queueManualFiscalAction\(\{action:nextAction,draft:fiscalDraft,game,campaignId,approval:APPROVE_FISCAL_DRAFT\}\)/);
 assert.match(ui,/setFiscalDraft\(refined.fiscalDraft\?\?null\)/);
 assert.match(ui,/setInputValue\(event.target.value\);setFiscalDraft\(null\)/);
});
