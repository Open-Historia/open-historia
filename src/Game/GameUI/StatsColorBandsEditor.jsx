/*! Two draggable thresholds, three discrete swatches. */
import React,{useRef,useState} from "react";
import ColorPicker from "../../runtime/ColorPicker.jsx";
import { uiString } from "../../runtime/translator.js";
import { supportsStatColorBands,supportsStatChangeColor,statColorChangeRelative,STAT_COLOR_THRESHOLD_LIMIT } from "../../runtime/statIndexDefinitions.js";
import { customGdpSourceCurrency } from "./customStatFormatting.js";
import { colorEditorDomain, colorEditorStep, colorEditorSnap, colorEditorNumber, colorEditorBandLabels, colorEditorExample, initialColorEditorRule, colorEditorPreviewValue, reverseColorEditorBands, copyStatColorStyle, statColorStylePatch, clampColorEditorNumber as clamp } from "./statColorEditorModel.js";
import "./statsColorBands.css";

const limit=STAT_COLOR_THRESHOLD_LIMIT;


export default function StatsColorBandsEditor({stat,onChange,disabled=false,styleClipboard,onCopyStyle,onPasteStyle}){
 const rail=useRef(null),drag=useRef(null),[preview,setPreview]=useState(null),[exampleFraction,setExampleFraction]=useState(50),[zoom,setZoom]=useState(1);
 const rule=stat.colorBands;
 if(!supportsStatColorBands(stat))return null;
 const copyStyle=copyStatColorStyle(stat),pasteStyle=statColorStylePatch(stat,styleClipboard);
 const active=preview??rule?.thresholds;
 const domain=active?(drag.current?.domain??colorEditorDomain(active,{zoom,...(rule.mode==="value"?{minimum:stat.minimum,maximum:stat.maximum}:{})})):[0,1];
 const pos=n=>100*(n-domain[0])/(domain[1]-domain[0]);
 const updateMode=mode=>{
  setExampleFraction(50);setZoom(1);
  if(mode==="fixed")onChange(undefined);
  else onChange(initialColorEditorRule(stat,mode));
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
  const n=colorEditorSnap(d.domain[0]+fraction*(d.domain[1]-d.domain[0]),d.domain);
  const next=setThreshold(d.index,n,d.rule.thresholds);
  if(next){d.next=next;setPreview(next);}
 };
 const unit=rule?.mode==="change"?(statColorChangeRelative(stat)?uiString("Relative change (%)"):stat.kind==="percentage"?uiString("percentage points"):uiString("Absolute change"))
  :customGdpSourceCurrency(stat)??[stat.prefix,stat.suffix].filter(Boolean).join(" ");
 const labels=active?colorEditorBandLabels(active):[];
 const bandNames=rule?.mode==="change"&&active[0]<=0&&active[1]>0
  ?[uiString("Decrease"),uiString("Within range"),uiString("Increase")]
  :[uiString("Low"),uiString("Middle range"),uiString("High")];
 const sample=rule?colorEditorExample(stat,{...rule,thresholds:active},colorEditorPreviewValue(stat,rule,colorEditorSnap(domain[0]+exampleFraction/100*(domain[1]-domain[0]),domain))):null;
 const number=n=>colorEditorNumber(n);
 const valueText=n=>number(n).text+(stat.kind==="percentage"?"%":"");
 return <div className="oh-stat-color-bands">
   {onCopyStyle&&onPasteStyle&&<div className="oh-stat-color-clipboard">
     <div><button className="oh-stat-color-swap" type="button" disabled={disabled||preview!==null||!copyStyle} onClick={()=>onCopyStyle(copyStyle)}>{uiString("Copy style")}</button>
     <button className="oh-stat-color-swap" type="button" disabled={disabled||preview!==null||!pasteStyle} onClick={()=>{if(pasteStyle){onPasteStyle(pasteStyle);setExampleFraction(50);setZoom(1);}}}>{uiString("Paste style")}</button></div>
     {styleClipboard&&<span className="oh-stat-color-help" role="status">{uiString("Style copied")}: <span data-no-translate>{styleClipboard.label}</span></span>}
   </div>}
   <label className="oh-stat-color-mode"><span>{uiString("Colour based on")}</span><select disabled={disabled} value={rule?.mode??"fixed"} onChange={e=>updateMode(e.target.value)}>
     <option value="fixed">{uiString("Fixed colour")}</option><option value="value">{uiString("Current value")}</option>{supportsStatChangeColor(stat)&&<option value="change">{uiString("Change since previous reading")}</option>}
   </select></label>
   {rule&&<>
     <p className="oh-stat-color-help">{rule.mode==="change"?uiString("Compared with the last earlier recorded date. No history uses the fixed colour."):uiString("Colour depends on the current reading.")}</p>
     <div className="oh-stat-color-unit"><span>{uiString("Drag the handles to set thresholds.")}</span><span>{unit}</span></div>
     <div className="oh-stat-color-rail" ref={rail}>
       <div className="oh-stat-color-segments" aria-hidden="true">{[pos(active[0]),pos(active[1])-pos(active[0]),100-pos(active[1])].map((width,i)=><span key={i} style={{width:width+"%",background:rule.colors[i]}}/>)}</div>
       {[0,1].map(i=><button key={i} type="button" role="slider" aria-label={i===0?uiString("Lower threshold"):uiString("Upper threshold")} aria-valuemin={domain[0]} aria-valuemax={domain[1]} aria-valuenow={active[i]} aria-valuetext={String(active[i])} disabled={disabled} className="oh-stat-color-stop" style={{left:pos(active[i])+"%"}}
         onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);drag.current={pointer:e.pointerId,index:i,domain,rule,next:null};}}
         onPointerMove={move} onPointerUp={e=>{if(drag.current?.pointer===e.pointerId)finish(true);}} onPointerCancel={()=>finish(false)} onLostPointerCapture={()=>finish(false)}
         onKeyDown={e=>{const step=colorEditorStep(domain)*(e.shiftKey?10:1);const delta={ArrowLeft:-step,ArrowDown:-step,ArrowRight:step,ArrowUp:step}[e.key];if(delta===undefined)return;e.preventDefault();e.stopPropagation();const next=setThreshold(i,colorEditorSnap(active[i]+delta,domain));if(next)onChange({...rule,thresholds:next});}}><span aria-hidden="true"/></button>)}
     </div>
     <div className="oh-stat-color-scale">
       <span data-no-translate title={number(domain[0]).exact}>{number(domain[0]).text}</span>
       <div className="oh-stat-color-zoom">
         <button type="button" aria-label={uiString("Zoom in")} title={uiString("Zoom in")} disabled={zoom<=.0625||preview!==null} onClick={()=>setZoom(z=>Math.max(.0625,z/2))}>+</button>
         <button type="button" aria-label={uiString("Zoom out")} title={uiString("Zoom out")} disabled={zoom>=64||preview!==null} onClick={()=>setZoom(z=>Math.min(64,z*2))}>&#8722;</button>
       </div>
       <span data-no-translate title={number(domain[1]).exact}>{number(domain[1]).text}</span>
     </div>
     <div className="oh-stat-color-swatches">{rule.colors.map((color,i)=><div className="oh-stat-color-band" key={i}>
       <ColorPicker value={color} disabled={disabled} aria-label={bandNames[i]+" "+uiString("Colour")} onChange={next=>onChange({...rule,colors:rule.colors.map((c,j)=>i===j?next:c)})}/>
       <strong>{bandNames[i]}</strong>
       <span data-no-translate title={labels[i].exact}>{labels[i].text}</span>
     </div>)}</div>
     <div className="oh-stat-color-exact">{[0,1].map(i=><label key={i}><span>{i===0?uiString("Lower threshold"):uiString("Upper threshold")}</span><input type="number" key={String(rule.thresholds[i])} defaultValue={rule.thresholds[i]} step="any" disabled={disabled} onBlur={e=>{const next=e.currentTarget.value.trim()?setThreshold(i,Number(e.currentTarget.value)):null;if(next)onChange({...rule,thresholds:next});else e.currentTarget.value=rule.thresholds[i];}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur();}}}/></label>)}</div>
     <button className="oh-stat-color-swap" type="button" disabled={disabled} onClick={()=>onChange(reverseColorEditorBands(rule))}>{uiString("Swap colours")}</button>
     <div className="oh-stat-color-example">
       <strong>{uiString("Preview example")}</strong>
       {sample.previous!==null&&<div className="oh-stat-color-unit"><span>{uiString("Previous reading")}</span><span data-no-translate title={number(sample.previous).exact}>{valueText(sample.previous)}</span></div>}
       <div className="oh-stat-color-preview-value" data-no-translate style={{color:sample.color||stat.color}} title={number(sample.current).exact}>{valueText(sample.current)}</div>
       {sample.previous!==null&&<div className="oh-stat-color-unit"><span>{uiString("Change")}</span><span data-no-translate title={number(sample.magnitude).exact}>{sample.magnitude>0?"+":""}{number(sample.magnitude).text} {unit}</span></div>}
       <input aria-label={uiString("Preview example")} type="range" min="0" max="100" step="1" value={exampleFraction} onChange={e=>setExampleFraction(Number(e.target.value))}/>
     </div>
   </>}
 </div>;
}
