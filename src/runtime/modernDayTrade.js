/*! Open Historia — trade and domestic supply in Modern Day. AGPL-3.0-or-later. */
import { currentResponses, publicRecord, supersedeResponse, withWarMeasures } from "./warMeasures.js";
import { demandFor, estimatedEnergy, newConsumers, openingCoverage } from "./resourceDemand.js";
import { investedCapacity } from "./investmentBook.js";
import { goodsKeys, manufacturingDelays } from "./industrialGoods.js";
import { materialMarkets } from "./materialMarket.js";
import { deliverCommodity } from "./commodityMarket.js";
import { outputFactor } from "./workforce.js";
import { openingName } from "./modernDayNames.js";
import { resourceFigures } from "../../server/modernDayResourcesData.js";
import { isModernDayEconomy } from "./modernDayEconomy.js";
import { LIVE_WAR_STATUSES, warPolityName, warSideOf } from "./warRecord.js";
import { nameKey } from "./forces/parties.js";
import { occupationShares } from "./occupiedHome.js";
import { compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";

export const sectors = { energy: "Energy", food: "Food", metals: "Metals", industry: "Industrial inputs" };
// One full day's national demand. Store whole units to keep depletion
// identical across saves and long time skips.
export const RESERVE_DAY = 1_000_000;
export const RESERVE_LIMIT = 30 * RESERVE_DAY;
export const stockUnits = (account, key) => {
  const value = account?.units?.[key];
  return Number.isSafeInteger(value) && value > 0 && value <= RESERVE_LIMIT ? value : 0;
};
const weights = { energy: .30, food: .25, metals: .15, industry: .30 };
const keys = Object.keys(weights);
const clamp = (x, max = 1) => Math.min(max, Math.max(0, x));
const round = value => Math.round(value * 1e6) / 1e6;
const weighted = (rows, field) => keys.reduce((n, k) => n + rows[k][field] * weights[k], 0);
const validSector = key => key === "all" || keys.includes(key);
const listed = (world, country) => {
  const sheet = world.countryStats?.[country];
  return Object.hasOwn(resourceFigures, openingName(world, country)) && sheet?.economy?.gdp > 0 && !sheet.customStats &&
    (world.polityOverrides?.[country]?.status ?? "active") === "active";
};
export const tradingCountry = (world, country) => listed(world, country) &&
  !world.countryStats[country].continuity?.progressionBlocked;
export const tradeEnabled = (world, context) => isModernDayEconomy(world, context) && !world.startingStatBaselines &&
  world.projectFundingMode !== "nonmonetary" && !world.customStatGrowthRules?.length;

// A government may tie an embargo to one conflict. Ordinary and explicitly
// post-war trade decisions have no war link, even when dated during a war.
export const sanctionWars = (world, country) => (world?.wars ?? []).filter(war =>
  war?.id && LIVE_WAR_STATUSES.has(war.status) && warSideOf(war, country));

const endedControl = (world, row) => {
  if (!row) return false;
  let { warId, opponent } = row;
  if (!warId && emergencyControl(row)) {
    // Older automatic measures did not carry an id. A unique matching
    // incident is evidence. The date alone is never enough.
    const incidents = world?.nuclearPolicy?.incidents;
    const matches = Array.isArray(incidents) ? incidents.filter(i =>
      i?.from === row.target && i.date === row.date && i.warId) : [];
    if (matches.length !== 1) return false;
    warId = matches[0].warId;
    opponent = matches[0].to;
  }
  if (!warId || !(row.origin === "war" || emergencyControl(row))) return false;
  const war = (world.wars ?? []).find(w => w.id === warId);
  if (!war || !LIVE_WAR_STATUSES.has(war.status)) return true;
  const side = warSideOf(war, row.target);
  return !side || !!(opponent && warSideOf(war, opponent) !== (side === "A" ? "B" : "A"));
};

// The ledger contains only explicit decisions. Headlines never create
// restrictions. Wartime trade closures follow the live war record directly.
export function imposedSanctions(world) {
  const records = world?.modernDayTrade?.sanctions;
  const byPair = new Map();
  for (const row of Array.isArray(records) ? records : []) {
    if (!row || row.war || row.automatic || endedControl(world, row) || row.from === row.target || !validSector(row.sector) || !isCanonicalGameDate(row.date) ||
      !listed(world, row.from) || !listed(world, row.target)) continue;
    byPair.set(row.from + "|" + row.target, row);
  }
  return [...byPair.values()];
}

export const sanctionsOf = world => withWarMeasures(world, imposedSanctions(world), listed);

export const emergencyControl = row => row?.origin === "nuclear-crisis" && isCanonicalGameDate(row.until);
export const emergencyDays = (row, date) => emergencyControl(row) && isCanonicalGameDate(date)
  ? Math.max(0, diffGameDays(date, row.until)) : 0;

// A later diplomatic decision replaces the entire pair record. Never
// lift that decision just because a previous emergency measure ended.
export function expireCrisisControls(world, date) {
  const entries = world?.modernDayTrade?.sanctions;
  if (!Array.isArray(entries) || !isCanonicalGameDate(date)) return { world, expired: [] };
  const expired = entries.filter(row => endedControl(world, row) || (emergencyControl(row) &&
    compareGameDates(row.until, date) <= 0));
  if (!expired.length) return { world, expired };
  const ended = new Set(expired);
  const sanctions = entries.filter(row => !ended.has(row));
  return { world: { ...world, modernDayTrade: { ...world.modernDayTrade, sanctions } }, expired };
}

const add = (index, country, other) => {
  if (!index.has(country)) index.set(country, new Set());
  index.get(country).add(other);
};

// A ceasefire pauses the shooting but the two sides are still at war.
// Read the common record on every preview, even while the clock is paused.
export function closedTradeRoutes(world) {
  const borders = new Map();
  const names = new Map(Object.keys(world.countryStats ?? {}).map(n => [n.toLowerCase(), n]));
  const resolve = row => names.get(warPolityName(row).toLowerCase());
  for (const war of world.wars ?? []) {
    if (!LIVE_WAR_STATUSES.has(war.status)) continue;
    const one = (war.sideA ?? []).map(resolve).filter(Boolean);
    const other = (war.sideB ?? []).map(resolve).filter(Boolean);
    for (const a of one) for (const b of other) if (a !== b) {
      add(borders, a, b);
      add(borders, b, a);
    }
  }
  return borders;
}

export const activeTradePact = pact => pact?.status === "active" && pact.type === "trade_economic"
  && Array.isArray(pact.parties) && publicRecord(pact);

// Share of each service's consumables in four existing supply categories.
// This is a game balance rule. Fuel matters more at sea and in the air.
// Count only missed enemy shipments and embargoes, after substitution and
// reserve draws. The war engine already accounts for naval blockades.
const supplyMix = {
  land: { energy: .30, food: .20, metals: .20, industry: .30 },
  navy: { energy: .45, food: .05, metals: .25, industry: .25 },
  air: { energy: .50, food: .05, metals: .10, industry: .35 },
};

// Lost industrial capacity is measured in the same percentage points as
// the production programme. Existing reserves can bridge the interruption.
export function rebuilding(ledger, country) {
  const value = ledger?.reconstruction?.[country];
  return Number.isInteger(value) && value > 0 && value <= 100 && value % 10 === 0 ? value : 0;
}

export function readinessLoss(market) {
  const missing = {};
  for (const [sector, row] of Object.entries(market.rows)) {
    const unfilled = row.gap > 0 ? clamp(row.shortage / row.gap) : 0;
    missing[sector] = unfilled * (row.stopped + row.denied + (row.disruption || 0));
  }
  const loss = {};
  for (const [arm, weights] of Object.entries(supplyMix)) {
    let short = 0;
    for (const [k, weight] of Object.entries(weights)) short += (missing[k] || 0) * weight;
    // At most a quarter of field performance. Half-point bands prevent
    // normal GDP drift from cancelling a continuous march every midnight.
    loss[arm] = Math.round(clamp(short, 100) / 2) / 200;
  }
  return loss;
}

// The reserve ledger and the military production lines must both see
// the lost mill output as soon as the last fuel or metal reserve runs out.
export function suppliedOutput(capacity, imports, missing, damage = 0, energy = 0, metals = 0) {
  const potential = capacity * (1 - (.35 * energy + .20 * metals) / 100);
  const domestic = Math.max(0, potential - damage);
  const distribution = Math.min(imports - missing, Math.max(0, damage - potential));
  const disruption = Math.min(100, potential) - Math.min(100, domestic) + distribution;
  const gap = missing + distribution + Math.min(100, capacity) - Math.min(100, domestic);
  const need = Math.ceil(Math.max(0, gap * RESERVE_DAY / 100 - 1e-8));
  return { domestic, distribution, disruption, gap, need };
}

export const dailySurplus = row => Math.floor(Math.max(0, (row.domestic - 100 - (row.exported || 0)) * RESERVE_DAY / 100) + 1e-8);

// Build the exposure graph once for a day or ranking, not once per sector.
// A released territory resumes supplying its sovereign without creating a
// second copy of the output for the occupier.
// Opening supply is expressed in days of the whole country's demand.
// Explicit assessments, including zero, remain authoritative after a union.
export function domesticBase(world, name, sector, figures = resourceFigures) {
  const indices = world.countryStats[name]?.indices;
  const assessment = sector === "energy" ? indices?.energyAutonomy : sector === "food" ? indices?.foodAutonomy : null;
  if (Number.isFinite(assessment)) return clamp(assessment, 100);
  const merged = world.modernDayFinance?.unions?.[name]?.production?.[sector];
  if (Number.isFinite(merged) && merged >= 0) return merged;
  const home = openingName(world, name);
  return (figures === resourceFigures ? openingCoverage(home, sector) : figures[home]?.[sector]) ?? 0;
}

export function tradeMarkets(world, figures = resourceFigures, priced = world) {
  return marketsWithRoutes(world, figures, closedTradeRoutes(world), null, priced);
}

// Even a single industrial preview competes with the rest of the world.
// Return only the sites requested after settling the shared market.
export function inputMarkets(world, buyers) {
  return marketsWithRoutes(world, resourceFigures, closedTradeRoutes(world), buyers);
}

// Preview the loss of local deliveries without transferring territory,
// making an offer, or changing the price ledger in the campaign.
export function marketsWithoutDistrict(world, id) {
  return marketsWithRoutes(world, resourceFigures, closedTradeRoutes(world), null, world, id);
}

function marketsWithRoutes(world, figures, borders, buyers = null, priced = world, unavailable) {
  // A country awaiting assessment keeps its orders, but supplies no
  // estimates until both governments have a usable balance sheet.
  const restrictions = sanctionsOf(world).filter(r => tradingCountry(world, r.from) && tradingCountry(world, r.target));
  const partners = new Map(), incoming = new Map();
  const ports = new Map((world.blockades ?? []).map(b => [b.country, clamp(Number(b.pressure) || 0)]));
  const lost = occupationShares(world);
  for (const pact of world.agreements ?? []) {
    if (!activeTradePact(pact)) continue;
    for (const a of pact.parties) for (const b of pact.parties) {
      if (a !== b && tradingCountry(world, b)) add(partners, a, b);
    }
  }
  for (const row of restrictions) add(incoming, row.target, row);
  const gdp = name => {
    const value = priced.countryStats?.[name]?.economy?.gdp || 0;
    const fiscal = world.modernDayFinance?.byPolity?.[name];
    // Use market size when this quarter's contracts were signed. A manual
    // change of GDP immediately supersedes the last market valuation.
    return fiscal?.gdp === value && Number.isSafeInteger(fiscal.tradeGdp) && fiscal.tradeGdp > 0
      ? fiscal.tradeGdp : value;
  };
  const consumers = newConsumers(world);
  const demands = new Map();
  for (const name of Object.keys(world.countryStats ?? {}).sort()) {
    if (tradingCountry(world, name) && figures[openingName(world, name)]) demands.set(name, demandFor(world, name, consumers));
  }
  const production = (name, sector) => {
    const base = domesticBase(world, name, sector, figures);
    return ((base + investedCapacity(world.modernDayTrade, name, sector)) / (demands.get(name)?.ratios[sector] ?? 1) +
      clamp(Number(world.modernDayTrade?.capacity?.[name]?.[sector]) || 0, 100)) *
      outputFactor(world.modernDayFinance?.byPolity?.[name]?.market, sector) * (1 - .75 * (lost.get(nameKey(name)) || 0));
  };
  const exportable = (name, sector) => Math.max(0, production(name, sector) -
    (sector === "industry" ? rebuilding(world.modernDayTrade, name) : 0));
  const result = new Map();
  for (const [name, { home, members, volumes }] of demands) {
    // A recorded independence score (including an edited zero) supersedes
    // the resource-based estimate. It cannot create a missing seller.
    const rating = world.countryStats[name].indices?.economicIndependence;
    const assessed = Number.isFinite(rating) ? clamp(rating, 100) : null;
    // A larger issuing market can withhold more production. The same
    // disruption costs a larger buyer more output in dollars and exposes
    // more of its import network. Domestic coverage offsets that risk.
    const network = .8 + .2 * clamp(Math.sqrt(gdp(name) / 2e13));
    const local = Object.fromEntries(keys.map(k => [k, production(name, k)]));
    const independence = assessed ?? keys.reduce((n, k) => n + weights[k] * Math.min(100,
      k === "industry" ? exportable(name, k) : local[k]), 0);
    const rows = {}, issuers = [...(incoming.get(name) ?? [])];
    const blockade = ports.get(name) || 0;
    const enemies = [...(borders.get(name) ?? [])].filter(n => tradingCountry(world, n));
    const pacts = partners.get(name);
    const trade = [...(pacts ?? [])].filter(n => !borders.get(name)?.has(n));
    const orders = new Map();
    for (const key of keys) {
      const domestic = local[key];
      const imports = Math.max(0, 100 - domestic);
      // Source weights are gameplay estimates. Output, the size of the
      // issuing market and a bilateral trading relationship all matter.
      const share = other => {
        const scale = clamp(Math.sqrt(gdp(other) / 2e13));
        const supply = clamp(exportable(other, key) / 150);
        return clamp((.03 + .40 * scale + (pacts?.has(other) ? .22 : 0)) * supply, .75);
      };
      const controls = issuers.filter(row => !borders.get(name)?.has(row.from) && (row.sector === "all" || row.sector === key));
      const blocked = new Set(controls.map(row => row.from));
      const alternative = trade.filter(other => !blocked.has(other)).reduce((a, other) =>
        a + share(other) * clamp((exportable(other, key) - 100) / 50) * (1 - (ports.get(other) || 0)), 0);
      // Shut every route to a belligerent, in both directions. No exemption
      // for an agreement, a ceasefire or an independence score of 100.
      // Other suppliers may still replace up to 75% of the lost volume.
      const wartime = 1 - enemies.reduce((open, other) => open * (1 - share(other)), 1);
      // Automatic restrictions only lose actual contracts. Dozens of governments
      // with no trade on this route cannot create a fictitious global shortage.
      const financial = controls.filter(row => !row.automatic);
      const embargo = 1 - financial.reduce((open, { from }) => open * (1 - share(from)), 1);
      const exposed = imports * (1 - clamp(alternative, .75));
      const stopped = exposed * wartime;
      const disrupted = 1 - (1 - wartime) * (1 - blockade);
      const denied = exposed * (1 - disrupted) * embargo * network * (1 - clamp(independence / 100));
      const shortage = clamp(exposed * disrupted + denied, imports);
      const lostOrders = (sources, loss) => {
        if (!loss) return;
        const total = sources.reduce((n, other) => n + share(other), 0);
        if (!total) return;
        for (const other of sources) orders.set(other, (orders.get(other) ?? 0) + loss * weights[key] * share(other) / total);
      };
      lostOrders(enemies, stopped);
      lostOrders(financial.map(row => row.from), denied);
      rows[key] = { domestic, capacity: domestic, demand: volumes[key], imports, denied, stopped,
        undelivered: shortage, estimated: figures[home].estimated?.includes(key) ||
          (key === "energy" && (estimatedEnergy(home) || members.some(estimatedEnergy))) ||
          Boolean(world.modernDayFinance?.unions?.[name]?.estimated?.includes(key)) };
    }
    result.set(name, { home, members, rows, issuers, enemies, blockade, orders, partners: trade,
      assessed, independence: round(independence), exportLoss: 0 });
  }

  // Settle all buyers of each raw material together. Feed the mills only
  // once the actual energy and metal deliveries and stock draws are known.
  for (const k of keys) {
    const mill = k === "industry";
    for (const [name, { rows }] of result) {
      const row = rows[k];
      const damage = mill ? rebuilding(world.modernDayTrade, name) : 0;
      const output = suppliedOutput(row.capacity, row.imports, row.undelivered, damage,
        mill ? rows.energy.shortage : 0, mill ? rows.metals.shortage : 0);
      row.domestic = output.domestic;
      row.distribution = output.distribution;
      if (damage) {
        row.reconstruction = damage;
        row.disruption = output.disruption;
      }
    }
    deliverCommodity(world, result, k, borders, restrictions, partners);
    for (const [name, { rows }] of result) {
      const stock = world.modernDayTrade?.reserves?.[name];
      const row = rows[k];
      if (mill) row.inputGap = row.undelivered;
      const output = suppliedOutput(row.capacity, row.imports, row.undelivered, row.reconstruction,
        mill ? rows.energy.shortage : 0, mill ? rows.metals.shortage : 0);
      if (row.reconstruction) {
        row.delivered -= output.distribution;
        row.undelivered += output.distribution;
        row.disruption = output.disruption;
      }
      row.idle = row.capacity - row.domestic;
      row.gap = output.gap;
      row.need = output.need;
      row.draw = stock?.hold ? 0 : Math.min(row.need, stockUnits(stock, k));
      row.covered = Math.min(row.gap, row.draw * 100 / RESERVE_DAY);
      row.shortage = Math.max(0, row.gap - row.covered);
    }
  }
  materialMarkets(world, result, borders, restrictions, partners, unavailable);
  // An exporter loses orders only on goods actually denied, proportionally
  // to the customer's size. One small market cannot cripple a large seller.
  for (const [name, market] of result) {
    for (const [supplier, loss] of market.orders) {
      const other = result.get(supplier);
      if (other) other.exportLoss = clamp(other.exportLoss + loss * Math.min(1, gdp(name) / gdp(supplier)) * .05, 2);
    }
  }
  for (const [name, m] of result) {
    const { rows } = m;
    m.pressure = weighted(rows, "denied");
    m.undelivered = weighted(rows, "undelivered");
    m.shortage = weighted(rows, "shortage");
    let terms = 0, exports = 0, exportBase = 0, cancelled = 0;
    for (const k of keys) {
      const row = rows[k];
      terms += weights[k] * (row.priceIndex - 100) * row.delivered / 100;
      exports += row.exportChange;
      exportBase += row.normalSales;
      for (const buyer of row.cancelled) {
        if (!buyer.enemy && m.issuers.some(s => s.from === buyer.name && (s.sector === k || s.sector === "all"))) {
          cancelled += buyer.value;
        }
      }
    }
    m.exportPressure = exportBase ? round(100 * cancelled / exportBase) : 0;
    // The ranking reflects the more exposed side of trade. The two
    // percentages have different denominators, so they cannot be added.
    m.sanctionsPressure = Math.max(m.pressure, m.exportPressure);
    // Existing export income is already part of GDP. Only changes from
    // opening sales affect growth and the tax base. A cancelled purchase
    // is never counted as a windfall for a country unable to import.
    const sales = Math.max(-3, Math.min(3, 10 * exports / gdp(name)));
    // The four national indices already carry exports in the GDP base.
    // Charge an additional bottleneck only when specialised inputs fail.
    const goods = Object.values(m.goods ?? {});
    const missing = goods.reduce((sum, row) => sum + row.shortage, 0) / (goods.length || 1);
    const margin = goods.reduce((sum, row) => sum + row.exportChange - row.extraCost, 0);
    // Tax only the change in profit on physical shipments. The opening
    // budget includes the regular flow. Gross sales are not public money.
    m.tradeTax = Math.round(margin * .05) || 0;
    const scarcity = missing * .25 + m.shortage * 1.15 + Math.max(...keys.map(k => rows[k].shortage)) * .2;
    const cost = Math.max(-15, Math.min(30, terms * .32));
    m.costIndex = round(100 + scarcity + cost);
    m.competitiveness = 100 - clamp(scarcity + Math.max(0, cost), 95);
    m.readinessLoss = readinessLoss(m);
    m.effects = {
      gdpGrowth: round(sales - (100 - m.competitiveness) * .26 - m.exportLoss + Math.max(0, -cost) * .07) || 0,
      inflation: round(missing * .035 + m.shortage * .11 + rows.energy.shortage * .1 + rows.food.shortage * .14 + cost * .12) || 0,
      unemployment: round((100 - m.competitiveness) * .09 + m.exportLoss * .3 - sales * .2) || 0,
    };
  }
  if (buyers) return new Map([...buyers].filter(n => result.has(n)).map(n => [n, result.get(n)]));
  return result;
}

const limits = { gdpGrowth: [-99, 100], inflation: [-100, 1000], unemployment: [0, 100] };
export function withTradeRates(sheet, previous, effects) {
  const applied = {};
  let next;
  for (const [key, [min, max]] of Object.entries(limits)) {
    const prev = previous?.[key];
    const prior = Number.isFinite(prev) && Math.abs(prev) <= 40 ? prev : 0;
    const target = Number.isFinite(effects?.[key]) ? effects[key] : 0;
    const value = sheet.economy[key];
    if (!Number.isFinite(value) || value < min || value > max) continue;
    const adjustment = round(Math.min(max, Math.max(min, value + target - prior)) - value);
    if (adjustment) {
      next ??= { ...sheet.economy };
      next[key] = round(value + adjustment);
    }
    const actual = round(prior + adjustment);
    if (actual) applied[key] = actual;
  }
  return { sheet: next ? { ...sheet, economy: next } : sheet, applied };
}

// Apply only the difference from the previous supply position. A permanent
// loss of access is a drag on annual growth, not another cut every midnight.
// Removing restrictions restores the rates, never GDP already lost.
export function priceTrade(world, markets = tradeMarkets(world)) {
  const last = world.modernDayTrade?.effects ?? {};
  const stats = { ...world.countryStats }, effects = {};
  let changed = false;
  for (const [name, market] of markets) {
    const { sheet, applied } = withTradeRates(stats[name], last[name], market.effects);
    if (sheet !== stats[name]) { stats[name] = sheet; changed = true; }
    // Customs are collected on deliveries. Releasing a strategic reserve
    // cushions production, but does not restore the missing import revenue.
    if (market.undelivered > 0 || applied.gdpGrowth) applied.customsLoss = round(clamp(market.undelivered / 80, .9));
    // Record only the idle fraction of domestic plant. The missing
    // imports themselves are already reflected in trade and customs.
    const mill = market.rows?.industry;
    if (mill?.capacity > 0 && mill.idle > 0) applied.industrialLoss = Math.round(10000 * clamp(mill.idle / mill.capacity)) / 10000;
    if (Number.isSafeInteger(market.tradeTax) && market.tradeTax) applied.tradeTax = market.tradeTax;
    if ((last[name]?.tradeTax ?? 0) !== (applied.tradeTax ?? 0) ||
        (last[name]?.industrialLoss ?? 0) !== (applied.industrialLoss ?? 0) ||
        (last[name]?.customsLoss ?? 0) !== (applied.customsLoss ?? 0)) changed = true;
    if (Object.keys(applied).length) effects[name] = applied;
  }
  // Rates on a paused sheet already include these deltas. Keep the receipt
  // with the sheet so resuming trade never charges it a second time.
  for (const [name, rates] of Object.entries(last)) {
    if (!markets.has(name) && listed(world, name) && stats[name].continuity?.progressionBlocked) effects[name] = rates;
  }
  const trade = world.modernDayTrade;
  const responses = trade?.responses && currentResponses(world);
  if (!changed && !Object.keys(last).length && responses === trade?.responses &&
      !trade?.sanctions?.some?.(row => endedControl(world, row))) return world;
  return { ...world, countryStats: stats, modernDayTrade: { ...trade, version: 1,
    sanctions: imposedSanctions(world), effects, ...(responses && { responses }) } };
}

// The war ledger is also used while paused. Reprice the exposed markets
// there so the peace desk and the economy agree before the next midnight.
export function tradeAfterPeace(before, world) {
  if (!world?.modernDayTrade || !before?.wars?.length) return world;
  const left = before.wars.some(old => {
    if (!LIVE_WAR_STATUSES.has(old.status)) return false;
    const current = world.wars.find(w => w.id === old.id);
    return !current || !LIVE_WAR_STATUSES.has(current.status) ||
      ["sideA", "sideB"].some(key => old[key]?.some(name => !current[key]?.includes(name)));
  });
  return left ? priceTrade(world) : world;
}

// Show what happens to the importer's energy budget, even when the
// importer itself closes the route. All figures are annual TWh.
function energyEffect(buyer, seller, before, after) {
  const values = [before, after].map(({ rows: { energy } }) => {
    const direct = energy.suppliers.find(row => row.name === seller)?.quantity ?? 0;
    return { direct, others: Math.max(0, energy.bought - direct),
      reserves: energy.covered * energy.demand / 100, shortage: energy.shortage * energy.demand / 100 };
  });
  return values[0].direct === values[1].direct ? null : { buyer, seller, values };
}

// Keep factory contracts separate from the broader national accounts.
// A trade ban can cost a seller the full contract but leave its buyer
// with little or no downtime if other suppliers can deliver instead.
function plantImpact(from, target, priorOwn, own, before, after) {
  if (![priorOwn, own, before, after].every(m => m.goods)) return null;
  const volume = row => row.find(r => r.name === from)?.value ?? 0;
  const flows = [before, after].map(({ goods }) => ({
    sold: goodsKeys.reduce((n, k) => n + volume(goods[k].suppliers), 0),
    bought: goodsKeys.reduce((n, k) => n + volume(goods[k].customers), 0),
  }));
  function changes(country, start, end) {
    const losses = [start, end].map(m => manufacturingDelays(m.goods) || {});
    const values = (keys, get) => keys.flatMap(key => {
      const pair = [0, 1].map(i => Number(get(key, i).toFixed(2)));
      return pair[0] !== pair[1] ? [{ key, pair }] : [];
    });
    const shortages = values(goodsKeys, (key, i) => (i ? end : start).goods[key].shortage);
    const lines = values([...new Set(losses.flatMap(Object.keys))], (key, i) => losses[i][key]?.idle || 0);
    return shortages.length || lines.length ? [{ country, shortages, lines }] : [];
  }
  const impact = [...changes(from, priorOwn, own), ...changes(target, before, after)];
  if (!impact.length && flows[0].sold === flows[1].sold && flows[0].bought === flows[1].bought) return null;
  return { flows, impact };
}

export function previewSanctions(world, from, target, sector, date, { afterWar = false, warId = "" } = {}) {
  if (!tradingCountry(world, from) || !tradingCountry(world, target) || from === target || !isCanonicalGameDate(date) ||
      (sector !== "none" && !validSector(sector))) return null;
  const routes = closedTradeRoutes(world);
  const closed = routes.get(from)?.has(target) === true;
  if (afterWar ? !closed : closed && sector !== "none") return null;
  if (warId && (afterWar || sector === "none" || !sanctionWars(world, target).some(w => w.id === warId))) return null;
  const all = sanctionsOf(world);
  const existing = all.filter(s => s.from === from && s.target === target);
  const prior = existing[0];
  if (existing.length <= 1 && (prior?.sector ?? "none") === sector) return null;
  const sanctions = imposedSanctions(world).filter(s => s !== prior);
  if (sector !== "none") sanctions.push({ from, target, sector, date, ...(warId && { origin: "war", warId }) });
  const draft = { ...world, modernDayTrade: { ...supersedeResponse(world.modernDayTrade, from, target), version: 1, sanctions } };
  // Show just this route reopening, with all other suppliers, blockades,
  // occupations and alliances held fixed. Neither war records nor the
  // actual prices on the closed route change during this comparison.
  if (afterWar) {
    routes.get(from).delete(target);
    routes.get(target).delete(from);
  }
  const current = marketsWithRoutes(world, resourceFigures, routes);
  const forecast = marketsWithRoutes(draft, resourceFigures, routes);
  const after = forecast.get(target), before = current.get(target);
  const own = forecast.get(from), priorOwn = current.get(from);
  const exposure = market => keys.map(k => {
    const row = market.rows[k];
    const delivery = row.suppliers.find(order => order.name === from);
    const purchase = row.customers.find(order => order.name === from);
    return { sector: k, sold: delivery?.value ?? 0, bought: purchase?.value ?? 0 };
  });
  const flows = [exposure(before), exposure(after)];
  const plants = plantImpact(from, target, priorOwn, own, before, after);
  const energy = energyEffect(target, from, before, after) ?? energyEffect(from, target, priorOwn, own);
  const review = JSON.stringify([from, target, sector, existing, closed, afterWar, warId, flows, plants, energy, before.readinessLoss, after.readinessLoss,
    ...[before, after].flatMap(m => [m.independence, m.pressure, m.exportPressure, m.competitiveness, m.shortage,
      m.effects.gdpGrowth, ...keys.map(k => m.rows[k].delivered)]).concat(
      priorOwn.effects.gdpGrowth, own.effects.gdpGrowth,
      after.effects.gdpGrowth - before.effects.gdpGrowth,
      own.effects.gdpGrowth - priorOwn.effects.gdpGrowth).map(n => n.toFixed(2))]);
  return { before, after, own, priorOwn, review, flows, plants, energy, world: afterWar ? draft : priceTrade(draft, forecast) };
}
