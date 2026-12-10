import test from "node:test";
import assert from "node:assert/strict";
import {politicalReviewNavigation,reviewAttention} from "./politicalReviewNavigation.js";
const draft={politicalRepresentation:"electoral",parties:[{id:"bjp",_sourceId:"bjp",name:"BJP"},{id:"inc",name:"INC"}],powerBlocs:[{id:"bloc",name:"Council"}]};
test("native review targets navigate by exact identity and field, not by position",()=>{
 const groups=politicalReviewNavigation({needs:["entity_public_context","entity_response_profiles","governing_entity_context","quantitative_landscape","representation_entities"],publicContext:[{collection:"parties",id:"inc",fields:["publicDescription","publicForeignPolicy"]}],responseProfiles:[{collection:"powerBlocs",id:"bloc"}],governingContext:[{collection:"parties",id:"bjp",fields:["ideology"]}],missingSeats:["BJP"],chamber:{unaccounted:36},pendingReferences:{coalitionPartyIds:["Unresolved"]}},draft);
 const publicGroup=groups.find(g=>g.key==="entity_public_context");
 assert.deepEqual(publicGroup.items.map(t=>[t.entityId,t.section,t.anchor,t.field]),[["inc","parties","public-description","publicDescription"],["inc","parties","foreign-policy","publicForeignPolicyText"]]);
 assert.equal(reviewAttention(groups,"parties","foreign-policy","bjp"),false);
 assert.equal(reviewAttention(groups,"parties","foreign-policy","inc"),true);
 assert.equal(reviewAttention(groups,"blocs","issues","bloc"),true);
 assert.equal(reviewAttention(groups,"parties","identity","bjp","ideology"),true);
 assert.equal(reviewAttention(groups,"government","references"),true);
 assert.equal(reviewAttention(groups,"government","legislature"),true);
 assert.equal(groups.find(g=>g.key==="quantitative_landscape").detail.value,36);
 assert.equal(reviewAttention(groups,"perceptions"),false);
});
test("no invented issue for optional, satisfied or ambiguous fields",()=>{
 const groups=politicalReviewNavigation({needs:[],publicContext:[{collection:"parties",id:"inc",fields:["publicDescription"]}],responseProfiles:[{collection:"parties",id:"inc"}]},draft);
 assert.deepEqual(groups,[]);
 const ambiguous=politicalReviewNavigation({missingSeats:["BJP"]},{...draft,parties:[...draft.parties,{id:"other",name:"BJP"}]});
 assert.equal(ambiguous.length,1);assert.deepEqual(ambiguous[0].items,[]);
 const unknown=politicalReviewNavigation({needs:["future_unknown_requirement"]},draft);
 assert.equal(unknown[0].route,null);
});

test("invalid draft navigates to the missing regime field and excess seat ledger",()=>{
 const groups=politicalReviewNavigation({valid:false,needs:["political_system","quantitative_landscape","entity_public_context"],classificationFields:["regimeCharacter"],chamber:{status:"overallocated",capacity:543,recorded:551,unaccounted:0},publicContext:[{collection:"parties",id:"inc",fields:["publicForeignPolicy"]}]},draft);
 const classification=groups.find(g=>g.key==="political_system");
 assert.deepEqual(classification.route,{section:"government",anchor:"system",field:"regimeCharacter"});
 assert.equal(classification.detail.value,"Regime character");
 assert.equal(reviewAttention(groups,"government",null,null,"regimeCharacter"),true);
 assert.equal(groups.find(g=>g.key==="quantitative_landscape").detail.value,8);
 assert.equal(reviewAttention(groups,"parties","foreign-policy","inc"),true);
});
