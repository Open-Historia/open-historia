/*! Open Historia - native Agreement lifecycle and Treasury integration. */
import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,advanceProjectsInWorld,prepareProjectTurn,applyEventImpactsToWorld,applyCountryStatPatchToWorld} from "./gameState.js";
import {settleAgreementStarts,turnAgreements,breakAgreement} from "../Game/AI/agreementEngine.js";
import {createNativeAgreementCollector,executeNativeAgreementBoundary,settleNativeAgreementPayments,prepareNativeAgreementFunding} from "./nativeAgreementTurn.js";
import {fiscalCashBalances,fiscalAgreementProgress} from "./nationalTreasurySettlement.js";
import {governmentFinanceHistory} from "./governmentFinanceView.js";
import {nationalTreasuryView} from "./nationalTreasuryView.js";
import {modeledFiscalResult} from "./nationalTreasuryFiscalView.js";
import {turnWarAndPeace,playerDiplomacy} from "../Game/AI/warAndPeace.js";
import {tickProjects} from "./projectEngine.js";
import {prepareNativeReparationClaims} from "./nativeReparationTurn.js";

const start="1912-01-01",first="1912-01-02",last="1912-01-03",month="1912-01-31";
const account=(owner,cash,rates={revenueMinor:0,ordinaryExpenditureMinor:0})=>({owner,cashAsOfDate:start,liquidCashMinor:cash,
  source:{kind:"scenario",id:"aid-"+owner},monthlyCashFlows:rates});
const payment=(amount,from="France",to="Germany")=>({type:"payment",from,to,amount});
const pact=(effects={onSign:[payment(100)]},extra={})=>({id:"aid-pact",title:"Aid",type:"trade_economic",
  status:"active",parties:["France","Germany"],startedDate:start,createdRound:1,effects,...extra});
const setup=(accounts=[account("France",15000)],agreements=[pact()],extra={})=>normalizeWorldState({
  customRegions:true,regionOwnershipOverrides:{a:"France",b:"Germany",c:"Italy"},
  countryStats:{France:{economy:{gdp:3650000,publicDebt:40,budgetBalance:0}},Germany:{economy:{gdp:10000,publicDebt:50,budgetBalance:0}},
    Italy:{economy:{gdp:100000,publicDebt:30,budgetBalance:0}}},
  agreements,...(accounts.length?{nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts,settlement:{version:1,receipts:[]}}}:{}),...extra});
