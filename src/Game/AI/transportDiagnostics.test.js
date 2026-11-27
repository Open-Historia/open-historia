import test from "node:test";
import assert from "node:assert/strict";
import {describeTransportFailure,observeProviderTransport,normalizeTransportEvent,resolvePinnedModelEntries,structuredAnswerKind} from "./transportDiagnostics.js";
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
