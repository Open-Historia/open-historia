import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState, applyEventImpactsToWorld, prepareProjectTurn, applyProjectOutcomesToWorld } from "./gameState.js";
import { lendBoards, returnBoards } from "./seatBoards.js";
import { sortTimelineEventsChronologically } from "./timelineOrder.js";
import { readFileSync } from "node:fs";
import { appendProjectFinanceCommand } from "./projectFinance.js";
import { normalizeCountryStatSheet } from "./countryStats.js";
const owner="Aland";
const sheet=()=>normalizeCountryStatSheet({territorialComponents:[{geography:"Province A",group:"core",population:1000000,gdpPerCapita:10000}],economy:{gdpGrowth:2,publicDebt:0,budgetBalance:0},population:{annualGrowthRate:0},stability:50});
const effect=(stat,change,country)=>({type:"stat",stat,change,...(country?{country}:{})});
const setup=(patch={},planPatch={})=>normalizeWorldState({countryStats:{Aland:sheet(),Borduria:sheet()},projects:[{id:"p",name:"Development",ownerCode:owner,status:"active",plan:{durationDays:180,monthlyCost:0,effects:[effect("economy.gdpGrowth",2)],...planPatch},...patch}]});
const event=(id,date,impacts)=>({id,date,title:id,description:"Dated test",impacts});
const step=(world,fromDate,toDate,events=[])=>{
 const args={baseWorld:world,fromDate,toDate,host:owner,round:2};
 const projectTurn=prepareProjectTurn(args);
 const impacts=applyEventImpactsToWorld({world,events,motion:{originDate:fromDate,statsToDate:toDate,round:2},projectTurn});
 const result=projectTurn.finish(impacts.world);
 return {world:result.released.world,outcomes:result.advanced.outcomes,applied:result.released.applied,territory:result.released.territory};
};
const end="2027-01-01",start="2026-01-01";
test("dated completion changes mapped growth at completion, not at end of skip",()=>{
 const base=setup();
 const long=step(base,start,end);
 const at=long.outcomes.find(x=>x.type==="complete").date;
 const first=step(base,start,at);
 const split=step(first.world,at,end);
 assert.equal(at,"2026-06-22");
 assert.equal(long.world.countryStats.Aland.economy.gdp,split.world.countryStats.Aland.economy.gdp);
 assert.equal(long.world.countryStats.Aland.economy.gdp,10305060000);
 assert.equal(long.world.countryStats.Aland.economy.gdpGrowth,4);
 assert.equal(long.world.projects[0].effectsAppliedAt,at);
 assert.equal(long.applied.length,1);
 assert.equal(base.countryStats.Aland.economy.gdp,1e10);
});
test("a later event can overwrite an earlier Project benefit; same-day events precede it",()=>{
 const base=setup();
 const at="2026-06-22";
 const later=event("later","2026-10-01",{polityChanges:[{code:owner,stats:{economy:{gdpGrowth:-1}}}]});
 const same=event("same",at,{polityChanges:[{code:owner,stats:{economy:{gdpGrowth:5}}}]});
 const long=step(base,start,end,[later]);
 assert.equal(long.world.countryStats.Aland.economy.gdpGrowth,-1);
 assert.equal(step(base,start,end,[same]).world.countryStats.Aland.economy.gdpGrowth,7);
});
test("monthly yields land before later compounding and remain exactly once across a save boundary",()=>{
 const base=setup({established:true,progress:100},{ongoing:true,effects:[],yields:[effect("economy.gdpGrowth",.2),effect("stability",.5),{type:"relation",country:"Borduria",change:1}]});
 const last="2026-05-31";
 const long=step(base,start,last);
 let split=base;
 for(const [a,b] of [[start,"2026-01-31"],["2026-01-31","2026-03-02"],["2026-03-02","2026-04-01"],["2026-04-01","2026-05-01"],["2026-05-01",last]]){
  split=normalizeWorldState(JSON.parse(JSON.stringify(step(split,a,b).world)));
 }
 assert.equal(long.world.countryStats.Aland.economy.gdp,split.countryStats.Aland.economy.gdp);
 assert.ok(Math.abs(long.world.countryStats.Aland.economy.gdpGrowth-3)<1e-10);
 assert.equal(long.world.countryStats.Aland.stability,52);
 assert.equal(long.world.relations[0].score,5);
 assert.deepEqual(long.world.projects[0].yieldSettlement,split.projects[0].yieldSettlement);
 assert.equal(applyProjectOutcomesToWorld({world:long.world,outcomes:long.outcomes,host:owner}).applied.length,0);
});
test("unrelated sheet gets no extra Project-date rounding boundary",()=>{
 const base=setup();
 const without=applyEventImpactsToWorld({world:base,events:[],motion:{originDate:start,statsToDate:end,round:2}}).world;
 const long=step(base,start,end);
 assert.deepEqual(long.world.countryStats.Borduria,without.countryStats.Borduria);
});
test("late nonstat effects still run once, without duplicating the dated stats",()=>{
 const base=setup({}, {effects:[effect("economy.gdpGrowth",2),{type:"relation",country:"Borduria",change:5},{type:"structure",name:"Port",kind:"shipyard",lng:20,lat:55}]});
 const long=step(base,start,end);
 assert.equal(long.world.countryStats.Aland.economy.gdpGrowth,4);
 assert.equal(long.world.relations[0].score,5);
 assert.equal(long.world.markers.filter(x=>x.name==="Port").length,1);
 assert.equal(long.applied.length,3);
 assert.equal(applyProjectOutcomesToWorld({world:long.world,outcomes:long.outcomes,host:owner}).applied.length,0);
});