const sign=w=>executeNativeAgreementBoundary(w,start,onPayment=>settleAgreementStarts(w,{date:start,round:1,onPayment}).world,applyCountryStatPatchToWorld);
const balances=w=>Object.fromEntries(fiscalCashBalances(w.nationalTreasury).map(a=>[a.owner,a.liquidCashMinor]));
const accepted=(base,fromDate,toDate,round=2)=>{
  const period={fromDate,toDate,host:"France",round},collector=createNativeAgreementCollector(base);
  const token=prepareProjectTurn({baseWorld:base,...period}),events=[];
  const impacted=applyEventImpactsToWorld({world:base,events,motion:{originDate:fromDate,statsToDate:toDate,round},projectTurn:token}).world;
  const days=Math.round((Date.parse(toDate)-Date.parse(fromDate))/86400000);
  const war=turnWarAndPeace({world:impacted,baseWorld:base,date:toDate,round,days,players:["France"],
    deferredReparationIds:prepareNativeReparationClaims(base,fromDate).map(c=>c.id),onPayment:collector.onPayment});
  const dealt=turnAgreements({world:war,date:toDate,round,days,onPayment:collector.onPayment}).world;
  const advanced=token.finish(dealt,{events}).released.world;
  return settleNativeAgreementPayments(advanced,collector.sources,toDate,applyCountryStatPatchToWorld);
};
test("signing between turns pays foreign aid exactly once without debiting the assessed payer's debt",()=>{
  const base=setup(),before=structuredClone(base),out=sign(base);
  assert.deepEqual(balances(out),{France:5000});
  assert.equal(out.countryStats.France.economy.publicDebt,40);
  assert.equal(out.countryStats.Germany.economy.publicDebt,49);
  assert.equal(out.nationalTreasury.accounts.length,1);
  assert.equal(out.nationalTreasury.settlement.agreementBoundaries[0].rows[0].externalReceiver,"Germany");
  assert.deepEqual(sign(out),out);assert.deepEqual(base,before);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(out))),out);
  const history=governmentFinanceHistory(out,{country:"France",gameDate:start});
  assert.equal(history.filter(r=>r.kind==="agreementExpenditure")[0].cashDeltaMinor,"-10000");
  assert.equal(governmentFinanceHistory(out,{country:"France",gameDate:start},{target:"Germany"}).length,0);
});
test("two sourced accounts exchange actual cash, without automatic debt adjustment",()=>{
  const out=sign(setup([account("France",15000),account("Germany",0)]));
  assert.deepEqual(balances(out),{France:5000,Germany:10000});
  assert.equal(out.countryStats.France.economy.publicDebt,40);
  assert.equal(out.countryStats.Germany.economy.publicDebt,50);
});
test("known unassessed payer funds receipt with modeled debt; no foreign account or receiver debt reduction",()=>{
  const out=sign(setup([account("Germany",0)]));
  assert.deepEqual(balances(out),{Germany:10000});
  assert.equal(out.countryStats.France.economy.publicDebt,40+10000/3650000);
  assert.equal(out.countryStats.Germany.economy.publicDebt,50);
  assert.equal(out.nationalTreasury.accounts.length,1);
  assert.equal(governmentFinanceHistory(out,{country:"Germany",gameDate:start}).find(r=>r.kind==="agreementIncome").modeledForeignFunding,true);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(out))),out);
});
test("unassessed unknown foreign funding retains legacy behavior instead of minting cash",()=>{
  const base=setup([account("Germany",0)],[pact()],{countryStats:{France:{economy:{gdp:3650000}},Germany:{economy:{gdp:10000,publicDebt:50}}}});
  const out=sign(base),legacy=settleAgreementStarts(base,{date:start,round:1}).world;
  assert.deepEqual(out,legacy);assert.deepEqual(balances(out),{Germany:0});
  assert.ok(!out.nationalTreasury.settlement.agreementBoundaries);
  const noBook=setup([], [pact()]);
  assert.deepEqual(sign(noBook),settleAgreementStarts(noBook,{date:start,round:1}).world);
});
test("accepted daily arrears collection takes priority over Projects and updates external debt only for actual payments",()=>{
  const base=setup([account("France",50,{revenueMinor:3000,ordinaryExpenditureMinor:1500})],[pact({onSign:[payment(2)]})]);
  const a=sign(base);
  assert.equal(nationalTreasuryView(a,{country:"France",gameDate:start}).agreementObligations[0].arrearsMinor,"150");
  const b=accepted(a,start,last);
  assert.deepEqual(balances(b),{France:0});
  const rows=b.nationalTreasury.settlement.agreementPeriods[0].rows;
  assert.deepEqual(rows.map(r=>r.paidMinor),["50","50"]);
  assert.equal(fiscalAgreementProgress(b.nationalTreasury).outstanding.values().next().value.arrearsMinor,"50");
  assert.equal(b.countryStats.Germany.economy.publicDebt,50-150/10000);
  assert.equal(modeledFiscalResult(b.nationalTreasury.settlement.receipts[0]).agreementExpenditureMinor,"100");
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(b))),b);
});
test("new monthly and expiry payments are booked at accepted close, with exact carry and no earlier receipt rewrite",()=>{
  const base=sign(setup([account("France",1000),account("Germany",0)],[pact({months:1,perYear:[payment(1)],onEnd:[payment(1)]})]));
  const out=accepted(base,start,month);
  assert.deepEqual(balances(out),{France:892,Germany:108});
  assert.equal(out.nationalTreasury.settlement.receipts[0].closingCashMinor,1000);
  assert.deepEqual(out.nationalTreasury.settlement.agreementBoundaries[0].occurrences.map(r=>r.source.phase).sort(),["onEnd","perYear"]);
  assert.equal(out.agreements[0].status,"expired");assert.equal(out.agreements[0].endApplied,true);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(out))),out);
});
test("accepted direct breach uses native settlement, cannot charge again",()=>{
  const base=sign(setup([account("France",2000),account("Germany",0)],[pact({onBreak:[payment(1,"breaker","Germany")]})]));
  const end=executeNativeAgreementBoundary(base,start,onPayment=>breakAgreement(base,{id:"aid-pact",by:"France",date:start,round:1,onPayment}).world,applyCountryStatPatchToWorld);
  assert.deepEqual(balances(end),{France:1900,Germany:100});
  assert.equal(end.nationalTreasury.settlement.agreementBoundaries[0].occurrences[0].source.phase,"onBreak");
  assert.deepEqual(executeNativeAgreementBoundary(end,start,onPayment=>breakAgreement(end,{id:"aid-pact",by:"France",date:start,round:1,onPayment}).world,applyCountryStatPatchToWorld),end);
});
test("foreign funding headroom is shared with reparations and across accepted days, then later recovery uses actual debt basis",()=>{
  const base=setup([account("Germany",0),account("Italy",0)],[pact({onSign:[payment(200)]})],{
    countryStats:{France:{economy:{gdp:3650000,publicDebt:1000,budgetBalance:0}},Germany:{economy:{gdp:10000,publicDebt:50}},Italy:{economy:{gdp:100000,publicDebt:30}}},
    reparations:[{id:"peace",warId:"war",payer:"France",receiver:"Italy",share:.01,since:start,days:2,paidDays:0}]});
  const a=sign(base);
  assert.deepEqual(balances(a),{Germany:0,Italy:0});
  assert.equal(fiscalAgreementProgress(a.nationalTreasury).outstanding.values().next().value.arrearsMinor,"20000");
  const revised=normalizeWorldState({...a,countryStats:{...a.countryStats,France:{economy:{...a.countryStats.France.economy,publicDebt:1000-15000/3650000}}}});
  assert.equal(prepareNativeAgreementFunding(revised)[0].debtMinor,String(3650000000-15000));
  const b=accepted(revised,start,last);
  assert.deepEqual(balances(b),{Germany:5000,Italy:10000});
  assert.ok(Math.abs(b.countryStats.France.economy.publicDebt-1000)<1e-9);
  assert.equal(fiscalAgreementProgress(b.nationalTreasury).outstanding.values().next().value.arrearsMinor,"15000");
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(b))),b);
});
test("source identities and outstanding foreign debt funding survive legal rename",async()=>{
  const {renamePolityInWorld}=await import("../../server/polityRename.js");
  const base=sign(setup([account("Germany",0)],[pact({perYear:[payment(12)]})]));
  const a=accepted(base,start,month);
  const renamed=normalizeWorldState(renamePolityInWorld(a,"France","French Republic").world);
  assert.equal(renamed.agreements[0].effects.perYear[0].from,"French Republic");
  const b=accepted(renamed,month,"1912-03-01",3);
  assert.deepEqual(balances(b),{Germany:200});
  assert.equal(b.nationalTreasury.settlement.agreementBoundaries[1].occurrences[0].externalPayer,"France");
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(b))),b);
});

