import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState, applyProjectOpsToWorld, applyEventImpactsToWorld, prepareProjectTurn, applyProjectOutcomesToWorld, statEffectPatch } from "./gameState.js";
import { boundPlanForOwner, normalizeProjectPlan, pricePlanForOwner, planWorth } from "./projectEngine.js";
import { normalizeStatSheetDefinition } from "./statIndexDefinitions.js";
import { seatPlanOf } from "../multiplayer/host/seatProjects.js";
import { applyBoardCarriers } from "../Game/AI/boardPassApply.js";
import { boardSeenBy, lendBoards, returnBoards } from "./seatBoards.js";
import { actualProjectStatBenefitChange } from "./projectBenefitReceipts.js";

const owner = "Aland", start = "2026-01-01", end = "2027-01-01";
const row = (key,kind,minimum,maximum,decimals) => ({key,label:key,kind,minimum,maximum,decimals});
const definition = normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[
  row("factories","number",0,10000,0),
  row("confidence","number",0,50,0),
  row("rate","percentage",-50,50,2),
  row("fine","number",-10,10,4),
  row("output","currency",0,1e12,2),
]}]});
const sheet = {stability:50,economy:{gdp:1e10,gdpGrowth:2,publicDebt:0,budgetBalance:0},customStats:{factories:99,confidence:49,rate:1,fine:1,output:10000}};
const base = () => normalizeWorldState({countryStats:{[owner]:sheet}});
const stat = (key,change,country) => ({type:"stat",stat:"customStats."+key,change,...(country?{country}:{})});
const plan = (effects,other={}) => ({durationDays:14,monthlyCost:0,effects,...other});
const op = p => ({op:"create",name:"Industry programme",ownerCode:owner,plan:p});
const intake = (p,world=base(),def=definition,actor="player",reviewedPlan=false) => applyProjectOpsToWorld({world,actor,playerCountry:owner,date:start,round:1,statDefinition:def,reviewedPlan,ops:[op(p)]}).world;
const step = (world,fromDate=start,toDate=end,events=[]) => {
 const projectTurn = prepareProjectTurn({baseWorld:world,fromDate,toDate,host:owner,round:2});
 const impacts = applyEventImpactsToWorld({world,events,motion:{originDate:fromDate,statsToDate:toDate,round:2},projectTurn});
 const {advanced,released} = projectTurn.finish(impacts.world);
 return {...released,outcomes:advanced.outcomes};
};
const restore = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));

test("approved custom benefits follow authored kind, range and precision, not the 0-100 heuristic",()=>{
 const accepted = intake(plan([stat("factories",8),stat("confidence",8),stat("rate",-3),stat("fine",.0001)]));
 const before = JSON.stringify(accepted);
 const result = step(restore(accepted));
 assert.equal(result.world.countryStats[owner].customStats.factories,107);
 assert.equal(result.world.countryStats[owner].customStats.confidence,50);
 assert.equal(result.world.countryStats[owner].customStats.rate,-2);
 assert.equal(result.world.countryStats[owner].customStats.fine,1.0001);
 assert.equal(result.applied.find(x=>x.effect.stat==="customStats.confidence").effect.change,1);
 assert.equal(JSON.stringify(accepted),before);
 assert.equal(applyProjectOutcomesToWorld({world:result.world,outcomes:result.outcomes,host:owner}).applied.length,0);
});

test("a previously approved legacy plan keeps its old semantics, without treaty changes",()=>{
 const raw = plan([stat("factories",8),stat("rate",-3)]);
 const old = normalizeWorldState({...base(),projects:[{id:"old",ownerCode:owner,name:"Legacy programme",status:"active",plan:raw}]});
 assert.equal(old.projects[0].plan.customMetricContracts,undefined);
 const result = step(old).world.countryStats[owner].customStats;
 assert.equal(result.factories,100);
 assert.equal(result.rate,0);
 assert.equal(statEffectPatch(sheet,stat("factories",8),"once").patch.customStats.factories,100);
});

