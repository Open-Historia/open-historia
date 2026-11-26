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
