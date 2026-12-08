/*! Shared non-spatial field validation for scenario starting units. */
import {findUnitType,mayFieldUnitType,UNIT_TYPES} from "./unitTypes.js";
export const startingUnitTypeValue=(unit,types)=>{
 const custom=findUnitType(types,unit?.unitType);
 return custom?"own:"+custom.id:unit?.unitType?"missing:"+unit.unitType:unit?.type||"infantry";
};
export function startingUnitTypePatch(value,types,owner){
 if(UNIT_TYPES.includes(value))return {type:value,unitType:""};
 if(!String(value).startsWith("own:"))return null;
 const type=types.find(t=>t.id===value.slice(4));
 return type&&mayFieldUnitType(type,owner)?{type:type.base,unitType:type.id}:null;
}
export function startingUnitStrength(raw){
 if(String(raw??"").trim()==="")return null;
 const n=Number(raw);
 return Number.isFinite(n)&&n>=1&&n<=100?Math.round(n):null;
}
// (deck: the naval unit an air unit of a deck-based type is put aboard; "" takes it off.)
const editableUnitFields=new Set(["name","ownerCode","type","unitType","strength","composition","note","deck"]);
export function startingUnitEdit(unit,patch,types,countries){
 if(!unit||Object.keys(patch).some(k=>!editableUnitFields.has(k)))return {error:"Only non-spatial formation fields can be edited here."};
 const next={...unit,...patch};
 if(Object.hasOwn(patch,"ownerCode")&&!countries.some(c=>c.code===next.ownerCode))return {error:"Choose an active scenario polity."};
 if(Object.hasOwn(patch,"strength")&&(!Number.isInteger(next.strength)||startingUnitStrength(next.strength)!==next.strength))return {error:"Initial strength must be a whole percentage from 1 to 100."};
 if(Object.hasOwn(patch,"type")||Object.hasOwn(patch,"unitType")||Object.hasOwn(patch,"ownerCode")){
  const custom=findUnitType(types,next.unitType);
  if(next.unitType&&(!custom||!mayFieldUnitType(custom,next.ownerCode)||custom.base!==next.type))return {error:"This owner cannot field the selected custom unit type. Choose another type first."};
  if(!UNIT_TYPES.includes(next.type))return {error:"Choose a native unit class."};
  if(custom)next.unitType=custom.id;
 }
 if(Object.hasOwn(patch,"unitType")&&!next.unitType)delete next.unitType;
 if(Object.hasOwn(patch,"deck")&&!next.deck)delete next.deck;
 return {unit:next};
}
// A one-shot navigation intent, never a world or document field.
export function deploymentMapIntent(request,units){
 if(request?.mode==="place")return {mode:"place"};
 if(["locate","move"].includes(request?.mode)&&typeof request.id==="string"&&units.some(u=>u?.id===request.id))return {mode:request.mode,id:request.id};
 return null;
}

// Only position changes in a map relocation; never recreate a formation.
export function startingUnitMovePatch(lng,lat){
 if(!Number.isFinite(lng)||!Number.isFinite(lat)||(lng===0&&lat===0))return null;
 const patch={lng:Number(lng.toFixed(5)),lat:Number(lat.toFixed(5))};
 return patch.lng===0&&patch.lat===0?null:patch;
}

// The mini-map returns exact coordinates; do not infer a province from coarse
// render geometry. The simulation owns spatial resolution.
export function startingUnitPoint(lng,lat){
 if(!Number.isFinite(lng)||!Number.isFinite(lat)||Math.abs(lng)>180||Math.abs(lat)>90)return null;
 return startingUnitMovePatch(lng,lat);
}
export function createStartingUnit(id,fields,point,types,countries){
 if(typeof id!=="string"||!id.trim())return {error:"Starting unit identities are invalid."};
 const position=startingUnitPoint(point?.lng,point?.lat);
 if(!position)return {error:"Choose a valid map position."};
 if(typeof fields?.name!=="string"||!fields.name.trim())return {error:"Give the formation a name before saving."};
 const checked=startingUnitEdit({},{
  name:fields.name.trim(),ownerCode:fields.ownerCode,type:fields.type,unitType:fields.unitType||"",
  strength:fields.strength,composition:String(fields.composition??"").trim(),note:String(fields.note??"").trim()
 },types,countries);
 if(checked.error)return checked;
 return {unit:{id,...checked.unit,...position,status:"idle",source:"scenario"}};
}