test("new plans take contract from the actual scenario, never the proposal",()=>{
 const p = plan([stat("confidence",8)],{benefitVersion:2});
 const approved = pricePlanForOwner(p,sheet,{owner,statDefinition:definition});
 const forged = structuredClone(approved);
 forged.customMetricContracts.confidence.maximum=1000;
 const accepted = intake(forged);
 assert.equal(accepted.projects[0].plan.customMetricContracts.confidence.maximum,50);
 const reviewed = {...approved,plannedAt:start};
 assert.deepEqual(intake(reviewed,base(),definition,"player",true).projects[0].plan,reviewed);
 const altered = structuredClone(definition);
 altered.sections[0].stats.find(r=>r.key==="confidence").maximum=60;
 assert.throws(()=>intake(reviewed,base(),altered,"player",true),/Review a new plan/);
 assert.throws(()=>seatPlanOf(reviewed,{owner,world:base(),statDefinition:altered}),/Review a new plan/);
 assert.throws(()=>intake(reviewed,base(),null,"player",true),/definition|Review a new plan/i);
 assert.deepEqual(normalizeProjectPlan(approved),approved);
});

test("all real plan admission doors freeze the same authored custom contract",()=>{
 const p=plan([stat("fine",.0001),stat("factories",8)],{benefitVersion:2});
 const player=intake(p).projects[0].plan;
 assert.deepEqual(intake(p,base(),definition,"ai").projects[0].plan,player);
 assert.deepEqual(seatPlanOf(p,{owner,world:base(),statDefinition:definition}),player);
 const event={id:"e1",title:"Programme",date:start,impacts:{projectOps:[op(p)]}};
 assert.deepEqual(applyEventImpactsToWorld({world:base(),events:[event],statDefinition:definition}).world.projects[0].plan,player);
 const carrier={onTimeline:true,eventIndex:0,stampsActivity:true,ops:[op(p)]};
 assert.deepEqual(applyBoardCarriers({world:base(),visibleEvents:[event],carriers:[carrier],statDefinition:definition}).world.projects[0].plan,player);
 assert.ok(player.monthlyCost>0);
 assert.ok(planWorth(player,sheet).once>0);
 assert.equal(player.effects[0].change,.0001);
});

test("numeric stock cap has no 100-point discontinuity; expansion still costs more",()=>{
 const p=plan([stat("factories",8)],{benefitVersion:2});
 const a=pricePlanForOwner(p,sheet,{owner,statDefinition:definition});
 const b=pricePlanForOwner(p,{...sheet,customStats:{...sheet.customStats,factories:101}},{owner,statDefinition:definition});
 assert.equal(a.effects[0].change,8);
 assert.equal(b.effects[0].change,8);
 const bigger=pricePlanForOwner(plan([stat("factories",40)],{benefitVersion:2}),sheet,{owner,statDefinition:definition});
 assert.equal(bigger.effects[0].change,40);
 assert.ok(bigger.monthlyCost*bigger.durationDays>a.monthlyCost*a.durationDays);
 const duplicate=pricePlanForOwner(plan([stat("factories",40),stat("factories",40,"ALAND")],{benefitVersion:2}),sheet,{owner,statDefinition:definition});
 assert.equal(duplicate.effects.length,1);
 assert.equal(duplicate.effects[0].change,40);
});

test("recurring authored count and fine precision carry settle over multiple months and round trips",()=>{
 const p=plan([],{ongoing:true,yields:[stat("factories",.5),stat("fine",.0001),stat("rate",-.2)]});
 let w=intake(p);
 w=normalizeWorldState({...w,projects:[{...w.projects[0],established:true,progress:100}]});
 const long=step(w,start,"2026-03-02");
 const first=step(w,start,"2026-01-31");
 assert.equal(first.world.countryStats[owner].customStats.factories,99);
 assert.equal(first.world.projects[0].yieldSettlement.carry.find(x=>x.stat==="customStats.factories").amount,.5);
 const second=step(restore(first.world),"2026-01-31","2026-03-02");
 assert.equal(long.world.countryStats[owner].customStats.factories,100);
 assert.equal(long.world.countryStats[owner].customStats.fine,1.0002);
 assert.equal(long.world.countryStats[owner].customStats.rate,.6);
 assert.deepEqual(long.world.countryStats[owner].customStats,second.world.countryStats[owner].customStats);
 assert.deepEqual(long.world.projects[0].yieldSettlement,second.world.projects[0].yieldSettlement);
});

