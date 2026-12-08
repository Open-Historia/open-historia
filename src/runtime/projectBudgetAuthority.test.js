import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeWorldState, applyProjectOpsToWorld } from "./gameState.js";
import { parseProjectBudgetInput, projectBudgetInputValue, prepareProjectBudgetAmendment, applyProjectBudgetAmendment } from "./projectBudgetAuthority.js";
import { dailyCostOf } from "./projectEngine.js";
import { parseTypedAdvisorResponse, runTypedAdvisorRequest, typedAdvisorQuestion } from "../Game/AI/advisorRequestModes.js";
import { reviewProjectPlanCandidate } from "../Game/AI/projectPlanReview.js";
import { parseAdvisorReply } from "../Game/GameUI/advisorReply.js";
import { findTypedProjectReply, planTypedProjectStart, typedProjectPresence } from "../Game/GameUI/advisorTypedProjectApproval.js";
import { seatProjectOps } from "../multiplayer/host/seatProjects.js";

const game={country:"France",gameDate:"2026-01-08",round:2};
const base={countryStats:{France:{stability:50,economy:{gdp:1.2e12,publicDebt:0,budgetBalance:0,gdpGrowth:0}}}};
const plan={benefitVersion:2,durationDays:365,monthlyCost:3000000,effects:[],milestones:[{title:"Survey",atProgress:10,reached:true,reachedAt:"2026-01-03"}],plannedAt:"2026-01-01"};
const p={id:"road",name:"Roads",summary:"Maintain roads",ownerCode:"France",status:"active",funding:"normal",progress:22,spent:5670000,spentRemainder:.004,plan};
const world=normalizeWorldState({...base,projects:[p]});
const context={world,game,statDefinition:null,actions:[]};
const proposal=extra=>({projectId:"road",...extra});
const prepare=(extra,ctx=context)=>prepareProjectBudgetAmendment({...ctx,proposal:proposal(extra)});
const apply=(draft,ctx=context)=>applyProjectBudgetAmendment({...ctx,draft});
const newProject={name:"Digital administration",summary:"Modernize records",durationDays:365,monthlyCost:1000000,milestones:[],effects:[]};
const response=proposal=>JSON.stringify({status:"draft",text:"For review",memory:"",proposal:[proposal]});
const parse=(p,ctx=context)=>parseTypedAdvisorResponse(response(p),"project",ctx).projectDraft;

