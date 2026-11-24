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
const sourceLabel = row => row.nativeMetric ? nativeName(row.nativeMetric) : uiString("Independent statistic");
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
        <div className="oh-ads-subhead">Data and behaviour</div>
        <label className="oh-ads-field"><span>Type</span><select disabled={readOnly||native} value={row.kind} onChange={e=>patch("kind",e.target.value)}>{STAT_KINDS.map(k=><option key={k} value={k}>{uiString(k==="index"?"Index (0-100)":k==="percentage"?"Percentage":k==="currency"?"Currency/value":"Number")}</option>)}</select></label>
        <label className="oh-ads-field"><span>Data source</span><select disabled={readOnly} value={row.nativeMetric||""} onChange={e=>patch("nativeMetric",e.target.value||undefined)}><option value="">Scenario-defined (AI-assessed)</option>{Object.entries(NATIONAL_NATIVE_METRICS).filter(([,spec])=>spec.kind===row.kind).map(([id])=><option key={id} value={id}>{nativeName(id)}</option>)}</select></label>
        <p className="oh-ads-help">{native?uiString("Read-only native source. Existing saved custom values require review."):uiString("Independent scenario value.")}</p>
        {row.nativeMetric==="treasuryCash"&&<p className="oh-ads-help">Private government cash; the native ledger is its only source.</p>}
        {row.nativeMetric==="gdpGrowthMonthly"&&<p className="oh-ads-help">Effective monthly GDP growth is compounded from the same native annual rate.</p>}
        {row.nativeMetric==="annualPopulationGrowth"&&<p className="oh-ads-help">Annual net population growth, including migration.</p>}
        {!native&&["number","currency"].includes(row.kind)&&<label className="oh-ads-field"><span>Compound growth relationship</span><select disabled={readOnly} value={row.compoundGrowth?row.compoundGrowth.period+":"+row.compoundGrowth.rateKey:""} onChange={e=>{const [period,rateKey]=e.target.value.split(":");patch("compoundGrowth",rateKey?{period,rateKey}:undefined);}}><option value="">No automatic growth</option>{rates.flatMap(r=>["month","year"].map(period=><option key={period+":"+r.key} value={period+":"+r.key}>{r.label} / {uiString(period)}</option>))}</select><small>Frozen when a new campaign begins.</small></label>}
        {row.kind!=="index"&&<><div className="oh-ads-subhead">Display formatting</div><div className="oh-ads-two">
          {field(uiString("Prefix"),"prefix",{maxLength:12})}{field(uiString("Suffix / unit"),"suffix",{maxLength:24})}{field(uiString("Decimals"),"decimals",{numeric:true,minimum:0,maximum:4})}
          <label className="oh-ads-check"><input type="checkbox" disabled={readOnly} checked={Boolean(row.compact)} onChange={e=>patch("compact",e.target.checked)}/>Compact K/M/B/T</label>
          {field(uiString("Minimum"),"minimum",{numeric:true,disabled:readOnly||native})}{field(uiString("Maximum"),"maximum",{numeric:true,disabled:readOnly||native})}
        </div></>}
        {field(uiString("What it tracks / AI guidance"),"description",{multiline:true,maxLength:360})}
      </>}
      <div className="oh-ads-key"><span>Stable key</span><code data-no-translate>{(row||section).key}</code></div>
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
  const [dragPreview,setDragPreview]=useState(null),[review,setReview]=useState(false),[checked,setChecked]=useState([]);
  const root=useRef(null),session=useRef(null),suppressClick=useRef(false),lastCustom=useRef(null);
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
    <section className="oh-ads-workbench-title"><div><h1>National statistics</h1><p>Design the dashboard and manage its underlying readings.</p></div><div className="oh-ads-count" data-no-translate>{total}/{MAX_CUSTOM_STATS} <span>{uiString("statistics")}</span></div></section>
    <div className="oh-ads-toolbar">
      <div className="oh-ad-tabs"><button type="button" aria-pressed={mode==="layout"} onClick={()=>setMode("layout")}>Layout</button><button type="button" aria-pressed={mode==="metrics"} onClick={()=>setMode("metrics")}>Metric definitions</button></div>
      <div className="oh-ads-toolbar-actions">{custom?<><button type="button" className="oh-ads-quiet" disabled={!suggestions.length} onClick={()=>{setReview(!review);setChecked([]);}}>{uiString("Review native sources")} ({suggestions.length})</button><button type="button" className="oh-ads-quiet" disabled={sections.length>=MAX_STAT_SECTIONS} onClick={()=>beginCreate("section")}>+ Add section</button><button type="button" className="oh-ads-quiet" onClick={()=>{if(window.confirm(uiString("Replace custom statistics with the standard sheet?"))){lastCustom.current=value;onChange(standardStats());setSelected(null);setCreate(null);}}}>Use standard sheet</button></>:<button type="button" className="oh-ad-primary" onClick={()=>{onChange(lastCustom.current||customizeStats());setSelected(null);}}>Customize full sheet</button>}</div>
    </div>
    {!custom&&<div className="oh-ads-banner">Standard sheet preview. Customize it explicitly to edit its definitions.</div>}
    {error&&<div role="alert" className="oh-ad-error">{error}</div>}
    {review&&editingAllowed&&<section className="oh-ad-card oh-ads-review">
      <header><div><h2>Review native sources</h2><p>These are suggestions based on compatible keys and units, not automatic ownership decisions. Select only the connections you intend.</p></div><button type="button" className="oh-ads-quiet" onClick={()=>setReview(false)}>Close</button></header>
      <p className="oh-ads-help">Existing campaign readings are not changed. Native bindings require source review when older custom readings conflict.</p>
      <div className="oh-ads-review-list">
        {suggestions.map(s=><label key={s.key} className="oh-ads-review-row"><input type="checkbox" checked={checked.includes(s.key)} onChange={e=>setChecked(old=>e.target.checked?[...old,s.key]:old.filter(key=>key!==s.key))}/><strong>{s.label}</strong><span aria-hidden="true">&#8594;</span><span>{nativeName(s.nativeMetric)}</span></label>)}
      </div>
      <div className="oh-ads-toolbar-actions"><button type="button" className="oh-ads-quiet" onClick={()=>setChecked(suggestions.map(s=>s.key))}>Select all suggestions</button><button type="button" className="oh-ad-primary" disabled={!checked.length} onClick={()=>{if(commit(()=>applyStatsBindingSuggestions(sections,checked))){setReview(false);setChecked([]);}}}>Apply selected bindings</button></div>
    </section>}
    {create&&<form className="oh-ads-create" onSubmit={createItem}>
      <label className="oh-ads-field"><span>{create.type==="section"?uiString("Section name"):uiString("Statistic name")}</span><input autoFocus value={name} maxLength={60} required onChange={e=>setName(e.target.value)}/></label>
      {create.type==="metric"&&<label className="oh-ads-field"><span>Type</span><select value={kind} onChange={e=>setKind(e.target.value)}>{STAT_KINDS.map(k=><option key={k} value={k}>{k}</option>)}</select></label>}
      <button type="submit" className="oh-ad-primary" disabled={!name.trim()}>Add</button><button type="button" className="oh-ads-quiet" onClick={()=>setCreate(null)}>Cancel</button>
    </form>}
    {mode==="layout"?<AdvancedStatsCanvas sections={sections} layout={value?.layout} readOnly={!editingAllowed}
      onLayoutChange={layout=>{if(editingAllowed)onChange(advancedStatsValue(sections,layout));}}
      editMetric={key=>{setSelected(itemOf("metric",key));setMode("metrics");}}/>:
    <div className="oh-ads-columns">
      <aside className="oh-ads-outline oh-ad-card"><header><div><h2>Sections</h2><p>Drag to arrange</p></div></header>
        {visible.map(section=><div key={section.key} className="oh-ads-outline-row" data-ads-section={section.key} data-ads-group={section.key} data-dragging={dragging("section",section.key)} data-selected={isItem(selected,"section",section.key)||undefined}>{grip(itemOf("section",section.key),section.label)}<button type="button" onClick={()=>chooseSection(section.key)}><span>{section.icon} {section.label}</span><small>{section.stats.length}</small></button></div>)}
      </aside>
      <section className="oh-ads-canvas oh-ad-card">
        <header><div><h2>{mode==="layout"?uiString("National dashboard"):uiString("Metric catalog")}</h2><p>{mode==="layout"?uiString("Illustrative values only. Drag cards to reorder them."):uiString("Drag rows between sections, or select one to edit.")}</p></div></header>
        {visible.map(section=><section key={section.key} className="oh-ads-group" data-ads-group={section.key}>
          <div className="oh-ads-group-head"><button type="button" className="oh-ads-section-title" onClick={()=>setSelected(itemOf("section",section.key))}>{section.icon} {section.label}</button>{editingAllowed&&<button type="button" className="oh-ads-quiet" disabled={section.stats.length>=MAX_STATS_PER_SECTION||total>=MAX_CUSTOM_STATS} onClick={()=>beginCreate("metric",section.key)}>+ Add statistic</button>}</div>
          <div className={mode==="layout"?"oh-ads-card-grid":"oh-ads-list"}>
            {section.stats.map(row=><div key={row.key} className={mode==="layout"?"oh-ads-metric-card":"oh-ads-metric-row"} data-ads-metric={row.key} data-ads-group={section.key} data-axis={mode==="layout"?"x":"y"} data-selected={isItem(selected,"metric",row.key)||undefined} data-dragging={dragging("metric",row.key)}>
              {grip(itemOf("metric",row.key),row.label)}
              <button type="button" className="oh-ads-metric-select" onClick={()=>setSelected(itemOf("metric",row.key))}><span className="oh-ads-metric-name">{row.icon} {row.label}</span>
                {mode==="layout"?<><strong data-no-translate style={{color:row.color||undefined}}>{sample(row)}</strong>{row.kind==="index"&&<span className="oh-ad-meter"><i style={{width:"67%",background:row.color||"var(--oh-ui-accent)"}}/></span>}</>:<><span className="oh-ads-source" title={sourceLabel(row)}>{sourceLabel(row)}</span><small>{uiString(row.kind)}</small><strong data-no-translate style={{color:row.color||undefined}}>{sample(row)}</strong></>}
              </button>
            </div>)}
            {!section.stats.length&&<div className="oh-ads-empty">Drop a statistic here, or add one.</div>}
          </div>
        </section>)}
      </section>
      <Inspector key={selected ? selected.type + ":" + selected.key : "none"} selected={selected} section={activeSection} row={activeRow} sections={sections} editRow={editRow} editSection={editSection} remove={remove} step={step} select={setSelected} readOnly={!editingAllowed}/>
    </div>}
    <div className="oh-ads-bottom"><span>Metric definitions and widget placement are saved with the scenario.</span><span role="status" aria-live="polite">{notice}</span></div>
    {dragPreview&&<div className="oh-ads-drag-ghost" style={{left:dragPreview.x+14,top:dragPreview.y+14}} data-valid={dragPreview.valid}><span aria-hidden="true">&#8942;&#8942;</span><strong>{dragPreview.label}</strong><small>{dragPreview.valid?uiString("Move"):uiString("Cannot drop here")}</small></div>}
  </div>;
}
