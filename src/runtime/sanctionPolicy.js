/*! Open Historia — responses by civilian governments. AGPL-3.0-or-later. */
import { industrialGoods, inputMix } from "./industrialGoods.js";
import { openingDemocracies } from "../data/modernDayDemocracy.js";
import { defendersOf } from "./alliances.js";
import { relationBetween } from "./groupParties.js";
import { humanCountriesOf } from "./humanPolities.js";
import { investmentRows, invested } from "./investmentBook.js";
import { openingName } from "./modernDayNames.js";
import { reserveHeld } from "./stockBalances.js";
import { imposedSanctions, RESERVE_DAY, stockUnits, tradeMarkets } from "./modernDayTrade.js";
import { getPoliticalProfile, politicalSystemTypeOf } from "./politicalActors.js";
import { publicRecord } from "./warMeasures.js";
import { LIVE_WAR_STATUSES, warPolityKey, warSideOf } from "./warRecord.js";

const rows = value => Array.isArray(value) ? value : [];
const unelected = new Set(["absolute_monarchy", "one_party_state", "military_regime", "theocracy",
  "revolutionary_government", "personalist_regime", "colonial_administration", "dominant_party_state"]);

// An electoral roster by itself says nothing about whether elections are
// competitive. Never infer the regime from a translated title or party name.
export function democraticGovernment(world, name) {
  const profile = getPoliticalProfile(world, name);
  const system = profile?.politicalSystem ?? world.politics?.[name]?.politicalSystem;
  if (system?.regimeCharacter) return system.regimeCharacter === "democratic";
  if (unelected.has(politicalSystemTypeOf(system))) return false;
  const representation = system?.representation;
  if (representation && representation !== "electoral" &&
      !(profile?.openingPolitics && representation === "elite_factions" && system.type === "other")) return false;
  return openingDemocracies.has(openingName(world, name));
}

const percent = n => Math.round(n * 1000) / 10;
const share = (rows, other) => rows.find(row => row.name === other);

const exposureWeights = Object.fromEntries(Object.keys(industrialGoods).map(key =>
  [key, Math.max(...Object.values(inputMix).map(mix => mix[key] || 0))]));

// Values here are shares of the issuer's own economy. A small isolated
// customer can be dependent on a minor exporter. A supplier accounting for
// all of a negligible import need should not dictate foreign policy.
function dependence(world, from, market, target, supplier, stakes, holding) {
  const gdp = world.countryStats[from].economy.gdp;
  const reserves = world.modernDayTrade?.reserves?.[from];
  const options = [];
  let revenue = 0, sales = 0;
  for (const [key, row] of Object.entries(market.rows)) {
    const shipment = share(row.suppliers, target);
    const customer = share(row.customers, target);
    sales += row.receipts;
    if (customer) revenue += customer.value;
    if (!shipment) continue;
    const demand = shipment.quantity / row.demand;
    const imports = shipment.quantity / row.bought;
    const days = reserveHeld(reserves, key) ? 0 : stockUnits(reserves, key, row) / RESERVE_DAY / demand;
    // Stored goods buy time. They cannot replace a sole producer forever.
    const sameSource = supplier.rows[key].spareExports * (1 - market.blockade);
    const optionsOpen = row.spot - sameSource >= shipment.quantity;
    const buffer = optionsOpen && days >= 30 ? .04 : 0;
    const critical = key === "food" || key === "energy";
    const concentrated = imports >= .60;
    const threshold = (critical ? .20 : .25) * (concentrated ? .40 : 1) + buffer;
    const risk = Math.max(demand / threshold, !optionsOpen && imports > .95 ? demand / .05 : 0);
    options.push({ risk, reason: "supply", key, percent: percent(demand) });
  }
  // A cheap but irreplaceable input can close an entire production line.
  // Weigh only the lost quantity that open suppliers could not cover.
  // Physical and national sales overlap. Compare their risks separately.
  let factoryRevenue = 0, factorySales = 0;
  for (const [key, row] of Object.entries(market.goods ?? {})) {
    factorySales += row.receipts;
    factoryRevenue += share(row.customers, target)?.value ?? 0;
    const exposed = row.exposed?.[target] ?? 0;
    if (exposed <= 0 || !row.demand) continue;
    const demand = exposed / row.demand;
    const lost = exposureWeights[key] * demand;
    options.push({ risk: lost / 12, reason: "supply", key, percent: percent(demand) });
  }
  const customerShare = factoryRevenue / gdp;
  const concentrated = factorySales && factoryRevenue >= .4 * factorySales;
  options.push({ risk: customerShare / (concentrated ? .008 : .025), reason: "buyer", percent: percent(customerShare) });
  // Divide receipts in dollars by GDP in dollars. Stakes are in cents.
  const sold = revenue / gdp;
  const majorBuyer = sales > 0 && revenue / sales >= .40;
  options.push({ risk: sold / (majorBuyer ? .008 : .025), reason: "buyer", percent: percent(sold) });
  const capital = (stakes.get(from) || 0) / (100 * gdp);
  options.push({ risk: capital / .005, reason: "investment", percent: percent(capital) });
  const exposure = options.sort((a, b) => b.risk - a.risk)[0];
  // Modest hysteresis keeps a country near the line from reversing its
  // decision every time a quarterly price fluctuates.
  if (exposure.risk >= (holding ? .85 : 1)) {
    const { reason, key, percent: value } = exposure;
    return { sector: "none", reason, ...(key && { key }), percent: value };
  }
  return null;
}

