import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { compactStatSheet, statsRefreshRequest, statsRefreshPatch } from "./statsRefresh.js";
import { conflictBackendsRequest } from "./conflictBackends.js";
import { statsBackendInstruction, statsBackendTurnRule } from "../../runtime/statsBackend.js";
import { STATS_BACKEND_SCHEMA } from "./gameplaySchemas.js";
const fiscal=/annual government revenue minus expenditure/i;
test("missing refresh readings stay absent rather than becoming a fabricated zero",()=>{
 const result=compactStatSheet({stability:null,indices:{missing:null,known:0,empty:""},population:{total:null},economy:{gdp:null,budgetBalance:0,publicDebt:"",inflation:false},gdpBreakdown:{agriculture:null,industry:0}},[{key:"missing"},{key:"known"},{key:"empty"}]);
 assert.deepEqual(JSON.parse(JSON.stringify(result)),{indices:{known:0},population:{},economy:{budgetBalance:0},gdpBreakdown:{industry:0}});
});
test("all backend estimation surfaces define fiscal flow separately from liquid cash",()=>{
 const sheet={population:{total:100},economy:{gdp:100000,budgetBalance:-2,publicDebt:40}};
 for(const prompt of [statsBackendInstruction(),statsBackendTurnRule({Test:sheet}),conflictBackendsRequest({countries:[{name:"Test"}]}).systemPrompt,statsRefreshRequest({countries:[{name:"Test"}]}).systemPrompt,statsRefreshRequest({sheet:{keys:[],description:"native"} ,countries:[{name:"Test"}]}).systemPrompt]){
  assert.match(prompt,fiscal);
  assert.match(prompt,/not (?:a |the )?(?:Treasury |government )?cash (?:balance|stock)/i);
  assert.doesNotMatch(prompt,/treasury's balance|treasury owes/i);
 }
 assert.match(STATS_BACKEND_SCHEMA.properties.budgetBalance.description,fiscal);
 assert.match(STATS_BACKEND_SCHEMA.properties.publicDebt.description,/outstanding government debt/i);
});
test("standard and custom assessment plus turn/GM prompts inherit live doctrine even for frozen templates",()=>{
 const source=fs.readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
 assert.match(source,/STAT_INDEX_CONTEXT_TASKS.has\(taskKey\)[\s\S]{0,180}statsDoctrineForTask\(taskKey\)/);
});
test("conflict baseline prompt cannot invite an arbitrary accounting unit",()=>{
 const {userMessage,systemPrompt}=conflictBackendsRequest({countries:[{name:"Test"}]});
 assert.doesNotMatch(userMessage,/choose one unit for gdp/i);
 assert.match(userMessage,/constant 2026 USD/);
 assert.match(systemPrompt,/constant 2026 USD/);
});

test("refresh rejects boolean and blank response fields rather than booking zero",()=>{
 assert.equal(statsRefreshPatch({stability:false,indices:{known:" "},economy:{budgetBalance:false,publicDebt:"  ",inflation:[]}},[{key:"known"}]),null);
 assert.deepEqual(statsRefreshPatch({stability:0,economy:{budgetBalance:0}}),{stability:0,economy:{budgetBalance:0}});
});
