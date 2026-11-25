/*! Open Historia - budget composition is descriptive, never cash authority. */
import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,advanceProjectsInWorld,prepareProjectTurn,applyEventImpactsToWorld} from "./gameState.js";
import {normalizeNationalTreasury} from "./nationalTreasury.js";
import {normalizeBudgetCategories,budgetCompositionView} from "./treasuryBudgetComposition.js";
import {previewTreasuryBudgetComposition,applyReviewedTreasuryBudgetComposition,CONFIRM_BUDGET_COMPOSITION} from "./nationalTreasuryBudgetReview.js";
import {appendNationalTreasuryRateAmendment,fiscalCashBalances} from "./nationalTreasurySettlement.js";
import {governmentSourceText} from "./recordedGovernmentSource.js";
import {governmentFinanceAdvisorContext,governmentFinanceHistory} from "./governmentFinanceView.js";
import {nationalTreasuryView} from "./nationalTreasuryView.js";
import {fiscalCashBreakdown,modeledFiscalResult} from "./nationalTreasuryFiscalView.js";
import {assertFreshScenarioTreasurySeed} from "../../server/scenarioTreasurySeed.js";
import {renamePolityInWorld} from "../../server/polityRename.js";
import {executeNativeAgreementBoundary} from "./nativeAgreementTurn.js";
import {settleAgreementStarts} from "../Game/AI/agreementEngine.js";
import {applyCountryStatPatchToWorld} from "./gameState.js";

const start="1912-01-01",first="1912-01-02",last="1912-01-03",month="1912-01-31";
const game=(date=start,country="France",round=1)=>({country,gameDate:date,startDate:start,round});
const rates={revenueMinor:1000,ordinaryExpenditureMinor:800};
const account=(owner="France",cash=5000,monthlyCashFlows=rates)=>({owner,cashAsOfDate:start,liquidCashMinor:cash,
  source:{kind:"scenario",id:"budget-"+owner},monthlyCashFlows});
const fixture=(accounts=[account()],extra={})=>normalizeWorldState({
  countryStats:{France:{population:{total:1000000},economy:{gdp:500000000,publicDebt:40}},Germany:{economy:{gdp:10000000,publicDebt:20}}},
  projects:[],nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts,settlement:{version:1,receipts:[]}},...extra});
const event={id:"budget-record",date:start,title:"Budget",description:"Land taxes and army expenditure were reviewed.",playerRelated:true,agency:{principal:"France"}};
const command=(extra={})=>({revenue:[{label:"Land taxes",amountMinor:"600"},{label:"Customs",amountMinor:"300"}],
  expenditure:[{label:"Army",amountMinor:"400"},{label:"Administration",amountMinor:"200"}],
  basis:"Estimated from scenario context.",uncertainty:"Remaining composition not assessed.",sources:[{sourceId:event.id,expectedSource:governmentSourceText(event)}],...extra});
const preview=(world,c=command(),g=game(),events=[event])=>previewTreasuryBudgetComposition({world,game:g,events,command:c});
const apply=(world,review,g=game(),extra={})=>applyReviewedTreasuryBudgetComposition({world,game:g,events:[event],review,approval:CONFIRM_BUDGET_COMPOSITION,...extra});
const advance=(world,fromDate,toDate,host="France")=>advanceProjectsInWorld({baseWorld:world,world,fromDate,toDate,host,round:2}).world;
const amend=(world,effectiveDate,monthlyCashFlows,id)=>({...world,nationalTreasury:appendNationalTreasuryRateAmendment(world.nationalTreasury,
  {owner:"France",effectiveDate,sourceEventId:id,monthlyCashFlows},{gameDate:start,authorize:()=>true,projectFinance:world.projectFinance})});
