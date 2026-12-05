/*! Scenario baseline workbench. The scenario draft remains the only accepted value store. */
import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {collectActiveScenarioPolityKeys} from "../../runtime/scenarioPolities.js";
import {validateStartingStatBaselines,assertScenarioBaselineDefinition,seedScenarioStatBaselines} from "../../runtime/scenarioStatBaselines.js";
import {normalizeStatSheetDefinition,readCompositionValue,compositionCategories,defaultStatsLayout,statsSectionLimit,STATS_FINANCE_WIDGET} from "../../runtime/statIndexDefinitions.js";
import {buildPolityIdentityIndex} from "../../runtime/polityIdentity.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import {downloadScenarioJsonAsset} from "../../runtime/library.js";
import {formatCustomStatValue} from "./customStatFormatting.js";
import StatsCompositionReading from "./StatsCompositionReading.jsx";
import {StatsWidgetGrid,StatsWidgetReading,StatsSystemWidgetPreview} from "./StatsWidgetGrid.jsx";
import {resolveNationalStatReading,resolveCompositionDenominator} from "../../runtime/statsMetricBindings.js";
import {uiString} from "../../runtime/translator.js";
import {baselineWorkbenchGroups,baselineCompositionEntries,parseBaselineComposition,baselineInputText,parseBaselineNumber} from "./statsBaselineWorkbench.js";

