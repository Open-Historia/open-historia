/*! Open Historia — consequences on a national scale. AGPL-3.0-or-later. */
import { policyFor } from "./budgetPolicy.js";
import { defendersOf } from "./alliances.js";
import { relationBetween } from "./groupParties.js";
import { addGameDays } from "./gameDates.js";
import { modernDayFinanceView } from "./modernDayFinance.js";
import { LIVE_WAR_STATUSES, warPolityName } from "./warRecord.js";
import { CRISIS_DAYS, deterrentOf, nuclearDecision, recordNuclearDecision } from "./nuclearPolicy.js";
import { resourcesOf } from "./warResources.js";
import { wearinessOf } from "./warWeariness.js";
import { rebuilding, sanctionsOf, tradeEnabled, tradeMarkets, tradingCountry } from "./modernDayTrade.js";

const adjusted = (before, change) => [before, Math.max(0, Math.min(100, Math.round((before + change) * 10) / 10))];

export const restraintStanding = { honored: 2, broken: -8 };
export const restraintTerms = "Both countries renounce nuclear use against each other for six months. This does not end a war.";
export const emergencyMeasures = "Emergency sanctions until peace or for up to 90 days";

export const policyLabels = {
  standDown: "Reserve stood down", restore: "Reserve reactivated",
  move: "Reserve transfer ordered", dispatch: "Flight ordered", recall: "Flight cancelled",
  withdraw: "No first-use pledge withdrawn", pledge: "No first use pledged",
  reduce: "Arsenal reduced", accord: "Mutual nuclear restraint", relief: "Emergency civilian aid",
  disarm: "Nuclear disarmament", use: "Nuclear weapons used", exchange: "Nuclear exchange",
};

// Up to three non-belligerent economies respond. Keep existing measures
// (including a narrower embargo), allies, subjects and trade commitments.
function restrictions(world, actor, target, date, warId) {
  if (!tradingCountry(world, actor)) return [];
  const excluded = new Set([actor, target, ...defendersOf(world, actor).map(row => row.ally)]);
  for (const war of world.wars ?? []) {
    if (!LIVE_WAR_STATUSES.has(war.status)) continue;
    const parties = [...war.sideA ?? [], ...war.sideB ?? []].map(warPolityName);
    if (parties.includes(actor) || parties.includes(target)) for (const party of parties) excluded.add(party);
  }
  for (const row of world.puppets ?? []) {
    if (row.status !== "active") continue;
    excluded.add(row.puppet);
    if (row.puppet === actor) excluded.add(row.overlord);
  }
  for (const row of world.agreements ?? []) {
    if (row.status !== "active" || !row.parties?.includes(actor) ||
        !["alliance", "mutual_defense", "guarantee", "trade_economic", "military_cooperation"].includes(row.type)) continue;
    for (const party of row.parties) excluded.add(party);
  }
  for (const row of sanctionsOf(world)) if (row.target === actor) excluded.add(row.from);
  const friends = new Set(defendersOf(world, target).map(row => row.ally));
  // Existing alliances and the two bilateral relationships can outweigh
  // economic size. Re-evaluate the exact list before posting any change.
  const stance = name => (friends.has(name) ? 160 : 0) +
    (relationBetween(world, target, name)?.score || 0) - (relationBetween(world, actor, name)?.score || 0);
  const weight = name => 10 * Math.log10(Math.max(1, world.countryStats[name].economy.gdp)) + stance(name);
  const until = addGameDays(date, CRISIS_DAYS);
  return Object.keys(world.countryStats).filter(name => !excluded.has(name) && tradingCountry(world, name))
    .filter(name => stance(name) > -60)
    .map(name => ({ name, weight: weight(name) }))
    .sort((a, b) => b.weight - a.weight || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).slice(0, 3)
    .map(({ name: from }) => ({ from, target: actor, sector: "all", date, until, origin: "nuclear-crisis", warId, opponent: target }));
}

export const deterrenceCost = (world, country, date) =>
  modernDayFinanceView(world, country, date)?.allocation?.military?.nuclear ?? null;

