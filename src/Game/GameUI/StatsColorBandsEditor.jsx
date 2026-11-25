/*! Two draggable thresholds, three discrete swatches. */
import React,{useRef,useState} from "react";
import ColorPicker from "../../runtime/ColorPicker.jsx";
import { uiString } from "../../runtime/translator.js";
import { supportsStatColorBands,supportsStatChangeColor,statColorChangeRelative,STAT_COLOR_THRESHOLD_LIMIT } from "../../runtime/statIndexDefinitions.js";
import { customGdpSourceCurrency } from "./customStatFormatting.js";
import "./statsColorBands.css";

const limit=STAT_COLOR_THRESHOLD_LIMIT;
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const domainFor=([a,b])=>{
 const pad=Math.max(b-a,Math.abs(a)*.05,Math.abs(b)*.05,.01);
 return [Math.max(-limit,a-pad),Math.min(limit,b+pad)];
};
const initialRule=(stat,mode)=>{
 if(mode==="change")return {mode,thresholds:[-.1,.1],colors:["#ef4444","#94a3b8","#34d399"]};
 const min=Number.isFinite(stat.minimum)?stat.minimum:0,max=Number.isFinite(stat.maximum)&&stat.maximum>min?stat.maximum:min+100;
 const span=max-min;
 const a=Number((min+span/3).toPrecision(8)),b=Number((min+2*span/3).toPrecision(8));
 return {mode,thresholds:a<b&&Math.abs(a)<=limit&&Math.abs(b)<=limit?[a,b]:[0,100],colors:["#34d399","#eab308","#ef4444"]};
};
const print=n=>n.toLocaleString(undefined,{maximumSignificantDigits:10});
export default function StatsColorBandsEditor({stat,onChange,disabled=false}){
 const rail=useRef(null),drag=useRef(null),[preview,setPreview]=useState(null);
 const rule=stat.colorBands;
 if(!supportsStatColorBands(stat))return null;
 const active=preview??rule?.thresholds;
 const domain=active?(drag.current?.domain??domainFor(active)):[0,1];
 const pos=n=>100*(n-domain[0])/(domain[1]-domain[0]);
 const updateMode=mode=>{
  if(mode==="fixed")onChange(undefined);
  else onChange(initialRule(stat,mode));
 };
 const setThreshold=(index,n,base=rule?.thresholds)=>{
  if(!base||!Number.isFinite(n)||Math.abs(n)>limit)return null;
  const next=[...base];next[index]=n;
  return next[0]<next[1]?next:null;
 };
 const finish=(commit)=>{
  const current=drag.current;if(!current)return;
  drag.current=null;setPreview(null);
  if(commit&&current.rule===rule&&current.next)onChange({...rule,thresholds:current.next});
 };
 const move=e=>{
  const d=drag.current,r=rail.current?.getBoundingClientRect();
  if(!d||d.pointer!==e.pointerId||!r?.width)return;
  const fraction=clamp((e.clientX-r.left)/r.width,0,1);
  const n=Number((d.domain[0]+fraction*(d.domain[1]-d.domain[0])).toPrecision(10));
  const next=setThreshold(d.index,n,d.rule.thresholds);
  if(next){d.next=next;setPreview(next);}
 };
 const unit=rule?.mode==="change"?(statColorChangeRelative(stat)?uiString("Relative change (%)"):stat.kind==="percentage"?uiString("percentage points"):uiString("Absolute change"))
  :customGdpSourceCurrency(stat)??[stat.prefix,stat.suffix].filter(Boolean).join(" ");
 return <div className="oh-stat-color-bands">
   <label className="oh-stat-color-mode"><span>{uiString("Mode")}</span><select disabled={disabled} value={rule?.mode??"fixed"} onChange={e=>updateMode(e.target.value)}>
     <option value="fixed">{uiString("Fixed colour")}</option><option value="value">{uiString("By value")}</option>{supportsStatChangeColor(stat)&&<option value="change">{uiString("By change")}</option>}
   </select></label>
   {rule&&<>
     <div className="oh-stat-color-unit"><span>{rule.mode==="change"?uiString("Previous recorded date"):uiString("Value")}</span><span>{unit}</span></div>
     <div className="oh-stat-color-rail" ref={rail}>
       <div className="oh-stat-color-segments" aria-hidden="true">{[pos(active[0]),pos(active[1])-pos(active[0]),100-pos(active[1])].map((width,i)=><span key={i} style={{width:width+"%",background:rule.colors[i]}}/>)}</div>
       {[0,1].map(i=><button key={i} type="button" role="slider" aria-label={i===0?uiString("Lower threshold"):uiString("Upper threshold")} aria-valuemin={domain[0]} aria-valuemax={domain[1]} aria-valuenow={active[i]} disabled={disabled} className="oh-stat-color-stop" style={{left:pos(active[i])+"%"}}
         onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);drag.current={pointer:e.pointerId,index:i,domain,rule,next:null};}}
         onPointerMove={move} onPointerUp={e=>{if(drag.current?.pointer===e.pointerId)finish(true);}} onPointerCancel={()=>finish(false)} onLostPointerCapture={()=>finish(false)}
         onKeyDown={e=>{const step=(domain[1]-domain[0])/(e.shiftKey?20:200);const delta={ArrowLeft:-step,ArrowDown:-step,ArrowRight:step,ArrowUp:step}[e.key];if(delta===undefined)return;e.preventDefault();e.stopPropagation();const next=setThreshold(i,Number(clamp(active[i]+delta,...domain).toPrecision(10)));if(next)onChange({...rule,thresholds:next});}}><span aria-hidden="true"/></button>)}
     </div>
     <div className="oh-stat-color-unit" data-no-translate><span>{print(active[0])}</span><span>{print(active[1])}</span></div>
     <div className="oh-stat-color-swatches">{rule.colors.map((color,i)=><ColorPicker key={i} value={color} disabled={disabled} aria-label={uiString("Colour")+" "+(i+1)} onChange={next=>onChange({...rule,colors:rule.colors.map((c,j)=>i===j?next:c)})}/>)}</div>
     <details><summary>{uiString("Advanced details")}</summary><div className="oh-stat-color-exact">{[0,1].map(i=><label key={i}><span>{i===0?uiString("Lower threshold"):uiString("Upper threshold")}</span><input type="number" key={String(rule.thresholds[i])} defaultValue={rule.thresholds[i]} step="any" disabled={disabled} onBlur={e=>{const next=e.currentTarget.value.trim()?setThreshold(i,Number(e.currentTarget.value)):null;if(next)onChange({...rule,thresholds:next});else e.currentTarget.value=rule.thresholds[i];}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur();}}}/></label>)}</div></details>
   </>}
 </div>;
}