test("a valid approved stock benefit does not shrink when the target baseline changes later",()=>{
 const w=intake(plan([stat("output",500)],{benefitVersion:2}));
 const moved=restore({...w,countryStats:{[owner]:{...w.countryStats[owner],customStats:{...w.countryStats[owner].customStats,output:100}}}});
 const after=step(moved).world.countryStats[owner].customStats;
 assert.equal(after.output,600);
});

test("malformed saved custom contracts fail closed; no invented missing baseline",()=>{
 const p=intake(plan([stat("factories",8)])).projects[0].plan;
 const broken=structuredClone(p);broken.customMetricContracts.factories.decimals=9;
 assert.throws(()=>normalizeProjectPlan(broken),/custom metric contract/i);
 const extra=structuredClone(p);extra.customMetricContracts.unknown=extra.customMetricContracts.factories;
 assert.throws(()=>normalizeProjectPlan(extra),/custom metric contract/i);
 const missing=restore({...base(),countryStats:{[owner]:{...sheet,customStats:{rate:1}}}});
 assert.throws(()=>intake(plan([stat("factories",8)],{benefitVersion:2}),missing),/assessed target baseline/);
});


test("untyped persisted plans retain the two-place legacy normalization",()=>{
 const raw=plan([],{ongoing:true,yields:[stat("fine",.0001)]});
 assert.deepEqual(normalizeProjectPlan(raw).yields,[]);
 assert.equal(normalizeProjectPlan(raw,{proposal:true}).yields[0].change,.0001);
});

test("authored precision uses inward bounds, and never corrects an invalid old baseline by awarding more than earned",()=>{
 const precise=normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[row("fine","number",.15,1.25,1)]}]});
 const w=restore({...base(),countryStats:{[owner]:{...sheet,customStats:{fine:1}}}});
 const p=intake(plan([stat("fine",1)]),w,precise);
 assert.deepEqual(p.projects[0].plan.customMetricContracts.fine,{kind:"number",decimals:1,minimum:.2,maximum:1.2});
 assert.equal(step(p).world.countryStats[owner].customStats.fine,1.2);
 const moved=restore({...p,countryStats:{[owner]:{...sheet,customStats:{fine:2}}}});
 assert.equal(step(moved).world.countryStats[owner].customStats.fine,2);
 const invalid=normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[row("fine","number",.15,.19,1)]}]});
 assert.throws(()=>intake(plan([stat("fine",1)]),w,invalid),/custom metric contract/i);
});

test("a proposal to plan an existing planning entry keeps four-place precision",()=>{
 const w=applyProjectOpsToWorld({world:base(),actor:"player",playerCountry:owner,ops:[{op:"create",name:"Waiting",ownerCode:owner}]}).world;
 const result=applyProjectOpsToWorld({world:w,actor:"player",playerCountry:owner,statDefinition:definition,
  ops:[{op:"update",projectId:w.projects[0].id,patch:{plan:plan([stat("fine",.0001)])}}]}).world;
 assert.equal(result.projects[0].plan.effects[0].change,.0001);
 assert.equal(step(result).world.countryStats[owner].customStats.fine,1.0001);
});

test("prepared turn cannot swap the approved custom contract after early settlement",()=>{
 const w=intake(plan([stat("factories",8)]));
 const token=prepareProjectTurn({baseWorld:w,fromDate:start,toDate:end,host:owner,round:2});
 const impacted=applyEventImpactsToWorld({world:w,events:[],motion:{originDate:start,statsToDate:end,round:2},projectTurn:token});
 const changed=structuredClone(impacted.world);changed.projects[0].plan.customMetricContracts.factories.maximum=100;
 assert.throws(()=>token.finish(changed),/identity changed/);
 assert.equal(token.finish(impacted.world).released.world.countryStats[owner].customStats.factories,107);
});


