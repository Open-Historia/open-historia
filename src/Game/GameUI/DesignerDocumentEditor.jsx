/*! Shared long-form scenario authoring surface. Text and history remain parent-owned. */
import React,{useEffect,useMemo,useRef,useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {briefingMetrics} from "./historicalContextProjection.js";

export default function DesignerDocumentEditor({title,description,label,text,editLabel="Edit briefing",busy,focused,onFocusChange,editorHistory,onChange,invalid=false,headerContent,footerContent}){
 const [reading,setReading]=useState(false);
 const editor=useRef(null),selection=useRef(null);
 const metrics=useMemo(()=>briefingMetrics(text),[text]);
 const switchReading=next=>{
  if(next===reading)return;
  const field=editor.current;
  if(next&&field)selection.current={start:field.selectionStart,end:field.selectionEnd,direction:field.selectionDirection,scroll:field.scrollTop};
  setReading(next);
 };
 useEffect(()=>{
  if(reading||!selection.current||!editor.current)return;
  const field=editor.current,{start,end,direction,scroll}=selection.current;
  field.setSelectionRange(start,end,direction);field.scrollTop=scroll;
  selection.current=null;
 },[reading]);
 return (
  <section className="oh-context-writer">
   <header><h1>{title}</h1><p>{description}</p>{headerContent}</header>
   <div className="oh-context-toolbar">
    <div className="oh-context-modes"><button type="button" aria-pressed={!reading} onClick={()=>switchReading(false)}>{uiString(editLabel)}</button><button type="button" aria-pressed={reading} onClick={()=>switchReading(true)}>Reading view</button></div>
    <div className="oh-context-history"><button type="button" disabled={busy||!editorHistory?.canUndo} onClick={()=>editorHistory?.replay(true)}><span aria-hidden="true">&#8630;</span> Undo</button><button type="button" disabled={busy||!editorHistory?.canRedo} onClick={()=>editorHistory?.replay(false)}><span aria-hidden="true">&#8631;</span> Redo</button></div>
    <button type="button" className="oh-context-focus" aria-pressed={focused} onClick={()=>onFocusChange(!focused)}>{focused?uiString("Exit focus mode"):uiString("Focus mode")}</button>
   </div>
   <div className="oh-context-paper">
    <textarea ref={editor} hidden={reading} aria-label={uiString(label)} aria-invalid={invalid||undefined} data-no-translate value={text} readOnly={busy} onChange={e=>onChange(e.target.value)}/>
    {reading&&<article className="oh-context-reading" tabIndex={0} aria-label={uiString("Reading view")} data-no-translate>{text||uiString("Not set")}</article>}
   </div>
   <footer><span>Plain text</span><span><span data-no-translate>{metrics.words.toLocaleString()}</span> <span>Words</span></span><span><span data-no-translate>{metrics.characters.toLocaleString()}</span> <span>Characters</span></span>{footerContent}{focused&&<span className="oh-context-escape">Esc to exit focus mode</span>}</footer>
  </section>
 );
}
