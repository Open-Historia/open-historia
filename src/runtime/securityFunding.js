/*! Open Historia — security spending and service capability. AGPL-3.0-or-later. */
export const SECURITY_MIN = 50;
export const SECURITY_MAX = 160;
const days = 30;
const valid = n => Number.isInteger(n) && n >= SECURITY_MIN && n <= SECURITY_MAX;
const history = row => Array.isArray(row) && row.length === days && row.every(valid) ? row : null;

// Only settled budgets count. One long jump and the same number of
// single days leave identical funding. At ordinary provision no country
// needs a history in its save. Older campaigns start at that provision.
export function accrueSecurity(historyIn, allocation, elapsed) {
  const prior = history(historyIn);
  const target = valid(allocation) ? allocation : 100;
  if (!prior && target === 100) return undefined;
  const n = Math.min(days, Math.max(0, Math.trunc(elapsed) || 0));
  const result = [...(prior ?? Array(days).fill(100)).slice(n), ...Array(n).fill(target)];
  return result.every(value => value === 100) ? undefined : result;
}

export function securityProvision(world, polity) {
  if (world?.builtInMap !== "modern-day-world-2026-10-v1" || world.startingStatBaselines ||
      world.projectFundingMode === "nonmonetary" || world.customStatGrowthRules?.length) return null;
  const entries = world.modernDayFinance?.byPolity;
  if (!entries || !polity) return 100;
  const name = String(polity).trim();
  const match = Object.hasOwn(entries, name) ? name : Object.keys(entries).find(key => key.toLowerCase() === name.toLowerCase());
  const paid = history(entries[match]?.securityFunding);
  return paid ? paid.reduce((sum, n) => sum + n, 0) / days : 100;
}

// Diminishing returns. Keep the underlying rating (including upgrades and
// edits) intact. Returning to normal funding restores exactly that rating.
export const fundedService = (base, provision) => Math.min(100, Math.round(base * Math.sqrt((provision ?? 100) / 100)));