test("settled benefit receipts distinguish actual movement, saturation and unavailable targets",()=>{
 const w=intake(plan([stat("factories",8),stat("confidence",8),stat("rate",-3),stat("fine",.0001)]));
 const missing=restore({...w,countryStats:{[owner]:{...sheet,customStats:{factories:99,confidence:49,rate:1}}}});
 const result=step(missing);
 const receipt=result.world.projects[0].benefitReceipts;
 assert.equal(receipt.version,1);
 assert.equal(receipt.completion.date,result.world.projects[0].effectsAppliedAt);
 const byStat=Object.fromEntries(receipt.completion.rows.map(r=>[r.stat,r]));
 assert.deepEqual(byStat["customStats.factories"],{stat:"customStats.factories",country:owner,requestedChange:8,before:99,after:107,pending:false});
 assert.deepEqual(byStat["customStats.confidence"],{stat:"customStats.confidence",country:owner,requestedChange:8,before:49,after:50,pending:false});
 assert.deepEqual(byStat["customStats.fine"],{stat:"customStats.fine",country:owner,requestedChange:.0001,before:null,after:null,pending:false});
 assert.equal(Object.hasOwn(result.world.countryStats[owner].customStats,"fine"),false);
 const saved=restore(result.world);
 assert.deepEqual(saved.projects[0].benefitReceipts,receipt);
 const replay=applyProjectOutcomesToWorld({world:saved,outcomes:result.outcomes,host:owner});
 assert.equal(replay.applied.length,0);
 assert.deepEqual(replay.world.projects[0].benefitReceipts,receipt);
 const tampered=structuredClone(saved);tampered.projects[0].benefitReceipts.completion.date="2026-03-01";
 assert.throws(()=>restore(tampered),/Project benefit receipt/);
});

test("native monthly receipt history is bounded, records carry and is stable across split skips",()=>{
 const p=plan([],{ongoing:true,yields:[stat("factories",.5),stat("fine",.0001),stat("rate",-.2)]});
 const accepted=intake(p);
 const w=restore({...accepted,projects:[{...accepted.projects[0],established:true,progress:100}]});
 const first=step(w,start,"2026-01-31");
 const month=first.world.projects[0].benefitReceipts.yields[0];
 assert.equal(month.sequence,1);
 assert.equal(month.share,1);
 assert.equal(month.rows.find(x=>x.stat==="customStats.factories").pending,true);
 const long=step(w,start,"2026-09-28");
 const split=step(restore(first.world),"2026-01-31","2026-09-28");
 const receipts=long.world.projects[0].benefitReceipts;
 assert.equal(receipts.yields.length,6);
 assert.deepEqual(receipts.yields.map(x=>x.sequence),[4,5,6,7,8,9]);
 assert.deepEqual(receipts,split.world.projects[0].benefitReceipts);
 const bad=structuredClone(long.world);bad.projects[0].benefitReceipts.yields[5].sequence=10;
 assert.throws(()=>restore(bad),/Project benefit receipt/);
});

test("old completed plans are not given invented receipts, and proposal cannot inject them",()=>{
 const old=restore({...base(),projects:[{id:"old",ownerCode:owner,name:"Old",status:"complete",progress:100,effectsAppliedAt:start,plan:plan([stat("factories",8)])}]});
 assert.equal(old.projects[0].benefitReceipts,undefined);
 const completed=step(intake(plan([stat("factories",8)]))).world.projects[0].benefitReceipts;
 const forged=applyProjectOpsToWorld({world:base(),actor:"player",playerCountry:owner,statDefinition:definition,
  ops:[{...op(plan([stat("factories",8)])),benefitReceipts:completed}]}).world;
 assert.equal(forged.projects[0].benefitReceipts,undefined);
});


