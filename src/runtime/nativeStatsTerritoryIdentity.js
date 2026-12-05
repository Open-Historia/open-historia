/*! Shared native map identity for Statistics assessment and exact territorial settlement. */
import { toCountryName } from "./ownerNames.js";
import { sha256HexPure } from "./sha256.js";

const clean=value=>String(value??"").trim();
export const statsSeedOwner=(region,fallback="")=>Object.hasOwn(region??{},"bakedOwner")
  ?clean(region.bakedOwner):fallback;
export const nativeStatsRegionIdentity=region=>{
  const id=clean(region?.id),name=clean(region?.name)||id;
  if(!id||!name)return null;
  const countryCode=clean(region.countryCode);
  const mappedCountryCode=countryCode?clean(toCountryName(countryCode)):"";
  const resolvedCodeGeography=mappedCountryCode&&mappedCountryCode.toLowerCase()!==countryCode.toLowerCase()?mappedCountryCode:"";
  const country=clean(region.country);
  return {id,name,countryCode,baseGeography:country||resolvedCodeGeography||name||id,
    baseOwner:statsSeedOwner(region,country||resolvedCodeGeography||mappedCountryCode||"")};
};

// V1 read compatibility: the released hash depended on caller row ordering.
// Never use this for a new canonical proof.
const legacyFingerprint=(rows,{mode="legal",rendered=true}={})=>{
  const source=[`mode=${mode}`,`geographySource=${rendered?"rendered":"fallback"}`,
    ...rows.map(row=>[row.geography??row.baseGeography,row.total,row.regions.map(region=>region.id).sort().join(",")].join("|"))].join("\n");
  let hash=2166136261;
  for(let i=0;i<source.length;i++){hash^=source.charCodeAt(i);hash=Math.imul(hash,16777619);}
  return `territory-${(hash>>>0).toString(36)}`;
};

// V2 hashes an order-independent exact scope, not the presentation order.
// JSON framing also removes the old delimiter ambiguity. Mode and source
// provenance remain part of the proof.
export const nativeStatsTerritorialFingerprint=(rows,{mode="legal",rendered=true}={})=>{
  const scope=rows.map(row=>JSON.stringify([row.geography??row.baseGeography,row.total,
    row.regions.map(region=>region.id).sort()])).sort();
  return "territory-v2-"+sha256HexPure(JSON.stringify([mode,Boolean(rendered),scope]));
};

// Old saves did not record their collation. Reproduce the old exact hash
// with bounded common CLDR tailorings (including UI and host OS languages).
// This is read compatibility, not a bypass: every candidate hashes the same
// exact rows, counts and region IDs. Unknown legacy orderings stay held.
const legacyLocales=["en","lv","lt","et","de","fr","es","sv","da","nb","fi","is",
  "pl","cs","sk","sl","hr","sr","hu","ro","tr","az","el","ru","uk","bg",
  "he","ar","fa","hi","bn","th","vi","zh","ja","ko","id","nl","pt","it","ur"];
let legacyCollators;
const legacyOrderings=()=>legacyCollators??=Intl.Collator.supportedLocalesOf(legacyLocales)
  .map(locale=>new Intl.Collator(locale));
export const nativeStatsTerritorialFingerprintMatches=(rows,saved,options)=>{
  if(typeof saved!=="string")return false;
  if(saved.startsWith("territory-v2-"))return nativeStatsTerritorialFingerprint(rows,options)===saved;
  if(!/^territory-[0-9a-z]+$/.test(saved))return false;
  if(legacyFingerprint(rows,options)===saved)return true;
  const name=row=>row.geography??row.baseGeography;
  for(const collator of legacyOrderings()){
    const ordered=[...rows].sort((a,b)=>b.regions.length-a.regions.length||collator.compare(name(a),name(b)));
    if(legacyFingerprint(ordered,options)===saved)return true;
  }
  return false;
};

// An unchanged scope may retain its existing hash so old assessment and
// state-fingerprint comparisons keep their meaning. New scopes write V2.
export const nativeStatsTerritorialFingerprintForRead=(rows,previous,options)=>
  nativeStatsTerritorialFingerprintMatches(rows,previous,options)?previous:nativeStatsTerritorialFingerprint(rows,options);