test("actual Project forecast and independent accepted turn use only funds remaining after outstanding Agreement collection",()=>{
  const base=sign(setup([account("France",0,{revenueMinor:3000,ordinaryExpenditureMinor:0}),account("Germany",0)],
    [pact({onSign:[payment(1)]})],{projects:[{id:"roads",name:"Roads",ownerCode:"France",status:"active",funding:"normal",
      spent:0,progress:0,plan:{durationDays:365,monthlyCost:3,milestones:[],effects:[]}}]}));
  const tick=tickProjects({projects:base.projects,world:base,treasury:base.nationalTreasury,fromDate:start,toDate:last,host:"France",round:2,auditPayments:true});
  assert.deepEqual(tick.payments.map(r=>[r.date,r.paidMinor]),[[last,10]]);
  const out=accepted(base,start,last);
  assert.deepEqual(balances(out),{France:90,Germany:100});
  assert.equal(out.nationalTreasury.settlement.receipts[0].projectCharges[0].date,last);
  assert.equal(fiscalAgreementProgress(out.nationalTreasury).outstanding.size,0);
});
test("actual player call-to-arms refusal charges the native breach once",()=>{
  const via={kind:"agreement",id:"aid-pact",title:"Pact",refVersion:1};
  const base=sign(setup([account("France",2000),account("Germany",0)],[pact({onBreak:[payment(1,"breaker","Germany")]},{type:"alliance"})],{
    wars:[{id:"war",title:"War",status:"active",sideA:["Germany"],sideB:["Italy"],startedDate:start}],
    callsToArms:[{id:"call",warId:"war",defender:"Germany",ally:"France",aggressor:"Italy",via,status:"open",round:1}]}));
  const refuse=w=>executeNativeAgreementBoundary(w,start,onPayment=>playerDiplomacy(w,{op:"refuse",ref:"call",country:"France",date:start,round:1,onPayment}).world,applyCountryStatPatchToWorld);
  const out=refuse(base);
  assert.deepEqual(balances(out),{France:1900,Germany:100});
  assert.equal(out.callsToArms[0].status,"refused");
  assert.deepEqual(refuse(out),out);
});
test("expired or pruned source keeps its accepted arrears until fully recovered",()=>{
  const base=sign(setup([account("France",0,{revenueMinor:3000,ordinaryExpenditureMinor:0}),account("Germany",0)],[pact({onSign:[payment(1)]})]));
  const pruned=normalizeWorldState({...base,agreements:[]});
  const out=accepted(pruned,start,first);
  assert.deepEqual(balances(out),{France:0,Germany:100});
  assert.equal(out.agreements.length,0);
  assert.equal(fiscalAgreementProgress(out.nationalTreasury).outstanding.size,0);
});
