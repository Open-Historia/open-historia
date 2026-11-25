/*! Open Historia - shared, themed, transactional color picker. */
import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBackToClose } from "./backToClose.js";
import { uiString } from "./translator.js";
import { clampColor, normalizePickerHex, pickerDraftFromHex, pickerDraftFromHsv, editPickerHex, editPickerRgb, readRecentColors, rememberRecentColor } from "./colorPickerModel.js";
import "./colorPicker.css";

const SWATCHES=["#ffffff","#d4d4d8","#71717a","#27272a","#000000","#ef4444","#f97316","#eab308","#84cc16","#22c55e","#14b8a6","#06b6d4","#3b82f6","#6366f1","#a855f7","#ec4899"];

function PickerDialog({id,initial,label,onApply,onDismiss}) {
  const dialog=useRef(null),hexField=useRef(null);
  const [draft,setDraft]=useState(()=>pickerDraftFromHex(initial));
  const [recent]=useState(readRecentColors);
  const dismiss=()=>{if(dialog.current?.open)dialog.current.close();onDismiss();};
  useBackToClose(true,dismiss);
  useEffect(()=>{
    const el=dialog.current;
    el.showModal();
    hexField.current?.focus();
    return ()=>{if(el.open)el.close();};
  },[]);
  const {h,s,v}=draft.hsv;
  const setHsv=patch=>setDraft(old=>pickerDraftFromHsv({...old.hsv,...patch}));
  const pickAt=event=>{
    const r=event.currentTarget.getBoundingClientRect();
    if(!r.width||!r.height)return;
    setHsv({s:clampColor((event.clientX-r.left)/r.width),v:1-clampColor((event.clientY-r.top)/r.height)});
  };
  const planeKey=event=>{
    const delta=event.shiftKey ? .1 : .01;
    const patch={ArrowLeft:{s:clampColor(s-delta)},ArrowRight:{s:clampColor(s+delta)},ArrowUp:{v:clampColor(v+delta)},ArrowDown:{v:clampColor(v-delta)}}[event.key];
    if(patch){event.preventDefault();setHsv(patch);}
  };
  const apply=()=>{if(draft.valid){if(dialog.current?.open)dialog.current.close();onApply(draft.value);}};
  return createPortal(
    <dialog ref={dialog} id={id} className="oh-color-dialog" aria-label={label}
      onCancel={event=>{event.preventDefault();event.stopPropagation();dismiss();}}
      onKeyDown={event=>{
        // Portal events still bubble through the React owner tree. Do not let
        // Escape, undo, Enter or arrow keys operate the underlying editor.
        event.stopPropagation();
        if(event.key==="Escape"){event.preventDefault();dismiss();}
        if(event.key==="Enter"&&event.target.tagName==="INPUT"){event.preventDefault();apply();}
      }}
      onPointerDown={event=>{event.stopPropagation();if(event.target===event.currentTarget){const r=event.currentTarget.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dismiss();}}}
      onClick={event=>event.stopPropagation()}>
      <header className="oh-color-header"><strong>{label}</strong><button type="button" aria-label={uiString("Close")} onClick={dismiss}>×</button></header>
      <div className="oh-color-body">
        <div className="oh-color-plane" role="group" tabIndex={0}
          aria-label={uiString("Saturation and brightness")+" "+Math.round(s*100)+"%, "+Math.round(v*100)+"%"}
          style={{"--picker-hue":"hsl("+h+" 100% 50%)"}}
          onKeyDown={planeKey}
          onPointerDown={event=>{if(event.button!==0)return;event.preventDefault();event.currentTarget.focus();event.currentTarget.setPointerCapture(event.pointerId);pickAt(event);}}
          onPointerMove={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))pickAt(event);}}>
          <span className="oh-color-marker" style={{left:(s*100)+"%",top:((1-v)*100)+"%",background:draft.value}} aria-hidden="true"/>
        </div>
        <label className="oh-color-hue"><span>{uiString("Hue")}</span><input type="range" min="0" max="360" step="1" value={Math.round(h)} onChange={e=>setHsv({h:Number(e.target.value)})}/></label>
        <div className="oh-color-comparison">
          <div><span>{uiString("Original")}</span><div style={{background:initial}}/></div>
          <div><span>{uiString("Preview")}</span><div style={{background:draft.value}}/></div>
        </div>
        <div className="oh-color-fields" data-no-translate>
          <label><span>HEX</span><input ref={hexField} type="text" spellCheck={false} autoComplete="off" maxLength={7} value={draft.hex} onChange={e=>setDraft(old=>editPickerHex(old,e.target.value))}/></label>
          {["R","G","B"].map((channel,i)=><label key={channel}><span>{channel}</span><input type="text" inputMode="numeric" autoComplete="off" maxLength={3} value={draft.rgb[i]} onChange={e=>setDraft(old=>editPickerRgb(old,i,e.target.value))}/></label>)}
        </div>
        {!draft.valid&&<div className="oh-color-error" role="status">{uiString("Enter a valid HEX color or RGB values from 0 to 255.")}</div>}
        {recent.length>0&&<div className="oh-color-recent">
          <span className="oh-color-recent-label">{uiString("Recent colors")}</span>
          <div className="oh-color-swatches" role="group" aria-label={uiString("Recent colors")}>
            {recent.map(hex=><button key={hex} type="button" aria-label={hex} title={hex} aria-pressed={draft.value===hex} style={{background:hex}} onClick={()=>setDraft(old=>pickerDraftFromHex(hex,old.hsv.h))}/>)}
          </div>
        </div>}
        <div className="oh-color-swatches" role="group" aria-label={uiString("Preset colors")}>
          {SWATCHES.map(hex=><button key={hex} type="button" aria-label={hex} title={hex} aria-pressed={draft.value===hex} style={{background:hex}} onClick={()=>setDraft(old=>pickerDraftFromHex(hex,old.hsv.h))}/>)}
        </div>
      </div>
      <footer className="oh-color-actions"><button type="button" onClick={dismiss}>{uiString("Cancel")}</button><button type="button" data-primary="true" disabled={!draft.valid} onClick={apply}>{uiString("Apply")}</button></footer>
    </dialog>,document.body
  );
}

export default function ColorPicker({value,onChange,disabled=false,className="",style,"aria-label":ariaLabel}) {
  const [open,setOpen]=useState(false);
  const trigger=useRef(null),id=useId();
  // A native color input also fell back to black for unsupported values.
  // Do not mutate the caller's stored value until an explicit Apply.
  const normalized=normalizePickerHex(value),initial=normalized||"#000000";
  const label=ariaLabel||uiString("Colour");
  const dismiss=()=>{setOpen(false);trigger.current?.focus({preventScroll:true});};
  return <>
    <button ref={trigger} type="button" className={"oh-color-trigger "+className} style={style} disabled={disabled}
      aria-label={ariaLabel||label+" "+initial} aria-description={initial} aria-haspopup="dialog" aria-expanded={open} aria-controls={open?id:undefined} title={initial}
      onClick={event=>{event.stopPropagation();setOpen(true);}}>
      <span className="oh-color-trigger-swatch" style={{background:initial}} aria-hidden="true"/>
    </button>
    {open&&!disabled&&<PickerDialog id={id} initial={initial} label={label} onDismiss={dismiss} onApply={hex=>{if(hex!==normalized)onChange(hex);rememberRecentColor(hex);dismiss();}}/>}
  </>;
}
