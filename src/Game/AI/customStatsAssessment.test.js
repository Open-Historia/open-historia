/*! Open Historia - custom Stats assessment authority. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { getGameplayToolForCustomStatSheet } from "./gameplaySchemas.js";
import { normalizeStatSheetDefinition, flattenStatSheetRows } from "../../runtime/statIndexDefinitions.js";
import { readStatsBackend } from "../../runtime/statsBackend.js";

const definition = normalizeStatSheetDefinition({version:2,sections:[{key:"national",label:"National",stats:[
  {key:"cohesion",label:"Cohesion",kind:"index"},
  {key:"grain",label:"Grain",kind:"number"},
  {key:"output",label:"Output",kind:"currency",nativeMetric:"gdp"},
]}]});
const toolFor = assessment => getGameplayToolForCustomStatSheet("countryStatSheet", flattenStatSheetRows(definition), {custom:true, assessment});

test("G5A: backend-only repair does not request or authorize a whole custom sheet or a new population", () => {
  const tool=toolFor({customKeys:[],requiredCustomKeys:[],backendKeys:["gdp"],requiredBackendKeys:["gdp"]});
  assert.deepEqual(Object.keys(tool.schema.properties),["backend"]);
  assert.deepEqual(Object.keys(tool.schema.properties.backend.properties),["gdp"]);
  assert.deepEqual(tool.schema.properties.backend.required,["gdp"]);
  assert.equal(tool.schema.properties.backend.properties.gdp.minimum,1);
  assert.equal(tool.schema.properties.backend.properties.gdp.maximum,1e18);
  assert.deepEqual(tool.schema.required,["backend"]);
});
test("G5A: reassessment is a patch, not a forced full-sheet reroll", () => {
  const tool=toolFor({customKeys:["cohesion","grain"],requiredCustomKeys:[],backendKeys:["population","gdp","budgetBalance","publicDebt"],requiredBackendKeys:[]});
  assert.deepEqual(Object.keys(tool.schema.properties.customStats.properties),["cohesion","grain"]);
  assert.deepEqual(tool.schema.properties.customStats.required ?? [],[]);
  assert.deepEqual(tool.schema.properties.backend.required ?? [],[]);
  assert.deepEqual(tool.schema.required ?? [],[]);
});
test("G5A: initial nonmonetary assessment need not invent a dollar economy", () => {
  const tool=toolFor({customKeys:["grain"],requiredCustomKeys:["grain"],backendKeys:["population"],requiredBackendKeys:["population"]});
  assert.deepEqual(tool.schema.properties.backend.required,["population"]);
  assert.deepEqual(Object.keys(tool.schema.properties.backend.properties),["population"]);
  assert.deepEqual(tool.schema.properties.customStats.required,["grain"]);
});
test("G5A: malformed backend values never become authoritative fiscal zero or a population of one", () => {
  assert.equal(readStatsBackend({population:true,gdp:[]}),null);
  assert.deepEqual(readStatsBackend({population:1000,gdp:"2000000",budgetBalance:false,publicDebt:[]}),{population:1000,gdp:2000000});
  assert.deepEqual(readStatsBackend({budgetBalance:0,publicDebt:0},{partial:true}),{budgetBalance:0,publicDebt:0});
});

import { buildCustomStatsAssessment, describeCustomStatsAssessment, readCustomStatsAssessment } from "./customStatsAssessment.js";
import { statsRefreshRequest, readStatsRefreshUpdates } from "./statsRefresh.js";
import { mergeCountryStatPatch } from "../../runtime/countryStats.js";
import { statsBackendFieldsOf, missingConflictBackendPatch, statsBackendOf } from "../../runtime/statsBackend.js";
import { readFileSync } from "node:fs";

const assess = (previous, reason = "legacy-baseline", fundingMode = "gdp-proxy", def = definition) =>
  buildCustomStatsAssessment({ previous, definition: def, decision: {reason}, fundingMode });
const known = () => mergeCountryStatPatch(null,{
  population:{total:80_000_000},economy:{gdp:580_000_000_000,budgetBalance:0,publicDebt:40},
  customStats:{cohesion:0,grain:50},
});
const accept = (payload, plan, def = definition, options = {}) => {
  const result=readCustomStatsAssessment(payload,plan,def,options);
  assert.equal(result.error,"");return result.patch;
};
test("G5A: fresh monetary assessment scopes required baseline and optional fiscal ratios, not read-only aliases",()=>{
  const plan=assess(null,"incomplete-baseline");
  assert.deepEqual(plan.requiredCustomKeys,["cohesion","grain"]);
  assert.deepEqual(plan.requiredBackendKeys,["population","gdp"]);
  assert.deepEqual(plan.backendKeys,["population","gdp","budgetBalance","publicDebt"]);
  const payload={customStats:{cohesion:0,grain:100},backend:{population:80_000_000,gdp:580_000_000_000}};
  const patch=accept(payload,plan);
  const sheet=mergeCountryStatPatch(null,patch);
  assert.equal(sheet.customStats.cohesion,0);
  assert.equal(sheet.economy.gdp,580_000_000_000);
  assert.equal(Object.hasOwn(sheet.economy,"publicDebt"),false);
  assert.equal(Object.hasOwn(sheet.economy,"budgetBalance"),false);
  assert.match(readCustomStatsAssessment({...payload,customStats:{...payload.customStats,output:4}},plan,definition).error,/unauthorized/);
  assert.match(readCustomStatsAssessment({customStats:{grain:100},backend:payload.backend},plan,definition).error,/missing required.*cohesion/);
  assert.match(readCustomStatsAssessment({customStats:payload.customStats,backend:{population:80_000_000}},plan,definition).error,/missing required.*gdp/);
  assert.match(readCustomStatsAssessment(payload,plan,definition,{authoritativePopulation:5_000_000}).error,/scenario-authored population/);
});
test("G5A: population-only monetary backend repair rejects shorthand GDP and cannot overwrite authored headcount, zero fiscal balance or custom values",()=>{
  const prior=mergeCountryStatPatch(null,{population:{total:80_000_000},economy:{budgetBalance:0,publicDebt:40},customStats:{cohesion:0,grain:50}});
  const copy=structuredClone(prior);
  const plan=assess(prior);
  assert.deepEqual(plan.requiredBackendKeys,["gdp"]);
  assert.deepEqual(plan.backendKeys,["gdp"]);
  assert.deepEqual(plan.customKeys,[]);
  assert.match(readCustomStatsAssessment({backend:{gdp:4}},plan,definition).error,/implausibly small/);
  assert.match(readCustomStatsAssessment({backend:{gdp:580_000_000_000,population:4}},plan,definition).error,/unauthorized/);
  assert.match(readCustomStatsAssessment({backend:{gdp:580_000_000_000,budgetBalance:-1}},plan,definition).error,/unauthorized/);
  assert.match(readCustomStatsAssessment({backend:{gdp:580_000_000_000},customStats:{cohesion:20}},plan,definition).error,/not authorized/);
  const patch=accept({backend:{gdp:580_000_000_000}},plan);
  assert.deepEqual(patch,{economy:{gdp:580_000_000_000}});
  const after=mergeCountryStatPatch(prior,patch);
  assert.deepEqual(statsBackendOf(after),{population:80_000_000,gdp:580_000_000_000,budgetBalance:0,publicDebt:40});
  assert.deepEqual(after.customStats,prior.customStats);
  assert.deepEqual(prior,copy);
});
test("G5A: a partially authored independent sheet gets only its missing values, never a full reroll",()=>{
  const prior=known();delete prior.customStats.grain;
  const plan=assess(prior,"incomplete-baseline");
  assert.deepEqual(plan.customKeys,["grain"]);
  assert.deepEqual(plan.backendKeys,[]);
  assert.deepEqual(accept({customStats:{grain:0}},plan),{customStats:{grain:0}});
  assert.match(readCustomStatsAssessment({customStats:{grain:80,cohesion:40}},plan,definition).error,/unauthorized/);
  assert.match(readCustomStatsAssessment({customStats:{grain:80},backend:{}},plan,definition).error,/not authorized/);
});
test("G5A: independent GDP and fiscal source presence survives population-only repair",()=>{
  const prior={economy:{gdp:580_000_000_000,budgetBalance:0,publicDebt:40},customStats:{cohesion:0,grain:50}};
  assert.equal(statsBackendOf(prior),null);
  assert.deepEqual(statsBackendFieldsOf(prior),{gdp:580_000_000_000,budgetBalance:0,publicDebt:40});
  const plan=assess(prior);
  assert.deepEqual(plan.backendKeys,["population"]);
  assert.deepEqual(accept({backend:{population:80_000_000}},plan),{population:{total:80_000_000}});
  assert.deepEqual(missingConflictBackendPatch(prior,{population:80_000_000,gdp:4,budgetBalance:-4,publicDebt:60}),{population:{total:80_000_000}});
});
test("G5A: nonmonetary project funding does not fabricate GDP, while explicit native GDP bindings preserve creator intent",()=>{
  const def=normalizeStatSheetDefinition({version:2,sections:[{key:"national",label:"National",stats:[{key:"grain",label:"Grain",kind:"number"}]}]});
  const plan=assess(null,"incomplete-baseline","nonmonetary",def);
  assert.deepEqual(plan.backendKeys,["population"]);
  assert.deepEqual(plan.requiredBackendKeys,["population"]);
  assert.deepEqual(accept({customStats:{grain:20},backend:{population:500}},plan,def),{customStats:{grain:20},population:{total:500}});
  assert.match(readCustomStatsAssessment({customStats:{grain:20},backend:{population:500,gdp:50}},plan,def).error,/unauthorized/);
  assert.deepEqual(assess(null,"incomplete-baseline","nonmonetary").requiredBackendKeys,["population","gdp"]);
});
test("G5A: changed-evidence reassessment allows partial patch and no-change acknowledgement but rejects malformed or out-of-range values",()=>{
  const prior=known(), plan=assess(prior,"changed-canonical-evidence");
  assert.deepEqual(plan.requiredBackendKeys,[]);
  assert.deepEqual(plan.requiredCustomKeys,[]);
  assert.deepEqual(accept({},plan),{});
  assert.deepEqual(accept({backend:{gdp:600_000_000_000}},plan),{economy:{gdp:600_000_000_000}});
  assert.deepEqual(accept({customStats:{cohesion:70}},plan),{customStats:{cohesion:70}});
  assert.deepEqual(accept({backend:{...statsBackendOf(prior)},customStats:{...prior.customStats}},plan),{});
  for(const malformed of [null,[],true,{backend:{population:true}},{backend:{publicDebt:[]}}, {backend:{budgetBalance:-101}},{backend:{gdp:0}},{customStats:{cohesion:101}},{customStats:{cohesion:null}},{economy:{gdp:10}}, {statsSchemaVersion:1}]){
    assert.ok(readCustomStatsAssessment(malformed,plan,definition).error,JSON.stringify(malformed));
  }
  const unchanged=assess(prior,"unchanged-canonical-evidence");
  assert.equal(unchanged.needsStats,false);
  assert.deepEqual(accept({intelligenceService:{intelligence:70}},unchanged,definition,{allowIntelligence:true}),{});
  assert.match(readCustomStatsAssessment({customStats:{cohesion:20}},unchanged,definition,{allowIntelligence:true}).error,/not authorized/);
});
test("G5A: authorized custom-only patch retains native mapped ledger, fractional carries and held progression",()=>{
  const prior=mergeCountryStatPatch(null,{
    territorialComponents:[{geography:"Germany",group:"core",population:83_000_000,gdpPerCapita:60000}],
    economy:{gdpGrowth:2,budgetBalance:0,publicDebt:40},population:{annualGrowthRate:1.5},
    customStats:{cohesion:70,grain:20},
  },{continuity:{assessedDate:"2026-01-01",assessedRound:1,lastProgressedDate:"2026-01-08",populationRemainder:0.4,gdpRemainder:0.7,progressionBlocked:true}});
  assert.equal(prior.continuity.populationRemainder,undefined,"opening a new ledger resets its old carry");
  prior.continuity.populationRemainder=0.4;prior.continuity.gdpRemainder=0.7;prior.continuity.progressionBlocked=true;
  const plan=assess(prior,"changed-canonical-evidence");
  const patch=accept({customStats:{cohesion:72},backend:{population:83_000_000,gdp:4_980_000_000_000}},plan);
  assert.deepEqual(patch,{customStats:{cohesion:72}});
  const after=mergeCountryStatPatch(prior,patch,{continuity:{assessedDate:"2026-01-09",assessedRound:2}});
  assert.deepEqual(after.territorialComponents,prior.territorialComponents);
  assert.equal(after.continuity.populationRemainder,0.4);
  assert.equal(after.continuity.gdpRemainder,0.7);
  assert.equal(after.continuity.progressionBlocked,true);
  assert.equal(after.continuity.lastProgressedDate,"2026-01-08");
  assert.equal(after.customStats.cohesion,72);
});
test("G5A: background request has per-country permission boundaries and no full-sheet GDP example",()=>{
  const prior=known(), repair={...prior,economy:{budgetBalance:0,publicDebt:40}};
  const request=statsRefreshRequest({date:"2026-07-01",sheet:{keys:["cohesion","grain"],description:"Creator definition"},
    countries:[{name:"France",values:repair.customStats,backend:statsBackendFieldsOf(repair),assessment:assess(repair)},
    {name:"Germany",values:prior.customStats,backend:statsBackendOf(prior),assessment:assess(prior,"changed-canonical-evidence")}]});
  const [first,second]=request.userMessage.split("=== Germany ===");
  assert.match(first,/Independent custom fields allowed: none\. Required missing: none\./);
  assert.match(first,/Hidden backend fields allowed: gdp\. Required missing: gdp\./);
  assert.match(second,/Independent custom fields allowed: cohesion, grain/);
  assert.match(request.systemPrompt,/empty country update if no figure changed/);
  assert.doesNotMatch(request.systemPrompt,/"gdp":30000000000/);
  const parsed=readStatsRefreshUpdates({updates:[{country:"France",backend:{gdp:4}},{country:"Germany",customStats:{cohesion:72}}]},request.asked);
  const one={...parsed[0].update};delete one.country;
  const two={...parsed[1].update};delete two.country;
  assert.match(readCustomStatsAssessment(one,assess(repair),definition).error,/implausibly small/);
  assert.deepEqual(accept(two,assess(prior,"changed-canonical-evidence")),{customStats:{cohesion:72}});
  assert.match(describeCustomStatsAssessment(assess(repair)),/omitted values remain unchanged/);
});
test("G5A: production request parsing and both persistence paths honor the same scoped authority",()=>{
  const source=readFileSync(new URL("./gameplay.js",import.meta.url),"utf8");
  const worker=readFileSync(new URL("./countryStatsWorker.js",import.meta.url),"utf8");
  assert.equal((source.match(/assessment: variables\?\.statsCustomAssessment/g)||[]).length,2);
  assert.match(source,/const scopedAssessment = scopedStandard \|\| Boolean\(statContract\.customAssessment\)/);
  assert.match(source,/else if \(scopedAssessment\) \{[\s\S]*?prepareScopedCountryAssessment\(parsed, scopedWireOptions\)[\s\S]*?parsed = prepared\.payload;[\s\S]*?else parsed = normalizeGameplayPayload\(taskKey, parsed\)/);
  assert.match(source,/return readCustomStatsAssessment\(parsed, customAssessment, statSheetDefinition, customAssessmentOptions\)\.error/);
  assert.match(source,/const write = scoped \? assessmentPatch : sheet/);
  assert.match(source,/persistCountryStatsBackground\(\{ code, sheet: write, replaceComponents: !scoped, expectedPrevious/);
  assert.match(source,/applyCountryStatPatchToWorld\(world, code, write,/);
  assert.match(worker,/replaceComponents: payload\.replaceComponents !== false/);
  assert.match(worker,/payload\.expectedPrevious !== undefined[\s\S]*?return \{ staleAssessment: true \}/);
  assert.match(source,/if \(expectedPrevious !== undefined[\s\S]*?No stale figures were written/);
});

test("G5L: ordinary custom assessment cannot replace an elapsed-clock stock; explicit audit and missing baseline still can",()=>{
 const def=normalizeStatSheetDefinition({sections:[{key:"economy",label:"Economy",stats:[{key:"stock",label:"Stock",kind:"number",minimum:0,compoundGrowth:{rateKey:"rate",period:"month"}},{key:"rate",label:"Rate",kind:"percentage",minimum:-20,maximum:20}]}]});
 const growthRules=[{targetKey:"stock",rateKey:"rate",period:"month"}];
 const previous=mergeCountryStatPatch(null,{population:{total:1000000},economy:{gdp:5000000000},customStats:{stock:100,rate:2}});
 const plan=buildCustomStatsAssessment({previous,definition:def,decision:{reason:"changed-canonical-evidence"},growthRules});
 assert.deepEqual(plan.customKeys,["rate"]);
 assert.match(readCustomStatsAssessment({customStats:{stock:102}},plan,def).error,/unauthorized/);
 assert.equal(readCustomStatsAssessment({customStats:{rate:3}},plan,def).error,"");
 const audit=buildCustomStatsAssessment({previous,definition:def,decision:{reason:"authorized-hard-audit"},growthRules});
 assert.ok(audit.customKeys.includes("stock"));
 const missing=buildCustomStatsAssessment({previous:{...previous,customStats:{rate:2}},definition:def,decision:{reason:"incomplete-baseline"},growthRules});
 assert.deepEqual(missing.requiredCustomKeys,["stock"]);
});


test("G5L: scenario edits cannot widen an active campaign's driver authorization",()=>{
 const def=normalizeStatSheetDefinition({sections:[{key:"economy",label:"Economy",stats:[{key:"stock",label:"Stock",kind:"number"},{key:"rate",label:"Rate",kind:"percentage",minimum:-99,maximum:100}]}]});
 const previous=mergeCountryStatPatch(null,{population:{total:1000000},economy:{gdp:5000000000},customStats:{stock:100,rate:2}});
 const plan=buildCustomStatsAssessment({previous,definition:def,decision:{reason:"changed-canonical-evidence"},growthRules:[{targetKey:"stock",rateKey:"rate",rateMinimum:-10,rateMaximum:10}]});
 assert.match(readCustomStatsAssessment({customStats:{rate:11}},plan,def).error,/frozen campaign growth range/);
 assert.equal(readCustomStatsAssessment({customStats:{rate:10}},plan,def).error,"");
});

test("G5M monthly and annual cards share exactly one annual assessment authority",()=>{
 const definition=normalizeStatSheetDefinition({sections:[{key:"economy",label:"Economy",stats:[{key:"monthly",label:"Monthly GDP",kind:"percentage",nativeMetric:"gdpGrowthMonthly"},{key:"annual",label:"Annual GDP",kind:"percentage",nativeMetric:"gdpGrowth"}]}]});
 const previous=mergeCountryStatPatch(null,{population:{total:1000000},economy:{gdp:5000000000,gdpGrowth:2}});
 const plan=buildCustomStatsAssessment({previous,definition,decision:{reason:"changed-canonical-evidence"}});
 assert.deepEqual(plan.nativeReadingKeys,["gdpGrowth"]);
 assert.deepEqual(plan.previousNativeReadings,{gdpGrowth:2});
 assert.deepEqual(plan.customKeys,[]);
 const tool=getGameplayToolForCustomStatSheet("countryStatSheet",flattenStatSheetRows(definition),{custom:true,assessment:plan});
 assert.deepEqual(Object.keys(tool.schema.properties.nativeReadings.properties),["gdpGrowth"]);
 assert.equal(tool.schema.properties.customStats,undefined);
 assert.match(readCustomStatsAssessment({nativeReadings:{gdpGrowthMonthly:.4}},plan,definition).error,/unauthorized/);
 assert.deepEqual(readCustomStatsAssessment({nativeReadings:{gdpGrowth:4}},plan,definition).patch,{economy:{gdpGrowth:4}});
 const blocked=buildCustomStatsAssessment({previous:{...previous,customStats:{monthly:.4}},definition,decision:{reason:"changed-canonical-evidence"}});
 assert.deepEqual(blocked.nativeReadingKeys,[]);
 const only=normalizeStatSheetDefinition({sections:[{key:"economy",label:"Economy",stats:[{key:"monthly",label:"Monthly GDP",kind:"percentage",nativeMetric:"gdpGrowthMonthly"}]}]});
 const missing=buildCustomStatsAssessment({previous:null,definition:only,fundingMode:"nonmonetary"});
 assert.deepEqual(missing.requiredBackendKeys,["population","gdp"]);
 assert.deepEqual(missing.nativeReadingKeys,["gdpGrowth"]);
 assert.deepEqual(missing.optionalAttemptKeys,["gdpGrowth"]);
});

import { prepareScopedCountryAssessment } from "./gameplaySchemas.js";
test("STATS8-007 a redundant exact single-country envelope is lossless; an invalid independent rating is not a stat write",()=>{
  const stats={customStats:{cohesion:0,grain:100},backend:{population:80_000_000,gdp:580_000_000_000}};
  const wrapped={countryStatSheet:{Aland:{...stats,intelligenceService:40}}};
  const before=structuredClone(wrapped),opts={targets:["Aland"],allowIntelligence:true};
  const prepared=prepareScopedCountryAssessment(wrapped,opts);
  assert.deepEqual(prepared,{payload:stats,unwrapped:true,intelligenceOmitted:true});
  assert.deepEqual(wrapped,before);
  const plan=assess(null,"incomplete-baseline");
  assert.equal(readCustomStatsAssessment(prepared.payload,plan,definition,{allowIntelligence:true}).error,"");
  for(const bad of [{countryStatSheet:{Other:stats}},{countryStatSheet:{Aland:stats,Other:stats}},{...wrapped,backend:stats.backend},{countryStatSheet:{Aland:[stats]}}]){
    assert.equal(prepareScopedCountryAssessment(bad,opts).payload,bad);
    assert.ok(readCustomStatsAssessment(bad,plan,definition,{allowIntelligence:true}).error);
  }
  const rating={intelligence:40,rationale:"A professional service of limited reach."};
  assert.deepEqual(prepareScopedCountryAssessment({countryStatSheet:{Aland:{...stats,intelligenceService:rating}}},opts).payload,{...stats,intelligenceService:rating});
  assert.equal(prepareScopedCountryAssessment(wrapped,{targets:["Aland"]}).payload.intelligenceService,40);
  assert.ok(readCustomStatsAssessment(prepareScopedCountryAssessment(wrapped,{targets:["Aland"]}).payload,plan,definition).error);
  const partial={countryStatSheet:{Aland:{customStats:{cohesion:0},backend:stats.backend,intelligenceService:40}}};
  assert.match(readCustomStatsAssessment(prepareScopedCountryAssessment(partial,opts).payload,plan,definition,{allowIntelligence:true}).error,/missing required.*grain/);
});

test("STATS9-003A exact captured Ukraine wire shapes preserve readings and validate every citation",()=>{
  const priorValues={nationalStability:45,intelligenceService:42,sovereignty:65,foodAutonomy:85,energyAutonomy:30,economicIndependence:35,internalSecurity:55,internationalReputation:50,totalPopulation:49000000,gdp:90000000000,gdpPerCapita:1836,inflation:18.5,unemployment:12,publicDebt:50,budgetBalance:-4,agricultureShare:12,industryShare:35,servicesShare:53};
  const def=normalizeStatSheetDefinition({version:2,sections:[{key:"national",label:"National",stats:Object.keys(priorValues).map(key=>({key,label:key,kind:"number"}))}]});
  const prior=mergeCountryStatPatch(null,{customStats:priorValues,population:{total:49000000},economy:{gdp:90000000000,budgetBalance:-4,publicDebt:50}});
  const plan=assess(prior,"changed-canonical-evidence","gdp-proxy",def);
  const changes={nationalStability:43,economicIndependence:37,internationalReputation:52,industryShare:36,servicesShare:52};
  const metricEvidence=["customStats.nationalStability: [1, 5, 7]","customStats.economicIndependence: [3, 4, 8, 9]","customStats.internationalReputation: [3, 4, 8, 9]","customStats.industryShare: [8, 9]","customStats.servicesShare: [8, 9]"];
  const ids=["event-ai-r0002-20000102-001","event-ai-r0002-20000103-002","event-ai-r0002-20000105-003","event-ai-r0002-20000111-009","event-ai-r0002-20000115-013","event-ai-r0003-20000116-001","event-ai-r0003-20000118-002","event-ai-r0003-20000120-003","event-ai-r0003-20000121-004"];
  const evidence=ids.map(id=>({id}));
  const opts={targets:["Ukraine"],customAssessment:plan};
  for(const raw of [{countryStatSheet:{customStats:changes},metricEvidence},{customStats:changes,metricEvidence}]){
    const original=structuredClone(raw);
    const prepared=prepareScopedCountryAssessment(raw,opts);
    const accepted=readCustomStatsAssessment(prepared.payload,plan,def,{evidence});
    assert.equal(accepted.error,"");
    assert.deepEqual(accepted.patch,{customStats:changes});
    assert.deepEqual(accepted.metricEvidence.map(({metric,events})=>[metric,events]),[
      ["customStats.nationalStability",[1,5,7]],["customStats.economicIndependence",[3,4,8,9]],
      ["customStats.internationalReputation",[3,4,8,9]],["customStats.industryShare",[8,9]],["customStats.servicesShare",[8,9]],
    ]);
    assert.deepEqual(raw,original);
  }
  for(const invalid of ["customStats.nationalStability: [99]","customStats.nationalStability: [1, 1]","customStats.other: [1]","customStats.nationalStability: [1] extra"]){
    const prepared=prepareScopedCountryAssessment({customStats:changes,metricEvidence:[invalid]},opts);
    assert.match(readCustomStatsAssessment(prepared.payload,plan,def,{evidence}).error,/Invalid metricEvidence/);
  }
  const bad={countryStatSheet:{customStats:changes,metricEvidence:[]},metricEvidence};
  assert.ok(readCustomStatsAssessment(prepareScopedCountryAssessment(bad,opts).payload,plan,def,{evidence}).error);
});

test("STATS9-003B only an unambiguous flat authorized custom sheet is routed; native missing fields remain required",()=>{
  const def=normalizeStatSheetDefinition({version:2,sections:[{key:"national",label:"National",stats:[
    {key:"cohesion",label:"Cohesion",kind:"index"},{key:"gdp",label:"GDP",kind:"number"},{key:"publicDebt",label:"Debt",kind:"number"},
  ]}]});
  const prev=mergeCountryStatPatch(null,{population:{total:80000000},economy:{gdp:580000000000,publicDebt:40},customStats:{cohesion:45,gdp:580000000000,publicDebt:40}});
  const plan=assess(prev,"changed-canonical-evidence","gdp-proxy",def);
  const opts={targets:["Bulgaria"],customAssessment:plan};
  const raw={cohesion:46,gdp:600000000000,publicDebt:41};
  const parsed=prepareScopedCountryAssessment(raw,opts).payload;
  assert.deepEqual(parsed,{customStats:raw});
  const accepted=readCustomStatsAssessment(parsed,plan,def);
  assert.equal(accepted.error,"");
  assert.deepEqual(accepted.patch,{customStats:raw});
  for(const bad of [{gdp:1},{cohesion:46,gdp:1},{...raw,unexpected:1},{...raw,customStats:{cohesion:47}}]){
    assert.equal(prepareScopedCountryAssessment(bad,opts).payload,bad);
    assert.ok(readCustomStatsAssessment(bad,plan,def).error);
  }
  const fresh=assess(null,"incomplete-baseline","gdp-proxy",def);
  const freshOpts={targets:["Bulgaria"],customAssessment:fresh};
  assert.match(readCustomStatsAssessment(prepareScopedCountryAssessment(raw,freshOpts).payload,fresh,def).error,/backend missing required/);
  const complete={...raw,backend:{population:80000000,gdp:580000000000}};
  assert.equal(readCustomStatsAssessment(prepareScopedCountryAssessment(complete,freshOpts).payload,fresh,def).error,"");
});
