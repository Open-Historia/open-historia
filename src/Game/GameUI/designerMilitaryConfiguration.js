/*! Shared scenario draft adapters for Military configuration. */
import { findUnitType, normalizeUnitTypes, mayFieldUnitType, UNIT_TYPES, UNIT_TYPES_MOST, NAME_MOST } from "../../runtime/unitTypes.js";
import { newUnitType, withoutUnitType } from "./scenarioUnitTypes.js";
import { normalizeWarOutcomes, WAR_OUTCOMES_MOST } from "../../runtime/warOutcomes.js";
import { withWarOutcome } from "./scenarioWarSettings.js";
import { armsOf, withArmsCarried } from "../../runtime/unitTypeSets.js";
import { normalizeWarSettings } from "../../runtime/warSettings.js";
import { eraOf } from "../../runtime/unitMotion.js";

// What is placed of a type: the scenario's starting forces (runtime/startingForces.js: each row's owner as `ownerCode`),
// and the units of an old list not yet moved into them.
const placedOf=world=>{
 const forces=world?.startingForces&&typeof world.startingForces==="object"?world.startingForces:{};
 const rows=["formations","fleets","wings"].flatMap(field=>Array.isArray(forces[field])?forces[field]:[]).map(row=>({...row,ownerCode:row?.owner}));
 return [...(Array.isArray(world?.units)?world.units:[]),...rows];
};
export function unitTypeUsage(world,types,id){
 return placedOf(world).filter(unit=>findUnitType(types,unit?.unitType)?.id===id);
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

// The scenario's deployable classes (world.allowedUnitTypes). An absent or empty list is unrestricted. Players place
// air wings and nothing else (armies and fleets are the forces engine's: Game/Map/unitsController.js
// effectiveAllowedUnitTypes, multiplayer/host/forces.js), so the one thing the list still says is whether "air" is in
// it: the designer's "Players may place air wings" switch. The other classes it names are kept as they were saved.
export function allowedDeployableClasses(value){
 return Array.isArray(value)&&value.length?UNIT_TYPES.filter(kind=>value.includes(kind)):[...UNIT_TYPES];
}
export const playersPlaceAirWings=value=>allowedDeployableClasses(value).includes("air");
// The list with air wings allowed or not. Never an empty list for "not": an empty list is unrestricted.
export function withAirWingsPlaced(value,on){
 const allowed=allowedDeployableClasses(value);
 if(on)return allowed.includes("air")?value:UNIT_TYPES.filter(kind=>kind==="air"||allowed.includes(kind));
 if(!allowed.includes("air"))return value;
 const rest=allowed.filter(kind=>kind!=="air");
 return rest.length?rest:UNIT_TYPES.filter(kind=>kind!=="air");
}

// A scenario with no sea or air unit types that has never said where they come from (runtime/unitTypeSets.js armsOf)
// fights its war at sea and in the air with the set carried over for its era. What writing that set into it gives: its
// unit types, the mark and the shipping, with the era it is for; null where the scenario has its own or said it has none.
//   types        the form's unit types;  warSettings  the form's war settings;  gameDate  the form's start date
export function carriedArmsOf(types,warSettings,gameDate){
 const date=String(gameDate??""),era=eraOf(date,normalizeWarSettings(warSettings)?.era??null);
 const world={unitTypes:Array.isArray(types)?types:[],warSettings:warSettings??{}};
 if(!armsOf(world,{era,date}).carried)return null;
 const written=withArmsCarried(world,{era,date});
 return {era,unitTypes:written.unitTypes,arms:written.warSettings.arms,shipping:written.warSettings.shipping};
}
