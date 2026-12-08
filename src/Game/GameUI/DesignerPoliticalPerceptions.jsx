/*! Friendly authoring of the existing directional, open-ended perception record. */
import React,{useMemo,useState} from "react";
import {PoliticsFlag} from "./DesignerPoliticsPrimitives.jsx";
import {PercentControl} from "./DesignerPoliticalControls.jsx";
import {institutionAuthoringRows} from "../../runtime/institutionAuthoring.js";
import {resolveStockCountryCode} from "../../runtime/polityIdentity.js";
import {uiString} from "../../runtime/translator.js";
import {institutionLogoUrl} from "../../runtime/institutionLogos.js";
import {POLITICAL_METRIC_RECORD_MAX_KEYS} from "../../runtime/politicalActors.js";
import {POLITICAL_PERCEPTION_FAMILIES} from "../../runtime/politicalPerceptionRegistry.js";
import {parsePerceptionDraft,canAddPerception,cleanTarget,isRecord,perceptionMetric,changePerceptionMetric,removePerception,perceptionTargetMatch,existingPerceptionTarget} from "./designerPoliticalPerceptions.js";

const metricLabels={
  threat:"Threat",
  opportunity:"Opportunity",
  weakness:"Weakness",
  cohesionEstimate:"Cohesion estimate",
};
const metricDescriptions={
  threat:"Perceived danger posed by this target.",
  opportunity:"Perceived strategic opportunities.",
  weakness:"Perceived vulnerability.",
  cohesionEstimate:"Estimated internal cohesion.",
};
const examples=["Separatist movements","Domestic oligarchs","International banking sector","Religious movements","Artificial intelligence","Organised crime"];
const matches=(text,query)=>String(text??"").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
function TargetIcon({option,flagFor}){
  const [failed,setFailed]=useState(false);
  if(option?.kind==="polity")return <PoliticsFlag url={flagFor(option.key)}/>;
  if(option?.kind==="institution"&&option.logo&&!failed)return <span className="oh-pwp-target-icon"><img alt="" src={option.logo} onError={()=>setFailed(true)}/></span>;
  return <span aria-hidden="true" className="oh-pwp-target-icon">{option?.kind==="institution"?"▣":"◎"}</span>;
}
function TargetRow({name,option,flagFor,selected,onClick}){
  return <button type="button" className="oh-pwp-target-row" aria-pressed={selected} onClick={onClick}><TargetIcon key={option?.key??name} {...{option,flagFor}}/><span><strong data-no-translate>{option?.label||name}</strong>{option&&name!==option.label&&<small data-no-translate>{name}</small>}</span><span aria-hidden="true">›</span></button>;
}
export default function DesignerPoliticalPerceptions({draft,edit,world,rows,flagFor,scenarioId,selectedKey,onSection}){
  const record=useMemo(()=>parsePerceptionDraft(draft.perceptionsJson),[draft.perceptionsJson]);
  const options=useMemo(()=>[
    ...rows.filter(r=>r.polityKey!==selectedKey).map(r=>{
      const override=world?.polityOverrides?.[r.polityKey]??{};
      return {key:r.polityKey,label:r.label,kind:"polity",stockCode:resolveStockCountryCode(override.code||r.polityKey)||resolveStockCountryCode(r.label),aliases:[r.label,override.name,override.code,...(Array.isArray(override.aliases)?override.aliases:[])]};
    }),
    ...institutionAuthoringRows(world).map(i=>({key:i.id,label:i.shortName||i.name||i.id,kind:"institution",aliases:[i.name,i.shortName,...(i.aliases??[])],logo:i.logoAsset===true&&scenarioId?"/api/scenarios/"+encodeURIComponent(scenarioId)+"/institution-logo/"+encodeURIComponent(i.id):institutionLogoUrl(i)}))
  ],[world,rows,scenarioId,selectedKey]);
  const [selected,setSelected]=useState("");
  const [pending,setPending]=useState("");
  const [query,setQuery]=useState("");
  const [adding,setAdding]=useState(false);
  const [kind,setKind]=useState("polity");
  const [targetQuery,setTargetQuery]=useState("");
  const [custom,setCustom]=useState("");
  const [message,setMessage]=useState("");
  if(!record)return <div className="oh-pwp-card"><p role="alert">Perceptions JSON must be a valid object.</p><button type="button" onClick={()=>onSection("advanced")}>Advanced details</button></div>;
  const keys=Object.keys(record);
  const active=selected&&(keys.includes(selected)||selected===pending)?selected:keys[0]??"";
  const activeRecord=Object.hasOwn(record,active)?record[active]:{};
  const selectedOption=perceptionTargetMatch(active,options);
  const roster=[...keys,...(pending&&!keys.includes(pending)?[pending]:[])];
  const choose=(raw,option)=>{
    const target=cleanTarget(raw);
    const existing=option?existingPerceptionTarget(record,option,options):keys.find(k=>cleanTarget(k).toLocaleLowerCase()===target.toLocaleLowerCase());
    if(existing){setSelected(existing);setPending("");setAdding(false);setMessage("");return;}
    if(!canAddPerception(record,target)){setMessage("Target already exists or the record limit has been reached.");return;}
    setPending(target);setSelected(target);setAdding(false);setQuery("");setMessage("");
  };
  const write=next=>edit("perceptionsJson",JSON.stringify(next,null,2));
  const update=(metric,raw)=>{
    const next=changePerceptionMetric(record,active,metric,raw);
    if(!next){setMessage("Use a value from 0 to 100, or edit the raw record in Advanced details.");return;}
    setMessage("");
    setPending(Object.hasOwn(next,active)?"":active);
    if(JSON.stringify(record)!==JSON.stringify(next))write(next);
  };
  const remove=()=>{
    if(Object.hasOwn(record,active)){
      if(!window.confirm("Remove perception?"))return;
      write(removePerception(record,active));
    }
    setPending("");setSelected("");setMessage("");
  };
  return <div className="oh-pwp-stack" data-political-perceptions="true">
    <div className="oh-pwp-heading"><div><h2>Political perceptions</h2><p>Subjective beliefs, not diplomatic relationships.</p></div><button type="button" onClick={()=>{setAdding(v=>!v);setMessage("");setTargetQuery("");}}>{adding?"Cancel":"+ Add perception"}</button></div>
    {adding&&<section className="oh-pwp-card oh-pwp-target-add"><header><h3>Add perception target</h3><small>{keys.length} / {POLITICAL_METRIC_RECORD_MAX_KEYS}</small></header>
      <div className="oh-pwp-choice-strip">{[["polity","Polity"],["institution","Institution"],["custom","Custom target"]].map(([key,label])=><button type="button" aria-pressed={kind===key} key={key} onClick={()=>{setKind(key);setTargetQuery("");setMessage("");}}>{label}</button>)}</div>
      {kind==="custom"?<><p>Define a perception of something not represented by an existing polity or institution.</p><div className="oh-pwp-custom-target"><input aria-label="Custom target" placeholder="Enter target name..." value={custom} onChange={e=>setCustom(e.target.value)}/><button type="button" disabled={!canAddPerception(record,custom)} onClick={()=>choose(custom)}>Add</button></div><small>Examples</small><div className="oh-pwp-example-chips">{examples.map(example=><button type="button" key={example} data-no-translate="" onClick={()=>setCustom(uiString(example))}>{uiString(example)}</button>)}</div><p>Custom targets do not create new scenario entities.</p></>:<>
        <input aria-label="Search targets" placeholder="Search..." value={targetQuery} onChange={e=>setTargetQuery(e.target.value)}/>
        <div className="oh-pwp-target-options">{options.filter(o=>o.kind===kind&&[o.label,o.key,...o.aliases].some(v=>matches(v,targetQuery))).map(o=><TargetRow key={o.kind+":"+o.key} name={o.key} option={o} flagFor={flagFor} selected={Boolean(existingPerceptionTarget(record,o,options))} onClick={()=>choose(o.key,o)}/>)}</div>
      </>}
      <p>Choose a target, then enter at least one value.</p>
    </section>}
    <div className="oh-pwp-perception-grid"><section className="oh-pwp-card"><header><h3>Perception targets</h3><small>{keys.length} / {POLITICAL_METRIC_RECORD_MAX_KEYS}</small></header><input aria-label="Search perceptions" placeholder="Search..." value={query} onChange={e=>setQuery(e.target.value)}/><div className="oh-pwp-target-roster">{roster.filter(k=>matches(k,query)||matches(perceptionTargetMatch(k,options)?.label,query)).map(k=><TargetRow key={k} name={k} option={perceptionTargetMatch(k,options)} flagFor={flagFor} selected={active===k} onClick={()=>{setSelected(k);setMessage("");}}/>)}</div>{!roster.length&&<p>No perception targets.</p>}</section>
      <section className="oh-pwp-card oh-pwp-perception-detail">{active?<><header><div className="oh-pwp-perception-title"><TargetIcon key={active} option={selectedOption} flagFor={flagFor}/><div><h3 data-no-translate>{selectedOption?.label||active}</h3>{selectedOption?.label!==active&&<small data-no-translate>{active}</small>}</div></div><button type="button" className="oh-pwp-danger" onClick={remove}>Remove perception</button></header>
        {!Object.hasOwn(record,active)&&<p>Choose a target, then enter at least one value.</p>}
        {isRecord(activeRecord)?<>{POLITICAL_PERCEPTION_FAMILIES.map(f=>{
          const metric=perceptionMetric(activeRecord,f.key);
          return metric?.editable?<PercentControl key={f.key} label={metricLabels[f.key]} description={metricDescriptions[f.key]} value={metric.value} onChange={v=>update(f.key,v)}/>:<div className="oh-pwp-score" key={f.key}><strong>{metricLabels[f.key]}</strong><p>Legacy data retained. Edit in Advanced details.</p></div>;
        })}{Object.keys(activeRecord).some(k=>!POLITICAL_PERCEPTION_FAMILIES.some(f=>perceptionMetric(activeRecord,f.key)?.keys.includes(k)))&&<p>Additional data is retained in Advanced details.</p>}</>:<p>Legacy data retained. Edit in Advanced details.</p>}</>:<p>Select a perception target.</p>}
      </section>
    </div>{message&&<p role="alert">{message}</p>}
  </div>;
}
