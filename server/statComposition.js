/*! Open Historia - scenario-authored atomic national compositions. */
export const MAX_COMPOSITION_CATEGORIES=64;
export const MAX_SHEET_COMPOSITION_CATEGORIES=192;
export const COMPOSITION_TOTAL=10000;
const keyPattern=/^[A-Za-z][A-Za-z0-9]{0,23}$/;
const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
export const isTaggedComposition=value=>object(value)&&(Object.hasOwn(value,"kind")||Object.hasOwn(value,"shares"));
const exact=(v,keys)=>object(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const fail=message=>{throw new Error("Statistics composition: "+message);};
// Dynamic categories use the normalized human label as a deterministic shared
// identity. The label is retained in each snapshot, so historical readings do
// not depend on a mutable presentation registry. No fuzzy alias merging.
const cleanLabel=value=>String(value).normalize("NFKC").trim().replace(/\s+/gu," ");
export const compositionCategoryIdentity=label=>cleanLabel(label).toLowerCase();
const reservedLabels=new Set([...Object.getOwnPropertyNames(Object.prototype),"prototype"].map(name=>name.toLowerCase()));
const validLabel=label=>typeof label==="string"&&label.length<=60&&cleanLabel(label).length<=60&&label.trim()&&
  /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .,'\u2019()&/\-]*$/u.test(cleanLabel(label))&&
  !reservedLabels.has(compositionCategoryIdentity(label));
const dynamicColors=["#60a5fa","#f97316","#34d399","#e879f9","#facc15","#22d3ee","#fb7185","#a78bfa","#84cc16","#f472b6","#38bdf8","#d97706","#14b8a6","#c084fc","#a3e635","#f43f5e"];
const dynamicColor=label=>{
  const id=compositionCategoryIdentity(label);
  if(id==="other")return "#94a3b8";
  let hash=2166136261;for(const ch of id)hash=Math.imul(hash^ch.codePointAt(0),16777619);
  return dynamicColors[(hash>>>0)%dynamicColors.length];
};
export const compositionCategoryBudget=config=>config.mode==="dynamic"?config.maxCategories:config.categories.length;
export const compositionContractDescription=config=>(config.mode==="dynamic"?
  "Dynamic composition {kind: composition, mode: dynamic, shares: {category name: integer basis points}}. At most "+config.maxCategories+" categories TOTAL, including mandatory Other (may be zero). Assess the largest "+(config.maxCategories-1)+" relevant mutually exclusive named groups for THIS polity; group all smaller groups into Other. Use consistent canonical names from previous readings, no spelling variants or overlapping groups. All shares sum exactly 10000.":
  "Fixed composition {kind: composition, shares: {"+config.categories.map(c=>c.key+": "+c.label).join(", ")+"}}; integer basis points sum exactly 10000; all keys required, including zero.")+compositionDenominatorDescription(config)+(compositionHasDenominator(config)?" Assess shares of that same total, period and scope; do not return category amounts or a second total.":"");
// Only additive public native totals are eligible, not rates, per-capita
// readings, indices or private Treasury balances.
export const COMPOSITION_NATIVE_TOTALS=Object.freeze(["totalPopulation","gdp"]);
function normalizeCompositionTotal(value){
  const {totalMetric,totalStatKey}=value;
  if(totalMetric!==undefined&&(!COMPOSITION_NATIVE_TOTALS.includes(totalMetric)||totalStatKey!==undefined))fail("invalid or ambiguous denominator.");
  if(totalStatKey!==undefined&&(typeof totalStatKey!=="string"||!/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(totalStatKey)))fail("invalid denominator statistic key.");
  return {...(totalMetric!==undefined?{totalMetric}:{}),...(totalStatKey!==undefined?{totalStatKey}:{})};
}
export const compositionDenominatorDescription=config=>config.totalMetric?
  " Shares partition native "+config.totalMetric+(config.totalMetric==="gdp"?" (annual output, 2026 USD)":" (people)")+".":config.totalStatKey?
  " Shares partition the independent custom statistic "+config.totalStatKey+" in its authored units.":"";
export const compositionHasDenominator=config=>Boolean(config?.totalMetric||config?.totalStatKey);
export function normalizeCompositionDefinition(value){
  if(value?.mode==="dynamic"){
    if(!object(value)||Object.keys(value).some(k=>!["mode","maxCategories","totalMetric","totalStatKey"].includes(k))||
      !Number.isInteger(value.maxCategories)||value.maxCategories<2||value.maxCategories>MAX_COMPOSITION_CATEGORIES)fail("dynamic category limit must be an integer from 2 to 64, including Other.");
    return {mode:"dynamic",maxCategories:value.maxCategories,...normalizeCompositionTotal(value)};
  }
  if(!object(value)||Object.keys(value).some(k=>!["categories","totalMetric","totalStatKey"].includes(k))||
    !Array.isArray(value.categories)||value.categories.length<2||value.categories.length>MAX_COMPOSITION_CATEGORIES)fail("define 2 to 64 categories.");
  const seen=new Set();
  const categories=value.categories.map(category=>{
    if(!exact(category,["key","label","color"])||typeof category.key!=="string"||!keyPattern.test(category.key)||seen.has(category.key.toLowerCase())||
      typeof category.label!=="string"||!category.label.trim()||category.label.length>60||typeof category.color!=="string"||!/^#[0-9a-f]{6}$/i.test(category.color))fail("invalid or duplicate category.");
    seen.add(category.key.toLowerCase());
    return {key:category.key,label:category.label.trim(),color:category.color.toLowerCase()};
  });
  return {categories,...normalizeCompositionTotal(value)};
}
// Persisted reading shape is checked independently of mutable scenario metadata.
// Assessments additionally check the exact authored category set.
export function readCompositionValue(value,definition){
  if(value?.mode==="dynamic"){
    if(!exact(value,["kind","mode","shares"])||value.kind!=="composition"||!object(value.shares))return null;
    if(definition&&definition.mode!=="dynamic")return null;
    const entries=Object.entries(value.shares);
    if(entries.length<2||entries.length>(definition?.maxCategories??MAX_COMPOSITION_CATEGORIES))return null;
    const seen=new Set(), rows=[];
    let sum=0;
    for(const [raw,bps] of entries){
      if(!validLabel(raw)||!Number.isInteger(bps)||bps<0||bps>COMPOSITION_TOTAL)return null;
      const id=compositionCategoryIdentity(raw);
      if(seen.has(id)||(id!=="other"&&bps===0))return null;
      seen.add(id);sum+=bps;rows.push([id==="other"?"Other":cleanLabel(raw),bps]);
    }
    if(!seen.has("other")||sum!==COMPOSITION_TOTAL)return null;
    rows.sort((a,b)=>compositionCategoryIdentity(a[0])<compositionCategoryIdentity(b[0])?-1:1);
    return {kind:"composition",mode:"dynamic",shares:Object.fromEntries(rows)};
  }
  if(definition?.mode==="dynamic")return null;
  if(!exact(value,["kind","shares"])||value.kind!=="composition"||!object(value.shares))return null;
  const keys=Object.keys(value.shares).sort();
  if(keys.length<2||keys.length>MAX_COMPOSITION_CATEGORIES||new Set(keys.map(k=>k.toLowerCase())).size!==keys.length||
    keys.some(k=>!keyPattern.test(k)||!Number.isInteger(value.shares[k])||value.shares[k]<0||value.shares[k]>COMPOSITION_TOTAL)||
    keys.reduce((sum,k)=>sum+value.shares[k],0)!==COMPOSITION_TOTAL)return null;
  if(definition&&(!Array.isArray(definition.categories)||definition.categories.length!==keys.length||
    definition.categories.some(c=>!Object.hasOwn(value.shares,c.key))))return null;
  return {kind:"composition",shares:Object.fromEntries(keys.map(k=>[k,value.shares[k]]))};
}
export const sameCustomStatValue=(a,b)=>{
  if(a===b)return true;
  const left=readCompositionValue(a),right=readCompositionValue(b);
  if(!left||!right||left.mode!==right.mode)return false;
  if(left.mode==="dynamic"){
    const comparable=reading=>Object.entries(reading.shares).map(([label,bps])=>[compositionCategoryIdentity(label),bps]);
    return JSON.stringify(comparable(left))===JSON.stringify(comparable(right));
  }
  return JSON.stringify(left)===JSON.stringify(right);
};
export function assertCompositionPatch(previous,patch){
  if(!object(patch))return;
  for(const [key,raw] of Object.entries(patch)){
    const old=previous?.[key],before=readCompositionValue(old);
    const tagged=isTaggedComposition(raw);
    if(!before&&!tagged)continue;
    const next=readCompositionValue(raw);
    if(!next||!/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(key))fail("invalid complete reading for "+key+".");
    if(Object.hasOwn(previous??{},key)&&(!before||before.mode!==next.mode||
      (before.mode!=="dynamic"&&JSON.stringify(Object.keys(before.shares))!==JSON.stringify(Object.keys(next.shares)))))fail("recorded category/type changes require explicit review for "+key+".");
  }
  const merged={...previous,...patch}, values=Object.values(merged);
  if(values.some(isTaggedComposition)&&(values.reduce((sum,v)=>sum+(readCompositionValue(v)?Object.keys(v.shares).length:0),0)>MAX_SHEET_COMPOSITION_CATEGORIES||values.length>60))fail("country reading capacity exceeded.");
}
export function illustrativeComposition(definition){
  if(definition.mode==="dynamic"){
    const count=Math.min(5,definition.maxCategories);
    const shares=Object.fromEntries(Array.from({length:count-1},(_,i)=>["Category "+(i+1),Math.floor(COMPOSITION_TOTAL/count)]));
    shares.Other=COMPOSITION_TOTAL-Object.values(shares).reduce((sum,n)=>sum+n,0);
    return readCompositionValue({kind:"composition",mode:"dynamic",shares},definition);
  }
  const categories=definition.categories;
  const base=Math.floor(COMPOSITION_TOTAL/categories.length),remainder=COMPOSITION_TOTAL-base*categories.length;
  return readCompositionValue({kind:"composition",shares:Object.fromEntries(categories.map((c,i)=>[c.key,base+(i<remainder?1:0)]))},definition);
}
// Exact integer apportionment; no independent copy of native population.
function apportionComposition(reading,amount){
  const denominator=BigInt(COMPOSITION_TOTAL);
  const rows=Object.entries(reading.shares).map(([key,bps])=>{
    const product=amount*BigInt(bps);
    return {key,count:product/denominator,remainder:product%denominator};
  });
  let left=amount-rows.reduce((sum,r)=>sum+r.count,0n);
  rows.sort((a,b)=>a.remainder===b.remainder?((reading.mode==="dynamic"?compositionCategoryIdentity(a.key):a.key)<(reading.mode==="dynamic"?compositionCategoryIdentity(b.key):b.key)?-1:1):a.remainder>b.remainder?-1:1);
  for(const row of rows)if(left>0){row.count++;left--;}
  return Object.fromEntries(rows.map(row=>[row.key,row.count]));
}
export function compositionCounts(value,total){
  const reading=readCompositionValue(value);
  if(!reading||!Number.isSafeInteger(total)||total<0)return null;
  return Object.fromEntries(Object.entries(apportionComposition(reading,BigInt(total))).map(([key,n])=>[key,Number(n)]));
}
// Quantize only the derived presentation, never the accepted denominator.
// Decimal arithmetic uses the number's canonical decimal representation;
// largest-remainder allocation reconciles the rounded displayed total.
export function compositionAmounts(value,total,decimals=0){
  const reading=readCompositionValue(value);
  if(!reading||typeof total!=="number"||!Number.isFinite(total)||total<0)return null;
  const digits=Math.max(0,Math.min(4,Math.trunc(decimals)||0));
  const [mantissa,exponent="0"]=String(total).split("e");
  const [whole,fraction=""]=mantissa.split(".");
  const magnitude=BigInt(whole+fraction);
  const shift=Number(exponent)-fraction.length+digits;
  let scaled;
  if(shift>=0)scaled=magnitude*10n**BigInt(shift);
  else {const divisor=10n**BigInt(-shift);scaled=(magnitude+divisor/2n)/divisor;}
  const factor=10**digits;
  const scale=BigInt(factor);
  return Object.fromEntries(Object.entries(apportionComposition(reading,scaled)).map(([key,n])=>[key,Number(n/scale)+Number(n%scale)/factor]));
}
export function compositionCategories(value,definition){
  const reading=readCompositionValue(value);
  if(!reading)return [];
  if(reading.mode==="dynamic")return Object.keys(reading.shares).sort((a,b)=>a==="Other"?1:b==="Other"?-1:reading.shares[b]-reading.shares[a]||(compositionCategoryIdentity(a)<compositionCategoryIdentity(b)?-1:1))
    .map(label=>({key:label,label,color:dynamicColor(label),identity:compositionCategoryIdentity(label)}));
  return definition?.categories&&readCompositionValue(reading,definition)?definition.categories:Object.keys(reading.shares).map(key=>({key,label:key,color:"#94a3b8"}));
}
// Read-only campaign registry derived from accepted per-polity readings.
export function compositionCategoryRegistry(countryStats,rows){
  const configs=rows.filter(row=>row.kind==="composition"&&row.composition.mode==="dynamic");
  if(!configs.length)return {};
  const perMetric=new Map(configs.map(row=>[row.key,new Map()]));
  for(const sheet of Object.values(countryStats??{})){
    for(const row of configs){
      const reading=readCompositionValue(sheet?.customStats?.[row.key]);
      if(reading?.mode!=="dynamic")continue;
      const labels=perMetric.get(row.key);
      for(const label of Object.keys(reading.shares)){
        const id=compositionCategoryIdentity(label);
        if(id==="other")continue;
        const existing=labels.get(id);
        if(existing){existing.count++;if(label<existing.label)existing.label=label;}
        else labels.set(id,{label,count:1,id});
      }
    }
  }
  let remaining=MAX_SHEET_COMPOSITION_CATEGORIES;
  return Object.fromEntries(configs.map(row=>{
    const labels=[...perMetric.get(row.key).values()].sort((a,b)=>b.count-a.count||(a.id<b.id?-1:1)).slice(0,Math.min(24,row.composition.maxCategories*2,remaining)).map(entry=>entry.label);
    remaining-=labels.length;return [row.key,labels];
  }));
}
export function describeComposition(value,definition){
  const reading=readCompositionValue(value);
  if(!reading)return "";
  const categories=compositionCategories(reading,definition);
  return categories.map(c=>c.label+" "+(reading.shares[c.key]/100)+"%").join(", ");
}
export function compositionValueSchema(definition){
  const config=normalizeCompositionDefinition(definition);
  if(config.mode==="dynamic")return {type:"object",description:compositionContractDescription(config),
    properties:{kind:{type:"string",enum:["composition"]},mode:{type:"string",enum:["dynamic"]},shares:{type:"object",properties:{Other:{type:"integer",minimum:0,maximum:COMPOSITION_TOTAL}},required:["Other"],minProperties:2,maxProperties:config.maxCategories,additionalProperties:{type:"integer",minimum:1,maximum:COMPOSITION_TOTAL}}},
    required:["kind","mode","shares"],additionalProperties:false};
  const keys=config.categories.map(c=>c.key);
  return {type:"object",description:compositionContractDescription(config),
    properties:{kind:{type:"string",enum:["composition"]},shares:{type:"object",properties:Object.fromEntries(config.categories.map(c=>[c.key,{type:"integer",minimum:0,maximum:COMPOSITION_TOTAL,description:c.label}])),required:keys,additionalProperties:false}},
    required:["kind","shares"],additionalProperties:false};
}
