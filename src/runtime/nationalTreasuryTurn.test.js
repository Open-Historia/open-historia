/*! Open Historia - accepted fiscal turn chronology regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState,normalizeEvents,applyEventImpactsToWorld,prepareProjectTurn,advanceProjectsInWorld } from "./gameState.js";
import { appendNationalTreasuryRateAmendment,fiscalCashBalances } from "./nationalTreasurySettlement.js";

const fromDate="1912-01-01",toDate="1912-01-31",host="France",round=2;
const game={country:host,gameDate:fromDate,round:1};
const period={fromDate,toDate,host,round};
const account=(owner,cash)=>({owner,cashAsOfDate:fromDate,liquidCashMinor:cash,
  source:{kind:"scenario",id:"fixture:"+owner},monthlyCashFlows:{revenueMinor:0,ordinaryExpenditureMinor:0}});
const base=()=>normalizeWorldState({countryStats:{France:{economy:{gdp:12000000,budgetBalance:0,publicDebt:0}}},
  projects:[{id:"roads",name:"Roads",ownerCode:host,status:"active",funding:"normal",spent:0,progress:0,plan:{durationDays:365,monthlyCost:1,milestones:[],effects:[]}}],
  nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[account(host,0),account("Germany",100)],settlement:{version:1,receipts:[]}}});
const action={id:"tax",kind:"action",status:"planned",text:"Increase revenue by improving tax compliance."};
const events=normalizeEvents([{id:"reform",date:"1912-01-12",title:"Tax reform implemented",description:"The government implements its approved tax reform.",playerRelated:true,agency:{principal:host},impacts:{actionIds:["tax"]}}]);
const outcome={actionId:"tax",sourceEventId:"reform",effectiveDate:"1912-01-12",monthlyCashFlows:{revenueMinor:300,ordinaryExpenditureMinor:0}};
const review=(patch={})=>({game,mode:"jump",shared:false,unseen:false,events,actions:[action],outcomes:[outcome],authorize:()=>true,...patch});
const prepare=(w,options=review())=>prepareProjectTurn({baseWorld:w,...period,fiscalRateReview:options});
const impact=(w,token,source=events,boardOnlyEventIds=[])=>applyEventImpactsToWorld({world:w,events:source,boardOnlyEventIds,
  motion:{originDate:fromDate,statsToDate:toDate,round},projectTurn:token}).world;
const finish=(w,token)=>token.finish(impact(w,token),{events}).released.world;

test("accepted dated fiscal reform affects the same native cash and Project clock before independent replay",()=>{
 const w=base(),original=structuredClone(w),approved=[];
 const token=prepare(w,review({authorize:bundle=>{approved.push(bundle);return true;}}));
 const eventWorld=impact(w,token);
 assert.deepEqual(eventWorld.nationalTreasury,w.nationalTreasury);
 const next=token.finish(eventWorld,{events}).released.world;
 assert.equal(approved.length,1);
 assert.equal(approved[0].action.id,action.id);
 assert.equal(approved[0].event.id,events[0].id);
 const entry=next.nationalTreasury.settlement.rateAmendments[0];
 assert.equal(entry.effectiveDate,outcome.effectiveDate);
 assert.equal(entry.acceptedAt,fromDate);
 assert.equal(entry.sourceEventId,"reform");
 const receipt=next.nationalTreasury.settlement.receipts[0];
 assert.equal(receipt.revenueMinor,200);
 assert.deepEqual(receipt.rateAmendmentIds,[entry.id]);
 assert.ok(next.projects[0].spent>0);
 const legacy=advanceProjectsInWorld({baseWorld:w,world:w,...period}).world;
 assert.equal(legacy.projects[0].spent,0);
 // Existing native scheduled path is the independent reference, including
 // carry, daily Project payments and foreign account isolation.
 const scheduled={...w,nationalTreasury:appendNationalTreasuryRateAmendment(w.nationalTreasury,
   {owner:host,effectiveDate:outcome.effectiveDate,sourceEventId:outcome.sourceEventId,monthlyCashFlows:outcome.monthlyCashFlows},
   {gameDate:fromDate,authorize:()=>true,projectFinance:w.projectFinance})};
 const reference=advanceProjectsInWorld({baseWorld:scheduled,world:scheduled,...period}).world;
 assert.deepEqual(next.nationalTreasury,reference.nationalTreasury);
 assert.deepEqual(next.projects,reference.projects);
 assert.deepEqual(fiscalCashBalances(next.nationalTreasury)[1],fiscalCashBalances(legacy.nationalTreasury)[1]);
 assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury,next.nationalTreasury);
 assert.deepEqual(w,original);
 assert.throws(()=>token.finish(eventWorld,{events}),/already settled/);
});
test("rates can increase expenditure as well as revenue, with exact carry",()=>{
 const w=base(),changed=finish(w,prepare(w,review({outcomes:[{...outcome,monthlyCashFlows:{revenueMinor:300,ordinaryExpenditureMinor:150}}]})));
 const receipt=changed.nationalTreasury.settlement.receipts[0];
 assert.equal(receipt.revenueMinor,200);
 assert.equal(receipt.ordinaryExpenditureMinor,100);
});
test("missing explicit authority, ineligible sources and malformed outcomes fail closed",()=>{
 const w=base();
 const cases=[
  {authorize:undefined},{authorize:()=>false},{authorize:()=>({approved:true})},{shared:true},{unseen:true},{mode:"gm"},
  {game:{...game,round:0}},{game:{...game,country:"Germany"}},
  {actions:[]},{actions:[action,action]},{actions:[{...action,status:"resolved"}]},{actions:[{...action,ownerCode:"Germany"}]},
  {actions:[{...action,kind:"chat"}]},{events:[]},{events:[events[0],events[0]]},
  {events:[{...events[0],playerRelated:false}]},{events:[{...events[0],audience:["France"]}]},
  {events:[{...events[0],impacts:{actionIds:[]}}]},
  {outcomes:[{...outcome,effectiveDate:"1912-01-11"}]},
  {outcomes:[{...outcome,monthlyCashFlows:{revenueMinor:1}}]},
  {outcomes:[{...outcome,approved:true}]},{outcomes:[outcome,outcome]},
 ];
 const frozen=structuredClone(w);
 for(const patch of cases)assert.throws(()=>prepare(w,review(patch)),/Treasury:/);
 assert.deepEqual(w,frozen);
});
test("source must survive event application AND final accepted list; arbitrary baseline writes remain forbidden",()=>{
 const w=base(),token=prepare(w);
 assert.throws(()=>impact(w,token,[]),/fiscal source changed/);
 assert.throws(()=>impact(w,token,events,["reform"]),/fiscal source changed/);
 const after=impact(w,token);
 assert.throws(()=>token.finish(after),/final event set/);
 assert.throws(()=>token.finish(after,{events:[]}),/fiscal source changed/);
 assert.throws(()=>token.finish(after,{events:[{...events[0],description:"Reform rejected"}]}),/fiscal source changed/);
 const illegal=structuredClone(after);
 illegal.nationalTreasury.accounts[0].liquidCashMinor=999;
 assert.throws(()=>token.finish(illegal,{events}),/baseline changed/);
 assert.equal(token.finish(after,{events}).released.world.nationalTreasury.settlement.rateAmendments.length,1);
});

test("revenue and spending cuts take effect on the authorized date, not at the turn boundary",()=>{
 const w=base();
 w.nationalTreasury.accounts[0].monthlyCashFlows={revenueMinor:300,ordinaryExpenditureMinor:150};
 const initial=normalizeWorldState(w);
 const next=finish(initial,prepare(initial,review({outcomes:[{...outcome,monthlyCashFlows:{revenueMinor:120,ordinaryExpenditureMinor:60}}]})));
 const row=next.nationalTreasury.settlement.receipts[0];
 assert.equal(row.revenueMinor,180);
 assert.equal(row.ordinaryExpenditureMinor,90);
 // No fiscal review: an Action outcome described in prose alone never writes rates.
 const noReview=prepareProjectTurn({baseWorld:initial,...period});
 const unchanged=noReview.finish(impact(initial,noReview)).released.world;
 assert.equal(unchanged.nationalTreasury.settlement.receipts[0].revenueMinor,300);
 assert.equal(unchanged.nationalTreasury.settlement.receipts[0].ordinaryExpenditureMinor,150);
 assert.equal(unchanged.nationalTreasury.settlement.rateAmendments,undefined);
});
test("future authorized rates are retained but do not affect already settled days",()=>{
 const w=base(),future={...outcome,effectiveDate:"1912-02-01"};
 const next=finish(w,prepare(w,review({outcomes:[future]})));
 assert.equal(next.nationalTreasury.settlement.receipts[0].revenueMinor,0);
 assert.equal(next.projects[0].spent,0);
 assert.equal(next.nationalTreasury.settlement.rateAmendments[0].effectiveDate,future.effectiveDate);
 const later=advanceProjectsInWorld({baseWorld:next,world:next,fromDate:toDate,toDate:"1912-02-10",host,round:3}).world;
 assert.equal(later.nationalTreasury.settlement.receipts[2].revenueMinor,100);
 assert.ok(later.projects[0].spent>0);
});
