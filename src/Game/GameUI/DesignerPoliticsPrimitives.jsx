/*! Shared presentation and operation boundary for the Politics workbenches. */
import React,{useEffect,useLayoutEffect,useMemo,useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {downloadScenarioJsonAsset} from "../../runtime/library.js";
import {buildPolityIdentityIndex} from "../../runtime/polityIdentity.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";

export function usePoliticsDomain(onDomainState,busy,dirty,active=true,operation=""){
  useLayoutEffect(()=>{
    if(active)onDomainState?.({busy:Boolean(busy),dirty:Boolean(dirty),...(operation?{operation}:{})});
  },[onDomainState,busy,dirty,active,operation]);
  useLayoutEffect(()=>()=>{if(active)onDomainState?.({busy:false,dirty:false});},[onDomainState,active]);
}

export function useDesignerScenarioFlags(details,enabled){
  const id=details?.scenario?.id,world=details?.data?.world;
  const [asset,setAsset]=useState({id:null,flags:null});
  useEffect(()=>{
    if(!id||!enabled)return;
    let live=true;
    downloadScenarioJsonAsset(id,"flags").then(flags=>{if(live)setAsset({id,flags:flags??{}});}).catch(()=>{if(live)setAsset({id,flags:{}});});
    return()=>{live=false;};
  },[id,enabled]);
  const identity=useMemo(()=>buildPolityIdentityIndex(world??{}),[world]);
  const flags=asset.id===id?asset.flags:null;
  return useMemo(()=>key=>key?resolvePolityFlag({polity:{polityKey:key,name:world?.polityOverrides?.[key]?.name??key,code:world?.polityOverrides?.[key]?.code??key},world,flags,identityIndex:identity}).imageUrl:null,[world,flags,identity]);
}
export function PoliticsFlag({url,large=false}){
  const [failedUrl,setFailedUrl]=useState(null);
  return <span className="oh-politics-flag" data-large={large||undefined}>{url&&failedUrl!==url?<img src={bundledFlagUrl(url)} alt="" loading="lazy" onError={()=>setFailedUrl(url)}/>:<span aria-hidden="true">&#9873;</span>}</span>;
}
export function PoliticsSections({sections,value,onChange,disabled,attention}){
  return <nav className="oh-politics-sections" aria-label={uiString("Workspace sections")}>{sections.map(([key,label])=><button type="button" key={key} aria-pressed={value===key} data-review-needed={attention?.includes(key)||undefined} disabled={disabled} onClick={()=>onChange(key)}>{uiString(label)}{attention?.includes(key)&&<span className="oh-pwp-review-dot" title={uiString("Needs review")}/>}</button>)}</nav>;
}
export function PoliticsMeter({label,value,max=100}){
  const n=value===null||value===undefined||String(value).trim()===""?null:Number(value);
  const valid=n!==null&&Number.isFinite(n)&&n>=0&&n<=max;
  return <div className="oh-politics-meter"><small>{uiString(label)}</small><strong data-no-translate>{valid?n:uiString("Not set")}{valid&&<small> / {max}</small>}</strong>{valid&&<span className="oh-politics-meter-track"><i style={{width:(100*n/max)+"%"}}/></span>}</div>;
}
export function PoliticsFacts({items}){
  return <dl className="oh-politics-facts">{items.map(([label,value])=><div key={label}><dt>{uiString(label)}</dt><dd data-no-translate>{value===null||value===undefined||value===""?uiString("Not set"):value}</dd></div>)}</dl>;
}
