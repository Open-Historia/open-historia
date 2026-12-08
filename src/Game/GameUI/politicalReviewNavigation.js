/*! Read-only navigation derived from native detached-review diagnostics. */
const list=v=>Array.isArray(v)?v:[];
const labels={political_system:"Political system",governing_structure:"Executive leadership",representation_entities:"Political representation",quantitative_landscape:"Seats and political support",structured_leadership_traits:"Political traits",entity_response_profiles:"Issue positions",governing_entity_context:"Governing party or bloc context",entity_public_context:"Public political context",strategic_context:"Strategic outlook",structured_perceptions:"Perceptions",domestic_context:"Domestic pressures"};
const fields={publicDescription:["Public description","public-description","publicDescription"],publicPriorities:["Public priorities","priorities","publicPrioritiesText"],publicForeignPolicy:["Foreign-policy outlook","foreign-policy","publicForeignPolicyText"],ideology:["Ideology","identity","ideology"],goals:["Goals","additional-context","_reviewGoals"],seats:["Seats held","influence","seats"],support:["Electoral support","influence","supportPercent"],influence:["Influence","influence","influencePercent"],issues:["Issue positions","issues","_reviewIssues"]};
const human=v=>String(v??"").replace(/([a-z])([A-Z])/g,"$1 $2").replace(/_/g," ");
const root=(section,anchor,field=null)=>({section,anchor,field});
const entitySection=c=>c==="powerBlocs"?"blocs":"parties";
const lookup=(draft,c,id)=>list(draft[c]).find(e=>e._sourceId===id||e.id===id);
export function politicalReviewNavigation(result,draft){
 if(!result)return [];
 const needs=new Set(list(result.needs)),groups=[];
 const rep=draft.politicalRepresentation;
 const roster=rep==="electoral"||rep==="party_state"?"parties":rep&&rep!=="none"?"blocs":"government";
 const rosterRoute=()=>root(roster,roster==="government"?"system":"directory");
 const quantitative=rep==="electoral"?root("government","legislature"):root(roster,roster==="government"?"system":"landscape");
 const target=(collection,id,field)=>{
   const row=lookup(draft,collection,id),spec=fields[field];
   if(!row||!spec)return null;
   return {label:spec[0],name:row.name||id,section:entitySection(collection),collection,entityId:row._sourceId||row.id,anchor:spec[1],field:spec[2]};
 };
 const targets=(rows,defaultField)=>list(rows).flatMap(t=>list(t.fields??[defaultField]).map(f=>target(t.collection,t.id,f)).filter(Boolean));
 const exactName=(collection,name,field)=>{
   const matches=list(draft[collection]).filter(e=>e.name===name);
   return matches.length===1?target(collection,matches[0]._sourceId||matches[0].id,field):null;
 };
 const metricTargets=[...list(result.missingSeats).map(name=>exactName("parties",name,"seats")),...list(result.missingMetrics).map(t=>exactName(t.collection,t.name,t.metric))].filter(Boolean);
 const dedup=items=>[...new Map(items.map(t=>[JSON.stringify([t.section,t.entityId,t.anchor,t.field]),t])).values()];
 const add=(key,route,items=[],detail=null)=>{
   if(!needs.has(key)&&!items.length&&!detail)return;
   const unique=dedup(items);
   groups.push({key,label:labels[key]||human(key),route:route||unique[0]||null,items:unique,detail});
 };
 const gap=result.chamber?.unaccounted;
 const classificationField=list(result.classificationFields)[0];
 add("political_system",root("government","system",classificationField??null),[],classificationField?{label:"Missing classification",value:list(result.classificationFields).map(f=>({politicalSystemType:"System type",politicalRepresentation:"Representation",regimeCharacter:"Regime character"}[f]||human(f))).join(", ")}:null);
 add("governing_structure",root("government","leadership"));
 add("representation_entities",rosterRoute(),[],null);
 if(list(result.missingSeats).length||list(result.missingMetrics).length)needs.add("quantitative_landscape");
 const excess=result.chamber?.recorded-result.chamber?.capacity;
 add("quantitative_landscape",quantitative,metricTargets,rep==="electoral"&&excess>0?{label:"Excess seats",value:excess}:rep==="electoral"&&gap>0?{label:"Unaccounted seats",value:gap}:null);
 add("entity_response_profiles",null,needs.has("entity_response_profiles")?targets(result.responseProfiles,"issues"):[]);
 add("governing_entity_context",null,needs.has("governing_entity_context")?targets(result.governingContext):[]);
 add("entity_public_context",null,needs.has("entity_public_context")?targets(result.publicContext):[]);
 for(const g of groups)if(!g.route)g.route=rosterRoute();
 add("strategic_context",root("strategy","strategy"));
 add("domestic_context",root("strategy","domesticPressuresText","domesticPressuresText"));
 add("structured_leadership_traits",root("traits","traits"));
 add("structured_perceptions",root("perceptions","perceptions"));
 const pending=Object.entries(result.pendingReferences||{}).filter(([,v])=>list(v).length);
 if(pending.length||result.alignmentRequired)groups.push({key:"references",label:"Governing references",route:root("government","references"),items:[],detail:pending.length?{label:"Unresolved references",value:pending.reduce((n,[,v])=>n+v.length,0)}:null});
 // An unfamiliar native requirement stays visible without an invented destination.
 for(const key of needs)if(!groups.some(g=>g.key===key))groups.push({key,label:labels[key]||human(key),route:null,items:[],detail:null});
 return groups;
}
export function reviewAttention(groups,section,anchor=null,entityId=null,field=null){
 return list(groups).some(g=>[g.route,...g.items].some(t=>t&&t.section===section&&
   (anchor===null||t.anchor===anchor)&&(entityId===null||t.entityId===entityId)&&
   (field===null||t.field===field)));
}