// Prefer actual industrial links to a symbolic prohibition. Exempt
// food from targeted sanctions. A government with no existing strategic
// trade can still bar future industrial contracts and plant investments.
function restrictedGoods(market, target) {
  return ["industry", "metals", "energy"].find(key => {
    const row = market.rows[key];
    return share(row.suppliers, target) || share(row.customers, target);
  }) ?? industrialGoods[Object.keys(market.goods ?? {}).find(key =>
    market.goods[key].exposed?.[target] > 0)]?.sector ?? "industry";
}

function investedIn(world, target) {
  const total = new Map();
  for (const row of investmentRows(world)) {
    if (!invested(row) || row.investor === row.host || (row.investor !== target && row.host !== target)) continue;
    const other = row.investor === target ? row.host : row.investor;
    total.set(other, (total.get(other) ?? 0) + row.equity);
  }
  return total;
}

function nonVoters(world, game, target, opponent, war) {
  const excluded = new Set([target, opponent, ...humanCountriesOf(game)]);
  for (const p of rows(world.puppets)) {
    if (p?.status === "active" && ["satellite", "protectorate"].includes(p.kind)) excluded.add(p.puppet);
  }
  for (const w of [...rows(world.wars), war]) {
    if (!LIVE_WAR_STATUSES.has(w?.status) || !warSideOf(w, target)) continue;
    for (const n of [...rows(w.sideA), ...rows(w.sideB)]) excluded.add(n);
  }
  return new Set([...excluded].map(warPolityKey));
}

const score = (world, country, other) => {
  const tie = relationBetween(world, country, other);
  return publicRecord(tie) && Number.isFinite(tie.score) ? tie.score : 0;
};

// All governments judge the same market before a wave of decisions.
// Restore previously blocked bids in this comparison. Without them the
// country could forget that it needed a supplier just because it cut ties.
export function baselineMarkets(world) {
  return tradeMarkets(world.modernDayTrade?.responses?.length
    ? { ...world, modernDayTrade: { ...world.modernDayTrade, responses: [] } } : world);
}

export function responsesFor(world, game, target, opponent, { war, markets, previous = [] } = {}) {
  const available = markets ?? baselineMarkets(world);
  if (!available.has(target) || !available.has(opponent)) return [];
  const exclude = nonVoters(world, game, target, opponent, war);
  const stakes = investedIn(world, target);
  const old = new Map(previous.map(row => [row.from, row]));
  const fixed = new Set(imposedSanctions(world).filter(s => s.target === target).map(s => s.from));
  // Do not reveal private promises or relations through a public reason.
  const visible = { agreements: rows(world.agreements).filter(publicRecord), institutions: {
    byId: Object.fromEntries(Object.entries(world.institutions?.byId ?? {})
      .filter(([, i]) => publicRecord(i) && publicRecord(i.charter ?? {}))
      .map(([id, i]) => [id, { ...i, members: rows(i.members).filter(publicRecord) }])) } };
  const friends = name => new Set(defendersOf(visible, name).map(row => warPolityKey(row.ally)));
  const support = friends(opponent), aligned = friends(target);
  const choices = [];
  for (const [from, market] of available) {
    const id = warPolityKey(from);
    if (exclude.has(id) || fixed.has(from) || !democraticGovernment(world, from)) continue;
    const warning = dependence(world, from, market, target, available.get(target), stakes, old.get(from)?.sector === "none");
    if (warning) choices.push({ from, ...warning });
    else if (!aligned.has(id) && (support.has(id) || score(world, from, opponent) - score(world, from, target) >= 60)) {
      choices.push({ from, sector: "all", reason: support.has(id) ? "defence" : "ties" });
    } else choices.push({ from, sector: restrictedGoods(market, target), reason: "attack" });
  }
  return choices;
}
