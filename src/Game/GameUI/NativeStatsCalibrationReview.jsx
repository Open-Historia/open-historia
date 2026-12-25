/*! Open Historia - explicit native backend review, separate from custom readings. */
import React, { useEffect, useRef, useState } from "react";
import { confirmNativeStatsCalibration, proposeNativeStatsCalibration } from "../AI/gameplayLazy.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { nativeStatsCalibrationAllowed, nativeStatsCalibrationIntent } from "../../runtime/nativeStatsCalibrationReview.js";
import { uiString } from "../../runtime/translator.js";
import "./governmentPortfolio.css";

const number = value => value === null || value === undefined ? uiString("Not assessed") : value.toLocaleString();
const money = value => value === null || value === undefined ? uiString("Not assessed") : "$" + number(value);
const percent = value => value === null || value === undefined ? uiString("Not assessed") : number(value) + "%";
const ValueRow = ({ label, before, after, format }) => <>
  <dt>{uiString(label)}</dt>
  <dd data-no-translate>{format(before)}{after !== undefined && <> {"\u2192"} {format(after)}</>}</dd>
</>;

function ScopeReviewDraft({draft,busy,onSubmit,onRetry,onCancel}){
  const scope=draft.scopeDraft,legacy=scope.kind==="legacy";
  const previous=draft.basis.scopeReview;
  const [confirmed,setConfirmed]=useState(false);
  const [showAll,setShowAll]=useState(false);
  const [mapping,setMapping]=useState(()=>Object.fromEntries((scope.membership??[]).map(row=>[row.geography,row.regionIds])));
  const [values,setValues]=useState(()=>Object.fromEntries((scope.rows??[]).map(row=>[row.geography,{population:"",gdpPerCapita:"",group:""}])));
  const regions=[...(scope.regions??[])].sort((a,b)=>a.name.localeCompare(b.name));
  const rows=(scope.membership??[]).map(row=>({geography:row.geography,regionIds:mapping[row.geography]}));
  const ids=rows.flatMap(row=>row.regionIds);
  const validMapping=rows.length>0&&rows.every(row=>row.regionIds.length)&&new Set(ids).size===ids.length;
  const validValues=(scope.rows??[]).every(row=>{
    const v=values[row.geography];
    return v.group&&v.population.trim()&&v.gdpPerCapita.trim()
      && Number.isSafeInteger(Number(v.population))&&Number(v.population)>=0
      && Number.isFinite(Number(v.gdpPerCapita))&&Number(v.gdpPerCapita)>0;
  });
  const ready=confirmed&&(legacy?validMapping:validValues);
  const change=(name,key,value)=>{setValues(old=>({...old,[name]:{...old[name],[key]:value}}));setConfirmed(false);};
  const submit=()=>{
    if(!ready||busy)return;
    // i18n-ignore: persisted provenance, not a UI translation.
    const input=legacy?{source:"Player-reviewed named region selections from the current map; legacy scope is not independently verified.",membership:rows,additions:[]}:
      {...previous,source:previous?.source??"Saved native membership; player-reviewed estimates for unassessed territory.",additions:[...(previous?.additions??[]),...scope.rows.map(row=>{
        const v=values[row.geography];
        return {regionIds:row.regionIds,population:Number(v.population),gdpPerCapita:Number(v.gdpPerCapita),group:v.group,source:"Player-provided estimate, not independently verified."};
      })]};
    onSubmit(input);
  };
  return <div data-oh-part="stats.territoryReview" className="oh-treasury-review oh-native-scope-review" data-oh-native-scope-draft={scope.kind}>
    <strong>{uiString("Territorial reconciliation")}</strong>
    <p className="oh-treasury-muted">{uiString("Automatic reconciliation could not finish. Your existing statistics are unchanged.")}</p>
    {draft.scopeProblem && <p role="alert" className="oh-treasury-muted">{draft.scopeProblem}</p>}
    <button data-oh-part="stats.territoryRetry" type="button" disabled={busy} onClick={onRetry}>{uiString("Retry")}</button>
    <button data-oh-part="stats.territoryCancel" type="button" disabled={busy} onClick={onCancel}>{uiString("Cancel")}</button>
    <details data-oh-part="stats.territoryByHand">
      <summary>{uiString("Review manually")}</summary>
      {legacy ? <>
        <p className="oh-treasury-muted">{uiString("Choose the current regions that correspond to the old names. Leave uncertain matches unresolved.")}</p>
        <p>{number(rows.filter(row=>row.regionIds.length).length)} / {uiString("{{componentCount}} territorial components",{componentCount:rows.length})}</p>
        <label className="oh-treasury-confirm"><input data-oh-part="stats.territoryShowAll" type="checkbox" checked={showAll} onChange={event=>setShowAll(event.target.checked)}/>{uiString("Show all")}</label>
        <div className="oh-native-scope-mapping">
          {scope.membership.filter(row=>showAll||!row.regionIds.length).map(row=>{
            const used=new Set(rows.filter(other=>other.geography!==row.geography).flatMap(other=>other.regionIds));
            const available=regions.filter(region=>!used.has(region.id));
            return <label key={row.geography}>
              <span data-no-translate>{row.geography}</span>
              <select data-oh-part="stats.territoryRegions" multiple size={Math.min(5,Math.max(2,available.length))} aria-label={row.geography} value={mapping[row.geography]}
                onChange={event=>{const selected=Array.from(event.target.selectedOptions,option=>option.value);setMapping(old=>({...old,[row.geography]:selected}));setConfirmed(false);}}>
                {available.map(region=><option key={region.id} value={region.id}>{region.name}{region.baseOwner?" ("+region.baseOwner+")":""}</option>)}
              </select>
            </label>;
          })}
        </div>
      </> : <>
        <p className="oh-treasury-muted">{uiString("Review only the unassessed territorial components below. Retained economic values will not change.")}</p>
        {scope.rows.map(row=><div data-oh-part="stats.territoryNew" className="oh-treasury-source" key={row.geography} data-oh-native-new-component={row.regionIds.join(",")}>
          <strong data-no-translate>{row.names.join(", ")}</strong>
          <label>{uiString("Economic group")}
            <select data-oh-part="stats.territoryGroup" value={values[row.geography].group} onChange={event=>change(row.geography,"group",event.target.value)}>
              <option value="">{uiString("Select")}</option>
              <option value="core">{uiString("Core")}</option>
              <option value="integrated">{uiString("Integrated")}</option>
              <option value="overseas/dependent">{uiString("Overseas/dependent")}</option>
            </select>
          </label>
          <label>{uiString("Population")}<input data-oh-part="stats.territoryPopulation" type="number" min="0" step="1" value={values[row.geography].population} onChange={event=>change(row.geography,"population",event.target.value)}/></label>
          <label>{uiString("GDP per capita · 2026-USD equivalent")}<input data-oh-part="stats.territoryIncome" type="number" min="0.01" step="0.01" value={values[row.geography].gdpPerCapita} onChange={event=>change(row.geography,"gdpPerCapita",event.target.value)}/></label>
        </div>)}
      </>}
      <label className="oh-treasury-confirm"><input data-oh-part="stats.territoryTick" type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>{uiString("I have reviewed the proposed changes.")}</label>
      <button data-oh-part="stats.territorySubmit" type="button" disabled={!ready||busy} onClick={submit}>{uiString("Review territorial reconciliation")}</button>
    </details>
  </div>;
}

