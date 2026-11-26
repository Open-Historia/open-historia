import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const panel = readFileSync(new URL("./PrehistoryPanel.jsx", import.meta.url), "utf8");
const editor = readFileSync(new URL("./DayOneFactEditor.jsx", import.meta.url), "utf8");

test("pre-history exposes manual relationship, agreement and storyline controls with a reviewed native reconciliation boundary for semantic diplomacy", () => {
  assert.match(panel, /AUTHORABLE_DAY_ONE_KINDS\.map/);
  assert.match(panel, /insertManualDayOneFact\(current, kind\)/);
  assert.match(panel, /updateDayOneFact\(current, family, index, patch\)/);
  assert.match(panel, /withoutPrehistoryUpdate\(current, family, index\)/);
  assert.match(panel, /<DayOneFactEditor/);
  assert.match(panel, /<DayOneRow/);
  assert.match(panel, /changed \|\| \(!agreementsOnly&&!saved && Boolean\(briefing\)\) \? \{ prehistory: record \} : \{\}/);
  assert.match(panel, /canonicalDirty \? \{ agreements: canonicalValidation\.agreements \} : \{\}/);
  assert.match(panel, /saveScenario\(scenarioId, \{ worldPatch \}\)/);
  assert.doesNotMatch(panel, /worldPatch:\s*\{\s*(relations|storylines):/);
});

test("saving uses native semantic compiler verification, without creating an AI request", () => {
  assert.match(panel, /dayOneEditorProblems\(draft, \{ startDate, world: stagedWorld, verifyWorld: true \}\)/);
  assert.match(panel, /if \(verified\.length\)/);
  assert.match(panel, /MAX_SEMANTIC_DAY_ONE_FACTS/);
  assert.match(panel, /countPrehistoryUpdates\(draft\)/);
  assert.match(panel, /<datalist id="oh-prehistory-polities">/);
  assert.match(editor, /onChangeType/);
  assert.match(editor, /onReciprocalChange/);
  assert.match(editor, /onRemove/);
  assert.match(editor, /\+ Add country/);
  assert.match(editor, /Remove country/);
});

test("editor retains separate semantic and legacy fields rather than conflating process kind with fact kind", () => {
  assert.match(editor, /row\.family === "canonicalUpdates"/);
  assert.match(editor, /legacy \? "kind" : "processKind"/);
  assert.match(editor, /sourceEventRefs|existing event links/);
  assert.match(editor, /Signatory countries/);
  assert.match(editor, /worldAgreements/);
  assert.match(panel, /Existing scenario agreements/);
  assert.match(panel, /removeScenarioCanonicalAgreement\(current, agreement\.id\)/);
  assert.match(panel, /validateScenarioCanonicalAgreementEdits/);
  assert.match(panel, /world: stagedWorld, verifyWorld: true/);
  assert.match(editor, /guarantor/);
  assert.match(editor, /beneficiary/);
  assert.match(editor, /grantor/);
  assert.match(editor, /grantee/);
});

test("Designer history workbench retains one event editor and one fact mutation path",()=>{
  assert.match(panel,/sortTimelineRows\(draft\.events\.map/);
  assert.match(panel,/groupTimelineRows\(visible/);
  assert.match(panel,/onFocusCapture=\{\(\)=>\{if\(selected\)setSelectedEventId\(selected\.event\.id\)/);
  assert.match(panel,/selectedFact\.row\?renderFact\(selectedFact\.row\):renderAgreement/);
  assert.match(panel,/names:\[\.\.\.row\.sideA,\.\.\.row\.sideB\]/);
  assert.match(panel,/resolvePolityFlag\(\{polity:name,world,flags:/);
  assert.match(panel,/downloadScenarioJsonAsset\(scenarioId,"flags"\)/);
});
test("validation status lives in the fixed Designer header without an in-flow statistics banner",()=>{
  const source=readFileSync(new URL("./AdvancedScenarioDesigner.jsx",import.meta.url),"utf8");
  const top=source.slice(source.indexOf('<header className="oh-ad-top">'),source.indexOf('<div className="oh-ad-body">'));
  assert.match(top,/data-validation=\{Boolean\(statsSaveIssue\)/);
  assert.match(top,/disabled=\{operationBusy \|\| saveBlocked \|\| Boolean\(statsSaveIssue\)/);
  assert.doesNotMatch(source,/\{statsSaveIssue && <div role="alert"/);
});

test("semantic diplomatic drafts require review before a standalone native transaction",()=>{
  assert.match(panel,/reviewScenarioDiplomacyDraft\(/);
  assert.match(panel,/reviewScenarioDiplomacy\(/);
  assert.match(panel,/reconcileStartingDiplomacy:/);
  assert.match(panel,/onClick=\{\(\)=>save\(true\)\}/);
  assert.match(panel,/onClick=\{\(\)=>setDiplomacyReview\(null\)\}/);
});
