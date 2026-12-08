import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");

test("Scenario Politics exposes a dedicated manual Political World authoring manager", () => {
  const designer = read("./AdvancedScenarioDesigner.jsx");
  const panel = read("./PoliticalWorldAuthoringPanel.jsx");

  assert.match(designer, /politicsTab==="politicalWorld"&&<PoliticalWorldAuthoringPanel/);
  assert.match(panel, />Manual Political World authoring</);
  assert.match(panel, />Manage Political World</);
  assert.match(panel, /role="dialog"/);
  assert.match(panel, /Search scenario polities/);
});

test("Scenario Political World authoring writes only the canonical politicalActors ledger", () => {
  const source = read("./PoliticalWorldAuthoringPanel.jsx");

  assert.match(source, /applyPoliticalEditorStateToWorld\(nextWorld, selectedKey, draft\)/);
  assert.match(source, /worldPatch:\s*\{ politicalActors: nextWorld\.politicalActors \}/);
  assert.doesNotMatch(source, /countryStats\s*:/);
  assert.doesNotMatch(source, /politicsStats/);
});

test("Scenario Political World authoring exposes full legislature and party detail", () => {
  const source = read("./PoliticalWorldAuthoringPanel.jsx");
  assert.match(source, /renderInput\("Legislature", "legislature"\)/);
  assert.match(source, /renderInput\("Legislature seats", "legislatureSeats"/);
  assert.match(source, /<PoliticalElectionAuthoring/);
  assert.match(source, /Native name/);
  assert.match(source, /Native abbreviation/);
  assert.match(source, /\["Ideology", "ideology"\]/);
  assert.match(source, /\["Political position", "politicalPosition"\]/);
  assert.match(source, /<label style=\{labelStyle\}>Ideology family/);
  assert.doesNotMatch(source, /<label style=\{labelStyle\}>Subideology/);
  assert.match(source, /Party role/);
  assert.match(source, /Seats held/);
  assert.match(source, /Founded/);
  assert.match(source, /Party colour/);
});

test("Scenario Political World authoring uses the canonical trait registry and preserves unset values", () => {
  const source = read("./PoliticalWorldAuthoringPanel.jsx");

  assert.match(source, /POLITICAL_TRAIT_REGISTRY/);
  assert.match(source, /canonicalPoliticalTraitKey/);
  assert.match(source, /normalizePoliticalTraitValue/);
  assert.match(source, /Blank means <strong>not specified<\/strong>, not 0/);
  assert.match(source, /politicalActorToEditorState/);
});

test("Scenario Political World selects use theme-aware option colors", () => {
  const source = read("./PoliticalWorldAuthoringPanel.jsx");

  const shared = read("./scenarioAuthoringStyles.js");
  assert.match(source, /const optionStyle = authoringOptionStyle/);
  assert.match(shared, /authoringOptionStyle = \{ backgroundColor:"var\(--oh-grey-surface\)", color:"var\(--oh-grey-text\)" \}/);
  assert.doesNotMatch(source, /colorScheme:\s*"dark"/);
  assert.match(source, /<option style=\{optionStyle\}/);
});


test("editable stable party and bloc IDs are not used as React row keys", () => {
  const source = read("./PoliticalWorldAuthoringPanel.jsx");
  assert.match(source, /key=\{party\._editorKey/);
  assert.match(source, /key=\{bloc\._editorKey/);
  assert.doesNotMatch(source, /key=\{party\.id \|\| index\}/);
  assert.doesNotMatch(source, /key=\{bloc\.id \|\| index\}/);
});

test("Scenario Political World authoring uses player-facing language instead of internal ledger jargon", () => {
  const source = read("./PoliticalWorldAuthoringPanel.jsx");

  assert.match(source, /starting political facts/);
  assert.match(source, /Save Political World/);
  assert.match(source, /Political traits · full supported catalog/);
  assert.match(source, /Advanced saved state · read-only/);
  assert.doesNotMatch(source, /canonical world\.politicalActors ledger/);
  assert.doesNotMatch(source, />Save Political Actor</);
  assert.doesNotMatch(source, /Political Actor saved to scenario canon/);
  assert.doesNotMatch(source, /Full saved Political Actor JSON/);
});

test("Scenario Political World authoring can delete a profile without deleting the polity", () => {
  const source = read("./PoliticalWorldAuthoringPanel.jsx");

  assert.match(source, /removePoliticalActorFromWorld/);
  assert.match(source, />Delete Political World profile<\/button>/);
  assert.match(source, /This does not delete the polity or its map territory/);
  assert.match(source, /worldPatch:\s*\{ politicalActors: removed\.world\.politicalActors \}/);
});

test("Workshop polity renames and removals are replayed into canonical Political World state on scenario save", () => {
  const library = read("./libraryBar.jsx");
  const mapEditor = read("../../Editor/MapEditor.jsx");

  assert.match(mapEditor, /polityAuthoringOpsRef/);
  assert.match(mapEditor, /planMapPolityRename\(/);
  assert.match(mapEditor, /api\.renameOwner\?\.\(from, to, \{ deferHistory: true \}\)/);
  assert.match(mapEditor, /op: "rename", from: oldKey, to: newKey/);
  assert.match(mapEditor, /api\.pushStep\(\{/);
  assert.match(mapEditor, /op: "remove", key/);
  assert.match(mapEditor, /polityAuthoringOps:/);
  assert.match(library, /reconcileMapPolityAuthoringOps\(currentWorld, seed\.polityAuthoringOps\)/);
  assert.match(library, /applyGovernmentEdits\(reconciledWorld, seed\.actorGovernmentEdits/);
  assert.match(library, /\.\.\.governmentWorld/);
  assert.match(library, /politicalActors: applied\.politicalActors/);
  assert.match(mapEditor, /d\.settleActorGovernmentEdits\(actorGovernmentEdits\)/);
  assert.match(mapEditor, /if \(applied\?\.politicalActors\) setSavedPoliticalActors\(applied\.politicalActors\)/);
  assert.match(mapEditor, /beforePlay: async \(applied\) => \{/);
  assert.match(mapEditor, /await finishAcceptedScenarioSave\(applied\)/);
  assert.match(mapEditor, /await saveNowRef\.current\(\)/, "accepted Political World authoring must settle durably before Play can unmount");
});

test("working-copy bookkeeping cannot falsely declare a scenario edit after Save", () => {
  const mapEditor = read("../../Editor/MapEditor.jsx");
  const document = read("../../Editor/useMapDocument.js");
  assert.match(document, /const \[authoredRevision, setAuthoredRevision\] = useState\(0\)/);
  assert.match(document, /if \(!workingCopyOnly\) setAuthoredRevision/);
  assert.match(document, /setSaveStatus\("dirty", \{ workingCopyOnly: true \}\)/);
  assert.match(mapEditor, /\[scenarioMode, d\.authoredRevision\]/);
  assert.match(mapEditor, /setScenarioDirty\(dRef\.current\.authoredRevision !== authoredAtSnapshot\)/);
  assert.doesNotMatch(mapEditor, /scenarioMode && hydratedRef\.current && d\.saveStatus === "dirty"/);
});

test("Both delete confirmations must precede any save or removal, and deletion uses fresh canon", () => {
  const source = read("./PoliticalWorldAuthoringPanel.jsx");
  const handler = source.slice(source.indexOf("const deletePoliticalWorldProfile = async"), source.indexOf("const actions=designer"));
  const first = handler.indexOf("if (!window.confirm(");
  const second = handler.indexOf("if (!window.confirm(", first + 1);
  const busy = handler.indexOf("setBusy(true)");
  const load = handler.indexOf("await loadScenarioDetails(scenarioId)");
  const guard = handler.indexOf("samePoliticalAuthoringValue(");
  const remove = handler.indexOf("removePoliticalActorFromWorld(clone(freshWorld), selectedKey)");
  const save = handler.indexOf("await saveScenario(");
  assert.ok(first >= 0 && first < second && second < busy && busy < load && load < guard && guard < remove && remove < save);
  assert.match(handler.slice(first, second), /\)\) return;/);
  assert.match(handler.slice(second, busy), /Are you ABSOLUTELY SURE\? This cannot be undone\. There is no Ctrl\+Z in geopolitics\."\)\)\) return;/);
});

test("N055: both authoring surfaces offer the canonical ideology family registry",()=>{
 const panel=read("./PoliticalWorldAuthoringPanel.jsx"),profile=read("./DesignerPoliticalProfile.jsx"),adapter=read("./detachedPoliticalEditor.js"),review=read("../AI/politicalWorldV3/authorReviewDraft.js");
 assert.match(panel,/editParty\(index, "ideologyFamily", event.target.value\)/);
 assert.match(profile,/\["Ideology family","ideologyFamily","select",IDEOLOGIES\.map/);
 assert.match(adapter,/ideologyFamily:\["ideologyFamily",text\]/);
 assert.match(review,/ideologyFamily:enumeration\("Ideology family",IDEOLOGIES\.map/);
});
