/*! Open Historia - native Treasury presentation. AGPL-3.0-or-later. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import TreasuryRateReview from "./TreasuryRateReview.jsx";
import TreasuryOpeningReview from "./TreasuryOpeningReview.jsx";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { nationalTreasuryView, formatTreasuryMinor } from "../../runtime/nationalTreasuryView.js";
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
const RateRows = ({ rates }) => (
  <dl className="oh-treasury-rows">
    <dt>{uiString("Revenue per 30 days")}</dt><dd data-no-translate>{formatTreasuryMinor(rates.revenueMinor)}</dd>
    <dt>{uiString("Ordinary expenditure per 30 days")}</dt><dd data-no-translate>{formatTreasuryMinor(rates.ordinaryExpenditureMinor)}</dd>
  </dl>
);

const WidgetOpeningDialog = ({ owner, onClose }) => {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="oh-treasury-widget-dialog" aria-label={uiString("Assess Treasury opening")} onCancel={e=>e.preventDefault()}>
    <TreasuryOpeningReview owner={owner} onClose={onClose}/>
  </dialog>;
};

export default function NationalTreasuryCard({ target, shared, own, widget = null, autoOpening = false, onAutoOpeningConsumed, layoutWidget = false, openingControl = true }) {
  const game = useRuntimeState("game", selectGame);
  const world = useRuntimeState("world", selectWorld);
  const view = useMemo(() => nationalTreasuryView(world, game, { target, shared }), [world, game, target, shared]);
  const fiscal = useMemo(() => modeledFiscalResult(view.receipts?.[0]), [view]);
  const [reviewKey, setReviewKey] = useState("");
  const closeReview = useCallback(() => setReviewKey(""), []);
  const scopeKey = JSON.stringify([target, view.owner, game.country, game.gameDate]);
  const reviewing = reviewKey === scopeKey;
  useEffect(() => {
    if (!widget || !own || shared || !autoOpening || !view.openingAvailable) return undefined;
    if (!openingControl) return undefined;
    const id = setTimeout(() => {
      setReviewKey(scopeKey);
      onAutoOpeningConsumed?.();
    }, 0);
    return () => clearTimeout(id);
  }, [widget, own, shared, autoOpening, view.openingAvailable, scopeKey, onAutoOpeningConsumed, openingControl]);
  if (shared || view.status === "nonmonetary" || (!view.owner && !view.openingAvailable && !own)) return null;
  if (widget && !own) return null;
  const status = view.status === "settled" ? uiString("Settled cash")
    : view.status === "opening" ? uiString("Opening balance only")
      : view.status === "clock-mismatch" ? uiString("Last settled balance") : uiString("Not assessed");
  if (layoutWidget && widget) return <StatsWidgetReading stat={widget} treasuryMinor={view.liquidCashMinor} appearance="number">
    <div className="oh-swg-note">{status}</div>
    {openingControl && view.openingAvailable && !reviewing && <button type="button" className="oh-treasury-review-launch oh-tap-row" onClick={()=>setReviewKey(scopeKey)}>{uiString("Assess Treasury opening")}</button>}
    {openingControl && view.openingAvailable && reviewing && <WidgetOpeningDialog owner={view.openingOwner} onClose={closeReview}/>}
  </StatsWidgetReading>;
  const cardClass = widget ? ["oh-country-economic-datum", "oh-treasury-widget"].join(" ") : "oh-treasury-card";
  return (
    <section className={cardClass} aria-label={widget?.label || uiString("National Treasury")}>
      <header>
        <strong>{widget ? `${widget.icon || ""} ${widget.label}` : uiString("National Treasury")}</strong>
        <span className="oh-treasury-muted">{status}</span>
      </header>
      <div className="oh-portfolio-value" data-no-translate style={widget ? { color: widget.color || "inherit", overflowWrap: "anywhere" } : undefined}>{widget ? formatTreasuryWidgetValue(widget, view.liquidCashMinor) : formatTreasuryMinor(view.liquidCashMinor)}</div>
      {view.asOfDate && <div className="oh-treasury-muted" data-no-translate>{view.asOfDate} · USD 2026</div>}
      {!widget && view.ordinaryArrearsMinor !== undefined && <div className="oh-treasury-source">
        <strong>{uiString("Outstanding ordinary arrears")}: <span data-no-translate>{formatTreasuryMinor(view.ordinaryArrearsMinor)}</span></strong>
        <div className="oh-treasury-muted">{uiString("Tracked since {{date}}; earlier liabilities are not assessed.", { date: view.ordinaryArrearsSince })}</div>
      </div>}
      {view.openingAvailable && !reviewing && <button type="button" className="oh-treasury-review-launch oh-tap-row" onClick={() => setReviewKey(scopeKey)}>{uiString("Assess Treasury opening")}</button>}
      {view.openingAvailable && reviewing && <TreasuryOpeningReview owner={view.openingOwner} onClose={closeReview} />}
      {!widget && view.status === "settled" && !reviewing && <button type="button" className="oh-treasury-review-launch oh-tap-row" onClick={() => setReviewKey(scopeKey)}>{uiString("Review future fiscal rates")}</button>}
      {!widget && view.status === "settled" && reviewing && <TreasuryRateReview target={target} owner={view.owner} onClose={closeReview} />}
      {!widget && view.owner && <details>
        <summary>{uiString("Treasury details")}</summary>
        {view.monthlyCashFlows && <RateRows rates={view.monthlyCashFlows} />}
        {view.source && <p className="oh-treasury-muted">{uiString("Opening balance source")}: <span data-no-translate>{view.source.kind} · {view.source.id}</span></p>}
        {view.openingAssessment && <div className="oh-treasury-source">
          <strong>{uiString("Reviewed opening estimate")}</strong>
          <p data-no-translate>{view.openingAssessment.basis}</p>
          <p data-no-translate>{view.openingAssessment.uncertainty}</p>
        </div>}
        {view.pendingRates?.length > 0 && <div>
          <strong>{uiString("Scheduled fiscal rates")}</strong>
          {view.pendingRates.map(rate => <section className="oh-treasury-receipt" key={rate.sourceEventId}>
            <strong data-no-translate>{rate.effectiveDate}</strong>
            <RateRows rates={rate.monthlyCashFlows} />
            <span className="oh-treasury-muted" data-no-translate>{rate.sourceEventId}</span>
          </section>)}
        </div>}
        {fiscal && <section className="oh-treasury-receipt">
          <strong>{uiString("Latest modeled fiscal result")}</strong>
          <div className="oh-treasury-muted" data-no-translate>{fiscal.fromDate} - {fiscal.toDate} / USD 2026</div>
          <p className="oh-treasury-muted">{uiString("Partial coverage; not the annual national budget balance.")}</p>
          <dl className="oh-treasury-rows">
            <dt>{uiString("Revenue")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.revenueMinor)}</dd>
            {fiscal.ordinaryDueMinor !== undefined && <><dt>{uiString("Ordinary obligations incurred")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.ordinaryDueMinor)}</dd></>}
            <dt>{uiString("Ordinary expenditure paid")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.ordinaryExpenditureMinor)}</dd>
            {fiscal.openingOrdinaryArrearsMinor !== undefined && <>
              <dt>{uiString("Opening ordinary arrears")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.openingOrdinaryArrearsMinor)}</dd>
              <dt>{uiString("Closing ordinary arrears")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.closingOrdinaryArrearsMinor)}</dd>
            </>}
            <dt>{uiString("Total paid Project expense")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.projectExpenseMinor)}</dd>
            <dt>{uiString("Restricted loan-funded portion")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.restrictedProjectFundingMinor)}</dd>
            <dt>{uiString("Interest paid")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.interestMinor)}</dd>
            <dt>{uiString("Principal repaid (financing)")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.principalMinor)}</dd>
            <dt>{fiscal.ordinaryDueMinor !== undefined ? uiString("Modeled fiscal result (paid basis)") : uiString("Modeled fiscal result")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.modeledNetMinor)}</dd>
            <dt>{uiString("Change in liquid cash")}</dt><dd data-no-translate>{formatFiscalMinor(fiscal.cashDeltaMinor)}</dd>
          </dl>
        </section>}
        {view.receipts?.length > 0 && <div>
          <strong>{uiString("Recent fiscal settlements")}</strong>
          {view.receipts.map(receipt => <section className="oh-treasury-receipt" key={receipt.id}>
            <strong data-no-translate>{receipt.fromDate} → {receipt.toDate}</strong>
            <dl className="oh-treasury-rows">
              <dt>{uiString("Revenue")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.revenueMinor)}</dd>
              {receipt.ordinaryDueMinor !== undefined && <><dt>{uiString("Ordinary obligations incurred")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.ordinaryDueMinor)}</dd></>}
              <dt>{uiString("Ordinary expenditure paid")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.ordinaryExpenditureMinor)}</dd>
              {receipt.closingOrdinaryArrearsMinor !== undefined && <><dt>{uiString("Closing ordinary arrears")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.closingOrdinaryArrearsMinor)}</dd></>}
              <dt>{uiString("Project spending from Treasury")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.ordinaryProjectMinor)}</dd>
              <dt>{uiString("Debt service")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.debtServiceMinor)}</dd>
              <dt>{uiString("Closing cash")}</dt><dd data-no-translate>{formatTreasuryMinor(receipt.closingCashMinor)}</dd>
            </dl>
          </section>)}
        </div>}
      </details>}
    </section>
  );
}
