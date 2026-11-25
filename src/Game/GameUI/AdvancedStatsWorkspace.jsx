/*! Open Historia - Advanced Statistics authoring workbench. */
import React, { useEffect, useRef, useState } from "react";
import { MAX_CUSTOM_STATS, MAX_STAT_SECTIONS, MAX_STATS_PER_SECTION, NATIONAL_NATIVE_METRICS, STAT_KINDS } from "../../runtime/statIndexDefinitions.js";
import { formatCustomStatValue, formatTreasuryWidgetValue } from "./customStatFormatting.js";
import { uiString } from "../../runtime/translator.js";
import { editableStatsSections, advancedStatsValue, customizeStats, standardStats, moveStatsItem, stepStatsItem, addStatsSection, addStatsMetric, patchStatsSection, patchStatsMetric, removeStatsItem, suggestStatsBindings, applyStatsBindingSuggestions } from "./advancedStatsDraft.js";
import AdvancedStatsCanvas from "./AdvancedStatsCanvas.jsx";
import "./advancedStatsWorkspace.css";

const itemOf = (type,key) => ({type,key});
const isItem = (item,type,key) => item?.type===type && item.key===key;
const allRows = sections => sections.flatMap(section=>section.stats);
const nativeNames={gdp:"GDP",gdpPerCapita:"GDP per capita",totalPopulation:"Total population",publicDebt:"Public debt (% of GDP)",budgetBalance:"Budget balance (% of GDP)",nationalStability:"National stability",foodAutonomy:"Food autonomy",energyAutonomy:"Energy autonomy",economicIndependence:"Economic independence",internalSecurity:"Internal security",sovereignty:"Sovereignty",inflation:"Inflation",unemployment:"Unemployment"};
const nativeName=id=>uiString(NATIONAL_NATIVE_METRICS[id]?.label||nativeNames[id]||id);
const sourceLabel = row => row.nativeMetric ? nativeName(row.nativeMetric) : uiString("Custom statistic");
const sample = row => {
  if(row.nativeMetric==="treasuryCash") return formatTreasuryWidgetValue(row,"120000000000");
  const n=row.kind==="index"?67:row.kind==="currency"?(row.key==="gdp"||row.nativeMetric==="gdp"?45000000000:row.key==="gdpPerCapita"||row.nativeMetric==="gdpPerCapita"?24500:4200):row.kind==="percentage"?3.2:1845000;
  const value=Math.max(row.minimum??-Infinity,Math.min(row.maximum??Infinity,n));
  return row.kind==="index"?value+"/100":formatCustomStatValue(row,value);
};
const Grip=({item,label,start,step,disabled})=><button type="button" className="oh-ads-grip" disabled={disabled}
  aria-label={uiString("Reorder")+" "+label} title={uiString("Drag to reorder; arrow keys move the selected item")}
  onPointerDown={event=>start(event,item,label)} onKeyDown={event=>{
    if(event.key==="ArrowUp"||event.key==="ArrowDown"){event.preventDefault();event.stopPropagation();step(item,event.key==="ArrowUp"?-1:1);}
  }}><svg viewBox="0 0 16 20" width="14" height="18" aria-hidden="true">{[4,10,16].map(y=><g key={y}><circle cx="5" cy={y} r="1.5"/><circle cx="11" cy={y} r="1.5"/></g>)}</svg></button>;

