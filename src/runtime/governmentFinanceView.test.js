import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState,advanceProjectsInWorld } from "./gameState.js";
import { appendNationalTreasuryRateAmendment } from "./nationalTreasurySettlement.js";
import { appendProjectFinanceCommand } from "./projectFinance.js";
import { governmentFinanceSummary,governmentFinanceHistory,governmentFinanceAdvisorContext } from "./governmentFinanceView.js";

const date="1912-01-01",end="1912-01-31",game={country:"France",gameDate:date,economicDisplayCurrency:"EUR"};
const account=(owner,cash)=>({owner,cashAsOfDate:date,liquidCashMinor:cash,source:{kind:"scenario",id:"fixture:"+owner},monthlyCashFlows:{revenueMinor:101,ordinaryExpenditureMinor:33}});
const base=()=>normalizeWorldState({countryStats:{France:{economy:{gdp:12000000,budgetBalance:0,publicDebt:0}}},
  projects:[{id:"roads",name:"Roads",ownerCode:"France",status:"active",funding:"normal",spent:0,progress:0,plan:{durationDays:365,monthlyCost:1,milestones:[],effects:[]}}],
  nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[account("France",300),account("Germany",999999999)],settlement:{version:1,receipts:[]}}});
const advance=(world,from=date,to=end)=>advanceProjectsInWorld({baseWorld:world,world,host:"France",round:3,fromDate:from,toDate:to}).world;
const payload=text=>JSON.parse(text.split("\n").at(-1));

test("opening adviser knows actual cash, current rates and pending changes before any settlement; no foreign leakage",()=>{
  const world=base();
  world.nationalTreasury=appendNationalTreasuryRateAmendment(world.nationalTreasury,{owner:"France",effectiveDate:"1912-01-15",sourceEventId:"reform",monthlyCashFlows:{revenueMinor:120,ordinaryExpenditureMinor:40}},{gameDate:date,authorize:()=>true});
  const before=structuredClone(world),context=governmentFinanceAdvisorContext(world,game),p=payload(context);
  assert.equal(p.treasury.liquidCashMinor,300);
  assert.equal(p.ordinaryNetMinor,"68");
  assert.equal(p.treasury.pendingRates[0].sourceEventId,"reform");
  assert.equal(p.displayed.cash,"\u20ac2.57");
  assert.equal(p.latestFiscal,null);
  assert.deepEqual(governmentFinanceHistory(world,game),[]);
  assert.ok(!context.includes("999999999"));
  for(const options of [{shared:true},{unseen:true},{target:"Germany"}]){
    assert.equal(governmentFinanceSummary(world,game,options),null);
    assert.equal(governmentFinanceAdvisorContext(world,game,options),"");
    assert.deepEqual(governmentFinanceHistory(world,game,options),[]);
  }
  assert.deepEqual(world,before);
});
test("actual history reconciles exactly to native closing cash, including every project payment and ordinary period totals",()=>{
  const world=advance(base()),current={...game,gameDate:end};
  const before=structuredClone(world),rows=governmentFinanceHistory(world,current),summary=governmentFinanceSummary(world,current);
  assert.equal(rows.filter(r=>r.kind==="revenue").length,1);
  assert.equal(rows.filter(r=>r.kind==="ordinary").length,1);
  assert.equal(rows.find(r=>r.kind==="ordinary").fromDate,date);
  assert.equal(rows.find(r=>r.kind==="ordinary").amountMinor,"-33");
  const projects=rows.filter(r=>r.kind==="project");
  assert.ok(projects.length>0);
  assert.ok(projects.every(r=>r.projectId==="roads"));
  assert.equal(projects.reduce((n,r)=>n+BigInt(r.amountMinor),0n),-100n);
  assert.equal(rows.reduce((n,r)=>n+BigInt(r.cashDeltaMinor),300n),BigInt(summary.treasury.liquidCashMinor));
  const p=payload(governmentFinanceAdvisorContext(world,current));
  assert.equal(p.latestProjectPayments[0].paidMinor,"100");
  assert.equal(p.latestFiscal.closingCashMinor,"268");
  assert.equal(governmentFinanceAdvisorContext(world,game),"");
  assert.deepEqual(world,before);
});
test("restricted funding and N010 source receipts are not double counted",()=>{
  const raw=base(),append=(ledger,receipt)=>appendProjectFinanceCommand(ledger,receipt,{authorize:()=>true});
  const terms={id:"s",type:"authorize",facilityId:"f",date,mandateId:"m1",sourceEventId:"signed",borrower:"France",lenderKind:"polity",lenderId:"Germany",currency:"Synthetic franc",minorDigits:2,originalLimitMinor:100,limitMinor:100,equivalenceBasis:"Synthetic test",annualRateBps:0,maturity:"1913-01-01",repaymentSource:"projectAllowance",projectIds:["roads"]};
  raw.projectFinance=append(append(undefined,terms),{id:"d",type:"draw",facilityId:"f",date,mandateId:"m2",sourceEventId:"drawn",originalMinor:100,amountMinor:100,eligibleFrom:"1912-01-02",supplierId:null,projectId:"roads"});
  raw.projectFinanceDebt=[{owner:"France",otherMinor:0}];
  const world=advance(normalizeWorldState(raw)),current={...game,gameDate:end},rows=governmentFinanceHistory(world,current);
  assert.equal(rows.filter(r=>r.kind==="cost").length,0);
  assert.equal(rows.filter(r=>r.kind==="draw")[0].cashDeltaMinor,null);
  assert.equal(rows.filter(r=>r.kind==="authorize")[0].sourceEventId,"signed");
  assert.equal(rows.filter(r=>r.kind==="project").reduce((n,r)=>n+BigInt(r.restrictedMinor),0n),90n);
  assert.equal(rows.filter(r=>r.kind==="project").reduce((n,r)=>n+BigInt(r.amountMinor),0n),-100n);
  assert.equal(rows.filter(r=>r.kind==="project").reduce((n,r)=>n+BigInt(r.cashDeltaMinor),0n),-10n);
  assert.equal(rows.filter(r=>r.scope==="treasury").reduce((n,r)=>n+BigInt(r.cashDeltaMinor),300n),BigInt(governmentFinanceSummary(world,current).treasury.liquidCashMinor));
  assert.ok(rows.some(r=>r.kind==="project"&&r.facilityIds.includes("f")));
});
test("missing Treasury is unknown, not zero",()=>{
  const world=normalizeWorldState({});
  const p=payload(governmentFinanceAdvisorContext(world,game));
  assert.equal(p.treasury.liquidCashMinor,null);
  assert.equal(p.ordinaryNetMinor,null);
  assert.equal(p.latestFiscal,null);
});

