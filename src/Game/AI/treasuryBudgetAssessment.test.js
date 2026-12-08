/*! Open Historia - optional provider review, no mutation authority. */
import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState} from "../../runtime/gameState.js";
import {requestTreasuryBudgetAssessment,readTreasuryBudgetAssessment,treasuryBudgetAssessmentRequest} from "./treasuryBudgetAssessment.js";
const date="1912-03-01";
const event=(id,extra={})=>({id,date,title:"Budget",description:"Evidence "+id,playerRelated:true,agency:{principal:"France"},tags:["Economy"],...extra});
const capture=()=>({actor:"France",campaignId:"a",gameUrl:"/a",game:{country:"France",gameDate:date,round:8},
  world:normalizeWorldState({simulationRules:"Counterfactual canon",startingTimelineText:"Historical fiscal briefing",
    countryStats:{France:{economy:{gdp:123456789}},Germany:{economy:{gdp:987654321}}},
    nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:["France","Germany"].map(owner=>({
      owner,cashAsOfDate:date,source:{kind:"scenario",id:"source-"+owner},liquidCashMinor:1000,
      monthlyCashFlows:{revenueMinor:"9007199254740993",ordinaryExpenditureMinor:800}})),settlement:{version:1,receipts:[]}}}),
  events:[event("budget"),event("private",{audience:["France"]}),event("foreign",{agency:{principal:"Germany"}}),
    event("future",{date:"1912-04-01"}),event("dup"),event("dup"),event("oversized",{description:"X".repeat(9000)})]});
const answer=(extra={})=>({status:"estimate",reason:"A partial estimate",estimate:{revenue:[{label:"Customs",amountMinor:"9007199254740000"}],
  expenditure:[{label:"Army",amountMinor:"200"}],basis:"Scenario and historical context",uncertainty:"Not audited",sourceIds:["budget"],...extra}});
test("provider receives only own fixed rates and bounded eligible evidence, scenario appropriate categories",()=>{
  const c=capture(),r=treasuryBudgetAssessmentRequest(c);
  assert.deepEqual(r.sources.map(s=>s.id),["budget"]);
  assert.match(r.userMessage,/9007199254740993|Counterfactual canon/);assert.match(r.systemPrompt,/historically and scenario-appropriate/i);
  assert.doesNotMatch(r.userMessage,/987654321|Evidence (private|foreign|future|dup)|XXXXXX/);
});
test("exact partial estimate and duplicate explanatory transport are accepted; malformed and ungrounded values refuse",()=>{
  const req=treasuryBudgetAssessmentRequest(capture()),parsed=readTreasuryBudgetAssessment(answer(),req);
  assert.equal(parsed.command.revenue[0].amountMinor,"9007199254740000");
  assert.equal(readTreasuryBudgetAssessment({...answer(),basis:"Additional assumption"},req).command.basis,"Scenario and historical context\n\nAdditional assumption");
  for(const e of [{revenue:[{label:"Tax",amountMinor:"9007199254740994"}]},
    {revenue:[{label:"Tax",amountMinor:1}]},{sourceIds:["private"]},{sourceIds:["budget","budget"]},{owner:"France"},
    {basis:" "},{revenue:[],expenditure:[]}])assert.throws(()=>readTreasuryBudgetAssessment(answer(e),req),/Treasury:/);
  assert.deepEqual(readTreasuryBudgetAssessment({status:"insufficient",reason:"Unknown"},req),{status:"insufficient",reason:"Unknown"});
});
test("provider correction is bounded, rechecks exact scope, and produces only a review ticket",async()=>{
  const c=capture(),before=structuredClone(c),calls=[];
  const out=await requestTreasuryBudgetAssessment({capture:async()=>structuredClone(c),
    ask:async req=>{calls.push(req);return {toolInput:calls.length===1?answer({expenditure:[{label:"Army",amountMinor:"801"}]}):answer()};},
    expectedOwner:"France",expectedScope:{campaignId:"a",gameUrl:"/a"}});
  assert.equal(calls.length,2);assert.match(calls[1].systemPrompt,/exceed assessed rate/);
  assert.equal(out.ticket.review.breakdown.revenue.unclassifiedMinor,"993");
  assert.deepEqual(c,before);assert.equal(c.world.nationalTreasury.accounts[0].budgetComposition,undefined);
  let n=0;
  await assert.rejects(requestTreasuryBudgetAssessment({capture:async()=>capture(),ask:async()=>{n++;return {toolInput:answer({sourceIds:["fake"]})};}}),/unavailable source/);
  assert.equal(n,2);
});
test("changed campaign, clock, evidence or macro cancels proposal and abort is respected",async()=>{
  for(const mutate of [c=>{c.campaignId="b";},c=>{c.game.round++;},c=>{c.world.countryStats.France.economy.gdp++;},c=>{c.events[0].description="changed";}]){
    const c=capture(),latest=structuredClone(c);mutate(latest);
    const q=[c,latest];
    await assert.rejects(requestTreasuryBudgetAssessment({capture:async()=>q.shift(),ask:async()=>({toolInput:answer()})}),/changed during/);
  }
  const ctrl=new AbortController();
  await assert.rejects(requestTreasuryBudgetAssessment({capture:async()=>capture(),ask:async()=>{ctrl.abort();return {toolInput:answer()};},signal:ctrl.signal}),{name:"AbortError"});
});
