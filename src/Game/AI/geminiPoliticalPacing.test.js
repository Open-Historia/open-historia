import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {createGeminiPoliticalPacer,createGeminiPoliticalPacingSettings,isGeminiPoliticalPacedTask} from "./geminiPoliticalPacing.js";
import {createMemoryStorage} from "./requestBudget.js";
import {askGeminiAnswer,geminiFunctionCallRefusals,geminiJsonAnswerRefusals} from "./geminiAnswer.js";
import {classifyProviderFailure} from "./providerErrors.js";
import {normalizeTransportEvent} from "./transportDiagnostics.js";

const fakeClock=()=>{
 let at=1000000, id=0;
 const jobs=new Map();
 const now=()=>at;
 const setTimer=(fn,delay)=>{const key=++id;jobs.set(key,{fn,at:at+delay});return key;};
 const clearTimer=key=>jobs.delete(key);
 const advance=ms=>{
   const end=at+ms;
   while(true){
     const due=[...jobs.entries()].filter(([,j])=>j.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
     if(!due)break;
     jobs.delete(due[0]);at=due[1].at;due[1].fn();
   }
   at=end;
 };
 return {now,setTimer,clearTimer,advance,timers:()=>jobs.size};
};
const microtasks=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
const harness=()=>{
 const clock=fakeClock(),pacer=createGeminiPoliticalPacer(clock);
 const open=(overrides={})=>pacer.open({apiKey:"test-secret",model:"model-a",limit:15,...overrides});
 return {clock,pacer,open};
};
const reply=(status,json)=>({status,ok:status===200,headers:{get:()=> "application/json"},json,payload:json});
const answer=value=>reply(200,{candidates:[{content:{parts:[{text:JSON.stringify(value)}]}}]});
const refused=reply(400,{error:{code:400,message:"Request contains an invalid argument."}});
const quota=(id,retryDelay="30s")=>({error:{code:429,status:"RESOURCE_EXHAUSTED",details:[{quotaId:id},{retryDelay}]}});
const tool={name:"submit_political_facts",description:"Facts",schema:{type:"object",properties:{name:{type:"string"}},required:["name"]}};

test("RPM settings are per model; zero disables proactive cap, invalid input cannot replace settings",()=>{
 const storage=createMemoryStorage(),s=createGeminiPoliticalPacingSettings({storage});
 assert.equal(s.get("a"),15);assert.equal(s.set("a",30),true);assert.equal(s.get("a"),30);
 assert.equal(s.get("b"),15);assert.equal(s.set("b",0),true);assert.equal(s.get("b"),0);
 for(const n of [-1,1.5,NaN,Infinity,10001,"15"])assert.equal(s.set("a",n),false);
 assert.equal(s.get("a"),30);
 assert.equal(isGeminiPoliticalPacedTask("politicalWorldGeneration"),true);
 assert.equal(isGeminiPoliticalPacedTask("politicalWorldVerification"),true);
 assert.equal(isGeminiPoliticalPacedTask("jumpForward"),false);
});

test("15 actual sends per rolling minute, with ten overlapping logical calls and retries",async()=>{
 const {clock,pacer,open}=harness(),sent=[],waits=[];
 const scopes=Array.from({length:10},()=>open());
 const first=scopes.map((s,i)=>s.request({},()=>{sent.push({i,at:clock.now()});return i;}));
 assert.deepEqual(await Promise.all(first),Array.from({length:10},(_,i)=>i));
 clock.advance(1000);
 const retry=scopes.map((s,i)=>s.request({onWait:r=>waits.push(r)},()=>{sent.push({i,at:clock.now()});return i;}));
 assert.equal(sent.length,15);assert.equal(pacer.status()[0].queued,5);
 assert.equal(pacer.status()[0].used,15);
 assert.ok(waits.every(r=>r.retryAt===1060000&&r.rpmUsed===15&&r.rpmLimit===15));
 assert.ok(!JSON.stringify(pacer.status()).includes("test-secret"));
 clock.advance(58999);assert.equal(sent.length,15);
 clock.advance(1);assert.equal(sent.length,20);
 await Promise.all(retry);
 assert.deepEqual(sent.slice(15).map(r=>r.i),[5,6,7,8,9]);
 for(const {at} of sent)assert.ok(sent.filter(r=>r.at>at-60000&&r.at<=at).length<=15);
 scopes.forEach(s=>s.close());assert.equal(clock.timers(),0);
});

test("network failure and refusal both consume slots; per-key/model buckets stay independent",async()=>{
 const {clock,open}=harness(),a=open({limit:2}),b=open({apiKey:"other",limit:2}),c=open({model:"model-b",limit:2});
 await assert.rejects(a.request({},()=>{throw new TypeError("fetch failed");}),/fetch failed/);
 assert.equal((await a.request({},()=>refused)).status,400);
 let sent=false;const pending=a.request({},()=>{sent=true;return 200;});
 assert.equal(sent,false);
 assert.equal(await b.request({},()=>200),200);
 assert.equal(await c.request({},()=>200),200);
 clock.advance(60000);assert.equal(await pending,200);
 [a,b,c].forEach(s=>s.close());
});

test("429 RetryInfo creates a shared cooldown and subsequent sends automatically continue",async()=>{
 const {clock,pacer,open}=harness(),a=open(),b=open(),sent=[];
 const failure=classifyProviderFailure({status:429,payload:quota("GenerateRequestsPerMinutePerProjectPerModel-FreeTier","25s")});
 assert.equal(failure.kind,"rateLimited");assert.equal(failure.waitMs,25000);
 a.cooldown(failure.waitMs);
 const one=a.request({},()=>sent.push(clock.now())),two=b.request({},()=>sent.push(clock.now()));
 assert.equal(pacer.status()[0].queued,2);
 clock.advance(24000);assert.equal(sent.length,0);
 b.cooldown(5000);clock.advance(4999);assert.equal(sent.length,0);
 clock.advance(1);await Promise.all([one,two]);assert.deepEqual(sent,[1029000,1029000]);
 a.close();b.close();
});

test("spent quota stops the active cohort, not a local daily ledger; accepted in-flight answers drain",async()=>{
 const {open,pacer}=harness(),a=open({limit:1}),b=open({limit:1});
 let resolveAnswer;
 const dispatched=a.request({},()=>new Promise(resolve=>{resolveAnswer=resolve;}));
 const queued=b.request({},()=>{assert.fail("terminal quota must prevent send");});
 const failure=classifyProviderFailure({status:429,payload:quota("GenerateRequestsPerDayPerProjectPerModel-FreeTier")});
 assert.equal(failure.kind,"spent");
 a.stop(failure,"provider exhausted allowance");
 await assert.rejects(queued,e=>e.providerFailure?.kind==="spent");
 resolveAnswer("accepted");assert.equal(await dispatched,"accepted");
 a.close();b.close();assert.deepEqual(pacer.status(),[]);
 const fresh=open({limit:0});assert.equal(await fresh.request({},()=>200),200);fresh.close();
});

test("cancellation, durable send guard and deadline prevent queued sends without consuming capacity",async()=>{
 const {clock,open,pacer}=harness(),a=open({limit:1}),b=open({limit:1});
 await a.request({},()=>200);
 const abort=new AbortController();
 const cancelled=b.request({signal:abort.signal},()=>assert.fail("cancelled send"));
 abort.abort(new DOMException("cancelled","AbortError"));
 await assert.rejects(cancelled,e=>e.name==="AbortError");
 await assert.rejects(b.request({deadline:clock.now()+5000},()=>assert.fail("deadline send")),e=>e.providerFailure?.kind==="rateLimited");
 let allowed=true;
 const stopped=b.request({beforeSend:()=>{if(!allowed)throw Object.assign(new Error("wave stopped"),{code:"POLITICAL_WORLD_V2_WAVE_STOP"});}},()=>assert.fail("stopped wave send"));
 allowed=false;
 const sibling=b.request({},()=>200);
 clock.advance(60000);
 await assert.rejects(stopped,e=>e.code==="POLITICAL_WORLD_V2_WAVE_STOP");
 assert.equal(await sibling,200);
 const closing=b.request({},()=>assert.fail("closed scope sent"));
 b.close();await assert.rejects(closing,/scope is closed/);
 a.close();assert.deepEqual(pacer.status(),[]);assert.equal(clock.timers(),0);
});

test("unlimited setting still respects provider cooldown, and a later lower cap sees prior requests",async()=>{
 const {clock,open,pacer}=harness(),a=open({limit:0});
 for(let i=0;i<3;i++)await a.request({},()=>200);
 a.close();const b=open({limit:2});
 const pending=b.request({},()=>200);assert.equal(pacer.status()[0].used,3);
 clock.advance(60000);assert.equal(await pending,200);b.close();
});

test("real Gemini answer adapter counts refused function form and actual 429 retry through the same gate",async()=>{
 geminiFunctionCallRefusals.clear();geminiJsonAnswerRefusals.clear();
 const {clock,open,pacer}=harness(),scope=open({limit:2});
 const responses=[refused,reply(429,quota("GenerateRequestsPerMinutePerProjectPerModel-FreeTier","5s")),answer({name:"accepted"})];
 const actual=[],observed=[];
 const io={
   fetch:(url,init)=>scope.request({},()=>{actual.push({at:clock.now(),body:JSON.parse(init.body)});return responses.shift();}),
   url:()=>"https://example.invalid",
   retryOrFail:async(res,attempt)=>{
     const f=classifyProviderFailure({status:res.status,payload:res.payload});
     assert.equal(f.kind,"rateLimited");assert.equal(attempt,1);scope.cooldown(f.waitMs);
   },
   sleep:async()=>{},readErrorPayload:async r=>r.payload,readJsonAnswer:async r=>r.json,
   refusedRequestError:(message,failure)=>Object.assign(new Error(message),{providerFailure:failure}),
   retriesSpentError:()=>new Error("exhausted"),failIfClosedEarly:()=>{},keepProseClosedEarly:()=>{},
   canRetryBeforeDeadline:()=>true,waitingCannotFix:f=>["unusable","spent"].includes(f.kind),retryableStatuses:new Set([429,503]),overloadedRetryDelay:0,
 };
 const promise=askGeminiAnswer(io,{model:"pacing-adapter-test",systemPrompt:"facts",history:[],tool,retries:3,onRequest:s=>observed.push(s)});
 await microtasks();assert.deepEqual(observed,[400,429]);assert.equal(actual.length,2);
 assert.equal(pacer.status()[0].queued,1);
 clock.advance(59999);assert.equal(actual.length,2);
 clock.advance(1);const result=await promise;assert.deepEqual(result.toolInput,{name:"accepted"});
 assert.deepEqual(observed,[400,429,200]);assert.equal(actual.length,3);
 assert.ok(actual[0].body.tools);assert.equal(actual[1].body.generationConfig.responseMimeType,"application/json");
 assert.equal(actual[2].body.generationConfig.responseMimeType,"application/json");
 scope.close();geminiFunctionCallRefusals.clear();
});

test("Gemini quota-wait diagnostic survives normalization and adapter uses actual-send boundary",()=>{
 assert.deepEqual(normalizeTransportEvent({stage:"quota-wait",retryAt:123,rpmLimit:15,rpmUsed:15,apiKey:"secret"}),{stage:"quota-wait",retryAt:123,rpmLimit:15,rpmUsed:15});
 assert.deepEqual(normalizeTransportEvent({stage:"send",sentAt:123,apiKey:"secret"}),{stage:"send",sentAt:123});
 const source=readFileSync(new URL("./main.jsx",import.meta.url),"utf8");
 const gemini=source.slice(source.indexOf("async function callGemini("),source.indexOf("// Extra output tokens allowed"));
 assert.match(gemini,/pacing\.request\(\{signal,deadline,beforeSend:politicalWorldBeforeProviderRequest/);
 assert.match(gemini,/onSend: pacing \? undefined : onSend/);
 assert.match(gemini,/pacing\?\.cooldown\(failure\.waitMs\)/);
 assert.match(gemini,/pacing\.stop\(error\.providerFailure,error\.message\)/);
 assert.match(gemini,/finally \{ pacing\?\.close\(\); \}/);
});
