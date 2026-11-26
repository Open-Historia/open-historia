import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DESIGNER_WORKSPACES} from "./designerWorkspaces.js";

const source=name=>readFileSync(new URL(name,import.meta.url),"utf8");
const designer=source("./AdvancedScenarioDesigner.jsx");

test("Politics routes directly to four domain editors, not a legacy launcher",()=>{
  assert.equal(DESIGNER_WORKSPACES.find(row=>row.key==="politics").legacy,undefined);
  for(const panel of ["PoliticalWorldAuthoringPanel","InstitutionAuthoringPanel","DiplomaticRelationsAuthoringPanel"]){
    const match=designer.match(new RegExp("<"+panel+"[^>]+"));
    assert.ok(match,panel);
    assert.match(match[0],/designer parentBusy=\{busy\} onDomainState=\{handlePoliticsDomain\}/);
  }
  assert.match(designer,/\[\["politicalWorld","Political World"\],\["institutions","Institutions"\],\["diplomacy","Diplomacy"\],\["generation","Generation"\]\]/);
  assert.match(designer,/politicsDomain\.busy\|\|politicsDomain\.dirty/);
  assert.match(designer,/initialPolity=\{politicsFocus\} onSelectPolity=\{setPoliticsFocus\}/);
});

test("Agreements use the shared native history editor and the saved context gate",()=>{
  assert.match(designer,/diplomacyTab==="agreements"&&!pendingHistoryContext\.length&&<PrehistoryPanel[^>]+designer agreementsOnly/);
  assert.match(designer,/diplomacyTab==="agreements"&&pendingHistoryContext\.length>0/);
  const history=source("./PrehistoryPanel.jsx");
  assert.match(history,/useState\(agreementsOnly\?"agreements":"events"\)/);
  assert.match(history,/reviewScenarioDiplomacyDraft\(/);
  assert.match(history,/reconcileStartingDiplomacy:/);
  assert.match(history,/validateScenarioCanonicalAgreementEdits/);
});

test("Generation stays mounted for workspace navigation but cannot operate on unresolved or unsaved starting canon",()=>{
  assert.match(designer,/generationVisited&&<div[^>]+hidden=\{page\.key!==.*politicsTab!=="generation"\}/);
  assert.match(designer,/active=\{page\.key==="politics"&&politicsTab==="generation"&&!pendingHistoryContext\.length&&!hasPendingScenarioDiplomacy/);
  assert.match(designer,/hidden=\{pendingHistoryContext\.length>0\|\|hasPendingScenarioDiplomacy/);
  const generation=source("./PoliticalWorldGenerationPanel.jsx");
  assert.match(generation,/usePoliticsDomain\(onDomainState,busy\|\|applying,false,designer&&active\)/);
  assert.match(generation,/loadPoliticalWorldV2Checkpoint/);
  assert.match(generation,/checkpointMatchesInput/);
  assert.match(generation,/applyReady/);
  assert.match(generation,/if\(designer\)return <div className="oh-politics-workbench oh-politics-generation">/);
});

test("Inline profile and institution editing share the native domain drafts and keep actions outside the scroll body",()=>{
  for(const [name,operation] of [["PoliticalWorldAuthoringPanel.jsx","politicalActors"],["InstitutionAuthoringPanel.jsx","institutions"]]){
    const panel=source("./"+name);
    assert.match(panel,/usePoliticsDomain\(onDomainState,busy,dirty,designer\)/);
    assert.match(panel,/const manager = !designer/);
    assert.match(panel,/className="oh-politics-inspector-scroll"/);
    assert.match(panel,/<\/div><div className="oh-politics-save">\{actions\}/);
    assert.ok(panel.includes("worldPatch: { "+operation+":"));
  }
});

test("Political World resolves navigation only after a successful save or explicit discard and published clean state",()=>{
  const panel=source("./PoliticalWorldAuthoringPanel.jsx");
  assert.match(designer,/canReviewPoliticalDraft=pageKey==="politics"&&politicsTab==="politicalWorld"&&politicsDomain.dirty&&!politicsDomain.busy/);
  assert.match(designer,/politicalNavigation.current\?\.request\(\(\)=>setApprovedPoliticalNavigation/);
  assert.match(designer,/if\(!approvedPoliticalNavigation\|\|operationBusy\|\|operationRef.current\)return;[\s\S]*?approvedPoliticalNavigation\(\)/);
  assert.match(panel,/if\(shouldSave\)\{if\(!await save\(\)\)return;\}\s*else discard\(\);/);
  assert.match(panel,/await saveScenario\(scenarioId,[\s\S]*?setDirty\(false\);[\s\S]*?return true;/);
  assert.match(panel,/onCancel=\{e=>\{e.preventDefault\(\);if\(!blocked\)setPendingNavigation\(null\);\}\}/);
});
