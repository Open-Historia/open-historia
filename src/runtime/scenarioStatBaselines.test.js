import test from "node:test";
import assert from "node:assert/strict";
import {validateStartingStatBaselines,seedScenarioStatBaselines,baselineNativeRows,startingStatBaselineIssue} from "./scenarioStatBaselines.js";
import {defaultCustomStatSheetDefinition} from "./statIndexDefinitions.js";
import {normalizeCountryStatSheet} from "./countryStats.js";
import {buildCustomStatsAssessment} from "../Game/AI/customStatsAssessment.js";
const definition=defaultCustomStatSheetDefinition();
const world={ownerCodes:["Latvia","Estonia"],polityOverrides:{Latvia:{name:"Latvia"},Estonia:{name:"Estonia"},Former:{status:"dissolved"}}};
const baseline={Latvia:{customStats:{nationalStability:0},native:{totalPopulation:1800000,gdp:42000000000,budgetBalance:0,publicDebt:48}}};
test("sparse authored custom and native readings seed exactly once and preserve zero",()=>{
 const source={...world,startingStatBaselines:baseline};
 const fresh=seedScenarioStatBaselines(source,source,definition);
 assert.equal(fresh.startingStatBaselines,undefined);
 assert.equal(fresh.countryStats.Latvia.customStats.nationalStability,0);
 assert.equal(fresh.countryStats.Latvia.economy.gdpPerCapita,23333.33);
 assert.equal(fresh.countryStats.Latvia.economy.budgetBalance,0);
 assert.equal(fresh.countryStats.Estonia,undefined);
 assert.deepEqual(source.startingStatBaselines,baseline);
 assert.equal(source.countryStats,undefined);
 const plan=buildCustomStatsAssessment({previous:fresh.countryStats.Latvia,definition,decision:{reason:"incomplete-baseline"}});
 assert.ok(!plan.customKeys.includes("nationalStability"));
 assert.ok(!plan.backendKeys.includes("population"));
 assert.ok(!plan.backendKeys.includes("gdp"));
 assert.ok(!plan.backendKeys.includes("budgetBalance"));
});
test("strict baseline validation rejects invalid keys, bounds, precision, and projections",()=>{
 for(const input of [
 {Unknown:baseline.Latvia},{Former:baseline.Latvia},{Latvia:{native:{gdpPerCapita:5}}},
 {Latvia:{native:{totalPopulation:1.5}}},{Latvia:{native:{budgetBalance:101}}},
 {Latvia:{customStats:{nationalStability:-1}}},{Latvia:{customStats:{nationalStability:"0"}}},
 {Latvia:{customStats:{missing:1}}},{Latvia:{customStats:{nationalStability:1.23456789}}},
 {Latvia:{native:{treasuryCash:10}}}
 ])assert.throws(()=>validateStartingStatBaselines(input,world,definition),/Starting statistics/);
 assert.throws(()=>validateStartingStatBaselines(baseline,world,null),/custom statistics sheet/);
 assert.deepEqual(validateStartingStatBaselines({},world,null),{});
 assert.ok(!baselineNativeRows(definition).some(r=>r.id==="gdpPerCapita"||r.id==="treasuryCash"));
});
test("fixed and dynamic distributions use the existing atomic basis-point contract",()=>{
 const d={custom:true,version:2,sections:[{key:"national",label:"National",stats:[
 {key:"mix",label:"Mix",kind:"composition",composition:{categories:[{key:"a",label:"A",color:"#112233"},{key:"b",label:"B",color:"#223344"}]}},
 {key:"groups",label:"Groups",kind:"composition",composition:{mode:"dynamic",maxCategories:3}}
 ]}]};
 const readings={mix:{kind:"composition",shares:{a:10000,b:0}},groups:{kind:"composition",mode:"dynamic",shares:{Other:0,Group:10000}}};
 const source={...world,startingStatBaselines:{Latvia:{customStats:readings}}};
 const seeded=seedScenarioStatBaselines(source,source,d);
 assert.deepEqual(seeded.countryStats.Latvia.customStats,readings);
 assert.throws(()=>validateStartingStatBaselines({Latvia:{customStats:{mix:{kind:"composition",shares:{a:9999,b:0}}}}},world,d));
});
test("a cleared baseline map does not erase pre-existing campaign seed values",()=>{
 const w={...world,countryStats:{Latvia:{stability:47}}};
 assert.equal(seedScenarioStatBaselines(w,w,definition),w);
 assert.equal(startingStatBaselineIssue({Latvia:{customStats:{unknown:1}}},w,definition).includes("Unknown"),true);
});

