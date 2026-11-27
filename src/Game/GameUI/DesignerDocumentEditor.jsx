/*! Shared long-form scenario authoring surface. Text and history remain parent-owned. */
import React,{useEffect,useMemo,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {uiString} from "../../runtime/translator.js";
import {briefingMetrics} from "./historicalContextProjection.js";
import {documentOutline,textareaOffset} from "../../runtime/documentOutline.js";
import "./designerDocumentOutline.css";

export default function DesignerDocumentEditor({title,description,label,text,editLabel="Edit briefing",busy,focused,onFocusChange,editorHistory,onChange,invalid=false,headerContent,footerContent,outlineHost}){
 const [reading,setReading]=useState(false),[outlineOpen,setOutlineOpen]=useState(true);
 const editor=useRef(null),selection=useRef(null),reader=useRef(null);
 const headings=useMemo(()=>documentOutline(text),[text]);
 const metrics=useMemo(()=>briefingMetrics(text),[text]);
 // Measure the real wrapped text in a temporary mirror using the textarea's
 // typography. A line-number approximation would drift on long wrapped prose.
 const jumpTo=h=>{
  const field=editor.current,start=textareaOffset(text,h.start),end=textareaOffset(text,h.headerEnd);
  if(reading){
   const article=reader.current,node=article?.querySelector('[data-document-heading="'+h.start+'"]');
   if(node){
    article.scrollTop+=node.getBoundingClientRect().top-article.getBoundingClientRect().top-12;
    selection.current={start,end,direction:"forward",scroll:article.scrollTop};
   }
   return;
  }
  if(!field)return;
  const css=getComputedStyle(field),mirror=document.createElement("div"),marker=document.createElement("span");
  for(const key of ["fontFamily","fontSize","fontWeight","fontStyle","lineHeight","letterSpacing","wordSpacing","whiteSpace","overflowWrap","wordBreak","tabSize","textIndent","paddingTop","paddingRight","paddingBottom","paddingLeft"])mirror.style[key]=css[key];
  Object.assign(mirror.style,{position:"fixed",visibility:"hidden",pointerEvents:"none",left:"0",top:"0",boxSizing:"border-box",width:field.clientWidth+"px"});
  marker.textContent="|";
  mirror.append(document.createTextNode(field.value.slice(0,start)),marker);
  document.body.append(mirror);
  const top=marker.getBoundingClientRect().top-mirror.getBoundingClientRect().top;
  mirror.remove();
  field.focus({preventScroll:true});field.setSelectionRange(start,end);
  field.scrollTop=Math.max(0,top-12);
 };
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
 const outline=headings.length>0&&<section className="oh-document-outline">
    <button className="oh-document-outline-toggle" type="button" aria-expanded={outlineOpen} onClick={()=>setOutlineOpen(v=>!v)}><span aria-hidden="true">{outlineOpen?"-":"+"}</span><span>Document outline</span><small data-no-translate>{headings.length}</small></button>
    {outlineOpen&&<nav aria-label={uiString("Document outline")}>{headings.map(h=><button type="button" key={h.start} className="oh-document-heading-link" style={{"--heading-depth":Math.min(5,h.depth)}} onClick={()=>jumpTo(h)} title={h.title} data-no-translate>{h.title}</button>)}</nav>}
   </section>;
 return (
  <section className="oh-context-writer">
   <header><h1>{title}</h1><p>{description}</p>{headerContent}</header>
   <div className="oh-context-toolbar">
    <div className="oh-context-modes"><button type="button" aria-pressed={!reading} onClick={()=>switchReading(false)}>{uiString(editLabel)}</button><button type="button" aria-pressed={reading} onClick={()=>switchReading(true)}>Reading view</button></div>
    <div className="oh-context-history"><button type="button" disabled={busy||!editorHistory?.canUndo} onClick={()=>editorHistory?.replay(true)}><span aria-hidden="true">&#8630;</span> Undo</button><button type="button" disabled={busy||!editorHistory?.canRedo} onClick={()=>editorHistory?.replay(false)}><span aria-hidden="true">&#8631;</span> Redo</button></div>
    <button type="button" className="oh-context-focus" aria-pressed={focused} onClick={()=>onFocusChange(!focused)}>{focused?uiString("Exit focus mode"):uiString("Focus mode")}</button>
   </div>
   {outlineHost===undefined?outline:outlineHost?createPortal(outline,outlineHost):null}
   <div className="oh-context-paper">
    <textarea ref={editor} hidden={reading} aria-label={uiString(label)} aria-invalid={invalid||undefined} data-no-translate value={text} readOnly={busy} onChange={e=>onChange(e.target.value)}/>
    {reading&&<article ref={reader} className="oh-context-reading" tabIndex={0} aria-label={uiString("Reading view")} data-no-translate>{text?<>
     {headings.map((h,i)=><React.Fragment key={h.start}>{text.slice(i?headings[i-1].headerEnd:0,h.start)}<span className="oh-document-reading-heading" data-document-heading={h.start} role="heading" aria-level={h.level}>{text.slice(h.start,h.headerEnd)}</span></React.Fragment>)}{text.slice(headings.at(-1)?.headerEnd??0)}
    </>:uiString("Not set")}</article>}
   </div>
   <footer><span>Plain text</span><span><span data-no-translate>{metrics.words.toLocaleString()}</span> <span>Words</span></span><span><span data-no-translate>{metrics.characters.toLocaleString()}</span> <span>Characters</span></span>{footerContent}{focused&&<span className="oh-context-escape">Esc to exit focus mode</span>}</footer>
  </section>
 );
}
