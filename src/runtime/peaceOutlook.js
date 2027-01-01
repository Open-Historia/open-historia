/*! Open Historia — what another month of war may cost a government. AGPL-3.0-or-later. */
import { diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { armies, warProspects, isOvermatched } from "./warProspects.js";
import { factoryRegions } from "./factoryRegions.js";
import { nameKey } from "./forces/parties.js";
import { wearinessOf } from "./warWeariness.js";
import { resourceShortage, resourcesOf } from "./warResources.js";
import { normalizeBlockades } from "./naval/blockade.js";
import { peaceMargin, standingOf, TERRITORY_AS_HELD, TERRITORY_RESTORED } from "./peaceTerms.js";

const key = s => String(s ?? "").trim().toLowerCase();
const list = value => Array.isArray(value) ? value : [];
const clamp = (x, min = 0, max = 1) => Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : 0;
const signed = x => clamp(x, -1, 1);
const ratio = (a, b) => signed((a - b) / (a + b));
const onSide = (side, name) => list(side).some(member => key(member) === key(name));

// A report belongs to one war, including any partners. An ally joining
// later changes the totals. A former enemy, an old war with the same pair
// and the player's assertions in chat are never evidence about this war.
export function peaceField(world, war, country, date) {
  const sides = [war.sideA, war.sideB];
  const mine = sides.findIndex(side => onSide(side, country));
  const empty = { balance: 0, momentum: 0, casualties: 0 };
  if (mine < 0) return empty;
  const raw = world?.forcesWarLog?.[war.id];
  const log = !raw || raw.closed || (raw.opened && war.startedDate && raw.opened !== war.startedDate) ||
    (raw.sides && sides.some((side, i) => !list(side).some(member => onSide(raw.sides[i], member)))) ? {} : raw;
  const history = list(log.strength);
  const knownDate = [date, world.modernDayFinance?.byPolity?.[country]?.date].find(isCanonicalGameDate);
  const today = knownDate ?? [history.at(-1)?.[0], list(log.moments).at(-1)?.d].filter(isCanonicalGameDate).sort().at(-1);
  const age = d => today && isCanonicalGameDate(d) && (!war.startedDate || d >= war.startedDate)
    ? diffGameDays(d, today) : Infinity;
  const recent = d => age(d) >= 0 && age(d) <= 30;
  const sample = row => Array.isArray(row) && row.length >= 5 && recent(row[0]) &&
    row.slice(1, 5).every((n, i) => Number.isFinite(n) && n >= 0 && (i < 2 || n <= 100));
  const strength = row => [mine, 1 - mine].map(i => row[1 + i] * row[3 + i] / 100);
  const last = history.findLast(sample);
  const first = last && history.find(sample);
  const roster = armies(world.forces, [sides[mine], sides[1 - mine]]);
  const power = roster?.strength ?? (last ? strength(last) : null);
  const balance = roster ? ratio(...roster.ready) : power ? ratio(...power) : 0;
  const readiness = roster && power.every(n => n > 0) ? roster.ready.map((ready, i) => clamp(ready / power[i])) : null;
  let movement = 0;
  // A repeated static engagement is not an advance. Only recorded changes
  // of control count, and old gains stop carrying momentum after a month.
  for (const event of list(log.moments)) {
    if (!recent(event?.d) || (event.s !== 0 && event.s !== 1)) continue;
    const weight = event.k === "region" ? 1 : event.k === "city" ? event.capital ? 2 : .5 : 0;
    movement += weight * (event.s === mine ? 1 : -1) * (1 - age(event.d) / 31);
  }
  // The historical series records strength, not readiness. A day without
  // food must not look like the loss of a formation in the rolling trend.
  const trend = first && (first !== last || roster && knownDate > first[0]) ? ratio(...power) - ratio(...strength(first)) : 0;
  const momentum = signed(movement / 4 + trend);
  const losses = list(log.lost);
  const recorded = losses.length === 2 && losses.every(n => Number.isSafeInteger(n) && n >= 0);
  const casualties = recorded ? ratio(losses[mine], losses[1 - mine]) * clamp((losses[0] + losses[1]) / 50000) : 0;
  return { balance, momentum, casualties, power, readiness, asOf: roster ? knownDate : last?.[0],
    losses: recorded ? [losses[mine], losses[1 - mine]] : null };
}

// Estimate the alternative to a deal, never a command to sign one. Holding
// many provinces does not make an exhausted coalition invincible. Conversely
// a capable relief force or a real recovery can buy a government time.
export function peaceOutlook(world, war, country, ground, date, appraise = null) {
  const front = peaceField(world, war, country, date);
  const { balance, momentum, casualties, power } = front;
  const weariness = wearinessOf(world.warWeariness, country);
  const tired = clamp(weariness / 100);
  const enemy = list(onSide(war.sideA, country) ? war.sideB : war.sideA);
  const enemyFatigue = enemy.reduce((n, member) => n + wearinessOf(world.warWeariness, member), 0) / (100 * Math.max(1, enemy.length));
  const shortage = resourceShortage(resourcesOf(world.warResources, country));
  const blockade = normalizeBlockades(world.blockades).find(row => key(row.country) === key(country))?.pressure ?? 0;
  const budget = world.modernDayFinance?.byPolity?.[country];
  const crisis = budget?.defaulted ? 1 : budget?.distressDate ? .5 : 0;
  const lost = clamp(ground.lost), taken = clamp(ground.taken);
  const standing = standingOf(ground);
  const plants = lost && factoryRegions(world)?.nations.get(nameKey(country));
  const industryLost = plants ? clamp(plants.lost / (plants.lost + plants.product - plants.occupied)) : 0;
  // A major industrial area weighs more than an otherwise empty province.
  // Do not charge the same general territorial loss a second time.
  const bottleneck = Math.max(0, industryLost - lost);
  const costs = .10 * shortage + .09 * blockade + .08 * crisis + .055 * casualties + .12 * bottleneck;
  const initiative = .19 * balance + .17 * momentum + .08 * enemyFatigue;
  // The value of preserving a government rises rapidly near defeat. Require
  // actual home losses: poor readiness abroad is no reason to yield sovereignty.
  const danger = lost - .32 * taken - .36 * balance - .24 * momentum +
    .16 * tired + costs - .10 * enemyFatigue;
  const peril = clamp((danger - .54) / .39) * clamp((lost - .35) / .25);
  // A temporary truce conveys no title, compensation or political settlement.
  // Time usually favours the side under pressure. A costly advance can still
  // make a pause useful even to a government that expects to win.
  const recovery = front.readiness ? front.readiness[1] - front.readiness[0] : 0;
  const respite = .12 * recovery + .24 * tired + .15 * shortage + .09 * blockade + .08 * crisis +
    .08 * casualties + .08 * bottleneck - .14 * enemyFatigue - .20 * balance - .23 * momentum - .13 * standing;
  const prospects = warProspects(world, country, enemy[0], { war, ground, momentum, casualties, power });
  // An extremely poor chance can make concessions cheaper than another
  // month of fighting. It is never by itself consent to a specific clause.
  const risk = isOvermatched(prospects) ? .26 + .20 * (1 - 10 * prospects.chance) : 0;
  const outlook = { swing: signed(initiative - costs - Math.max(.22 * peril ** 2, risk)), peril, respite, appraise };
  const margin = terms => peaceMargin({ terms, country, standing, weariness, shortage, outlook });
  const suits = terms => margin(terms) >= -1e-9;
  return { ...front, prospects, ground, lost, weariness, shortage, blockade, crisis, industryLost, peril, respite, margin, suits, appraise,
    restored: suits({ territory: TERRITORY_RESTORED }), asHeld: suits({ territory: TERRITORY_AS_HELD }) };
}
