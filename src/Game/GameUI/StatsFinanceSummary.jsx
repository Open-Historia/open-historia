/*! Open Historia - shared illustrative/live Treasury summary. */
import React from "react";
import { uiString } from "../../runtime/translator.js";
import { economicDisplayUnitLabel } from "../../runtime/economicDisplayCurrency.js";
import { formatTreasuryMinor } from "../../runtime/nationalTreasuryView.js";
import { formatFiscalMinor } from "../../runtime/nationalTreasuryFiscalView.js";

const sampleView={liquidCashMinor:"120000000000",asOfDate:"2026-01-01",monthlyCashFlows:{revenueMinor:"28000000000",ordinaryExpenditureMinor:"24000000000"}};
const sampleFiscal={fromDate:"2025-12-01",toDate:"2026-01-01",modeledNetMinor:"2500000000"};
export default function StatsFinanceSummary({view,fiscal,status,onReview,onFinance,detailsOpen=false,illustrative=false,displayCurrency="USD"}){
  if(illustrative){view=sampleView;fiscal=sampleFiscal;status=uiString("Illustrative values only");}
  return <div data-oh-part="treasury.summary" className="oh-swg-reading oh-swg-system oh-swg-finances" data-oh-finances-widget>
    <div className="oh-swg-finance-heading"><strong>{uiString("Finances")}</strong><small>{status}</small></div>
    <div className="oh-swg-finance-cash"><span>{uiString("National Treasury (liquid cash)")}</span><strong data-no-translate>{formatTreasuryMinor(view?.liquidCashMinor,displayCurrency)}</strong><small data-no-translate>{view?.asOfDate?view.asOfDate+" / "+economicDisplayUnitLabel(displayCurrency):economicDisplayUnitLabel(displayCurrency)}</small></div>
    <dl className="oh-swg-finance-rates">
      <dt>{uiString("Revenue per 30 days")}</dt><dd data-no-translate>{formatTreasuryMinor(view?.monthlyCashFlows?.revenueMinor,displayCurrency)}</dd>
      <dt>{uiString("Ordinary expenditure per 30 days")}</dt><dd data-no-translate>{formatTreasuryMinor(view?.monthlyCashFlows?.ordinaryExpenditureMinor,displayCurrency)}</dd>
      <dt>{uiString("Latest modeled fiscal result")}</dt><dd data-no-translate>{fiscal?formatFiscalMinor(fiscal.modeledNetMinor,displayCurrency):"\u2014"}</dd>
      {view?.ordinaryArrearsMinor!==undefined&&<><dt>{uiString("Outstanding ordinary arrears")}</dt><dd data-no-translate>{formatTreasuryMinor(view.ordinaryArrearsMinor,displayCurrency)}</dd></>}
    </dl>
    {fiscal&&<div className="oh-swg-note"><span data-no-translate>{fiscal.fromDate} - {fiscal.toDate}</span> / {uiString("Partial coverage; not the annual national budget balance.")}</div>}
    {illustrative?<span className="oh-swg-finance-review">{uiString("Treasury details")}</span>:<button data-oh-part="treasury.summaryDetails" type="button" className="oh-swg-finance-review" disabled={detailsOpen||!onReview||(!view?.owner&&!view?.openingAvailable)} aria-expanded={detailsOpen} onClick={onReview}>{view?.openingAvailable?uiString("Assess Treasury opening"):uiString("Treasury details")}</button>}
    {!illustrative&&onFinance&&<button data-oh-part="treasury.summaryFinances" type="button" className="oh-swg-finance-review" onClick={onFinance}>{uiString("Government Finances")}</button>}
  </div>;
}
