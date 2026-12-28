import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { normalizeAdvisorRequestMode, permitsTypedAdvisorRequest, typedAdvisorQuestion, typedAdvisorTool, typedAdvisorRequestDirective, parseTypedAdvisorResponse, runTypedAdvisorRequest, typedProjectHistory } from "./advisorRequestModes.js";
import { parseAdvisorReply } from "../GameUI/advisorReply.js";
import { findTypedProjectReply, planTypedProjectStart, typedProjectPresence } from "../GameUI/advisorTypedProjectApproval.js";

const game={country:"France",gameDate:"2026-01-01",round:1};
const world=normalizeWorldState({countryStats:{France:{stability:50,economy:{gdp:1e10,gdpGrowth:2,publicDebt:0,budgetBalance:0}}},polityOverrides:{France:{code:"France",name:"France",status:"active"},Germany:{code:"Germany",name:"Germany",status:"active"}}});
const context={world,game,actions:[],statDefinition:null};
const response=proposal=>({status:"draft",text:"For your review.",memory:"Player favours cautious reforms.",proposal:[proposal]});
const statement={title:"Address to the nation",body:"Citizens,\n\nWe seek peace.",audience:{kind:"domestic",target:""}};
const action={title:"Improve port maintenance",text:"Allocate a maintenance team.",kind:"action"};
const project={name:"Development",summary:"Build productive capacity.",durationDays:365,monthlyCost:1e6,milestones:[],effects:[{type:"stat",stat:"economy.gdp",change:4}]};
const letter={country:"Germany",text:"Dear colleague,\n\nWe propose a peaceful meeting.\n\nRegards."};
const parse=(mode,proposal,ctx=context)=>parseTypedAdvisorResponse(JSON.stringify(response(proposal)),mode,ctx);
const replyId="advisor-reply-typedtest";
test("typed modes are opt-in and retain domestic solo recipient boundaries",()=>{
 assert.equal(normalizeAdvisorRequestMode(),"chat");
 assert.throws(()=>normalizeAdvisorRequestMode("unknown"));
 assert.equal(typedAdvisorQuestion("Hello"),"Hello");
 assert.match(typedAdvisorQuestion("Hello","statement"),/statement/);
 assert.equal(typedAdvisorQuestion("Hello","invalid"),"Hello");
 assert.equal(permitsTypedAdvisorRequest("chief",null),true);
 assert.equal(permitsTypedAdvisorRequest("chief",null,{sharedGame:true}),false);
 assert.equal(permitsTypedAdvisorRequest("chief",null,{meetingMode:true}),false);
 assert.equal(permitsTypedAdvisorRequest("advisor-test01",{id:"advisor-test01",recipientType:"advisor-minister"}),true);
 assert.equal(permitsTypedAdvisorRequest("advisor-test01",{id:"advisor-test01",recipientType:"foreign-official"}),false);
 assert.equal(permitsTypedAdvisorRequest("advisor-test01",{id:"advisor-test01",archived:true}),false);
 assert.throws(()=>typedAdvisorTool("chat"));
});
test("all four deliverables produce only their native review channel, without touching state",()=>{
 const before=structuredClone(context);
 const a=parseAdvisorReply(parse("action",action).reply);
 assert.deepEqual(a.actionsProposal,[action]);
 const s=parseAdvisorReply(parse("statement",statement).reply);
 assert.deepEqual(s.publicDrafts,[statement]);
 const l=parseAdvisorReply(parse("letter",letter).reply);
 assert.equal(l.messageDrafts[0].country,letter.country);
 assert.equal(l.messageDrafts[0].text,letter.text);
 const p=parse("project",project);
 assert.equal(p.projectDraft.plan.effects[0].change,4);
 assert.equal(p.projectDraft.plan.plannedAt,game.gameDate);
 assert.match(typedProjectHistory(p.projectDraft),/not authorization/);
 assert.equal(parseAdvisorReply(p.reply).projectsProposal,null);
 assert.deepEqual(context,before);
 assert.equal(parseTypedAdvisorResponse({toolInput:response(statement)},"statement",context).memory,response(statement).memory);
});
test("malformed, incomplete, duplicate, foreign or mismatched proposals fail closed",()=>{
 for(const bad of [
  {...response(statement),proposal:[]},
  {...response(statement),proposal:[statement,statement]},
  {...response(statement),status:"declined"},
  {...response(statement),actions:[action]},
  {...response(statement),text:"Draft\n```projects\n[]\n```"},
  {...response(statement),memory:"first\nsecond"},
 ]) assert.throws(()=>parseTypedAdvisorResponse(JSON.stringify(bad),"statement",context));
 assert.throws(()=>parseTypedAdvisorResponse('{"status":"draft","status":"declined","text":"x","memory":"","proposal":[]}',"statement",context),/Duplicate/);
 assert.throws(()=>parseTypedAdvisorResponse(JSON.stringify(response(statement)).slice(0,-1),"statement",context));
 assert.throws(()=>parse("statement",{...statement,audience:{kind:"domestic",target:"Germany"}}));
 assert.throws(()=>parse("statement",{...statement,audience:{kind:"foreign-public",target:"invented"}}));
 assert.throws(()=>parse("letter",{...letter,country:"France"}));
 assert.throws(()=>parse("letter",{...letter,country:"invented"}));
 assert.throws(()=>parse("action",{id:"invented",text:"Edit"}));
 assert.throws(()=>parse("action",{...action,text:"x".repeat(12001)}));
 assert.throws(()=>parse("project",{...project,owner:"Germany"}));
 assert.throws(()=>parse("project",{...project,effects:[{type:"stat",stat:"economy.gdp",change:99}]}));
 assert.equal(parseTypedAdvisorResponse(JSON.stringify({status:"declined",text:"No viable proposal.",memory:"",proposal:[]}),"project",context).status,"declined");
});
test("QA21 explicit personal letters preserve the requested name and body without creating a polity",async()=>{
 const before=structuredClone(context);
 const requested={country:"King George V",recipientKind:"personal",text:"Sire,\n\nHappy New Year."};
 let calls=0;
 const result=await runTypedAdvisorRequest({mode:"letter",context,ask:async()=>{calls++;return {toolInput:response(requested)};}});
 assert.equal(calls,1);
 assert.equal(result.corrected,false);
 const [draft]=parseAdvisorReply(result.reply).messageDrafts;
 assert.equal(draft.targetType,"private");
 assert.equal(draft.country,requested.country);
 assert.equal(draft.text,requested.text);
 assert.deepEqual(context,before);
 for(const country of ["France","Germany","germany","", "x".repeat(181),"King\nGeorge V"]) {
  assert.throws(()=>parse("letter",{...requested,country}));
 }
 assert.throws(()=>parse("letter",{country:requested.country,text:requested.text}));
 assert.equal(parse("letter",{...letter,recipientKind:"polity"}).status,"draft");
 assert.equal(parseAdvisorReply(parse("letter",{...requested,country:"Ain\u0101rs \u0160lesers"}).reply).messageDrafts[0].country,"Ain\u0101rs \u0160lesers");
 const institutionContext={...context,world:{...world,institutions:{byId:{"test-council":{id:"test-council",name:"Test Council",status:"active"}}}}};
 assert.throws(()=>parse("letter",{...requested,country:"Test Council"},institutionContext));
 assert.throws(()=>parse("letter",{...requested,country:"test-council"},institutionContext));
 const groupContext={...context,world:{...world,groups:{"Existing group":{description:"A recognized campaign group"}}}};
 assert.throws(()=>parse("letter",{...requested,country:"Existing group"},groupContext));
 const next=parse("letter",{...requested,text:"Thank you for your reply."});
 assert.equal(parseAdvisorReply(next.reply).messageDrafts[0].country,requested.country);
 assert.match(typedAdvisorRequestDirective("letter"),/default to the exact foreign polity ID/i);
 assert.match(typedAdvisorRequestDirective("letter"),/existing personal thread/);
});
test("exact existing Action targets survive review, resolved and repeated orders do not",()=>{
 const planned={...action,id:"queued-action",status:"planned"};
 const ctx={...context,actions:[planned]};
 assert.equal(parse("action",{id:planned.id,text:"Use a second maintenance team."},ctx).status,"draft");
 assert.equal(parse("action",action,ctx).status,"declined");
 assert.throws(()=>parse("action",{id:planned.id,remove:true},{...ctx,actions:[{...planned,status:"resolved"}]}));
});
test("one bounded correction, no retry after refusal, transport error or scope change",async()=>{
 let calls=0;
 const ask=async({attempt,correction})=>{
  calls++; if(!attempt)return "not JSON";
  assert.ok(correction.problem);assert.equal(correction.previous,"not JSON");
  return JSON.stringify(response(statement));
 };
 const result=await runTypedAdvisorRequest({mode:"statement",context,ask});
 assert.equal(result.corrected,true);assert.equal(calls,2);
 calls=0;
 await assert.rejects(runTypedAdvisorRequest({mode:"statement",context,ask:async()=>{calls++;return "{}";}}),/after one correction/);
 assert.equal(calls,2);
 calls=0;
 await assert.rejects(runTypedAdvisorRequest({mode:"statement",context,ask:async()=>{calls++;throw Error("transport");}}),/transport/);
 assert.equal(calls,1);
 calls=0;let checks=0;
 await assert.rejects(runTypedAdvisorRequest({mode:"statement",context,ask:async()=>{calls++;return "{}";},assertCurrent:async()=>{if(++checks>1)throw Error("changed");}}),/changed/);
 assert.equal(calls,1);
 calls=0;
 assert.equal((await runTypedAdvisorRequest({mode:"statement",context,ask:async()=>{calls++;return JSON.stringify({status:"declined",text:"Cannot comply.",memory:"",proposal:[]});}})).status,"declined");
 assert.equal(calls,1);
});
test("Project start is exact, persisted, scoped and idempotent including archive",()=>{
 const draft=parse("project",project).projectDraft;
 const saved=[{id:replyId,role:"advisor",text:"For review",requestMode:"project",typedProjectDraft:draft}];
 const persisted=JSON.parse(JSON.stringify(saved));
 assert.deepEqual(findTypedProjectReply(persisted,"chief",replyId,draft),draft);
 assert.throws(()=>findTypedProjectReply(persisted,"chief",replyId,{...draft,name:"Changed"}));
 assert.throws(()=>findTypedProjectReply(persisted,"chief","missing",draft));
 const before=structuredClone(world);
 const params={world,game,draft,replyId,statDefinition:null};
 const started=planTypedProjectStart(params);
 assert.equal(started.world.projects.length,1);
 assert.equal(started.world.projects[0].id,started.projectId);
 assert.equal(started.world.projects[0].ownerCode,game.country);
 assert.equal(started.world.projects[0].name,draft.name);
 assert.deepEqual(started.world.projects[0].plan,draft.plan);
 assert.deepEqual(world,before);
 assert.ok(typedProjectPresence(started.world,replyId));
 assert.throws(()=>planTypedProjectStart({...params,world:started.world}),/already been used/);
 const archive={...started.world,projects:[],projectRecoveryArchive:[{id:started.projectId,project:started.world.projects[0]}]};
 assert.ok(typedProjectPresence(archive,replyId));
 assert.throws(()=>planTypedProjectStart({...params,world:archive}),/already been used/);
 assert.throws(()=>planTypedProjectStart({...params,world:started.world,replyId:"advisor-reply-another"}));
 assert.throws(()=>planTypedProjectStart({...params,game:{...game,round:2}}),/changed/);
 assert.throws(()=>planTypedProjectStart({...params,game:{...game,country:"Germany"}}),/changed/);
});
test("native integration routes selected mode through persistence, review and retry, never auto-applies typed Project",()=>{
 const ui=readFileSync(new URL("../GameUI/advisor.jsx",import.meta.url),"utf8");
 const ai=readFileSync(new URL("./main.jsx",import.meta.url),"utf8");
 const card=readFileSync(new URL("../GameUI/advisorTypedRequests.jsx",import.meta.url),"utf8");
 assert.match(ui,/requestMode = replaceTrailingError \? askedBefore\?\.requestMode/);
 assert.match(ui,/typedRequest \? raw : splitAdvisorMemory\(raw\)/);
 assert.match(ui,/canApplyProjects = !typedRequest && canAdvisorApplyProjectOps/);
 assert.match(ui,/retryTypedRequest: replaceTrailingError && typedRequest/);
 assert.match(ai,/runTypedAdvisorRequest\(\{/);
 assert.match(ai,/typedAdvisorQuestion\(msg.text, msg.requestMode/);
 assert.match(ai,/retryAlreadyInHistory/);
 assert.match(card,/findTypedProjectReply\(saved, threadId, replyId, draft\)/);
 assert.match(card,/onClick=\{start\}/);
});


// QA18: the live Poland R2 Project reply was financially viable only after
// native pricing. Its model estimate did not (and need not) equal that price.
const qa18Game={country:"Republic of Poland",gameDate:"2026-01-08",round:2};
const qa18World=normalizeWorldState({
 countryStats:{"Republic of Poland":{stability:74,economy:{gdp:920555555986,gdpGrowth:3.2,unemployment:5.2,publicDebt:54,budgetBalance:-4.2},indices:{internalSecurity:78}}},
 polityOverrides:{"Republic of Poland":{code:"Republic of Poland",name:"Republic of Poland",aliases:["Republic of Poland","Poland"],status:"active"}},
});
const qa18First={"benefitVersion":2,"durationDays":1095,"effects":[{"stat":"economy.gdpGrowth","type":"stat","change":5},{"stat":"economy.unemployment","type":"stat","change":-1},{"stat":"stability","type":"stat","change":4},{"stat":"indices.internalSecurity","type":"stat","change":3}],"focus":{"lat":52.2297,"lng":21.0122},"kind":"project","milestones":[{"atProgress":15,"title":"Unified government service portal (mObywatel expansion) live with 20 highest-volume services"},{"atProgress":40,"title":"Interoperable data exchange layer connects the main civil registries"},{"atProgress":65,"title":"Automated case processing and one-time-only data rule in force; business registration fully one-stop"},{"atProgress":90,"title":"Full programme coverage with legacy paper channels decommissioned"}],"monthlyCost":50000000,"name":"Cyfrowa Polska","recommendedMonthlyCeilingMinor":5833333333,"secrecy":"public","summary":"A national digital-government programme: a single unified portal for all public services, interoperability between civil registries so citizens and firms provide data once, automated routine administrative decisions with human review on request, and one-stop digital business registration. Deliberately excludes tax-administration work reserved for Zdrowe Finanse 2027; concentrates on citizen and business-facing services, accessibility and cutting administrative burdens.","tags":["infrastructure","economic"]};
const qa18Second={"benefitVersion":2,"durationDays":1095,"effects":[{"stat":"economy.gdpGrowth","type":"stat","change":2},{"stat":"economy.unemployment","type":"stat","change":-0.5},{"stat":"stability","type":"stat","change":3},{"stat":"indices.internalSecurity","type":"stat","change":2}],"focus":{"lat":52.2297,"lng":21.0122},"kind":"project","milestones":[{"atProgress":15,"title":"Unified government service portal (mObywatel expansion) live with 20 highest-volume services"},{"atProgress":40,"title":"Interoperable data exchange layer connects the main civil registries"},{"atProgress":65,"title":"Automated case processing and one-time-only data rule in force; business registration fully one-stop"},{"atProgress":90,"title":"Full programme coverage with legacy paper channels decommissioned"}],"monthlyCost":50000000,"name":"Cyfrowa Polska","recommendedMonthlyCeilingMinor":5833333333,"secrecy":"public","summary":"A national digital-government programme: a single unified portal for all public services, interoperability between civil registries so citizens and firms provide data once, automated routine administrative decisions with human review on request, and one-stop digital business registration. Deliberately excludes tax-administration work reserved for Zdrowe Finanse 2027; concentrates on citizen and business-facing services, accessibility and cutting administrative burdens.","tags":["infrastructure","economic"]};
const qa18Response=p=>({toolInput:{status:"draft",text:"At $50 million monthly over the three-year build, the engine now assesses roughly two-tenths of a point of annual growth.",memory:"Cyfrowa Polska costs $50M/month over 3 years.",proposal:[p]}});
test("QA18 captured capped Project becomes a native-priced review after one substantive correction",async()=>{
 const context={world:qa18World,game:qa18Game,statDefinition:null};
 const before=structuredClone(context);
 let calls=0;
 const result=await runTypedAdvisorRequest({mode:"project",context,ask:async({attempt,correction})=>{
  calls++;
  if(!attempt)return qa18Response(qa18First);
  assert.match(correction.problem,/maximum funded duration/);
  return qa18Response(qa18Second);
 }});
 assert.equal(calls,2);
 assert.equal(result.corrected,true);
 assert.equal(result.status,"draft");
 const {projectDraft:draft}=result;
 assert.equal(draft.plan.monthlyCost,58327133.58);
 assert.equal(draft.plan.durationDays,2033);
 assert.equal(draft.plan.monthlyCeilingMinor,5833333333);
 assert.deepEqual(draft.plan.effects,qa18Second.effects.map(({stat,type,change})=>({type,stat,change})));
 assert.deepEqual(draft.originalEstimate,{monthlyCost:50000000,durationDays:1095});
 assert.match(result.reply,/Native pricing revised the estimate/);
 assert.doesNotMatch(result.reply,/three-year|two-tenths|50 million/);
 assert.equal(result.memory,"");
 assert.deepEqual(context,before);
 const receipt=planTypedProjectStart({...context,draft:JSON.parse(JSON.stringify(draft)),replyId:"advisor-reply-qa18-regression"});
 assert.deepEqual(receipt.world.projects.find(row=>row.id===receipt.projectId).plan,draft.plan);
 assert.deepEqual(context,before);
 assert.throws(()=>planTypedProjectStart({...context,world:receipt.world,draft,replyId:"advisor-reply-qa18-regression"}),/already been used/);
});
test("QA18 exact entered ceiling remains authoritative; native adjustment is not an extra correction",async()=>{
 const context={world:qa18World,game:qa18Game,statDefinition:null,monthlyCeilingMinor:5832000000};
 let calls=0;
 const result=await runTypedAdvisorRequest({mode:"project",context,ask:async()=>{calls++;return qa18Response(qa18Second);}});
 const draft=result.projectDraft;
 assert.equal(calls,1);
 assert.equal(result.corrected,false);
 assert.equal(draft.plan.monthlyCeilingMinor,5832000000);
 assert.equal(draft.plan.monthlyCost,58298457.51);
 assert.equal(draft.plan.durationDays,2034);
 assert.ok(draft.plan.monthlyCost<=context.monthlyCeilingMinor/100);
 assert.throws(()=>parseTypedAdvisorResponse(qa18Response({...qa18Second,monthlyCost:58320000.01}),"project",context),/ceiling/);
 assert.throws(()=>parseTypedAdvisorResponse(qa18Response(qa18First),"project",context),/maximum funded duration/);
 const exact={...qa18Second,monthlyCost:draft.plan.monthlyCost,durationDays:draft.plan.durationDays};
 const parsed=parseTypedAdvisorResponse({toolInput:{status:"draft",text:"For review.",memory:"Player favours cautious reforms.",proposal:[exact]}},"project",context);
 assert.equal(parsed.projectDraft.originalEstimate,undefined);
 assert.equal(parsed.reply,"For review.");
 assert.equal(parsed.memory,"Player favours cautious reforms.");
 const tampered={...draft,plan:{...draft.plan,monthlyCost:draft.plan.monthlyCost-1}};
 assert.throws(()=>planTypedProjectStart({...context,draft:tampered,replyId:"advisor-reply-qa18-tamper"}));
});
test("QA18 uncapped native repricing is also clearly distinguished from model estimates",()=>{
 const ctx={world:qa18World,game:qa18Game,statDefinition:null};
 const {recommendedMonthlyCeilingMinor:_ignored,...proposal}=qa18Second;
 const result=parseTypedAdvisorResponse(qa18Response(proposal),"project",ctx);
 assert.equal(result.projectDraft.plan.monthlyCeilingMinor,undefined);
 assert.ok(result.projectDraft.originalEstimate);
 assert.match(result.reply,/Native pricing revised the estimate/);
 assert.equal(result.memory,"");
});
test("a proposal without its list, and a ceiling under the other name, are read as what they say (#1105)",()=>{
 const bare={...response(project),proposal:{...project,monthlyCeilingMinor:200_000_000}};
 const draft=parseTypedAdvisorResponse(JSON.stringify(bare),"project",context).projectDraft;
 assert.equal(draft.name,project.name);
 assert.equal(parseTypedAdvisorResponse(JSON.stringify({...response(project),proposal:{...project,monthlyCeilingMinor:null}}),"project",context).status,"draft");
 assert.match(parseTypedAdvisorResponse(JSON.stringify({...response(statement),proposal:statement}),"statement",context).reply,/publicstatement/);
 assert.throws(()=>parseTypedAdvisorResponse(JSON.stringify({...response(statement),status:"declined",proposal:statement}),"statement",context),/declined/);
});
test("a correction is told the most the player allowed (#1105)",async()=>{
 const seen=[];
 await assert.rejects(()=>runTypedAdvisorRequest({mode:"project",context:{...context,monthlyCeilingMinor:100},ask:async({correction})=>{seen.push(correction);return JSON.stringify(response(project));}}));
 assert.equal(seen[1].playerMaximumMonthlyCents,100);
});

test("Advisor sees the national USD limit, the player cap in both units and the actual cost to revise", async () => {
 const ctx={...context,monthlyCeilingMinor:12345};
 assert.match(typedAdvisorRequestDirective("project",ctx),/8333333\.33 USD/);
 assert.match(typedAdvisorQuestion("Plan", "project",12345),/12345 .*cents.*123\.45 USD/);
 assert.match(typedAdvisorQuestion("Plan","project",0),/0\.00 USD/);
 assert.doesNotMatch(typedAdvisorRequestDirective("letter",ctx),/monthlyCost/);
 assert.match(typedAdvisorRequestDirective("project",{game,world:{}}),/unassessed/);
 assert.match(typedAdvisorRequestDirective("project",{game,world:{projectFundingMode:"nonmonetary"}}),/monthlyCost 0/);
 const result=await runTypedAdvisorRequest({mode:"project",context:ctx,ask:async({attempt,correction})=>{
  if(attempt){
   assert.match(correction.problem,/Proposed USD 124 .*maximum USD 123\.45/);
   assert.equal(correction.playerMaximumMonthlyCents,12345);
   assert.equal(correction.playerMaximumMonthlyUSD,123.45);
   assert.match(correction.budgetGuidance,/8333333\.33 USD/);
  }
  return JSON.stringify(response({...project,effects:[],monthlyCost:attempt?123.45:124,recommendedMonthlyCeilingMinor:999999}));
 }});
 assert.equal(result.projectDraft.plan.monthlyCost,123.45);
 assert.equal(result.projectDraft.plan.monthlyCeilingMinor,12345);
 assert.equal(result.corrected,true);
});
test("an inconsistent optional cap remains invalid without player authorization",async()=>{
 const candidate=JSON.stringify(response({...project,effects:[],monthlyCost:1500,recommendedMonthlyCeilingMinor:1500}));
 await assert.rejects(runTypedAdvisorRequest({mode:"project",context,ask:async({correction})=>{
  if(correction){
   assert.match(correction.problem,/maximum USD 15\.00/);
   assert.equal(correction.playerMaximumMonthlyCents,undefined);
   assert.match(correction.budgetGuidance,/Omit recommendedMonthlyCeilingMinor/);
  }
  return candidate;
 }}),/No proposal was executed/);
});

const effectFields = (tool, list) => tool.schema.properties.proposal.items.anyOf[0].properties[list].items.properties;

test("Advisor corrects an invented sovereignty baseline using assessed paths without changing the game", async () => {
  const ctx = structuredClone(context);
  ctx.world.countryStats.France.indices = { sovereignty: 100 };
  const before = structuredClone(ctx);
  const directive = typedAdvisorRequestDirective("project", ctx);
  assert.match(directive, /indices\.sovereignty=100 \(maximum\)/);
  assert.doesNotMatch(directive, /customStats\.sovereignty/);
  const result = await runTypedAdvisorRequest({ mode: "project", context: ctx, ask: async ({ tool, correction, attempt }) => {
    for (const list of ["effects", "yields"]) {
      const paths = effectFields(tool, list).stat.enum;
      assert.doesNotMatch(effectFields(tool, list).stat.description, /indices\.sovereignty/);
      assert.match(effectFields(tool, list).stat.description, /economy\.gdpGrowth/);
      assert.ok(paths.includes("indices.sovereignty"));
      assert.ok(paths.includes("economy.gdpGrowth"));
      assert.ok(!paths.includes("customStats.sovereignty"));
    }
    if (attempt) {
      assert.match(correction.problem, /customStats\.sovereignty requires an assessed target baseline/);
      assert.match(correction.targetGuidance, /indices\.sovereignty=100 \(maximum\)/);
      assert.match(correction.targetGuidance, /economy\.gdpGrowth=2/);
    }
    const stat = attempt ? "economy.gdpGrowth" : "customStats.sovereignty";
    return { toolInput: response({ ...project, effects: [{ type: "stat", stat, change: 1 }] }) };
  } });
  assert.equal(result.corrected, true);
  assert.equal(result.projectDraft.plan.effects[0].stat, "economy.gdpGrowth");
  assert.deepEqual(ctx, before);
});

test("Project tools keep foreign targets separate from owner guidance and omit unassessed percentages", () => {
  const ctx = structuredClone(context);
  ctx.world.countryStats.France.population = { total: 0 };
  ctx.world.countryStats.Germany = { customStats: { output: 278964 }, economy: { gdp: 0 } };
  const paths = effectFields(typedAdvisorTool("project", ctx), "yields").stat.enum;
  assert.ok(paths.includes("customStats.output"));
  assert.ok(!paths.includes("population.total"));
  assert.doesNotMatch(typedAdvisorRequestDirective("project", ctx), /customStats\.output|278964/);
  assert.throws(() => parse("project", { ...project, effects: [{ type: "stat", stat: "customStats.output", change: 1 }] }, ctx), /assessed target baseline/);
  assert.ok(!effectFields(typedAdvisorTool("project", context), "effects").stat.enum.includes("customStats.output"));
});

test("Custom project stats exclude read-only aliases and stale keys, keeping independently assessed metrics", () => {
  const ctx = structuredClone(context);
  ctx.statDefinition = { version: 2, sections: [{ key: "economy", label: "Economy", stats: [
    { key: "output", label: "Output", kind: "currency", nativeMetric: "gdp" },
    { key: "industryShare", label: "Industry", kind: "percentage" },
  ] }] };
  ctx.world.countryStats.France.customStats = { output: 1e10, industryShare: 24, stale: 4 };
  const paths = effectFields(typedAdvisorTool("project", ctx), "effects").stat.enum;
  assert.ok(paths.includes("economy.gdp"));
  assert.ok(paths.includes("customStats.industryShare"));
  assert.ok(!paths.includes("customStats.output"));
  assert.ok(!paths.includes("customStats.stale"));
});

test("With no assessed figures the Advisor can still draft a project without stat effects", () => {
  const ctx = { game, world: { countryStats: { France: { economy: { gdp: 0 } } } } };
  const tool = typedAdvisorTool("project", ctx);
  for (const list of ["effects", "yields"]) {
    const row = effectFields(tool, list);
    assert.ok(!row.type.enum.includes("stat"));
    assert.ok(row.type.enum.includes("relation"));
    assert.equal(row.stat, undefined);
    assert.ok(effectFields(typedAdvisorTool("project"), list).type.enum.includes("stat"));
  }
  assert.deepEqual(typedAdvisorTool("action", ctx), typedAdvisorTool("action"));
});
