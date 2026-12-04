/*! Shared native map identity for Statistics assessment and exact territorial settlement. */
import { toCountryName } from "./ownerNames.js";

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

// Preserve the existing fingerprint algorithm and row ordering exactly.
export const nativeStatsTerritorialFingerprint=(rows,{mode="legal",rendered=true}={})=>{
  const source=[`mode=${mode}`,`geographySource=${rendered?"rendered":"fallback"}`,
    ...rows.map(row=>[row.geography??row.baseGeography,row.total,row.regions.map(region=>region.id).sort().join(",")].join("|"))].join("\n");
  let hash=2166136261;
  for(let i=0;i<source.length;i++){hash^=source.charCodeAt(i);hash=Math.imul(hash,16777619);}
  return `territory-${(hash>>>0).toString(36)}`;
};
