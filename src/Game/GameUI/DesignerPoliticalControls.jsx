/*! Designer-only contextual controls. Values are owned by the shared political draft. */
import React,{useCallback,useId,useLayoutEffect,useRef} from "react";
import {authoringOptionStyle} from "./scenarioAuthoringStyles.js";
import {parseGameDate} from "../../runtime/gameDates.js";
import ColorPicker from "../../runtime/ColorPicker.jsx";

export const known=v=>v!==""&&v!=null;
export const show=v=>known(v)?String(v):"Not set";
const validPercent=v=>known(v)&&Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<=100;
function AutoTextarea({value,...props}){
  const ref=useRef(null);
  const resize=useCallback(()=>{
    const el=ref.current;if(!el)return;
    el.style.height="auto";
    el.style.height=el.scrollHeight+el.offsetHeight-el.clientHeight+"px";
  },[]);
  useLayoutEffect(resize,[resize,value]);
  useLayoutEffect(()=>{
    const el=ref.current;if(!el||typeof ResizeObserver==="undefined")return;
    let width=-1;
    const observer=new ResizeObserver(entries=>{
      const next=entries[0]?.contentRect.width;
      if(next!==width){width=next;resize();}
    });
    observer.observe(el);return ()=>observer.disconnect();
  },[resize]);
  return <textarea ref={ref} className="oh-pwp-autotext" rows={1} value={value??""} {...props}/>;
}
export function InlineValue({label,value,onChange,editing=true,kind="text",options,display,max=100000,allowEmpty=true}){
  if(!editing)return <span className="oh-pwp-inline-read" data-no-translate={known(value)?true:undefined}>{display??show(value)}</span>;
  if(kind==="suggest")return <SuggestValue {...{label,value,onChange,options}}/>;
  if(kind==="select"){
    const rows=options??[];
    return <select aria-label={label} value={value??""} onChange={e=>onChange(e.target.value)}>{allowEmpty&&<option style={authoringOptionStyle} value="">Not set</option>}{known(value)&&!rows.some(([k])=>k===value)&&<option style={authoringOptionStyle} value={value}>{value}</option>}{rows.map(([k,v])=><option style={authoringOptionStyle} key={k} value={k}>{v}</option>)}</select>;
  }
  if(kind==="prose")return <AutoTextarea aria-label={label} value={value} onChange={e=>onChange(e.target.value)}/>;
  if(kind==="date")return <DateValue {...{label,value,onChange}}/>;
  if(kind==="integer")return <input aria-label={label} type="number" min="0" max={max} step="1" value={value??""} onChange={e=>onChange(e.target.value)}/>;
  return <input aria-label={label} value={value??""} onChange={e=>onChange(e.target.value)}/>;
}
function SuggestValue({label,value,onChange,options}){
  const id=useId();
  return <><input aria-label={label} list={id} value={value??""} onChange={e=>onChange(e.target.value)}/><datalist id={id}>{(options??[]).map(([k,v])=><option key={k} value={k}>{v}</option>)}</datalist></>;
}
function DateValue({label,value,onChange}){
  // The scenario contract permits partial years, BC dates and authored text.
  // Never coerce these into a browser calendar's limited date format.
  const text=String(value??"");
  const parsed=/^\d{4}-\d{2}-\d{2}$/.test(text)&&parseGameDate(text);
  return <div className="oh-pwp-date"><input aria-label={label} value={text} onChange={e=>onChange(e.target.value)}/><input aria-label={label+" calendar"} type="date" value={parsed?text:""} onChange={e=>{if(e.target.value)onChange(e.target.value);}}/></div>;
}
export function DossierField({label,value,onChange,editing=true,kind,options,display,max,allowEmpty}){
  return <div className="oh-pwp-dossier-field"><small>{label}</small><InlineValue {...{label,value,onChange,editing,kind,options,display,max,allowEmpty}}/></div>;
}
export function PercentControl({label,value,onChange,editing=true,unit="",description}){
  const valid=validPercent(value);
  return <div className="oh-pwp-score"><div className="oh-pwp-score-head"><div><strong>{label}</strong>{description&&<p>{description}</p>}</div>{editing?<div className="oh-pwp-score-number"><input aria-label={label} type="number" min="0" max="100" step=".1" value={value??""} placeholder="Unset" onChange={e=>onChange(e.target.value)}/>{unit&&<small>{unit}</small>}</div>:<strong data-no-translate>{known(value)?String(value)+unit:"—"}</strong>}</div>
    <div className="oh-pwp-score-track">{editing&&valid?<input aria-label={label+" slider"} type="range" min="0" max="100" step=".1" value={value} onChange={e=>onChange(e.target.value)}/>:<span className="oh-pwp-score-bar" data-set={valid}>{valid&&<i style={{width:Number(value)+"%"}}/>}</span>}{editing&&known(value)&&<button type="button" aria-label={"Clear "+label} onClick={()=>onChange("")}>Clear</button>}{editing&&!known(value)&&<button type="button" onClick={e=>e.currentTarget.closest(".oh-pwp-score").querySelector("input[type=number]").focus()}>Set value</button>}</div>
  </div>;
}
export function PartyColour({value,onChange}){
  const hex=String(value??"");
  const valid=/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(hex);
  const six=valid?(hex.length===4?"#"+[...hex.slice(1)].map(c=>c+c).join(""):hex):"#808080";
  return <div className="oh-pwp-dossier-field"><small>Party colour (hex)</small><div className="oh-pwp-colour"><ColorPicker aria-label="Choose party colour" value={six} onChange={onChange}/><input aria-label="Party colour (hex)" value={hex} placeholder="#rrggbb" aria-invalid={Boolean(hex&&!valid)} onChange={e=>onChange(e.target.value)}/>{hex&&<button type="button" onClick={()=>onChange("")}>Clear</button>}</div></div>;
}
export function ListEntries({label,value,onChange,editing,limit=32,icon,bounded=false}){
  const uid=useId();
  const listRef=useRef(null);
  const focusNew=useRef(false);
  const rows=String(value??"").split(/\r?\n/);
  useLayoutEffect(()=>{
    if(!focusNew.current)return;
    focusNew.current=false;
    const input=listRef.current?.querySelector(".oh-pwp-list-entry:last-of-type textarea");
    input?.focus({preventScroll:true});
    input?.scrollIntoView({block:"nearest"});
  },[value]);
  const update=next=>onChange(next.join("\n"));
  const move=(i,delta)=>{const j=i+delta;if(j<0||j>=rows.length)return;const next=[...rows];[next[i],next[j]]=[next[j],next[i]];update(next);};
  return <div className="oh-pwp-list-entries" data-bounded={bounded||undefined}><div ref={listRef} className="oh-pwp-list-body">
    {(editing?rows:rows.filter(v=>v.trim())).map((item,i)=><div className="oh-pwp-list-entry" key={uid+":"+i}><span className="oh-pwp-list-mark" aria-hidden="true">{icon??"•"}</span>{editing?<><AutoTextarea aria-label={label+" "+(i+1)} value={item} onChange={e=>update(rows.map((v,j)=>j===i?e.target.value.replace(/\r?\n/g," "):v))}/><div className="oh-pwp-list-actions"><button type="button" aria-label="Move up" disabled={i===0} onClick={()=>move(i,-1)}>↑</button><button type="button" aria-label="Move down" disabled={i===rows.length-1} onClick={()=>move(i,1)}>↓</button><button type="button" aria-label="Remove entry" onClick={()=>update(rows.filter((_,j)=>j!==i))}>×</button></div></>:<span data-no-translate>{item}</span>}</div>)}
    {!editing&&!rows.some(v=>v.trim())&&<p>Not specified.</p>}
    </div>{editing&&<button type="button" className="oh-pwp-add-entry" disabled={rows.length>=limit||!rows.at(-1)?.trim()} onClick={()=>{focusNew.current=true;update([...rows,""]);}}>+ Add entry</button>}
  </div>;
}
