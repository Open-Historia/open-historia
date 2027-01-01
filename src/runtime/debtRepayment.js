/*! Open Historia — optional early principal payments. AGPL-3.0-or-later. */
const initial = Object.freeze({ enabled: false, percent: 30 });
export const validRepayment = rule => rule && typeof rule === "object" && !Array.isArray(rule) &&
  Object.keys(rule).length === 2 && Object.hasOwn(rule, "enabled") && Object.hasOwn(rule, "percent") &&
  typeof rule.enabled === "boolean" && Number.isInteger(rule.percent) && rule.percent > 0 && rule.percent <= 100;

export function repaymentPolicy(world, country) {
  const saved = world.modernDayFinance?.repayments?.[country];
  return validRepayment(saved) ? saved : initial;
}

export function repaymentReview(country, before, after) {
  return JSON.stringify([country, before.enabled, before.percent, after.enabled, after.percent]);
}

export function setRepaymentPolicy(world, country, rule, review) {
  const before = repaymentPolicy(world, country);
  if (!validRepayment(rule) || (before.enabled === rule.enabled && before.percent === rule.percent) ||
    repaymentReview(country, before, rule) !== review) return null;
  const finance = world.modernDayFinance;
  const ledger = finance?.byPolity?.[country];
  let byPolity = finance?.byPolity;
  // A new mandate must not inherit rounding credit from the previous one.
  if (ledger?.repaymentCarry) byPolity = { ...byPolity, [country]: { ...ledger, repaymentCarry: 0 } };
  return { ...world, modernDayFinance: { ...finance, version: 1, ...(byPolity && { byPolity }),
    repayments: { ...finance?.repayments, [country]: { enabled: rule.enabled, percent: rule.percent } },
  } };
}

// Use only today's surplus, once construction, debt service, treaties and
// projects have settled. The reserve already in the Treasury is untouched.
// Preserve hundredths of a cent without rounding up or prepaying a loan.
export function dailyRepayment(rule, principal, flow, carry) {
  if (!rule.enabled || principal <= 0n) return { paid: 0n, carry: 0 };
  const credit = Number.isInteger(carry) && carry >= 0 && carry < 100 ? carry : 0;
  if (flow <= 0n) return { paid: 0n, carry: credit };
  const amount = flow * BigInt(rule.percent) + BigInt(credit);
  if (amount / 100n >= principal) return { paid: principal, carry: 0 };
  return { paid: amount / 100n, carry: Number(amount % 100n) };
}
