/*! Author-facing descriptions for the canonical connectable readings. */
import { NATIONAL_NATIVE_METRICS } from "../../runtime/statIndexDefinitions.js";

// This is explanatory presentation metadata, not a second ownership registry.
const descriptions=Object.freeze({
 treasuryCash:["Liquid government cash, not GDP or the annual budget balance.","USD 2026","Private government ledger; assess the opening balance before using it.","economy"],
 gdp:["The total yearly economic output of the country.","USD 2026","National and territorial economy","economy"],
 gdpPerCapita:["Yearly economic output divided by population.","USD 2026 per person","Calculated from GDP and population","economy"],
 totalPopulation:["The number of people in the country.","People","National and territorial population","population"],
 annualPopulationGrowth:["The annual net population growth rate, including migration.","% per year","Used for elapsed population growth","population"],
 gdpGrowth:["The annual real economic growth rate.","% per year","Used for elapsed GDP growth","economy"],
 gdpGrowthMonthly:["The monthly equivalent of the annual economic growth rate.","% per month","Calculated from annual GDP growth","economy"],
 inflation:["How quickly the general price level changes.","%","Game-assessed economic reading","economy"],
 unemployment:["The share of the workforce without employment.","%","Game-assessed economic reading","economy"],
 publicDebt:["Public debt relative to the size of the economy.","% of GDP","Game fiscal reading","economy"],
 budgetBalance:["The government budget surplus or deficit relative to the economy.","% of GDP","Game fiscal reading","economy"],
 militaryReadiness:["Preparedness of existing forces for deployment.","0-100","Assessed through the existing military capability system.","national"],
 militaryPower:["Military strength, not a readiness percentage.","Equivalent thousands of ordinary soldiers","Calculated from existing military ratings and scenario settings.","national"],
 intelligenceService:["Capability of the polity\u0027s intelligence and counter-intelligence apparatus.","0-100","A first reading of a polity\u0027s intelligence service, asked the moment that service matters.","national"],
 nationalStability:["Political and social stability inside the country.","0-100","Game-assessed national index","national"],
 sovereignty:["Independence in making political and strategic decisions.","0-100","Game-assessed national index","national"],
 foodAutonomy:["Ability to meet food needs without vulnerable external supplies.","0-100","Game-assessed national index","national"],
 energyAutonomy:["Ability to meet energy needs without vulnerable external supplies.","0-100","Game-assessed national index","national"],
 economicIndependence:["Resilience against external economic pressure and dependence.","0-100","Game-assessed national index","national"],
 internalSecurity:["Domestic security and resistance to internal disruption.","0-100","Game-assessed national index","national"],
});
export const builtInStatsReadings=()=>Object.entries(NATIONAL_NATIVE_METRICS).map(([id,spec])=>{
 const detail=descriptions[id];
 if(!detail)throw new Error("Missing built-in reading description: "+id);
 return {id,kind:spec.kind,description:detail[0],unit:detail[1],behavior:detail[2],category:detail[3]};
});

// Categories describe the catalogue, never a scenario's editable section names.
export const builtInReadingCategories=()=>[...new Set(builtInStatsReadings().map(reading=>reading.category))];
export const filterBuiltInStatsReadings=({category="",search="",translate=text=>text}={})=>{
 const query=search.trim().toLocaleLowerCase();
 return builtInStatsReadings().filter(reading=>(!category||reading.category===category)
  &&[translate(nativeReadingName(reading.id)),translate(reading.description),reading.id]
   .some(text=>text.toLocaleLowerCase().includes(query)));
};

const nativeNames={gdp:"GDP",gdpPerCapita:"GDP per capita",totalPopulation:"Total population",publicDebt:"Public debt (% of GDP)",budgetBalance:"Budget balance (% of GDP)",nationalStability:"National stability",foodAutonomy:"Food autonomy",energyAutonomy:"Energy autonomy",economicIndependence:"Economic independence",internalSecurity:"Internal security",sovereignty:"Sovereignty",inflation:"Inflation",unemployment:"Unemployment"};
export const nativeReadingName=id=>NATIONAL_NATIVE_METRICS[id]?.label||nativeNames[id]||id;
