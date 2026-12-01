import test from "node:test";
import assert from "node:assert/strict";

import { getGameplayToolForCustomStatSheet, foldJumpTool, normalizeGameplayPayload, validateGameplayPayload, validateCustomTurnStatsPatch } from "./gameplaySchemas.js";
import { applyEventImpactsToWorld } from "../../runtime/gameState.js";
import { resolveNationalStatReading } from "../../runtime/statsMetricBindings.js";

const rows = [
  { key: "timber", label: "Timber", kind: "index", minimum: 0, maximum: 100, description: "Usable timber supply." },
  { key: "silver", label: "Treasury", kind: "currency", minimum: 0, maximum: 100000, description: "Treasury in silver marks." },
  { key: "grainYield", label: "Annual grain", kind: "number", minimum: 0, description: "Annual grain yield." },
];

const findCustomStatsSchemas = (value, out = []) => {
  if (Array.isArray(value)) {
    value.forEach((entry) => findCustomStatsSchemas(entry, out));
    return out;
  }
  if (!value || typeof value !== "object") return out;
  if (value.properties?.customStats) out.push(value.properties.customStats);
  Object.values(value).forEach((entry) => findCustomStatsSchemas(entry, out));
  return out;
};

test("custom countryStatSheet tool exposes only the scenario's exact values", () => {
  const tool = getGameplayToolForCustomStatSheet("countryStatSheet", rows, { custom: true });
  // (And, beside them, the hidden backend the game's own arithmetic reads: runtime/statsBackend.js.
  // It is one object of four figures, never the standard sheet's fields.)
  assert.deepEqual(Object.keys(tool.schema.properties), ["customStats", "backend"]);
  const schema = tool.schema.properties.customStats;
  assert.deepEqual(Object.keys(schema.properties), ["timber", "silver", "grainYield"]);
  assert.deepEqual(schema.required, ["timber", "silver", "grainYield"]);
  assert.equal(schema.additionalProperties, false);
  assert.equal(tool.schema.properties.economy, undefined);
  assert.equal(tool.schema.properties.population, undefined);
  assert.equal(schema.properties.timber.type, "integer");
  assert.equal(schema.properties.silver.type, "number");
});

test("custom turn tools advertise exact customStats keys for Stats mutations", () => {
  const tool = getGameplayToolForCustomStatSheet("jumpForward", rows, { custom: true });
  const customSchemas = findCustomStatsSchemas(tool.schema);
  assert.ok(customSchemas.length > 0, "expected at least one customStats schema in jump output");
  for (const schema of customSchemas) {
    assert.deepEqual(Object.keys(schema.properties), ["timber", "silver", "grainYield"]);
    assert.equal(schema.additionalProperties, false);
  }
});

test("standard tools are unchanged when no custom sheet is active", () => {
  const standard = getGameplayToolForCustomStatSheet("countryStatSheet", rows, { custom: false });
  assert.ok(standard.schema.properties.economy);
  assert.ok(standard.schema.properties.territorialMacroComponentsText);
  assert.equal(standard.schema.properties.customStats, undefined);
});

test("custom GM transport advertises exact customStats keys inside its shallow JSON text fields", () => {
  const tool = getGameplayToolForCustomStatSheet("gameMaster", rows, { custom: true });
  const patchField = tool.schema.properties.countryStatPatchesJson;
  const eventsField = tool.schema.properties.eventsJson;

  assert.match(tool.description, /custom National Stats sheet/i);
  assert.match(patchField.description, /patch\.customStats/);
  assert.match(patchField.description, /timber, silver, grainYield/);
  assert.match(patchField.description, /Do not use population, economy, indices, stability, or gdpBreakdown/);
  assert.match(patchField.description, /"customStats":\{"timber":1\}/);
  assert.match(eventsField.description, /impacts\.polityChanges\[\]\.stats/);
  assert.match(eventsField.description, /timber, silver, grainYield/);
  // And, as the standard field does, the postures a unit may take.
  assert.match(eventsField.description, /posture \(impacts\.unitOps\) is one of: holding, massing, patrol, transit, exercise, blockade, withdrawing, assaulting\./);

  // The provider transport remains shallow; the fix teaches the string fields
  // rather than expanding the huge internal GM transaction schema again.
  assert.equal(patchField.type, "string");
  assert.equal(eventsField.type, "string");
});

