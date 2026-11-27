import test from "node:test";
import assert from "node:assert/strict";
import {advancedHistoryDomain,advancedCompositionSnapshot,advancedCompositionComparison} from "./advancedStatisticsPresentation.js";
import {historyMetricValue} from "./statsHistoricalTracking.js";
test("constant and single native totals have a meaningful domain",()=>{
 assert.deepEqual(advancedHistoryDomain([118e9],{nonNegative:true}),{min:106.2e9,max:129.8e9});
 assert.deepEqual(advancedHistoryDomain([0],{nonNegative:true}),{min:0,max:1});
 assert.deepEqual(advancedHistoryDomain([50],{bounded01:true}),{min:0,max:100});
 assert.equal(advancedHistoryDomain([null,NaN]),null);
});
test("independent GDP does not read the native historical total",()=>{
 const stat={key:"gdp",kind:"currency"};
 assert.equal(historyMetricValue({gdp:100,customStats:{gdp:200}},"gdp",stat),200);
 assert.equal(historyMetricValue({gdp:100},"gdp",stat),null);
});
test("composition history reads exact dated native denominator without custom alias",()=>{
 const stat={key:"ethnicity",kind:"composition",composition:{mode:"dynamic",maxCategories:6,totalMetric:"totalPopulation"}};
 const value={kind:"composition",mode:"dynamic",shares:{A:6000,B:4000,Other:0}};
 const sample={date:"1912-01-01",population:100,customStats:{ethnicity:value,totalPopulation:999}};
 const observed=advancedCompositionSnapshot(stat,sample,[]);
 assert.equal(observed.status,"ready");
 assert.equal(observed.denominator.value,100);
 assert.equal(advancedCompositionSnapshot(stat,{customStats:{ethnicity:value}},[]).denominator.status,"unavailable");
 const next=advancedCompositionSnapshot(stat,{customStats:{ethnicity:{kind:"composition",mode:"dynamic",shares:{a:5000,C:5000,Other:0}}}},[]);
 const comparison=advancedCompositionComparison(stat,observed,next);
 assert.equal(comparison.find(row=>row.identity==="b").after,null);
 assert.equal(comparison.find(row=>row.identity==="c").before,null);
});
