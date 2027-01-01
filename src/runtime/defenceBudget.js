/*! Open Historia — Modern Day defence accounts. AGPL-3.0-or-later. */
import { arsenalCost } from "./nuclearArsenal.js";
import { deterrentOf, RESERVE_MARKS } from "./nuclearPolicy.js";
import { countryWeight } from "./countryWeight.js";
import { lossReader, serviceRollOf } from "./forces/service.js";
import { formationRecord } from "./forces/state.js";
import { standingSizeOf } from "./forces/muster.js";
import { MILITARY_GDP_SHARE, forcesFunding, middleFundingPerHead } from "./militaryFunding.js";
import { militaryLookup } from "./militaryStats.js";
import { tradeMarkets } from "./modernDayTrade.js";
import { LIVE_WAR_STATUSES } from "./warRecord.js";
import { countriesAtWar } from "./warWeariness.js";
import { FULL_STRENGTH, MEN_PER_FORMATION } from "./forces/constants.js";
import { buildOwnerAliasMap, createOwnerResolver, ownerIdentityKey } from "./ownerNames.js";

const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const list = rows => Array.isArray(rows) ? rows : [];
const factor = funding => clamp(Number.isFinite(funding) ? funding : 100, 50, 200) / 100;
const baseline = MILITARY_GDP_SHARE * 100;
const cost = {
  land: { infantry: 1, garrison: .6, artillery: 1.4, armor: 2.2 },
  navy: { escort: 1.5, capital: 3, carrier: 5, submarine: 2.5, transport: .85, minelayer: .85 },
  air: { fighter: 1.55, bomber: 2.25, strike: 1.65, patrol: 1.1, transport: 1.3, scout: .85 },
};

// Relative upkeep per formation, fleet or wing, not historical currency
// amounts. A high-performance type needs more maintenance even in reserve.
function equipment(type) {
  if (!type) return 1;
  const weapons = list(type.weapons).reduce((sum, w) => sum + (Number(w?.power) || 0), 0);
  const rating = (Number(type.attack) || 1) + (Number(type.toughness) || 1) + .5 * (Number(type.speed) || 1);
  return clamp(1 + .15 * (rating - 2.5) + .04 * weapons, .75, 2);
}

function activity(arm, unit) {
  if (unit.state === "fighting") return .55;
  if (arm === "air") {
    const mission = unit.mission;
    if (unit.rebase) return .15;
    if (!mission || mission.kind === "grounded" || ["stopped", "done"].includes(mission.state)) return 0;
    return ["strike", "support", "interdict", "ships"].includes(mission.kind) ? .45 : .25;
  }
  if (arm === "navy") {
    if (unit.state === "refitting") return .12;
    if (unit.state === "in-port") return 0;
    return unit.state === "at-sea" || unit.at === "sea" || unit.patrol ? .25 : 0;
  }
  return ["moving", "falling-back", "at-sea", "flying", "cut-off"].includes(unit.state) ? .2 : 0;
}

const empty = () => ({ land: 0, navy: 0, air: 0, personnel: 0, operations: 0 });

// Index the roster once per settlement or ranking, not once per country.
// An authored starting unit and its enlisted successor are never billed twice.
export function defenceIndex(world, { shortages = true } = {}) {
  const roster = new Map(), types = new Map(), owners = new Map();
  const resolve = createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
  const keyOf = name => {
    if (!owners.has(name)) owners.set(name, ownerIdentityKey(resolve(name)));
    return owners.get(name);
  };
  const war = new Set([...countriesAtWar(world?.wars).values()].map(keyOf));
  const military = militaryLookup(world);
  for (const type of list(world?.unitTypes)) {
    if (!type) continue;
    const profile = { kind: type.role || type.base, upkeep: equipment(type) };
    if (type.id) types.set(type.id, profile);
    if (type.name) types.set(type.name, profile);
  }
  for (const [arm, field] of [["land", "formations"], ["navy", "fleets"], ["air", "wings"]]) {
    const enrolled = list(world?.forces?.[field]);
    for (const entry of enrolled.length ? enrolled : list(world?.startingForces?.[field])) {
      // The dossier can receive the compact save rows, while a confirmed
      // transaction reads live records. Quote the same payroll in both.
      const unit = arm === "land" && Array.isArray(entry) ? formationRecord(entry) : entry;
      if (!unit?.owner || unit.gone) continue;
      const strength = clamp(Number(unit.strength ?? FULL_STRENGTH) / FULL_STRENGTH, 0, 1);
      if (!(strength > 0)) continue;
      const key = keyOf(unit.owner);
      if (!roster.has(key)) roster.set(key, empty());
      const row = roster.get(key);
      const type = types.get(unit.unitType);
      const role = Object.hasOwn(cost[arm], type?.kind) ? type.kind : unit.kind;
      const weight = Object.hasOwn(cost[arm], role) ? cost[arm][role] : 1;
      const upkeep = strength * weight * (type?.upkeep ?? 1);
      row[arm] += upkeep;
      row.operations += upkeep * activity(arm, unit);
      if (arm === "land") row.personnel += strength * MEN_PER_FORMATION[3];
    }
  }
  return { roster, war, keyOf, military, unavailable: lossReader(serviceRollOf(world)), middle: middleFundingPerHead(world?.countryStats), shortages: shortages ? defenceShortages(world) : null };
}