test("standard GM transport remains unchanged when no custom sheet is active", () => {
  const standard = getGameplayToolForCustomStatSheet("gameMaster", rows, { custom: false });
  assert.doesNotMatch(standard.schema.properties.countryStatPatchesJson.description, /patch\.customStats/);
});


const nativeRows = [
 {key:"monthly",label:"GDP growth/month",kind:"percentage",nativeMetric:"gdpGrowthMonthly"},
 {key:"populationRate",label:"Population growth",kind:"percentage",nativeMetric:"annualPopulationGrowth"},
 {key:"prices",label:"Inflation",kind:"percentage",nativeMetric:"inflation"},
 {key:"stabilityCard",label:"Stability",kind:"index",nativeMetric:"nationalStability"},
 {key:"securityCard",label:"Security",kind:"index",nativeMetric:"internalSecurity"},
 {key:"output",label:"GDP",kind:"currency",nativeMetric:"gdp"},
 {key:"pc",label:"GDP per capita",kind:"currency",nativeMetric:"gdpPerCapita"},
 {key:"power",label:"Military power",kind:"number",nativeMetric:"militaryPower"},
 {key:"treasury",label:"Treasury",kind:"currency",nativeMetric:"treasuryCash"},
 {key:"grain",label:"Grain",kind:"index",minimum:0,maximum:100},
];
const statSchemas = (value,out=[])=>{
 if(!value||typeof value!=="object")return out;
 if(value.properties?.stats?.properties)out.push(value.properties.stats);
 Object.values(value).forEach(entry=>statSchemas(entry,out));
 return out;
};
const jump = (stats) => ({stopDate:"2026-01-11",summary:"Test",events:[{id:"rate-change",date:"2026-01-10",title:"Economic development",description:"A changed economic growth rate.",impacts:{polityChanges:[{operation:"update",code:"Aland",stats}]}}]});

test("native-bound custom jumps advertise exactly the canonical scalar owners, including monthly alias ownership",()=>{
 for(const key of ["jumpForward","autoJumpForward"]){
  const tool=foldJumpTool(getGameplayToolForCustomStatSheet(key,nativeRows,{custom:true}));
  const schemas=statSchemas(tool.schema);assert.ok(schemas.length);
  for(const {properties:p} of schemas){
   assert.deepEqual(Object.keys(p.economy.properties).sort(),["gdpGrowth","inflation"]);
   assert.deepEqual(Object.keys(p.population.properties),["annualGrowthRate"]);
   assert.deepEqual(Object.keys(p.indices.properties),["internalSecurity"]);
   assert.equal(p.economy.properties.gdpGrowth.maximum,100);
   assert.match(p.economy.properties.gdpGrowth.description,/Annual GDP growth/);
   assert.equal(p.stability.maximum,100);
   assert.deepEqual(Object.keys(p.customStats.properties),["grain"]);
   assert.deepEqual(Object.keys(p.backend.properties).sort(),["budgetBalance","gdp","population","publicDebt"]);
   assert.equal(p.gdpBreakdown,undefined);
  }
 }
 const independent=statSchemas(getGameplayToolForCustomStatSheet("jumpForward",rows,{custom:true}).schema)[0].properties;
 assert.equal(independent.economy,undefined);
 assert.equal(independent.population,undefined);
 assert.equal(independent.indices,undefined);
 assert.equal(independent.stability,undefined);
});

