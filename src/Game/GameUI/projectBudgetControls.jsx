/*! Player-owned Project spending authority, with a separate review step. */
import React, { useState, useRef, useLayoutEffect } from "react";
import { ECONOMIC_DISPLAY_CURRENCIES, formatEconomicDisplayMinor, formatEconomicDisplayValue } from "../../runtime/economicDisplayCurrency.js";
import { parseProjectBudgetInput, projectBudgetInputValue, prepareProjectBudgetAmendment, applyProjectBudgetAmendment } from "../../runtime/projectBudgetAuthority.js";
import { readGameData, readWorldState, mutateWorldState } from "../../runtime/gameState.js";
import { loadStatSheetDefinition } from "../../runtime/statsSheet.js";
import { getLibraryState } from "../../runtime/library.js";
import { playerWriteOptions } from "../../runtime/playerControlActions.js";
import { assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { unseenEvents } from "../../runtime/unseenEvents.js";
import { isSimulationBusy, enterSimulation, endSimulation } from "../AI/simulationStatus.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { PROJECT_BENEFIT_VERSION } from "../../runtime/projectEngine.js";
import { uiString } from "../../runtime/translator.js";

const field={background:"var(--oh-ui-surface, #192b3b)",border:"1px solid var(--oh-ui-line, rgba(255,255,255,.2))",borderRadius:5,color:"inherit",padding:".35rem .45rem",font:"inherit",minWidth:0};
const label={display:"flex",flexDirection:"column",gap:".3rem",fontSize:".72rem"};
const line={display:"flex",alignItems:"center",justifyContent:"space-between",gap:".5rem",flexWrap:"wrap"};
// Group only the displayed integer part. Keep the underlying decimal text
// unchanged so exact-cent parsing and the existing approval path stay intact.
const groupAmount = value => /^\d+(?:\.\d*)?$/.test(value)
  ? value.replace(/^\d+/, digits => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ","))
  : value;
const BudgetAmountInput = ({value,onChange,...props}) => {
  const ref=useRef(null);
  const caret=useRef(null);
  const [editTick,setEditTick]=useState(0);
  useLayoutEffect(()=>{
    if(caret.current===null||!ref.current)return;
    const target=caret.current;
    caret.current=null;
    const text=ref.current.value;
    let pos=0,seen=0;
    while(pos<text.length&&seen<target){if(text[pos]!==",")seen++;pos++;}
    ref.current.setSelectionRange(pos,pos);
  },[value,editTick]);
  const change=e=>{
    const text=e.target.value;
    // Commas are display separators, never decimal input. Invalid pasted
    // formats remain invalid rather than being silently reinterpreted.
    if(e.nativeEvent?.data?.includes(",") && !/^\d{1,3}(?:,\d{3})+(?:\.\d{0,2})?$/.test(text)){
      caret.current=null;onChange(text);return;
    }
    const raw=groupAmount(value)===value && value.includes(",") && !/^\d+(?:\.\d*)?$/.test(value)
      ? text : text.replaceAll(",","");
    caret.current=text.slice(0,e.target.selectionStart??text.length).replaceAll(",","").length;
    onChange(raw);setEditTick(n=>n+1);
  };
  return <input {...props} ref={ref} inputMode="decimal" maxLength={32}
    value={groupAmount(value)} onChange={change}
    onPaste={e=>{
      const text=e.clipboardData.getData("text").trim();
      if(text.includes(",")&&!/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(text)){
        e.preventDefault();caret.current=null;onChange(text);
      }
    }}/>;
};

export const ProjectBudgetInput = ({amount,onAmount,currency,onCurrency,disabled=false,amendment=false,compact=false,inputChrome=field}) => (
  <div data-oh-part="projects.budgetLimit" style={{...label, ...(compact?{padding:".35rem .82rem",background:"var(--oh-ui-header, #101a26)"}:{})}}>
    <label style={line}>
      <span>{uiString("Maximum monthly expenditure")}</span>
      <span style={{display:"flex",gap:".3rem",flex:"1 1 11rem"}}>
        <BudgetAmountInput data-oh-part="projects.budgetAmount" style={{...inputChrome,flex:1,width:"100%",minWidth:0}} value={amount} onChange={onAmount}
          disabled={disabled} aria-label={uiString("Maximum monthly expenditure")} placeholder={uiString("Optional")}/>
        <select data-oh-part="projects.budgetCurrency" aria-label={uiString("Currency")} style={{...inputChrome,width:"auto",minWidth:0}} value={currency} disabled={disabled} onChange={e=>onCurrency(e.target.value)}>
          {ECONOMIC_DISPLAY_CURRENCIES.map(row=><option key={row.code} value={row.code}>{row.code}</option>)}
        </select>
      </span>
    </label>
    <span style={{opacity:.7,fontSize:".66rem"}}>{amendment?uiString("Blank removes the ceiling after approval."):uiString("Optional 30-day ceiling, including overruns and financing.")}</span>
  </div>
);