// Maintenance, training and spare parts. A cut bites sooner than extra
// funding helps. Never alter the assessed native readiness or unit counts.
export function defenceReadiness(funding) {
  const paid = factor(funding);
  return paid <= 1 ? .5 + paid * .5 : 1 + .2 * Math.sqrt(paid - 1);
}

export function defenceShortages(world) {
  const losses = new Map();
  if (world?.builtInMap !== "modern-day-world-2026-10-v1" || world.startingStatBaselines ||
      world.customStatGrowthRules?.length || world.projectFundingMode === "nonmonetary" ||
      (!world.modernDayTrade?.sanctions?.length && !Object.keys(world.modernDayTrade?.reconstruction ?? {}).length &&
       !list(world.wars).some(w => LIVE_WAR_STATUSES.has(w?.status)))) return losses;
  for (const [name, market] of tradeMarkets(world)) {
    if (!market.shortage || (!market.issuers.length && !market.enemies.length && !market.rows.industry.reconstruction)) continue;
    const loss = market.readinessLoss;
    if (loss.land || loss.navy || loss.air) losses.set(name, loss);
  }
  return losses;
}

export function readinessByService(funding, loss) {
  const financed = defenceReadiness(funding);
  return {
    land: financed * (1 - (loss?.land ?? 0)),
    navy: financed * (1 - (loss?.navy ?? 0)),
    air: financed * (1 - (loss?.air ?? 0)),
  };
}

// All monetary fields are percentage points of annual GDP. The original
// budget includes the peacetime provision; charge only the difference.
// Keep the first known weighted roster across saves, even after disarmament.
export function defenceBudget(world, country, funding = 100, index = defenceIndex(world)) {
  const key = index.keyOf(country);
  const row = index.roster.get(key) ?? empty();
  const atWar = index.war.has(key);
  const stats = index.military(country);
  const quality = 1 + ((stats?.technology ?? 50) - 50) * .004 + ((stats?.quality ?? 50) - 50) * .002;
  const size = row.land + row.navy + row.air;
  const prior = world?.modernDayFinance?.byPolity?.[country]?.defenceReference
    ?? world?.modernDayFinance?.reference?.[country];
  let reference = Number.isFinite(prior) && prior > 0 ? prior : null;
  if (!reference && size) {
    // Older ledgers predate unit costs. Do not absorb a mass mobilisation
    // into the initial provision. Match the peacetime muster formula and
    // keep the actual mix of equipment. Smaller standing forces, authored
    // rosters and countries without population figures keep their roster.
    const sheet = world.countryStats?.[country];
    const weight = countryWeight({ population: sheet?.population?.total,
      funding: forcesFunding({ sheet, military: stats, middle: index.middle }) });
    const men = row.personnel / MEN_PER_FORMATION[3];
    const limit = weight && !world.startingForces?.formations?.length ? standingSizeOf(weight) : men;
    const landProvision = men > limit ? row.land * limit / men : row.land;
    reference = (landProvision + row.navy + row.air) * quality;
  }
  const ratio = reference ? size * quality / reference : 1;
  // A quarter pays for permanent infrastructure. Mobilising the full
  // reserve from the standing army does not quadruple that infrastructure.
  const scale = ratio <= 1 ? ratio : 1 + Math.log(ratio);
  const funded = baseline * factor(funding) * (.25 + .75 * scale);
  // The opening provision already covers the deterrent. Itemise it
  // without charging twice. A pledge withdrawal adds a crisis premium,
  // while disarming releases the provision for the civilian budget.
  const doctrine = deterrentOf(world, country);
  const provision = doctrine ? funded * (1 + (doctrine.capacity ?? RESERVE_MARKS)) / 100 : 0;
  const nuclear = funded * arsenalCost(doctrine) / 100;
  const conventional = funded - provision;
  const navy = size ? conventional * row.navy / size : 0;
  const air = size ? conventional * row.air / size : 0;
  const land = Math.max(0, conventional - navy - air);
  const operations = size ? funded * row.operations / size : 0;
  const war = atWar ? funded * .45 : 0;
  const total = funded + operations + war + (nuclear - provision);
  const loss = index.shortages?.get(country);
  const services = readinessByService(funding, loss);
  const readiness = !loss ? services.land : size
    ? (services.land * row.land + services.navy * row.navy + services.air * row.air) / size
    : (services.land + services.navy + services.air) / 3;
  return { baseline, reference, land, navy, air, nuclear, operations, war, total, delta: total - baseline,
    readiness, services, loss, atWar, personnel: Math.round(row.personnel), unavailable: index.unavailable?.(country) ?? 0 };
}
