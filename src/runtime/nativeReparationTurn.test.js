/*! Open Historia - canonical peace obligations through the accepted Treasury/Project turn. */
import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,advanceProjectsInWorld,prepareProjectTurn,applyEventImpactsToWorld} from "./gameState.js";
import {makePeace,turnWarAndPeace} from "../Game/AI/warAndPeace.js";
import {TERRITORY_AS_HELD,describeReparation} from "./peaceTerms.js";
import {prepareNativeReparationClaims} from "./nativeReparationTurn.js";
import {fiscalReparationHistory,fiscalCashBalances} from "./nationalTreasurySettlement.js";
import {governmentFinanceHistory} from "./governmentFinanceView.js";
const start="1912-01-01",first="1912-01-02",last="1912-01-03",later="1912-01-04";
const account=(owner,cash,rates={revenueMinor:0,ordinaryExpenditureMinor:0})=>({
  owner,cashAsOfDate:start,liquidCashMinor:cash,source:{kind:"scenario",id:"native-peace-"+owner},monthlyCashFlows:rates});
const setup=(accounts=[account("France",15000)],extra={})=>normalizeWorldState({
  customRegions:true,regionOwnershipOverrides:{a:"France",b:"Germany",c:"Italy"},
  countryStats:{France:{economy:{gdp:3650000,publicDebt:40,budgetBalance:0}},
    Germany:{economy:{gdp:10000,publicDebt:50,budgetBalance:0}},Italy:{economy:{gdp:100000,publicDebt:30}}},
  wars:[{id:"war-native",title:"Synthetic war",status:"active",sideA:["France"],sideB:["Germany"],startedDate:"1911-01-01"}],
  ...(accounts.length?{nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts,settlement:{version:1,receipts:[]}}}:{}),
  ...extra});
const peace=(world,payer="France",receiver="Germany",date=start)=>makePeace(world,{warId:"war-native",from:payer,to:receiver,date,round:1,players:["France"],
  terms:{territory:TERRITORY_AS_HELD,reparations:{payer,receiver,share:0.01,years:1}}});
