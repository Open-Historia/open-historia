/*! Open Historia - modeled fiscal read projection over validated Treasury receipts. AGPL-3.0-or-later. */
import { nationalTreasuryView } from "./nationalTreasuryView.js";
import { NATIONAL_TREASURY_UNIT } from "./nationalTreasury.js";

// Only consume canonical normalized receipts, whose dated charges and totals
// have already been reconciled by the native settlement/replay owner.
// No annualization, GDP denominator, new ledger, or state mutation.
export const modeledFiscalResult = (receipt) => {
  if (!receipt) return null;
  const revenue = BigInt(receipt.revenueMinor);
  const ordinary = BigInt(receipt.ordinaryExpenditureMinor);
  let projects = 0n, restricted = 0n, interest = 0n, principal = 0n;
  for (const charge of receipt.projectCharges) {
    projects += BigInt(charge.paidMinor);
    restricted += BigInt(charge.loanFundedMinor);
  }
  for (const charge of receipt.serviceCharges) {
    interest += BigInt(charge.interestMinor);
    principal += BigInt(charge.principalMinor);
  }
  const net = revenue - ordinary - projects - interest;
  return {
    receiptId: receipt.id, fromDate: receipt.fromDate, toDate: receipt.toDate,
    coverage: "partial", accountingUnit: NATIONAL_TREASURY_UNIT,
    revenueMinor: revenue.toString(), ordinaryExpenditureMinor: ordinary.toString(),
    projectExpenseMinor: projects.toString(), restrictedProjectFundingMinor: restricted.toString(),
    interestMinor: interest.toString(), principalMinor: principal.toString(),
    modeledNetMinor: net.toString(), cashDeltaMinor: (net + restricted - principal).toString(),
    closingCashMinor: String(receipt.closingCashMinor),
    ...(Object.hasOwn(receipt, "ordinaryDueMinor") ? {
      ordinaryDueMinor: String(receipt.ordinaryDueMinor),
      openingOrdinaryArrearsMinor: String(receipt.openingOrdinaryArrearsMinor),
      closingOrdinaryArrearsMinor: String(receipt.closingOrdinaryArrearsMinor),
    } : {}),
  };
};

// Derived totals can exceed a single canonical monetary field's bound.
// This is display only; do not broaden the native monetary input validator.
export const formatFiscalMinor = (value) => {
  if (typeof value !== "string" || !/^-?(?:0|[1-9][0-9]{0,33})$/.test(value)) return "-";
  const negative = value.startsWith("-");
  const digits = (negative ? value.slice(1) : value).padStart(3, "0");
  return (negative ? "-$" : "$") + digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + digits.slice(-2);
};

// Own government, nonshared, settled current clock. One accepted receipt only.
// This is context for judgment, never permission to spend or book money.
export const treasuryFiscalContext = (world, game, options = {}) => {
  if (options.shared || !world?.nationalTreasury?.settlement?.receipts?.length) return "";
  const view = nationalTreasuryView(world, game, options);
  if (view.status !== "settled") return "";
  const result = modeledFiscalResult(view.receipts[0]);
  if (!result) return "";
  return [
    "[Own-government modeled fiscal settlement]",
    "Latest accepted interval only; exact constant-2026 USD cents. Partial coverage, not the national annual budget balance. Project expense includes restricted loan-funded costs; interest is expense, principal is financing. Cash change is distinct from the modeled result. Already settled: do not book these flows again, infer missing fiscal coverage, annualize the result, or rewrite Treasury cash.",
    ...(Object.hasOwn(result, "ordinaryDueMinor") ? ["Ordinary expenditure is cash paid, including clearance of prior ordinary arrears. Ordinary due is newly incurred this interval. Closing modeled ordinary arrears are unpaid obligations since " + view.ordinaryArrearsSince + ", not N010 loan arrears or assessed total public debt. The modeled result is paid-basis for ordinary expenditure; unpaid obligations are not savings."] : []),
    JSON.stringify(result),
  ].join("\n");
};
