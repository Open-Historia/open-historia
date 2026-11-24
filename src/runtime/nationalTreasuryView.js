/*! Open Historia - read-only Treasury presentation over canonical normalized World. AGPL-3.0-or-later. */
import { buildOwnerAliasMap, createOwnerResolver, toCountryName } from "./ownerNames.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { projectFundingMode } from "./projectEngine.js";
import { treasuryOpeningContext } from "./nationalTreasuryOpening.js";

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const validMinor = (value) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
  || (typeof value === "string" && /^(?:0|[1-9][0-9]{0,29})$/.test(value));
export const formatTreasuryMinor = (value) => {
  if (!validMinor(value)) return "—";
  const digits = String(value).padStart(3, "0");
  return "$" + digits.slice(0,-2).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + digits.slice(-2);
};
export const parseTreasuryMajorInput = (text) => {
  if (typeof text !== "string" || !/^\d{1,28}(?:\.\d{1,2})?$/.test(text.trim())) {
    throw new Error("Treasury: enter an exact nonnegative USD amount with at most two decimal places.");
  }
  const [whole,fraction=""] = text.trim().split(".");
  const minor = BigInt(whole)*100n + BigInt(fraction.padEnd(2,"0"));
  return minor <= MAX_SAFE ? Number(minor) : minor.toString();
};

// Input MUST be a canonical World read from the native normalization boundary.
// Receipt closing cash has already been verified by deterministic replay there;
// don't replay the entire daily ledger a second time for each card. No new
// authoritative balance, no projection or foreign-account disclosure.
export const nationalTreasuryView = (world, game, { target = game?.country, shared = false } = {}) => {
  if (projectFundingMode(world) === "nonmonetary") return { status: "nonmonetary" };
  const resolve = createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
  const actor = resolve(toCountryName(game?.country));
  const owner = resolve(toCountryName(target));
  if (shared || !actor || owner !== actor || !isCanonicalGameDate(game?.gameDate)) return { status: "unavailable" };
  const treasury = world?.nationalTreasury;
  const account = treasury?.accounts?.find((entry) => entry.owner === actor);
  if (!account) {
    try {
      treasuryOpeningContext({ world, game, shared });
      return { status: "unavailable", openingAvailable: true, openingOwner: actor };
    } catch { return { status: "unavailable" }; }
  }
  const base = { owner: actor, accountingUnit: treasury.accountingUnit, source: account.source,
    ...(account.openingAssessment ? { openingAssessment: account.openingAssessment } : {}) };
  if (!treasury.settlement) return {
    ...base, status: "opening", asOfDate: account.cashAsOfDate, liquidCashMinor: account.liquidCashMinor,
    monthlyCashFlows: account.monthlyCashFlows ?? null, pendingRates: [], receipts: [],
  };
  const receipts = treasury.settlement.receipts.filter((receipt) => receipt.owner === actor).slice(-12).reverse();
  const last = receipts[0];
  const asOfDate = last?.toDate ?? account.cashAsOfDate;
  const liquidCashMinor = last?.closingCashMinor ?? account.liquidCashMinor;
  const schedule = (treasury.settlement.rateAmendments ?? []).filter((entry) => entry.owner === actor);
  const pendingRates = schedule.filter((entry) => compareGameDates(entry.effectiveDate, asOfDate) > 0);
  const activeRate = schedule.filter((entry) => compareGameDates(entry.effectiveDate, asOfDate) <= 0).at(-1);
  return {
    ...base, status: asOfDate === game.gameDate ? "settled" : "clock-mismatch",
    asOfDate, liquidCashMinor, monthlyCashFlows: activeRate?.monthlyCashFlows ?? account.monthlyCashFlows,
    activeRate: activeRate ?? null, pendingRates, receipts,
    ...(Object.hasOwn(last ?? {}, "closingOrdinaryArrearsMinor") ? {
      ordinaryArrearsMinor: last.closingOrdinaryArrearsMinor,
      ordinaryArrearsSince: treasury.settlement.ordinaryArrearsSince,
    } : {}),
  };
};
