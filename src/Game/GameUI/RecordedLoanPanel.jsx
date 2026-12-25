/*! Open Historia - explicit source-linked sovereign loan review. */
import React,{useEffect,useId,useMemo,useRef,useState} from "react";
import {bookProjectFinance,financeSourceText} from "../../runtime/projectFinanceWorld.js";
import {projectFinanceSnapshot} from "../../runtime/projectFinance.js";
import {draftRecordedLoan,inspectRecordedLoanForm,reviewedLoanEquivalenceBasis} from "../../runtime/recordedLoanDraft.js";
import {validEconomicDisplayCurrency,economicDisplayUnitLabel} from "../../runtime/economicDisplayCurrency.js";
import {formatTreasuryMinor,nationalTreasuryView} from "../../runtime/nationalTreasuryView.js";
import {compareGameDates} from "../../runtime/gameDates.js";
import {uiString} from "../../runtime/translator.js";

const empty=()=>({sourceId:"",sourceEvidence:"",lenderKey:"",currency:"",minorDigits:"2",amount:"",equivalent:"",valuation:"",rate:"",contractDate:"",maturity:"",proceedsScope:"",earmark:"",projectIds:[],debtTreatment:"",fullUnspentOutstanding:false,annualCouponConfirmed:false});
export function RecordedLoanPanel({review,displayCurrency,mayEdit,blockedReason,busy,status,onRefresh,onAccept,onBack,styles,projects,lenderOptions}){
  const {cardStyle,buttonStyle,fieldStyle,mutedStyle,flexStyle,gridStyle}=styles;
  const [form,setForm]=useState(empty),[query,setQuery]=useState(""),[preview,setPreview]=useState(null),[error,setError]=useState("");
  const panelRef=useRef(null),id=useId();
  const [attempted,setAttempted]=useState(false);
  useEffect(()=>{setForm(empty());setQuery("");setPreview(null);setError("");setAttempted(false);},[review,displayCurrency]);
  const source=review.events.find(e=>e.id===form.sourceId);
  const {errors,currency,digits,originalLimitMinor,limitMinor,annualRateBps}=inspectRecordedLoanForm(form,{source,gameDate:review.game.gameDate,displayCurrency,lenderKeys:["market:domestic","market:international",...lenderOptions.map(l=>l.key)]});
  const missing=Object.keys(errors);
  const labels={sourceId:"Source event",sourceEvidence:"Recorded evidence",lenderKey:"Borrow from",currency:"Contract currency",minorDigits:"Contract decimal places",amount:"Principal (millions)",rate:"Annual interest (%)",contractDate:"Contract date",maturity:"Maturity",valuation:"Accounting basis and receipt history",equivalent:"Requested amount (millions)",proceedsScope:"Earmark",earmark:"Exact recorded earmark",debtTreatment:"Debt treatment",fullUnspentOutstanding:"Confirm full disbursement, unspent proceeds, outstanding principal and no prior repayments or interest payments.",annualCouponConfirmed:"Confirm annual coupons and principal at maturity."};
  const danger="var(--oh-ui-danger, #f87171)";
  const invalidProps=key=>({"data-loan-field":key,"aria-required":true,"aria-invalid":errors[key]?true:undefined,"aria-describedby":errors[key]?id+"-"+key:undefined});
  const inputStyle=key=>errors[key]?{...fieldStyle,borderColor:danger}:fieldStyle;
  const hint=key=>errors[key]&&<small id={id+"-"+key} style={{color:danger}}>{uiString(errors[key])}</small>;
  const feedback=blockedReason||status;
  const blocked=feedback&&<div data-oh-part="finance.problem" role="status" style={{...mutedStyle,color:danger,border:"1px solid "+danger,borderRadius:8,padding:".65rem"}}>{feedback}{blockedReason&&!busy&&onRefresh&&<button data-oh-part="finance.refresh" type="button" style={{...buttonStyle,display:"block",marginTop:8}} onClick={onRefresh}>{uiString("Refresh record")}</button>}</div>;
  const rows=useMemo(()=>{
    const booked=new Set((review.world.projectFinance?.receipts??[]).map(r=>r.sourceEventId));
    const q=query.trim().toLocaleLowerCase();
    const priority=e=>/\b(?:loan|borrow|bond|credit|financ|lending|disburs)/i.test(e.title+" "+e.description)?1:0;
    return review.events.filter(e=>!booked.has(e.id)&&(!q||(e.title+" "+e.description).toLocaleLowerCase().includes(q)))
      .sort((a,b)=>priority(b)-priority(a)||compareGameDates(b.date,a.date));
  },[review,query]);
  const update=(key,value)=>{setForm(old=>({...old,[key]:value}));setPreview(null);setError("");};
  const selectSource=id=>{
    const event=review.events.find(e=>e.id===id),suggested=draftRecordedLoan(event);
    setForm({...empty(),sourceId:id,...suggested,valuation:validEconomicDisplayCurrency(suggested.currency)?"modeled":""});
    setPreview(null);setError("");setAttempted(false);
  };
  const field=(key,label,props={})=><label style={{display:"grid",gap:4,minWidth:0,fontSize:".79rem"}}>
    {uiString(label)}<input data-oh-part="finance.field" style={inputStyle(key)} disabled={!mayEdit} value={form[key]} onChange={event=>update(key,event.target.value)} {...props} {...invalidProps(key)}/>{hint(key)}</label>;
  const select=(key,label,choices,placeholder="Select")=><label style={{display:"grid",gap:4,minWidth:0,fontSize:".79rem"}}>
    {uiString(label)}<select data-oh-part="finance.choice" style={inputStyle(key)} disabled={!mayEdit} value={form[key]} onChange={event=>update(key,event.target.value)} {...invalidProps(key)}>
      <option value="">{uiString(placeholder)}</option>{choices.map(([value,text])=><option key={value} value={value}>{text}</option>)}
    </select>{hint(key)}</label>;
  const check=(key,label)=><label style={{...flexStyle,alignItems:"flex-start",flexWrap:"nowrap"}}><input data-oh-part="finance.confirmTick" type="checkbox" checked={form[key]} disabled={!mayEdit} onChange={event=>update(key,event.target.checked)} {...invalidProps(key)}/><span>{uiString(label)} {hint(key)}</span></label>;
  const format=n=>formatTreasuryMinor(n,displayCurrency);
  const createPreview=()=>{
    setAttempted(true);setError("");
    if(!mayEdit)return;
    if(missing.length){
      const target=panelRef.current?.querySelector(`[data-loan-field="${missing[0]}"]`);
      target?.focus({preventScroll:true});target?.scrollIntoView({block:"center"});
      return;
    }
    try{
      const delimiter=form.lenderKey.indexOf(":"),lenderKind=form.lenderKey.slice(0,delimiter),lenderId=form.lenderKey.slice(delimiter+1);
      const command={type:"recordGovernmentLoan",confirmed:true,sourceId:source.id,expectedSource:financeSourceText(source),sourceEvidence:form.sourceEvidence,
        fullUnspentOutstanding:form.fullUnspentOutstanding,annualCouponConfirmed:form.annualCouponConfirmed,debtTreatment:form.debtTreatment,proceedsScope:form.proceedsScope,
        earmark:form.proceedsScope==="restricted"?form.earmark:null,projectIds:form.proceedsScope==="restricted"?form.projectIds:[],
        lenderKind,lenderId,currency:form.currency.trim(),minorDigits:digits,originalLimitMinor,limitMinor,
        equivalenceBasis:reviewedLoanEquivalenceBasis(form.valuation,currency,displayCurrency),
        annualRateBps,contractDate:form.contractDate,maturity:form.maturity};
      const next=bookProjectFinance({world:review.world,game:review.game,events:review.events,command,expected:review.stamp});
      const loan=projectFinanceSnapshot(next.projectFinance,review.game.gameDate).find(f=>f.terms.sourceEventId===source.id);
      const cashBefore=BigInt(nationalTreasuryView(review.world,review.game).liquidCashMinor),cashAfter=BigInt(nationalTreasuryView(next,review.game).liquidCashMinor);
      const rawDebtBefore=review.world?.countryStats?.[review.actor]?.economy?.publicDebt;
      const rawDebtAfter=next?.countryStats?.[review.actor]?.economy?.publicDebt;
      setPreview({command,loan,cashDelta:(cashAfter-cashBefore).toString(),debtBefore:Number.isFinite(rawDebtBefore)?rawDebtBefore:null,debtAfter:Number.isFinite(rawDebtAfter)?rawDebtAfter:null});
      setError("");
    }catch(error){setPreview(null);setError(String(error?.message||error));}
  };
  return <section data-oh-part="finance.recordedPage" ref={panelRef} style={{display:"grid",gap:".85rem"}} data-oh-recorded-loan="">
    <div style={flexStyle}><button data-oh-part="finance.backToFinancing" type="button" style={buttonStyle} disabled={busy} onClick={onBack}>{uiString("Back to financing")}</button><strong data-oh-part="finance.formTitle">{uiString("Review recorded loan")}</strong></div>
    {!preview&&<>
      <div data-oh-part="finance.recordedSource" style={cardStyle}>
        <label style={{display:"grid",gap:4}}>{uiString("Find recorded source")}<input data-oh-part="finance.sourceSearch" style={fieldStyle} disabled={!mayEdit} value={query} onChange={event=>setQuery(event.target.value)} placeholder={uiString("Search recorded event titles or text...")}/></label>
        <label style={{display:"grid",gap:4}}>{uiString("Source event")}<select data-oh-part="finance.sourcePick" style={inputStyle("sourceId")} disabled={!mayEdit} value={form.sourceId} onChange={event=>selectSource(event.target.value)} {...invalidProps("sourceId")}>
          <option value="">{uiString("Select source event")}</option>
          {source&&!rows.some(e=>e.id===source.id)&&<option value={source.id}>{source.date} - {source.title}</option>}
          {rows.map(event=><option key={event.id} value={event.id}>{event.date} - {event.title}</option>)}
        </select>{hint("sourceId")}</label>
        {!source&&blocked}
        {source&&<><div style={{...mutedStyle,maxHeight:"11rem",overflow:"auto",whiteSpace:"pre-wrap"}} data-no-translate>{source.description}</div>
          <label style={{display:"grid",gap:4}}>{uiString("Recorded evidence")}<textarea data-oh-part="finance.textBox" style={{...inputStyle("sourceEvidence"),minHeight:88}} disabled={!mayEdit} value={form.sourceEvidence} onChange={event=>update("sourceEvidence",event.target.value)} {...invalidProps("sourceEvidence")}/>{hint("sourceEvidence")}</label>
          <span style={mutedStyle}>{uiString("Review draft against source.")}</span></>}
      </div>
      {source&&<div data-oh-part="finance.recordedTerms" style={cardStyle}>
        {select("lenderKey","Borrow from",[
          ["market:domestic",uiString("Domestic capital market")],["market:international",uiString("International capital market")],...lenderOptions.map(l=>[l.key,l.label])
        ])}
        <div style={gridStyle}>
          {field("currency","Contract currency",{placeholder:"EUR"})}
          {field("minorDigits","Contract decimal places",{type:"number",min:0,max:6})}
          {field("amount","Principal (millions)",{inputMode:"decimal"})}
          {field("rate","Annual interest (%)",{inputMode:"decimal",placeholder:"3.00"})}
          {field("contractDate","Contract date",{placeholder:"YYYY-MM-DD"})}
          {field("maturity","Maturity",{placeholder:"YYYY-MM-DD"})}
        </div>
        {select("valuation","Accounting basis and receipt history",[
          ...(validEconomicDisplayCurrency(currency)?[["modeled",uiString("Use modeled currency equivalent")]]:[]),
          ["reviewed",uiString("Enter reviewed equivalent")]
        ])}
        {form.valuation==="reviewed"&&field("equivalent","Requested amount (millions)",{inputMode:"decimal"})}
        <span style={mutedStyle} data-no-translate>{economicDisplayUnitLabel(form.valuation==="modeled"?currency:displayCurrency)}</span>
        {limitMinor>0&&<strong data-no-translate>{format(limitMinor)}</strong>}
        {select("proceedsScope","Earmark",[["restricted",uiString("Restricted")],["unrestricted",uiString("Unrestricted government borrowing")]])}
        {form.proceedsScope==="restricted"&&<>
          <label style={{display:"grid",gap:4}}>{uiString("Exact recorded earmark")}<textarea data-oh-part="finance.textBox" style={inputStyle("earmark")} disabled={!mayEdit} value={form.earmark} onChange={event=>update("earmark",event.target.value)} {...invalidProps("earmark")}/>{hint("earmark")}</label>
          <span style={mutedStyle}>{uiString("Restricted funds remain separate from available Treasury cash.")}</span>
          <strong>{uiString("Restricted eligible projects")}</strong>
          {projects.map(project=><label key={project.id} style={flexStyle}><input data-oh-part="finance.projectTick" type="checkbox" disabled={!mayEdit} checked={form.projectIds.includes(project.id)} onChange={event=>update("projectIds",event.target.checked?[...form.projectIds,project.id]:form.projectIds.filter(id=>id!==project.id))}/><span data-no-translate>{project.name}</span></label>)}
          <span style={mutedStyle}>{uiString("Only selected eligible projects may receive allocations. Unallocated funds stay restricted.")}</span>
        </>}
        {select("debtTreatment","Debt treatment",[
          ["alreadyIncluded",uiString("Already included in recorded national debt (reconcile only)")],
          ["additional",uiString("Not included in recorded national debt (add once)")]
        ],"Confirm reconciliation treatment")}
        {check("fullUnspentOutstanding","Confirm full disbursement, unspent proceeds, outstanding principal and no prior repayments or interest payments.")}
        {check("annualCouponConfirmed","Confirm annual coupons and principal at maturity.")}
        {missing.length>0&&<div data-oh-part="finance.problem" role={attempted?"alert":"status"} style={{...mutedStyle,color:danger}}><strong>{uiString("Required or invalid:")}</strong><ul style={{margin:".35rem 0",paddingInlineStart:"1.3rem"}}>{missing.map(key=><li key={key}>{uiString(labels[key])}</li>)}</ul></div>}
        {error&&<div data-oh-part="finance.problem" role="alert" style={{...mutedStyle,color:danger}}>{error}</div>}
        {blocked}
        <button data-oh-part="finance.review" type="button" style={{...buttonStyle,color:"var(--oh-ui-accent, #54b9db)"}} disabled={!mayEdit} onClick={createPreview}>{uiString("Review")}</button>
      </div>}
    </>}
    {preview&&<div data-oh-part="finance.recordedPreview" style={cardStyle} data-oh-recorded-loan-preview="">
      <strong data-no-translate>{source?.title}</strong>
      <div style={gridStyle}>
        <div><small style={mutedStyle}>{uiString("Principal outstanding")}</small><strong style={{display:"block"}} data-no-translate>{format(preview.loan.outstandingMinor)}</strong></div>
        <div><small style={mutedStyle}>{uiString("Change in liquid cash")}</small><strong style={{display:"block"}} data-no-translate>{format(preview.cashDelta)}</strong></div>
        <div><small style={mutedStyle}>{uiString("Restricted project funds")}</small><strong style={{display:"block"}} data-no-translate>{format(preview.loan.remainingMinor)}</strong></div>
        <div><small style={mutedStyle}>{uiString("Accrued interest")}</small><strong style={{display:"block"}} data-no-translate>{format(preview.loan.interestDueMinor)}</strong></div>
        <div><small style={mutedStyle}>{uiString("Public debt")}</small><strong style={{display:"block"}} data-no-translate>{preview.debtBefore!==null&&preview.debtAfter!==null?`${preview.debtBefore.toFixed(2)}% → ${preview.debtAfter.toFixed(2)}%`:uiString("Not assessed")}</strong></div>
        <div><small style={mutedStyle}>{uiString("Maturity")}</small><strong style={{display:"block"}} data-no-translate>{preview.loan.terms.maturity}</strong></div>
      </div>
      {preview.loan.terms.earmark&&<div style={mutedStyle} data-no-translate>{preview.loan.terms.earmark}</div>}
      <span style={mutedStyle}>{uiString("Interest is due every 365 game days; principal and remaining interest at maturity. Unpaid amounts become arrears.")}</span>
      {blocked}
      <button data-oh-part="finance.save" type="button" style={{...buttonStyle,color:"var(--oh-ui-accent, #54b9db)"}} disabled={!mayEdit} onClick={()=>onAccept(preview.command)}>{uiString(busy?"Saving...":"Confirm financing record")}</button>
      <button data-oh-part="finance.previewBack" type="button" style={buttonStyle} disabled={busy} onClick={()=>setPreview(null)}>{uiString("Back")}</button>
    </div>}
  </section>;
}
