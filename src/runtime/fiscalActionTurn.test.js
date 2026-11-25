/*! Open Historia - existing Proceed -> accepted fiscal outcome regressions. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeWorldState,normalizeActions,normalizeActionEntry,normalizeEvents,applyEventImpactsToWorld,prepareProjectTurn } from "./gameState.js";
import { approveAdvisorAction } from "../Game/GameUI/advisorActionApproval.js";
import { actionProposalsFromReply,planApprovedAdvisorAction,advisorActionCardState } from "../Game/GameUI/advisorActionReview.js";
import { rewordAction,orderEditBlock } from "./actionEdit.js";
import { acceptedFiscalActionReview } from "./fiscalActionTurn.js";
import { fiscalActionPrompt,fiscalActionDirective } from "./fiscalAction.js";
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
 assert.match(ui,/movesUnit\(taken.removed\)\|\|taken.removed.fiscalIntent/);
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