const shownCeiling=(plan,currency)=>plan?.monthlyCeilingMinor===undefined?uiString("No ceiling"):formatEconomicDisplayMinor(plan.monthlyCeilingMinor,currency);
export const ProjectBudgetReviewFacts = ({draft,currency}) => <div data-oh-part="projects.budgetChange" style={{display:"flex",flexDirection:"column",gap:".35rem",fontSize:".72rem"}}>
  <div style={line}><span>{uiString("Current monthly commitment")}</span><strong>{formatEconomicDisplayValue(draft.previousCommitment,currency)}</strong></div>
  <div style={line}><span>{uiString("Proposed monthly commitment")}</span><strong>{formatEconomicDisplayValue(draft.proposedCommitment,currency)}</strong></div>
  <div style={line}><span>{uiString("Maximum monthly expenditure")}</span><strong>{shownCeiling(draft.previousPlan,currency)} → {shownCeiling(draft.plan,currency)}</strong></div>
  <div style={line}><span>{uiString("Base monthly cost")}</span><strong>{formatEconomicDisplayValue(draft.previousPlan.monthlyCost,currency)} → {formatEconomicDisplayValue(draft.plan.monthlyCost,currency)}</strong></div>
  <div style={line}><span>{uiString("Days of work")}</span><strong>{draft.previousPlan.durationDays} → {draft.plan.durationDays}</strong></div>
  <span style={{opacity:.75}}>{uiString("Completed work and historical payments are preserved. Lower funding may slow work or reduce recurring benefits.")}</span>
</div>;

const currentCampaign=()=>String(getLibraryState()?.activeGameId||"");
export const commitManualBudgetAmendment = async ({draft,campaign}) => {
  const ready=()=>{
    if(!campaign||currentCampaign()!==campaign||isSharedMultiplayerSession())throw new Error("Campaign changed before Project approval.");
  };
  ready();
  if(isSimulationBusy())throw new Error("Finish the current simulation before starting the Project.");
  await enterSimulation();
  try{
    ready();
    const game=await readGameData({force:true});
    assertActorStamp(draft.scope,game);
    await mutateWorldState(async world=>{
      ready();
      const latest=await readGameData({force:true});
      assertActorStamp(draft.scope,latest);
      if(world.activeInteractive||unseenEvents.unseenFor(world).size)throw new Error("Finish the current event reveal before starting the Project.");
      const statDefinition=await loadStatSheetDefinition();
      ready();
      return applyProjectBudgetAmendment({world,game:latest,draft,statDefinition});
    },playerWriteOptions(game,campaign));
  }finally{endSimulation();}
};

