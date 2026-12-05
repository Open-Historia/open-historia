import test from "node:test";
import assert from "node:assert/strict";
import * as proposal from "./treasuryOpeningAssessment.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { previewTreasuryOpening } from "../../runtime/nationalTreasuryOpening.js";
const game = { country: "France", gameDate: "1912-03-01", startDate:"1912-01-01", round: 8 };
const event = (id, extra={}) => ({id,date:"1912-02-15",title:"Budget",description:"Fiscal evidence "+id,playerRelated:true,agency:{principal:"France"},tags:["Economy"],...extra});
const capture = () => ({
 actor:"France",game,campaignId:"a",gameUrl:"/game?a",
 world:normalizeWorldState({simulationRules:"Counterfactual canon",startingTimelineText:"Author fiscal baseline",prehistory:{summary:"Different history"},countryStats:{France:{population:{total:1000000},economy:{gdp:500000000,budgetBalance:-2}},Germany:{population:{total:99999999},economy:{gdp:999999999}}}}),
 events:[event("budget"),event("private",{audience:["France"]}),event("foreign",{agency:{principal:"Germany"}}),event("future",{date:"1912-04-01"}),event("dup"),event("dup"),event("huge",{description:"X".repeat(9000)})],
});
const answer = (extra={}) => ({status:"estimate",reason:"Model estimate, not audited",estimate:{liquidCash:{amount:"90071992547409.93",unit:"dollars"},monthlyCashFlows:{revenue:{amount:"1.01",unit:"dollars"},ordinaryExpenditure:{amount:"0.33",unit:"dollars"}},basis:"Based on budget",uncertainty:"Opening cash unknown from accounts",sourceIds:["budget"]},...extra});
test("bounded assessment sends only eligible exact source snapshots and own canonical macro context",()=>{
 const c=capture(), request=proposal.treasuryOpeningAssessmentRequest(c);
 assert.deepEqual(request.sources.map(e=>e.id),["budget"]);
 assert.match(request.userMessage,/500000000/);
 assert.match(request.userMessage,/Counterfactual canon/);
 assert.match(request.userMessage,/Author fiscal baseline/);
 assert.doesNotMatch(request.userMessage,/999999999|Fiscal evidence (private|foreign|future|dup)|XXXXXX/);
 assert.match(request.systemPrompt,/not.*GDP.*cash/i);
 const crowded={...c,events:Array.from({length:30},(_,i)=>event("e"+i))};
 assert.equal(proposal.treasuryOpeningAssessmentRequest(crowded).sources.length,8);
});
test("valid draft binds canonical source snapshots and exact cents without mutating World",()=>{
 const c=capture(),request=proposal.treasuryOpeningAssessmentRequest(c),before=JSON.stringify(c);
 const result=proposal.readTreasuryOpeningAssessment(answer(),request);
 assert.equal(result.command.liquidCashMinor,"9007199254740993");
 assert.equal(result.command.sources[0].sourceId,"budget");
 const review=previewTreasuryOpening({...c,command:result.command});
 assert.equal(review.account.liquidCashMinor,"9007199254740993");
 assert.equal(JSON.stringify(c),before);
});
test("malformed, foreign, fabricated or duplicate source, incomplete and unsafe values refuse",()=>{
 const req=proposal.treasuryOpeningAssessmentRequest(capture());
 for(const changed of [{sourceIds:["private"]},{sourceIds:["invented"]},{sourceIds:["budget","budget"]},{liquidCash:9007199254740992},{liquidCash:{amount:"1e9",unit:"dollars"}},{monthlyCashFlows:{revenue:{amount:"1",unit:"dollars"}}},{basis:" "},{owner:"Germany"}]){
  assert.throws(()=>proposal.readTreasuryOpeningAssessment(answer({estimate:{...answer().estimate,...changed}}),req),/Treasury:/);
 }
});
test("insufficient evidence remains explicitly unassessed without a fabricated zero",()=>{
 const req=proposal.treasuryOpeningAssessmentRequest(capture());
 assert.deepEqual(proposal.readTreasuryOpeningAssessment({status:"insufficient",reason:"No credible basis"},req),{status:"insufficient",reason:"No credible basis"});
 assert.throws(()=>proposal.readTreasuryOpeningAssessment({status:"insufficient",reason:"No credible basis",estimate:answer().estimate},req),/Treasury:/);
});