function TextField({label,value,update,maxLength,multiline=false,numeric=false,disabled=false,minimum,maximum}) {
  const current=value??"";
  const finish=event=>{
    const input=event.currentTarget,raw=input.value;
    if(String(current)===raw)return;
    const next=numeric?(raw===""?undefined:Number(raw)):raw;
    if(numeric&&next!==undefined&&(!Number.isFinite(next)||(minimum!==undefined&&next<minimum)||(maximum!==undefined&&next>maximum))){input.value=current;return;}
    if(!update(next))input.value=current;
  };
  const common={defaultValue:current,disabled,maxLength,onBlur:finish};
  return <label className="oh-ads-field"><span>{label}</span>{multiline?<textarea key={String(current)} {...common} rows={4}/>:<input key={String(current)} {...common} type={numeric?"number":"text"} min={minimum} max={maximum} step={numeric?"any":undefined} onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/>}</label>;
}
const Inspector=({selected,section,row,sections,editRow,editSection,remove,step,select,readOnly})=>{
  const [connecting,setConnecting]=useState(false);
  const compatible=row?Object.entries(NATIONAL_NATIVE_METRICS).filter(([,spec])=>spec.kind===row.kind):[];
  if(!selected||(!row&&!section))return <aside className="oh-ads-inspector oh-ad-card"><header><h2>Properties</h2></header><p>Select a statistic or section to edit its properties.</p></aside>;
  const patch=(name,value)=>row?editRow(row.key,{[name]:value}):editSection(section.key,{[name]:value});
  const field=(label,name,options={})=><TextField label={label} value={(row||section)[name]} update={v=>patch(name,v)} disabled={readOnly} {...options}/>;
  const item=itemOf(row?"metric":"section",(row||section).key),native=Boolean(row?.nativeMetric);
  const rates=allRows(sections).filter(r=>r.key!==row?.key&&!r.nativeMetric&&r.kind==="percentage"&&Number.isFinite(r.minimum)&&Number.isFinite(r.maximum)&&r.minimum>-100&&r.maximum<=100);
  return <aside className="oh-ads-inspector oh-ad-card">
    <header><div><h2>Properties</h2><p>{row?uiString("Statistic"):uiString("Statistics section")}</p></div><button className="oh-ads-quiet" type="button" aria-label={uiString("Close")} onClick={()=>select(null)}>&#215;</button></header>
    <div className="oh-ads-selected-name">{(row||section).label}</div>
    <div className="oh-ads-fields">
      {field(uiString("Name"),"label",{maxLength:60})}
      <div className="oh-ads-two">{field(uiString("Icon"),"icon",{maxLength:8})}{row&&<label className="oh-ads-field"><span>Colour</span><input type="color" disabled={readOnly} value={row.color||"#94a3b8"} onChange={e=>patch("color",e.target.value)}/></label>}</div>
      {row&&<>
        <div className="oh-ads-subhead">How the value works</div>
        <label className="oh-ads-field"><span>Type</span><select disabled={readOnly||native} value={row.kind} onChange={e=>{if(patch("kind",e.target.value))setConnecting(false);}}>{STAT_KINDS.map(k=><option key={k} value={k}>{uiString(k==="index"?"Index (0-100)":k==="percentage"?"Percentage":k==="currency"?"Currency/value":"Number")}</option>)}</select></label>
        <fieldset className="oh-ads-source-choice">
          <legend>{uiString("Where does the value come from?")}</legend>
          <button type="button" aria-pressed={!native&&!connecting} disabled={readOnly} onClick={()=>{if(!native||patch("nativeMetric",undefined))setConnecting(false);}}>
            <span className="oh-ads-choice-dot" aria-hidden="true"/><span><strong>{uiString("Custom statistic")}</strong><small>{uiString("The AI estimates and updates this statistic using your scenario guidance.")}</small></span>
          </button>
          <button type="button" aria-pressed={native||connecting} disabled={readOnly||!compatible.length} onClick={()=>setConnecting(true)}>
            <span className="oh-ads-choice-dot" aria-hidden="true"/><span><strong>Connect to a game statistic</strong><small>{uiString("Display a built-in game reading, rather than a separate copy.")}</small></span>
          </button>
          {(native||connecting)&&<label className="oh-ads-field"><span>{uiString("Connections")}</span><select disabled={readOnly} value={row.nativeMetric||""} onChange={e=>{if(e.target.value&&patch("nativeMetric",e.target.value))setConnecting(false);}}><option value="" disabled>{uiString("Choose a statistic")}</option>{compatible.map(([id])=><option key={id} value={id}>{nativeName(id)}</option>)}</select></label>}
          {native&&<p className="oh-ads-help">{uiString("Existing campaign values stay unchanged. Conflicting saved values may need review in-game.")}</p>}
        </fieldset>
        {row.nativeMetric==="treasuryCash"&&<p className="oh-ads-help">Private government cash; the native ledger is its only source.</p>}
        {row.nativeMetric==="gdpGrowthMonthly"&&<p className="oh-ads-help">Effective monthly GDP growth is compounded from the same native annual rate.</p>}
        {row.nativeMetric==="annualPopulationGrowth"&&<p className="oh-ads-help">Annual net population growth, including migration.</p>}
        {!native&&["number","currency"].includes(row.kind)&&<label className="oh-ads-field"><span>Grow using another statistic</span><select disabled={readOnly} value={row.compoundGrowth?row.compoundGrowth.period+":"+row.compoundGrowth.rateKey:""} onChange={e=>{const [period,rateKey]=e.target.value.split(":");patch("compoundGrowth",rateKey?{period,rateKey}:undefined);}}><option value="">No automatic growth</option>{rates.flatMap(r=>["month","year"].map(period=><option key={period+":"+r.key} value={period+":"+r.key}>{r.label} / {uiString(period)}</option>))}</select><small>This growth rule is fixed when a new campaign starts.</small></label>}
        {row.kind!=="index"&&<><div className="oh-ads-subhead">Display formatting</div><div className="oh-ads-two">
          {field(uiString("Prefix"),"prefix",{maxLength:12})}{field(uiString("Suffix / unit"),"suffix",{maxLength:24})}{field(uiString("Decimals"),"decimals",{numeric:true,minimum:0,maximum:4})}
          <label className="oh-ads-check"><input type="checkbox" disabled={readOnly} checked={Boolean(row.compact)} onChange={e=>patch("compact",e.target.checked)}/>Compact K/M/B/T</label>
          {field(uiString("Minimum"),"minimum",{numeric:true,disabled:readOnly||native})}{field(uiString("Maximum"),"maximum",{numeric:true,disabled:readOnly||native})}
        </div></>}
        {field((native?uiString("Description"):uiString("Instructions for the AI")),"description",{multiline:true,maxLength:360})}
      </>}
      <details className="oh-ads-key"><summary>Advanced details</summary><span>Stable key</span><code data-no-translate>{(row||section).key}</code></details>
      {!readOnly&&<div className="oh-ads-inspector-actions">
        <button type="button" className="oh-ads-quiet" disabled={stepStatsItem(sections,item,-1)===sections} onClick={()=>step(item,-1)}>Move up</button>
        <button type="button" className="oh-ads-quiet" disabled={stepStatsItem(sections,item,1)===sections} onClick={()=>step(item,1)}>Move down</button>
        <button type="button" className="oh-ads-danger" onClick={()=>remove(item)}>{row?uiString("Delete statistic"):uiString("Delete section")}</button>
      </div>}
    </div>
  </aside>;
};

