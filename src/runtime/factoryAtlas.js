/*! Open Historia — opening industrial districts. AGPL-3.0-or-later. */
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { openingWorkforce } from "../../server/modernDayWorkforceData.js";
import { industrialAreas } from "../../server/modernDayIndustryData.js";

const scales = new Map();

// Estimated starting capacity, not real factory counts. GDP and industrial
// employment determine the opening scale. Further sites must be built,
// and a change of government or this quarter's GDP cannot mint new ones.
export function startingPlants(name) {
  if (scales.has(name)) return scales.get(name);
  if (!Object.hasOwn(openingFigures, name) || !Object.hasOwn(openingWorkforce, name)) return null;
  const jobs = openingWorkforce[name];
  const output = openingFigures[name].native.gdp / 1e9;
  const industry = jobs.people * jobs.industry / 1e5;
  const economy = .7 * Math.pow(output, .60) + .3 * Math.pow(industry / 9000, .56);
  const civil = Math.max(1, Math.round(.40 * economy));
  const military = Math.max(1, Math.round(.22 * economy));
  const docks = industrialAreas[name]?.regions.some(([, grade]) => grade % 2) ? Math.round(.085 * economy) : 0;
  const base = Object.freeze({ civil, military, docks, scale: civil + military + docks,
    utilisation: Math.min(1, Math.max(.08, economy / 4)) });
  scales.set(name, base);
  return base;
}


export const plantKinds = ["civil", "military", "docks"];
export const emptyPlants = () => ({ civil: 0, military: 0, docks: 0 });
export const plantCount = row => row.civil + row.military + row.docks;
export const occupiedSlots = row => plantCount(row) + (row.reserved || 0);
export const availableSlots = row => Math.max(0, row.slots - occupiedSlots(row));

// Manufacturing value added, in campaign dollars per year. Defence plants
// chiefly supply the forces. Calibrate to the country's own 2016 output
// rather than giving a small economy the productivity of a large one.
export const plantWeights = { civil: 35, military: 3, docks: 3 };
const weight = row => row.civil * plantWeights.civil + row.military * plantWeights.military +
  row.docks * plantWeights.docks;
// Opening counters stand for entire industrial districts. One new project
// cannot reproduce a district for the price of a single factory. At standard
// productivity, bound the added annual output of a civilian line by its
// construction cost. Defence output uses the same relative weights.
export const newUnitLimit = 180_000_000 / plantWeights.civil;
export const plantProduct = row => (row.district ?? 0) + weight(row) * row.unit;

const areas = new Map(), countries = new Map();
for (const [home, { regions, share }] of Object.entries(industrialAreas)) {
  const capacity = startingPlants(home);
  const factoryGdp = openingFigures[home].native.gdp * share / 10000;
  const openingUnit = factoryGdp / weight(capacity);
  const unit = Math.min(newUnitLimit, openingUnit);
  const rows = regions.map(([id, rank]) => ({
    id, home, coast: Boolean(rank % 2), grade: Math.floor(rank / 2), unit, ...emptyPlants(),
  }));
  // Seed the national stock once. Cities and ports attract construction,
  // but repeated allocations to the same site have diminishing priority.
  // Neither a later change in GDP nor capturing a capital creates plants.
  for (const kind of ["docks", "civil", "military"]) {
    for (let i = 0; i < capacity[kind]; i++) {
      let best, highest = -1;
      for (const row of rows) {
        if (kind === "docks" && !row.coast) continue;
        const score = (2 + row.grade + Number(row.coast)) / (1 + plantCount(row) + row[kind]);
        if (score > highest) {
          highest = score;
          best = row;
        }
      }
      best[kind]++;
    }
  }
  for (const row of rows) {
    row.district = weight(row) * (openingUnit - unit);
    row.slots = Math.max(plantCount(row) + 2, 3 + row.grade + Number(row.coast));
    areas.set(row.id, Object.freeze(row));
  }
  countries.set(home, Object.freeze(rows));
}

export const factoryArea = id => areas.get(id);
export const factoryAreas = home => countries.get(home) ?? [];
export const factoryAreaCount = areas.size;
export const allFactoryAreas = () => areas.values();
export const manufacturingShare = country => Object.hasOwn(industrialAreas, country)
  ? { value: industrialAreas[country].share / 10000, estimated: !!industrialAreas[country].estimated } : null;

// Additions belong to the land even after their builder changes its
// name or disappears. The old national counters are cumulative receipts,
// not a second pool of factories. Sanitize location data against them.
export function readLocations(raw, counts) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const remaining = { ...counts };
  let locations;
  for (const [id, row] of Object.entries(raw)) {
    const area = areas.get(id);
    if (!area || !row) continue;
    const found = emptyPlants();
    for (const kind of plantKinds) {
      if (!(row[kind] > 0) || !Number.isSafeInteger(row[kind]) || (kind === "docks" && !area.coast)) continue;
      const count = Math.min(row[kind], remaining[kind]);
      remaining[kind] -= count;
      found[kind] = count;
    }
    if (plantCount(found)) (locations ??= {})[id] = found;
  }
  return locations;
}

export function recordPlant(state, id, kind) {
  if (!areas.has(id)) return;
  const row = { ...emptyPlants(), ...state.locations?.[id] };
  row[kind]++;
  state.locations = { ...state.locations, [id]: row };
}
