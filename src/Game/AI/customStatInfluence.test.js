import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeStatSheetDefinition } from "../../runtime/statIndexDefinitions.js";
import { buildCustomStatInfluenceContext } from "./customStatInfluence.js";
const definition=normalizeStatSheetDefinition({sections:[{key:"wildlife",label:"Wildlife",stats:[
 {key:"growth",label:"Lynx growth",kind:"percentage",minimum:-100,maximum:100,simulationInfluence:"Rapid growth increases wolf paranoia"},
 {key:"trust",label:"Trust",kind:"index",simulationInfluence:"Low trust increases friction"},
 {key:"species",label:"Species",kind:"composition",composition:{categories:[{key:"lynx",label:"Lynx",color:"#60a5fa"},{key:"wolves",label:"Wolves",color:"#f97316"}]},simulationInfluence:"Competition"},
 {key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp",simulationInfluence:"Dormant"},
 {key:"unrelated",label:"Unrelated",kind:"number"},
]}]});
const world={polityOverrides:{Lynx:{code:"Lynx",name:"Lynx realm",aliases:["Lynx"]},Wolves:{code:"Wolves",name:"Wolf realm"},Other:{code:"Other",name:"Other"}},countryStats:{
 Lynx:{customStats:{growth:0,trust:null,species:{kind:"composition",shares:{lynx:2500,wolves:7500}},gdp:999,unrelated:567}},
 Wolves:{customStats:{growth:-2.5,trust:42}},
 Other:{customStats:{growth:99}}
}};
test("qualitative context uses opening scoped readings, preserves zero and never borrows native or unknown values",()=>{
 const before=structuredClone(world);
 const block=buildCustomStatInfluenceContext({definition,world,actors:["Lynx realm","Lynx","Wolves"],date:"2026-01-01"});
 assert.match(block,/Rapid growth increases wolf paranoia/);
 assert.match(block,/"Lynx": growth=0;/);
 assert.match(block,/"Wolves": growth=-2.5; trust=42/);
 assert.match(block,/"Lynx",25/);
 assert.doesNotMatch(block,/Dormant|gdp=999|unrelated=567|growth=99|trust=null/);
 assert.equal(block.split('"Lynx":').length,2);
 assert.match(block,/2026-01-01/);
 assert.match(block,/not new measurements, automatic modifiers/);
 assert.match(block,/permission to act for a human polity/);
 assert.deepEqual(world,before);
});
test("old definitions have no added context, and absent values stay unknown",()=>{
 const empty=normalizeStatSheetDefinition({sections:[{key:"e",label:"E",stats:[{key:"x",label:"X",kind:"index"}]}]});
 assert.equal(buildCustomStatInfluenceContext({definition:empty,world,actors:["Lynx"]}),"");
 const block=buildCustomStatInfluenceContext({definition,world:{...world,countryStats:{}},actors:["Lynx"]});
 assert.match(block,/No recorded applicable readings/);
 assert.doesNotMatch(block,/growth=0/);
});
test("complete value cells stay bounded and omitted readings are disclosed",()=>{
 const stats=Array.from({length:20},(_,i)=>({key:"stat"+i,label:"Stat "+i,kind:"number",simulationInfluence:"Effect"}));
 const def=normalizeStatSheetDefinition({sections:[{key:"e",label:"E",stats}]});
 const powers=Array.from({length:24},(_,i)=>"Power "+i);
 const many={polityOverrides:Object.fromEntries(powers.map(code=>[code,{code,name:code}])),countryStats:Object.fromEntries(powers.map(code=>[code,{customStats:Object.fromEntries(stats.map(r=>[r.key,123456789.123]))}]))};
 const block=buildCustomStatInfluenceContext({definition:def,world:many,actors:powers});
 assert.match(block,/omitted by the context budget/);
 const valueLines=block.split("\n").filter(line=>line.startsWith('"Power '));
 assert.ok(valueLines.join("\n").length<=6024);
 assert.ok(valueLines.every(line=>line.endsWith("123456789.123")));
});
test("time skip and breadth use shared qualitative context; assessment stays separate",()=>{
 const gameplay=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
 assert.match(gameplay,/statInfluenceContext = buildCustomStatInfluenceContext\(\{[\s\S]*?actors: collectWorldInitiativePoliticalActors\(worldInitiative.analysis/);
 assert.match(gameplay,/userMessage: \[lastTurnReceipt, gmChangeNarration, politicalDecisionContext, statInfluenceContext,/);
 assert.match(gameplay,/actors: \[playerPolity, \.\.\.actorNames\]/);
 assert.match(gameplay,/\.\.\.\(statInfluenceContext \? \["", statInfluenceContext\] : \[\]\)/);
 assert.equal((gameplay.match(/buildCustomStatInfluenceContext\(\{/g)||[]).length,2);
});
