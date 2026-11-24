import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState, advanceProjectsInWorld, applyProjectOutcomesToWorld, applyProjectOpsToWorld } from "./gameState.js";
import { monthlyProjectBudget } from "./projectEngine.js";
import { renamePolityInWorld } from "../../server/polityRename.js";
const owner="France";
const stat=(stat,change,country)=>({type:"stat",stat,change,...(country?{country}:{})});
const sheet={stability:50,economy:{gdp:1.2e12,gdpGrowth:2,publicDebt:10},military:{sea:50},customStats:{output:1000}};
const setup=(yields,patch={},planPatch={})=>normalizeWorldState({countryStats:{France:sheet,Italy:sheet},projects:[{
 id:"p1",name:"Programme",ownerCode:owner,status:"active",established:true,progress:100,
 plan:{durationDays:30,monthlyCost:1e6,ongoing:true,yields,...planPatch},...patch
}]});
const advance=(world,from="2026-01-01",to="2026-05-31")=>advanceProjectsInWorld({baseWorld:world,world,fromDate:from,toDate:to,host:owner,round:2});
const release=(advanced,outcomes=advanced.outcomes)=>applyProjectOutcomesToWorld({world:advanced.world,outcomes,host:owner});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
test("five decimal rate yields settle in full and cannot replay, across save normalization",()=>{
 for(const benefitVersion of [undefined,2]){
  const advanced=advance(setup([stat("economy.gdpGrowth",.2)],{}, {benefitVersion}));
  const landed=release(advanced);
  close(landed.world.countryStats.France.economy.gdpGrowth,3);
  assert.equal(landed.applied.length,5);
  const replay=release({world:normalizeWorldState(JSON.parse(JSON.stringify(landed.world))),outcomes:advanced.outcomes});
  assert.equal(replay.applied.length,0);
  close(replay.world.countryStats.France.economy.gdpGrowth,3);
 }
});
test("integer native points retain fully earned whole points and keep foreign targets separate",()=>{
 const advanced=advance(setup([stat("stability",.5),stat("stability",-.5,"Italy")]));
 const landed=release(advanced);
 assert.equal(landed.world.countryStats.France.stability,52);
 assert.equal(landed.world.countryStats.Italy.stability,48);
 const next=release(advance(landed.world,"2026-05-31","2026-06-30"));
 assert.equal(next.world.countryStats.France.stability,53);
 assert.equal(next.world.countryStats.Italy.stability,47);
});
test("missing or reversed new sequence fails closed; duplicate earlier outcomes are inert",()=>{
 const advanced=advance(setup([stat("economy.gdpGrowth",.2)]));
 const yields=advanced.outcomes.filter(x=>x.type==="yield");
 assert.throws(()=>release(advanced,[yields[1],yields[0]]),/sequence|order/i);
 assert.throws(()=>release(advanced,yields.slice(1)),/sequence|order/i);
 assert.throws(()=>release(advanced,yields.slice(0,2)),/incomplete/i);
 assert.throws(()=>advance(advanced.world,"2026-05-31","2026-06-30"),/settled before advancing/);
 const landed=release(advanced);
 assert.throws(()=>release({world:landed.world,outcomes:[{...yields[0],sequence:6}]}),/sequence|order/i);
 close(landed.world.countryStats.France.economy.gdpGrowth,3);
});
test("legacy clock dates are fenced without inventing historic benefits; unambiguous earned carry survives",()=>{
 const before=setup([stat("stability",.5)],{lastYieldAt:"2026-01-01",yieldCarry:{stability:.5}});
 const advanced=advance(before,"2026-01-01","2026-01-31");
 const landed=release(advanced);
 assert.equal(landed.world.countryStats.France.stability,51);
 const old={...advanced.outcomes[0],date:"2026-01-01",sequence:undefined};
 const replay=release({world:landed.world,outcomes:[old]});
 assert.equal(replay.applied.length,0);
 assert.equal(replay.world.countryStats.France.stability,51);
});
test("partial funding yields decimal rates and relations proportionate to actual paid share",()=>{
 const before=setup([stat("economy.gdpGrowth",.2),{type:"relation",country:"Italy",change:1}],{},
  {monthlyCost:monthlyProjectBudget(sheet)*2});
 const advanced=advance(before);
 const outcomes=advanced.outcomes.filter(x=>x.type==="yield");
 assert.equal(outcomes.length,5);
 assert.ok(outcomes.every(x=>Math.abs(x.share-.5)<1e-10));
 const landed=release(advanced,outcomes);
 close(landed.world.countryStats.France.economy.gdpGrowth,2.5);
 assert.equal(landed.world.relations[0].score,2);
});
test("split periods and save round-trips retain fractional rates and integer carry",()=>{
 const before=setup([stat("economy.gdpGrowth",.2),stat("stability",.5)]);
 const long=release(advance(before)).world;
 let split=before;
 for(const [from,to] of [["2026-01-01","2026-01-16"],["2026-01-16","2026-02-12"],["2026-02-12","2026-03-13"],["2026-03-13","2026-05-31"]]){
  split=normalizeWorldState(JSON.parse(JSON.stringify(release(advance(split,from,to)).world)));
 }
 close(long.countryStats.France.economy.gdpGrowth,split.countryStats.France.economy.gdpGrowth);
 assert.equal(long.countryStats.France.stability,split.countryStats.France.stability);
 assert.deepEqual(long.projects[0].yieldSettlement,split.projects[0].yieldSettlement);
});



