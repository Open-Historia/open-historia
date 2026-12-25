import React, { useState } from "react";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { resolveStatAssessmentEvidence, visibleStatAssessmentReceipts } from "../../runtime/statAssessmentReceipts.js";
import { uiString } from "../../runtime/translator.js";
import { NATIONAL_NATIVE_METRICS, readCompositionValue, compositionCategories } from "../../runtime/statIndexDefinitions.js";
import { economicDisplayUnitLabel, formatEconomicDisplayValue } from "../../runtime/economicDisplayCurrency.js";
import { formatCustomStatValue } from "./customStatFormatting.js";
import { showEventOnTimeline } from "./turnReveal.js";
import { useUnseenEventIds } from "./useUnseenEvents.js";
import { assessmentChangeGroups, compositionHistoryRows } from "./statsAssessmentHistoryPresentation.js";
import "./governmentPortfolio.css";

const labels = {
  stability: "Stability",
  "population.total": "Population",
  "population.annualGrowthRate": "Annual population growth (%)",
  "economy.gdp": "GDP",
  "economy.gdpGrowth": "Annual GDP growth (%)",
  "economy.inflation": "Inflation (%)",
  "economy.unemployment": "Unemployment (%)",
  "economy.publicDebt": "Public debt (% of GDP)",
  "economy.budgetBalance": "Budget balance (% of GDP)",
  "gdpBreakdown.agriculture": "Agriculture (%)",
  "gdpBreakdown.industry": "Industry (%)",
  "gdpBreakdown.services": "Services (%)",
};

const friendlyKey = key => String(key).split(".").at(-1).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase());
const customMetricPath = row => ["customStats", row.key].join(".");
const metricLabel = (metric, definition) => {
  const rows = definition?.sections?.flatMap(section => section.stats) ?? [];
  return rows.find(row => !row.nativeMetric && metric === customMetricPath(row))?.label
    ?? labels[metric] ?? friendlyKey(metric);
};
const metricValue = (metric, value, definition, displayCurrency) => {
  const row = definition?.sections?.flatMap(section => section.stats)
    .find(row => !row.nativeMetric && metric === customMetricPath(row));
  const composition = readCompositionValue(value);
  if (composition) return <span className="oh-stat-history-composition">{compositionCategories(composition,row?.composition).map(category =>
    <span key={category.key}><span>{category.label}</span><strong>{composition.shares[category.key]/100}%</strong></span>)}</span>;
  if (row) return formatCustomStatValue(row, value, { economicDisplayCurrency: displayCurrency });
  const native = Object.entries(NATIONAL_NATIVE_METRICS).find(([, spec]) => spec.path?.join(".") === metric);
  if (native?.[1].kind === "currency") return formatEconomicDisplayValue(value, displayCurrency);
  if (native?.[1].kind === "percentage" || metric.startsWith("gdpBreakdown.")) return value.toLocaleString(undefined, {maximumFractionDigits:4}) + "%";
  return value.toLocaleString(undefined, {maximumFractionDigits:4});
};

