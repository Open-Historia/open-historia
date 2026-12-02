import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState,advanceProjectsInWorld} from "./gameState.js";
import {appendProjectFinanceCommand} from "./projectFinance.js";
import {projectFundingProjection} from "./projectEngine.js";
import {governmentFinanceSummary,treasuryCashRunway} from "./governmentFinanceView.js";
const date="1912-01-01",owner="France",game={country:owner,gameDate:date};
const append=(l,r)=>appendProjectFinanceCommand(l,r,{authorize:()=>true});
const facility=(ledger,{id="f",amount=150000,projectId="roads",eligibleFrom="1912-01-02",borrower=owner}={})=>{
 const terms={id:"s:"+id,type:"authorize",facilityId:id,date,mandateId:"m1:"+id,sourceEventId:"signed:"+id,borrower,lenderKind:"polity",lenderId:"Germany",currency:"USD",minorDigits:2,originalLimitMinor:amount,limitMinor:amount,equivalenceBasis:"Fixture",annualRateBps:0,maturity:"1913-01-01",repaymentSource:"projectAllowance",projectIds:[projectId||"roads"]};
 return append(append(ledger,terms),{id:"d:"+id,type:"draw",facilityId:id,date,mandateId:"m2:"+id,sourceEventId:"drawn:"+id,originalMinor:amount,amountMinor:amount,eligibleFrom,supplierId:null,projectId});
};
const base=({amount=150000,eligibleFrom="1912-01-02",status="active"}={})=>normalizeWorldState({
 countryStats:{France:{economy:{gdp:1200000000,publicDebt:0,budgetBalance:0}}},
 projects:[{id:"roads",name:"Roads",ownerCode:owner,status,funding:status==="paused"?"none":"normal",spent:0,progress:0,plan:{durationDays:365,monthlyCost:3000,effects:[]}},
 {id:"schools",name:"Schools",ownerCode:owner,status:"active",funding:"normal",spent:0,progress:0,plan:{durationDays:365,monthlyCost:600,effects:[]}}],
 projectFinance:facility(undefined,{amount,eligibleFrom}),projectFinanceDebt:[{owner,otherMinor:0}],
 nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner,cashAsOfDate:date,liquidCashMinor:10000000,source:{kind:"scenario",id:"fixture"},monthlyCashFlows:{revenueMinor:100000,ordinaryExpenditureMinor:100000}}],settlement:{version:1,receipts:[]}}
});
const project=(world,d=date)=>projectFundingProjection(world,owner,world.projects,owner,d);
test("projection consumes finite eligible funds before the ordinary allowance without writing history",()=>{
 const w=base(),before=structuredClone(w),p=project(w);
 assert.equal(p.committed,3600);assert.equal(p.financed,1500);assert.equal(p.government,2100);
 assert.equal(p.byProject.get("roads").allocatedMinor,"150000");
 assert.equal(p.byProject.get("roads").government,1500);assert.equal(p.byProject.get("schools").government,600);
 assert.equal(p.dailyGovernmentMinor[0],"2000");assert.equal(p.dailyGovernmentMinor[14],"2000");
 assert.equal(p.dailyGovernmentMinor[15],"12000");assert.equal(p.remainingAllocatedMinor,"0");
 assert.deepEqual(w,before);
 const end="1912-01-31",n=advanceProjectsInWorld({baseWorld:w,world:w,host:owner,round:2,fromDate:date,toDate:end}).world;
 const charges=n.nationalTreasury.settlement.receipts[0].projectCharges;
 assert.equal(charges.reduce((sum,r)=>sum+BigInt(r.loanFundedMinor),0n),150000n);
 assert.equal(charges.reduce((sum,r)=>sum+BigInt(r.paidMinor)-BigInt(r.loanFundedMinor),0n),210000n);
 const next=project(n,end);assert.equal(next.financed,0);assert.equal(next.government,3600);
 assert.equal(next.byProject.get("roads").allocatedMinor,"0");
});
test("projection respects future eligibility, pauses and unallocated reserves",()=>{
 const later=project(base({amount:600000,eligibleFrom:"1912-01-16"}));
 assert.equal(later.financed,1600);assert.equal(later.dailyGovernmentMinor[0],"12000");assert.equal(later.dailyGovernmentMinor[13],"12000");assert.equal(later.dailyGovernmentMinor[14],"2000");
 const paused=project(base({status:"paused"}));assert.equal(paused.committed,600);assert.equal(paused.financed,0);assert.equal(paused.byProject.get("roads").allocatedMinor,"150000");
 const w=base();w.projectFinance=facility(undefined,{projectId:null});assert.equal(project(w).financed,0);
});
test("runway uses actual finite next-month split, then falls back only after depletion",()=>{
 const w=base(),p=project(w),v={status:"settled",monthlyCashFlows:{revenueMinor:100000,ordinaryExpenditureMinor:100000},liquidCashMinor:30000,ordinaryArrearsMinor:0};
 assert.equal(treasuryCashRunway(v,p).monthlyNetMinor,"-210000");
 assert.equal(treasuryCashRunway(v,p).days,14);
 assert.equal(treasuryCashRunway({...v,liquidCashMinor:570000},p).days,60);
 const long=project(base({amount:900000}));assert.equal(long.financed,3000);
 assert.equal(treasuryCashRunway({...v,liquidCashMinor:570000},long).days,null);
 const summary=governmentFinanceSummary(w,game);assert.equal(summary.governmentProjectCommitments,2100);assert.equal(summary.financedProjectCommitments,1500);
 assert.equal(governmentFinanceSummary(w,game,{shared:true}),null);assert.equal(governmentFinanceSummary(w,game,{unseen:true}),null);
});