test("assessment transport rechecks scope and exact canonical input after model answer, never books money",async()=>{
 const c=capture(), captures=[c,structuredClone(c)], calls=[];
 const result=await proposal.requestTreasuryOpeningAssessment({
   capture:async()=>captures.shift(),
   ask:async request=>{calls.push(request);return {toolInput:answer()};},
   expectedOwner:"France",
 });
 assert.equal(calls.length,1);
 assert.equal(result.status,"estimate");
 assert.equal(result.ticket.review.account.owner,"France");
 assert.equal(result.ticket.campaignId,"a");
 assert.equal(Object.hasOwn(c.world,"nationalTreasury"),false);
});
test("assessment discards stale macro, campaign, scenario or evidence and respects cancellation",async()=>{
 for(const change of [
  c=>{c.campaignId="b";}, c=>{c.gameUrl="/new";},c=>{c.game.round++;},
  c=>{c.world.countryStats.France.economy.gdp++;},c=>{c.world.simulationRules="new";},c=>{c.world.startingTimelineText="changed author briefing";},c=>{c.events[0].description="changed";},
 ]){
   const c=capture(),latest=structuredClone(c);change(latest);const queue=[c,latest];
   await assert.rejects(proposal.requestTreasuryOpeningAssessment({capture:async()=>queue.shift(),ask:async()=>({toolInput:answer()}),expectedOwner:"France"}),/Treasury:/);
 }
 let asked=false;
 await assert.rejects(proposal.requestTreasuryOpeningAssessment({capture:async()=>capture(),ask:async()=>{asked=true;},expectedOwner:"Germany"}),/Treasury:/);
 assert.equal(asked,false);
 const abort=new AbortController();
 await assert.rejects(proposal.requestTreasuryOpeningAssessment({capture:async()=>capture(),ask:async()=>{abort.abort();return {toolInput:answer()};},signal:abort.signal}),{name:"AbortError"});
});
test("raw JSON transport and insufficient response use same contract",async()=>{
 const result=await proposal.requestTreasuryOpeningAssessment({capture:async()=>capture(),ask:async()=>JSON.stringify(answer())});
 assert.equal(result.ticket.review.account.liquidCashMinor,"9007199254740993");
 const insufficient=await proposal.requestTreasuryOpeningAssessment({capture:async()=>capture(),ask:async()=>({toolInput:{status:"insufficient",reason:"No defensible basis"}})});
 assert.deepEqual(insufficient,{status:"insufficient",reason:"No defensible basis"});
});

test("one malformed provider answer is corrected against the unchanged capture, without booking money",async()=>{
 const c=capture(),calls=[];
 const result=await proposal.requestTreasuryOpeningAssessment({
   capture:async()=>structuredClone(c),
   ask:async request=>{calls.push(request);return {toolInput:calls.length===1?answer({estimate:{...answer().estimate,owner:"France"}}):answer()};},
   expectedOwner:"France",
 });
 assert.equal(calls.length,2);
 assert.equal(calls[1].userMessage,calls[0].userMessage);
 assert.match(calls[1].systemPrompt,/estimate.*unexpected field/i);
 assert.equal(result.ticket.review.account.liquidCashMinor,"9007199254740993");
 assert.equal(Object.hasOwn(c.world,"nationalTreasury"),false);
});
test("invalid second draft stays unassessed; stale context prevents correction",async()=>{
 let calls=0;
 await assert.rejects(proposal.requestTreasuryOpeningAssessment({
   capture:async()=>capture(),ask:async()=>{calls++;return {toolInput:answer({estimate:{...answer().estimate,liquidCash:{amount:"1e9",unit:"dollars"}}})};}
 }),/invalid exact assessment amount/);
 assert.equal(calls,2);
 const c=capture(),changed=structuredClone(c);changed.game.round++;
 let reads=0;calls=0;
 await assert.rejects(proposal.requestTreasuryOpeningAssessment({
   capture:async()=>reads++===0?c:changed,
   ask:async()=>{calls++;return {toolInput:{status:"estimate",reason:"Incomplete"}};}
 }),/campaign changed during assessment/);
 assert.equal(calls,1);
});
test("correction is not repeated for a valid insufficient response or transport error",async()=>{
 let calls=0;
 const result=await proposal.requestTreasuryOpeningAssessment({capture:async()=>capture(),ask:async()=>{calls++;return {toolInput:{status:"insufficient",reason:"No defensible basis"}};}});
 assert.equal(result.status,"insufficient");assert.equal(calls,1);
 calls=0;
 await assert.rejects(proposal.requestTreasuryOpeningAssessment({capture:async()=>capture(),ask:async()=>{calls++;throw Error("provider offline");}}),/provider offline/);
 assert.equal(calls,1);
});