export const ProjectBudgetEditor = ({project,displayCurrency,disabled=false,chrome,Chevron}) => {
  const {ghostButtonStyle,accentButtonStyle,inputStyle,smallLabel}=chrome;
  const [open,setOpen]=useState(false);
  const [amount,setAmount]=useState("");
  const [currency,setCurrency]=useState(displayCurrency);
  const [cost,setCost]=useState("");
  const [duration,setDuration]=useState("");
  const [review,setReview]=useState(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const toggle=()=>{
    if(pending.current)return;
    setOpen(!open);setReview(null);setError("");setCost("");setDuration("");
    setCurrency(displayCurrency);setAmount(projectBudgetInputValue(project.plan.monthlyCeilingMinor,displayCurrency));
  };
  const change=setter=>value=>{setter(value);setReview(null);setError("");};
  const changeCurrency=nextCurrency=>{
    const prevInput=projectBudgetInputValue(project.plan.monthlyCeilingMinor,currency);
    if(amount===prevInput){
      setAmount(projectBudgetInputValue(project.plan.monthlyCeilingMinor,nextCurrency));
    }else if(amount.trim()){
      const minor=parseProjectBudgetInput(amount,currency);
      if(minor!==null)setAmount(projectBudgetInputValue(minor,nextCurrency));
    }
    setCurrency(nextCurrency);setReview(null);setError("");
  };
  const prepare=async()=>{
    if(disabled||pending.current)return;
    pending.current=true;setBusy(true);setError("");setReview(null);
    try{
      const campaign=currentCampaign();
      if(!campaign||isSharedMultiplayerSession()||isSimulationBusy())throw new Error("Finish the current simulation before starting the Project.");
      const game=await readGameData({force:true});
      const world=await readWorldState({force:true});
      if(currentCampaign()!==campaign)throw new Error("Campaign changed before Project approval.");
      const current=world.projects.find(row=>row.id===project.id);
      if(!current||JSON.stringify(current.plan)!==JSON.stringify(project.plan))throw new Error("Project changed since budget review. Review again.");
      const proposal={projectId:project.id};
      const currentInput=projectBudgetInputValue(current.plan.monthlyCeilingMinor,currency);
      if(amount!==currentInput)proposal.monthlyCeilingMinor=parseProjectBudgetInput(amount,currency)??null;
      if(cost.trim())proposal.monthlyCost=parseProjectBudgetInput(cost,currency)/100;
      if(duration.trim())proposal.durationDays=Number(duration);
      const statDefinition=await loadStatSheetDefinition();
      if(currentCampaign()!==campaign)throw new Error("Campaign changed before Project approval.");
      const draft=prepareProjectBudgetAmendment({world,game,proposal,statDefinition});
      setReview({draft,campaign});
    }catch(error){setError(String(error.message||error));}
    finally{pending.current=false;setBusy(false);}
  };
  const approve=async()=>{
    if(!review||disabled||pending.current)return;
    pending.current=true;setBusy(true);setError("");
    try{await commitManualBudgetAmendment(review);setReview(null);setOpen(false);}
    catch(error){setError(String(error.message||error));}
    finally{pending.current=false;setBusy(false);}
  };
  return <section data-oh-part="projects.budget" style={{marginTop:".6rem",paddingTop:".55rem",borderTop:"1px solid rgba(255,255,255,0.07)",minWidth:0}}>
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:".5rem"}}>
      <div style={{minWidth:0,display:"flex",flexDirection:"column",gap:".2rem"}}>
        <span style={smallLabel}>{uiString("Maximum monthly expenditure")}</span>
        <span style={{fontSize:".75rem",fontWeight:600,overflowWrap:"anywhere"}}>{shownCeiling(project.plan,displayCurrency)}</span>
      </div>
      <button data-oh-part="projects.budgetEdit" className="oh-tap-row" style={{...ghostButtonStyle,display:"inline-flex",alignItems:"center",gap:".35rem",flexShrink:0,opacity:disabled||busy ? .5 : 1}}
        type="button" aria-expanded={open} aria-label={uiString("Edit Project budget")} disabled={disabled||busy} onClick={toggle}>
        {open?uiString("Collapse"):uiString("Edit")} <Chevron open={open}/>
      </button>
    </div>
    {open&&<div data-oh-part="projects.budgetEditor" style={{display:"flex",flexDirection:"column",gap:".5rem",marginTop:".55rem",padding:".65rem",border:"1px solid var(--oh-ui-line, rgba(255,255,255,0.12))",borderRadius:"8px",background:"rgba(255,255,255,0.025)"}}>
      <ProjectBudgetInput amount={amount} onAmount={change(setAmount)} currency={currency} onCurrency={changeCurrency} amendment disabled={busy} inputChrome={inputStyle}/>
      {project.plan.benefitVersion===PROJECT_BENEFIT_VERSION&&<>
        <label style={label}>{uiString("New base monthly cost (optional)")} ({currency})
          <BudgetAmountInput data-oh-part="projects.budgetCost" style={inputStyle} value={cost} onChange={change(setCost)} disabled={busy}/>
        </label>
        {!project.established&&<label style={label}>{uiString("New duration in days (optional)")}
          <input data-oh-part="projects.budgetDays" style={inputStyle} inputMode="numeric" maxLength={4} value={duration} onChange={e=>change(setDuration)(e.target.value)} disabled={busy}/>
        </label>}
      </>}
      {review&&<ProjectBudgetReviewFacts draft={review.draft} currency={currency}/>}
      {error&&<div data-oh-part="projects.problem" role="alert" style={{color:"#fca5a5"}}>{error}</div>}
      <div style={{display:"flex",justifyContent:"flex-end"}}>
        <button data-oh-part="projects.budgetApprove" className="oh-tap-row" style={{...accentButtonStyle,opacity:disabled||busy ? .5 : 1}} type="button" disabled={disabled||busy}
          onClick={review?approve:prepare}>{review?uiString("Approve amendment"):uiString("Review budget amendment")}</button>
      </div>
    </div>}
  </section>;
};
