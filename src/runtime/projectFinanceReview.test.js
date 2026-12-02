/*! Open Historia - Project Finance campaign-target regression. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { refreshLibraryCatalog } from "./library.js";
import { setRuntimeAssetEndpoints } from "./assets.js";
import { readWorldState, normalizeWorldState } from "./gameState.js";
import { isSimulationBusy } from "../Game/AI/simulationStatus.js";
import { unseenEvents } from "./unseenEvents.js";
import { setSharedGameRole } from "../multiplayer/client/sharedGameBridge.js";
import { normalizeProjectPlan } from "./projectEngine.js";
import { financeSourceText } from "./projectFinanceWorld.js";
import { captureFinanceReview, commitFinanceReview } from "./projectFinanceReview.js";

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: {"Content-Type":"application/json"} });
const owner = "Kingdom of Bulgaria", lender = "French Republic", rail = "rail";
const game = { country: owner, gameDate: "1912-02-15", startDate: "1912-01-01", round: 9 };
const event = { id: "signed", title: "Loan agreed", date: "1912-02-09", description: "France signs an exact fictional loan.", playerRelated: true, agency: { principal: owner } };
const command = { type:"authorize", sourceId:event.id, expectedSource:financeSourceText(event), confirmed:true,
  projectIds:[rail], lenderId:lender, currency:"lev", minorDigits:2, originalLimitMinor:14_000_000_000,
  limitMinor:200_000_000, equivalenceBasis:"Synthetic approved equivalence for test only", annualRateBps:400, maturity:"1912-02-24" };
const world = () => normalizeWorldState({
  polityOverrides: {[owner]:{code:owner,name:owner},[lender]:{code:lender,name:lender}},
  countryStats: {[owner]:{stability:50,economy:{gdp:1_819_561_375,gdpGrowth:0,publicDebt:87,budgetBalance:-2.8}}},
  projects: [{id:rail,name:"Railway",ownerCode:owner,status:"stalled",stallReason:"funds",funding:"low",progress:0,spent:0,plan:normalizeProjectPlan({durationDays:365,monthlyCost:4_500_000})}],
});
let active, generation, docs, attempts, writes, beforePut, afterPut;
let serial=0;
const reset = async () => {
  active="a"; generation="finance"+(++serial);
  docs=new Map(["a","b"].map(id=>[id,{world:{...world(),notes:id},game:{...game},events:[event]}]));
  attempts=[];writes=[];beforePut=null;afterPut=null;
  unseenEvents.clear();setSharedGameRole("");
  await refreshLibraryCatalog({force:true});
};
const switchTo=async id=>{active=id;generation+="x";await refreshLibraryCatalog({force:true});};
globalThis.fetch=async (url,init={})=>{
  const parsed=new URL(String(url),"http://local");
  if(parsed.pathname==="/api/library")return json({activeGameId:active,games:["a","b"].map(id=>({id,name:id,country:owner,scenarioId:"s"})),scenarios:[{id:"s",name:"Fixture"}],token:generation});
  const key=/^\/api\/runtime\/json\/(\w+)$/.exec(parsed.pathname)?.[1];
  if(!key||!docs.get(active)||!(key in docs.get(active)))return json({error:"missing"},404);
  if(String(init.method??"GET").toUpperCase()!=="PUT")return json(docs.get(active)[key]);
  const expected=parsed.searchParams.get("expectedGameId");
  attempts.push({key,expected});
  if(beforePut){const hook=beforePut;beforePut=null;await hook();}
  if(expected&&expected!==active)return json({error:"wrong active game"},400);
  const saved=JSON.parse(String(init.body));docs.get(active)[key]=saved;writes.push({key,id:active});
  if(afterPut){const hook=afterPut;afterPut=null;await hook();}
  return json(saved);
};
test("finance approval writes a single fenced World, not Game or Events",async()=>{
 await reset();
 const review=await captureFinanceReview();
 assert.equal(review.actor,owner);
 assert.deepEqual(writes,[]);
 const original=structuredClone(docs.get("a"));
 await commitFinanceReview(review,command);
 assert.deepEqual(attempts,[{key:"world",expected:"a"}]);
 assert.deepEqual(writes,[{key:"world",id:"a"}]);
 assert.equal(docs.get("a").world.projectFinance.receipts.length,1);
 assert.deepEqual(docs.get("a").game,original.game);
 assert.deepEqual(docs.get("a").events,original.events);
 assert.equal(isSimulationBusy(),false);
});
test("a server-side active campaign switch at the PUT boundary must not book another government's agreement",async()=>{
 await reset();
 const review=await captureFinanceReview();
 const beforeA=structuredClone(docs.get("a")),beforeB=structuredClone(docs.get("b"));
 beforePut=async()=>{active="b";};
 await assert.rejects(commitFinanceReview(review,command),/HTTP 400/);
 assert.deepEqual(attempts,[{key:"world",expected:"a"}]);
 assert.deepEqual(writes,[]);
 assert.deepEqual(docs.get("a"),beforeA);
 assert.deepEqual(docs.get("b"),beforeB);
 assert.equal(isSimulationBusy(),false);
});
test("a runtime generation change in the same campaign invalidates captured finance review",async()=>{
 await reset();
 const review=await captureFinanceReview();
 setRuntimeAssetEndpoints({token:"different-generation"});
 await assert.rejects(commitFinanceReview(review,command),/campaign/i);
 assert.deepEqual(writes,[]);
 assert.equal(isSimulationBusy(),false);
});
test("an accepted original-campaign write after a switch never publishes the original World into the new campaign",async()=>{
 await reset();
 const review=await captureFinanceReview();
 const beforeB=structuredClone(docs.get("b"));
 afterPut=async()=>{await switchTo("b");};
 await commitFinanceReview(review,command);
 assert.deepEqual(writes,[{key:"world",id:"a"}]);
 assert.deepEqual(docs.get("b"),beforeB);
 assert.equal((await readWorldState({force:true})).notes,"b");
 assert.equal(isSimulationBusy(),false);
});

const marketFixture = async()=>{
 await reset();
 docs.get('a').world=normalizeWorldState({...docs.get('a').world,nationalTreasury:{version:1,accountingUnit:'USD_2026_CENTS',accounts:[{owner,cashAsOfDate:game.gameDate,liquidCashMinor:0,source:{kind:'scenario',id:'market-fixture'},monthlyCashFlows:{revenueMinor:3000000000,ordinaryExpenditureMinor:3000000000}}],settlement:{version:1,receipts:[]}}});
 const {previewMarketLoan,ACCEPT_MARKET_OFFER}=await import('./projectFinanceWorld.js');
 const {commitMarketLoanReview}=await import('./projectFinanceReview.js');
 const review=await captureFinanceReview(),quote=previewMarketLoan({world:review.world,game:review.game,request:{market:'domestic',amountMinor:10000000,years:5}});
 assert.equal(quote.offer.principalMinor,10000000);
 return {review,quote,accept:()=>commitMarketLoanReview(review,quote,ACCEPT_MARKET_OFFER)};
};
test('market acceptance persists both cash and liability through one campaign-fenced World write',async()=>{
 const {accept}=await marketFixture();const before=structuredClone(docs.get('a'));
 await accept();assert.deepEqual(writes,[{key:'world',id:'a'}]);
 assert.equal(docs.get('a').world.projectFinance.receipts.length,2);
 const {nationalTreasuryView}=await import('./nationalTreasuryView.js');
 assert.equal(nationalTreasuryView(docs.get('a').world,game).liquidCashMinor,10000000);
 assert.deepEqual(docs.get('a').game,before.game);assert.deepEqual(docs.get('a').events,before.events);
 await assert.rejects(accept(),/changed/);assert.equal(writes.length,1);assert.equal(isSimulationBusy(),false);
});
test('market acceptance cannot disburse into another campaign at the PUT boundary',async()=>{
 const {accept}=await marketFixture(),beforeA=structuredClone(docs.get('a')),beforeB=structuredClone(docs.get('b'));
 beforePut=async()=>{active='b';};await assert.rejects(accept(),/HTTP 400/);
 assert.deepEqual(writes,[]);assert.deepEqual(docs.get('a'),beforeA);assert.deepEqual(docs.get('b'),beforeB);assert.equal(isSimulationBusy(),false);
});

test("recorded sovereign review writes exactly one fenced World and preserves its restricted reserve",async()=>{
 await reset();
 docs.get("a").world=normalizeWorldState({...docs.get("a").world,nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner,cashAsOfDate:game.gameDate,liquidCashMinor:0,source:{kind:"scenario",id:"recorded-fixture"},monthlyCashFlows:{revenueMinor:3000000000,ordinaryExpenditureMinor:3000000000}}],settlement:{version:1,receipts:[]}}});
 const e={...event,description:"France disbursed 100000 USD at 4% for the railway."};docs.get("a").events=[e];
 const review=await captureFinanceReview();
 const cmd={type:"recordGovernmentLoan",confirmed:true,sourceId:e.id,expectedSource:financeSourceText(e),sourceEvidence:e.description,fullUnspentOutstanding:true,annualCouponConfirmed:true,
  debtTreatment:"alreadyIncluded",proceedsScope:"restricted",earmark:"the railway",projectIds:[rail],lenderKind:"polity",lenderId:lender,contractDate:e.date,maturity:"1942-02-09",currency:"USD",minorDigits:2,
  originalLimitMinor:10000000,limitMinor:10000000,equivalenceBasis:"Fixture modeled equivalent",annualRateBps:400};
 const original=structuredClone(docs.get("a"));await commitFinanceReview(review,cmd);
 assert.deepEqual(writes,[{key:"world",id:"a"}]);assert.equal(docs.get("a").world.projectFinance.receipts.length,2);
 assert.deepEqual(docs.get("a").world.nationalTreasury,original.world.nationalTreasury);assert.deepEqual(docs.get("a").game,original.game);assert.deepEqual(docs.get("a").events,original.events);
 await assert.rejects(commitFinanceReview(review,cmd),/changed/);assert.equal(writes.length,1);
});

const reviewedFiscalFixture=async()=>{
 await reset();
 const {normalizeActionEntry}=await import("./gameState.js");
 const {createManualFiscalDraft,APPROVE_FISCAL_DRAFT}=await import("./fiscalAction.js");
 const {queueManualFiscalAction}=await import("./manualFiscalActionApproval.js");
 docs.get("a").actions=[];docs.get("b").actions=[];
 docs.get("a").world=normalizeWorldState({...docs.get("a").world,nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner,cashAsOfDate:game.gameDate,liquidCashMinor:0,source:{kind:"scenario",id:"fiscal-fixture"},monthlyCashFlows:{revenueMinor:3000000000,ordinaryExpenditureMinor:3000000000}}],settlement:{version:1,receipts:[]}}});
 const action=normalizeActionEntry({kind:"action",source:"manual",status:"planned",text:"Improve tax collection."});
 const draft=createManualFiscalDraft({intent:{metric:"revenueMinor",maxDeltaMinor:"100000000"},text:action.text,game,campaignId:"a"});
 const submit=(patch={})=>queueManualFiscalAction({action,draft,game,campaignId:"a",approval:APPROVE_FISCAL_DRAFT,...patch});
 return {submit,action,draft};
};
test("reviewed direct fiscal Action submits exact terms without writing any Treasury state",async()=>{
 const {submit,action}=await reviewedFiscalFixture(),before=structuredClone(docs.get("a"));
 await submit();assert.deepEqual(writes,[{key:"actions",id:"a"}]);assert.equal(docs.get("a").actions[0].id,action.id);assert.equal(docs.get("a").actions[0].source,"reviewed-fiscal");
 assert.equal(docs.get("a").actions[0].fiscalIntent.maxDeltaMinor,"100000000");
 assert.deepEqual(docs.get("a").world,before.world);assert.deepEqual(docs.get("a").game,before.game);assert.deepEqual(docs.get("a").events,before.events);
 await assert.rejects(submit(),/already queued/);assert.equal(writes.length,1);assert.equal(isSimulationBusy(),false);
});
test("stale reviewed fiscal terms and campaign switches cannot queue into another government",async()=>{
 const {submit}=await reviewedFiscalFixture(),beforeA=structuredClone(docs.get("a")),beforeB=structuredClone(docs.get("b"));
 await assert.rejects(submit({approval:""}),/review the terms/);
 beforePut=async()=>{active="b";};await assert.rejects(submit(),/HTTP 400/);
 assert.deepEqual(writes,[]);assert.deepEqual(docs.get("a"),beforeA);assert.deepEqual(docs.get("b"),beforeB);assert.equal(isSimulationBusy(),false);
});