const balances=world=>Object.fromEntries(fiscalCashBalances(world.nationalTreasury).map(a=>[a.owner,a.liquidCashMinor]));
const accepted=(world,fromDate,toDate,round=2,mutate=w=>w)=>{
  const period={fromDate,toDate,host:"France",round};
  const claims=prepareNativeReparationClaims(world,fromDate);
  const token=prepareProjectTurn({baseWorld:world,...period});
  const events=[];
  const impacts=applyEventImpactsToWorld({world,events,motion:{originDate:fromDate,statsToDate:toDate,round},projectTurn:token});
  const warped=turnWarAndPeace({world:impacts.world,baseWorld:world,days:Math.round((Date.parse(toDate)-Date.parse(fromDate))/86400000),
    date:toDate,round,players:["France"],deferredReparationIds:claims.map(c=>c.id)});
  return token.finish(mutate(warped),{events}).released.world;
};
test("actual peace percentage activates sourced payer cash and only actual external recipient debt proxy",()=>{
  const base=peace(setup()),before=structuredClone(base);
  assert.equal(base.reparations.length,1);
  const claims=prepareNativeReparationClaims(base,start);
  assert.equal(claims.length,1);assert.equal(claims[0].shareBps,100);
  assert.equal(claims[0].gdpMinor,"365000000");
  assert.equal(claims[0].externalReceiver,"Germany");
  const out=accepted(base,start,last);
  assert.deepEqual(balances(out),{France:0});
  assert.equal(out.countryStats.France.economy.publicDebt,40);
  assert.equal(out.countryStats.Germany.economy.publicDebt,48.5);
  assert.equal(out.reparations[0].paidDays,2);
  const history=fiscalReparationHistory(out.nationalTreasury);
  assert.equal(history[0].arrearsMinor,"5000");
  assert.equal(history[0].id,base.reparations[0].id);
  assert.deepEqual(out.nationalTreasury.settlement.reparationPeriods[0].rows.map(r=>r.paidMinor),["10000","5000"]);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(out))),out);
  assert.deepEqual(base,before);
  const next=accepted(out,last,later,3);
  assert.equal(next.reparations[0].paidDays,3);
  assert.equal(fiscalReparationHistory(next.nationalTreasury)[0].arrearsMinor,"15000");
  assert.equal(next.countryStats.Germany.economy.publicDebt,48.5);
  assert.equal(governmentFinanceHistory(out,{country:"France",gameDate:last}).filter(r=>r.kind==="reparationExpenditure").length,2);
});
test("both sourced sides transfer exact cash and neither incurs automatic debt adjustment",()=>{
  const base=peace(setup([account("France",15000),account("Germany",50)]));
  const out=accepted(base,start,last);
  assert.deepEqual(balances(out),{France:0,Germany:15050});
  assert.equal(out.countryStats.France.economy.publicDebt,40);
  assert.equal(out.countryStats.Germany.economy.publicDebt,50);
  assert.equal(out.reparations[0].paidDays,2);
});
test("unassessed payer funds received reparations through explicit modeled debt, not a new Treasury",()=>{
  const base=peace(setup([account("Germany",50)])),legacy=peace(setup([]));
  const claims=prepareNativeReparationClaims(base,start);
  assert.equal(claims.length,1);
  assert.equal(claims[0].externalPayer,"France");
  assert.equal(claims[0].externalDebtMinor,"146000000");
  const out=accepted(base,start,last),old=accepted(legacy,start,last);
  assert.deepEqual(balances(out),{Germany:20050});
  assert.equal(out.nationalTreasury.accounts.length,1);
  assert.equal(out.countryStats.Germany.economy.publicDebt,50);
  assert.equal(out.countryStats.France.economy.publicDebt,40+20000/3650000);
  assert.equal(out.reparations[0].paidDays,2);
  assert.ok(old.countryStats.Germany.economy.publicDebt<50);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(out))),out);
  const rows=governmentFinanceHistory(out,{country:"Germany",gameDate:last}).filter(r=>r.kind==="reparationIncome");
  assert.equal(rows.length,2);assert.ok(rows.every(r=>r.modeledForeignFunding&&r.counterparty==="France"));
});
test("term expiry keeps outstanding canonical war obligation until actual payment",()=>{
  const base=setup([account("France",0,{revenueMinor:1500,ordinaryExpenditureMinor:0})],{
    countryStats:{France:{economy:{gdp:36500,publicDebt:40}},Germany:{economy:{gdp:10000,publicDebt:50}}},
    reparations:[{id:"legacy-one-day",warId:"war-native",payer:"France",receiver:"Germany",share:0.01,since:start,days:1,paidDays:0}]});
  const a=accepted(base,start,first);
  assert.equal(a.reparations[0].paidDays,1);
  assert.equal(a.reparations[0].cashOutstanding,true);
  assert.equal(fiscalReparationHistory(a.nationalTreasury)[0].arrearsMinor,"50");
  assert.match(describeReparation(a.reparations[0]),/outstanding reparations after the agreed term/);
  const saved=normalizeWorldState(JSON.parse(JSON.stringify(a)));
  assert.deepEqual(saved.reparations,a.reparations);
  const b=accepted(saved,first,last,3);
  assert.deepEqual(b.reparations,[]);
  assert.equal(fiscalReparationHistory(b.nationalTreasury)[0].arrearsMinor,"0");
  assert.equal(b.nationalTreasury.settlement.reparationPeriods[1].rows[0].dueMinor,"0");
  const c=accepted(b,last,later,4);
  assert.equal(c.nationalTreasury.settlement.reparationPeriods.length,2);
  assert.throws(()=>prepareNativeReparationClaims({...c,reparations:base.reparations},later),/retired native/);
});
test("new peace made at accepted period close is not retroactively charged",()=>{
  const base=setup(),out=accepted(base,start,first,2,w=>peace(w,"France","Germany",first));
  assert.equal(out.reparations[0].paidDays,0);
  assert.deepEqual(balances(out),{France:15000});
  assert.ok(!out.nationalTreasury.settlement.reparationPeriods);
  const next=accepted(out,first,last,3);
  assert.deepEqual(balances(next),{France:5000});
  assert.equal(next.reparations[0].paidDays,1);
});
test("source removal, changed terms, accidental legacy advancement and unknown GDP hold the unwritten turn",()=>{
  const base=peace(setup()),before=structuredClone(base);
  for(const mutate of [w=>({...w,reparations:[]}),w=>({...w,reparations:w.reparations.map(r=>({...r,share:.02}))}),
    w=>({...w,reparations:w.reparations.map(r=>({...r,paidDays:1}))}),
    w=>({...w,reparations:w.reparations.map(r=>({...r,warId:"changed"}))})]){
    assert.throws(()=>accepted(base,start,first,2,mutate),/canonical peace source changed/);
  }
  const a=accepted(base,start,first);
  assert.throws(()=>prepareNativeReparationClaims({...a,reparations:[]},first),/outstanding canonical peace source omitted/);
  assert.throws(()=>prepareNativeReparationClaims({...a,reparations:a.reparations.map(r=>({...r,warId:"changed"}))},first),/canonical peace source or elapsed/);
  const unknown=normalizeWorldState({...base,countryStats:{Germany:base.countryStats.Germany}});
  assert.throws(()=>prepareNativeReparationClaims(unknown,start),/known positive opening payer GDP/);
  assert.deepEqual(base,before);
});
test("direct native Project advancement and prepared accepted turn use the same opening source and receipts",()=>{
  const base=peace(setup());
  const direct=advanceProjectsInWorld({baseWorld:base,world:base,fromDate:start,toDate:last,host:"France",round:2}).world;
  const prepared=accepted(base,start,last);
  assert.deepEqual(direct.nationalTreasury,prepared.nationalTreasury);
  assert.deepEqual(direct.reparations,prepared.reparations);
});


