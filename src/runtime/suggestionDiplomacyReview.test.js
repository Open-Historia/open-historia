import test from "node:test";
import assert from "node:assert/strict";
import {diffScenarioBundles,buildScenarioSnapshot} from "./scenarioChanges.js";
import {buildDetailSave,detailStatuses} from "./suggestionApply.js";
import {prepareSuggestionDiplomacy,prepareSuggestionDiplomacyUndo} from "./suggestionDiplomacyReview.js";
import {scenarioDiplomacyScope,applyReviewedScenarioDiplomacy} from "./scenarioDiplomacyReview.js";
import {emptyScenarioPrehistory} from "./scenarioPrehistory.js";

const id="fixture",game={startDate:"2026-01-01"};
const base={ownerCodes:["Alpha","Beta","Gamma"],polityOverrides:{Alpha:{name:"Alpha"},Beta:{name:"Beta"},Gamma:{name:"Gamma"}},relations:[{a:"Alpha",b:"Gamma",score:10,extra:"keep"}]};
const details=world=>({scenario:{id,name:"Fixture"},data:{world,game},assets:{}});
const history=()=>{
 const record=emptyScenarioPrehistory();
 record.events=[{id:"historic",ref:"e",date:"2020-01-01",title:"Historic event",description:"Context"}];
 record.updates.canonicalUpdates=[{ref:"r",kind:"relation",a:"Alpha",b:"Beta",score:-20,summary:"Hostile",sourceEventRefs:["e"]},{ref:"a",kind:"agreement",type:"trade_economic",title:"Trade",parties:["Alpha","Beta"],terms:"Consultations"}];
 return record;
};
test("community acceptance materializes facts and undo restores exact prior scope without restoring consumed seeds",()=>{
 const proposed={...base,prehistory:history()};
 const changes=diffScenarioBundles(details(base),details(proposed)).filter(row=>row.kind==="history");
 const before=structuredClone(base);
 const review=prepareSuggestionDiplomacy(id,details(base),buildDetailSave(changes,details(base)));
 assert.ok(review?.review.token);
 const applied=applyReviewedScenarioDiplomacy(id,base,game,review.body);
 assert.deepEqual(base,before);assert.equal(applied.relations.length,2);assert.equal(applied.agreements.length,1);
 assert.equal(applied.prehistory.updates.canonicalUpdates.length,0);
 assert.deepEqual(applied.relations.find(row=>row.score===-20).sourceEventIds,["historic"]);
 const undo={before:review.before,after:scenarioDiplomacyScope(applied),edits:review.edits};
 const unrelated={...applied,startingTimelineText:"A later unrelated edit"};
 const request=prepareSuggestionDiplomacyUndo(id,details(unrelated),undo);
 assert.deepEqual(applyReviewedScenarioDiplomacy(id,unrelated,game,request),{...base,startingTimelineText:unrelated.startingTimelineText});
 assert.throws(()=>prepareSuggestionDiplomacyUndo(id,details({...applied,relations:[]}),undo),/later edits/);
 assert.throws(()=>applyReviewedScenarioDiplomacy(id,{...unrelated,startingTimelineText:"Raced"},game,request),/changed since/);
 const tampered=structuredClone(request);
 tampered.reconcileStartingDiplomacy.restore.before.relations[0].score=99;
 assert.throws(()=>applyReviewedScenarioDiplomacy(id,unrelated,game,tampered),/does not match/);
});
test("suggestion review refuses mixed writes and missing event provenance",()=>{
 const changeSet={patch:{worldPatch:{prehistory:history()},name:"Other edit"},uploads:[],clears:[]};
 assert.throws(()=>prepareSuggestionDiplomacy(id,details(base),changeSet),/separately/);
 const missing=history();missing.events=[];
 assert.throws(()=>prepareSuggestionDiplomacy(id,details(base),{patch:{worldPatch:{prehistory:missing}}}),/reference|source/i);
 assert.throws(()=>prepareSuggestionDiplomacy(id,details({...base,prehistory:history()}),{patch:{worldPatch:{prehistory:{...history(),updates:{...history().updates,canonicalUpdates:[{...history().updates.canonicalUpdates[0],score:5}]}}}}}),/existing starting diplomacy/);
});
test("native bilateral suggestions are keyed by pair, preserve unrelated rows and never depend on array position",()=>{
 const posted={...base,relations:[{a:"Alpha",b:"Beta",score:5},{a:"Alpha",b:"Gamma",score:10}]};
 const proposed={...posted,relations:[{a:"Gamma",b:"Alpha",score:10},{a:"Beta",b:"Alpha",score:0}]};
 const changes=diffScenarioBundles(details(posted),details(proposed)).filter(row=>row.field==="relations");
 const chosen=changes.find(row=>row.to.score===0);
 assert.ok(chosen);assert.equal(chosen.label,"Beta / Alpha");
 const now={...posted,relations:[{a:"Alpha",b:"Gamma",score:99},{a:"Alpha",b:"Beta",score:5}]};
 assert.equal(detailStatuses([chosen],details(now))[chosen.id],"open");
 const saved=buildDetailSave([chosen],details(now)).patch.worldPatch.relations;
 assert.equal(saved[0].score,99);assert.equal(saved[1].score,0);
 assert.equal(buildScenarioSnapshot(details({...now,relations:saved})).politics.relations.length,2);
});