test("custom jump wire envelope and native validation agree; unbound, duplicate and derived readings fail closed",()=>{
 const valid={economy:{gdpGrowth:69.59,inflation:7},population:{annualGrowthRate:0.2},stability:55,indices:{internalSecurity:70},backend:{budgetBalance:0},customStats:{grain:22}};
 for(const key of ["jumpForward","autoJumpForward"]){
  const p=normalizeGameplayPayload(key,jump(valid));
  assert.equal(validateGameplayPayload(key,p,{customTurnRows:nativeRows}).valid,true);
 }
 assert.equal(validateCustomTurnStatsPatch(valid,nativeRows,"stats"),"");
 for(const bad of [
  {economy:{unemployment:5}}, {economy:{gdpPerCapita:20}}, {economy:{gdp:1e12}},
  {economy:{gdpGrowth:101}}, {population:{total:1000}}, {indices:{foodAutonomy:60}},
  {customStats:{monthly:4.5}}, {customStats:{militaryPower:25}},
  {backend:{gdp:0}}, {backend:{budgetBalance:101}}, {stability:101}, {stability:2.4},
 ]){
  assert.ok(validateCustomTurnStatsPatch(bad,nativeRows,"stats"),JSON.stringify(bad));
  assert.equal(validateGameplayPayload("jumpForward",normalizeGameplayPayload("jumpForward",jump(bad)),{customTurnRows:nativeRows}).valid,false,JSON.stringify(bad));
 }
 // Standard and independent-only custom contracts are not implicitly widened.
 assert.equal(validateGameplayPayload("jumpForward",normalizeGameplayPayload("jumpForward",jump({backend:{gdp:1e12}}))).valid,false);
 assert.ok(validateCustomTurnStatsPatch({economy:{gdpGrowth:5}},rows,"stats"));
});

test("reported monthly growth reaches canonical state, projects back to monthly and compounds from its event date",()=>{
 const before={polityOverrides:{Aland:{code:"Aland",name:"Aland"}},countryStats:{Aland:{population:{total:150000000,annualGrowthRate:-0.2},economy:{gdp:2.86e12,gdpGrowth:1.1,inflation:5.9},stability:64,indices:{internalSecurity:82},customStats:{grain:50}}}};
 const annual=100*Math.expm1(12*Math.log1p(0.045));
 const p=normalizeGameplayPayload("jumpForward",jump({economy:{gdpGrowth:annual,inflation:7},population:{annualGrowthRate:0.2},stability:60,indices:{internalSecurity:70},customStats:{grain:52},backend:{budgetBalance:0}}));
 assert.equal(validateGameplayPayload("jumpForward",p,{customTurnRows:nativeRows}).valid,true);
 const advance=events=>applyEventImpactsToWorld({world:before,events,motion:{originDate:"2026-01-08",statsToDate:"2026-01-11",round:3}}).world.countryStats.Aland;
 const after=advance(p.events), passive=advance([]);
 assert.equal(after.economy.gdpGrowth,annual);
 assert.equal(resolveNationalStatReading(nativeRows[0],after).value,4.5);
 assert.equal(after.economy.inflation,7);
 assert.equal(after.economy.budgetBalance,0);
 assert.equal(after.population.annualGrowthRate,0.2);
 assert.equal(after.stability,60);
 assert.equal(after.indices.internalSecurity,70);
 assert.equal(after.customStats.grain,52);
 assert.equal(after.customStats.monthly,undefined);
 assert.ok(after.economy.gdp>passive.economy.gdp);
 assert.equal(passive.economy.gdpGrowth,1.1);
 assert.equal(before.countryStats.Aland.economy.gdpGrowth,1.1);
});

