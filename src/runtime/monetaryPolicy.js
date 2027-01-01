/*! Open Historia — Modern Day central banks. AGPL-3.0-or-later. */
import { openingName } from "./modernDayNames.js";
import { openingFigures } from "../../server/modernDayEconomyData.js";
import { addGameMonths, diffGameDays } from "./gameDates.js";
import { openingPolicyRates, discountEstimates } from "./openingPolicyRates.js";

export const MIN_POLICY_RATE = -10;
export const MAX_POLICY_RATE = 35;
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const round = x => Number(x.toFixed(6));
const validRate = value => Number.isFinite(value) && value >= MIN_POLICY_RATE && value <= MAX_POLICY_RATE
  && Number(value.toFixed(3)) === value;
export const validBank = value => value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === 2 && typeof value.automatic === "boolean" && validRate(value.rate);

export function openingRate(country) {
  const reported = openingPolicyRates[country] ?? discountEstimates[country];
  if (Number.isFinite(reported)) return reported;
  const inflation = openingFigures[country]?.native?.inflation;
  return Number.isFinite(inflation) ? clamp(Math.round((inflation + 1) * 4) / 4, -1, 25) || 0 : 3;
}

export function bankFor(world, country) {
  const saved = world.modernDayFinance?.banks?.[country];
  return validBank(saved) ? saved : { rate: openingRate(openingName(world, country)), automatic: false };
}

export const estimatedRate = (country, bank) => !Object.hasOwn(openingPolicyRates, country) && bank.rate === openingRate(country);

export const sameBank = (a, b) => a.rate === b.rate && a.automatic === b.automatic;

export function previewBank(world, country, bank) {
  if (!validBank(bank)) return null;
  if (sameBank(bank, bankFor(world, country))) return world;
  const ledger = world.modernDayFinance;
  return { ...world, modernDayFinance: { ...ledger, version: 1, banks: { ...ledger?.banks, [country]: { ...bank } } } };
}

// The opening budget already includes interest. Only the difference from
// the country's opening stance changes its sovereign coupon. Express the
// difference in basis points, keeping separate project contracts intact.
export const policySpread = (country, bank) => Math.round((bank.rate - openingRate(country)) * 33);

// Sum thousandths of a percentage point times days. Switching on the
// last day cannot buy a whole quarter of lower inflation. Splitting a skip
// at a delivery, peace or save boundary yields the same weighted rate.
export function accruePolicy(previous, rate, days) {
  const prior = Number.isInteger(previous?.days) && previous.days > 0 && previous.days <= 92 &&
    Number.isSafeInteger(previous.points) && previous.points >= previous.days * MIN_POLICY_RATE * 1000 &&
    previous.points <= previous.days * MAX_POLICY_RATE * 1000;
  return {
    days: days + (prior ? previous.days : 0),
    points: Math.round(rate * 1000) * days + (prior ? previous.points : 0),
  };
}

// A bounded adjustment to the existing simulation, once per quarter.
// Supply shocks, wars, fiscal choices and the underlying growth path remain
// in the live sheet. The transitory demand effects fade over later reviews.
export function reviewBank(economy, bank, accrued, date, burden, previous) {
  const inflation = Number.isFinite(economy.inflation) ? economy.inflation : 2;
  const growth = Number.isFinite(economy.gdpGrowth) ? economy.gdpGrowth : 2;
  const jobs = Number.isFinite(economy.unemployment) ? economy.unemployment : 5;
  const neutral = clamp(2.5 + .72 * (inflation - 2) + .1 * clamp(growth - 2, -5, 5)
    - .07 * clamp(jobs - 5, -5, 10), -5, 28);
  const average = accrued.days > 0 ? accrued.points / (1000 * accrued.days) : bank.rate;
  const weight = clamp(accrued.days / diffGameDays(addGameMonths(date, -3), date), 0, 1);
  const gap = clamp(average - neutral, -12, 12);
  const brake = 1 - clamp((burden - 15) / 80, 0, .5);
  const next = { ...economy };
  const adjust = (key, delta, min, max) => {
    if (!Number.isFinite(economy[key])) return 0;
    next[key] = round(clamp(economy[key] + weight * delta, min, max));
    return round(next[key] - economy[key]);
  };
  const carry = key => Number.isFinite(previous?.[key]) ? clamp(previous[key], -4, 4) : 0;
  const prices = -gap * .18 * (gap > 0 ? brake : 1) - (inflation - 2) * .14;
  adjust("inflation", clamp(prices, -3, 3), -100, 1000);
  const output = carry("output"), employment = carry("employment");
  const effects = {
    output: round(output + adjust("gdpGrowth", -.08 * gap - .5 * output, -99.99, 100)),
    employment: round(employment + adjust("unemployment", .045 * gap - .5 * employment, 0, 100)),
  };
  // A severe slump or large debt burden discourages
  // aggressive tightening. A human governor can always choose a fixed rate.
  const goal = neutral + clamp(.35 * (inflation - 2), -2, 4)
    - clamp((burden - 20) / 15, 0, 2) - clamp(-growth / 5, 0, 1);
  // Target a quarter-point directly. The old rate, including any fractional
  // starting rate, only affects the economy through days already accrued.
  const automaticRate = clamp(Math.round(goal * 4) / 4, MIN_POLICY_RATE, MAX_POLICY_RATE);
  return { economy: next, effects, average: round(average), neutral: round(neutral), automaticRate };
}

// The preview holds all other conditions constant. Only the remaining
// days use the proposed rate. The same calculation runs at settlement.
export function bankOutlook(country, bank, economy, date, nextDate, burden, last) {
  const days = Math.max(0, diffGameDays(date, nextDate));
  const accrued = accruePolicy(last?.accrued, bank.rate, days);
  const { economy: projection, average, neutral, automaticRate } =
    reviewBank(economy, bank, accrued, nextDate, burden, last?.effects);
  return { ...bank, estimated: estimatedRate(country, bank),
    projection, average, neutral, automaticRate };
}
