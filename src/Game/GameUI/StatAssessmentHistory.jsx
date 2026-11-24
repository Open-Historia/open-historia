import React, { useState } from "react";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { resolveStatAssessmentEvidence, visibleStatAssessmentReceipts } from "../../runtime/statAssessmentReceipts.js";
import { uiString } from "../../runtime/translator.js";
import { showEventOnTimeline } from "./turnReveal.js";
import { useUnseenEventIds } from "./useUnseenEvents.js";
import "./governmentPortfolio.css";

const labels = {
  stability: "Stability",
  "population.total": "Population",
  "population.annualGrowthRate": "Annual population growth (%)",
  "economy.gdp": "GDP (USD 2026)",
  "economy.gdpGrowth": "Annual GDP growth (%)",
  "economy.inflation": "Inflation (%)",
  "economy.unemployment": "Unemployment (%)",
  "economy.publicDebt": "Public debt (% of GDP)",
  "economy.budgetBalance": "Budget balance (% of GDP)",
  "gdpBreakdown.agriculture": "Agriculture (%)",
  "gdpBreakdown.industry": "Industry (%)",
  "gdpBreakdown.services": "Services (%)",
};

function ReceiptHistory({ receipts }) {
  const events = useRuntimeState("events");
  return <>
    <p className="oh-treasury-muted">{uiString("Recent accepted assessments and direct event effects only. This is not a complete history of changes.")}</p>
    <p className="oh-treasury-muted">{uiString("Canonical readings; GDP in USD 2026.")}</p>
    {receipts.some(row => row.changes.some(change => change.evidenceIndexes?.length)) && <p className="oh-treasury-muted">{uiString("AI-cited evidence links a reading to the assessment source; it does not prove causation.")}</p>}
    {[...receipts].reverse().map(receipt => {
      const sources = resolveStatAssessmentEvidence(receipt, events);
      const direct = receipt.kind === "dated-event";
      return <section className="oh-treasury-receipt" key={receipt.id}>
        <header><strong>{direct ? uiString("Applied event effect") : receipt.kind.startsWith("manual-") ? uiString("Manual assessment") : uiString("Background assessment")}</strong><span className="oh-treasury-muted" data-no-translate>{receipt.date} / #{receipt.round}</span></header>
        <dl className="oh-treasury-rows">
          {receipt.changes.map(change => <React.Fragment key={change.metric}>
            <dt>{Object.hasOwn(labels, change.metric) ? uiString(labels[change.metric]) : <span data-no-translate>{change.metric}</span>}</dt>
            <dd>{change.before === null ? uiString("Not assessed") : <span data-no-translate>{String(change.before)}</span>} <span aria-hidden="true">{"\u2192"}</span> <span data-no-translate>{String(change.after)}</span>
              {change.evidenceIndexes?.length > 0 && <div>
                <span className="oh-treasury-muted">{uiString("AI-cited evidence")}</span>
                {change.evidenceIndexes.map(index => {
                  const ref = receipt.evidenceRefs[index];
                  const source = sources.find(item => item.id === ref?.id);
                  return source ? <button type="button" className="oh-treasury-review-launch oh-tap-row" key={index} onClick={() => showEventOnTimeline(source.id)}><span data-no-translate>{source.date} - {source.title}</span></button>
                    : <p key={index} className="oh-treasury-muted">{uiString("Some source references are no longer available or visible.")}</p>;
                })}
              </div>}
            </dd>
          </React.Fragment>)}
        </dl>
        {receipt.shownCount > 0 ? <>
          <strong>{direct ? uiString("Source event") : uiString("Evidence considered")}</strong>
          <p className="oh-treasury-muted">{direct ? uiString("Readings changed by the accepted event patch, before later elapsed progression.") : uiString("This evidence was considered together; no individual cause is asserted.")}</p>
          {sources.map(source => <button type="button" className="oh-treasury-review-launch oh-tap-row" key={source.id} onClick={() => showEventOnTimeline(source.id)}><span data-no-translate>{source.date} - {source.title}</span></button>)}
          {sources.length < receipt.shownCount && <p className="oh-treasury-muted">{uiString("Some source references are no longer available or visible.")}</p>}
        </> : <p className="oh-treasury-muted">{uiString("No new event references.")}</p>}
      </section>;
    })}
  </>;
}

// A receipt describes accepted values, not a new assessment or a prediction.
// Keep this private own-government view closed during event reveal.
export default function StatAssessmentHistory({ sheet, own, shared, definition, hiddenKeys }) {
  const unseen = useUnseenEventIds();
  const [open, setOpen] = useState(false);
  const receipts = visibleStatAssessmentReceipts(sheet, definition, hiddenKeys);
  if (!own || shared || unseen.size || !receipts?.length) return null;
  return <details className="oh-treasury-card" data-oh-stat-assessment-history onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{uiString("What changed?")}</summary>
    {open && <ReceiptHistory receipts={receipts} />}
  </details>;
}