function ScopeChanges({review}){
  const scope=review.basis.scopeReview;
  if(!scope)return null;
  const regions=new Map((review.basis.territory.scopeRegions??[]).map(region=>[region.id,region.name]));
  const renamed=(scope.membership??[]).map(row=>({old:row.geography,names:row.regionIds.map(id=>regions.get(id)).filter(Boolean)}))
    .filter(row=>row.names.length&&(row.names.length!==1||row.names[0]!==row.old));
  return <div data-oh-part="stats.territoryChanges" className="oh-treasury-source">
    <strong>{uiString("Review proposed territorial changes")}</strong>
    <p className="oh-treasury-muted">{uiString("Current → proposed. These are estimates, not independently verified historical measurements.")}</p>
    {renamed.map(row=><p key={row.old} data-no-translate>{row.old} {"\u2192"} {row.names.join(", ")}</p>)}
    {review.accounting.added.map(row=><div key={row.regionIds.join(",")} className="oh-treasury-source">
      <strong data-no-translate>{row.component.geography}</strong>
      <dl className="oh-treasury-rows">
        <ValueRow label="Population" before={row.component.population} format={number}/>
        <ValueRow label="GDP per capita · 2026-USD equivalent" before={row.component.gdpPerCapita} format={money}/>
        <dt>{uiString("Economic group")}</dt><dd>{uiString(row.component.group==="core"?"Core":row.component.group==="integrated"?"Integrated":"Overseas/dependent")}</dd>
      </dl>
      {row.source && <p data-no-translate>{row.source}</p>}
    </div>)}
    <details><summary>{uiString("Source")}</summary><p data-no-translate>{scope.source}</p></details>
  </div>;
}

