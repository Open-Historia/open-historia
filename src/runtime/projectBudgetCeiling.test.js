import test from "node:test";
import assert from "node:assert/strict";
import { normalizeProjectPlan, normalizeProjectMonthlyCeiling, dailyCostOf, tickProjects, projectFundingProjection, assertReviewedProjectPrice,
  monthlyProjectCostLimitUsd, monthlyProjectBudget, PROJECT_BENEFIT_VERSION, boundPlanForOwner, pricePlanForOwner } from "./projectEngine.js";
import { normalizeWorldState, applyProjectOpsToWorld, advanceProjectsInWorld } from "./gameState.js";
import { appendProjectFinanceCommand } from "./projectFinance.js";
import { reviewProjectPlanCandidate } from "../Game/AI/projectPlanReview.js";

const owner="France", date="2026-01-01", end="2026-01-31";
const economic={countryStats:{France:{stability:50,economy:{gdp:1.2e12,publicDebt:0,budgetBalance:0,gdpGrowth:0}}}};
const plan=extra=>normalizeProjectPlan({durationDays:365,monthlyCost:3000,effects:[],milestones:[],...extra});
const project=extra=>({id:"roads",name:"Roads",ownerCode:owner,status:"active",funding:"normal",progress:0,spent:0,plan:plan({}),...extra});
const world=extra=>normalizeWorldState({...economic,...extra});
const tick=(p,extra={})=>tickProjects({world:world(),projects:[p],fromDate:date,toDate:end,host:owner,round:2,auditPayments:true,...extra});
const candidate={name:"Roads",summary:"Roads",durationDays:365,monthlyCost:48e6,effects:[{type:"stat",stat:"economy.gdpGrowth",change:5}],milestones:[]};
test("optional ceiling is exact and zero is not absence",()=>{
 assert.equal(Object.hasOwn(plan({}),"monthlyCeilingMinor"),false);
 assert.equal(plan({monthlyCeilingMinor:0}).monthlyCeilingMinor,0);
 for(const bad of [null,"500",NaN,Infinity,-1,1.1,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>normalizeProjectMonthlyCeiling(bad));
});
test("expanded estimates and native prices agree on the last whole cent of a national allowance",()=>{
 const sheet={economy:{gdp:1e10,publicDebt:0,budgetBalance:0}};
 const limit=8_333_333.33;
 const proposal={durationDays:365,monthlyCost:8_333_334,monthlyCeilingMinor:900_000_000,benefitVersion:PROJECT_BENEFIT_VERSION};
 assert.equal(monthlyProjectCostLimitUsd(null),null);
 assert.equal(monthlyProjectCostLimitUsd({economy:{gdp:0}}),null);
 assert.equal(monthlyProjectCostLimitUsd(sheet),limit);
 assert.equal(boundPlanForOwner(proposal,sheet).monthlyCost,limit);
 const priced=pricePlanForOwner(proposal,sheet);
 assert.equal(priced.monthlyCost,limit);
 assert.equal(priced.monthlyCeilingMinor,proposal.monthlyCeilingMinor);
 assert.deepEqual(pricePlanForOwner(priced,sheet),priced);
 const legacy={durationDays:365,monthlyCost:proposal.monthlyCost};
 assert.equal(boundPlanForOwner(legacy,sheet).monthlyCost,monthlyProjectBudget(sheet)/2);
});
test("a national limit never conceals a proposal over the player's ceiling",()=>{
 const sheet={economy:{gdp:1e10,publicDebt:0,budgetBalance:0}};
 const proposal={durationDays:365,monthlyCost:8_333_333.33,monthlyCeilingMinor:833_333_333,benefitVersion:PROJECT_BENEFIT_VERSION};
 assert.equal(pricePlanForOwner(proposal,sheet).monthlyCost,proposal.monthlyCost);
 assert.throws(()=>pricePlanForOwner({...proposal,monthlyCost:8_333_333.34},sheet),/authorized monthly ceiling/);
 assert.throws(()=>pricePlanForOwner({...proposal,monthlyCeilingMinor:0},sheet),/authorized monthly ceiling/);
});
test("pricing respects caller cap; provider cannot supply authority; no free benefits",()=>{
 const ctx={world:world(),owner};
 const uncapped=reviewProjectPlanCandidate({...candidate,monthlyCeilingMinor:0},ctx);
 assert.equal(Object.hasOwn(uncapped,"monthlyCeilingMinor"),false);
 const cap=5_832_000_000;
 assert.throws(()=>reviewProjectPlanCandidate(candidate,{...ctx,monthlyCeilingMinor:cap}),/maximum funded duration/);
 const revised={...candidate,effects:[{type:"stat",stat:"economy.gdpGrowth",change:.5}]};
 const priced=reviewProjectPlanCandidate(revised,{...ctx,monthlyCeilingMinor:cap});
 assert.ok(priced.monthlyCost<=cap/100);
 assert.ok(priced.durationDays>=candidate.durationDays);
 assert.deepEqual(priced.effects,revised.effects);
 assert.throws(()=>reviewProjectPlanCandidate(candidate,{...ctx,monthlyCeilingMinor:0}));
 assert.throws(()=>reviewProjectPlanCandidate({...candidate,monthlyCost:60e6},{...ctx,monthlyCeilingMinor:cap}));
 assert.throws(()=>reviewProjectPlanCandidate(candidate,{...ctx,world:world({projectFundingMode:"nonmonetary"}),monthlyCeilingMinor:cap}));
 assert.throws(()=>assertReviewedProjectPrice({...priced,plannedAt:date},{...priced,monthlyCeilingMinor:cap+1}));
});
test("daily ceiling bounds high funding and overruns; work still depends on full priced requirement",()=>{
 const p=project({funding:"high",costOverrun:50,plan:plan({monthlyCeilingMinor:300_001})});
 const before=structuredClone(p);
 assert.equal(dailyCostOf(p),100);
 const result=tick(p);
 assert.equal(result.projects[0].spent,3000);
 assert.equal(result.payments.reduce((sum,row)=>sum+row.paidMinor,0),300000);
 assert.ok(result.payments.every(row=>row.paidMinor<=10000));
 assert.ok(result.projects[0].progress<tick({...p,plan:plan({})}).projects[0].progress);
 assert.equal(result.projects[0].paidShare,.44);
 assert.deepEqual(p,before);
 const zero=tick({...p,plan:plan({monthlyCeilingMinor:0})}).projects[0];
 assert.equal(zero.spent,0);assert.equal(zero.progress,0);assert.equal(zero.status,"stalled");
});
test("established recurring benefits are prorated, not granted in full under a cap",()=>{
 const p=project({established:true,progress:100,plan:plan({ongoing:true,yields:[{type:"stat",stat:"stability",change:1}],monthlyCeilingMinor:150000})});
 const result=tick(p);
 const yields=result.outcomes.filter(row=>row.type==="yield");
 assert.equal(yields.length,1);assert.equal(yields[0].share,.5);
 assert.equal(result.projects[0].spent,1500);
});
test("capped payments reconcile exact Treasury cents across reload and split turn",()=>{
 const start=world({projects:[project({funding:"high",costOverrun:50,spent:150000000.02,spentRemainder:.0049,plan:plan({monthlyCeilingMinor:300001})})],
 nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner,cashAsOfDate:date,liquidCashMinor:10000000,source:{kind:"scenario",id:"fixture"},monthlyCashFlows:{revenueMinor:0,ordinaryExpenditureMinor:0}}],settlement:{version:1,receipts:[]}}});
 const before=structuredClone(start);
 const advance=(w,from,to)=>advanceProjectsInWorld({baseWorld:w,world:w,host:owner,round:2,fromDate:from,toDate:to}).world;
 const whole=advance(start,date,end);
 const first=advance(start,date,"2026-01-16");
 const split=advance(normalizeWorldState(JSON.parse(JSON.stringify(first))),"2026-01-16",end);
 const receipts=whole.nationalTreasury.settlement.receipts;
 assert.equal(receipts[0].ordinaryProjectMinor,300000);
 assert.equal(receipts[0].closingCashMinor,9700000);
 assert.equal(split.nationalTreasury.settlement.receipts.at(-1).closingCashMinor,9700000);
 assert.equal(whole.projects[0].spent,150003000.02);
 assert.equal(split.projects[0].spent,whole.projects[0].spent);
 assert.equal(split.projects[0].plan.monthlyCeilingMinor,300001);
 assert.ok(receipts[0].projectCharges.every(row=>row.paidMinor<=10000));
 assert.deepEqual(start,before);
});
test("restricted financing counts toward the same cap, including forecast",()=>{
 const p=project({plan:plan({monthlyCeilingMinor:150000})});
 const append=(l,r)=>appendProjectFinanceCommand(l,r,{authorize:()=>true});
 const finance=append(append(undefined,{id:"s",type:"authorize",facilityId:"f",date,mandateId:"m1",sourceEventId:"signed",borrower:owner,lenderKind:"polity",lenderId:"Germany",currency:"USD",minorDigits:2,originalLimitMinor:300000,limitMinor:300000,equivalenceBasis:"Fixture",annualRateBps:0,maturity:"2027-01-01",repaymentSource:"projectAllowance",projectIds:["roads"]}),{id:"d",type:"draw",facilityId:"f",date,mandateId:"m2",sourceEventId:"drawn",originalMinor:300000,amountMinor:300000,eligibleFrom:"2026-01-02",supplierId:null,projectId:"roads"});
 const w=world({projects:[p],projectFinance:finance,projectFinanceDebt:[{owner,otherMinor:0}]});
 const result=tick(p,{world:w,finance});
 assert.equal(result.projects[0].spent,1500);
 assert.equal(result.payments.reduce((n,r)=>n+r.loanFundedMinor,0),150000);
 assert.equal(result.projects[0].paidShare,.5);
 const projection=projectFundingProjection(w,owner,w.projects,owner,date);
 assert.equal(projection.committed,1500);
 assert.equal(projection.financed,1500);
 assert.equal(projection.government,0);
});
test("unreviewed Advisor and world operations cannot create a capped plan",()=>{
 const w=world();
 const approved=reviewProjectPlanCandidate({...candidate,monthlyCost:999999,effects:[]},{world:w,owner,monthlyCeilingMinor:100000000});
 const op={op:"create",name:"Roads",ownerCode:owner,plan:{...approved,plannedAt:date}};
 const apply=(actor,reviewedPlan)=>applyProjectOpsToWorld({world:w,actor,reviewedPlan,playerCountry:owner,date,round:1,ops:[op]});
 assert.equal(apply("ai",true).world.projects.length,0);
 assert.equal(apply("player",false).world.projects.length,0);
 assert.equal(apply("player",true).world.projects[0].plan.monthlyCeilingMinor,100000000);
});
