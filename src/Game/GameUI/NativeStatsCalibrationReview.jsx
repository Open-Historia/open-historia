/*! Open Historia - explicit native backend review, separate from custom readings. */
import React, { useEffect, useRef, useState } from "react";
import { confirmNativeStatsCalibration, proposeNativeStatsCalibration } from "../AI/gameplayLazy.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { nativeStatsCalibrationAllowed } from "../../runtime/nativeStatsCalibrationReview.js";
import { uiString } from "../../runtime/translator.js";
import "./governmentPortfolio.css";

const number = value => value === null || value === undefined ? uiString("Not assessed") : value.toLocaleString();
const money = value => value === null || value === undefined ? uiString("Not assessed") : "$" + number(value);
const percent = value => value === null || value === undefined ? uiString("Not assessed") : number(value) + "%";
const ValueRow = ({ label, before, after, format }) => <>
  <dt>{uiString(label)}</dt>
  <dd data-no-translate>{format(before)}{after !== undefined && <> {"\u2192"} {format(after)}</>}</dd>
</>;

export default function NativeStatsCalibrationReview({ target, sheet, definition, own, shared, gameKey, date, round }) {
  const eligible = nativeStatsCalibrationAllowed(sheet, definition, { own, shared });
  const calibrated = Boolean(definition?.custom && sheet?.territorialComponents?.length && sheet?.statAssessmentReceipts?.some(row=>row.kind==="manual-native-calibration"));
  const [review,setReview] = useState(null);
  const [busy,setBusy] = useState("");
  const [error,setError] = useState("");
  const controller = useRef(null);
  // The keyed parent remounts on campaign/polity/date/round. Discard all
  // unsaved proposals when it closes; never commit from a stale selection.
  useEffect(()=>()=>controller.current?.abort(),[]);
  const start = async (apply=false) => {
    if (busy || isSimulationBusy() || !eligible) return;
    const request = new AbortController();
    controller.current?.abort();
    controller.current = request;
    setBusy(apply?"apply":"estimate");setError("");
    try {
      if (apply) {
        await confirmNativeStatsCalibration({ review, approved:true, signal:request.signal });
        if (!request.signal.aborted) setReview(null);
      } else {
        const next=await proposeNativeStatsCalibration({code:target,signal:request.signal});
        if (request.signal.aborted) return;
        if (next.basis.gameId!==gameKey || next.basis.country!==target || next.basis.date!==date || next.basis.round!==round) throw new Error(uiString("The campaign or native calibration basis changed. Review it again."));
        setReview(next);
      }
    } catch (err) {
      if (!request.signal.aborted) {
        setError(err?.message || uiString("Native calibration could not be completed."));
        setReview(null);
      }
    } finally {
      if (!request.signal.aborted) setBusy("");
    }
  };
  if (shared || (!eligible && !(own && calibrated))) return null;
  return <section className="oh-treasury-card" data-oh-native-calibration aria-label={uiString("Native economic baseline")}>
    <header><strong>{uiString("Native economic baseline")}</strong>
      <span className="oh-treasury-muted">{uiString(sheet?.territorialComponents?.length?"Mapped baseline":"Aggregate only")}</span></header>
    <dl className="oh-treasury-rows">
      <ValueRow label="Native GDP (USD 2026)" before={sheet.economy?.gdp} format={money}/>
      <ValueRow label="Native population" before={sheet.population?.total} format={number}/>
    </dl>
    <p className="oh-treasury-muted">{uiString("These are the native backend readings used by the simulation. Independent custom Statistics are not changed by this repair.")}</p>
    {eligible && !review && <button type="button" className="oh-treasury-review-launch oh-tap-row" disabled={Boolean(busy)||isSimulationBusy()} onClick={()=>start()}>
      {uiString(busy==="estimate"?"Assessing native baseline.":"Review mapped native baseline")}
    </button>}
    {eligible && !review && <p className="oh-treasury-muted">{uiString("Requests a new map-aware estimate for review. No figures are saved until approval.")}</p>}
    {eligible && review && <div className="oh-treasury-review">
      <strong>{uiString("Proposed native calibration")}</strong>
      <p className="oh-treasury-muted">{uiString("Current → proposed. These are estimates, not independently verified historical measurements.")}</p>
      <dl className="oh-treasury-rows">
        <ValueRow label="Native GDP (USD 2026)" before={review.before.gdp} after={review.after.gdp} format={money}/>
        <ValueRow label="Native population" before={review.before.population} after={review.after.population} format={number}/>
        <ValueRow label="Public debt (% of GDP)" before={review.before.publicDebt} after={review.after.publicDebt} format={percent}/>
        <ValueRow label="Budget balance (% of GDP)" before={review.before.budgetBalance} after={review.after.budgetBalance} format={percent}/>
      </dl>
      <div className="oh-treasury-source">
        <strong>{uiString("Calibration evidence")}</strong>
        <p data-no-translate>{review.estimate.populationCalibration.historyAuthorityCutoff}: {review.estimate.populationCalibration.basis}</p>
        <p data-no-translate>{review.estimate.economicCalibration.anchorYear} {review.estimate.economicCalibration.anchorCurrency}: {review.estimate.economicCalibration.basis}</p>
        <p data-no-translate>{review.estimate.components.length} {uiString("Territorial components")}</p>
      </div>
      <p className="oh-treasury-muted">{uiString("Approval replaces only the native territorial population and GDP baseline. Existing booked debt amounts and cash are preserved; a debt ratio may change with GDP. Independent custom readings remain separate.")}</p>
      <button type="button" disabled={Boolean(busy)||isSimulationBusy()} onClick={()=>start(true)}>{uiString(busy==="apply"?"Saving native baseline.":"Approve native calibration")}</button>
      <button type="button" disabled={Boolean(busy)} onClick={()=>{setReview(null);setError("");}}>{uiString("Cancel")}</button>
    </div>}
    {error && <p role="alert" className="oh-treasury-muted">{error}</p>}
  </section>;
}
