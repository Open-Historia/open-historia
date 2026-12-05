
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyChatActionBatch } from "./chatActions.js";
import { normalizeGameplayPayload } from "./gameplaySchemas.js";
import { tableTreatiesWorld as writer } from "./tableTreaties.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { fiscalCashBalances } from "../../runtime/nationalTreasurySettlement.js";
const date="1912-02-04",round=6,governments=["Greece","Bulgaria","Serbia","Montenegro","France","Germany"];
const treaty={type:"mutual_defense",title:"Balkan Convention",parties:governments.slice(0,4),terms:"Mutual defence",effects:{onSign:[{type:"reputation",party:"Greece",change:5}]}};
const base=()=>normalizeWorldState({customRegions:true,regionOwnershipOverrides:Object.fromEntries([...governments,"Italy"].map((p,i)=>["r"+i,p])),agreements:[],internationalReputation:{Greece:50,France:50}});
const roster={aiParticipants:governments,humanParticipants:["Italy"],polls:[{id:"poll-1912-02-04-5",question:"Adopt?",options:[{id:"poll-1912-02-04-5-o1",label:"Adopt and sign"},{id:"poll-1912-02-04-5-o2",label:"Reject"}],votes:{Italy:"poll-1912-02-04-5-o1"}}]};
const run=(world,treaties,outcome={applied:[],rejected:[],unansweredPolls:[]},overrides={})=>{
 const rejected=[];
 const next=writer(world,JSON.stringify(treaties),{governments,date,round,resolve:name=>name,resolveGroup:name=>name,outcome,rejected,...overrides});
 return {next,rejected};
};
test("N039: a refused ballot cannot authorize repeated treaty mutations; unrelated independent agreements still land",()=>{
 const world=base(),before=JSON.stringify(world);
 // Reconstructed from N038/N039, not the original six raw batches.
 const raw={actions:treaty.parties.map(actorName=>({type:"poll_vote",actorName,pollRef:roster.polls[0].id,content:"Adopt and sign"}))};
 const outcome=applyChatActionBatch(normalizeGameplayPayload("chatActions",raw).actions,roster,{time:date});
 assert.equal(outcome.rejected.length,4);
 for(let i=0;i<6;i++){
  const out=run(world,[{...treaty,title:"Balkan Convention "+i}],outcome);
  assert.equal(out.next,null);
  assert.match(out.rejected[0].reason,/ballot/i);
 }
 const independent={type:"trade_economic",title:"Independent trade",parties:["France","Germany"],terms:"Trade",effects:{onSign:[{type:"reputation",party:"France",change:3}]}};
 const out=run(world,[treaty,independent],outcome);
 assert.equal(out.next.agreements.length,1);
 assert.equal(out.next.agreements[0].title,independent.title);
 assert.equal(out.next.internationalReputation.France,53);
 assert.equal(out.next.internationalReputation.Greece,50);
 assert.equal(JSON.stringify(world),before);
});
test("N039: same-date table agreement retries are idempotent despite reordered parties and rewritten titles",()=>{
 const world=base(),before=JSON.stringify(world);
 const first=run(world,[treaty]).next;
 assert.equal(first.agreements.length,1);
 assert.equal(first.agreements[0].effectsApplied,true);
 assert.equal(first.internationalReputation.Greece,55);
 const retry={...treaty,parties:[...treaty.parties].reverse(),title:"Balkan Convention of February 1912",terms:"Rephrased terms"};
 const out=run(first,[retry]);
 assert.equal(out.next,null);
 assert.match(out.rejected[0].reason,/already|repeat/i);
 assert.equal(first.agreements.length,1);
 assert.equal(first.internationalReputation.Greece,55);
 assert.equal(JSON.stringify(world),before);
 const together=run(world,[treaty,retry]);
 assert.equal(together.next.agreements.length,1);
 assert.equal(together.next.internationalReputation.Greece,55);
 assert.equal(together.rejected.length,1);
 // The ordinary native replacement on a later date is not prohibited.
 const renewal=run(first,[retry],undefined,{date:"1912-02-05",round:7});
 assert.equal(renewal.next.agreements.length,2);
 assert.equal(renewal.next.agreements.filter(a=>a.status==="active").length,1);
});
test("N039: unanswered new polls block only the affected treaty parties, preserving independent treaty authority",()=>{
 const outcome=applyChatActionBatch([
 {type:"create_poll",actorName:"Greece",pollRef:"p",question:"Adopt?",options:[{optionRef:"yes",label:"Adopt"},{optionRef:"no",label:"Reject"}]},
 {type:"poll_vote",actorName:"Greece",pollRef:"p",optionRef:"yes"},
 ],roster,{time:date});
 assert.ok(outcome.unansweredPolls[0].missing.includes("Serbia"));
 assert.equal(run(base(),[treaty],outcome).next,null);
 // A different chat action refusal is not an implicit veto of a treaty.
 const unrelated=applyChatActionBatch([{type:"add_reaction",actorName:"Greece",targetEntryId:"missing",emoji:"!"}],roster,{time:date});
 assert.equal(run(base(),[treaty],unrelated).next.agreements.length,1);
});
test("N039: a human cannot be bound and directional treaty identities remain distinct",()=>{
 assert.equal(run(base(),[{...treaty,parties:["Greece","Italy"]}]).next,null);
 const guarantee={type:"guarantee",title:"First guarantee",parties:["France","Germany"],terms:"One way"};
 const first=run(base(),[guarantee]).next;
 const reverse=run(first,[{...guarantee,title:"Reverse guarantee",parties:["Germany","France"]}]).next;
 assert.equal(reverse.agreements.length,2);
 assert.equal(run(first,[guarantee]).next,null);
});