test("ambiguous legacy carry is preserved but not reassigned to either target",()=>{
 const before=setup([stat("stability",.5),stat("stability",.5,"Italy")],
  {lastYieldAt:"2026-01-01",yieldCarry:{stability:.8}});
 const landed=release(advance(before,"2026-01-01","2026-01-31"));
 assert.equal(landed.world.countryStats.France.stability,50);
 assert.equal(landed.world.countryStats.Italy.stability,50);
 assert.deepEqual(landed.world.projects[0].yieldCarry,{stability:.8});
 assert.deepEqual(landed.world.projects[0].yieldSettlement.carry.map(x=>x.amount),[.5,.5]);
});
test("owner rename between clock and settlement keeps identity, carry and replay fence",()=>{
 const first=release(advance(setup([stat("stability",.5)]),"2026-01-01","2026-01-31")).world;
 const advanced=advance(first,"2026-01-31","2026-03-02");
 const renamed=renamePolityInWorld(advanced.world,"France","French Republic").world;
 const landed=release({...advanced,world:renamed});
 assert.equal(landed.world.countryStats["French Republic"].stability,51);
 assert.equal(landed.world.projects[0].yieldSettlement.settled,2);
 assert.equal(release({world:landed.world,outcomes:advanced.outcomes}).applied.length,0);
});
test("malformed settlement metadata is rejected, not normalized to fresh carry",()=>{
 const landed=release(advance(setup([stat("stability",.5)]),"2026-01-01","2026-01-31")).world;
 for(const corrupt of [
  x=>{x.generated=0;},x=>{x.through="not a date";},x=>{x.carry[0].amount=1;},
  x=>{x.carry.push({...x.carry[0]});},x=>{x.version=2;},
 ]){
  const bad=structuredClone(landed);corrupt(bad.projects[0].yieldSettlement);
  assert.throws(()=>normalizeWorldState(bad),/yield settlement|yield carry/i);
 }
});


test("cash-limited monthly yield uses actual funded work without replaying the Treasury debit",()=>{
 const world=normalizeWorldState({...setup([stat("economy.gdpGrowth",.2),stat("stability",.5)],{}, {monthlyCost:30}),
  nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",accounts:[{
    owner,cashAsOfDate:"2026-01-01",liquidCashMinor:1500,
    source:{kind:"scenario",id:"synthetic:yield"},monthlyCashFlows:{revenueMinor:0,ordinaryExpenditureMinor:0}
  }],settlement:{version:1,receipts:[]}}
 });
 const advanced=advance(world,"2026-01-01","2026-01-31");
 const outcome=advanced.outcomes.find(x=>x.type==="yield");
 close(outcome.share,.5);
 const landed=release(advanced);
 close(landed.world.countryStats.France.economy.gdpGrowth,2.1);
 assert.equal(landed.world.countryStats.France.stability,50);
 assert.equal(landed.world.projects[0].yieldSettlement.carry[0].amount,.25);
 assert.equal(landed.world.projects[0].spent,15);
 const receipt=landed.world.nationalTreasury.settlement.receipts[0];
 assert.equal(receipt.ordinaryProjectMinor,1500);
 assert.equal(receipt.closingCashMinor,0);
 const replay=release({world:landed.world,outcomes:advanced.outcomes});
 assert.equal(replay.applied.length,0);
 assert.deepEqual(replay.world.nationalTreasury,landed.world.nationalTreasury);
});
test("a create cannot inject earned yield state",()=>{
 const world=normalizeWorldState({countryStats:{France:sheet}});
 const opened=applyProjectOpsToWorld({world,actor:"player",playerCountry:owner,date:"2026-01-01",round:1,
  ops:[{op:"create",name:"Fake yield",plan:{durationDays:30,monthlyCost:1e6,ongoing:true,yields:[stat("stability",.5)]},
   established:true,lastYieldAt:"2026-01-01",yieldSettlement:{version:1,generated:1,settled:1,through:"2026-01-01",carry:[{country:owner,stat:"stability",amount:.9}]}}]
 }).world.projects[0];
 assert.equal(opened.yieldSettlement,undefined);
 assert.equal(opened.established,false);
});
