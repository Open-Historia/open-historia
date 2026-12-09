/*! Open Historia - native modeled capital-market loan review. */
import React,{useState} from "react";
import { previewMarketLoan } from "../../runtime/projectFinanceWorld.js";
import { canonicalMinorFromModeledMoney,economicDisplayUnitLabel } from "../../runtime/economicDisplayCurrency.js";
import { parseFinanceMillions } from "../../runtime/recordedLoanDraft.js";
import { formatTreasuryMinor } from "../../runtime/nationalTreasuryView.js";
import { uiString } from "../../runtime/translator.js";

export function MarketBorrowingPanel({review,displayCurrency,mayEdit,busy=false,onAccept,onBack,styles}){
  const {cardStyle,buttonStyle,fieldStyle,mutedStyle,flexStyle,gridStyle}=styles;
  const [market,setMarket]=useState("domestic"),[amount,setAmount]=useState(""),[years,setYears]=useState("10");
  const [quote,setQuote]=useState(null),[error,setError]=useState("");
  const change=(setter,value)=>{setter(value);setQuote(null);setError("");};
  const requestOffer=()=>{
    try{
      const amountMinor=canonicalMinorFromModeledMoney(parseFinanceMillions(amount),2,displayCurrency);
      if(!Number.isSafeInteger(amountMinor)||amountMinor<=0)throw Error(uiString("Enter a positive amount in millions."));
      setQuote(previewMarketLoan({world:review.world,game:review.game,request:{market,amountMinor,years:Number(years)}}));setError("");
    }catch(error){setQuote(null);setError(String(error?.message||error));}
  };
  const offer=quote?.offer,format=value=>formatTreasuryMinor(value,displayCurrency);
  return <section data-oh-part="finance.borrowPage" style={{display:"grid",gap:".85rem"}} data-oh-market-borrowing="">
    <div style={flexStyle}><button data-oh-part="finance.backToFinancing" type="button" style={buttonStyle} disabled={busy} onClick={onBack}>{uiString("Back to financing")}</button><strong data-oh-part="finance.formTitle">{uiString("Borrow money")}</strong></div>
    {!offer&&<div data-oh-part="finance.borrowRequest" style={cardStyle}>
      <strong>{uiString("Borrow from")}</strong>
      {[["domestic","Domestic capital market"],["international","International capital market"]].map(([value,label])=><button data-oh-part="finance.market" type="button" key={value} aria-pressed={market===value} style={{...buttonStyle,textAlign:"left",borderColor:market===value?"var(--oh-ui-accent, #54b9db)":fieldStyle.borderColor,background:market===value?"var(--oh-ui-active, rgba(255,255,255,.12))":fieldStyle.background}} disabled={!mayEdit} onClick={()=>change(setMarket,value)}>{uiString(label)}</button>)}
      <div style={gridStyle}>
        <label style={{display:"grid",gap:4}}>{uiString("Requested amount (millions)")}<input data-oh-part="finance.borrowAmount" aria-label={uiString("Requested amount (millions)")} inputMode="decimal" placeholder="500" style={fieldStyle} value={amount} disabled={!mayEdit} onChange={event=>change(setAmount,event.target.value)}/><small style={mutedStyle} data-no-translate>{economicDisplayUnitLabel(displayCurrency)}</small></label>
        <label style={{display:"grid",gap:4}}>{uiString("Repayment term")}<select data-oh-part="finance.borrowTerm" style={fieldStyle} value={years} disabled={!mayEdit} onChange={event=>change(setYears,event.target.value)}>{[1,5,10,20,30].map(n=><option key={n} value={n}>{n} {uiString(n===1?"year":"years")}</option>)}</select></label>
      </div>
      <span style={mutedStyle}>{uiString("Modeled market terms depend on debt exposure, revenue and existing payment obligations.")}</span>
      <button data-oh-part="finance.requestOffer" type="button" style={{...buttonStyle,color:"var(--oh-ui-accent, #54b9db)"}} disabled={!mayEdit||!amount.trim()} onClick={requestOffer}>{uiString("Request financing offer")}</button>
    </div>}
    {error&&<div data-oh-part="finance.problem" role="alert" style={mutedStyle}>{error}</div>}
    {offer&&<div data-oh-part="finance.offer" style={cardStyle} data-oh-market-offer="">
      <strong>{uiString("Financing offer")}</strong>
      {offer.principalMinor>0?<>
        <div><small style={mutedStyle}>{uiString("Principal offered")}</small><div style={{fontSize:"1.65rem",fontWeight:800}} data-no-translate>{format(offer.principalMinor)}</div></div>
        {offer.reason&&<span style={mutedStyle}>{uiString("The offer was reduced to fit current credit capacity.")}</span>}
        <div style={gridStyle}>
          <div><small style={mutedStyle}>{uiString("Annual interest rate")}</small><strong style={{display:"block"}} data-no-translate>{(offer.annualRateBps/100).toFixed(2)}%</strong></div>
          <div><small style={mutedStyle}>{uiString("Annual interest:")}</small><strong style={{display:"block"}} data-no-translate>{format(offer.annualInterestMinor)}</strong></div>
          <div><small style={mutedStyle}>{uiString("Maturity")}</small><strong style={{display:"block"}} data-no-translate>{offer.maturity}</strong></div>
          <div><small style={mutedStyle}>{uiString("Repayment term")}</small><strong style={{display:"block"}}>{offer.years} {uiString(offer.years===1?"year":"years")}</strong></div>
        </div>
        <span style={mutedStyle}>{uiString("Interest is due every 365 game days; principal and remaining interest at maturity. Unpaid amounts become arrears.")}</span>
        <div style={gridStyle}>
          <div><small style={mutedStyle}>{uiString("Change in liquid cash")}</small><strong style={{display:"block",color:"#86d5a5"}} data-no-translate>+{format(offer.principalMinor)}</strong></div>
          <div><small style={mutedStyle}>{uiString("Principal outstanding")}</small><strong style={{display:"block"}} data-no-translate>+{format(offer.principalMinor)}</strong></div>
        </div>
        <span style={mutedStyle}>{uiString("Funds are available immediately. Existing arrears are serviced by the next accepted settlement.")}</span>
        <button data-oh-part="finance.acceptOffer" type="button" style={{...buttonStyle,color:"var(--oh-ui-accent, #54b9db)"}} disabled={!mayEdit} onClick={()=>onAccept(quote)}>{uiString("Accept and receive funds")}</button>
      </>:<span role="status">{uiString(offer.reason==="overdue-loan-service"?"New market credit is unavailable while loan payments are overdue.":"No additional credit is available at current debt and revenue levels.")}</span>}
      <button data-oh-part="finance.declineOffer" type="button" style={buttonStyle} disabled={busy} onClick={()=>setQuote(null)}>{uiString("Decline")}</button>
    </div>}
    <span style={mutedStyle}>{uiString("Named foreign lenders and previously recorded loans require a separate source review.")}</span>
  </section>;
}
