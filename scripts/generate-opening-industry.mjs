/*! Open Historia — buildable regions on the Modern Day map. AGPL-3.0-or-later. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openingFigures } from "../server/modernDayEconomyData.js";
import { openingWorkforce } from "../server/modernDayWorkforceData.js";
import { engineMapOf, worldMeasureOf } from "../server/mapDistance.js";
import { engineRegionsOf } from "../src/Game/AI/frontTurn.js";
import { frontCitiesOf } from "../src/runtime/frontCities.js";
import { waterTypeIds } from "../src/runtime/regionTypes.js";
import { seaMarksOf } from "../src/runtime/warSettings.js";
import { buildAtlas } from "../src/runtime/forces/atlas.js";
import { harboursOf } from "../src/runtime/forces/sealanes.js";
import { readyForcesCore } from "../src/runtime/forces/core/forcesCoreReady.js";

const dir = process.argv[2];
if (!dir) throw Error("Pass the directory of World Bank indicator responses.");
const read = file => JSON.parse(readFileSync(file, "utf8"));
const source = name => read(new URL("../server/seed/default/" + name, import.meta.url));
const names = { ...read(new URL("../server/country-names.json", import.meta.url)),
  CPV: "Cape Verde", CIV: "Ivory Coast", COD: "DR Congo", CZE: "Czech Republic", MKD: "Macedonia",
  STP: "São Tomé and Príncipe", SWZ: "Swaziland", TLS: "East Timor", XKX: "Kosovo" };
const series = "NV.IND.MANF.ZS";
const [meta, rows] = read(join(dir, series + ".json"));
if (meta.total !== rows.length || rows.length < 200 || rows.some(r => r.date !== "2016" || r.indicator.id !== series)) {
  throw Error("Wrong year, indicator or truncated response.");
}
const shares = new Map(rows.filter(r => Number.isFinite(r.value) && r.value > 0).map(r => [names[r.countryiso3code], r.value]));

const world = source("world.json"), geo = source("regions.geojson");
const cities = frontCitiesOf(source("cities.geojson"), world, { gameDate: "2016-01-01" });
await readyForcesCore();
const atlas = buildAtlas(engineRegionsOf(geo), { water: waterTypeIds(world.regionTypes), seaMarks: seaMarksOf(world),
  map: { cities, ...engineMapOf(worldMeasureOf(world)) } });
const harbours = harboursOf(atlas).byRegion;
const areas = new Map(), centres = new Map();
for (const city of cities) {
  const index = atlas.regionAt(city.lng, city.lat);
  if (index < 0) continue;
  const town = areas.get(index) ?? { people: 0, capital: false };
  town.people += Math.max(0, city.population || 0);
  town.capital ||= city.capital;
  areas.set(index, town);
  // One trading centre per country. Use its largest mapped city and the
  // same regional boundaries as the factory map.
  const owner = world.regionOwnershipOverrides[atlas.regions[index].id];
  const size = city.population || 0;
  if (size > (centres.get(owner)?.size ?? -1)) centres.set(owner, { size, position: [city.lng, city.lat] });
}

const lines = [], hubs = [];
let missing = 0, count = 0;
for (const country of Object.keys(openingFigures).sort()) {
  const estimate = !shares.has(country);
  if (estimate) missing++;
  // Half of industrial employment is a proxy for manufacturing alone.
  // Never treat a missing observation as zero output.
  const share = estimate ? Math.max(2, Math.min(20, openingWorkforce[country].industry / 2000)) : shares.get(country);
  const regions = [];
  for (const { properties: { id, owner } } of geo.features) {
    if (owner !== country) continue;
    const index = atlas.indexOf.get(id);
    if (!Number.isInteger(index) || world.regionOwnershipOverrides[id] !== country) throw Error("Bad title: " + id);
    const region = atlas.regions[index];
    const current = centres.get(country);
    if (!current || (current.area && current.area < region.areaKm2)) {
      centres.set(country, { area: region.areaKm2, position: region.at });
    }
    const town = areas.get(index);
    // Compact development grade. An extra bit records actual harbour access
    // from the same maritime atlas that handles orders and launches.
    const grade = Math.min(10, Math.round(1.3 * Math.log1p((town?.people ?? 0) / 80000)) + (town?.capital ? 3 : 0));
    regions.push([id, 2 * grade + Number(harbours.has(index))]);
    count++;
  }
  if (regions.length !== openingFigures[country].regions) throw Error("Wrong region count: " + country);
  regions.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const data = { share: Math.max(1, Math.round(share * 100)), ...(estimate && { estimated: true }), regions };
  const hub = centres.get(country).position.map(x => Math.round(x * 100) / 100);
  hubs.push("  " + JSON.stringify(country) + ": " + JSON.stringify(hub) + ",");
  lines.push("  " + JSON.stringify(country) + ": " + JSON.stringify(data) + ",");
}
console.log(count, "regions,", harbours.size, "coastal,", lines.length - missing, "observed shares,", missing, "estimated.");
writeFileSync(new URL("../server/modernDayIndustryData.js", import.meta.url),
  "/*! 2016 manufacturing shares adapted from World Bank WDI (CC BY 4.0) and Open Historia region grades.\n" +
  " * Generated by scripts/generate-opening-industry.mjs. See docs/opening-economy.md. */\n" +
  "export const industrialAreas = {\n" + lines.join("\n") + "\n};\n");
writeFileSync(new URL("../server/modernDayTradingCentres.js", import.meta.url),
  "/*! Open Historia — trading centres on the opening map. AGPL-3.0-or-later.\n" +
  " * Generated by scripts/generate-opening-industry.mjs. See docs/opening-resources.md. */\n" +
  "export const tradingCentres = {\n" + hubs.join("\n") + "\n};\n");
