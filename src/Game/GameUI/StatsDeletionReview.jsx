/*! Review authored dependencies before changing a Stats draft. */
import React,{useEffect,useId,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {uiString} from "../../runtime/translator.js";
import {useBackToClose} from "../../runtime/backToClose.js";
import "./statsWidgetLibrary.css";
import "./statsDeletionReview.css";

export default function StatsDeletionReview({label,section,dependencies,onApply,onClose}){
 const ref=useRef(null), titleId=useId();
 const [choices,setChoices]=useState({}),[error,setError]=useState("");
 const close=()=>{if(ref.current?.open)ref.current.close();onClose();};
 useBackToClose(true,close);
 useEffect(()=>{const d=ref.current;d.showModal();return()=>{if(d.open)d.close();};},[]);
 const complete=dependencies.every(d=>Object.hasOwn(choices,d.key));
 return createPortal(<dialog ref={ref} className="oh-wlib oh-stats-delete-review" aria-labelledby={titleId} onCancel={e=>{e.preventDefault();close();}} onKeyDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
   <header className="oh-wlib-header"><div><h2 id={titleId}>{section?uiString("Delete section"):uiString("Delete statistic")}</h2><p>{label}</p></div><button type="button" className="oh-wlib-close" onClick={close} aria-label={uiString("Close")}>&#215;</button></header>
   <div className="oh-wlib-scroll">
     <p>{section?uiString("This removes the section and all of its statistics from the scenario draft."):uiString("This removes the definition from the scenario draft.")}</p>
     {dependencies.map(d=><div className="oh-stats-delete-dependency" key={d.key}>
       <strong>{uiString("Dependency")}: <span data-no-translate>{d.label}</span></strong>
       <span>{d.kind==="growth"?uiString("Grow using another statistic"):uiString("Composition")}: <span data-no-translate>{d.sourceLabel}</span></span>
       <label>{uiString("Source")}<select value={Object.hasOwn(choices,d.key)?choices[d.key]??"0":""} onChange={e=>{const v=e.target.value;setChoices(old=>{const next={...old};if(!v)delete next[d.key];else next[d.key]=v==="0"?null:v;return next;});}}>
         <option value="">{uiString("Choose a statistic")}</option>
         <option value="0">{d.kind==="growth"?uiString("No automatic growth"):uiString("Shares only")}</option>
         {d.choices.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}
       </select></label>
       {d.kind==="growth"&&<small>{uiString("This growth rule is fixed when a new campaign starts.")}</small>}
     </div>)}
     {error&&<p role="alert" className="oh-wlib-error">{error}</p>}
   </div>
   <footer className="oh-wlib-footer"><button type="button" onClick={close} autoFocus>{uiString("Cancel")}</button><button type="button" disabled={!complete} onClick={()=>{try{if(onApply(choices))close();}catch(e){setError(String(e.message||e));}}}>{uiString("Delete")}</button></footer>
 </dialog>,document.body);
}