test("budget input uses canonical cents and distinguishes zero from absent",()=>{
 assert.equal(parseProjectBudgetInput(""),undefined);
 assert.equal(parseProjectBudgetInput("0"),0);
 assert.equal(parseProjectBudgetInput("50000000","EUR"),5832000000);
 assert.equal(projectBudgetInputValue(5832000000,"EUR"),"50000000.00");
 assert.equal(projectBudgetInputValue(Number.MAX_SAFE_INTEGER,"USD"),"90071992547409.91");
 for(const bad of ["-1","1e7","1,000","1.001","Infinity","999999999999999999999999999999"])assert.throws(()=>parseProjectBudgetInput(bad));
 assert.throws(()=>parseProjectBudgetInput("50","XYZ"));
});
test("manual cap amendments preserve all mechanical and historical fields, including across serialization",()=>{
 const before=structuredClone(world);
 const draft=prepare({monthlyCeilingMinor:150000000});
 const updated=apply(JSON.parse(JSON.stringify(draft)),{...context,world:normalizeWorldState(JSON.parse(JSON.stringify(world)))});
 assert.equal(updated.projects[0].plan.budgetRevision,1);
 assert.equal(updated.projects[0].plan.monthlyCeilingMinor,150000000);
 assert.ok(dailyCostOf(updated.projects[0])<=50000);
 assert.deepEqual({...updated.projects[0],plan:world.projects[0].plan},world.projects[0]);
 assert.deepEqual(world,before);
 assert.throws(()=>apply(draft,{...context,world:updated}),/changed/);
 const removal=prepare({monthlyCeilingMinor:null},{...context,world:updated});
 const restored=apply(removal,{...context,world:updated});
 assert.equal(restored.projects[0].plan.budgetRevision,2);
 assert.equal(Object.hasOwn(restored.projects[0].plan,"monthlyCeilingMinor"),false);
 assert.throws(()=>apply(draft,{...context,world:restored}),/changed/);
});
test("review rejects stale, foreign, closed, invented and tampered amendments",()=>{
 const draft=prepare({monthlyCeilingMinor:0});
 for(const row of [{...p,ownerCode:"Germany"},{...p,status:"complete"},{...p,belief:true}]){
  assert.throws(()=>prepare({monthlyCeilingMinor:0},{...context,world:normalizeWorldState({...base,projects:[row]})}));
 }
 assert.throws(()=>prepareProjectBudgetAmendment({...context,proposal:{projectId:"missing",monthlyCeilingMinor:0}}));
 assert.throws(()=>prepare({effects:[]}));
 assert.throws(()=>prepare({monthlyCeilingMinor:-1}));
 assert.throws(()=>apply({...draft,plan:{...draft.plan,monthlyCeilingMinor:5}}));
 assert.throws(()=>apply(draft,{...context,game:{...game,round:3}}));
 assert.throws(()=>apply(draft,{...context,world:{...world,projects:[{...world.projects[0],progress:25}]}}));
 assert.equal(apply(draft).projects[0].plan.monthlyCeilingMinor,0);
});
test("financial repricing preserves milestones and benefits; native floor is not waived",()=>{
 const draft=prepare({monthlyCost:2000000,durationDays:500});
 assert.equal(draft.plan.monthlyCost,2000000);
 assert.equal(draft.plan.durationDays,500);
 assert.deepEqual(draft.plan.milestones,world.projects[0].plan.milestones);
 const expensive={...p,plan:{...plan,effects:[{type:"stat",stat:"economy.gdpGrowth",change:5}]}};
 const ctx={...context,world:normalizeWorldState({...base,projects:[expensive]})};
 assert.throws(()=>prepare({monthlyCost:0},ctx),/Native minimum/);
 const legacy={...context,world:normalizeWorldState({...base,projects:[{...p,plan:{...plan,benefitVersion:undefined}}]})};
 assert.throws(()=>prepare({monthlyCost:1},legacy),/Legacy/);
 assert.equal(prepare({monthlyCeilingMinor:0},legacy).plan.monthlyCeilingMinor,0);
});
test("typed new and amended proposals obey explicit user ceiling; optional recommendations remain review only",async()=>{
 const cap=150000000;
 assert.equal(parse(newProject).plan.monthlyCeilingMinor,undefined);
 assert.equal(parse({...newProject,recommendedMonthlyCeilingMinor:cap}).plan.monthlyCeilingMinor,cap);
 assert.equal(parse({...newProject,recommendedMonthlyCeilingMinor:999999999},{...context,monthlyCeilingMinor:cap}).plan.monthlyCeilingMinor,cap);
 assert.throws(()=>parse({...newProject,monthlyCost:2000000},{...context,monthlyCeilingMinor:cap}));
 assert.equal(parse(proposal({monthlyCeilingMinor:null}),{...context,monthlyCeilingMinor:cap}).plan.monthlyCeilingMinor,cap);
 assert.match(typedAdvisorQuestion("build","project",0),/expenditure: 0 /);
 assert.equal(typedAdvisorQuestion("hello","chat",cap),"hello");
 let calls=0;
 const corrected=await runTypedAdvisorRequest({mode:"project",context:{...context,monthlyCeilingMinor:cap},ask:async({attempt,correction})=>{
  calls++;if(!attempt)return response({...newProject,monthlyCost:2000000});
  assert.match(correction.problem,/ceiling/);return response(newProject);
 }});
 assert.equal(calls,2);assert.equal(corrected.projectDraft.plan.monthlyCeilingMinor,cap);
 assert.equal(world.projects.length,1);
});
test("ordinary Advisor budget recommendations require complete unambiguous JSON and explicit saved approval",()=>{
 const fenced=raw=>"Recommendation.\n\x60\x60\x60projectbudget\n"+raw+"\n\x60\x60\x60";
 const good=JSON.stringify([proposal({monthlyCeilingMinor:0})]);
 const parsed=parseAdvisorReply(fenced(good));
 assert.deepEqual(parsed.budgetProposal,proposal({monthlyCeilingMinor:0}));
 for(const bad of [fenced('[{"projectId":"road","monthlyCeilingMinor":0,"monthlyCeilingMinor":5}]'),fenced("[]"),fenced(good)+"\n"+fenced(good),fenced(good).slice(0,-3)]){
  assert.equal(parseAdvisorReply(bad).budgetProposal,null);
  assert.ok(parseAdvisorReply(bad).budgetBlockPresent);
 }
 const draft=prepare(parsed.budgetProposal);
 const replyId="advisor-reply-budgettest";
 const saved=[{id:replyId,role:"advisor",text:"Recommendation",requestMode:"chat",typedProjectDraft:draft}];
 const reviewed=findTypedProjectReply(JSON.parse(JSON.stringify(saved)),"chief",replyId,draft);
 assert.throws(()=>findTypedProjectReply(saved,"chief",replyId,{...draft,spent:0}));
 const updated=planTypedProjectStart({...context,draft:reviewed,replyId});
 assert.ok(typedProjectPresence(updated.world,replyId,draft));
 assert.throws(()=>planTypedProjectStart({...context,world:updated.world,draft,replyId}));
 const ui=readFileSync(new URL("../Game/GameUI/advisor.jsx",import.meta.url),"utf8");
 assert.match(ui,/canApplyProjects = !typedRequest && canAdvisorApplyProjectOps\(threadId, recipient\) && !budgetBlockPresent/);
});
test("shared host refuses budget authority fields without dropping the cap into an uncapped plan",()=>{
 for(const fields of [{monthlyCeilingMinor:0},{budgetRevision:1}]){
  for(const op of [{op:"create",name:"New",plan:{...plan,...fields}},{op:"update",projectId:"road",patch:{plan:{...plan,...fields},funding:"high"}}]){
   const result=seatProjectOps([op],{world,board:world.projects,country:game.country,mint:()=>"new"});
   assert.equal(result.ops.length,0);assert.match(result.refusal,/budget authority/);
  }
 }
});
test("unreviewed restatements cannot strip an approved ceiling",()=>{
 const capped=apply(prepare({monthlyCeilingMinor:100000000}));
 const result=applyProjectOpsToWorld({world:capped,actor:"ai",playerCountry:"France",date:game.gameDate,round:2,ops:[{op:"update",projectId:"road",patch:{plan:{...plan,monthlyCost:1},funding:"high"}}]});
 assert.equal(result.world.projects[0].plan.monthlyCeilingMinor,100000000);
 assert.equal(result.world.projects[0].plan.budgetRevision,1);
});