export default function AdvancedStatsWorkspace({value,onChange,failed}) {
  const [mode,setMode]=useState("layout"),[selected,setSelected]=useState(null),[create,setCreate]=useState(null);
  const [name,setName]=useState(""),[kind,setKind]=useState("index"),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [dragPreview,setDragPreview]=useState(null),[checked,setChecked]=useState([]);
  const root=useRef(null),session=useRef(null),suppressClick=useRef(false);
  const [lastCustom,setLastCustom]=useState(null);
  const sections=editableStatsSections(value),custom=Boolean(value?.custom),visible=dragPreview?.sections??sections;
  const rows=allRows(sections),total=rows.length,editingAllowed=custom&&!failed;
  const suggestions=editingAllowed?suggestStatsBindings(sections):[];
  const activeRow=selected?.type==="metric"?rows.find(r=>r.key===selected.key):null;
  const activeSection=selected?.type==="section"?sections.find(s=>s.key===selected.key):null;
  const commit=operation=>{
    if(!editingAllowed)return false;
    try{onChange(advancedStatsValue(operation(),value?.layout));setError("");return true;}
    catch(e){setError(String(e?.message||e));return false;}
  };
  const editRow=(key,patch)=>commit(()=>patchStatsMetric(sections,key,patch));
  const editSection=(key,patch)=>commit(()=>patchStatsSection(sections,key,patch));
  const step=(item,direction)=>{
    const next=stepStatsItem(sections,item,direction);
    if(next!==sections&&commit(()=>next)){setSelected(item);setNotice(uiString("Order updated"));}
  };
  const finish=(apply=false)=>{
    const current=session.current;if(!current)return;
    session.current=null;if(current.frame)cancelAnimationFrame(current.frame);
    setDragPreview(null);
    if(root.current?.hasPointerCapture(current.pointerId))root.current.releasePointerCapture(current.pointerId);
    if(current.started){suppressClick.current=true;setTimeout(()=>{suppressClick.current=false;},0);}
    if(apply&&current.started&&current.valid&&current.next!==current.base&&current.value===value){
      if(commit(()=>current.next))setNotice(uiString("Order updated"));
    }
  };
  useEffect(()=>()=>{if(session.current?.frame)cancelAnimationFrame(session.current.frame);session.current=null;},[]);
  const hit=(current,x,y)=>{
    const node=document.elementFromPoint(x,y);
    if(!node||!root.current?.contains(node)){current.valid=false;return;}
    const target=current.item.type==="section"?node.closest("[data-ads-section]"):node.closest("[data-ads-metric]");
    let destination;
    if(target){
      const r=target.getBoundingClientRect();
      const horizontal=target.dataset.axis==="x" || (current.item.type==="section" && getComputedStyle(target.parentElement).display==="flex");
      const after=horizontal?x>r.left+r.width/2:y>r.top+r.height/2;
      const key=current.item.type==="section"?target.dataset.adsSection:target.dataset.adsMetric;
      if(key===current.item.key){current.valid=true;return;}
      destination={type:current.item.type,key,section:target.dataset.adsGroup,after};
    }else if(current.item.type==="metric"){
      const group=node.closest("[data-ads-group]");if(group)destination={type:"metric",section:group.dataset.adsGroup};
    }
    if(!destination){current.valid=false;return;}
    const from=current.base.find(s=>s.stats.some(r=>r.key===current.item.key)),to=current.base.find(s=>s.key===destination.section);
    if(current.item.type==="metric"&&(!to||(from!==to&&to.stats.length>=MAX_STATS_PER_SECTION))){current.valid=false;return;}
    current.valid=true;current.next=moveStatsItem(current.base,current.item,destination);
  };
  const paint=current=>setDragPreview({sections:current.next,item:current.item,label:current.label,x:current.x,y:current.y,valid:current.valid});
  const tick=()=>{
    const current=session.current;if(!current?.started)return;
    const scroller=root.current?.querySelector(".oh-ads-columns");
    if(scroller){
      const r=scroller.getBoundingClientRect(),speed=current.y>r.bottom-48?12:current.y<r.top+48?-12:0;
      if(speed&&current.y>=r.top&&current.y<=r.bottom){const before=scroller.scrollTop;scroller.scrollTop+=speed;if(scroller.scrollTop!==before){hit(current,current.x,current.y);paint(current);}}
    }
    current.frame=requestAnimationFrame(tick);
  };
  const start=(event,item,label)=>{
    if(!editingAllowed||event.button!==0||session.current)return;
    event.preventDefault();event.stopPropagation();root.current?.focus({preventScroll:true});setSelected(item);setError("");
    session.current={item,label,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,base:sections,next:sections,value,valid:false,started:false,frame:null};
    try{root.current.setPointerCapture(event.pointerId);}catch{session.current=null;}
  };
  const move=event=>{
    const current=session.current;if(!current||current.pointerId!==event.pointerId)return;
    current.x=event.clientX;current.y=event.clientY;
    if(!current.started){if(Math.hypot(current.x-current.startX,current.y-current.startY)<5)return;current.started=true;current.frame=requestAnimationFrame(tick);}
    hit(current,current.x,current.y);paint(current);
  };
  const beginCreate=(type,section)=>{setCreate({type,section});setName("");setKind("index");setError("");};
  const createItem=event=>{
    event.preventDefault();let result;
    const ok=commit(()=>{result=create.type==="section"?addStatsSection(sections,name):addStatsMetric(sections,create.section,name,kind);return result.sections;});
    if(ok){setSelected(itemOf(create.type,result.key));setCreate(null);}
  };
  const remove=item=>{
    const label=item.type==="section"?sections.find(s=>s.key===item.key)?.label:rows.find(r=>r.key===item.key)?.label;
    const warning=item.type==="section"?uiString("This removes the section and all of its statistics from the scenario draft."):uiString("This removes the definition from the scenario draft.");
    if(!window.confirm(uiString("Delete")+" "+label+"? "+warning))return;
    if(commit(()=>removeStatsItem(sections,item)))setSelected(null);
  };
  const grip=(item,label)=><Grip item={item} label={label} start={start} step={step} disabled={!editingAllowed}/>;
  const dragging=(type,key)=>isItem(dragPreview?.item,type,key)?"true":undefined;
  const chooseSection=key=>{
    setSelected(itemOf("section",key));
    root.current?.querySelector('.oh-ads-group[data-ads-group="'+key+'"]')?.scrollIntoView({block:"start",behavior:"auto"});
  };
  if(failed)return <div className="oh-ad-card" role="alert">The Stats asset could not be loaded. Reopen the Scenario Editor before editing it.</div>;
  return <div className="oh-ads-workbench" data-mode={mode} ref={root} tabIndex={-1} onPointerMove={move}
    onPointerUp={event=>{if(session.current?.pointerId===event.pointerId){const current=session.current;if(current.started&&(event.clientX!==current.x||event.clientY!==current.y))hit(current,event.clientX,event.clientY);finish(true);}}}
    onPointerCancel={event=>{if(session.current?.pointerId===event.pointerId)finish();}} onLostPointerCapture={event=>{if(session.current?.pointerId===event.pointerId)finish();}}
    onClickCapture={event=>{if(suppressClick.current){event.preventDefault();event.stopPropagation();}}}
    onKeyDownCapture={event=>{if(event.key==="Escape"&&session.current){event.preventDefault();event.stopPropagation();finish();}}}>
    <div className="oh-ads-toolbar oh-ads-modebar">
      <div className="oh-ad-tabs"><button type="button" disabled={!custom} aria-pressed={mode==="layout"} onClick={()=>{setMode("layout");setCreate(null);}}>Layout</button><button type="button" disabled={!custom} aria-pressed={mode==="metrics"} onClick={()=>setMode("metrics")}>Statistics</button><button type="button" disabled={!custom} aria-pressed={mode==="connections"} onClick={()=>{setMode("connections");setCreate(null);setChecked([]);}}>{uiString("Connections")}{suggestions.length>0&&<small className="oh-ads-tab-count" data-no-translate>{suggestions.length}</small>}</button></div>
      <div className="oh-ads-toolbar-actions">{custom?<><span className="oh-ads-count"><span data-no-translate>{total}/{MAX_CUSTOM_STATS}</span> {uiString("statistics")}</span>{mode==="metrics"&&<button type="button" className="oh-ads-quiet" disabled={sections.length>=MAX_STAT_SECTIONS} onClick={()=>beginCreate("section")}>+ Add section</button>}<details className="oh-ads-options"><summary aria-label={uiString("Options")} title={uiString("Options")}>&#8943;</summary><div className="oh-ads-options-menu"><button type="button" className="oh-ads-quiet" onClick={e=>{e.currentTarget.closest("details").open=false;if(window.confirm(uiString("Restore the built-in statistics? This replaces your custom definitions and widget layout in this draft. Existing campaign readings are not erased."))){setLastCustom(value);onChange(standardStats());setSelected(null);setCreate(null);setChecked([]);}}}>Restore built-in statistics</button></div></details></>:<button type="button" className="oh-ad-primary" onClick={()=>{onChange(lastCustom||customizeStats());setSelected(null);setMode("layout");}}>{lastCustom?uiString("Restore custom draft"):uiString("Edit custom statistics")}</button>}</div>
    </div>
    {!custom&&<div className="oh-ads-standard"><div><h2>Built-in dashboard</h2><p>This scenario uses OpenHistoria's built-in dashboard.</p><p>Choose Edit custom statistics to design your own.</p></div></div>}
    {error&&<div role="alert" className="oh-ad-error">{error}</div>}
    {custom&&mode==="connections"&&<div className="oh-ads-connections">
      <div className="oh-ads-connections-inner">
        <header className="oh-ads-connections-head"><h2>Connections</h2><p>Link your statistics to values the game already tracks.</p></header>
        <div className="oh-ads-connection-example">
          <small>{uiString("Example")}</small>
          <div className="oh-ads-example-pair"><div><strong>GDP</strong><small>{uiString("Custom statistic")}</small></div><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M10 13.5a4 4 0 0 0 5.7 0l4-4a4 4 0 0 0-5.7-5.7l-2 2M14 10.5a4 4 0 0 0-5.7 0l-4 4a4 4 0 0 0 5.7 5.7l2-2"/></svg><div><strong>GDP</strong><small>{uiString("Built-in game system")}</small></div></div>
          <p>When GDP changes in the game, your dashboard shows that change automatically.</p>
        </div>
        {editingAllowed&&<section className="oh-ads-connection-section">
          <div className="oh-ads-connection-head"><div><h3>{uiString("Suggested connections")} <small data-no-translate>{suggestions.length}</small></h3>{suggestions.length>0&&<p>Check the meaning and units before connecting. Suggestions are not automatic changes.</p>}</div>{suggestions.length>0&&<button type="button" className="oh-ads-quiet" onClick={()=>setChecked(checked.length===suggestions.length?[]:suggestions.map(s=>s.key))}>{checked.length===suggestions.length?uiString("Clear selection"):uiString("Select all")}</button>}</div>
          {suggestions.length===0?<div className="oh-ads-connection-empty"><strong>No additional suggestions</strong><p>Connect other statistics from their properties.</p></div>:<div className="oh-ads-connection-list">
            {suggestions.map(s=><label key={s.key} className="oh-ads-connection-row" data-checked={checked.includes(s.key)||undefined}><input type="checkbox" checked={checked.includes(s.key)} onChange={e=>setChecked(old=>e.target.checked?[...old,s.key]:old.filter(key=>key!==s.key))}/><div><strong>{s.label}</strong><small>{uiString("Custom statistic")}</small></div><span className="oh-ads-connect-arrow" aria-hidden="true">&#8594;</span><div><strong>{nativeName(s.nativeMetric)}</strong><small>{uiString("Built-in game system")}</small></div></label>)}
          </div>}
          {suggestions.length>0&&<div className="oh-ads-connection-footer"><p>Existing campaign values stay unchanged. Conflicting saved values may need review in-game.</p><button type="button" className="oh-ad-primary" disabled={!checked.length} onClick={()=>{if(commit(()=>applyStatsBindingSuggestions(sections,checked)))setChecked([]);}}>{uiString("Connect selected")} <span data-no-translate>{checked.length}</span></button></div>}
        </section>}
        <section className="oh-ads-connection-section"><h3>{custom?uiString("Already connected"):uiString("Built-in dashboard")}</h3>
          <div className="oh-ads-connection-list">{rows.filter(row=>row.nativeMetric).map(row=><div key={row.key} className="oh-ads-connected-row"><span aria-hidden="true">&#10003;</span><div><strong>{row.label}</strong><small>{nativeName(row.nativeMetric)}</small></div><button className="oh-ads-quiet" type="button" onClick={()=>{setSelected(itemOf("metric",row.key));setMode("metrics");}}>View statistic</button></div>)}</div>
          {custom&&!rows.some(row=>row.nativeMetric)&&<p>No statistics connected yet.</p>}
          {!custom&&<p>{uiString("This scenario uses OpenHistoria's built-in dashboard.")}</p>}
        </section>
      </div>
    </div>}
    {custom&&create&&mode==="metrics"&&<form className="oh-ads-create" onSubmit={createItem}>
      <label className="oh-ads-field"><span>{create.type==="section"?uiString("Section name"):uiString("Statistic name")}</span><input autoFocus value={name} maxLength={60} required onChange={e=>setName(e.target.value)}/></label>
      {create.type==="metric"&&<label className="oh-ads-field"><span>Type</span><select value={kind} onChange={e=>setKind(e.target.value)}>{STAT_KINDS.map(k=><option key={k} value={k}>{k}</option>)}</select></label>}
      <button type="submit" className="oh-ad-primary" disabled={!name.trim()}>Add</button><button type="button" className="oh-ads-quiet" onClick={()=>setCreate(null)}>Cancel</button>
    </form>}
    {custom&&mode==="layout"?<AdvancedStatsCanvas sections={sections} layout={value?.layout} readOnly={!editingAllowed}
      onLayoutChange={layout=>{if(editingAllowed)onChange(advancedStatsValue(sections,layout));}}
      onSectionOrder={(next,layout)=>{if(!editingAllowed)return false;try{onChange(advancedStatsValue(next,layout));return true;}catch(e){setError(String(e.message));return false;}}}
      editMetric={key=>{setSelected(itemOf("metric",key));setMode("metrics");}}
      editSection={key=>{setSelected(itemOf("section",key));setMode("metrics");}}/>:custom&&mode==="metrics"?
    <div className="oh-ads-columns">
      <aside className="oh-ads-outline oh-ad-card"><header><div><h2>Sections</h2><p>Drag to arrange</p></div></header>
        {visible.map(section=><div key={section.key} className="oh-ads-outline-row" data-ads-section={section.key} data-ads-group={section.key} data-dragging={dragging("section",section.key)} data-selected={isItem(selected,"section",section.key)||undefined}>{grip(itemOf("section",section.key),section.label)}<button type="button" onClick={()=>chooseSection(section.key)}><span>{section.icon} {section.label}</span><small>{section.stats.length}</small></button></div>)}
      </aside>
      <section className="oh-ads-canvas oh-ad-card">
        <header><div><h2>{uiString("Statistics")}</h2><p>{mode==="layout"?uiString("Illustrative values only. Drag cards to reorder them."):uiString("Drag rows between sections, or select one to edit.")}</p></div></header>
        {visible.map(section=><section key={section.key} className="oh-ads-group" data-ads-group={section.key}>
          <div className="oh-ads-group-head"><button type="button" className="oh-ads-section-title" onClick={()=>setSelected(itemOf("section",section.key))}>{section.icon} {section.label}</button>{editingAllowed&&<button type="button" className="oh-ads-quiet" disabled={section.stats.length>=MAX_STATS_PER_SECTION||total>=MAX_CUSTOM_STATS} onClick={()=>beginCreate("metric",section.key)}>+ Add statistic</button>}</div>
          <div className={mode==="layout"?"oh-ads-card-grid":"oh-ads-list"}>
            {section.stats.map(row=><div key={row.key} className={mode==="layout"?"oh-ads-metric-card":"oh-ads-metric-row"} data-ads-metric={row.key} data-ads-group={section.key} data-axis={mode==="layout"?"x":"y"} data-selected={isItem(selected,"metric",row.key)||undefined} data-dragging={dragging("metric",row.key)}>
              {grip(itemOf("metric",row.key),row.label)}
              <button type="button" className="oh-ads-metric-select" onClick={()=>setSelected(itemOf("metric",row.key))}><span className="oh-ads-metric-name">{row.icon} {row.label}</span>
                {mode==="layout"?<><strong data-no-translate style={{color:row.color||undefined}}>{sample(row)}</strong>{row.kind==="index"&&<span className="oh-ad-meter"><i style={{width:"67%",background:row.color||"var(--oh-ui-accent)"}}/></span>}</>:<><span className="oh-ads-source" title={sourceLabel(row)}>{row.nativeMetric?uiString("Built-in game system"):uiString("Custom statistic")}</span><small>{uiString(row.kind)}</small><strong data-no-translate style={{color:row.color||undefined}}>{sample(row)}</strong></>}
              </button>
            </div>)}
            {!section.stats.length&&<div className="oh-ads-empty">Drop a statistic here, or add one.</div>}
          </div>
        </section>)}
      </section>
      <Inspector key={selected ? selected.type + ":" + selected.key : "none"} selected={selected} section={activeSection} row={activeRow} sections={sections} editRow={editRow} editSection={editSection} remove={remove} step={step} select={setSelected} readOnly={!editingAllowed}/>
    </div>:null}
    <span className="oh-ads-announcement" role="status" aria-live="polite">{notice}</span>
    {dragPreview&&<div className="oh-ads-drag-ghost" style={{left:dragPreview.x+14,top:dragPreview.y+14}} data-valid={dragPreview.valid}><span aria-hidden="true">&#8942;&#8942;</span><strong>{dragPreview.label}</strong><small>{dragPreview.valid?uiString("Move"):uiString("Cannot drop here")}</small></div>}
  </div>;
}