const percentage = value => value === null ? "\u2014" : (value/100).toLocaleString(undefined,{maximumFractionDigits:2})+"%";
function CompositionChange({ rows, hasBefore }) {
  return <span className="oh-stat-history-composition">{rows.map(row =>
    <span key={row.identity}><span dir="auto">{row.label}</span><span>{hasBefore&&<span className="oh-stat-history-previous" data-no-translate>{percentage(row.before)} <span aria-hidden="true">{"\u2192"}</span> </span>}<strong data-no-translate>{percentage(row.after)}</strong></span></span>)}</span>;
}
function ReceiptCounts({ receipt }) {
  const { established, changed } = assessmentChangeGroups(receipt.changes);
  return <span className="oh-stat-history-counts">
    {established.length>0&&<span>{uiString("{{count}} readings established",{count:established.length})}</span>}
    {changed.length>0&&<span>{uiString("{{count}} readings changed",{count:changed.length})}</span>}
  </span>;
}
function ReceiptHistory({ receipts, definition, displayCurrency }) {
  const events = useRuntimeState("events");
  return <>
    <p className="oh-stat-history-muted">{uiString("Recent accepted assessments and direct event effects only. This is not a complete history of changes.")}</p>
    {receipts.some(row=>row.changes.some(change=>change.metric==="economy.gdp"))&&<p className="oh-stat-history-muted">{uiString("GDP")}: <span data-no-translate>{economicDisplayUnitLabel(displayCurrency)}</span></p>}
    {receipts.some(row => row.changes.some(change => change.evidenceIndexes?.length)) && <p className="oh-stat-history-muted">{uiString("AI-cited evidence links a reading to the assessment source; it does not prove causation.")}</p>}
    {[...receipts].reverse().map(receipt => {
      const sources = resolveStatAssessmentEvidence(receipt, events);
      const direct = receipt.kind === "dated-event";
      const { established, changed } = assessmentChangeGroups(receipt.changes);
      return <details data-oh-part="stats.change" className="oh-stat-history-receipt" key={receipt.id}>
        <summary><span><strong>{direct ? uiString("Applied event effect") : receipt.kind.startsWith("manual-") ? uiString("Manual assessment") : uiString("Background assessment")}</strong><ReceiptCounts receipt={receipt}/></span><time data-no-translate>{receipt.date} / #{receipt.round}</time></summary>
        {[changed,established].filter(group=>group.length>0).map(group=><div key={group===changed?"changed":"established"} className="oh-stat-history-group">
          <h4>{group===changed?uiString("{{count}} readings changed",{count:group.length}):uiString("{{count}} readings established",{count:group.length})}</h4>
          <dl className="oh-stat-history-rows">
          {group.map(change => {
            const row = definition?.sections?.flatMap(section=>section.stats).find(row=>!row.nativeMetric&&change.metric===customMetricPath(row));
            const composition = compositionHistoryRows(change.before,change.after,row?.composition);
            return <React.Fragment key={change.metric}>
            <dt>{metricLabel(change.metric, definition)}</dt>
            <dd>{composition ? <CompositionChange rows={composition} hasBefore={change.before!==null}/> : <>{change.before !== null && <span className="oh-stat-history-previous" data-no-translate>{metricValue(change.metric, change.before, definition, displayCurrency)} <span aria-hidden="true">{"\u2192"}</span></span>} <span className="oh-stat-history-current" data-no-translate>{metricValue(change.metric, change.after, definition, displayCurrency)}</span></>}
              {change.evidenceIndexes?.length > 0 && <div>
                <span className="oh-stat-history-muted">{uiString("AI-cited evidence")}</span>
                {change.evidenceIndexes.map(index => {
                  const ref = receipt.evidenceRefs[index];
                  const source = sources.find(item => item.id === ref?.id);
                  return source ? <button data-oh-part="stats.changeSource" type="button" className="oh-stat-history-evidence oh-tap-row" key={index} onClick={() => showEventOnTimeline(source.id)}><span data-no-translate>{source.date} - {source.title}</span></button>
                    : <p key={index} className="oh-stat-history-muted">{uiString("Some source references are no longer available or visible.")}</p>;
                })}
              </div>}
            </dd>
          </React.Fragment>})}
          </dl>
        </div>)}
        {receipt.shownCount > 0 ? <details data-oh-part="stats.changeSources" className="oh-stat-history-sources">
          <summary>{direct ? uiString("Source event") : uiString("Evidence considered")}</summary>
          <p className="oh-stat-history-muted">{direct ? uiString("Readings changed by the accepted event patch, before later elapsed progression.") : uiString("This evidence was considered together; no individual cause is asserted.")}</p>
          {sources.map(source => <button data-oh-part="stats.changeSource" type="button" className="oh-stat-history-evidence oh-tap-row" key={source.id} onClick={() => showEventOnTimeline(source.id)}><span data-no-translate>{source.date} - {source.title}</span></button>)}
          {sources.length < receipt.shownCount && <p className="oh-stat-history-muted">{uiString("Some source references are no longer available or visible.")}</p>}
        </details> : <p className="oh-stat-history-muted">{uiString("No new event references.")}</p>}
      </details>;
    })}
  </>;
}

// A receipt describes accepted values, not a new assessment or a prediction.
// Keep this private own-government view closed during event reveal.
export default function StatAssessmentHistory({ sheet, own, shared, definition, hiddenKeys, displayCurrency, layoutWidget=false }) {
  const unseen = useUnseenEventIds();
  const [open, setOpen] = useState(false);
  const receipts = visibleStatAssessmentReceipts(sheet, definition, hiddenKeys);
  if (!own || shared || unseen.size) return null;
  if(!receipts?.length)return layoutWidget?<div data-oh-part="stats.changesEmpty" className="oh-swg-reading oh-swg-system"><strong>{uiString("What changed?")}</strong><div className="oh-swg-note">{uiString("No recorded changes yet")}</div></div>:null;
  return <details data-oh-part="stats.changes" className="oh-stat-history" data-oh-stat-assessment-history onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><span>{uiString("What changed?")}</span><ReceiptCounts receipt={receipts.at(-1)}/></summary>
    {open && <div className="oh-stat-history-body"><ReceiptHistory receipts={receipts} definition={definition} displayCurrency={displayCurrency} /></div>}
  </details>;
}
