/*! Open Historia - native Treasury presentation. AGPL-3.0-or-later. */
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import TreasuryRateReview from "./TreasuryRateReview.jsx";
import GovernmentBudgetPanel from "./GovernmentBudgetPanel.jsx";
import { useBackToClose } from "../../runtime/backToClose.js";
import StatsFinanceSummary from "./StatsFinanceSummary.jsx";
import TreasuryOpeningReview from "./TreasuryOpeningReview.jsx";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { useUnseenEventIds } from "./useUnseenEvents.js";
import { economicDisplayUnitLabel, getActiveEconomicDisplayCurrency, subscribeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { managedPublicAccount } from "../../runtime/modernDayFinance.js";
import { nationalTreasuryView, formatTreasuryMinor } from "../../runtime/nationalTreasuryView.js";
import { ordinaryFiscalNet } from "../../runtime/governmentFinanceView.js";
import { modeledFiscalResult, formatFiscalMinor } from "../../runtime/nationalTreasuryFiscalView.js";
import { uiString } from "../../runtime/translator.js";
import { formatTreasuryWidgetValue } from "./customStatFormatting.js";
import { StatsWidgetReading } from "./StatsWidgetGrid.jsx";
import "./governmentPortfolio.css";

const selectGame = game => ({ country: game?.country, gameDate: game?.gameDate, round: game?.round, startDate: game?.startDate });
const selectWorld = world => ({
  ...(Object.hasOwn(world ?? {}, "nationalTreasury") ? { nationalTreasury: world.nationalTreasury } : {}),
  polityOverrides: world?.polityOverrides,
  projectFundingMode: world?.projectFundingMode,
  countryStats: world?.countryStats,
  groups: world?.groups,
  activeInteractive: world?.activeInteractive,
});
const RateRows = ({ rates, displayCurrency }) => (
  <dl data-oh-part="treasury.rates" className="oh-treasury-rows">
    <dt>{uiString("Revenue per 30 days")}</dt><dd data-no-translate>{formatTreasuryMinor(rates.revenueMinor, displayCurrency)}</dd>
    <dt>{uiString("Ordinary expenditure per 30 days")}</dt><dd data-no-translate>{formatTreasuryMinor(rates.ordinaryExpenditureMinor, displayCurrency)}</dd>
  </dl>
);

// Foreign placeholder is deliberately data-free. It accepts authored display
// metadata only, not a Treasury view, balance, history or review callback.
export function ClassifiedTreasuryReading({ stat, options = {} }) {
  return <div data-oh-part="treasury.classified" className="oh-swg-reading oh-treasury-classified" data-presentation="number" data-text-size={options.textSize ?? "normal"} style={{textAlign:options.align || undefined}}>
    <div className="oh-swg-label" dir="auto">{stat.icon} {stat.label}</div>
    <svg className="oh-treasury-classified-lock" aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/></svg>
    <div className="oh-swg-value">{uiString("Classified")}</div>
    <div className="oh-swg-note">{uiString("Foreign financial intelligence")}</div>
  </div>;
}

export default function NationalTreasuryCard({ target, shared, own, financeWidget = false, widget = null, layoutWidget = false, widgetOptions, onDetails, detailsOpen = false, inlineDetails = false, onCloseDetails, financeOverview = false }) {
  const displayCurrency = useSyncExternalStore(subscribeEconomicDisplayCurrency, getActiveEconomicDisplayCurrency);
  const game = useRuntimeState("game", selectGame);
  const world = useRuntimeState("world", selectWorld);
  const unseen = useUnseenEventIds();
  // The store carries the finished World before its reveal. Cash settlement
  // is atomic for the period; there is no authoritative partially revealed
  // fiscal receipt. Hide every Treasury surface until the reveal completes.
  const view = useMemo(() => unseen.size ? { status: "unavailable" } : nationalTreasuryView(world, game, { target, shared }), [world, game, target, shared, unseen.size]);
  const fiscal = useMemo(() => modeledFiscalResult(view.receipts?.[0]), [view]);
  const ordinaryNet = ordinaryFiscalNet(view.monthlyCashFlows);
  const [reviewKey, setReviewKey] = useState("");
  const closeReview = useCallback(() => {
    setReviewKey("");
    if(inlineDetails)onCloseDetails?.();
  },[inlineDetails,onCloseDetails]);
  const scopeKey = JSON.stringify([target, view.owner, game.country, game.gameDate]);
  const reviewing = reviewKey === scopeKey || (inlineDetails && view.openingAvailable);
  const detailsRef=useRef(null);
  useEffect(()=>{
    if(inlineDetails)detailsRef.current?.scrollIntoView({block:"nearest"});
  },[inlineDetails]);
  useBackToClose(inlineDetails && !reviewing,onCloseDetails);
  useEffect(() => {
    if (!inlineDetails) return;
    const close = () => onCloseDetails?.();
    window.addEventListener("oh:active-game-changed",close);
    return () => window.removeEventListener("oh:active-game-changed",close);
  },[inlineDetails,onCloseDetails]);
  if (unseen.size) return null;
  if (shared || view.status === "nonmonetary" || (!view.owner && !view.openingAvailable && !own)) return null;
  if (widget && !own) return null;
  const status = view.status === "settled" ? uiString("Settled cash")
    : view.status === "opening" ? uiString(managedPublicAccount(view) ? "Available cash" : "Opening balance only")
      : view.status === "clock-mismatch" ? uiString("Last settled balance") : uiString("Not assessed");
  const openFinance=own&&!shared&&view.status==="settled"&&!financeOverview?()=>window.dispatchEvent(new Event("oh:open-government-finances")):null;
  if(financeWidget){
    // The native view resolves canonical ownership independently of the UI.
    if(!own||shared||(!view.owner&&!view.openingAvailable))return null;
    return <StatsFinanceSummary displayCurrency={displayCurrency} view={view} fiscal={fiscal} status={status} onReview={onDetails} onFinance={openFinance} detailsOpen={detailsOpen}/>;
  }
  const detailsLabel = view.openingAvailable ? uiString("Assess Treasury opening") : uiString("Treasury details");
  const launch = onDetails && (view.owner || view.openingAvailable) && <button data-oh-part="treasury.details" type="button" className="oh-treasury-stat-trigger" disabled={detailsOpen} aria-expanded={detailsOpen} aria-label={detailsLabel} title={detailsLabel} onClick={onDetails}>
    <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m6 3 5 5-5 5"/></svg>
  </button>;
  if (layoutWidget && widget) return <StatsWidgetReading displayCurrency={displayCurrency} stat={widget} treasuryMinor={view.liquidCashMinor} appearance="number" options={widgetOptions}>
    <div className="oh-swg-note">{view.status === "settled" ? uiString("Available cash") : status}</div>
    {launch}
  </StatsWidgetReading>;
  if(inlineDetails && view.openingAvailable) return <div data-oh-part="treasury.opening" ref={detailsRef} className="oh-treasury-inline" data-oh-treasury-inline>
    <TreasuryOpeningReview owner={view.openingOwner} onClose={closeReview}/>
  </div>;
  const cardClass = widget ? ["oh-country-economic-datum", "oh-treasury-widget"].join(" ") : ["oh-treasury-card",inlineDetails?"oh-treasury-inline":""].filter(Boolean).join(" ");
  return (
    <section data-oh-part="treasury.card" ref={detailsRef} className={cardClass} data-oh-treasury-inline={inlineDetails||undefined} aria-label={widget?.label || uiString("National Treasury")}>
      <header data-oh-part="treasury.header">
        <strong data-oh-part="treasury.title">{widget ? `${widget.icon || ""} ${widget.label}` : uiString(financeOverview && view.status==="settled" ? "Available government cash" : "National Treasury")}</strong>
        {!financeOverview || view.status!=="settled" ? <span className="oh-treasury-muted">{status}</span>:null}
        {inlineDetails && !reviewing && <button data-oh-part="treasury.close" type="button" className="oh-swg-finance-review" onClick={onCloseDetails}>{uiString("Close")}</button>}
      </header>
      <div data-oh-part="treasury.cash" className="oh-portfolio-value" data-no-translate style={widget ? { color: widget.color || "inherit", overflowWrap: "anywhere" } : undefined}>{widget ? formatTreasuryWidgetValue(widget, view.liquidCashMinor, displayCurrency) : formatTreasuryMinor(view.liquidCashMinor, displayCurrency)}</div>
      {view.asOfDate && <div className="oh-treasury-muted" data-no-translate>{view.asOfDate} · {economicDisplayUnitLabel(displayCurrency)}</div>}
      {financeOverview && view.status==="settled" && ordinaryNet!==null && <div data-oh-part="treasury.balance" className="oh-treasury-source">
        <strong data-no-translate>{formatFiscalMinor(ordinaryNet,displayCurrency)}</strong> <span>{uiString("Ordinary balance per 30 days")}</span>
        <div className="oh-treasury-muted">{BigInt(ordinaryNet)<0n?uiString("Government spending exceeds revenue."):BigInt(ordinaryNet)>0n?uiString("Government revenue exceeds ordinary spending."):uiString("Ordinary revenue and spending are balanced.")}</div>
        <div className="oh-treasury-muted">{uiString("Before project payments and debt service.")}</div>
      </div>}
      {!widget && view.ordinaryArrearsMinor !== undefined && (!financeOverview||BigInt(view.ordinaryArrearsMinor)>0n) && <div data-oh-part="treasury.arrears" className="oh-treasury-source">
        <strong>{uiString("Outstanding ordinary arrears")}: <span data-no-translate>{formatTreasuryMinor(view.ordinaryArrearsMinor, displayCurrency)}</span></strong>
        <div className="oh-treasury-muted">{uiString("Tracked since {{date}}; earlier liabilities are not assessed.", { date: view.ordinaryArrearsSince })}</div>
      </div>}
      {!widget && view.reparationObligations?.some(row=>BigInt(row.arrearsMinor)>0n) && <div data-oh-part="treasury.obligations" className="oh-treasury-source">
        {view.reparationObligations.filter(row=>BigInt(row.arrearsMinor)>0n).map(row=><div key={row.id}>
          <strong>{uiString(row.direction==="payable"?"Reparation arrears payable":"Reparation arrears receivable")}: <span data-no-translate>{formatFiscalMinor(row.arrearsMinor,displayCurrency)}</span></strong>
          <div className="oh-treasury-muted" data-no-translate>{row.counterparty}</div>
          {row.modeledForeignFunding&&<div className="oh-treasury-muted">{uiString("Modeled foreign debt funding")}</div>}
        </div>)}
      </div>}
      {!widget && view.agreementObligations?.length > 0 && <div data-oh-part="treasury.obligations" className="oh-treasury-source">
        {view.agreementObligations.map(row=><div key={row.id}>
          <strong>{uiString(row.direction==="payable"?"Agreement arrears payable":"Agreement arrears receivable")}: <span data-no-translate>{formatFiscalMinor(row.arrearsMinor,displayCurrency)}</span></strong>
          <div className="oh-treasury-muted" data-no-translate>{row.counterparty}</div>
          {row.modeledForeignFunding&&<div className="oh-treasury-muted">{uiString("Modeled foreign debt funding")}</div>}
        </div>)}
      </div>}
      {widget && launch}
      {!widget && view.openingAvailable && !reviewing && <button data-oh-part="treasury.assessOpening" type="button" className="oh-treasury-review-launch oh-tap-row" onClick={() => setReviewKey(scopeKey)}>{uiString("Assess Treasury opening")}</button>}
      {!widget && view.openingAvailable && reviewing && <TreasuryOpeningReview owner={view.openingOwner} onClose={closeReview} />}
      {!widget&&!reviewing&&openFinance&&<button data-oh-part="treasury.finances" type="button" className="oh-treasury-review-launch oh-tap-row" onClick={openFinance}>{uiString("Government Finances")}</button>}
      {!widget && view.status === "settled" && !reviewing && <button data-oh-part="treasury.reviewRates" type="button" className="oh-treasury-review-launch oh-tap-row" onClick={() => setReviewKey(scopeKey)}>{uiString("Review future fiscal rates")}</button>}
      {!widget && view.status === "settled" && reviewing && <TreasuryRateReview target={target} owner={view.owner} onClose={closeReview} />}
      {!widget && view.monthlyCashFlows && !financeOverview && <RateRows rates={view.monthlyCashFlows} displayCurrency={displayCurrency} />}
      {financeOverview && !widget && !reviewing && ["settled","opening"].includes(view.status) && <GovernmentBudgetPanel key={scopeKey} view={view} fiscal={fiscal} displayCurrency={displayCurrency}/>}
      {!widget && view.owner && <details data-oh-part="treasury.more">
        <summary>{financeOverview?uiString("Advanced Treasury details"):uiString("Treasury details")}</summary>
        {financeOverview&&view.monthlyCashFlows&&<RateRows rates={view.monthlyCashFlows} displayCurrency={displayCurrency}/>}
        {view.source && <p className="oh-treasury-muted">{uiString("Opening balance source")}: <span data-no-translate>{view.source.kind} · {view.source.id}</span></p>}
        {view.openingAssessment && <div className="oh-treasury-source">
          <strong>{uiString("Reviewed opening estimate")}</strong>
          <p data-no-translate>{view.openingAssessment.basis}</p>
          <p data-no-translate>{view.openingAssessment.uncertainty}</p>
        </div>}
        {view.pendingRates?.length > 0 && <div>
          <strong>{uiString("Scheduled fiscal rates")}</strong>
          {view.pendingRates.map(rate => <section data-oh-part="treasury.receipt" className="oh-treasury-receipt" key={rate.sourceEventId}>
            <strong data-no-translate>{rate.effectiveDate}</strong>
            <RateRows rates={rate.monthlyCashFlows} displayCurrency={displayCurrency} />
            <span className="oh-treasury-muted" data-no-translate>{rate.sourceEventId}</span>
          </section>)}
        </div>}
        {fiscal && <section data-oh-part="treasury.receipt" className="oh-treasury-receipt">
          <strong>{uiString("Latest modeled fiscal result")}</strong>
          <div className="oh-treasury-muted" data-no-translate>{fiscal.fromDate} - {fiscal.toDate} / {economicDisplayUnitLabel(displayCurrency)}</div>
          <p className="oh-treasury-muted">{uiString("Partial coverage; not the annual national budget balance.")}</p>
          <dl className="oh-treasury-rows">
            <dt>{uiString("Revenue")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.revenueMinor, displayCurrency)}</dd>
            {fiscal.ordinaryDueMinor !== undefined && <><dt>{uiString("Ordinary obligations incurred")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.ordinaryDueMinor, displayCurrency)}</dd></>}
            <dt>{uiString("Ordinary expenditure paid")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.ordinaryExpenditureMinor, displayCurrency)}</dd>
            {fiscal.exceptionalIncomeMinor !== undefined && <>
              <dt>{uiString("One-off income")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.exceptionalIncomeMinor, displayCurrency)}</dd>
              <dt>{uiString("One-off expenditure")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.exceptionalExpenditureMinor, displayCurrency)}</dd>
            </>}
            {fiscal.reparationIncomeMinor !== undefined && <>
              <dt>{uiString("Reparations received")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.reparationIncomeMinor, displayCurrency)}</dd>
              <dt>{uiString("Reparations paid")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.reparationExpenditureMinor, displayCurrency)}</dd>
            </>}
            {fiscal.agreementIncomeMinor !== undefined && <>
              <dt>{uiString("Agreement payments received")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.agreementIncomeMinor, displayCurrency)}</dd>
              <dt>{uiString("Agreement payments paid")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.agreementExpenditureMinor, displayCurrency)}</dd>
            </>}
            {fiscal.openingOrdinaryArrearsMinor !== undefined && <>
              <dt>{uiString("Opening ordinary arrears")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.openingOrdinaryArrearsMinor, displayCurrency)}</dd>
              <dt>{uiString("Closing ordinary arrears")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.closingOrdinaryArrearsMinor, displayCurrency)}</dd>
            </>}
            <dt>{uiString("Total paid Project expense")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.projectExpenseMinor, displayCurrency)}</dd>
            <dt>{uiString("Restricted loan-funded portion")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.restrictedProjectFundingMinor, displayCurrency)}</dd>
            <dt>{uiString("Interest paid")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.interestMinor, displayCurrency)}</dd>
            <dt>{uiString("Principal repaid (financing)")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.principalMinor, displayCurrency)}</dd>
            <dt>{fiscal.ordinaryDueMinor !== undefined ? uiString("Modeled fiscal result (paid basis)") : uiString("Modeled fiscal result")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.modeledNetMinor, displayCurrency)}</dd>
            <dt>{uiString("Change in liquid cash")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.cashDeltaMinor, displayCurrency)}</dd>
          </dl>
        </section>}
        {view.receipts?.length > 0 && <div>
          <strong>{uiString("Recent fiscal settlements")}</strong>
          {view.receipts.map(receipt => <section data-oh-part="treasury.receipt" className="oh-treasury-receipt" key={receipt.id}>
            <strong data-no-translate>{receipt.fromDate} → {receipt.toDate}</strong>
            <dl className="oh-treasury-rows">
              <dt>{uiString("Revenue")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.revenueMinor, displayCurrency)}</dd>
              {receipt.ordinaryDueMinor !== undefined && <><dt>{uiString("Ordinary obligations incurred")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.ordinaryDueMinor, displayCurrency)}</dd></>}
              <dt>{uiString("Ordinary expenditure paid")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.ordinaryExpenditureMinor, displayCurrency)}</dd>
              {receipt.exceptionalTransactions?.length > 0 && <>
                <dt>{uiString("One-off income")}</dt><dd data-no-translate>{formatFiscalMinor(modeledFiscalResult(receipt).exceptionalIncomeMinor, displayCurrency)}</dd>
                <dt>{uiString("One-off expenditure")}</dt><dd data-no-translate>{formatFiscalMinor(modeledFiscalResult(receipt).exceptionalExpenditureMinor, displayCurrency)}</dd>
              </>}
              {receipt.reparationIncomeMinor !== undefined && <>
                <dt>{uiString("Reparations received")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.reparationIncomeMinor, displayCurrency)}</dd>
                <dt>{uiString("Reparations paid")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.reparationExpenditureMinor, displayCurrency)}</dd>
              </>}
              {receipt.agreementIncomeMinor !== undefined && <>
                <dt>{uiString("Agreement payments received")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.agreementIncomeMinor, displayCurrency)}</dd>
                <dt>{uiString("Agreement payments paid")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.agreementExpenditureMinor, displayCurrency)}</dd>
              </>}
              {receipt.closingOrdinaryArrearsMinor !== undefined && <><dt>{uiString("Closing ordinary arrears")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.closingOrdinaryArrearsMinor, displayCurrency)}</dd></>}
              <dt>{uiString("Project spending from Treasury")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.ordinaryProjectMinor, displayCurrency)}</dd>
              <dt>{uiString("Debt service")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.debtServiceMinor, displayCurrency)}</dd>
              <dt>{uiString("Closing cash")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.closingCashMinor, displayCurrency)}</dd>
            </dl>
          </section>)}
        </div>}
      </details>}
    </section>
  );
}