test("N039: actual group-chat caller passes the native outcome and exposes treaty refusals",()=>{
 const src=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
 assert.match(src,/treatyRejected = await makeTableTreaties\([^;]+outcome, expectedCampaignId: campaign, fence/);
 assert.match(src,/tableTreatiesWorld\(world, raw, \{[\s\S]*?outcome, rejected,/);
 assert.match(src,/combinedRejected = \[\.\.\.outcome\.rejected, \.\.\.formalRejected, \.\.\.lifecycleRejected, \.\.\.treatyRejected\]/);
});

test("N039: signing a funded agreement once cannot repeat cash settlement through a table retry",()=>{
 const world=normalizeWorldState({customRegions:true,regionOwnershipOverrides:{a:"France",b:"Germany"},
  agreements:[],countryStats:{France:{economy:{gdp:3650000,publicDebt:40}},Germany:{economy:{gdp:10000,publicDebt:50}}},
  nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[
  {owner:"France",cashAsOfDate:date,liquidCashMinor:15000,source:{kind:"scenario",id:"France"},monthlyCashFlows:{revenueMinor:0,ordinaryExpenditureMinor:0}},
  {owner:"Germany",cashAsOfDate:date,liquidCashMinor:0,source:{kind:"scenario",id:"Germany"},monthlyCashFlows:{revenueMinor:0,ordinaryExpenditureMinor:0}}
  ],settlement:{version:1,receipts:[]}}});
 const aid={type:"trade_economic",title:"Aid pact",parties:["France","Germany"],terms:"Aid",effects:{onSign:[{type:"payment",from:"France",to:"Germany",amount:100}]}};
 const first=run(world,[aid]).next;
 const receipts=first.nationalTreasury.settlement.agreementBoundaries;
 assert.equal(receipts.length,1);
 assert.equal(fiscalCashBalances(first.nationalTreasury).find(a=>a.owner==="France").liquidCashMinor,5000);
 assert.equal(fiscalCashBalances(first.nationalTreasury).find(a=>a.owner==="Germany").liquidCashMinor,10000);
 const saved=normalizeWorldState(JSON.parse(JSON.stringify(first)));
 assert.equal(run(saved,[{...aid,title:"Aid renamed",parties:["Germany","France"]}]).next,null);
 assert.equal(saved.nationalTreasury.settlement.agreementBoundaries.length,1);
 const ended={...saved,agreements:saved.agreements.map(a=>({...a,status:"ended",endApplied:true}))};
 assert.equal(run(ended,[aid]).next,null);
});
test("QA21 a personal participant cannot sign a table agreement, while real actors still can",()=>{
 const world=base(),before=JSON.stringify(world);
 const personal={type:"trade_economic",title:"Personal pact",parties:["France","King George V"],terms:"Not a state agreement",effects:{onSign:[{type:"reputation",party:"France",change:5}]}};
 const opts={governments:[...governments,"King George V"]};
 const out=run(world,[personal],undefined,opts);
 assert.equal(out.next,null);
 assert.equal(out.rejected.length,1);
 assert.equal(JSON.stringify(world),before);
 const together=run(world,[personal,treaty],undefined,opts);
 assert.equal(together.next.agreements.length,1);
 assert.equal(together.next.agreements[0].title,treaty.title);
 assert.equal(together.next.internationalReputation.France,50);
});
test("N039: no native conversation receipt, no signing; malformed treaty rows stay refused",()=>{
 const world=base(),before=JSON.stringify(world);
 assert.equal(run(world,[treaty],null).next,null);
 assert.equal(run(world,[{...treaty,answer:"refuse"}]).next,null);
 assert.equal(run(world,[{...treaty,parties:["Greece","Greece"]}]).next,null);
 assert.equal(JSON.stringify(world),before);
});