test("opening readings survive the ordinary runtime normalizer, and cannot override territorial components",()=>{
 const source={...world,startingStatBaselines:baseline};
 const seeded=seedScenarioStatBaselines(source,source,definition);
 const normalized=normalizeCountryStatSheet(seeded.countryStats.Latvia);
 assert.equal(normalized.customStats.nationalStability,0);
 assert.equal(normalized.economy.gdp,42000000000);
 assert.equal(normalized.population.total,1800000);
 assert.equal(normalized.economy.gdpPerCapita,23333.33);
 assert.equal(normalized.economy.budgetBalance,0);
 const componentWorld={...source,countryStats:{Latvia:{territorialComponents:[{geography:"Latvia",population:1800000,gdpPerCapita:23333.33,group:"core"}]}}};
 assert.throws(()=>seedScenarioStatBaselines(componentWorld,componentWorld,definition),/Reconcile existing territorial components/);
 assert.throws(()=>validateStartingStatBaselines({Latvia:{native:null}},world,definition),/Invalid reading map/);
});


test("native opening readings are layout-independent; custom values still require a custom sheet",()=>{
 const native={Latvia:{native:{totalPopulation:1900000,gdp:42000000000,budgetBalance:0,publicDebt:48,annualPopulationGrowth:-0.4,gdpGrowth:2.5,inflation:3.4,foodAutonomy:60,nationalStability:0}}};
 const standard={...definition,custom:false};
 for(const d of [null,standard,definition,{custom:true,sections:[{key:"one",label:"One",stats:[{key:"example",label:"Example",kind:"index"}]}]}]){
  assert.deepEqual(validateStartingStatBaselines(native,world,d),native);
  const seeded=seedScenarioStatBaselines(world,{...world,startingStatBaselines:native},d);
  const s=normalizeCountryStatSheet(seeded.countryStats.Latvia);
  assert.equal(s.population.total,1900000);assert.equal(s.population.annualGrowthRate,-0.4);
  assert.equal(s.economy.gdp,42000000000);assert.equal(s.economy.budgetBalance,0);
  assert.equal(s.economy.gdpGrowth,2.5);assert.equal(s.indices.foodAutonomy,60);assert.equal(s.stability,0);
 }
 assert.throws(()=>validateStartingStatBaselines(baseline,world,standard),/Custom opening readings require/);
 assert.throws(()=>validateStartingStatBaselines({Latvia:{native:{totalPopulation:0}}},world,null),/Invalid native/);
 assert.throws(()=>validateStartingStatBaselines({Latvia:{native:{gdpPerCapita:100}}},world,null),/Unsupported or derived/);
 assert.throws(()=>validateStartingStatBaselines({Latvia:{native:{gdpGrowthMonthly:1}}},world,null),/Unsupported or derived/);
 const existing={...world,countryStats:{Latvia:{territorialComponents:[{geography:"Latvia",population:1800000,gdpPerCapita:20000,group:"core"}]}}};
 assert.throws(()=>seedScenarioStatBaselines(existing,{...existing,startingStatBaselines:native},null),/Reconcile existing territorial components/);
});
test("first standard assessment completes the native ledger without rerating existing readings",async()=>{
 const {completeNativeStatBaseline,aggregateTerritorialEconomy}=await import("./countryStats.js");
 const native={Latvia:{native:{totalPopulation:1900001,gdp:42000000000,budgetBalance:0,publicDebt:48,annualPopulationGrowth:-0.4,foodAutonomy:60,nationalStability:0}}};
 const prior=seedScenarioStatBaselines(world,{...world,startingStatBaselines:native},null).countryStats.Latvia;
 const generated={capital:"Riga",continent:"Europe",government:"Republic",leader:"Leader",stability:80,indices:{foodAutonomy:90},economy:{gdpGrowth:3,inflation:2,unemployment:5,budgetBalance:-5,publicDebt:70,currency:"EUR"},population:{annualGrowthRate:1},gdpBreakdown:{agriculture:5,industry:25,services:70},territorialScope:"mapped",territorialComponents:[{geography:"A",population:1000000,gdpPerCapita:10000,group:"core"},{geography:"B",population:300000,gdpPerCapita:15000,group:"integrated"}]};
 const next=completeNativeStatBaseline(prior,generated);
 assert.equal(next.population.total,1900001);assert.equal(aggregateTerritorialEconomy(next.territorialComponents).population,1900001);
 assert.deepEqual(next.territorialComponents.map(c=>c.geography),["A","B"]);
 assert.ok(Math.abs(next.economy.gdp-42000000000)<=9502);
 assert.equal(next.economy.budgetBalance,0);assert.equal(next.economy.publicDebt,48);assert.equal(next.population.annualGrowthRate,-0.4);
 assert.equal(next.indices.foodAutonomy,60);assert.equal(next.stability,0);
 assert.equal(next.economy.gdpGrowth,3);assert.equal(next.capital,"Riga");
 assert.equal(completeNativeStatBaseline(next,generated).population.total,1300000);
 assert.equal(completeNativeStatBaseline(null,generated).population.total,1300000);
 assert.equal(prior.territorialComponents,undefined);
 const {buildTargetDossierKernel}=await import("../Game/AI/countryStatsWorkerKernel.js");
 const dossier=buildTargetDossierKernel({bundle:{world:{polityOverrides:{Latvia:{name:"Latvia",population:1800000}},countryStats:{Latvia:prior}}},code:"Latvia"});
 assert.match(dossier,/Current canonical population: 1900001/);
 assert.doesNotMatch(dossier,/1800000/);
});


