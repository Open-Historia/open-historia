/*! Shared scenario draft adapters for Military configuration. */
import { findUnitType, normalizeUnitTypes, mayFieldUnitType, UNIT_TYPES, UNIT_TYPES_MOST, NAME_MOST } from "../../runtime/unitTypes.js";
import { newUnitType, withoutUnitType } from "./scenarioUnitTypes.js";
import { normalizeWarOutcomes, WAR_OUTCOMES_MOST } from "../../runtime/warOutcomes.js";
import { withWarOutcome } from "./scenarioWarSettings.js";

export function unitTypeUsage(world,types,id){
 return (Array.isArray(world?.units)?world.units:[]).filter(unit=>findUnitType(types,unit?.unitType)?.id===id);
}
export function removeDesignerUnitType(world,types,id){
 return unitTypeUsage(world,types,id).length?types:withoutUnitType(types,id);
}
export function duplicateDesignerUnitType(types,id){
 const source=types.find(type=>type.id===id);
 if(!source||types.length>=UNIT_TYPES_MOST)return types;
 const suffix=" (copy)",name=source.name.slice(0,NAME_MOST-suffix.length).trimEnd()+suffix;
 const created=newUnitType(types,name);
 if(!created)return types;
 const candidate={...source,id:created.id,name:created.name,owners:[...(source.owners??[])]};
 const next=[...types,candidate];
 // Retain every existing reference if the native slug/normalizer rewrites a new id.
 const normalized=normalizeUnitTypes(next);
 if(normalized.length!==next.length||types.some((type,i)=>normalized[i].id!==type.id))return types;
 return [...types,normalized.at(-1)];
}
export function unitTypeExcludedPlacements(world,types,type){
 return unitTypeUsage(world,types,type.id).filter(unit=>!mayFieldUnitType(type,unit.ownerCode));
}
export function appendDesignerWarOutcome(value,winner,loser){
 const existing=normalizeWarOutcomes(value?.outcomes);
 if(!winner||!loser||winner.toLowerCase()===loser.toLowerCase()||existing.length>=WAR_OUTCOMES_MOST)return value;
 const next=withWarOutcome(value,winner,loser);
 return (next?.outcomes?.length??0)>existing.length?next:value;
}

// The native deployment filter treats an absent or empty whitelist as unrestricted.
export function allowedDeployableClasses(value){
 return Array.isArray(value)&&value.length?UNIT_TYPES.filter(kind=>value.includes(kind)):[...UNIT_TYPES];
}
export function toggleDeployableClass(value,kind){
 if(!UNIT_TYPES.includes(kind))return value;
 const allowed=allowedDeployableClasses(value);
 if(allowed.includes(kind)&&allowed.length===1)return value;
 return UNIT_TYPES.filter(t=>t===kind?!allowed.includes(t):allowed.includes(t));
}