test("stringified jump events preserve custom-native Stats authority and bounds",()=>{
 const valid={economy:{gdpGrowth:69.59,inflation:7},population:{annualGrowthRate:0.2},stability:55,indices:{internalSecurity:70},backend:{budgetBalance:0},customStats:{grain:22}};
 for(const key of ["jumpForward","autoJumpForward"]){
  for(const stats of [valid,{economy:{gdpGrowth:101}},{economy:{gdpPerCapita:20}},{customStats:{unknown:1}}]){
   const raw=jump(stats),encoded={...raw,events:JSON.stringify(raw.events)};
   const direct=normalizeGameplayPayload(key,raw),decoded=normalizeGameplayPayload(key,encoded);
   assert.deepEqual(decoded,direct);
   const options={customTurnRows:nativeRows};
   assert.equal(validateGameplayPayload(key,decoded,options).valid,stats===valid);
  }
 }
});

test("misplaced custom jump readings are rehomed without overwriting canonical readings or bypassing bounds",()=>{
 for(const key of ["jumpForward","autoJumpForward"]){
  const raw=jump({economy:{inflation:7}});
  raw.events[0].impacts.polityChanges[0].customStats={grain:22};
  const fixed=normalizeGameplayPayload(key,raw);
  assert.deepEqual(fixed.events[0].impacts.polityChanges[0].stats,{economy:{inflation:7},customStats:{grain:22}});
  assert.equal(validateGameplayPayload(key,fixed,{customTurnRows:nativeRows}).valid,true);
  assert.deepEqual(raw.events[0].impacts.polityChanges[0].customStats,{grain:22});
  for(const customStats of [{unknown:1},{grain:101},{monthly:4.5}]){
   const bad=jump({});bad.events[0].impacts.polityChanges[0].customStats=customStats;
   assert.deepEqual(normalizeGameplayPayload(key,bad),normalizeGameplayPayload(key,jump({customStats})));
   assert.equal(validateGameplayPayload(key,normalizeGameplayPayload(key,bad),{customTurnRows:nativeRows}).valid,validateGameplayPayload(key,normalizeGameplayPayload(key,jump({customStats})),{customTurnRows:nativeRows}).valid);
  }
  const conflict=jump({customStats:{grain:10}});conflict.events[0].impacts.polityChanges[0].customStats={grain:22};
  const unchanged=normalizeGameplayPayload(key,conflict);
  assert.deepEqual(unchanged.events[0].impacts.polityChanges[0],conflict.events[0].impacts.polityChanges[0]);
  assert.equal(validateGameplayPayload(key,unchanged,{customTurnRows:nativeRows}).valid,false);
 }
});

test("captured misplaced backend patch preserves fiscal value and the custom contract",()=>{
 for(const key of ["jumpForward","autoJumpForward"]){
  const raw=jump({economy:{inflation:7}});const change=raw.events[0].impacts.polityChanges[0];change.backend={budgetBalance:-3.1};
  const fixed=normalizeGameplayPayload(key,raw);
  assert.deepEqual(fixed.events[0].impacts.polityChanges[0].stats,{economy:{inflation:7},backend:{budgetBalance:-3.1}});
  assert.equal(validateGameplayPayload(key,fixed,{customTurnRows:nativeRows}).valid,true);
  assert.equal(validateGameplayPayload(key,fixed).valid,false);
  assert.deepEqual(change.backend,{budgetBalance:-3.1});
  for(const [stats,backend] of [[{backend:{budgetBalance:0}},{budgetBalance:-3.1}],[{economy:{budgetBalance:0}},{budgetBalance:-3.1}],[{population:{total:1}},{population:2}],[{},{budgetBalance:101}],[{},{unknown:1}],[{},null],[{},{}]]){
   const bad=jump(stats);bad.events[0].impacts.polityChanges[0].backend=backend;
   const unchanged=normalizeGameplayPayload(key,bad);
   assert.deepEqual(unchanged.events[0].impacts.polityChanges[0],bad.events[0].impacts.polityChanges[0]);
   assert.equal(validateGameplayPayload(key,unchanged,{customTurnRows:nativeRows}).valid,false);
  }
 }
});