// Temporary national losses depend on existing conditions. Health and
// social provision absorb part of the disruption. Infrastructure and
// import dependence determine the number of ordinary repair projects.
function disruption(world, country, market) {
  if (!market) return { stability: 16, weariness: 28, supplies: 30, damage: 20 };
  const { health, welfare, works } = policyFor(world, country);
  const strain = wearinessOf(world.warWeariness, country);
  const support = Math.max(-5, Math.min(5, Math.round(
    (health - 100) / 22 + (welfare - 100) / 35 + ((world.countryStats[country]?.stability ?? 65) - 65) / 20 - strain / 25)));
  const capacity = (market.independence - 60) + (works - 100) * .55 - market.shortage * .4;
  const supplies = 30 - Math.max(-10, Math.min(10, Math.round(capacity / 5)));
  return { stability: 16 - support, weariness: 28 - support, supplies, damage: capacity < -25 ? 30 : capacity > 30 ? 10 : 20 };
}

// Show the *applied* changes, bounded by the country's current ratings.
// Custom scenarios do not acquire a budget or a new indicator by accident.
export function nuclearReview(world, game, scenarioId, choice, air = null) {
  const decision = nuclearDecision(world, game, choice, air);
  if (!decision) return null;
  const { actor, target, action, exchange } = decision;
  if (["move", "dispatch", "recall"].includes(action)) return { ...decision, effects: [], controls: [], relations: [],
    review: JSON.stringify([scenarioId, decision.review]) };
  const trade = tradeEnabled(world, { game, scenarioId });
  const controls = trade && action === "use" ? restrictions(world, actor, target, decision.date, decision.warId) : [];
  let relief = null, upkeep = null;
  if (action === "relief") {
    if (!trade || !tradingCountry(world, actor)) return null;
    const budget = modernDayFinanceView(world, actor, decision.date);
    const cost = Math.max(1, Math.round(world.countryStats[actor].economy.gdp * .05)); // 0.05% of annual GDP, in cents
    if (!budget?.canEditCash || !Number.isSafeInteger(cost)) return null;
    relief = { cost: String(cost), available: budget.cashMinor, affordable: BigInt(budget.cashMinor) >= BigInt(cost) };
  }
  const changed = recordNuclearDecision(world.nuclearPolicy, decision);
  const after = { ...world, nuclearPolicy: changed };
  if (trade && !["relief", "accord"].includes(action)) {
    const before = deterrenceCost(world, actor, decision.date);
    if (before != null) upkeep = [before, deterrenceCost(after, actor, decision.date)];
  }
  const relations = [];
  if (target) {
    for (const other of [target, ...controls.map(row => row.from)]) {
      const current = relationBetween(world, actor, other)?.score || 0;
      const shift = action === "accord" ? 5 : other === target ? -30 : -10;
      relations.push({ other, current, next: Math.max(-100, Math.min(100, current + shift)) });
    }
  }
  const markets = action === "use" && trade ? tradeMarkets(world) : null;
  const effects = [actor, target].filter(Boolean).map(country => {
    const sheet = world.countryStats?.[country];
    const rep = world.internationalReputation?.[country] ?? sheet?.indices?.internationalReputation;
    const change = { country };
    const before = deterrentOf(world, country)?.reserve;
    const next = deterrentOf(after, country)?.reserve;
    if (before !== next) change.reserve = [before, next];
    const shift = { withdraw: -5, disarm: 5, reduce: 1, use: -25 }[action];
    if (country === actor && shift) change.reputation = adjusted(Number.isFinite(rep) ? rep : 50, shift);
    if (action === "relief") {
      if (Number.isFinite(sheet.stability)) change.stability = adjusted(sheet.stability, 5);
      change.weariness = adjusted(wearinessOf(world.warWeariness, country), -8);
    }
    if (action !== "use") return change;
    const hit = country === target || exchange;
    const loss = hit ? disruption(world, country, markets?.get(country)) : null;
    if (Number.isFinite(sheet?.stability) && !sheet.customStats && !sheet.continuity?.progressionBlocked) {
      change.stability = adjusted(sheet.stability, hit ? -loss.stability : -6);
    }
    change.weariness = adjusted(wearinessOf(world.warWeariness, country), hit ? loss.weariness : 18);
    change.resources = adjusted(resourcesOf(world.warResources, country), hit ? -loss.supplies : -10);
    if (hit && trade && tradingCountry(world, country)) {
      change.reconstruction = adjusted(rebuilding(world.modernDayTrade, country), loss.damage);
    }
    return change;
  });
  const review = JSON.stringify([scenarioId, decision.review, effects, controls, relations, relief, upkeep]);
  return { ...decision, effects, controls, relations, relief, upkeep, review };
}
