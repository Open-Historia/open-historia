/*! Open Historia — trade and domestic supply in Modern Day. AGPL-3.0-or-later. */
import { resourceFigures } from "../../server/modernDayResourcesData.js";
import { isModernDayEconomy } from "./modernDayEconomy.js";
import { LIVE_WAR_STATUSES, warPolityName } from "./warRecord.js";
import { nameKey } from "./forces/parties.js";
import { occupationShares } from "./occupiedHome.js";
import { isCanonicalGameDate } from "./gameDates.js";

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
const active = (world, country) => {
  const sheet = world.countryStats?.[country];
  return Object.hasOwn(resourceFigures, country) && sheet?.economy?.gdp > 0 && !sheet.customStats &&
    !sheet.continuity?.progressionBlocked && (world.polityOverrides?.[country]?.status ?? "active") === "active";
};
export const tradeEnabled = (world, context) => isModernDayEconomy(world, context) && !world.startingStatBaselines &&
  world.projectFundingMode !== "nonmonetary" && !world.customStatGrowthRules?.length;

// The ledger contains only explicit decisions. Headlines never create
// restrictions. Wartime trade closures follow the live war record directly.
export function sanctionsOf(world) {
  const records = world?.modernDayTrade?.sanctions;
  const byPair = new Map();
  for (const row of Array.isArray(records) ? records : []) {
    if (!row || row.war || row.from === row.target || !validSector(row.sector) || !isCanonicalGameDate(row.date) ||
      !active(world, row.from) || !active(world, row.target)) continue;
    byPair.set(row.from + "|" + row.target, row);
  }
  return [...byPair.values()];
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
  && Array.isArray(pact.parties) && !pact.secret && !pact.private && !pact.confidential && pact.public !== false
  && (!pact.visibility || pact.visibility === "public") && (!pact.audience || (Array.isArray(pact.audience) && !pact.audience.length));

// Share of each service's consumables in four existing supply categories.
// This is a game balance rule. Fuel matters more at sea and in the air.
// Count only missed enemy shipments and embargoes, after substitution and
// reserve draws. The war engine already accounts for naval blockades.
const supplyMix = {
  land: { energy: .30, food: .20, metals: .20, industry: .30 },
  navy: { energy: .45, food: .05, metals: .25, industry: .25 },
  air: { energy: .50, food: .05, metals: .10, industry: .35 },
};

export function readinessLoss(market) {
  const missing = {};
  for (const [sector, row] of Object.entries(market.rows)) {
    const unfilled = row.gap > 0 ? clamp(row.shortage / row.gap) : 0;
    missing[sector] = unfilled * (row.stopped + row.denied);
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

// Build the exposure graph once for a day or ranking, not once per sector.
// A released territory resumes supplying its sovereign without creating a
// second copy of the output for the occupier.
export function tradeMarkets(world, figures = resourceFigures) {
  const restrictions = sanctionsOf(world);
  const borders = closedTradeRoutes(world), partners = new Map(), incoming = new Map();
  const ports = new Map((world.blockades ?? []).map(b => [b.country, clamp(Number(b.pressure) || 0)]));
  const lost = occupationShares(world);
  for (const pact of world.agreements ?? []) {
    if (!activeTradePact(pact)) continue;
    for (const a of pact.parties) for (const b of pact.parties) {
      if (a !== b && active(world, b)) add(partners, a, b);
    }
  }
  for (const row of restrictions) add(incoming, row.target, row);
  const gdp = name => world.countryStats?.[name]?.economy?.gdp || 0;
  const production = (name, sector) => {
    const indices = world.countryStats[name]?.indices;
    const assessment = sector === "energy" ? indices?.energyAutonomy : sector === "food" ? indices?.foodAutonomy : null;
    const base = Number.isFinite(assessment) ? clamp(assessment, 100) : figures[name]?.[sector] ?? 0;
    return (base + clamp(Number(world.modernDayTrade?.capacity?.[name]?.[sector]) || 0, 100)) *
      (1 - .75 * (lost.get(nameKey(name)) || 0));
  };
  const result = new Map();
  for (const name of Object.keys(world.countryStats ?? {})) {
    if (!active(world, name) || !figures[name]) continue;
    // A recorded independence score (including an edited zero) supersedes
    // the resource-based estimate. A score of 100 absorbs all sanctions.
    const rating = world.countryStats[name].indices?.economicIndependence;
    const assessed = Number.isFinite(rating) ? clamp(rating, 100) : null;
    // A larger issuing market can withhold more production. The same
    // disruption costs a larger buyer more output in dollars and exposes
    // more of its import network. Domestic coverage offsets that risk.
    const network = .8 + .2 * clamp(Math.sqrt(gdp(name) / 2e13));
    const local = Object.fromEntries(keys.map(k => [k, production(name, k)]));
    const independence = assessed ?? keys.reduce((n, k) => n + weights[k] * Math.min(100, local[k]), 0);
    const rows = {}, issuers = [...(incoming.get(name) ?? [])];
    const blockade = ports.get(name) || 0;
    const enemies = [...(borders.get(name) ?? [])].filter(n => active(world, n));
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
        const supply = clamp(production(other, key) / 150);
        return clamp((.03 + .40 * scale + (pacts?.has(other) ? .22 : 0)) * supply, .75);
      };
      const controls = issuers.filter(row => !borders.get(name)?.has(row.from) && (row.sector === "all" || row.sector === key));
      const blocked = new Set(controls.map(row => row.from));
      const alternative = trade.filter(other => !blocked.has(other)).reduce((a, other) =>
        a + share(other) * clamp((production(other, key) - 100) / 50) * (1 - (ports.get(other) || 0)), 0);
      // Shut every route to a belligerent, in both directions. No exemption
      // for an agreement, a ceasefire or an independence score of 100.
      // Other suppliers may still replace up to 75% of the lost volume.
      const wartime = 1 - enemies.reduce((open, other) => open * (1 - share(other)), 1);
      const embargo = 1 - controls.reduce((open, { from }) => open * (1 - share(from)), 1);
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
      lostOrders(controls.map(row => row.from), denied);
      rows[key] = { domestic, imports, denied, stopped, shortage, delivered: imports - shortage,
        undelivered: shortage, estimated: figures[name].estimated.includes(key) };
    }
    // A mill short of power or metal cannot use its full installed capacity.
    // Substitute partners have already delivered their goods. Lost domestic
    // output cannot create new imports or a second set of lost orders.
    const stock = world.modernDayTrade?.reserves?.[name];
    for (const k of keys) {
      const row = rows[k];
      const inputLoss = k === "industry" ? (.35 * rows.energy.shortage + .20 * rows.metals.shortage) / 100 : 0;
      row.capacity = row.domestic;
      row.domestic *= 1 - inputLoss;
      row.idle = row.capacity - row.domestic;
      row.gap = row.undelivered + Math.min(100, row.capacity) - Math.min(100, row.domestic);
      row.need = Math.ceil(Math.max(0, row.gap * RESERVE_DAY / 100 - 1e-8));
      row.draw = stock?.hold ? 0 : Math.min(row.need, stockUnits(stock, k));
      row.covered = Math.min(row.gap, row.draw * 100 / RESERVE_DAY);
      row.shortage = Math.max(0, row.gap - row.covered);
    }
    const shortage = weighted(rows, "shortage");
    const competitiveness = 100 - clamp(shortage * 1.15 + Math.max(...keys.map(k => rows[k].shortage)) * .2, 95);
    result.set(name, { rows, issuers, enemies, blockade, orders, partners: trade, independence: round(independence),
      pressure: weighted(rows, "denied"), undelivered: weighted(rows, "undelivered"), shortage, competitiveness, exportLoss: 0 });
  }
  // An exporter loses orders only on goods actually denied, proportionally
  // to the customer's size. One small market cannot cripple a large seller.
  for (const [name, market] of result) {
    for (const [supplier, loss] of market.orders) {
      const other = result.get(supplier);
      if (other) other.exportLoss = clamp(other.exportLoss + loss * Math.min(1, gdp(name) / gdp(supplier)) * .05, 2);
    }
  }
  for (const m of result.values()) {
    m.readinessLoss = readinessLoss(m);
    m.effects = {
      gdpGrowth: -round((100 - m.competitiveness) * .26 + m.exportLoss) || 0,
      inflation: round(m.shortage * .11 + m.rows.energy.shortage * .1 + m.rows.food.shortage * .14),
      unemployment: round((100 - m.competitiveness) * .09 + m.exportLoss * .3),
    };
  }
  return result;
}

const limits = { gdpGrowth: [-99, 100], inflation: [-100, 1000], unemployment: [0, 100] };
// Apply only the difference from the previous supply position. A permanent
// loss of access is a drag on annual growth, not another cut every midnight.
// Removing restrictions restores the rates, never GDP already lost.
export function priceTrade(world, markets = tradeMarkets(world)) {
  const last = world.modernDayTrade?.effects ?? {};
  const stats = { ...world.countryStats }, effects = {};
  let changed = false;
  for (const [name, market] of markets) {
    const sheet = stats[name], applied = {};
    let next;
    for (const [key, [min, max]] of Object.entries(limits)) {
      const prev = last[name]?.[key];
      const prior = Number.isFinite(prev) && Math.abs(prev) <= 40 ? prev : 0;
      const target = market.effects[key];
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
    if (next) { stats[name] = { ...sheet, economy: next }; changed = true; }
    // Customs are collected on deliveries. Releasing a strategic reserve
    // cushions production, but does not restore the missing import revenue.
    if (market.undelivered > 0 || applied.gdpGrowth) applied.customsLoss = round(clamp(market.undelivered / 80, .9));
    if ((last[name]?.customsLoss ?? 0) !== (applied.customsLoss ?? 0)) changed = true;
    if (Object.keys(applied).length) effects[name] = applied;
  }
  if (!changed && !Object.keys(last).length) return world;
  return { ...world, countryStats: stats, modernDayTrade: { ...world.modernDayTrade, version: 1, sanctions: sanctionsOf(world), effects } };
}

export function previewSanctions(world, from, target, sector, date) {
  if (!active(world, from) || !active(world, target) || from === target || !isCanonicalGameDate(date) ||
      (sector !== "none" && !validSector(sector))) return null;
  if (sector !== "none" && closedTradeRoutes(world).get(from)?.has(target)) return null;
  const all = sanctionsOf(world);
  const prior = all.find(s => s.from === from && s.target === target);
  if ((prior?.sector ?? "none") === sector) return null;
  const sanctions = all.filter(s => s !== prior);
  if (sector !== "none") sanctions.push({ from, target, sector, date });
  const draft = { ...world, modernDayTrade: { ...world.modernDayTrade, version: 1, sanctions } };
  const current = tradeMarkets(world), forecast = tradeMarkets(draft);
  const after = forecast.get(target), before = current.get(target);
  const own = forecast.get(from), priorOwn = current.get(from);
  const review = JSON.stringify([from, target, sector, prior, before.readinessLoss, after.readinessLoss, ...[before.pressure, after.pressure, after.competitiveness,
    after.effects.gdpGrowth, own.effects.gdpGrowth].map(n => n.toFixed(2))]);
  return { before, after, own, priorOwn, review, world: priceTrade(draft, forecast) };
}
