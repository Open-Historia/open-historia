import test from "node:test";
import assert from "node:assert/strict";

import { describeCountryStatsForAdvisor } from "./countryStats.js";

// The sheet from the report: the panel showed 47% food and 42% energy autonomy
// while the advisor, never shown the sheet, insisted both were over 80%.
const ROC = {
  capital: "Nanjing",
  government: "Nationalist One-Party State (Kuomintang)",
  leader: "Chiang Kai-shek",
  stability: 83,
  indices: {
    sovereignty: 80,
    foodAutonomy: 47,
    energyAutonomy: 42,
    economicIndependence: 62,
    internalSecurity: 69,
    internationalReputation: 87,
  },
  gdpBreakdown: { agriculture: 48, industry: 32, services: 20 },
  population: { total: 410_000_000 },
  economy: {
    gdp: 433_000_000_000,
    gdpPerCapita: 1057,
    gdpGrowth: 6.2,
    inflation: 12.5,
    unemployment: 7,
    publicDebt: 65.5,
    budgetBalance: -0.4,
    currency: "Chinese Yuan (Fapi)",
  },
};

test("the advisor is handed the panel's figures as authoritative", () => {
  const text = describeCountryStatsForAdvisor(ROC, { name: "Republic of China", intelligence: 48 });
  assert.match(text, /Official National Statistics — Republic of China/);
  assert.match(text, /override any instruction above to estimate/);
  assert.match(text, /Food autonomy 47%/);
  assert.match(text, /Energy autonomy 42%/);
  assert.match(text, /National stability: 83\/100/);
  assert.match(text, /Intelligence service: 48\/100/);
  assert.match(text, /Total population: 410M/);
  assert.match(text, /GDP \$433B/);
  assert.match(text, /growth \+6.2%/);
  // A legacy 1,057 reading conflicts with GDP 433B / 410M: native derived GDP per capita wins.
  assert.match(text, /GDP per capita \$1,056/);
  assert.match(text, /budget balance -0.4% of GDP/);
  assert.match(text, /domestic currency Chinese Yuan \(Fapi\)/);
  assert.match(text, /agriculture 48%, industry 32%, services 20%/);
});

test("a custom sheet is described under the scenario's own labels", () => {
  const definition = {
    custom: true,
    sections: [{
      key: "realm",
      label: "Realm",
      stats: [
        { key: "piety", label: "Piety", kind: "index", decimals: 0 },
        { key: "treasury", label: "Treasury", kind: "currency", prefix: "£", suffix: "thousand", decimals: 0 },
      ],
    }],
  };
  const text = describeCountryStatsForAdvisor(
    { stability: 60, customStats: { piety: 71, treasury: 1200 } },
    { name: "England", definition },
  );
  assert.match(text, /Realm: Piety 71\/100; Treasury £1,200 thousand/);
  assert.doesNotMatch(text, /Strategic indices/);
});

test("no sheet, no section", () => {
  assert.equal(describeCountryStatsForAdvisor(null, { name: "Nowhere" }), "");
  assert.equal(describeCountryStatsForAdvisor({}, { name: "Nowhere" }), "");
});

test("the recorded trend rides along, oldest first, for charts over time", () => {
  const history = [
    { date: "1961-08-03", stability: 80, foodAutonomy: 45, energyAutonomy: 40, gdp: 400e9, gdpGrowth: 5.8 },
    { date: "1962-02-03", stability: 83, foodAutonomy: 47, energyAutonomy: 42, gdp: 433e9, gdpGrowth: 6.2 },
  ];
  const text = describeCountryStatsForAdvisor(ROC, { name: "Republic of China", history });
  assert.match(text, /Recorded trend \(oldest first/);
  assert.match(text, /1961-08-03: stability 80, food 45%, energy 40%, GDP \$400B, growth \+5.8%\n\s+1962-02-03: stability 83, food 47%, energy 42%, GDP \$433B, growth \+6.2%/);
});

test("a single sample is not a trend", () => {
  const text = describeCountryStatsForAdvisor(ROC, { name: "Republic of China", history: [{ date: "1962-02-03", stability: 83, gdp: 433e9 }] });
  assert.doesNotMatch(text, /Recorded trend/);
});

test("authored native aliases and annual/monthly projections use dashboard reading authority",()=>{
  const definition={custom:true,sections:[{key:"economy",label:"Economy",stats:[
    {key:"popRate",label:"Population trend",kind:"percentage",nativeMetric:"annualPopulationGrowth",decimals:2},
    {key:"monthly",label:"Monthly output growth",kind:"percentage",nativeMetric:"gdpGrowthMonthly",decimals:2},
    {key:"output",label:"Output",kind:"currency",nativeMetric:"gdp",prefix:"EUR",decimals:0},
    {key:"food",label:"Food resilience",kind:"index",nativeMetric:"foodAutonomy",decimals:0},
    {key:"cash",label:"Cash reserves",kind:"currency",nativeMetric:"treasuryCash"},
    {key:"missing",label:"Unassessed field",kind:"number"},
  ]}]};
  const text=describeCountryStatsForAdvisor({...ROC,population:{...ROC.population,annualGrowthRate:0.7}},{definition,displayCurrency:"EUR"});
  assert.match(text,/Population trend 0.7%\/year/);
  assert.match(text,/Monthly output growth 0.5%\/month/);
  assert.match(text,/Output \$433,000,000,000 \(2026 USD\)/);
  assert.match(text,/Food resilience 47\/100/);
  assert.match(text,/Cash reserves \(see own-government financial context/);
  assert.match(text,/Unassessed field \(not assessed\)/);
  assert.match(text,/Player display currency \(EUR/);
  const conflicting=describeCountryStatsForAdvisor({...ROC,customStats:{food:999}},{definition});
  assert.match(conflicting,/Food resilience \(source review required/);
  assert.doesNotMatch(conflicting,/Food resilience 999/);
});

test("advisors receive calculated military power without a custom power widget, including explicit zero and unknown",()=>{
 const definition={custom:true,sections:[{label:"Realm",stats:[{key:"grain",label:"Grain",kind:"index"}]}]};
 for(const options of [{},{definition}]){
  assert.match(describeCountryStatsForAdvisor(ROC,{...options,militaryPower:1234.5}),/Military power: 1,234.5 \(equivalent thousands of ordinary soldiers\)/);
  assert.match(describeCountryStatsForAdvisor(ROC,{...options,militaryPower:0}),/Military power: 0/);
  assert.match(describeCountryStatsForAdvisor(ROC,{...options,militaryPower:null}),/Military power: not assessed; do not invent a rating/);
 }
 const bound={custom:true,sections:[{label:"Military",stats:[{key:"power",label:"Combat power",kind:"number",nativeMetric:"militaryPower",decimals:1}]}]};
 const text=describeCountryStatsForAdvisor(ROC,{definition:bound,militaryPower:1234.5});
 assert.match(text,/Combat power 1,234.5 \(equivalent thousands of ordinary soldiers\)/);
 assert.doesNotMatch(text,/Military power:/);
});