test("maturity service appears once, with a link to its actual facility and separate interest/principal",()=>{
  const raw=base(),append=(ledger,receipt)=>appendProjectFinanceCommand(ledger,receipt,{authorize:()=>true});
  const terms={id:"s",type:"authorize",facilityId:"f",date,mandateId:"m1",sourceEventId:"signed",borrower:"France",lenderKind:"polity",lenderId:"Germany",currency:"Synthetic franc",minorDigits:2,originalLimitMinor:100,limitMinor:100,equivalenceBasis:"Synthetic test",annualRateBps:0,maturity:end,repaymentSource:"projectAllowance",projectIds:["roads"]};
  raw.projectFinance=append(append(undefined,terms),{id:"d",type:"draw",facilityId:"f",date,mandateId:"m2",sourceEventId:"drawn",originalMinor:100,amountMinor:100,eligibleFrom:"1912-01-02",supplierId:null,projectId:"roads"});
  raw.projectFinanceDebt=[{owner:"France",otherMinor:0}];
  const world=advance(normalizeWorldState(raw)),current={...game,gameDate:end},rows=governmentFinanceHistory(world,current);
  const service=rows.filter(row=>row.kind==="service");
  assert.equal(service.length,1);
  assert.deepEqual(service[0].facilityIds,["f"]);
  assert.equal(service[0].scope,"treasury");
  assert.equal(service[0].amountMinor,"-100");
  assert.equal(service[0].interestMinor,"0");
  assert.equal(service[0].principalMinor,"100");
  assert.equal(rows.filter(row=>row.scope==="treasury").reduce((n,row)=>n+BigInt(row.cashDeltaMinor),300n),BigInt(governmentFinanceSummary(world,current).treasury.liquidCashMinor));
});

test("adviser context includes recent actual one-off receipt identities and dates, not only totals, with bounded private scope",async()=>{
  const {settleNationalTreasuryPeriod}=await import("./nationalTreasurySettlement.js");
  const original=base();
  const rows=Array.from({length:15},(_,i)=>({owner:"France",date:"1912-01-"+String(i+2).padStart(2,"0"),
    actionId:"domestic-"+i,sourceEventId:"event-"+i,deltaMinor:i%2===0?"10":"-2"}));
  rows.push({owner:"Germany",date:"1912-01-30",actionId:"foreign-action",sourceEventId:"foreign-event",deltaMinor:"777"});
  const nationalTreasury=settleNationalTreasuryPeriod(original.nationalTreasury,{fromDate:date,toDate:end,
    projectSpending:{fromDate:date,toDate:end,accountingUnit:"USD_2026_CENTS",projectCosts:[],debtService:[]},
    dailyPayments:[],exceptionalTransactions:rows});
  const world=normalizeWorldState({...original,nationalTreasury}),current={...game,gameDate:end};
  const before=structuredClone(world),p=payload(governmentFinanceAdvisorContext(world,current));
  assert.equal(p.recentExceptionalTransactions.length,12);
  assert.equal(p.omittedRecentExceptionalTransactions,3);
  assert.deepEqual(p.recentExceptionalTransactions.map(r=>r.sourceEventId),Array.from({length:12},(_,i)=>"event-"+(14-i)));
  const actual=governmentFinanceHistory(world,current).find(r=>r.sourceEventId==="event-14");
  assert.deepEqual(p.recentExceptionalTransactions[0],{id:actual.id,receiptId:actual.receiptId,date:actual.date,
    actionId:actual.actionId,sourceEventId:actual.sourceEventId,deltaMinor:actual.cashDeltaMinor});
  assert.ok(!JSON.stringify(p).includes("foreign-event"));
  assert.equal(governmentFinanceAdvisorContext(world,current,{shared:true}),"");
  assert.equal(governmentFinanceAdvisorContext(world,current,{unseen:true}),"");
  assert.deepEqual(world,before);
});

test("ordinary fiscal policy is adviser default and enforceable typed limits remain opt-in",()=>{
 const context=governmentFinanceAdvisorContext(base(),game);
 assert.match(context,/ordinary fiscal Actions by default/i);
 assert.match(context,/only when the player explicitly requests an enforceable limit/i);
 assert.doesNotMatch(context,/For a NEW fiscal Action add fiscalIntent/);
});
