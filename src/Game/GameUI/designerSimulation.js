/*! Presentation-only grouping of the native scenario feature catalogue. */
import {FEATURE_DEFINITIONS,normalizeFeatureSettings,transportMediaOf} from "../../../server/gameFeatures.js";

const groups=[
 {id:"world",title:"World dynamics",description:"Event pacing, world coverage and territorial change.",keys:["worldDirection"]},
 {id:"politics",title:"Political simulation",description:"Political groups, espionage and autonomous diplomatic contact.",keys:["groups","espionage","idleDiplomacy"]},
 {id:"military",title:"Military systems",description:"The land war, air units, navies and transport by sea and air.",keys:["fronts"]},
 {id:"economy",title:"Economic simulation",description:"The funding basis for national Projects.",keys:[]},
 {id:"campaign",title:"Campaign behaviour",description:"Opening history and the default player focus.",keys:["pregameHistory","playerFocus"]},
 {id:"public",title:"Public communications",description:"Rostra availability and its era-appropriate appearance.",keys:["socialMedia"]},
];
export function simulationGroups(){
 const assigned=new Set(groups.flatMap(group=>group.keys));
 const other=FEATURE_DEFINITIONS.filter(def=>!assigned.has(def.key)).map(def=>def.key);
 return other.length?[...groups,{id:"advanced",title:"Advanced configuration",description:"Additional native features.",keys:other}]:groups;
}
export function simulationTransportAvailability(features){
 const effective=normalizeFeatureSettings(features);
 const media=new Set(transportMediaOf(effective));
 return {rail:media.has("land"),sea:media.has("sea"),air:media.has("air")};
}