const count=entry=>Object.keys(entry?.customStats??{}).length+Object.keys(entry?.native??{}).length;
const cellId=(polity,row)=>JSON.stringify([polity,row.family,row.key]);
const reading=(values,polity,row)=>values[polity]?.[row.family]?.[row.key];
const unit=row=>row.family==="native"&&row.key==="gdp"?"2026 USD":row.kind==="percentage"?"%":row.suffix||row.prefix|| (row.key==="totalPopulation"?"people":row.kind==="index"?"/100":"");
function Flag({url}){
 const [failed,setFailed]=useState(false);
 return url&&!failed?<img className="oh-bl-flag" src={bundledFlagUrl(url)} alt="" loading="lazy" onError={()=>setFailed(true)}/>:<span className="oh-bl-flag oh-bl-no-flag" aria-hidden="true">&#9873;</span>;
}
function Meter({done,total}){return <div className="oh-bl-meter" aria-hidden="true"><i style={{width:(total?100*done/total:0)+"%"}}/></div>;}
function Composition({row,value,scratch,edit,clear,busy}){
 const [expanded,setExpanded]=useState(false),[workingEntries,setWorkingEntries]=useState(null);
 const editorRef=useRef(null);
 const entries=workingEntries??scratch?.raw??baselineCompositionEntries(row,value),dynamic=row.composition.mode==="dynamic";
 const total=entries.reduce((n,e)=>n+(Number(e.percent)||0),0);
 const valid=readCompositionValue(value,row.composition);
 const colors=new Map((valid?compositionCategories(valid,row.composition):row.composition.categories??[]).map(c=>[c.key,c.color]));
 const change=next=>{if(editorRef.current?.contains(document.activeElement))setWorkingEntries(next);edit(next,()=>parseBaselineComposition(row,next));};
 return <div ref={editorRef} className="oh-bl-composition" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setWorkingEntries(null);}}>
  <div className="oh-bl-composition-heading"><button type="button" aria-expanded={expanded||Boolean(scratch)} onClick={()=>setExpanded(v=>!v)}>{row.label} <span aria-hidden="true">{expanded||scratch?"▾":"▸"}</span></button><small data-no-translate data-valid={!scratch&&Boolean(valid)}>{scratch?total.toFixed(2)+"%":valid?"100%":uiString("Not set")}</small><button type="button" className="oh-bl-clear" disabled={busy||(value===undefined&&!scratch)} onClick={()=>{setWorkingEntries(null);clear();}} aria-label={uiString("Clear")+" "+row.label}>&times;</button></div>
  <div className="oh-bl-distribution" aria-hidden="true">{entries.map((e,i)=><span key={i} style={{width:Math.max(0,Math.min(100,Number(e.percent)||0))+"%",background:colors.get(e.name)||"var(--oh-grey-muted)"}}/>)}</div>
  {(expanded||scratch)&&<div className={"oh-bl-categories"+(dynamic?" is-dynamic":"")}>{entries.map((e,i)=><div key={i} className="oh-bl-category">
   {dynamic&&i!==entries.length-1?<input aria-label={"Category "+(i+1)} placeholder={uiString("Category name")} value={e.name} disabled={busy} onChange={ev=>change(entries.map((x,j)=>i===j?{...x,name:ev.target.value}:x))}/>:<span><i style={{background:colors.get(e.name)||"var(--oh-grey-muted)"}}/>{e.label??e.name}</span>}
   <label><input aria-label={(e.label??e.name)+" %"} inputMode="decimal" value={e.percent} placeholder="0" disabled={busy} onChange={ev=>change(entries.map((x,j)=>i===j?{...x,percent:ev.target.value}:x))}/><small>%</small></label>
   {dynamic&&i!==entries.length-1&&<button type="button" className="oh-bl-clear" aria-label={uiString("Remove category")} disabled={busy||entries.length<=2} onClick={()=>change(entries.filter((_,j)=>i!==j))}>&times;</button>}
  </div>)}{dynamic&&<button type="button" className="oh-ads-quiet" disabled={busy||entries.length>=row.composition.maxCategories} onClick={()=>change([...entries.slice(0,-1),{name:"",percent:""},entries.at(-1)])}>+ Add category</button>}</div>}
  {scratch&&<small className="oh-bl-invalid" role="alert">{scratch.error}</small>}
 </div>;
}
function Scalar({row,value,scratch,edit,clear,busy}){
 const [focusedRaw,setFocusedRaw]=useState(null);
 return <div className="oh-bl-scalar"><label><input aria-label={row.label} inputMode="decimal" value={focusedRaw??scratch?.raw??baselineInputText(value)} onFocus={()=>setFocusedRaw(scratch?.raw??String(value??""))} onBlur={()=>setFocusedRaw(null)} placeholder={uiString("Not set")} aria-invalid={Boolean(scratch)} disabled={busy} onChange={e=>{
  const raw=e.target.value;if(document.activeElement===e.currentTarget)setFocusedRaw(raw);
  if(!raw.trim()){clear();return;}
  edit(raw,()=>parseBaselineNumber(raw));
 }}/><span>{unit(row)}</span></label><button type="button" className="oh-bl-clear" aria-label={uiString("Clear")+" "+row.label} disabled={busy||(value===undefined&&!scratch)} onClick={()=>{setFocusedRaw(null);clear();}}>&times;</button>{scratch&&<small role="alert" className="oh-bl-invalid">{scratch.error}</small>}</div>;
}
function BaselinePreview({world,value,definition,polity}){
 try{
  const d=normalizeStatSheetDefinition(definition),layout=d.layout??defaultStatsLayout(d.sections);
  const seeded=seedScenarioStatBaselines({}, {...world,startingStatBaselines:value[polity]?{[polity]:value[polity]}:{}},d);
  const sheet=seeded.countryStats?.[polity]??{};
  const intelligence=seeded.intelligence?.[polity];
  const rows=d.sections.flatMap(s=>s.stats),metrics=new Map(rows.map(r=>[r.key,r]));
  return <div className="oh-bl-dashboard"><div className="oh-asc-artboard" style={{width:"100%"}}><div className="oh-asc-artboard-header"><span>{uiString("Preview dashboard")}</span><span>{uiString("Starting statistics")}</span></div><div className="oh-asc-artboard-content">
   {d.sections.filter(s=>layout.widgets.some(w=>w.sectionKey===s.key)).map(s=><section className="oh-asc-group" key={s.key}><div className="oh-asc-group-label">{s.icon} {s.label}</div><StatsWidgetGrid section={s} widgets={layout.widgets} maxPerRow={statsSectionLimit(layout,s.key)} renderWidget={w=>{
    if(w.system===STATS_FINANCE_WIDGET)return <div className="oh-swg-reading"><div className="oh-swg-label">{uiString("National Treasury")}</div><div className="oh-swg-note">{uiString("Not assessed")}</div></div>;
    if(w.system)return <StatsSystemWidgetPreview system={w.system}/>;
    const stat=metrics.get(w.metricKey);if(!stat)return null;
    const v=!stat.nativeMetric&&stat.key==="intelligenceService"&&stat.kind==="index"&&intelligence!==undefined
      ?intelligence:resolveNationalStatReading(stat,sheet,{intelligence}).value;
    return <StatsWidgetReading stat={stat} value={v} appearance={w.appearance} options={w.options} denominator={resolveCompositionDenominator(stat,rows,sheet)}/>;
   }}/></section>)}
  </div></div></div>;
 }catch(e){return <p role="alert" className="oh-ad-error">{e.message}</p>;}
}
export default function StatsBaselinesWorkspace({value,world,definition,onChange,busy,scenarioId,scenarioCountry,scratch={},onScratchChange}){
 const centreRef=useRef(null),listRef=useRef(null);
 const scrollTop=()=>{if(centreRef.current)centreRef.current.scrollTop=0;};
 const roster=useMemo(()=>collectActiveScenarioPolityKeys(world),[world]);
 const keys=useMemo(()=>[...new Set([...roster,...Object.keys(value)])],[roster,value]);
 const [choice,setChoice]=useState(scenarioCountry||""),[search,setSearch]=useState(""),[filter,setFilter]=useState("all"),[mode,setMode]=useState("polity"),[metric,setMetric]=useState(""),[bulk,setBulk]=useState(""),[bulkError,setBulkError]=useState(""),[showBulk,setShowBulk]=useState(false),[showPreview,setShowPreview]=useState(false);
 const [flagAsset,setFlagAsset]=useState({id:null,flags:{},failed:false});
 const flags=flagAsset.id===scenarioId?flagAsset.flags:null,flagError=flagAsset.id===scenarioId&&flagAsset.failed;
 useEffect(()=>{let live=true;if(scenarioId)downloadScenarioJsonAsset(scenarioId,"flags").then(data=>{if(live)setFlagAsset({id:scenarioId,flags:data??{},failed:false});}).catch(()=>{if(live)setFlagAsset({id:scenarioId,flags:{},failed:true});});return()=>{live=false;};},[scenarioId]);
 const identity=useMemo(()=>buildPolityIdentityIndex(world),[world]);
 const activePolities=useMemo(()=>roster.map(key=>{const record=world.polityOverrides?.[key],name=record?.name??key;return {key,name,url:resolvePolityFlag({polity:{polityKey:key,name,code:record?.code??key},world,flags,identityIndex:identity}).imageUrl};}),[roster,world,flags,identity]);
 const polities=[...activePolities,...keys.filter(key=>!roster.includes(key)).map(key=>({key,name:world.polityOverrides?.[key]?.name??key,url:null}))];
 let groups=[],definitionError="";
 try{groups=baselineWorkbenchGroups(definition).map(group=>({...group,stats:group.stats.map(row=>row.legacyIntelligence?{...row,label:row.label+" ("+uiString("Custom statistic")+")"}:row)}));}catch(e){definitionError=e.message;}
 const rows=groups.flatMap(g=>g.stats),activeRow=rows.find(r=>r.id===metric)??rows[0],polity=keys.includes(choice)?choice:keys[0]??"";
 const current=value[polity]??{},currentPolity=polities.find(p=>p.key===polity);
 useLayoutEffect(()=>{
  const list=listRef.current,button=list?.querySelector('[aria-pressed="true"]');
  if(!button)return;
  const viewport=list.getBoundingClientRect(),item=button.getBoundingClientRect();
  if(item.top<viewport.top||item.bottom>viewport.bottom)list.scrollTop+=item.top-viewport.top-(viewport.height-item.height)/2;
 },[polity,filter,search,mode]);
 const coverage=p=>rows.filter(r=>reading(value,p,r)!==undefined).length;
 const pending=p=>Object.keys(scratch).filter(k=>{try{return JSON.parse(k)[0]===p;}catch{return false;}}).length;
 const visible=polities.filter(p=>{
  const authored=mode==="statistic"&&activeRow?reading(value,p.key,activeRow)!==undefined:coverage(p.key)>0;
  return (p.name+" "+p.key).toLowerCase().includes(search.toLowerCase())&&(filter==="all"||(filter==="authored"?authored:!authored));
 });
 const put=(p,row,next)=>{
  const entry={...value[p],[row.family]:{...value[p]?.[row.family]}};
  if(next===undefined)delete entry[row.family][row.key];else entry[row.family][row.key]=next;
  if(next!==undefined)assertScenarioBaselineDefinition({...world,startingStatBaselines:{[p]:entry}},definition);
  const proposed={...value};if(count(entry))proposed[p]=entry;else delete proposed[p];
  if(JSON.stringify(reading(value,p,row))!==JSON.stringify(next))onChange(proposed);
 };
 const changeScratch=(id,next)=>onScratchChange(old=>{const updated={...old};if(next)updated[id]=next;else delete updated[id];return updated;});
 const edit=(p,row,raw,parse)=>{try{put(p,row,parse());changeScratch(cellId(p,row),null);}catch(e){changeScratch(cellId(p,row),{raw,error:e.message});}};
 const clear=(p,row)=>{put(p,row,undefined);changeScratch(cellId(p,row),null);};
 const render=(p,row,withName=true)=>{
  const id=cellId(p,row),v=reading(value,p,row),props={row,value:v,scratch:scratch[id],busy:busy||!roster.includes(p),edit:(raw,parse)=>edit(p,row,raw,parse),clear:()=>clear(p,row)};
  return <div key={id} className={"oh-bl-row"+(row.kind==="composition"?" is-composition":"")} data-selected={activeRow?.id===row.id&&p===polity||undefined} onFocus={()=>{setMetric(row.id);setChoice(p);}}>
    {row.kind==="composition"?<Composition {...props}/>:<>{withName&&<button type="button" className="oh-bl-reading-name" onClick={()=>{setMetric(row.id);setChoice(p);}}>{row.icon} {row.label}</button>}<Scalar {...props}/></>}
  </div>;
 };
 const stale=definitionError?[]:[...Object.keys(current.customStats??{}).filter(k=>!rows.some(r=>r.family==="customStats"&&r.key===k)).map(k=>["customStats",k]),...Object.keys(current.native??{}).filter(k=>!rows.some(r=>r.family==="native"&&r.key===k)).map(k=>["native",k])];
 const selectedValue=activeRow?reading(value,polity,activeRow):undefined;
 const selectedScratch=activeRow?scratch[cellId(polity,activeRow)]:null;
 const clearPolity=()=>{if(!window.confirm(uiString("Clear polity")+"?"))return;const next={...value};delete next[polity];onChange(next);onScratchChange(old=>Object.fromEntries(Object.entries(old).filter(([id])=>JSON.parse(id)[0]!==polity)));};
 return <div className="oh-baselines oh-bl-workbench">
  <aside className="oh-bl-roster">
   <header><strong>Polities</strong><small data-no-translate>{keys.length}</small></header>
   <input aria-label="Search polities" placeholder={uiString("Search polities")} value={search} onChange={e=>setSearch(e.target.value)}/>
   <div className="oh-bl-filters">{[["all","All"],["authored","Authored"],["unset","Unset"]].map(([id,label])=><button type="button" key={id} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{uiString(label)}</button>)}</div>
   <div ref={listRef} className="oh-baseline-list">{visible.map(p=><button type="button" key={p.key} aria-pressed={p.key===polity} onClick={()=>setChoice(p.key)}><Flag key={p.url} url={p.url}/><div><span>{p.name}</span><Meter done={coverage(p.key)} total={rows.length}/></div><small data-no-translate data-authored={coverage(p.key)>0||undefined}>{coverage(p.key)}/{rows.length}{pending(p.key)?" !":""}</small></button>)}</div>
   <footer><small data-no-translate>{keys.filter(k=>coverage(k)>0).length}/{roster.length} {uiString("Polities")}</small>{flagError&&<small>No flag available</small>}</footer>
  </aside>
  <section ref={centreRef} className="oh-bl-centre">
   <header className="oh-bl-centre-head"><div className="oh-bl-heading">{mode==="polity"&&<Flag key={currentPolity?.url} url={currentPolity?.url}/>}<div><h2>{mode==="polity"?(currentPolity?.name||uiString("No polities")):activeRow?.label||uiString("Starting statistics")}</h2><small data-no-translate>{mode==="polity"?coverage(polity)+"/"+rows.length:keys.filter(k=>activeRow&&reading(value,k,activeRow)!==undefined).length+"/"+keys.length} {uiString("authored readings")}</small></div></div><div className="oh-bl-mode"><button type="button" aria-pressed={mode==="polity"} onClick={()=>{setShowPreview(false);setShowBulk(false);setMode("polity");scrollTop();}}>By polity</button><button type="button" aria-pressed={mode==="statistic"} onClick={()=>{setShowPreview(false);setShowBulk(false);setMode("statistic");scrollTop();}}>By statistic</button></div></header>
   <Meter done={mode==="polity"?coverage(polity):keys.filter(k=>activeRow&&reading(value,k,activeRow)!==undefined).length} total={mode==="polity"?rows.length:keys.length}/>
   {definitionError&&<p role="alert" className="oh-ad-error">{definitionError}</p>}
   {!definition?.custom&&<p role="status">Native readings are independent of the dashboard. Existing territorial components remain the authority for their aggregate population and GDP.</p>}
   {showBulk&&<section className="oh-bl-bulk"><h3>Bulk baselines (JSON)</h3><p>Export or paste a complete polity map. Import validates the entire map before replacing the draft.</p><div className="oh-baseline-actions"><button type="button" className="oh-ads-quiet" onClick={()=>{setBulk(JSON.stringify(value,null,2));setBulkError("");}}>Export current draft</button><button type="button" className="oh-ads-quiet" disabled={busy||!bulk.trim()} onClick={()=>{try{const next=validateStartingStatBaselines(JSON.parse(bulk),world,definition);assertScenarioBaselineDefinition({...world,startingStatBaselines:next},definition);if(window.confirm("Replace all starting statistics in this draft?")){onChange(next);onScratchChange(()=>({}));setBulkError("");}}catch(e){setBulkError(e.message);}}}>Import baselines</button></div><textarea aria-label="Bulk baselines JSON" rows={10} value={bulk} onChange={e=>setBulk(e.target.value)}/>{bulkError&&<p role="alert" className="oh-ad-error">{bulkError}</p>}</section>}
   {showPreview&&<BaselinePreview world={world} value={value} definition={definition} polity={polity}/>}
   {!showPreview&&mode==="polity"&&<>{stale.map(([family,k])=><div className="oh-bl-row" key={family+":"+k}><span>{k} (no longer available)</span><button type="button" className="oh-ads-quiet" disabled={busy} onClick={()=>clear(polity,{family,key:k})}>Remove reading</button></div>)}{roster.includes(polity)&&groups.map(g=><section className="oh-bl-group" key={g.key}><h3>{g.icon} {g.key==="__native_baselines"?uiString(g.label):g.label}</h3>{g.stats.map(row=>render(polity,row))}</section>)}</>}
   {!showPreview&&mode==="statistic"&&<><label className="oh-bl-stat-select"><span>Statistic</span><select aria-label="Statistic" value={activeRow?.id??""} onChange={e=>setMetric(e.target.value)}>{groups.map(g=><optgroup label={g.label} key={g.key}>{g.stats.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}</optgroup>)}</select></label>{activeRow&&visible.filter(p=>roster.includes(p.key)).map(p=><div key={p.key} className="oh-bl-world-row"><button type="button" className="oh-bl-reading-name" onClick={()=>setChoice(p.key)}><Flag key={p.url} url={p.url}/>{p.name}</button>{render(p.key,activeRow,false)}</div>)}</>}

  </section>
  <aside className="oh-bl-inspector">
   <header><strong>Reading details</strong></header>
   {activeRow&&<><div className="oh-bl-preview"><small>{activeRow.label}</small>{activeRow.kind==="composition"?<StatsCompositionReading stat={activeRow} value={selectedValue} appearance="stacked"/>:<strong data-no-translate>{selectedValue===undefined?uiString("Not set"):formatCustomStatValue({...activeRow,prefix:activeRow.key==="gdp"?"$":activeRow.prefix,suffix:activeRow.kind==="percentage"?"%":activeRow.suffix,compact:activeRow.key==="gdp"||activeRow.compact},selectedValue)}</strong>}<small>{selectedScratch?uiString("Invalid value"):selectedValue===undefined?uiString("Not assessed"):uiString("Authored")}</small></div>
   <dl><dt>Source</dt><dd>{activeRow.family==="native"?uiString("Built-in game system"):uiString("Custom statistic")}</dd><dt>Unit</dt><dd>{unit(activeRow)||activeRow.kind}</dd>{activeRow.minimum!==undefined&&<><dt>Minimum</dt><dd data-no-translate>{activeRow.minimum.toLocaleString()}</dd></>}{activeRow.maximum!==undefined&&<><dt>Maximum</dt><dd data-no-translate>{activeRow.maximum.toLocaleString()}</dd></>}{activeRow.description&&<><dt>Description</dt><dd>{activeRow.description}</dd></>}</dl></>}
   <div className="oh-bl-tools"><strong>Authoring tools</strong><p>Blank readings are left to normal initialization.</p><button type="button" className="oh-ads-quiet" onClick={()=>{setShowPreview(false);setShowBulk(false);setMode(mode==="polity"?"statistic":"polity");scrollTop();}}>{mode==="polity"?uiString("By statistic"):uiString("By polity")}</button><button type="button" className="oh-ads-quiet" aria-pressed={showPreview} disabled={!definition?.custom||!roster.includes(polity)} onClick={()=>{setMode("polity");setShowBulk(false);setShowPreview(v=>!v);scrollTop();}}>{uiString(showPreview?"Edit":"Preview dashboard")}</button><button type="button" className="oh-ads-quiet" aria-expanded={showBulk} onClick={()=>{setShowPreview(false);setShowBulk(v=>!v);scrollTop();}}>Bulk baselines (JSON)</button><button type="button" className="oh-ads-quiet" disabled={busy||(!count(current)&&!pending(polity))} onClick={clearPolity}>Clear polity</button>{Object.keys(scratch).length>0&&<button type="button" className="oh-ads-danger" disabled={busy} onClick={()=>{if(window.confirm(uiString("Discard changes")))onScratchChange(()=>({}));}}>Discard changes</button>}</div>
  </aside>
 </div>;
}
