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

test("Generation stays visible and mounted but cannot operate on unresolved or unsaved starting canon",()=>{
  assert.match(designer,/generationVisited&&<div[^>]+hidden=\{page\.key!==.*politicsTab!=="generation"\}/);
  assert.match(designer,/active=\{page\.key==="politics"&&politicsTab==="generation"\} blockedByUnsavedContext=\{pendingHistoryContext\.length>0\}/);
  assert.doesNotMatch(designer,/hidden=\{pendingHistoryContext\.length>0\|\|hasPendingScenarioDiplomacy/);
  const generation=source("./PoliticalWorldGenerationPanel.jsx");
  assert.match(generation,/usePoliticsDomain\(onDomainState,busy\|\|applying\|\|reviewSaving,reviewDirty,designer&&active,busy&&!applying\?"generating":""\)/);
  assert.match(generation,/loadPoliticalWorldV2Checkpoint/);
  assert.match(generation,/checkpointMatchesInput/);
  assert.match(generation,/applyReady/);
  assert.match(generation,/if\(designer\)return <div className="oh-politics-generation oh-generation-studio"/);
  assert.match(generation,/generationBlocked = designer && \(!active \|\| unsavedContext \|\| pendingDiplomacy\)/);
  assert.match(generation,/pendingDiplomacy = designer && hasPendingScenarioDiplomacy/);
  assert.match(generation,/if \(!visibleCheckpoint && checkpoint && !unsavedContext && !pendingDiplomacy\)/);
  assert.match(generation,/data-generation-prerequisite="true"/);
  for(const handler of ["generatePoliticalWorld","applyPoliticalWorld","applyCompleteV2Work","generate","repairGoverningAlignment","recheckHistory","applySelected","runActorReview"]){
    assert.match(generation,new RegExp("const "+handler+" = async [^\n]+\n\\s*if \\(generationBlocked|const "+handler+" = async [^\n]+\n[^\n]+\n\\s*if \\(generationBlocked"),handler);
  }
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

test("Political World and Institutions resolve navigation only after a successful save or explicit discard and published clean state",()=>{
  const panel=source("./PoliticalWorldAuthoringPanel.jsx");
  const institutions=source("./InstitutionAuthoringPanel.jsx"),navigation=source("./useDesignerDraftNavigation.jsx");
  assert.match(designer,/canReviewPoliticalDraft=\(pageKey==="politics"&&\["politicalWorld","institutions","generation"\]\.includes\(politicsTab\)\|\|pageKey==="military"&&\["forces","fronts","deployment"\]\.includes\(militaryTab\)\)&&politicsDomain.dirty&&!politicsDomain.busy/);
  assert.match(designer,/politicalNavigation.current\?\.request\(\(\)=>setApprovedPoliticalNavigation/);
  assert.match(designer,/if\(!approvedPoliticalNavigation\|\|operationBusy\|\|operationRef.current\)return;[\s\S]*?approvedPoliticalNavigation\(\)/);
  assert.match(navigation,/if\(shouldSave\)\{if\(!await save\(\)\)return;\}\s*else discard\(\);/);
  assert.match(panel,/await saveScenario\(scenarioId,[\s\S]*?setDirty\(false\);[\s\S]*?return true;/);
  assert.match(navigation,/onCancel=\{e=>\{e.preventDefault\(\);navigation.cancelNavigation\(\);\}\}/);
  assert.match(navigation,/cancelNavigation=\(\)=>\{if\(!blocked\)setPendingNavigation\(null\);\}/);
  for(const owner of [panel,institutions])assert.match(owner,/useDesignerDraftNavigation\(\{designer,dirty,blocked,navigationRef,save:\(\)=>save\(\),discard:\(\)=>discard\(\)\}\)/);
  assert.match(institutions,/await saveScenario\(details.scenario.id,[\s\S]*?setDirty\(false\);[\s\S]*?return true;/);
});

test("Generation studio separates configuration and review from persistent commands",()=>{
  const generation=source("./PoliticalWorldGenerationPanel.jsx");
  const studio=generation.slice(generation.indexOf('if(designer)return <div className="oh-politics-generation oh-generation-studio"'),generation.indexOf('return <div style={panelStyle}>'));
  assert.match(studio,/oh-generation-scroll/);
  assert.match(studio,/oh-generation-configuration/);
  assert.match(studio,/oh-generation-review/);
  assert.match(studio,/fieldset className="oh-generation-modes" disabled=\{busy \|\| applying \|\| Boolean\(v2Checkpoint\)\}/);
  assert.match(studio,/checked=\{mode===option.id\} onChange=\{\(\)=>setMode\(option.id\)\}/);
  // Diagnostics now has its own Designer workspace instead of a disclosure
  // inside the normal generation workspace.
  assert.match(studio,/\["generation","benchmark","diagnostics"\]\.map/);
  assert.match(studio,/aria-pressed=\{workspace===key\} disabled=\{busy\|\|applying\|\|reviewDirty\|\|reviewSaving\} onClick=\{\(\)=>setWorkspace\(key\)\}/);
  assert.match(studio,/workspace==="benchmark"\?benchmarkContent:workspace==="diagnostics"\?<section[\s\S]*?\{repairActions\}[\s\S]*?<\/section>:<div className="oh-generation-layout">/);
  assert.equal((studio.match(/\{repairActions\}/g)||[]).length,1);
  assert.match(studio,/<footer className="oh-generation-command">[\s\S]*?workspace==="benchmark"\?\(busy\?<button[^>]*onClick=\{cancel\}>Pause<\/button>:null\):runActions/);
  const benchmark=generation.slice(generation.indexOf("const benchmarkContent="),generation.indexOf('if(designer)return <div className="oh-politics-generation oh-generation-studio"'));
  assert.match(benchmark,/onClick=\{\(\)=>runActorReview\(reviewTargets,benchmarkMode==="fresh"\)\}>New run/);
  assert.match(benchmark,/onClick=\{\(\)=>runActorReview\(selectedRun.keys,selectedRun.fresh,selectedRun,true\)\}>Open saved run/);
  assert.match(benchmark,/onClick=\{\(\)=>runActorReview\(actorReview\.prepared\.keys,actorReview\.prepared\.fresh,actorReview\.prepared,false,\{modelCalls:actorReview\.report\.modelCalls,totalModelCallCeiling:actorReview\.report\.totalModelCallCeiling\}\)\}><span>\{uiString\("Continue Generation"\)\}<\/span>/);
  assert.match(benchmark,/actorReview\.report\.modelCalls>=actorReview\.report\.totalModelCallCeiling&&<span data-no-translate>\{" \(\+32\)"\}<\/span>/);
  assert.match(generation,/\.\.\.\(continuation\?\{continuation\}:\{maxModelCalls:actorReviewBudget\}\)/);
  assert.doesNotMatch(benchmark,/\{repairActions\}|\{runActions\}/);
  assert.doesNotMatch(studio,/oh-politics-inspector|oh-politics-roster/);
  const css=source("./advancedScenarioDesigner.css");
  assert.match(css,/\.oh-generation-scroll\{flex:1;min-height:0;overflow:auto/);
  assert.match(css,/\.oh-generation-command\{flex-shrink:0/);
});

test("Detached author review uses the actual Political World workbench and native checkpoint save boundary",()=>{
 const panel=source("./PoliticalWorldGenerationPanel.jsx"),review=source("./DesignerPoliticalDraftReview.jsx"),workbench=source("./PoliticalWorldAuthoringPanel.jsx");
 assert.match(panel,/if\(designer&&reviewWorkspaceOpen&&actorReview\)return <DesignerPoliticalDraftReview/);
 assert.match(panel,/usePoliticsDomain\(onDomainState,busy\|\|applying\|\|reviewSaving,reviewDirty/);
 assert.match(review,/<PoliticalWorldAuthoringPanel/); assert.match(review,/detachedReview=\{adapter\}/);
 assert.match(review,/saveDetachedAuthorReview/);
 assert.match(workbench,/if\(detachedReview\)\{\s*await detachedReview.save/);
 assert.match(workbench,/disabled=\{blocked\|\|!reviewResult\?\.nativeComplete/);
 assert.match(workbench,/oh-politics-workbench/);
 assert.match(workbench,/<DesignerPoliticalProfile/);
 assert.doesNotMatch(review,/saveScenario\(|<pre|<textarea/);
 assert.doesNotMatch(review,/oh-pw-review-layout|oh-pw-review-dossier/);
 assert.match(source("./DesignerPoliticalProfile.jsx"),/ReviewIssueFields/);
});


test("Detached review display projection does not become the persisted authoring draft",()=>{
 const panel=source("./PoliticalWorldAuthoringPanel.jsx"),profile=source("./DesignerPoliticalProfile.jsx");
 assert.match(panel,/detachedReview\?politicalReviewDisplayDraft\(draft\):draft/);
 assert.match(panel,/draft=\{displayDraft\}/);
 assert.match(panel,/detachedReview.save\(selectedKey,draft,/);
 assert.match(panel,/detachedReview.assess\(selectedKey,draft\)/);
 assert.match(profile,/<EditCard title="Governing references" reviewAnchor="references">/);
 assert.match(profile,/editing&&<div className="oh-pwp-reference-edit">/);
 assert.match(profile,/review&&status.length>48/);
});
