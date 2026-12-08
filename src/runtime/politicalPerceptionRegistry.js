/*! Recognized perception metric families. The disposition engine and authoring UI share these keys. */
const family=(key,aliases)=>Object.freeze({key,aliases:Object.freeze(aliases)});
export const POLITICAL_PERCEPTION_FAMILIES=Object.freeze([
  family("threat",["threat","threatEstimate","hostility","hostilityEstimate"]),
  family("opportunity",["opportunity","opportunityEstimate"]),
  family("weakness",["weakness","vulnerability"]),
  family("cohesionEstimate",["cohesionEstimate","cohesion"]),
]);
export const POLITICAL_PERCEPTION_BY_KEY=Object.freeze(Object.fromEntries(POLITICAL_PERCEPTION_FAMILIES.map(f=>[f.key,f])));
export const politicalPerceptionMetricKey=value=>String(value??"").trim().toLocaleLowerCase().replace(/[^a-z0-9]+/g,"");