test("a dated custom rate benefit starts a new compound segment at its actual date",()=>{
 const base=setup({}, {effects:[effect("customStats.outputGrowth",2)]});
 base.countryStats.Aland.customStats={output:1000,outputGrowth:4};
 base.customStatGrowthRules=[{targetKey:"output",rateKey:"outputGrowth",period:"year",decimals:4,minimum:0,maximum:1e12,rateMinimum:-99,rateMaximum:100}];
 const long=step(base,start,end);
 const at=long.outcomes.find(x=>x.type==="complete").date;
 const first=step(base,start,at);
 const split=step(first.world,at,end);
 assert.equal(long.world.countryStats.Aland.customStats.outputGrowth,6);
 assert.deepEqual(long.world.countryStats.Aland.customStats,split.world.countryStats.Aland.customStats);
 assert.deepEqual(long.world.countryStats.Aland.continuity.customGrowthAnchors,split.world.countryStats.Aland.continuity.customGrowthAnchors);
 assert.equal(long.world.countryStats.Aland.continuity.customGrowthAnchors.output.anchorDate,at);
});
test("native benefits and a later legal handover respect the existing territorial hold",()=>{
 const base=setup();
 base.regionOwnershipOverrides={"region-A":"Aland"};
 const transfer=event("transfer","2026-10-01",{regionTransfers:[{regionId:"region-A",fromCode:"Aland",toCode:"Borduria"}]});
 const long=step(base,start,end,[transfer]);
 assert.equal(long.world.countryStats.Aland.continuity.progressionBlocked,true);
 assert.equal(long.world.countryStats.Aland.continuity.lastProgressedDate,"2026-10-01");
 assert.equal(long.world.countryStats.Aland.economy.gdpGrowth,4);
 const at=long.outcomes.find(x=>x.type==="complete").date;
 const first=step(base,start,at);
 const split=step(first.world,at,end,[transfer]);
 assert.deepEqual(long.world.countryStats.Aland,split.world.countryStats.Aland);
});
test("rename before and after a benefit preserves the same canonical Project target",()=>{
 for(const date of ["2026-03-01","2026-09-01"]){
  const base=setup();
  base.polityOverrides={Aland:{code:"Aland",name:"Aland"},Borduria:{code:"Borduria",name:"Borduria"}};
  const renamed=event("rename",date,{polityChanges:[{code:owner,operation:"rename",name:"New Aland"}]});
  const long=step(base,start,end,[renamed]);
  assert.equal(long.world.countryStats.Aland,undefined);
  assert.equal(long.world.countryStats["New Aland"].economy.gdpGrowth,4);
  assert.equal(long.world.projects[0].ownerCode,"New Aland");
  assert.equal(long.applied.length,1);
 }
});
test("prepared chronology keeps one Treasury debit and merges fractional stat and relation carry",()=>{
 const base=setup({established:true,progress:100},{durationDays:30,monthlyCost:30,ongoing:true,effects:[],yields:[effect("economy.gdpGrowth",.2),effect("stability",.5),{type:"relation",country:"Borduria",change:1}]});
 base.nationalTreasury={version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner,cashAsOfDate:start,liquidCashMinor:1500,source:{kind:"scenario",id:"synthetic:chronology"},monthlyCashFlows:{revenueMinor:0,ordinaryExpenditureMinor:0}}],settlement:{version:1,receipts:[]}};
 const last="2026-01-31",original=JSON.stringify(base);
 const long=step(base,start,last);
 assert.equal(JSON.stringify(base),original);
 assert.ok(Math.abs(long.world.countryStats.Aland.economy.gdpGrowth-2.1)<1e-10);
 assert.equal(long.world.projects[0].spent,15);
 assert.deepEqual(long.world.projects[0].yieldSettlement.carry.map(x=>[x.stat,x.amount]),[["stability",.25],["relation",.5]]);
 const receipt=long.world.nationalTreasury.settlement.receipts[0];
 assert.equal(long.world.nationalTreasury.settlement.receipts.length,1);
 assert.equal(receipt.ordinaryProjectMinor,1500);
 assert.equal(receipt.closingCashMinor,0);
 const replay=applyProjectOutcomesToWorld({world:long.world,outcomes:long.outcomes,host:owner});
 assert.deepEqual(replay.world.nationalTreasury,long.world.nationalTreasury);
 assert.equal(replay.applied.length,0);
});
test("the turn capability is single use, window-bound and refuses missing or replaced approved projects",()=>{
 const base=setup(),args={baseWorld:base,fromDate:start,toDate:end,host:owner,round:2};
 const motion={originDate:start,statsToDate:end,round:2};
 const token=prepareProjectTurn(args);
 assert.throws(()=>token.finish(base),/not fully prepared/);
 assert.throws(()=>applyEventImpactsToWorld({world:base,events:[],motion,projectTurn:{}}),/valid accepted turn/);
 assert.throws(()=>applyEventImpactsToWorld({world:base,events:[],motion:{...motion,statsToDate:"2027-02-01"},projectTurn:token}),/window/);
 assert.throws(()=>applyEventImpactsToWorld({world:base,events:[],motion:{...motion,round:3},projectTurn:token}),/round/);
 assert.throws(()=>prepareProjectTurn({...args,round:-1}),/valid round/);
 const bad=prepareProjectTurn(args);
 assert.throws(()=>applyEventImpactsToWorld({world:base,motion,events:[event("later","2026-10-01",{}),event("early","2026-02-01",{})],projectTurn:bad}),/valid accepted turn/);
 const impact=applyEventImpactsToWorld({world:base,events:[],motion,projectTurn:token});
 assert.equal(impact.world.projects[0].effectsAppliedAt,"","private shadow is not written into the event board");
 assert.throws(()=>token.finish({...impact.world,projects:[]}),/identity changed/);
 const altered=structuredClone(impact.world);altered.projects[0].plan.effects[0].change=1;
 assert.throws(()=>token.finish(altered),/identity changed/);
 const settled=token.finish(impact.world);
 assert.equal(settled.released.world.projects[0].effectsAppliedAt,"2026-06-22");
 assert.throws(()=>token.finish(impact.world),/already settled/);
 assert.throws(()=>applyEventImpactsToWorld({world:base,events:[],motion,projectTurn:token}),/window/);
});
test("guest lending keeps the actual dated benefits and carry on the guest board",()=>{
 const base=setup({established:true,progress:100},{ongoing:true,effects:[],yields:[effect("economy.gdpGrowth",.2),effect("stability",.5)]});
 const guest={...base.projects[0],ownerCode:""};
 const initial=normalizeWorldState({...base,projects:[],seatBoards:{Borduria:[guest]}});
 const opts={host:owner,humans:[owner,"Borduria"]};
 let world=initial;
 for(const [from,to] of [[start,"2026-01-31"],["2026-01-31","2026-03-02"]]){
  const lent=lendBoards(world,opts);
  const result=step(lent,from,to);
  world=normalizeWorldState(JSON.parse(JSON.stringify(returnBoards(result.world,{...opts,before:lent}))));
 }
 assert.equal(world.projects.length,0);
 assert.equal(world.seatBoards.Borduria[0].ownerCode,"");
 assert.equal(world.seatBoards.Borduria[0].yieldSettlement.settled,2);
 assert.equal(world.countryStats.Aland.economy.gdpGrowth,2);
 assert.ok(Math.abs(world.countryStats.Borduria.economy.gdpGrowth-2.4)<1e-10);
 assert.equal(world.countryStats.Borduria.stability,51);
});


