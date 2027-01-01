/*! Open Historia — regional output delivered to the industrial exchanges. AGPL-3.0-or-later. */
import { materialFigures } from "../../server/modernDayMaterialsData.js";
import { districtSignals } from "../../server/modernDaySupplyDistricts.js";
import { factoryAreas, factoryAreaCount, plantCount } from "./factoryAtlas.js";
import { nameKey } from "./forces/parties.js";
import { industrialControl, occupationRate } from "./industrialControl.js";
import { goodsKeys } from "./industrialGoods.js";

// Recorded activity locates a part of each national total. Only allocate
// the remainder by local industrial capacity or the damped land area.
// These weights are fixed at opening. Conquering a district, growing GDP
// or moving a capital cannot change a different district's deposits.
const natural = new Set(["fuel", "gold", "copper", "rubber"]);
const signals = ["fuel", "steel", "aluminium", "copper", "gold", "rubber"];
const scale = 1_000_000;
const atlas = new Map();
for (const [home, figures] of Object.entries(materialFigures)) {
  const regions = factoryAreas(home);
  const production = regions.map(() => []);
  const area = regions.map(r => districtSignals[r.id][0]);
  const grade = regions.map((r, i) => area[i] ? 1 + r.grade + plantCount(r) : 0);
  for (const [i, key] of goodsKeys.entries()) {
    const column = signals.indexOf(key) + 1;
    const known = regions.map(r => column && districtSignals[r.id][column] || 0);
    const rest = scale - known.reduce((a, b) => a + b, 0);
    const weights = natural.has(key) ? area : grade;
    const total = weights.reduce((a, b) => a + b, 0);
    for (let j = 0; j < regions.length; j++) {
      production[j].push(figures[i] * ((known[j] + rest * weights[j] / total) / scale));
    }
  }
  for (const [j, { id }] of regions.entries()) {
    atlas.set(id, { id, home, production: production[j] });
  }
}

export function regionalOutput(id, key) {
  return atlas.get(id)?.production[goodsKeys.indexOf(key)] ?? 0;
}

// Every number shown on the map is an estimate, including the amount
// supported by a direct mine report. Never describe a proxy as a reserve.
export function districtEvidence(id, key) {
  const column = signals.indexOf(key) + 1;
  if (column && districtSignals[id]?.[column]) {
    if (key === "rubber") return "Plantation cover";
    if (key === "fuel") return "Mines and field locations";
    if (key === "steel" || key === "aluminium") return "Metallurgical plants";
    return "Mine production reports";
  }
  return natural.has(key) ? "Land area estimate" : "Industrial district estimate";
}

function add(row, volume, share) {
  if (!row) return;
  for (let i = 0; i < goodsKeys.length; i++) row[i] += volume[i] * share;
}

// Recalculate district rights from the same world the exchanges price.
// Rights are derived views, never a second ledger kept in the save.
export function districtSupply(world, markets, details, unavailable) {
  const records = world?.regionOwnershipOverrides;
  if (!markets?.size || !records || Object.keys(records).length !== factoryAreaCount ||
      Object.keys(world.customRegions ?? {}).length) return null;
  const { holder, parts, titleOf, legal } = industrialControl(world);
  const owners = new Map(), rows = new Map();
  const divided = new Set(), reassigned = new Map();
  for (const [name, market] of markets) {
    rows.set(name, goodsKeys.map(() => 0));
    for (const home of [market.home, ...market.members]) owners.set(nameKey(home), name);
  }
  for (const name of markets.keys()) owners.set(nameKey(name), name);
  const resolve = label => owners.get(nameKey(label)) || label;
  for (const district of atlas.values()) {
    const { id, home } = district;
    if (!Object.hasOwn(records, id)) return null;
    const opening = resolve(home);
    const title = resolve(titleOf(id));
    const owner = resolve(holder(id));
    const split = parts.get(id);
    // Keep original national totals exact on unchanged borders. In most
    // campaigns only a few of the world's regions need redistribution.
    if (!details && !split && opening === title && opening === owner && id !== unavailable) continue;
    const allocations = [];
    for (const part of split || [{ name: owner, share: 1 }]) {
      const country = resolve(part.name);
      const occupied = !legal(id, country, title);
      const share = part.share;
      const used = id === unavailable || !rows.has(country) ? 0 : occupied ? share * occupationRate : share;
      allocations.push({ country, share, used, occupied });
      if (opening !== country || used !== share) {
        divided.add(home);
        reassigned.set(id, allocations);
      }
    }
    if (details) details.set(id, { id, home, title, owner, allocations });
  }
  // Sum positive contributions only. Subtracting district shares from a
  // country that lost its last site leaves phantom output from rounding.
  for (const [home, figures] of Object.entries(materialFigures)) {
    const opening = rows.get(resolve(home));
    if (!divided.has(home)) {
      add(opening, figures, 1);
      continue;
    }
    for (const { id } of factoryAreas(home)) {
      const flow = atlas.get(id).production;
      const allocations = reassigned.get(id);
      if (allocations) {
        for (const { country, used } of allocations) add(rows.get(country), flow, used);
      } else add(opening, flow, 1);
    }
  }
  return rows;
}
