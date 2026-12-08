import test from "node:test";
import assert from "node:assert/strict";
import {describeTransportFailure,observeProviderTransport,normalizeTransportEvent,resolvePinnedModelEntries,structuredAnswerKind,politicalFactReasoningOff,politicalFactRetryMode,structuredResponseObservation} from "./transportDiagnostics.js";
test("transport observations preserve response and original failure without sensitive details",async()=>{
 const rows=[];
 const response=new Response("secret",{status:200,headers:{"content-type":"text/event-stream","authorization":"secret"}});
 assert.equal(await observeProviderTransport("direct",async()=>response,e=>rows.push(e),{streamRequested:true}),response);
 assert.deepEqual(rows.map(r=>r.stage),["send","headers"]);
 assert.equal(rows[1].contentType,"sse");
 const error=new TypeError("fetch failed",{cause:Object.assign(new Error("secret endpoint"),{code:"ECONNRESET"})});
 await assert.rejects(observeProviderTransport("relay",async()=>{throw error;},e=>rows.push(e)),e=>e===error);
 assert.equal(rows.at(-1).code,"ECONNRESET");
 assert.equal(rows.at(-1).route,"relay");
 assert.equal(JSON.stringify(rows).includes("secret"),false);
 assert.deepEqual(describeTransportFailure(Object.assign(new Error("secret"),{transportCode:"ETIMEDOUT",transportStatus:502})),{code:"ETIMEDOUT",errorName:"Error",status:502});
 assert.deepEqual(normalizeTransportEvent({stage:"error",message:"Bearer secret",url:"secret"}),{stage:"error"});
});
test("pin restricts the route to one exact entry and never silently falls back",()=>{
 const a={id:"a",provider:"openai-compatible",model:"glm"},b={id:"b",provider:"openai-compatible",model:"gemma"};
 assert.deepEqual(resolvePinnedModelEntries([b,a],a),{entries:[a],preferredEntryId:"a"});
 assert.throws(()=>resolvePinnedModelEntries([b],a),/no longer configured/);
 assert.throws(()=>resolvePinnedModelEntries([{...a,model:"new"}],a),/no longer configured/);
 assert.throws(()=>resolvePinnedModelEntries([{...a,customParams:'{"model":"other"}'}],a),/changed before request/);
 assert.equal(resolvePinnedModelEntries([{...a,customParams:'{"model":"glm","temperature":0.2}'}],a).entries.length,1);
});
test("empty, reasoning, text and structured tool outputs remain distinct",()=>{
 assert.equal(structuredAnswerKind({rawText:" "}),"empty");
 assert.equal(structuredAnswerKind({rawText:"",reasoningText:"thought"}),"reasoning-only");
 assert.equal(structuredAnswerKind({rawText:"{}"}),"text");
 assert.equal(structuredAnswerKind({toolInput:{proposals:[]}}),"tool");
});

test("political fact reasoning off follows the user setting only for documented Ollama Cloud",()=>{
 const args={endpoint:"https://ollama.com/v1",taskKey:"politicalWorldGeneration"};
 assert.deepEqual(politicalFactReasoningOff({...args,enabled:false}),{reasoning_effort:"none"});
 assert.deepEqual(politicalFactReasoningOff({...args,enabled:true}),{});
 for(const endpoint of ["https://ollama.com.evil.example/v1","http://ollama.com/v1","https://other.example/v1","broken"]){
  assert.deepEqual(politicalFactReasoningOff({...args,endpoint,enabled:false}),{});
 }
 assert.deepEqual(politicalFactReasoningOff({...args,taskKey:"jumpForward",enabled:false}),{});
});
test("next budgeted fact retry changes automatic compatible mode only",()=>{
 const opts={configured:"auto",compatible:true,toolName:"submit_political_facts",preferJsonSchema:true};
 assert.equal(politicalFactRetryMode(opts),"json_schema");
 for(const override of [{compatible:false},{toolName:"other"},{preferJsonSchema:false}]){
  assert.equal(politicalFactRetryMode({...opts,...override}),"auto");
 }
 for(const configured of ["tool","json_object","text_json","json_schema"])assert.equal(politicalFactRetryMode({...opts,configured}),configured);
});
test("structured response diagnostics retain bounded metadata, never reasoning text",()=>{
 const data={choices:[{finish_reason:"stop",message:{tool_calls:[]}}]};
 const r=structuredResponseObservation({data,mode:"tool",reasoning:"private content",reasoningRequested:true,explicitReasoningControl:false,streamRequested:true});
 assert.deepEqual(r,{stage:"answer",answerChars:0,reasoningChars:15,toolArgumentChars:0,toolCallCount:0,streamRequested:true,structuredMode:"tool",answerKind:"reasoning-only",finishReason:"stop",reasoningRequested:true,explicitReasoningControl:false});
 assert.ok(!JSON.stringify(r).includes("private content"));
 assert.equal(structuredResponseObservation({data,mode:"tool"}).answerKind,"empty");
 assert.equal(structuredResponseObservation({data,mode:"tool",toolRaw:"{broken"}).answerKind,"text");
 assert.equal(structuredResponseObservation({data,mode:"tool",toolInput:{}}).answerKind,"tool");
 assert.equal(normalizeTransportEvent({stage:"answer",finishReason:"secret",reasoning:"secret",structuredMode:"secret"}).finishReason,undefined);
});