test("World reload rejects missing/altered native source and a changed receipt war reference",()=>{
  const done=accepted(peace(setup()),start,last);
  assert.equal(done.nationalTreasury.settlement.reparationPeriods[0].openingClaims[0].sourceWarId,"war-native");
  for(const mutate of [w=>{w.reparations=[]},w=>{w.reparations[0].share=.02},w=>{w.reparations[0].paidDays=1},
    w=>{w.nationalTreasury.settlement.reparationPeriods[0].openingClaims[0].sourceWarId="forged"}]){
    const copy=structuredClone(done);mutate(copy);
    assert.throws(()=>normalizeWorldState(copy),/Treasury reparations:|Reparation cash:/);
  }
});
test("own-government view exposes actual outstanding arrears, not foreign balances or other countries' claims",async()=>{
  const {nationalTreasuryView}=await import("./nationalTreasuryView.js");
  const {governmentFinanceAdvisorContext}=await import("./governmentFinanceView.js");
  const out=accepted(peace(setup()),start,last),game={country:"France",gameDate:last};
  const view=nationalTreasuryView(out,game);
  assert.deepEqual(view.reparationObligations,[{id:out.reparations[0].id,warId:"war-native",direction:"payable",
    counterparty:"Germany",externalRecipient:true,since:start,days:365,elapsedDays:2,shareBps:100,arrearsMinor:"5000"}]);
  assert.equal(nationalTreasuryView(out,game,{shared:true}).reparationObligations,undefined);
  assert.equal(nationalTreasuryView(out,game,{target:"Germany"}).reparationObligations,undefined);
  assert.match(governmentFinanceAdvisorContext(out,game),/"arrearsMinor":"5000"/);
});

test("legal polity rename keeps the native source fingerprint, war ID and carried arrears",async()=>{
  const {renamePolityInWorld}=await import("../../server/polityRename.js");
  const base=peace(setup()),a=accepted(base,start,first);
  const original=a.nationalTreasury.settlement.reparationPeriods[0];
  const renamed=normalizeWorldState(renamePolityInWorld(renamePolityInWorld(a,"France","French Republic").world,"Germany","German Republic").world);
  assert.equal(renamed.reparations[0].payer,"French Republic");
  assert.equal(renamed.reparations[0].receiver,"German Republic");
  const claims=prepareNativeReparationClaims(renamed,first);
  assert.equal(claims[0].sourceFingerprint,original.openingClaims[0].sourceFingerprint);
  assert.equal(claims[0].externalReceiver,"Germany");
  const next=advanceProjectsInWorld({baseWorld:renamed,world:renamed,fromDate:first,toDate:last,host:"French Republic",round:3}).world;
  assert.deepEqual(next.nationalTreasury.settlement.reparationPeriods[0],original);
  assert.deepEqual(balances(next),{"French Republic":0});
  assert.equal(next.countryStats["German Republic"].economy.publicDebt,48.5);
  assert.equal(fiscalReparationHistory(next.nationalTreasury)[0].arrearsMinor,"5000");
});

