import test from "node:test";
import assert from "node:assert/strict";
import { acceptProjectPlanInWorld, assertReviewedProjectPrice } from "../../runtime/projectEngine.js";
import { applyProjectOpsToWorld, normalizeWorldState } from "../../runtime/gameState.js";
import { seatProjectOps, seatPlanOf } from "../../multiplayer/host/seatProjects.js";
import { normalizeStatSheetDefinition } from "../../runtime/statIndexDefinitions.js";
import { buildProjectPlanRequest, reviewProjectPlanCandidate } from "./projectPlanReview.js";

const owner = "France", date = "2026-01-01";
const definition = normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[
 {key:"energy",label:"Energy autonomy",kind:"index",description:"Domestic energy self-sufficiency"},
 {key:"gdpMonthly",label:"Monthly GDP growth",kind:"percentage",nativeMetric:"gdpGrowthMonthly"},
]}]});
const world=normalizeWorldState({countryStats:{[owner]:{stability:50,economy:{gdp:1e10,gdpGrowth:2,publicDebt:0,budgetBalance:0},customStats:{energy:30}}}});
const effect=(stat,change)=>({type:"stat",stat,change});
const candidate=(effects,extra={})=>({name:"Development",summary:"Build productive capacity.",durationDays:365,monthlyCost:1e6,milestones:[],effects,...extra});
const review=p=>reviewProjectPlanCandidate(p,{world,owner,statDefinition:definition});
const approved=p=>({...review(p),plannedAt:date});
const apply=(base,ops,when=date)=>applyProjectOpsToWorld({world:base,ops,actor:"player",playerCountry:owner,date:when,round:1,statDefinition:definition,reviewedPlan:true});

test("a revision retains original ambition and accepted draft, with the latest instruction taking precedence",()=>{
 const previousDraft={name:"Development",summary:"Build productive capacity.",plan:approved(candidate([effect("economy.gdp",10)])),owner};
 const before=structuredClone(previousDraft);
 const text=buildProjectPlanRequest({name:"Development",goal:"Make France stronger",previousDraft,revision:"Actually focus on energy independence"});
 assert.match(text,/Make France stronger/);
 assert.match(text,/Actually focus on energy independence/);
 assert.match(text,/economy.gdp/);
 assert.match(text,/10/);
 assert.match(text,/not started|not approved|not committed/i);
 assert.deepEqual(previousDraft,before);
 assert.throws(()=>buildProjectPlanRequest({name:"Development",previousDraft,revision:""}),/change/i);
 assert.match(buildProjectPlanRequest({name:"Development",goal:"Make France stronger"}),/Make France stronger/);
});

test("manual planner cannot silently clip, discard, merge, or duplicate the proposed mechanical benefits",()=>{
 assert.equal(review(candidate([effect("economy.gdp",10)])).effects[0].change,10);
 assert.throws(()=>review(candidate([effect("economy.gdp",20)])),/benefit.*15|change.*15/i);
 assert.throws(()=>review(candidate([effect("customStats.energy",.5)])),/precision|benefit.*change/i);
 assert.throws(()=>review(candidate([effect("economy.gdpGrowth",.001)])),/benefit/i);
 assert.throws(()=>review(candidate([effect("economy.gdp",4),effect("economy.gdp",4)])),/benefit/i);
 assert.throws(()=>review(candidate([effect("customStats.gdpMonthly",1)])),/read-only/);
 assert.throws(()=>review(candidate([effect("economy.unemployment",-1)])),/baseline/i);
 assert.throws(()=>review(candidate([],{yields:[effect("economy.gdpGrowth",.1)]})),/ongoing/i);
 assert.equal(review(candidate([])).effects.length,0,"a narrative-only effort must not invent a metric");
});

test("pricing may change reviewed duration and cost; never silently changes statistical terms",()=>{
 const p=candidate([effect("economy.gdp",12)],{durationDays:14,monthlyCost:0});
 const accepted=review(p);
 assert.ok(accepted.durationDays>p.durationDays);
 assert.ok(accepted.monthlyCost>0);
 assert.equal(accepted.effects[0].change,12);
});