const view=(world,g=game())=>nationalTreasuryView(world,g).budgetComposition;
test("missing categories are unassessed, not zeros; explicit zero rates and huge amounts retain exact cents",()=>{
  const base=fixture();
  assert.equal(view(base).assessment,null);
  assert.deepEqual(view(base).revenue,{status:"unassessed",totalMinor:"1000",categories:[],unclassifiedMinor:"1000"});
  const huge="999999999999999999999999999999";
  assert.deepEqual(normalizeBudgetCategories([{label:"Duty",amountMinor:"9007199254740993"}],huge),
    {categories:[{label:"Duty",amountMinor:"9007199254740993"}],unclassifiedMinor:(BigInt(huge)-9007199254740993n).toString()});
  const zero=fixture([account("France",0,{revenueMinor:0,ordinaryExpenditureMinor:0})]);
  assert.equal(view(zero).revenue.unclassifiedMinor,"0");assert.equal(view(zero).revenue.status,"unassessed");
  assert.throws(()=>normalizeBudgetCategories([{label:"Duty",amountMinor:"1"}],0),/exceed/);
  const partial=apply(base,preview(base,command({expenditure:[]})));
  assert.equal(view(partial).expenditure.status,"unassessed");
  assert.equal(view(partial).expenditure.unclassifiedMinor,"800");
});
test("preview and explicit acceptance store optional composition only; cash, rates, receipt history and source identity are unchanged",()=>{
  const base=fixture(),before=structuredClone(base),review=preview(base);
  assert.deepEqual(base,before);assert.equal(review.breakdown.revenue.unclassifiedMinor,"100");
  assert.equal(review.breakdown.expenditure.unclassifiedMinor,"200");
  assert.throws(()=>apply(base,review,game(),{approval:null}),/approval/);
  const out=apply(base,review);
  const oldAccount=base.nationalTreasury.accounts[0],{budgetComposition,...newAccount}=out.nationalTreasury.accounts[0];
  assert.deepEqual(newAccount,oldAccount);
  assert.match(budgetComposition.id,/^budget-composition-v1:[a-f0-9]{64}$/);
  assert.deepEqual(budgetComposition.evidence,[governmentSourceText(event)]);
  assert.deepEqual(out.nationalTreasury.settlement,base.nationalTreasury.settlement);
  assert.deepEqual(fiscalCashBalances(out.nationalTreasury),fiscalCashBalances(base.nationalTreasury));
  assert.deepEqual(governmentFinanceHistory(out,game()),governmentFinanceHistory(base,game()));
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(out))),out);
  const altered=structuredClone(out.nationalTreasury);
  altered.accounts[0].monthlyCashFlows.revenueMinor=1001;
  assert.throws(()=>normalizeNationalTreasury(altered),/identity conflicts/);
  const control=advance(base,start,month),candidate=advance(out,start,month);
  assert.deepEqual(control.nationalTreasury.settlement,candidate.nationalTreasury.settlement);
  assert.deepEqual(fiscalCashBalances(control.nationalTreasury),fiscalCashBalances(candidate.nationalTreasury));
  assert.equal(view(candidate,game(month)).revenue.status,"current");
  assert.equal(view(candidate,game(month)).revenue.unclassifiedMinor,"100");
});
test("native accepted Project turn preserves composition without new actions or receipt fields",()=>{
  const base=apply(fixture(),preview(fixture()));
  const token=prepareProjectTurn({baseWorld:base,fromDate:start,toDate:first,host:"France",round:2});
  const impacts=applyEventImpactsToWorld({world:base,events:[],motion:{originDate:start,statsToDate:first,round:2},projectTurn:token});
  const out=token.finish(impacts.world,{events:[]}).released.world;
  assert.deepEqual(out.nationalTreasury.accounts,base.nationalTreasury.accounts);
  assert.equal(out.nationalTreasury.settlement.receipts.length,1);
  assert.equal(Object.hasOwn(out.nationalTreasury.settlement.receipts[0],"budgetComposition"),false);
});
test("invalid amounts, labels, over-allocation, extra fields, capacity and missing evidence fail closed",()=>{
  const base=fixture();
  for(const rows of [
    [{label:"Tax",amountMinor:"1001"}],[{label:"Tax",amountMinor:2}],[{label:"Tax",amountMinor:"1e2"}],
    [{label:"Tax",amountMinor:"-1"}],[{label:"Tax",amountMinor:"01"}],[{label:"Tax",amountMinor:"1.1"}],
    [{label:"Tax",amountMinor:"1",extra:0}],[{label:"Tax",amountMinor:"1"},{label:"tax",amountMinor:"2"}],
    [{label:" ",amountMinor:"1"}],[{label:"Tax\nOther",amountMinor:"1"}],
    Array.from({length:17},(_,i)=>({label:"Tax "+i,amountMinor:"1"})),
  ])assert.throws(()=>preview(base,command({revenue:rows})),/Treasury:/);
  for(const c of [command({sources:[{sourceId:"fake",expectedSource:"[]"}]}),command({sources:[...command().sources,...command().sources]}),
    command({basis:""}),command({uncertainty:" "}),command({revenue:[],expenditure:[]}),command({cashMinor:"5000"})])
    assert.throws(()=>preview(base,c),/Treasury:/);
});
test("rate changes only invalidate affected side, do not rescale or silently revive stale categories",()=>{
  let base=fixture();base=apply(base,preview(base));
  base=amend(base,first,{revenueMinor:1200,ordinaryExpenditureMinor:800},"new-revenue");
  base=amend(base,last,{revenueMinor:1000,ordinaryExpenditureMinor:800},"reverted-revenue");
  assert.equal(view(base).revenue.status,"current");
  const a=advance(base,start,first),av=view(a,game(first));
  assert.equal(av.revenue.status,"stale");assert.equal(av.revenue.totalMinor,"1200");
  assert.deepEqual(av.revenue.categories,[]);assert.equal(av.revenue.unclassifiedMinor,"1200");
  assert.equal(av.revenue.previous.categories[0].amountMinor,"600");
  assert.equal(av.expenditure.status,"current");assert.equal(av.expenditure.unclassifiedMinor,"200");
  const b=advance(a,first,last),bv=view(b,game(last));
  assert.equal(bv.revenue.status,"stale");assert.equal(bv.revenue.totalMinor,"1000");assert.equal(bv.revenue.unclassifiedMinor,"1000");
  const r=preview(b,command({sources:[]}),game(last, "France",3),[]);
  assert.equal(r.composition.rateId,b.nationalTreasury.settlement.rateAmendments[1].id);
  const fresh=apply(b,r,game(last,"France",3),{events:[]});
  assert.equal(view(fresh,game(last)).revenue.status,"current");
  assert.deepEqual(fresh.nationalTreasury.settlement,b.nationalTreasury.settlement);
});
test("same-valued policy schedule preserves composition; stale confirmation does not change current World",()=>{
  const base=fixture(),review=preview(base),same=amend(base,first,rates,"same-rates");
  assert.throws(()=>apply(same,review),/changed/);
  const saved=apply(base,review),next=advance(amend(saved,first,rates,"same-rates"),start,first);
  assert.equal(view(next,game(first)).revenue.status,"current");
  for(const extra of [{events:[]},{events:[{...event,description:"different"}]},{shared:true},{unseen:true}])
    assert.throws(()=>apply(base,review,game(),extra),/Treasury:/);
  const tampered=structuredClone(review);tampered.composition.revenue[0].amountMinor="1";
  assert.throws(()=>apply(base,tampered),/changed/);
  assert.throws(()=>apply({...base,simulationRules:"changed"},review),/changed/);
});
test("composition integrity, accepted boundary and immutable rate source survive lawful rename",()=>{
  const base=fixture(),saved=apply(base,preview(base));
  const next=advance(amend(saved,first,{revenueMinor:1200,ordinaryExpenditureMinor:800},"new-rate"),start,first);
  const reviewed=apply(next,preview(next,command(),game(first,"France",2)),game(first,"France",2));
  const comp=reviewed.nationalTreasury.accounts[0].budgetComposition;
  for(const mutate of [
    c=>{c.revenue[0].amountMinor="1";},c=>{delete c.id;},c=>{c.rateId=null;},c=>{c.asOfDate=last;},
    c=>{c.evidence=[];},c=>{c.kind="scenario";},
  ]){
    const copy=structuredClone(reviewed.nationalTreasury);mutate(copy.accounts[0].budgetComposition);
    assert.throws(()=>normalizeNationalTreasury(copy),/Treasury:/);
  }
  const renamed=normalizeWorldState(renamePolityInWorld(reviewed,"France","French Republic").world);
  assert.deepEqual(renamed.nationalTreasury.accounts[0].budgetComposition,comp);
  assert.equal(view(renamed,game(first,"French Republic",2)).revenue.status,"current");
  assert.throws(()=>assertFreshScenarioTreasurySeed(reviewed,start),/runtime budget composition/);
});
test("authored optional scenario composition is validated, source bound and survives ordinary time",()=>{
  const authored={kind:"scenario",asOfDate:start,rateId:null,revenue:command().revenue,expenditure:command().expenditure,
    basis:"Scenario author's allocation",uncertainty:"Partially classified",evidence:[]};
  const a={...account(),budgetComposition:authored};
  const base=fixture([a]);assertFreshScenarioTreasurySeed(base,start);
  assert.equal(view(base).assessment.kind,"scenario");
  assert.equal(view(advance(base,start,month),game(month)).expenditure.status,"current");
  const opening=normalizeNationalTreasury({version:1,accountingUnit:"USD_2026_CENTS",accounts:[a]});
  assert.equal(budgetCompositionView(opening.accounts[0],null,start).assessment.kind,"scenario");
  assert.throws(()=>fixture([{...a,budgetComposition:{...authored,rateId:"fake"}}]),/Treasury:/);
});
test("adviser and Finance read only own composition, no foreign amounts or evidence leakage",()=>{
  const base=fixture([account(),{...account("Germany"),budgetComposition:{kind:"scenario",asOfDate:start,rateId:null,
    revenue:[{label:"Secret German classification",amountMinor:"1000"}],expenditure:[],basis:"Scenario",uncertainty:"Estimate",evidence:[]}}]);
  const out=apply(base,preview(base));
  assert.equal(nationalTreasuryView(out,game(),{target:"Germany"}).budgetComposition,undefined);
  assert.equal(nationalTreasuryView(out,game(),{shared:true}).budgetComposition,undefined);
  const context=governmentFinanceAdvisorContext(out,game());
  assert.match(context,/Land taxes/);assert.match(context,/unclassifiedMinor/);
  assert.doesNotMatch(context,/Secret German classification/);
  assert.equal(governmentFinanceAdvisorContext(out,game(),{shared:true}),"");
  assert.equal(governmentFinanceAdvisorContext(out,game(),{unseen:true}),"");
});
test("actual cash flow arithmetic reconciles gross recorded flows and excludes restricted funding from Treasury outflow",()=>{
  const receipt={id:"r",fromDate:start,toDate:month,revenueMinor:1000,ordinaryExpenditureMinor:400,
    projectCharges:[{paidMinor:300,loanFundedMinor:200}],serviceCharges:[{interestMinor:50,principalMinor:200}],
    exceptionalTransactions:[{deltaMinor:"20"},{deltaMinor:"-30"}],reparationIncomeMinor:100,reparationExpenditureMinor:40,
    agreementIncomeMinor:80,agreementExpenditureMinor:10,closingCashMinor:1370};
  const result=modeledFiscalResult(receipt),flow=fiscalCashBreakdown(result);
  assert.equal(flow.incomeMinor,"1200");assert.equal(flow.expenditureMinor,"830");
  assert.equal(flow.cashDeltaMinor,result.cashDeltaMinor);assert.equal(flow.cashDeltaMinor,"370");
  assert.equal(flow.restrictedProjectFundingMinor,"200");
  assert.equal(flow.expenditure.find(r=>r.kind==="project").amountMinor,"100");
  assert.equal(fiscalCashBreakdown(null),null);
});
test("same-day Agreement boundary payments are separate from interval receipts and own only",()=>{
  const base=fixture([account(),account("Germany",0)],{agreements:[{id:"aid",title:"Aid",type:"trade_economic",status:"active",
    parties:["France","Germany"],startedDate:start,createdRound:1,effects:{onSign:[{type:"payment",from:"France",to:"Germany",amount:1}]}}]});
  const signed=executeNativeAgreementBoundary(base,start,onPayment=>settleAgreementStarts(base,{date:start,round:1,onPayment}).world,applyCountryStatPatchToWorld);
  assert.deepEqual(nationalTreasuryView(signed,game()).agreementBoundaryTotals,{date:start,incomeMinor:"0",expenditureMinor:"100"});
  assert.equal(nationalTreasuryView(signed,game(),{target:"Germany"}).agreementBoundaryTotals,undefined);
  assert.equal(nationalTreasuryView(advance(signed,start,first),game(first)).agreementBoundaryTotals,undefined);
});