test("supplemental and front event lists are stably ordered before the accepted chronology",()=>{
 const base=setup();
 const late=event("late","2026-10-01",{polityChanges:[{code:owner,stats:{economy:{gdpGrowth:-1}}}]});
 const mid1=event("same1","2026-06-22",{polityChanges:[{code:owner,stats:{economy:{gdpGrowth:5}}}]});
 const mid2=event("same2","2026-06-22",{polityChanges:[{code:owner,stats:{economy:{gdpGrowth:6}}}]});
 const timeline={events:[late,mid1,mid2]};
 assert.equal(sortTimelineEventsChronologically(timeline),true);
 assert.deepEqual(timeline.events.map(x=>x.id),["same1","same2","late"]);
 assert.equal(step(base,start,end,timeline.events).world.countryStats.Aland.economy.gdpGrowth,-1);
 assert.equal(step(base,start,end,timeline.events.slice(0,2)).world.countryStats.Aland.economy.gdpGrowth,8);
 const source=readFileSync(new URL("../Game/AI/gameplay.js",import.meta.url),"utf8").replace(/\r\n/g,"\n");
 const apply=source.slice(source.indexOf("const applySimulationResult = async"),source.indexOf("const applySimulationResult = async")+source.slice(source.indexOf("const applySimulationResult = async")).indexOf("await writeCanonicalTurnState("));
 const sort=apply.indexOf("sortTimelineEventsChronologically(acceptedTimeline)");
 const ids=apply.indexOf("const canonicalEventIdentity = allocateCanonicalTurnEventIds(");
 const finalSort=apply.indexOf("sortTimelineEventsChronologically(acceptedFrontTimeline)");
 const prepared=apply.indexOf("const prepareFiscalTurn=()=>");
 const executed=apply.indexOf("try{projectTurn=prepareFiscalTurn();}");
 const impact=apply.indexOf("const impactMerge = applyEventImpactsToWorld(");
 const lateApply=apply.indexOf("const projectsRun = await runProjectsEngine(");
 assert.ok(sort>0 && sort<ids && ids<finalSort && finalSort<prepared && prepared<executed && executed<impact && impact<lateApply);
 assert.match(apply.slice(prepared,impact),/\["jump", "auto"\]\.includes\(result.mode\)/);
 assert.match(apply.slice(prepared,impact),/catch\(error\)\{\s*if\(!ordinary\.accepted\.length\)throw error;[\s\S]*?fiscal=reviewedFiscal;\s*projectTurn=prepareFiscalTurn\(\);/);
 const impactEnd=apply.indexOf("\n  });",impact);
 assert.ok(impactEnd>impact && impactEnd<lateApply);
 assert.match(apply.slice(impact,impactEnd),/^ {4}projectTurn,$/m);
 assert.match(apply.slice(lateApply,lateApply+600),/projectTurn,/);
 assert.equal((source.match(/projectTurn\?\.finish\(/g)??[]).length,1);
 assert.match(source,/projectTurn\?\.finish\(world,\{events:fiscalEvents\}\)/);
 assert.match(apply.slice(lateApply,lateApply+600),/fiscalEvents:nextEvents,/);
});
test("restricted N010 financing and native cash settle once with a dated benefit",()=>{
 const base=setup({established:true,progress:100},{durationDays:30,monthlyCost:30,ongoing:true,effects:[],yields:[effect("economy.gdpGrowth",.2)]});
 const authorize={id:"s",type:"authorize",facilityId:"facility",date:start,mandateId:"signed",sourceEventId:"source-signed",borrower:owner,lenderKind:"polity",lenderId:"Borduria",currency:"Synthetic franc",minorDigits:2,originalLimitMinor:1500,limitMinor:1500,equivalenceBasis:"Synthetic fixture",annualRateBps:0,maturity:"2027-01-01",repaymentSource:"projectAllowance",projectIds:["p"]};
 const signed=appendProjectFinanceCommand(undefined,authorize,{authorize:()=>true});
 base.projectFinance=appendProjectFinanceCommand(signed,{id:"d",type:"draw",facilityId:"facility",date:start,mandateId:"drawn",sourceEventId:"source-drawn",originalMinor:1500,amountMinor:1500,eligibleFrom:"2026-01-02",supplierId:"Supplier",projectId:"p"},{authorize:()=>true});
 base.projectFinanceDebt=[{owner,otherMinor:0}];
 base.nationalTreasury={version:1,accountingUnit:"USD_2026_CENTS",accounts:[{owner,cashAsOfDate:start,liquidCashMinor:1500,source:{kind:"scenario",id:"synthetic:loan"},monthlyCashFlows:{revenueMinor:0,ordinaryExpenditureMinor:0}}],settlement:{version:1,receipts:[]}};
 const final=step(base,start,"2026-01-31");
 assert.ok(Math.abs(final.world.countryStats.Aland.economy.gdpGrowth-2.2)<1e-10);
 assert.equal(final.world.projects[0].spent,30);
 const cash=final.world.nationalTreasury.settlement.receipts[0];
 assert.equal(cash.ordinaryProjectMinor,1500);
 assert.equal(cash.closingCashMinor,0);
 const costs=final.world.projectFinance.receipts.filter(x=>x.type==="cost");
 assert.equal(costs.reduce((n,x)=>n+Number(x.amountMinor),0),1500);
 assert.equal(final.world.countryStats.Aland.economy.publicDebt,1500/final.world.countryStats.Aland.economy.gdp);
});
