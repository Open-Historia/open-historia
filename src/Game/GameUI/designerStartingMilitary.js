/*! Native starting military records: scoped authoring, no independent map state. */
import {formDiffers} from "../../runtime/editorForm.js";
import {collectScenarioPoliticalPolities} from "../../runtime/scenarioPolities.js";
import {normalizeScenarioFronts,MAX_SCENARIO_FRONTS,SCENARIO_STANCES} from "../../runtime/fronts/scenarioFronts.js";
import {MAX_SIDE_MEMBERS,MAX_TROOPS_PER_SIDE,MAX_COMMANDS,BATTLEFIELD_NAME_MAX,GENERAL_NAME_MAX} from "../../runtime/fronts/constants.js";
import {DEPLOY_FORMS} from "../../runtime/fronts/swarms.js";
import {normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {startingUnitEdit,startingUnitPoint,createStartingUnit} from "../../runtime/startingUnitAuthoring.js";
export {startingUnitTypeValue,startingUnitTypePatch,startingUnitEdit} from "../../runtime/startingUnitAuthoring.js";

export const militaryList=(world,key)=>Array.isArray(world?.[key])?world[key]:[];
export const startingFrontsDraft=rows=>normalizeScenarioFronts(rows,{draft:true});
export const deploymentDraft=rows=>({rows,placements:[]});
export const planDeploymentDraftSave=(world,baseline,draft)=>planDeploymentSave(world,baseline,draft.rows,draft.placements);
const fold=value=>String(value??"").trim().toLowerCase();
export function startingMilitaryCountries(world,territoryOnly=false){
 return collectScenarioPoliticalPolities(world).filter(p=>p.active!==false&&(!territoryOnly||p.hasTerritory)).map(p=>({code:p.polityKey,name:String(world?.polityOverrides?.[p.polityKey]?.name||p.polityKey)})).sort((a,b)=>a.name.localeCompare(b.name));
}
export function frontDraftIssue(rows,world){
 if(rows.length>MAX_SCENARIO_FRONTS)return "The starting front limit has been reached.";
 const countries=new Set(startingMilitaryCountries(world,true).map(p=>fold(p.code)));
 for(const front of rows){
  if(!front||!Array.isArray(front.sides)||front.sides.length!==2||front.sides.some(side=>!Array.isArray(side)||!side.length))return "Each front needs a polity on both sides.";
  const members=front.sides.flat().map(fold);
  if(new Set(members).size!==members.length)return "A polity cannot appear on both sides or be repeated.";
  if(members.some(p=>!countries.has(p)))return "Every front participant must be active and hold territory on the scenario map.";
  if(front.sides.some(side=>side.length>(front.war?MAX_SIDE_MEMBERS:1)))return "A fortified border must have exactly one polity on each side.";
  if(typeof front.name!=="string"||front.name.length>BATTLEFIELD_NAME_MAX)return "The front name is too long.";
  if(!Array.isArray(front.troops)||front.troops.length!==2||front.troops.some(n=>!Number.isInteger(n)||n<0||n>MAX_TROOPS_PER_SIDE))return "Review the initial formation counts.";
  if(!Array.isArray(front.stance)||front.stance.length!==2||front.stance.some(s=>!SCENARIO_STANCES.includes(s)||!front.war&&s==="advance"))return "Review the starting orders for each side.";
  if(front.forms&&(!Array.isArray(front.forms)||front.forms.length!==2||front.forms.some(f=>f!==""&&!DEPLOY_FORMS.includes(f))))return "Review the deployment form for each side.";
  if(!Array.isArray(front.generals)||front.generals.length!==2||front.generals.some(g=>!Array.isArray(g)||g.length>MAX_COMMANDS||g.some(n=>typeof n!=="string"||n.length>GENERAL_NAME_MAX)))return "Review the commander names.";
 }
 return "";
}
export function peaceTransition(front,acceptOrderChange=false){
 if(front.sides.some(side=>side.length>1))return {error:"Remove extra allies before changing this war to a fortified border."};
 if(front.stance.includes("advance")&&!acceptOrderChange)return {confirmation:true};
 return {front:{...front,war:false,stance:front.stance.map(s=>s==="advance"?"hold":s)}};
}
export function planStartingFrontSave(world,baseline,draft){
 if(formDiffers(militaryList(world,"scenarioFronts"),baseline))return {error:"Starting fronts changed outside this editor. Discard and reopen before saving."};
 if(world?.scenarioFronts!=null&&!Array.isArray(world.scenarioFronts)||startingFrontsDraft(baseline).length!==baseline.length)return {error:"Existing starting front data contains unsupported records. No records were replaced."};
 const error=frontDraftIssue(draft,world);
 if(error)return {error};
 const fronts=normalizeScenarioFronts(draft);
 if(fronts.length!==draft.length)return {error:"An incomplete front cannot be saved."};
 return {worldPatch:{scenarioFronts:fronts}};
}
export function applyDeploymentPlacement(draft,request,world){
 const {rows,placements}=draft;
 const {mode,id,point,fields}=request;
 const position=startingUnitPoint(point?.lng,point?.lat);
 if(!position)return {error:"Choose a valid map position."};
 const existing=rows.find(u=>u.id===id),prior=placements.find(op=>op.id===id);
 let unit,kind;
 if(mode==="place"){
  if(existing)return {error:"Starting unit identities are invalid."};
  const made=createStartingUnit(id,fields,position,normalizeUnitTypes(world.unitTypes),startingMilitaryCountries(world));
  if(made.error)return made;
  unit=made.unit;kind="create";
 }else if(mode==="move"&&existing){
  if(existing.lng===position.lng&&existing.lat===position.lat)return {draft,id};
  unit={...existing,...position};
  if(Object.hasOwn(unit,"regionId"))unit.regionId="";
  kind=prior?.kind==="create"?"create":"move";
 }else return {error:"The selected starting unit is no longer available."};
 return {id,draft:{rows:existing?rows.map(u=>u.id===id?unit:u):[...rows,unit],placements:[...placements.filter(op=>op.id!==id),{id,kind,point:position}]}};
}
export function planDeploymentSave(world,baseline,draft,placements=[]){
 const current=militaryList(world,"units");
 if(formDiffers(current,baseline))return {error:"Starting units changed outside this editor. Discard and reopen before saving."};
 if(world?.units!=null&&!Array.isArray(world.units))return {error:"Existing starting unit data is not a list. No records were replaced."};
 const byId=new Map(baseline.map(u=>[u?.id,u])),ids=new Set(byId.keys());
 if(!Array.isArray(placements)||placements.some(op=>!op||typeof op!=="object"))return {error:"Starting unit identities are invalid."};
 const draftIds=new Set(draft.map(u=>u?.id)),ops=new Map(placements.map(op=>[op.id,op]));
 if(ids.size!==baseline.length||[...ids].some(id=>typeof id!=="string"||!id.trim())||draftIds.size!==draft.length||[...draftIds].some(id=>typeof id!=="string"||!id.trim())||ops.size!==placements.length||placements.some(op=>!draftIds.has(op.id)||op.kind!==(ids.has(op.id)?"move":"create")))return {error:"Starting unit identities are invalid."};
 const types=normalizeUnitTypes(world.unitTypes),countries=startingMilitaryCountries(world);
 const result=[];
 for(const candidate of draft){
  const before=byId.get(candidate.id),op=ops.get(candidate.id);
  const position=op?startingUnitPoint(op.point?.lng,op.point?.lat):null;
  if(op&&(!position||candidate.lng!==position.lng||candidate.lat!==position.lat))return {error:"Choose a valid map position."};
  if(!before){
   if(op?.kind!=="create")return {error:"Starting unit identities are invalid."};
   const made=createStartingUnit(candidate.id,candidate,position,types,countries);
   if(made.error)return made;
   // Only the native scenario-unit fields may enter a newly placed record.
   if(Object.keys(candidate).some(key=>!Object.hasOwn(made.unit,key)))return {error:"Starting unit identities are invalid."};
   if(candidate.status!=="idle"||candidate.source!=="scenario")return {error:"Starting unit identities are invalid."};
   result.push(made.unit);continue;
  }
  if(!formDiffers(candidate,before)){result.push(before);continue;}
  const spatial=op?{...before,...position,...(Object.hasOwn(before,"regionId")?{regionId:""}:{})}:before;
  const patch={};
  for(const key of new Set([...Object.keys(spatial),...Object.keys(candidate)])){
   if(formDiffers(spatial[key],candidate[key]))patch[key]=candidate[key]??(key==="unitType"?"":undefined);
  }
  const edited=startingUnitEdit(spatial,patch,types,countries);
  if(edited.error)return edited;
  if(Object.hasOwn(patch,"name")&&!String(edited.unit.name??"").trim())return {error:"Give the formation a name before saving."};
  for(const key of ["name","composition","note"])if(Object.hasOwn(patch,key))edited.unit[key]=String(edited.unit[key]??"").trim();
  result.push(edited.unit);
 }
 return {worldPatch:{units:result}};
}