test("scenario intelligence baselines seed only the canonical espionage ledger, including zero",async()=>{
 const {normalizeWorldState}=await import("./gameState.js");
 const {intelligenceOf,isIntelligenceRated}=await import("./spycraft.js");
 const {nativeStatOwnerMetric}=await import("./statIndexDefinitions.js");
 const source={...world,startingStatBaselines:{Latvia:{native:{intelligenceService:0}},Estonia:{native:{intelligenceService:83}}}};
 const prior={...world,intelligence:{Latvia:42,Former:55},countryStats:{Latvia:{stability:70}}};
 const before=structuredClone(prior);
 for(const d of [null,definition]){
  const fresh=seedScenarioStatBaselines(prior,source,d);
  assert.deepEqual(fresh.intelligence,{Latvia:0,Estonia:83,Former:55});
  assert.equal(fresh.countryStats,prior.countryStats);
  assert.equal(fresh.countryStats.Estonia,undefined);
  assert.equal(fresh.countryStats.Latvia.intelligenceService,undefined);
  assert.deepEqual(prior,before);
  const saved=normalizeWorldState(JSON.parse(JSON.stringify(fresh)));
  assert.equal(intelligenceOf(saved,"Latvia"),0);
  assert.ok(isIntelligenceRated(saved,"Latvia"));
  assert.equal(intelligenceOf(saved,"Estonia"),83);
  assert.equal(isIntelligenceRated(saved,"Unrated"),false);
  assert.equal(saved.startingStatBaselines,undefined);
 }
 assert.equal(nativeStatOwnerMetric("intelligenceService"),null);
 assert.deepEqual(baselineNativeRows().find(r=>r.id==="intelligenceService"),{id:"intelligenceService",label:"Intelligence service",kind:"index",path:undefined,ledger:"intelligence",minimum:0,maximum:100,integer:true});
 for(const value of [-1,101,12.5,null,"70",true,NaN])assert.throws(()=>validateStartingStatBaselines({Latvia:{native:{intelligenceService:value}}},world,null),/Invalid native reading/);
 assert.throws(()=>validateStartingStatBaselines({Unknown:{native:{intelligenceService:42}}},world,null),/Unknown or inactive/);
 const blank=seedScenarioStatBaselines(prior,{...world,startingStatBaselines:{}},null);
 assert.equal(blank,prior);
});