test("foreign debt capacity is shared across days and claims; arrears persist at the supported limit",()=>{
  const base=peace(setup([account("Germany",50),account("Italy",0)],{
    countryStats:{France:{economy:{gdp:3650000,publicDebt:1000-15000/3650000}},
      Germany:{economy:{gdp:10000,publicDebt:50}},Italy:{economy:{gdp:100000,publicDebt:30}}}
  }));
  const terms=base.reparations[0],two=normalizeWorldState({...base,reparations:[terms,{...terms,id:"second-source",receiver:"Italy"}]});
  const out=accepted(two,start,last);
  assert.equal(Object.values(balances(out)).reduce((a,b)=>a+b,0),15050);
  assert.equal(out.countryStats.France.economy.publicDebt,1000);
  assert.equal(fiscalReparationHistory(out.nationalTreasury).reduce((s,r)=>s+BigInt(r.arrearsMinor),0n),25000n);
  const next=accepted(out,last,later,3);
  assert.deepEqual(balances(next),balances(out));
  assert.equal(fiscalReparationHistory(next.nationalTreasury).reduce((s,r)=>s+BigInt(r.arrearsMinor),0n),45000n);
});
test("new foreign claim without assessed GDP and debt retains legacy behavior; existing native claim cannot drop funding basis",()=>{
  const base=peace(setup([account("Germany",50)]));
  const unknown=normalizeWorldState({...base,countryStats:{...base.countryStats,France:{economy:{gdp:3650000}}}});
  assert.deepEqual(prepareNativeReparationClaims(unknown,start),[]);
  assert.deepEqual(balances(accepted(unknown,start,first)),{Germany:50});
  const a=accepted(base,start,first);
  const missing=normalizeWorldState({...a,countryStats:{...a.countryStats,France:{economy:{gdp:3650000}}}});
  assert.throws(()=>prepareNativeReparationClaims(missing,first),/modeled payer requires known/);
});
test("modeled payer rename preserves historical funding source and no foreign account is created",async()=>{
  const {renamePolityInWorld}=await import("../../server/polityRename.js");
  const base=peace(setup([account("Germany",50)])),a=accepted(base,start,first);
  const renamed=normalizeWorldState(renamePolityInWorld(a,"France","French Republic").world);
  const next=accepted(renamed,first,last,3);
  assert.deepEqual(balances(next),{Germany:20050});
  assert.equal(next.nationalTreasury.accounts.length,1);
  assert.equal(next.nationalTreasury.settlement.reparationPeriods[1].openingClaims[0].externalPayer,"France");
});

test("modeled foreign receipt evidence replays and rejects altered funding or payment rows",()=>{
  const base=peace(setup([account("Germany",50)])),out=accepted(base,start,last);
  for(const mutate of [
    p=>p.openingClaims[0].externalPayer="Italy",
    p=>p.openingClaims[0].externalDebtMinor="3650000000",
    p=>p.rows[0].paidMinor="1",
    p=>delete p.openingClaims[0].externalDebtMinor,
  ]){
    const copy=structuredClone(out);mutate(copy.nationalTreasury.settlement.reparationPeriods[0]);
    assert.throws(()=>normalizeWorldState(copy),/Treasury:|Reparation cash:/);
  }
  assert.throws(()=>accepted(base,start,first,2,w=>({...w,countryStats:{...w.countryStats,
    France:{...w.countryStats.France,economy:{...w.countryStats.France.economy,publicDebt:1000}}}})),/modeled payer debt exceeds supported range/);
});
test("expired foreign arrears can be recovered from later modeled debt headroom without new accrual",()=>{
  const base=setup([account("Germany",0)],{
    countryStats:{France:{economy:{gdp:36500,publicDebt:1000}},Germany:{economy:{gdp:10000,publicDebt:50}}},
    reparations:[{id:"external-one-day",warId:"war-native",payer:"France",receiver:"Germany",share:.01,since:start,days:1,paidDays:0}]});
  const a=accepted(base,start,first);
  assert.equal(a.reparations[0].cashOutstanding,true);
  assert.equal(fiscalReparationHistory(a.nationalTreasury)[0].arrearsMinor,"100");
  assert.deepEqual(balances(a),{Germany:0});
  const recovered=normalizeWorldState({...a,countryStats:{...a.countryStats,France:{economy:{gdp:36500,publicDebt:999}}}});
  const b=accepted(recovered,first,last,3);
  assert.deepEqual(balances(b),{Germany:100});
  assert.equal(b.nationalTreasury.settlement.reparationPeriods[1].rows[0].dueMinor,"0");
  assert.deepEqual(b.reparations,[]);
  assert.equal(b.countryStats.France.economy.publicDebt,999+100/36500);
});