test("reviewed authority covers non-stat effects, not just statistics",()=>{
 const p=approved(candidate([{type:"relation",country:"Germany",change:5}]));
 assert.throws(()=>assertReviewedProjectPrice(p,{...p,effects:[]}),/Review a new plan/);
 assert.throws(()=>assertReviewedProjectPrice(p,{...p,ongoing:true,yields:[]}),/Review a new plan/);
 const foreign=approved(candidate([effect("economy.gdp",4),{type:"territory",country:"Germany",region:"X"}]));
 assert.throws(()=>seatPlanOf(foreign,{owner,world,statDefinition:definition}),/Review a new plan/);
});

test("a reviewed waiting entry uses exact ID, preserves identity and only starts once",()=>{
 const waiting=apply(world,[{op:"create",name:"Development",ownerCode:owner,summary:"Old goal"}]).world;
 const id=waiting.projects[0].id;
 const p=approved(candidate([effect("customStats.energy",4)]));
 const op={op:"update",projectId:id,name:"Development",patch:{plan:p,summary:"Improve energy autonomy"}};
 const accepted=apply(waiting,[op]);
 assert.equal(accepted.world.projects[0].id,id);
 assert.equal(accepted.world.projects[0].summary,"Improve energy autonomy");
 assert.equal(accepted.world.projects[0].status,"active");
 assert.deepEqual(accepted.world.projects[0].plan,p);
 const again=apply(accepted.world,[op]);
 assert.deepEqual(again.refusedProjectIds,[id]);
 assert.deepEqual(again.world,accepted.world);
 const wrong=apply(waiting,[{...op,projectId:"missing"}]);
 assert.deepEqual(wrong.refusedProjectIds,["missing"]);
 assert.deepEqual(wrong.world,waiting);
 const stale=apply(waiting,[op],"2026-01-02");
 assert.deepEqual(stale.refusedProjectIds,[id]);
 assert.deepEqual(stale.world,waiting);
 const shared=seatProjectOps([op],{board:waiting.projects,world:waiting,country:owner,statDefinition:definition});
 assert.equal(shared.ops[0].patch.summary,"Improve energy autonomy");
});

test("reviewed fresh creation refuses a name collision rather than silently changing existing work",()=>{
 const p=approved(candidate([effect("economy.gdp",4)]));
 const op={op:"create",name:"Development",ownerCode:owner,plan:p};
 const first=apply(world,[op]).world;
 const again=apply(first,[op]);
 assert.equal(again.refusedProjectIds.length,1);
 assert.deepEqual(again.world,first);
 const stale=apply(world,[op],"2026-01-02");
 assert.equal(stale.refusedProjectIds.length,1);
 assert.equal(stale.world.projects.length,0);
});

test("STATS8-008 a reviewed plan rejects its own diplomatic benefit instead of promising a self-relation",()=>{
 const politicalWorld={...world,polityOverrides:{France:{code:"France",name:"French Republic"}}};
 const relation=country=>({type:"relation",country,change:3});
 for(const target of ["France","French Republic","FRA"]){
  const p=candidate([relation(target)]);
  assert.throws(()=>reviewProjectPlanCandidate(p,{world:politicalWorld,owner:"France",statDefinition:definition}),/benefit/);
  assert.deepEqual(acceptProjectPlanInWorld(p,politicalWorld,"France").effects,[]);
 }
 const p=candidate([relation("Germany")]);
 assert.deepEqual(acceptProjectPlanInWorld(p,politicalWorld,"France").effects,p.effects);
 const ongoing=candidate([],{ongoing:true,yields:[relation("French Republic"),relation("Germany")]});
 assert.deepEqual(acceptProjectPlanInWorld(ongoing,politicalWorld,"France").yields,acceptProjectPlanInWorld({...ongoing,yields:[relation("Germany")]},politicalWorld,"France").yields);
});
