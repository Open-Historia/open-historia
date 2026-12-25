/*! Native starting military records: scoped authoring, no independent map state. */
import {formDiffers} from "../../runtime/editorForm.js";
import {collectScenarioPoliticalPolities} from "../../runtime/scenarioPolities.js";
import {normalizeScenarioFronts,MAX_SCENARIO_FRONTS,SCENARIO_STANCES} from "../../runtime/fronts/scenarioFronts.js";
import {MAX_SIDE_MEMBERS,MAX_TROOPS_PER_SIDE,MAX_COMMANDS,BATTLEFIELD_NAME_MAX,GENERAL_NAME_MAX} from "../../runtime/fronts/constants.js";
import {DEPLOY_FORMS} from "../../runtime/fronts/swarms.js";
import {normalizeGroups} from "../../runtime/groups.js";
import {findUnitType,mayFieldUnitType,normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {emptyStartingForces,normalizeStartingForces,ownerKey,STARTING_LAND_KINDS} from "../../runtime/startingForces.js";
import {withUnitsMigrated} from "../../runtime/startingForcesMigration.js";

export const militaryList=(world,key)=>Array.isArray(world?.[key])?world[key]:[];
export const startingFrontsDraft=rows=>normalizeScenarioFronts(rows,{draft:true});
const fold=value=>String(value??"").trim().toLowerCase();
export function startingMilitaryCountries(world,territoryOnly=false){
 return collectScenarioPoliticalPolities(world).filter(p=>p.active!==false&&(!territoryOnly||p.hasTerritory)).map(p=>({code:p.polityKey,name:String(world?.polityOverrides?.[p.polityKey]?.name||p.polityKey)})).sort((a,b)=>a.name.localeCompare(b.name));
}
// What may stand on a front's side: the active countries that hold territory, and the groups (the engine's holders of
// the ground in their areas: runtime/forces/scenarioFronts.js).
export function frontMemberChoices(world){
 const groups=Object.keys(normalizeGroups(world?.groups)).sort((a,b)=>a.localeCompare(b)).map(name=>({code:name,name,group:true}));
 return [...startingMilitaryCountries(world,true),...groups];
}
export function frontDraftIssue(rows,world){
 if(rows.length>MAX_SCENARIO_FRONTS)return "The starting front limit has been reached.";
 const countries=new Set(frontMemberChoices(world).map(p=>fold(p.code)));
 for(const front of rows){
  if(!front||!Array.isArray(front.sides)||front.sides.length!==2||front.sides.some(side=>!Array.isArray(side)||!side.length))return "Each front needs a polity on both sides.";
  const members=front.sides.flat().map(fold);
  if(new Set(members).size!==members.length)return "A polity cannot appear on both sides or be repeated.";
  if(members.some(p=>!countries.has(p)))return "Every front participant must be a group, or a country that is active and holds territory on the scenario map.";
  if(front.sides.some(side=>side.length>(front.war?MAX_SIDE_MEMBERS:1)))return "A fortified border must have exactly one polity on each side.";
  if(typeof front.name!=="string"||front.name.length>BATTLEFIELD_NAME_MAX)return "The front name is too long.";
  if(!Array.isArray(front.troops)||front.troops.length!==2||front.troops.some(n=>!Number.isInteger(n)||n<0||n>MAX_TROOPS_PER_SIDE))return "Review the initial formation counts.";
  if(!Array.isArray(front.stance)||front.stance.length!==2||front.stance.some(s=>!SCENARIO_STANCES.includes(s)||!front.war&&s==="advance"))return "Review the starting orders for each side.";
  if(front.forms&&(!Array.isArray(front.forms)||front.forms.length!==2||front.forms.some(f=>f!==""&&!DEPLOY_FORMS.includes(f))))return "Review the deployment form for each side.";
  if(!Array.isArray(front.generals)||front.generals.length!==2||front.generals.some(g=>!Array.isArray(g)||g.length>MAX_COMMANDS||g.some(n=>typeof n!=="string"||n.length>GENERAL_NAME_MAX)))return "Review the commander names.";
  if(front.armies&&(!Array.isArray(front.armies)||front.armies.length!==2||front.armies.some((names,side)=>!Array.isArray(names)||names.length>front.generals[side].length||names.some(n=>typeof n!=="string"||n.length>BATTLEFIELD_NAME_MAX))))return "Review the army names.";
  if(front.counts&&(!Array.isArray(front.counts)||front.counts.length!==2||front.counts.some((own,side)=>!own||typeof own!=="object"||Object.entries(own).some(([name,n])=>!front.sides[side].some(m=>fold(m)===fold(name))||!Number.isInteger(n)||n<1||n>MAX_TROOPS_PER_SIDE))))return "Review the formation counts of each member.";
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

// ---- the order of battle: the scenario's starting forces (runtime/startingForces.js) --------------------------------

// The order of battle as the designer edits it: { forces, units }, the scenario's starting forces (an old list of
// starting units moved into them: runtime/startingForcesMigration.js) and the units that stay the world's own.
export function orderOfBattleOf(world){
 const {world:moved}=withUnitsMigrated(world??{});
 return {forces:normalizeStartingForces(moved.startingForces,{types:normalizeUnitTypes(moved.unitTypes)})??emptyStartingForces(),units:Array.isArray(moved.units)?moved.units:[]};
}
export const orderOfBattleSource=world=>orderOfBattleOf(world).forces;
export const orderOfBattleDraft=forces=>forces;
const ARM_BASES={formations:STARTING_LAND_KINDS,fleets:["naval"],wings:["air"]};
// Why the order of battle cannot be saved, or "".
export function orderOfBattleIssue(draft,world){
 const countries=new Set(startingMilitaryCountries(world).map(c=>ownerKey(c.code)));
 const types=normalizeUnitTypes(world?.unitTypes);
 for(const field of ["formations","fleets","wings"]){
  for(const row of draft[field]??[]){
   if(!countries.has(ownerKey(row.owner)))return "Every placed formation, fleet and wing needs an active scenario country.";
   if(!Number.isInteger(row.strength)||row.strength<1||row.strength>100)return "Initial strength must be a whole percentage from 1 to 100.";
   if(row.unitType){
    const type=findUnitType(types,row.unitType);
    if(!type||!ARM_BASES[field].includes(type.base)||!mayFieldUnitType(type,row.owner))return "This owner cannot field the selected custom unit type. Choose another type first.";
   }
  }
 }
 for(const army of draft.armies??[])if(!countries.has(ownerKey(army.owner)))return "Every army needs an active scenario country.";
 return "";
}
export function planOrderOfBattleSave(world,baseline,draft){
 const now=orderOfBattleOf(world);
 if(formDiffers(now.forces,baseline))return {error:"The order of battle changed outside this editor. Discard and reopen before saving."};
 const error=orderOfBattleIssue(draft,world);
 if(error)return {error};
 return {worldPatch:{startingForces:normalizeStartingForces(draft,{types:normalizeUnitTypes(world?.unitTypes)}),units:now.units,formerUnits:[]}};
}
