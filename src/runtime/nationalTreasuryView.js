/*! Open Historia - read-only Treasury presentation over canonical normalized World. AGPL-3.0-or-later. */
import { buildOwnerAliasMap, createOwnerResolver, toCountryName } from "./ownerNames.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { peaceObligations } from "./peacePayments.js";
import { projectFundingMode } from "./projectEngine.js";
import { formatEconomicDisplayMinor } from "./economicDisplayCurrency.js";
import { treasuryOpeningContext } from "./nationalTreasuryOpening.js";
import { budgetCompositionView } from "./treasuryBudgetComposition.js";
import { fiscalTreasuryReplay } from "./nationalTreasurySettlement.js";
import { recordedReparationClaims,treasuryReparationAccountId } from "./treasuryReparationPeriod.js";

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const validMinor = (value) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
  || (typeof value === "string" && /^(?:0|[1-9][0-9]{0,29})$/.test(value));
export const formatTreasuryMinor = (value, displayCurrency = "USD") =>
  validMinor(value) ? formatEconomicDisplayMinor(value, displayCurrency) : "\u2014";
export const parseTreasuryMajorInput = (text) => {
  if (typeof text !== "string" || !/^\d{1,28}(?:\.\d{1,2})?$/.test(text.trim())) {
    throw new Error("Treasury: enter an exact nonnegative USD amount with at most two decimal places.");
  }
  const [whole,fraction=""] = text.trim().split(".");
  const minor = BigInt(whole)*100n + BigInt(fraction.padEnd(2,"0"));
  return minor <= MAX_SAFE ? Number(minor) : minor.toString();
};

// A read-only scale check, not a budget cap: fictional governments can have
// unusual fiscal arrangements. The accounting year here is twelve 30-day rates.
export const treasuryOpeningFiscalShares = account => {
  const gdp = account?.openingAssessment?.macroContext?.gdp;
  const rates = account?.monthlyCashFlows;
  if (!Number.isFinite(gdp) || gdp <= 0 || !validMinor(rates?.revenueMinor) || !validMinor(rates?.ordinaryExpenditureMinor)) return null;
  return { revenue: Number(rates.revenueMinor)*12/gdp, expenditure: Number(rates.ordinaryExpenditureMinor)*12/gdp };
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
  if (!treasury.settlement) {
    const reparationObligations = peaceObligations(world, actor);
    return {
      ...(reparationObligations.length ? { reparationObligations } : {}),
      ...base, status: "opening", asOfDate: account.cashAsOfDate, liquidCashMinor: account.liquidCashMinor,
      monthlyCashFlows: account.monthlyCashFlows ?? null, pendingRates: [], receipts: [],
      ...(account.monthlyCashFlows?{budgetComposition:budgetCompositionView(account,null,account.cashAsOfDate)}:{}),
    };
  }
  const receipts = treasury.settlement.receipts.filter((receipt) => receipt.owner === actor).slice(-12).reverse();
  const last = receipts[0];
  const asOfDate = last?.toDate ?? account.cashAsOfDate;
  // Boundary payments are accepted at the same date, outside ordinary period
  // receipts. Read the actual replayed balance, never the preceding close.
  const needsReplay = Boolean(treasury.settlement.agreementBoundaries?.length || treasury.settlement.marketDraws?.length);
  const replayed = needsReplay ? fiscalTreasuryReplay(treasury) : null;
  const liquidCashMinor = replayed
    ? replayed.balances.find(row=>row.owner===actor).liquidCashMinor
    : last?.closingCashMinor ?? account.liquidCashMinor;
  const schedule = (treasury.settlement.rateAmendments ?? []).filter((entry) => entry.owner === actor);
  const pendingRates = schedule.filter((entry) => compareGameDates(entry.effectiveDate, asOfDate) > 0);
  const activeRate = schedule.filter((entry) => compareGameDates(entry.effectiveDate, asOfDate) <= 0).at(-1);
  const claims=recordedReparationClaims(treasury);
  const ownId=claims.length?treasuryReparationAccountId(account):null;
  const names=new Map(claims.length?treasury.accounts.map(a=>[treasuryReparationAccountId(a),a.owner]):[]);
  const reparationObligations=claims.filter(c=>(c.payer===ownId||c.receiver===ownId)&&(c.elapsedDays<c.days||c.arrearsMinor!=="0"))
    .map(c=>({id:c.id,...(c.sourceWarId?{warId:c.sourceWarId}:{}),direction:c.payer===ownId?"payable":"receivable",
      counterparty:names.get(c.payer===ownId?c.receiver:c.payer)??resolve(c.payer===ownId?c.externalReceiver:c.externalPayer),
      ...(c.externalReceiver!==undefined?{externalRecipient:true}:{}),
      ...(c.externalPayer!==undefined?{modeledForeignFunding:true}:{}),
      since:c.since,days:c.days,elapsedDays:c.elapsedDays,shareBps:c.shareBps,arrearsMinor:c.arrearsMinor}));
  const agreementProgress=treasury.settlement.agreementBoundaries?.length?replayed.agreementProgress:null;
  const agreementNames=new Map(agreementProgress?.outstanding.size?treasury.accounts.map(a=>[treasuryReparationAccountId(a),a.owner]):[]);
  const ownAgreementId=agreementProgress?.outstanding.size?treasuryReparationAccountId(account):null;
  const agreementObligations=[...(agreementProgress?.outstanding.values()??[])].filter(c=>c.payer===ownAgreementId||c.receiver===ownAgreementId)
    .map(c=>({id:c.id,dueDate:c.dueDate,direction:c.payer===ownAgreementId?"payable":"receivable",
      counterparty:agreementNames.get(c.payer===ownAgreementId?c.receiver:c.payer)??resolve(c.payer===ownAgreementId?c.externalReceiver:c.externalPayer),
      ...(c.externalPayer?{modeledForeignFunding:true}:{}),arrearsMinor:c.arrearsMinor}));
  const boundaryRows=(treasury.settlement.agreementBoundaries??[]).filter(b=>b.date===asOfDate).flatMap(b=>b.rows);
  const boundaryId=boundaryRows.length?treasuryReparationAccountId(account):null;
  const ownBoundary=boundaryRows.filter(r=>r.payer===boundaryId||r.receiver===boundaryId);
  const boundaryTotals=ownBoundary.length?{date:asOfDate,
    incomeMinor:ownBoundary.filter(r=>r.receiver===boundaryId).reduce((n,r)=>n+BigInt(r.paidMinor),0n).toString(),
    expenditureMinor:ownBoundary.filter(r=>r.payer===boundaryId).reduce((n,r)=>n+BigInt(r.paidMinor),0n).toString()}:null;
  return {
    ...base, status: asOfDate === game.gameDate ? "settled" : "clock-mismatch",
    asOfDate, liquidCashMinor, monthlyCashFlows: activeRate?.monthlyCashFlows ?? account.monthlyCashFlows,
    activeRate: activeRate ?? null, pendingRates, receipts,
    ...(account.monthlyCashFlows?{budgetComposition:budgetCompositionView(account,treasury.settlement,asOfDate)}:{}),
    ...(reparationObligations.length?{reparationObligations}:{}),
    ...(agreementObligations.length?{agreementObligations}:{}),
    ...(boundaryTotals?{agreementBoundaryTotals:boundaryTotals}:{}),
    ...(Object.hasOwn(last ?? {}, "closingOrdinaryArrearsMinor") ? {
      ordinaryArrearsMinor: last.closingOrdinaryArrearsMinor,
      ordinaryArrearsSince: treasury.settlement.ordinaryArrearsSince,
    } : {}),
  };
};
