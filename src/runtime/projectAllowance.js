/*! Open Historia — optional spending limit for ordinary projects. AGPL-3.0-or-later. */
import { gameDateDayNumber } from "./gameDates.js";

export const openingAccountId = "modern-day-2016:opening-cash:";
export const managedPublicAccount = account => account?.source?.kind === "scenario" && account.source.id?.startsWith(openingAccountId)
  && !account.monthlyCashFlows && !account.openingAssessment && !account.budgetComposition;

export const validProjectLimit = limit => limit === null || (Number.isSafeInteger(limit) && limit >= 0);

// undefined keeps the scenario's own rules. A managed treasury has no
// aggregate ceiling until the player sets one. Zero is an explicit freeze.
export function projectLimit(world, owner) {
  if (world?.builtInMap !== "modern-day-world-2026-10-v1" || world.projectFundingMode === "nonmonetary"
      || world.nationalTreasury?.settlement || world.startingStatBaselines || world.customStatGrowthRules?.length
      || world.countryStats?.[owner]?.customStats || world.countryStats?.[owner]?.continuity?.progressionBlocked) return undefined;
  const account = world.nationalTreasury?.accounts?.find(a => a.owner === owner);
  if (!managedPublicAccount(account)) return undefined;
  const limit = world.modernDayFinance?.projectLimits?.[owner] ?? null;
  return validProjectLimit(limit) ? limit : undefined;
}

export function previewProjectLimit(world, owner, limit) {
  const prior = projectLimit(world, owner);
  if (prior === limit) return world;
  if (prior === undefined || !validProjectLimit(limit)) return null;
  const ledger = world.modernDayFinance;
  const projectLimits = { ...ledger?.projectLimits };
  if (limit === null) delete projectLimits[owner];
  else projectLimits[owner] = limit;
  return { ...world, modernDayFinance: { ...ledger, version: 1, projectLimits } };
}

// Split exact cents across a repeating 30-day cycle. Every consecutive
// 30 days has the same ceiling, including periods split by saves and skips.
// Unused authority never becomes cash or carries over to another day.
export function dailyProjectLimit(limit, date) {
  const phase = ((gameDateDayNumber(date) % 30) + 30) % 30;
  const cents = BigInt(limit), day = BigInt(phase);
  return cents * (day + 1n) / 30n - cents * day / 30n;
}
