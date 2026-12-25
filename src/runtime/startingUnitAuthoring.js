/*! Map links and relocation for a scenario's placed starting forces (runtime/startingForces.js). */
// A one-shot navigation intent from the designer's Order of battle to the Workshop's map, never a world or document
// field: place a new one, or locate or move the formation, fleet or wing a row of `placed` (each with its id) is.
export function deploymentMapIntent(request,placed){
 if(request?.mode==="place")return {mode:"place"};
 if(["locate","move"].includes(request?.mode)&&typeof request.id==="string"&&placed.some(u=>u?.id===request.id))return {mode:request.mode,id:request.id};
 return null;
}

// Only position changes in a map relocation; never recreate a formation.
export function startingUnitMovePatch(lng,lat){
 if(!Number.isFinite(lng)||!Number.isFinite(lat)||(lng===0&&lat===0))return null;
 const patch={lng:Number(lng.toFixed(5)),lat:Number(lat.toFixed(5))};
 return patch.lng===0&&patch.lat===0?null:patch;
}
