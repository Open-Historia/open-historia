import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import defaultPrompts from "./defaultPrompts.json" with {type:"json"};
import {buildGuidanceDefaults,composePrompt,guidanceCharLimit,guidanceSegmentsFor,promptCharCount} from "./promptGuidance.js";
import {patchPromptGuidance,promptPackFromImport} from "./promptAuthoring.js";
import {planPromptWriting,validatePromptWriting,generatePromptWriting,sameWritingPlan,WRITING_INPUT_BYTES,WRITING_BASE_OUTPUT_CHARS,WRITING_OUTPUT_CHARS,WRITING_MAX_TOKENS,SCENARIO_PROMPT_WRITING_TASK,applyPromptWriting} from "./scenarioPromptWriting.js";
import {withDifficultyPriority} from "../../runtime/difficulty.js";
import {documentOutline} from "../../runtime/documentOutline.js";

const defaults=buildGuidanceDefaults(defaultPrompts);
const section={key:"jumpForward",type:"task"};
const segmentId="role",englishDefault=defaults.tasks.jumpForward[segmentId];
const fixture=()=>({name:"1912",gameDate:"1912-01-01",country:"France",language:"English",description:"Historical scenario",startingTimelineText:"Established history.",simulationRules:"Respect canon.",projectFundingMode:"gdp-proxy",features:{worldDirection:{eventPace:103,priorityRules:"Prioritize diplomacy",scriptedEvents:[{title:"NOT_SENT"}]}},prompts:{promptModel:2,guidance:{advisor:{role:"Other adviser"},tasks:{jumpForward:{quality:"Another passage"},autoJumpForward:{role:"Other task"}}}},secret:"NOT_SENT"});
const make=(over={})=>planPromptWriting({form:fixture(),scenarioId:"scenario-a",sectionKey:section.key,segmentId,englishDefault,current:"Simulate ${PLAYER_POLITY} carefully.",mode:"improve",...over});
const good={proposal:"Simulate ${PLAYER_POLITY} with care.",notes:["Clearer wording."]};
test("plan uses native passage limits, bounded authored context and no whole game or technical pack",()=>{
 const form=fixture(),before=JSON.stringify(form),plan=make({form}),input=JSON.parse(plan.input);
 assert.equal(plan.limit,Math.min(WRITING_OUTPUT_CHARS,guidanceCharLimit(englishDefault)));
 assert.equal(plan.bytes,new TextEncoder().encode(plan.input).length);
 assert.ok(plan.bytes<WRITING_INPUT_BYTES);
 assert.equal(input.scenario.features.worldDirection.eventPace,103);
 assert.deepEqual(input.target.placeholders,["${PLAYER_POLITY}"]);
 assert.deepEqual(input.scenario.relatedAuthoredPassages.map(s=>s.authored),["Another passage"]);
 assert.doesNotMatch(plan.input,/NOT_SENT|Other adviser|Other task|scenario-a/);
 assert.equal(JSON.stringify(form),before);
 assert.throws(()=>make({sectionKey:"gameMaster",segmentId:"role"}),/editable passage/);
 assert.throws(()=>make({segmentId:"unknown"}),/editable passage/);
 assert.throws(()=>make({mode:"draft",intent:""}),/Describe/);
 assert.throws(()=>make({intent:"x".repeat(2001)}),/too long/);
 assert.throws(()=>make({current:"\u{1F60E}".repeat(WRITING_INPUT_BYTES)}),/too large/);
 const large=fixture();large.startingTimelineText="a".repeat(5000);
 assert.match(JSON.parse(make({form:large}).input).scenario.historicalContext,/Excerpt/);
});
test("proposal validation rejects extra operations, malformed notes, missing placeholders and limits",()=>{
 const plan=make();
 assert.deepEqual(validatePromptWriting(good,plan),good);
 for(const bad of [{...good,worldPatch:{}},{...good,proposal:null},{...good,notes:[4]},{...good,notes:Array(7).fill("a")},{...good,notes:[""]},[good]])assert.throws(()=>validatePromptWriting(bad,plan),/valid writing proposal/);
 assert.throws(()=>validatePromptWriting({...good,proposal:"No placeholder"},plan),/placeholders/);
 assert.throws(()=>validatePromptWriting({...good,proposal:"${PLAYER_POLITY} ${NEW_TOKEN}"},plan),/placeholders/);
 assert.throws(()=>validatePromptWriting({...good,proposal:"${PLAYER_POLITY} "+"a".repeat(plan.limit)},plan),/character limit|output limit/);
 assert.throws(()=>validatePromptWriting({...good,proposal:" ".repeat(WRITING_OUTPUT_CHARS)+good.proposal},plan),/output limit/);
 const concise=make({mode:"condense"});
 assert.equal(concise.limit,Math.min(plan.limit,promptCharCount(plan.current)));
 assert.throws(()=>validatePromptWriting({...good,proposal:"${PLAYER_POLITY} "+"a".repeat(concise.limit)},concise),/character limit/);
 const form=fixture();form.prompts.bypassLengthLimit=true;
 assert.equal(make({form}).limit,WRITING_BASE_OUTPUT_CHARS);
});
test("review is notes-only, freeform scenario-wide rules remain independently authored",()=>{
 const review=make({mode:"review"});
 assert.deepEqual(validatePromptWriting({proposal:"",notes:["Ambiguous objective."]},review),{proposal:"",notes:["Ambiguous objective."]});
 assert.throws(()=>validatePromptWriting(good,review),/review notes only/);
 assert.throws(()=>validatePromptWriting({proposal:"",notes:[]},review),/review notes only/);
 const rules=make({sectionKey:"simulationRules",segmentId:"rules",englishDefault:"",current:"",mode:"draft",intent:"Respect scenario canon."});
 assert.equal(rules.limit,WRITING_BASE_OUTPUT_CHARS);
 assert.deepEqual(validatePromptWriting({proposal:"Respect scenario canon.",notes:[]},rules),{proposal:"Respect scenario canon.",notes:[]});
 assert.equal(JSON.parse(rules.input).scenario.simulationRules,"");
});
test("the selected proposal is stale if its scenario, passage, brief, mode or supplied context changes",()=>{
 const plan=make();
 assert.equal(sameWritingPlan(plan,make()),true);
 for(const other of [make({scenarioId:"other"}),make({current:"Changed"}),make({intent:"Changed"}),make({mode:"review"}),make({form:{...fixture(),simulationRules:"Changed"}})])assert.equal(sameWritingPlan(plan,other),false);
 assert.equal(sameWritingPlan(plan,null),false);
});
test("one explicit provider invocation, correct route, no gameplay difficulty, strict output and abort",async()=>{
 const plan=make(),controller=new AbortController();let calls=0;
 const result=await generatePromptWriting(plan,{signal:controller.signal,call:async(system,history,opts)=>{
  calls++;assert.match(system,/not a game simulator/);assert.equal(history[0].parts[0].text,plan.input);
  assert.equal(opts.taskKey,SCENARIO_PROMPT_WRITING_TASK);assert.equal(opts.signal,controller.signal);assert.equal(opts.maxTokens,plan.maxTokens);
  assert.equal(opts.tool.name,"submit_prompt_writing");assert.equal(opts.languageMode,"none");
  assert.equal(withDifficultyPriority({systemPrompt:system,taskKey:opts.taskKey,difficulty:"impossible"}).systemPrompt,system);
  return {toolInput:good};
 }});
 assert.deepEqual(result,good);assert.equal(calls,1);
 for(const rawText of [JSON.stringify(good),"\x60\x60\x60json\n"+JSON.stringify(good)+"\n\x60\x60\x60",JSON.stringify({name:"submit_prompt_writing",arguments:JSON.stringify(good)})])assert.deepEqual(await generatePromptWriting(plan,{call:async()=>({rawText})}),good);
 for(const rawText of ["A partial answer",JSON.stringify({name:"wrong",input:good}),JSON.stringify({name:"submit_prompt_writing",input:good,worldPatch:{}})])await assert.rejects(generatePromptWriting(plan,{call:async()=>({rawText})}),/valid writing proposal/);
 await assert.rejects(generatePromptWriting(plan,{call:async(_s,_h,o)=>{o.__debugSink.stoppedAtOutputLimit=true;return {toolInput:good};}}),/cut short/);
 controller.abort();await assert.rejects(generatePromptWriting(plan,{signal:controller.signal,call:()=>assert.fail("aborted before call")}),{name:"AbortError"});
 const late=new AbortController();await assert.rejects(generatePromptWriting(plan,{signal:late.signal,call:async()=>{late.abort();return {toolInput:good};}}),{name:"AbortError"});
});
test("shared guidance edit and transfer helpers preserve other passages, bypass and technical defaults",()=>{
 const pack=fixture().prompts,before=structuredClone(pack),next=patchPromptGuidance(pack,section,segmentId,good.proposal);
 assert.deepEqual(pack,before);
 assert.equal(next.guidance.tasks.jumpForward.role,good.proposal);
 assert.deepEqual(next.guidance.advisor,pack.guidance.advisor);
 assert.deepEqual(next.guidance.tasks.autoJumpForward,pack.guidance.tasks.autoJumpForward);
 assert.equal(next.guidance.tasks.jumpForward.quality,"Another passage");
 assert.equal(composePrompt("jumpForward",defaultPrompts.tasks.jumpForward,{role:good.proposal}),defaultPrompts.tasks.jumpForward.replace(englishDefault,good.proposal));
 assert.deepEqual(patchPromptGuidance(next,section,null,null).guidance.tasks.jumpForward,{});
 assert.equal(patchPromptGuidance({...next,bypassLengthLimit:true},section,segmentId,null).bypassLengthLimit,true);
 assert.throws(()=>patchPromptGuidance(pack,{key:"gameMaster",type:"task"},"role","bad"),/Unknown/);
 assert.throws(()=>patchPromptGuidance(pack,section,"unknown","bad"),/Unknown/);
 for(const value of [pack,{prompts:pack},{data:{prompts:pack}}])assert.equal(promptPackFromImport(value),pack);
 for(const value of [null,[],{}])assert.throws(()=>promptPackFromImport(value));
});
test("the advanced and legacy editors share the same edit contract, with explicit proposal application",()=>{
 const read=name=>fs.readFileSync(new URL(name,import.meta.url),"utf8");
 const ui=read("../GameUI/DesignerRulesAIWorkspace.jsx"),legacy=read("../GameUI/libraryBar.jsx"),config=read("./providerConfig.js");
 assert.match(legacy,/patchPromptGuidance\(current.prompts, section, segmentId, value\)/);
 assert.match(ui,/patchPromptGuidance\(pack,section,segment.id,value\)/);
 assert.match(ui,/editablePromptPack\(promptPackFromImport/);
 assert.match(ui,/materializePromptPack\(pack\)/);
 assert.match(ui,/onApply\(applyPromptWriting\(proposal.plan,value,validated.proposal\)\)/);
 assert.match(ui,/onApply=\{value=>update\(value,\{discrete:true\}\)\}/);
 assert.match(read("../GameUI/AdvancedScenarioDesigner.jsx"),/const coalesce=!discrete&&typeof next==="string"/);
 assert.match(ui,/sameWritingPlan\(proposal.plan,plan\)/);
 assert.match(ui,/controller.current\?\.abort\(\)/);
 assert.doesNotMatch(ui,/saveScenario\(|writeJson\(|localStorage|onSave\(/);
 assert.match(config,/key: "scenarioPromptWriting"/);
 assert.ok(guidanceSegmentsFor("jumpForward").length);
});

const rulesPlan=(current,over={})=>make({sectionKey:"simulationRules",segmentId:"rules",englishDefault:"",current,mode:"condense",...over});
test("long freeform documents get a proportional budget instead of mandatory 8000-character compression",async()=>{
 for(const size of [18089,22000,35000]){
  const source="x".repeat(size),plan=rulesPlan(source);
  assert.equal(plan.limit,size);
  assert.ok(plan.maxTokens>4096&&plan.maxTokens<=WRITING_MAX_TOKENS);
  assert.equal(JSON.parse(plan.input).target.current,source);
  const proposal="x".repeat(size-1000);
  assert.equal((await generatePromptWriting(plan,{call:async(_s,_h,o)=>{assert.equal(o.maxTokens,plan.maxTokens);return {toolInput:{proposal,notes:[]}};}})).proposal,proposal);
  assert.throws(()=>validatePromptWriting({proposal:source+"x",notes:[]},plan),/character limit/);
 }
 assert.throws(()=>rulesPlan("x".repeat(WRITING_OUTPUT_CHARS+1)),/Choose a smaller section/);
 const improved=rulesPlan("x".repeat(22000),{mode:"improve"});
 assert.equal(improved.limit,27500);
 assert.equal(make().limit,guidanceCharLimit(englishDefault));
});
test("scope uses the selected body only and preserves original heading, neighbouring text and raw offsets",()=>{
 const source="Preamble.\r\n--- Military rules ---\r\n\r\nKeep troops ready.\r\n\r\n--- Rostra rules ---\r\n\r\nKeep posts short.\r\n";
 const scope=documentOutline(source)[0],plan=rulesPlan(source,{scope,mode:"improve"});
 assert.equal(plan.current,"Keep troops ready.");
 const target=JSON.parse(plan.input).target;
 assert.equal(target.label,"Military rules");assert.equal(target.scope,"section body");
 assert.equal(applyPromptWriting(plan,source,"Keep forces prepared."),source.replace("Keep troops ready.","Keep forces prepared."));
 assert.throws(()=>applyPromptWriting(plan,source+"Later edit","Replace"),/section changed/);
 assert.equal(sameWritingPlan(plan,rulesPlan(source+"Later edit",{scope,mode:"improve"})),false);
 assert.throws(()=>make({scope}),/section changed/);
 assert.throws(()=>rulesPlan(source,{scope:{...scope,header:"Different"}}),/section changed/);
 const large="x".repeat(60000)+"\n--- Rostra rules ---\nPost concise news.\n";
 const targetHeading=documentOutline(large)[0],scoped=rulesPlan(large,{scope:targetHeading});
 assert.equal(scoped.current,"Post concise news.");
 assert.ok(scoped.bytes<10000);
 assert.equal(applyPromptWriting(scoped,large,"Post news."),large.replace("Post concise news.","Post news."));
});

test("refinement sends unchanged original, working preview and new guidance, with native limits and stale guards intact",async()=>{
 const original="x".repeat(22000),working="y".repeat(16000);
 const initial=rulesPlan(original),refined=rulesPlan(original,{priorProposal:working,followup:"Make it 20% longer"});
 const payload=JSON.parse(refined.input);
 assert.equal(payload.mode,"refine");
 assert.equal(payload.initialMode,"condense");
 assert.equal(payload.target.current,original);
 assert.equal(payload.workingProposal,working);
 assert.equal(payload.refinementGuidance,"Make it 20% longer");
 assert.ok(refined.limit>=19200);
 const result=await generatePromptWriting(refined,{call:async(_s,h,o)=>{
  assert.deepEqual(JSON.parse(h[0].parts[0].text),payload);assert.equal(o.maxTokens,refined.maxTokens);
  return {toolInput:{proposal:"z".repeat(19200),notes:[]}};
 }});
 assert.equal(applyPromptWriting(initial,original,result.proposal),result.proposal);
 assert.throws(()=>applyPromptWriting(initial,original+"changed",result.proposal),/section changed/);
 assert.equal(make({priorProposal:good.proposal,followup:"Longer"}).limit,guidanceCharLimit(englishDefault));
 assert.throws(()=>make({priorProposal:good.proposal,followup:""}),/refinement guidance/);
 assert.throws(()=>validatePromptWriting({proposal:"Missing token",notes:[]},make({priorProposal:good.proposal,followup:"Revise"})),/placeholders/);
});
