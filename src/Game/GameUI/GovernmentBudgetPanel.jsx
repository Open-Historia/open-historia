/*! Open Historia - native government budget composition and recorded cash flows. */
import React,{useCallback,useEffect,useRef,useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {formatFiscalMinor,fiscalCashBreakdown} from "../../runtime/nationalTreasuryFiscalView.js";
import {captureTreasuryBudgetReview,commitTreasuryBudgetReview} from "../../runtime/nationalTreasuryReview.js";
import {CONFIRM_BUDGET_COMPOSITION} from "../../runtime/nationalTreasuryBudgetReview.js";
import {assessTreasuryBudget} from "../AI/gameplayLazy.js";
import {JSON_URLS} from "../../runtime/assets.js";
import {useBackToClose} from "../../runtime/backToClose.js";

const cashLabels={revenue:"Government revenue",ordinary:"Ordinary expenditure paid",project:"Project spending from Treasury",
  interest:"Interest paid",principal:"Principal repaid (financing)",exceptionalIncome:"One-off income",
  exceptionalExpenditure:"One-off expenditure",reparationIncome:"Reparations received",reparationExpenditure:"Reparations paid",
  agreementIncome:"Agreement payments received",agreementExpenditure:"Agreement payments paid"};
const amount=(value,currency)=>formatFiscalMinor(String(value),currency);
const percentage=(part,total)=>BigInt(total)>0n?Number(BigInt(part)*10000n/BigInt(total))/100:0;

function BudgetRows({side,displayCurrency}){
  const rows=side.categories.map(row=>({...row,unclassified:false}));
  if(BigInt(side.unclassifiedMinor)>0n||!rows.length)rows.push({label:uiString("Unclassified"),amountMinor:side.unclassifiedMinor,unclassified:true});
  return <div data-oh-part="treasury.budgetLines" className="oh-budget-categories">{rows.map((row,i)=><div data-oh-part="treasury.budgetLine" key={row.unclassified?"unclassified":i} className="oh-budget-category">
    <div className="oh-budget-category-line"><span data-no-translate>{row.label}</span>
      <strong data-no-translate>{amount(row.amountMinor,displayCurrency)}</strong></div>
    <div className="oh-budget-track" aria-hidden="true"><span className={row.unclassified?"oh-budget-unclassified":""}
      style={{width:percentage(row.amountMinor,side.totalMinor)+"%"}}/></div>
  </div>)}</div>;
}
function BudgetSide({title,side,displayCurrency}){
  return <section data-oh-part="treasury.budgetSide" className="oh-budget-side">
    <div className="oh-budget-category-line"><strong>{uiString(title)}</strong><strong data-no-translate>{amount(side.totalMinor,displayCurrency)}</strong></div>
    {side.status==="unassessed"&&<span className="oh-treasury-muted">{uiString("Not assessed")}</span>}
    {side.status==="stale"&&<span className="oh-treasury-muted">{uiString("Budget estimate outdated after a rate change.")}</span>}
    <BudgetRows side={side} displayCurrency={displayCurrency}/>
    {side.previous&&<details data-oh-part="treasury.previousEstimate"><summary>{uiString("Previous estimate")}</summary>
      <div className="oh-budget-category-line"><span>{uiString(title)}</span><strong data-no-translate>{amount(side.previous.totalMinor,displayCurrency)}</strong></div>
      <BudgetRows side={side.previous} displayCurrency={displayCurrency}/>
    </details>}
  </section>;
}
function Composition({breakdown,displayCurrency}){
  return <>
    <div className="oh-budget-grid">
      <BudgetSide title="Revenue per 30 days" side={breakdown.revenue} displayCurrency={displayCurrency}/>
      <BudgetSide title="Ordinary expenditure per 30 days" side={breakdown.expenditure} displayCurrency={displayCurrency}/>
    </div>
    {breakdown.assessment&&<details data-oh-part="treasury.assessmentBasis">
      <summary>{uiString("Assessment basis")} <span data-no-translate>{breakdown.assessment.asOfDate}</span></summary>
      <p className="oh-treasury-muted">{uiString(breakdown.assessment.kind==="scenario"?"Scenario-authored":"Reviewed estimate")}</p>
      <p className="oh-treasury-muted" data-no-translate>{breakdown.assessment.basis}</p>
      <strong>{uiString("Uncertainty")}</strong><p className="oh-treasury-muted" data-no-translate>{breakdown.assessment.uncertainty}</p>
      {breakdown.assessment.evidence.length>0&&<details data-oh-part="treasury.evidence"><summary>{uiString("Recorded evidence")}</summary>
        {breakdown.assessment.evidence.map(source=>{
          const [id,date,title,description]=JSON.parse(source);
          return <details data-oh-part="treasury.evidenceItem" key={id}><summary data-no-translate>{date} {title||id}</summary><p data-no-translate>{description}</p></details>;
        })}
      </details>}
    </details>}
  </>;
}
const relevantChange=event=>event.type!=="oh:runtime-json-updated"||[JSON_URLS.world,JSON_URLS.game,JSON_URLS.events].includes(event.detail?.url);

function BudgetReview({owner,displayCurrency,onClose}){
  const alive=useRef(false),generation=useRef(0),pending=useRef(null),saving=useRef(false);
  const [ticket,setTicket]=useState(null),[busy,setBusy]=useState(false),[reason,setReason]=useState(""),
    [error,setError]=useState(""),[confirmed,setConfirmed]=useState(false);
  const invalidatePending=useCallback(()=>{
    generation.current++;pending.current?.abort();pending.current=null;
  },[]);
  useEffect(()=>{
    alive.current=true;
    const invalidate=event=>{
      if(!relevantChange(event)||saving.current)return;
      invalidatePending();
      setBusy(false);setTicket(null);setConfirmed(false);setReason("");
      setError(uiString("Campaign changed. Refresh before reviewing again."));
    };
    const switched=()=>{invalidatePending();onClose();};
    const events=["oh:runtime-json-updated","oh:rolled-back","oh:unseen-events-changed"];
    for(const name of events)window.addEventListener(name,invalidate);
    window.addEventListener("oh:active-game-changed",switched);
    return ()=>{alive.current=false;invalidatePending();
      for(const name of events)window.removeEventListener(name,invalidate);
      window.removeEventListener("oh:active-game-changed",switched);};
  },[onClose,invalidatePending]);
  const close=()=>{if(saving.current)return false;pending.current?.abort();onClose();return true;};
  useBackToClose(true,close);
  const request=async()=>{
    if(pending.current||saving.current)return;
    const controller=new AbortController();pending.current=controller;
    const seq=++generation.current;
    setBusy(true);setTicket(null);setConfirmed(false);setError("");setReason("");
    try{
      const captured=await captureTreasuryBudgetReview();
      controller.signal.throwIfAborted();
      if(captured.actor!==owner)throw new Error(uiString("Campaign changed. Refresh before reviewing again."));
      const result=await assessTreasuryBudget({expectedOwner:owner,
        expectedScope:{campaignId:captured.campaignId,gameUrl:captured.gameUrl},signal:controller.signal});
      if(!alive.current||seq!==generation.current||controller.signal.aborted)return;
      setReason(result.reason);
      if(result.status==="estimate")setTicket(result.ticket);
    }catch(failure){
      if(alive.current&&seq===generation.current&&!controller.signal.aborted)setError(failure?.message||uiString("Unable to review fiscal rates."));
    }finally{
      if(pending.current===controller)pending.current=null;
      if(alive.current&&seq===generation.current)setBusy(false);
    }
  };
  const confirm=async()=>{
    if(!ticket||!confirmed||busy||saving.current)return;
    saving.current=true;setBusy(true);setError("");
    try{
      await commitTreasuryBudgetReview(ticket,CONFIRM_BUDGET_COMPOSITION);
      if(alive.current)onClose();
    }catch(failure){
      if(alive.current){setTicket(null);setConfirmed(false);setError(failure?.message||uiString("Unable to review fiscal rates."));}
    }finally{saving.current=false;if(alive.current)setBusy(false);}
  };
  return <section data-oh-part="treasury.budgetReview" className="oh-treasury-review" aria-label={uiString("Review budget estimate")} onKeyDown={event=>{
    if(event.key==="Escape"&&!event.isComposing){event.stopPropagation();event.preventDefault();close();}
  }}>
    <header data-oh-part="treasury.reviewHeader"><strong>{uiString("Review budget estimate")}</strong><button data-oh-part="treasury.reviewClose" type="button" disabled={saving.current} onClick={close}>{uiString("Close")}</button></header>
    <p className="oh-treasury-muted">{uiString("Saving the estimate does not change cash or fiscal rates.")}</p>
    {error&&<p role="alert" className="oh-treasury-error">{error}</p>}
    {busy&&<p role="status">{uiString("Loading or saving fiscal review…")}</p>}
    {!busy&&<button data-oh-part="treasury.requestBudget" type="button" onClick={request}>{uiString("Request budget estimate")}</button>}
    {reason&&<p data-no-translate>{reason}</p>}
    {ticket&&<><Composition breakdown={ticket.review.breakdown} displayCurrency={displayCurrency}/>
      <label className="oh-treasury-confirm"><input data-oh-part="treasury.reviewTick" type="checkbox" checked={confirmed} disabled={busy}
        onChange={e=>setConfirmed(e.target.checked)}/><span>{uiString("I accept this budget composition as an estimate.")}</span></label>
      <button data-oh-part="treasury.reviewConfirm" type="button" disabled={busy||!confirmed} onClick={confirm}>{uiString("Accept budget estimate")}</button>
    </>}
  </section>;
}
function CashSide({title,total,rows,displayCurrency}){
  return <section data-oh-part="treasury.cashSide" className="oh-budget-side">
    <div className="oh-budget-category-line"><strong>{uiString(title)}</strong><strong data-no-translate>{amount(total,displayCurrency)}</strong></div>
    <dl className="oh-treasury-rows">{rows.filter(row=>BigInt(row.amountMinor)>0n||["revenue","ordinary"].includes(row.kind)).map(row=>
      <React.Fragment key={row.kind}><dt>{uiString(cashLabels[row.kind])}</dt><dd data-no-translate>{amount(row.amountMinor,displayCurrency)}</dd></React.Fragment>)}</dl>
  </section>;
}
export default function GovernmentBudgetPanel({view,fiscal,displayCurrency}){
  const [reviewing,setReviewing]=useState(false);
  const close=useCallback(()=>setReviewing(false),[]);
  const breakdown=view.budgetComposition,actual=fiscalCashBreakdown(fiscal);
  if(!breakdown||!["settled","opening"].includes(view.status))return null;
  return <div data-oh-part="treasury.budget" className="oh-government-budget">
    <section data-oh-part="treasury.budgetSection" className="oh-budget-section">
      <header><strong>{uiString("Budget composition")}</strong></header>
      <p className="oh-treasury-muted">{uiString("Composition of assessed 30-day rates; not actual payments.")}</p>
      {breakdown.assessment&&<p className="oh-treasury-muted">{uiString(breakdown.assessment.kind==="scenario"?"Scenario-authored":"Reviewed estimate")} <span data-no-translate>{breakdown.assessment.asOfDate}</span></p>}
      {!reviewing?<><Composition breakdown={breakdown} displayCurrency={displayCurrency}/>
        {view.status==="settled"&&<button data-oh-part="treasury.reviewBudget" className="oh-treasury-review-launch" type="button" onClick={()=>setReviewing(true)}>{uiString("Review budget estimate")}</button>}</>:
        <BudgetReview owner={view.owner} displayCurrency={displayCurrency} onClose={close}/>}
    </section>
    {actual&&<section data-oh-part="treasury.budgetSection" className="oh-budget-section">
      <header><strong>{uiString("Recorded cash flows")}</strong><span className="oh-treasury-muted" data-no-translate>{actual.fromDate} – {actual.toDate}</span></header>
      <p className="oh-treasury-muted">{uiString("Partial coverage; not the annual national budget balance.")}</p>
      <div className="oh-budget-grid">
        <CashSide title="Cash inflows" total={actual.incomeMinor} rows={actual.income} displayCurrency={displayCurrency}/>
        <CashSide title="Cash outflows" total={actual.expenditureMinor} rows={actual.expenditure} displayCurrency={displayCurrency}/>
      </div>
      <dl className="oh-treasury-rows">
        <dt>{uiString("Change in liquid cash")}</dt><dd data-no-translate>{amount(actual.cashDeltaMinor,displayCurrency)}</dd>
        {BigInt(actual.restrictedProjectFundingMinor)>0n&&<><dt>{uiString("Restricted loan-funded portion")}</dt><dd data-no-translate>{amount(actual.restrictedProjectFundingMinor,displayCurrency)}</dd></>}
      </dl>
    </section>}
    {view.agreementBoundaryTotals&&<section data-oh-part="treasury.budgetSection" className="oh-budget-section">
      <header><strong>{uiString("Agreement payments outside fiscal interval")}</strong><span data-no-translate>{view.agreementBoundaryTotals.date}</span></header>
      <dl className="oh-treasury-rows">
        <dt>{uiString("Agreement payments received")}</dt><dd data-no-translate>{amount(view.agreementBoundaryTotals.incomeMinor,displayCurrency)}</dd>
        <dt>{uiString("Agreement payments paid")}</dt><dd data-no-translate>{amount(view.agreementBoundaryTotals.expenditureMinor,displayCurrency)}</dd>
      </dl>
    </section>}
  </div>;
}