test("historical readings stay on their owner's board, including guest lend/return",()=>{
 const accepted=intake(plan([stat("factories",8)]));
 const result=step(accepted).world;
 const own=boardSeenBy(result,owner,{host:owner});
 const foreign=boardSeenBy(result,"Borduria",{host:owner});
 assert.ok(own[0].benefitReceipts);
 assert.equal(foreign[0].benefitReceipts,undefined);
 assert.ok(foreign[0].plan);
 const guest="Borduria";
 const guestWorld=restore({countryStats:{[owner]:sheet,[guest]:sheet},seatBoards:{[guest]:[{...accepted.projects[0],ownerCode:""}]}});
 const opts={host:owner,humans:[owner,guest]};
 const lent=lendBoards(guestWorld,opts);
 const done=step(lent);
 const returned=restore(returnBoards(done.world,{...opts,before:lent}));
 assert.equal(returned.projects.length,0);
 const receipt=returned.seatBoards[guest][0].benefitReceipts.completion.rows[0];
 assert.equal(receipt.country,guest);
 assert.equal(actualProjectStatBenefitChange(receipt),8);
 assert.ok(boardSeenBy(returned,guest,{host:owner})[0].benefitReceipts);
 assert.equal(boardSeenBy(returned,owner,{host:owner})[0].benefitReceipts,undefined);
});

test("a receipt's actual native stock percentage is derived from accepted readings",()=>{
 const p={durationDays:14,monthlyCost:0,effects:[{type:"stat",stat:"economy.gdp",change:3}]};
 const landed=step(intake(p));
 const row=landed.world.projects[0].benefitReceipts.completion.rows[0];
 assert.equal(row.requestedChange,3);
 assert.equal(row.stat,"economy.gdp");
 assert.equal(actualProjectStatBenefitChange(row),landed.applied[0].effect.change);
 assert.ok(Math.abs(actualProjectStatBenefitChange(row)-3)<1e-8);
});


test("paid partial yields bank subprecision fractions without a second Treasury debit",()=>{
 const p=plan([],{ongoing:true,monthlyCost:30,yields:[stat("fine",.0001)]});
 const accepted=intake(p);
 const w=restore({...accepted,projects:[{...accepted.projects[0],established:true,progress:100}],
   nationalTreasury:{version:1,accountingUnit:"USD_2026_CENTS",
     accounts:[{owner,cashAsOfDate:start,liquidCashMinor:0,source:{kind:"scenario",id:"synthetic:custom-precision"},
       monthlyCashFlows:{revenueMinor:1500,ordinaryExpenditureMinor:0}}],settlement:{version:1,receipts:[]}}});
 const first=step(w,start,"2026-01-31");
 assert.equal(first.world.countryStats[owner].customStats.fine,1);
 assert.equal(first.world.projects[0].yieldSettlement.carry[0].amount,.00005);
 assert.equal(first.world.projects[0].benefitReceipts.yields[0].rows[0].pending,true);
 const next=step(restore(first.world),"2026-01-31","2026-03-02");
 assert.equal(next.world.countryStats[owner].customStats.fine,1.0001);
 assert.deepEqual(next.world.projects[0].yieldSettlement.carry,[]);
 assert.equal(next.world.projects[0].spent,30);
 assert.equal(next.world.nationalTreasury.settlement.receipts.reduce((n,x)=>n+Number(x.ordinaryProjectMinor),0),3000);
 assert.equal(next.world.projects[0].benefitReceipts.yields[1].rows[0].pending,false);
});

test("a missing monthly target receives no invented reading and is not backfilled later",()=>{
 const accepted=intake(plan([],{ongoing:true,yields:[stat("factories",.5)]}));
 const w=restore({...accepted,projects:[{...accepted.projects[0],established:true,progress:100}],
   countryStats:{[owner]:{...sheet,customStats:{rate:1}}}});
 const first=step(w,start,"2026-01-31");
 const row=first.world.projects[0].benefitReceipts.yields[0].rows[0];
 assert.equal(actualProjectStatBenefitChange(row),null);
 assert.equal(Object.hasOwn(first.world.countryStats[owner].customStats,"factories"),false);
 const assessed=restore({...first.world,countryStats:{[owner]:{...first.world.countryStats[owner],customStats:{rate:1,factories:99}}}});
 const second=step(assessed,"2026-01-31","2026-03-02");
 assert.equal(second.world.countryStats[owner].customStats.factories,99);
 assert.equal(second.world.projects[0].yieldSettlement.carry[0].amount,.5);
});
