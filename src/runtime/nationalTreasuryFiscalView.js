/*! Open Historia - modeled fiscal read projection over validated Treasury receipts. AGPL-3.0-or-later. */
import { formatEconomicDisplayMinor } from "./economicDisplayCurrency.js";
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
  let exceptionalIncome = 0n, exceptionalExpense = 0n;
  for (const row of receipt.exceptionalTransactions ?? []) {
    const delta = BigInt(row.deltaMinor);
    if (delta > 0n) exceptionalIncome += delta;
    else exceptionalExpense -= delta;
  }
  const reparationIncome=BigInt(receipt.reparationIncomeMinor??0),reparationExpenditure=BigInt(receipt.reparationExpenditureMinor??0);
  const agreementIncome=BigInt(receipt.agreementIncomeMinor??0),agreementExpenditure=BigInt(receipt.agreementExpenditureMinor??0);
  const net = revenue + exceptionalIncome + reparationIncome + agreementIncome - ordinary - projects - interest - exceptionalExpense - reparationExpenditure - agreementExpenditure;
  return {
    receiptId: receipt.id, fromDate: receipt.fromDate, toDate: receipt.toDate,
    coverage: "partial", accountingUnit: NATIONAL_TREASURY_UNIT,
    revenueMinor: revenue.toString(), ordinaryExpenditureMinor: ordinary.toString(),
    projectExpenseMinor: projects.toString(), restrictedProjectFundingMinor: restricted.toString(),
    interestMinor: interest.toString(), principalMinor: principal.toString(),
    modeledNetMinor: net.toString(), cashDeltaMinor: (net + restricted - principal).toString(),
    closingCashMinor: String(receipt.closingCashMinor),
    ...(Object.hasOwn(receipt,"reparationIncomeMinor")?{reparationIncomeMinor:reparationIncome.toString(),reparationExpenditureMinor:reparationExpenditure.toString()}:{}),
    ...(Object.hasOwn(receipt,"agreementIncomeMinor")?{agreementIncomeMinor:agreementIncome.toString(),agreementExpenditureMinor:agreementExpenditure.toString()}:{}),
    ...(receipt.exceptionalTransactions?.length ? {
      exceptionalIncomeMinor: exceptionalIncome.toString(), exceptionalExpenditureMinor: exceptionalExpense.toString(),
    } : {}),
    ...(Object.hasOwn(receipt, "ordinaryDueMinor") ? {
      ordinaryDueMinor: String(receipt.ordinaryDueMinor),
      openingOrdinaryArrearsMinor: String(receipt.openingOrdinaryArrearsMinor),
      closingOrdinaryArrearsMinor: String(receipt.closingOrdinaryArrearsMinor),
    } : {}),
  };
};

// Gross cash flows for the latest accepted interval. Restricted Project
// costs are displayed separately, not counted as unrestricted cash outflow.
// A boundary payment on the closing date is a separate accepted transaction.
export function fiscalCashBreakdown(result){
  if(!result)return null;
  const row=(kind,value)=>({kind,amountMinor:String(value??0)});
  const income=[row("revenue",result.revenueMinor),row("exceptionalIncome",result.exceptionalIncomeMinor),
    row("reparationIncome",result.reparationIncomeMinor),row("agreementIncome",result.agreementIncomeMinor)];
  const expenditure=[row("ordinary",result.ordinaryExpenditureMinor),
    row("project",BigInt(result.projectExpenseMinor)-BigInt(result.restrictedProjectFundingMinor)),
    row("interest",result.interestMinor),row("principal",result.principalMinor),
    row("exceptionalExpenditure",result.exceptionalExpenditureMinor),row("reparationExpenditure",result.reparationExpenditureMinor),
    row("agreementExpenditure",result.agreementExpenditureMinor)];
  const sum=rows=>rows.reduce((n,r)=>n+BigInt(r.amountMinor),0n);
  return {fromDate:result.fromDate,toDate:result.toDate,income,expenditure,
    incomeMinor:sum(income).toString(),expenditureMinor:sum(expenditure).toString(),
    cashDeltaMinor:(sum(income)-sum(expenditure)).toString(),restrictedProjectFundingMinor:result.restrictedProjectFundingMinor,
    ordinaryDueMinor:result.ordinaryDueMinor??null,closingOrdinaryArrearsMinor:result.closingOrdinaryArrearsMinor??null};
}

// Derived totals can exceed a single canonical monetary field's bound.
// This is display only; do not broaden the native monetary input validator.
export const formatFiscalMinor = (value, displayCurrency = "USD") =>
  typeof value === "string" && /^-?(?:0|[1-9][0-9]{0,33})$/.test(value)
    ? formatEconomicDisplayMinor(value, displayCurrency) : "\u2014";

// Own government, nonshared, settled current clock. One accepted receipt only.
// This is context for judgment, never permission to spend or book money.
export const treasuryFiscalContext = (world, game, options = {}) => {
  if (options.shared || options.unseen || !world?.nationalTreasury?.settlement?.receipts?.length) return "";
  const view = nationalTreasuryView(world, game, options);
  if (view.status !== "settled") return "";
  const result = modeledFiscalResult(view.receipts[0]);
  if (!result) return "";
  return [
    "[Own-government modeled fiscal settlement]",
    "Latest accepted interval and current/scheduled rates; exact constant-2026 USD cents. currentMonthlyCashFlows are per 30 days; pending rates are not active until their effectiveDate. Partial coverage, not the national annual budget balance. Project expense includes restricted loan-funded costs; interest is expense, principal is financing. Cash change is distinct from the modeled result. Already settled: do not book these flows again, infer missing fiscal coverage, annualize the result, or rewrite Treasury cash.",
    ...(Object.hasOwn(result, "ordinaryDueMinor") ? ["Ordinary expenditure is cash paid, including clearance of prior ordinary arrears. Ordinary due is newly incurred this interval. Closing modeled ordinary arrears are unpaid obligations since " + view.ordinaryArrearsSince + ", not N010 loan arrears or assessed total public debt. The modeled result is paid-basis for ordinary expenditure; unpaid obligations are not savings."] : []),
    ...(result.exceptionalIncomeMinor !== undefined ? ["One-off income/expenditure are accepted domestic non-financing cash movements, not recurring rates or a second Project/loan payment."] : []),
    ...(result.reparationIncomeMinor !== undefined ? ["Reparation income and expenditure are actual paid cash movements, not newly accrued obligations or an additional debt adjustment. An external recipient has no assessed Treasury balance. Incoming payments from modeled foreign funding are debt-financed under the legacy macro assumption, not verified foreign liquidity."] : []),
    ...(result.agreementIncomeMinor!==undefined?["Agreement payments in this interval are actual collection of previously accepted obligations. New effects booked at the accepted boundary are separate from the interval. Do not book these amounts again."]:[]),
    JSON.stringify({...result,currentMonthlyCashFlows:view.monthlyCashFlows,pendingRates:view.pendingRates.slice(0,8).map(({effectiveDate,monthlyCashFlows})=>({effectiveDate,monthlyCashFlows})),omittedPendingRates:Math.max(0,view.pendingRates.length-8)}),
  ].join("\n");
};