test("missing exact fiscal records do not prohibit an uncertain player-reviewed simulation baseline",async()=>{
 const c=capture();c.events=[];c.world.startingTimelineText="";
 const request=proposal.treasuryOpeningAssessmentRequest(c);
 assert.deepEqual(request.sources,[]);
 assert.match(request.systemPrompt,/not a prerequisite/);
 assert.match(request.systemPrompt,/Estimate the cash stock independently of annual GDP, debt and budget ratios/);
 const result=await proposal.requestTreasuryOpeningAssessment({capture:async()=>structuredClone(c),ask:async()=>({toolInput:answer({estimate:{...answer().estimate,sourceIds:[],basis:"Uncertain operating liquidity assumption",uncertainty:"No audited ledger"}})})});
 assert.equal(result.status,"estimate");assert.equal(result.ticket.review.account.liquidCashMinor,"9007199254740993");
 assert.equal(Object.hasOwn(c.world,"nationalTreasury"),false);
});

test("Treasury provider duplicate root basis is decoded without losing distinct explanations",async()=>{
 const c=capture(),req=proposal.treasuryOpeningAssessmentRequest(c),nested=answer().estimate.basis;
 const raw=answer({basis:"Additional liquidity assumptions"});
 const before=JSON.stringify(raw);
 const result=proposal.readTreasuryOpeningAssessment(raw,req);
 assert.equal(result.command.basis,nested+"\n\nAdditional liquidity assumptions");
 assert.equal(JSON.stringify(raw),before);
 assert.equal(proposal.readTreasuryOpeningAssessment(answer({basis:nested}),req).command.basis,nested);
 let calls=0;
 const review=await proposal.requestTreasuryOpeningAssessment({capture:async()=>structuredClone(c),ask:async()=>{calls++;return {toolInput:raw};}});
 assert.equal(calls,1);
 assert.equal(review.ticket.review.account.openingAssessment.basis,result.command.basis);
 assert.equal(review.ticket.review.account.liquidCashMinor,"9007199254740993");
 assert.equal(Object.hasOwn(c.world,"nationalTreasury"),false);
 for(const invalid of [
  answer({basis:" "}),answer({basis:123}),answer({basis:"X".repeat(2000)}),
  answer({basis:nested,owner:"Germany"}),
  answer({basis:nested,estimate:{...answer().estimate,owner:"Germany"}}),
  answer({basis:nested,estimate:{...answer().estimate,liquidCash:{amount:"1e9",unit:"dollars"}}}),
  answer({basis:nested,estimate:{...answer().estimate,sourceIds:["invented"]}}),
  {status:"insufficient",reason:"No defensible basis",basis:nested},
 ])assert.throws(()=>proposal.readTreasuryOpeningAssessment(invalid,req),/Treasury:/);
});

test("Haze: amounts at the model's natural scale convert exactly to native cents",()=>{
 const c=capture(),request=proposal.treasuryOpeningAssessmentRequest(c);
 const raw=answer({estimate:{...answer().estimate,liquidCash:{amount:"32.375",unit:"billion"},monthlyCashFlows:{
  revenue:{amount:"17.5",unit:"billion"},ordinaryExpenditure:{amount:"16.1875",unit:"billion"}
 }}});
 const result=proposal.readTreasuryOpeningAssessment(raw,request);
 assert.equal(result.command.liquidCashMinor,"3237500000000");
 assert.deepEqual(result.command.monthlyCashFlows,{revenueMinor:"1750000000000",ordinaryExpenditureMinor:"1618750000000"});
 const review=previewTreasuryOpening({...c,command:result.command});
 assert.equal(review.account.liquidCashMinor,3237500000000);
 assert.deepEqual(review.account.monthlyCashFlows,{revenueMinor:1750000000000,ordinaryExpenditureMinor:1618750000000});
 for(const [amount,unit,expected] of [["0.01","dollars","1"],["0.00001","thousand","1"],["0.00000001","million","1"],["0.00000000001","billion","1"],["0.00000000000001","trillion","1"],["0","trillion","0"]]){
  assert.equal(proposal.readTreasuryOpeningAssessment(answer({estimate:{...answer().estimate,liquidCash:{amount,unit}}}),request).command.liquidCashMinor,expected);
 }
 for(const value of [{amount:"0.001",unit:"dollars"},{amount:"0.000000000001",unit:"billion"},{amount:"123456789012345678901234567890",unit:"trillion"},{amount:"1",unit:"cents"},{amount:1,unit:"dollars"},{amount:"1",unit:"billion",extra:0},"32375000000000"]){
  assert.throws(()=>proposal.readTreasuryOpeningAssessment(answer({estimate:{...answer().estimate,liquidCash:value}}),request),/Treasury:/);
 }
 assert.throws(()=>proposal.readTreasuryOpeningAssessment(answer({estimate:{...answer().estimate,liquidCashMinor:"32375000000000"}}),request),/Treasury:/);
});