export default function NativeStatsCalibrationReview({ target, sheet, definition, own, shared, gameKey, date, round }) {
  const eligible = nativeStatsCalibrationAllowed(sheet, definition, { own, shared });
  let intent = null;
  try {
    intent = nativeStatsCalibrationIntent(sheet);
  } catch {
    intent = null;
  }
  const canRevalue = nativeStatsCalibrationAllowed(sheet,definition,{own,shared,intent:"revalue"});
  const calibrated = Boolean(definition?.custom && sheet?.territorialComponents?.length && sheet?.statAssessmentReceipts?.some(row=>["manual-native-calibration","manual-native-reconciliation","manual-native-revaluation"].includes(row.kind)));
  const [review,setReview] = useState(null);
  const [scopeDraft,setScopeDraft] = useState(null);
  const [busy,setBusy] = useState("");
  const [error,setError] = useState("");
  const controller = useRef(null);
  // The keyed parent remounts on campaign/polity/date/round. Discard all
  // unsaved proposals when it closes; never commit from a stale selection.
  useEffect(()=>()=>controller.current?.abort(),[]);
  const start = async (apply=false, requestedIntent=intent, scopeReview, draft) => {
    if (busy || isSimulationBusy() || !eligible) return;
    const request = new AbortController();
    controller.current?.abort();
    controller.current = request;
    setBusy(apply?"apply":"estimate");setError("");
    try {
      if (apply) {
        await confirmNativeStatsCalibration({ review, approved:true, revaluationApproved:review.intent==="revalue", signal:request.signal });
        if (!request.signal.aborted) {setReview(null);setScopeDraft(null);}
      } else {
        const next=await proposeNativeStatsCalibration({code:target,signal:request.signal,intent:requestedIntent,
          ...(scopeReview?{scopeReview,scopeDraftBasis:draft.basis,scopeDraftPrevious:draft.expectedPrevious}:{})});
        if (request.signal.aborted) return;
        if (next.basis.gameId!==gameKey || next.basis.country!==target || next.basis.date!==date || next.basis.round!==round) throw new Error(uiString("The campaign or native calibration basis changed. Review it again."));
        if(next.scopeDraft){setScopeDraft(next);setReview(null);}else{setReview(next);setScopeDraft(null);}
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
  return <section data-oh-part="stats.baseline" className="oh-treasury-card" data-oh-native-calibration aria-label={uiString("Native economic baseline")}>
    <header data-oh-part="stats.baselineHeader"><strong>{uiString("Native economic baseline")}</strong>
      <span className="oh-treasury-muted">{uiString(sheet?.territorialComponents?.length?"Mapped baseline":"Aggregate only")}</span></header>
    <dl className="oh-treasury-rows">
      <ValueRow label="Native GDP (USD 2026)" before={sheet.economy?.gdp} format={money}/>
      <ValueRow label="Native population" before={sheet.population?.total} format={number}/>
    </dl>
    <p className="oh-treasury-muted">{uiString("These are the native backend readings used by the simulation. Independent custom Statistics are not changed by this repair.")}</p>
    {eligible && !review && !scopeDraft && <button data-oh-part="stats.baselineReview" type="button" className="oh-treasury-review-launch oh-tap-row" disabled={Boolean(busy)||isSimulationBusy()} onClick={()=>start()}>
      {uiString(busy==="estimate"?"Assessing native baseline.":intent==="reconcile"?"Review territorial reconciliation":"Review mapped native baseline")}
    </button>}
    {eligible && !review && !scopeDraft && <p className="oh-treasury-muted">{uiString(intent==="reconcile"?"The game matches regions and estimates only new territory if needed. Review before saving.":"Requests a new map-aware estimate for review. No figures are saved until approval.")}</p>}
    {canRevalue && !review && !scopeDraft && <details data-oh-part="stats.revaluation">
      <summary>{uiString("Economic revaluation")}</summary>
      <p className="oh-treasury-muted">{uiString("Revaluation replaces the established economic baseline. Use it to correct valuation, not to reconcile territory.")}</p>
      <button data-oh-part="stats.revalue" type="button" className="oh-treasury-review-launch oh-tap-row" disabled={Boolean(busy)||isSimulationBusy()} onClick={()=>start(false,"revalue")}>{uiString("Review economic revaluation")}</button>
    </details>}
    {eligible && scopeDraft && <ScopeReviewDraft key={scopeDraft.scopeDraft.kind+":"+scopeDraft.basis.territory.fingerprint}
      draft={scopeDraft} busy={Boolean(busy)||isSimulationBusy()}
      onSubmit={input=>start(false,"reconcile",input,scopeDraft)}
      onRetry={()=>start(false,"reconcile",scopeDraft.basis.scopeReview,scopeDraft)}
      onCancel={()=>{setScopeDraft(null);setError("");}}/>}
    {eligible && review && <div data-oh-part="stats.baselineProposal" className="oh-treasury-review">
      <strong>{uiString(review.intent==="reconcile"?"Territorial reconciliation":review.intent==="revalue"?"Economic revaluation":"Proposed native calibration")}</strong>
      {review.intent!=="reconcile" && <p className="oh-treasury-muted">{uiString("Current → proposed. These are estimates, not independently verified historical measurements.")}</p>}
      {review.intent==="revalue" && <p className="oh-treasury-muted">{uiString("Revaluation replaces the established economic baseline. Use it to correct valuation, not to reconcile territory.")}</p>}
      <dl className="oh-treasury-rows">
        <ValueRow label="Native GDP (USD 2026)" before={review.before.gdp} after={review.after.gdp} format={money}/>
        <ValueRow label="Native population" before={review.before.population} after={review.after.population} format={number}/>
        <ValueRow label="Public debt (% of GDP)" before={review.before.publicDebt} after={review.after.publicDebt} format={percent}/>
        <ValueRow label="Budget balance (% of GDP)" before={review.before.budgetBalance} after={review.after.budgetBalance} format={percent}/>
      </dl>
      {[["Current",review.expectedPrevious],["Proposed",review.expectedNext]].map(([label,record])=>
        record.population?.coreIntegrated!==undefined && record.population?.otherTerritories!==undefined &&
        <p key={label} className="oh-treasury-muted">{uiString(label)}: {uiString("Core/integrated {{formatPopulation}} · Other territories {{formatPopulation2}}",{formatPopulation:number(record.population.coreIntegrated),formatPopulation2:number(record.population.otherTerritories)})}</p>)}
      {review.accounting ? <div className="oh-treasury-source">
        <strong>{uiString("Territorial reconciliation")}</strong>
        <dl className="oh-treasury-rows">
          {[[ "Retained",review.accounting.retained ],["Removed",review.accounting.removed],["Added",review.accounting.added.map(row=>row.component)]].map(([label,rows])=><React.Fragment key={label}>
            <dt>{uiString(label)}</dt><dd data-no-translate>{number(rows.length)} · {money(Math.round(rows.reduce((sum,row)=>sum+row.population*row.gdpPerCapita,0)))}</dd>
          </React.Fragment>)}
        </dl>
      </div> : <div className="oh-treasury-source">
        <strong>{uiString("Calibration evidence")}</strong>
        <p data-no-translate>{review.estimate.populationCalibration.historyAuthorityCutoff}: {review.estimate.populationCalibration.basis}</p>
        <p data-no-translate>{review.estimate.economicCalibration.anchorYear} {review.estimate.economicCalibration.anchorCurrency}: {review.estimate.economicCalibration.basis}</p>
        <p data-no-translate>{review.estimate.components.length} {uiString("Territorial components")}</p>
      </div>}
      {review.basis.scopeReview && <ScopeChanges review={review}/>}
      <p className="oh-treasury-muted">{uiString("Approval replaces only the native territorial population and GDP baseline. Existing booked debt amounts and cash are preserved; a debt ratio may change with GDP. Independent custom readings remain separate.")}</p>
      <button data-oh-part="stats.baselineApprove" type="button" disabled={Boolean(busy)||isSimulationBusy()} onClick={()=>start(true)}>{uiString(busy==="apply"?"Saving native baseline.":review.intent==="revalue"?"Approve economic revaluation":review.intent==="reconcile"?"Approve territorial reconciliation":"Approve native calibration")}</button>
      <button data-oh-part="stats.baselineCancel" type="button" disabled={Boolean(busy)} onClick={()=>{setReview(null);setError("");}}>{uiString("Cancel")}</button>
    </div>}
    {error && <p role="alert" className="oh-treasury-muted">{error}</p>}
  </section>;
}
