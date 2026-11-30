import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");

test("Scenario Politics presents Political World as a player-facing capability, not PWv2", () => {
  const source = read("./PoliticalWorldGenerationPanel.jsx");

  assert.match(source, />Political World<\/div>/);
  assert.match(source, /This scenario has no Political World yet/);
  assert.match(source, /Apply to Scenario/);
  assert.match(source, /Advanced generation settings & repair tools/);
  assert.doesNotMatch(source, /Canonical v2/);
  assert.doesNotMatch(source, /Political World v2 checkpoint/);
  assert.doesNotMatch(source, /Download v2 Diagnostic/);
});

test("Scenario Politics makes institution authoring guided instead of one raw form", () => {
  const source = read("./InstitutionAuthoringPanel.jsx");

  assert.match(source, />Institutions<\/div>/);
  assert.match(source, /Identity & lifecycle/);
  assert.match(source, /Starting membership/);
  assert.match(source, /Visual identity/);
  assert.match(source, /Manage institutions/);
  assert.match(source, /data-institution-authoring-manager="true"/);
  // Members are suggested from the scenario's polities, and a name not among
  // them is kept as written and flagged, never refused (institutionAuthoring.js).
  assert.match(source, /<PolityMultiPicker allowUnlisted label="Type a polity name"/);
  assert.match(source, /unmatchedInstitutionMembers\(memberNames, world\)/);
  assert.match(source, /Advanced bulk edit member list/);
  assert.match(source, /Advanced details/);
});

test("Political World status is visible in the designer navigation before opening any panel", () => {
  const source = read("./AdvancedScenarioDesigner.jsx");
  assert.match(source, /worldCapability=politicalWorldCapability/);
  assert.match(source, /POLITICAL_WORLD_CAPABILITY.ABSENT\?"No world"/);
  assert.match(source, /POLITICAL_WORLD_CAPABILITY.SPARSE\?"Partial"/);
  assert.match(source, /item.key==="politics"&&politicsStatus&&<small/);
  assert.ok(source.indexOf('item.key==="politics"&&politicsStatus')<source.indexOf('<InstitutionAuthoringPanel'));
});

test("applying Political World preserves unrelated canonical world ledgers such as Puppet relationships", () => {
  const source = read("./PoliticalWorldGenerationPanel.jsx");

  assert.match(source, /const freshWorld = freshDetails\?\.data\?\.world \?\? \{\}/);
  assert.match(source, /world:\s*\{\s*\.\.\.freshWorld,\s*politicalActors: application\.politicalActors/);
});

test("Political World generation recovery is plain-language and polity-oriented", () => {
  const source = read("./PoliticalWorldGenerationPanel.jsx");

  assert.match(source, /v2UnresolvedPolityKeys = \[\.\.\.new Set\(v2Unresolved\.map/);
  assert.match(source, /generatePoliticalWorld\(\{ retryDeferred: v2NeedsRetry \}\)/);
  assert.match(source, /"Continue Generation"/);
  assert.match(source, /polities ready/);
  assert.match(source, /AI request/);
  assert.match(source, /Completed work is saved/);
  assert.match(source, /Continue Generation retries only unfinished polities/);
  assert.match(source, /Political World added to scenario -/);
  assert.match(source, />Pause<\/button>/);
  assert.match(source, /Progress is saved as you go\. You can pause and continue later\./);
  assert.match(source, /width: `\$\{progressReadyPercent\}%`/);
  assert.doesNotMatch(source, /Cancel pauses the run/);
  assert.doesNotMatch(source, />Retry Deferred Targets</);
  assert.doesNotMatch(source, /stubborn target\(s\)/);
  assert.doesNotMatch(source, /AI call\(s\) total/);
});

test("Advanced PWv2 lets authors choose a uniform depth and protects checkpoint Resume", () => {
  const source = readFileSync(new URL("./PoliticalWorldGenerationPanel.jsx", import.meta.url), "utf8");
  assert.match(source, /Uniform depth \(all active polities\)/);
  assert.match(source, /Standard|Rich|Full/);
  assert.match(source, /uniformDepth/);
  assert.match(source, /setUniformDepth/);
  assert.match(source, /disabled=\{busy \|\| applying \|\| Boolean\(v2Checkpoint\)\}/);
  assert.match(source, /visibleCheckpoint\.generationSelection/);
});

test("whole-world generation shows current and accumulated elapsed time and an explicit larger grant",()=>{
  const panel=read("./PoliticalWorldGenerationPanel.jsx"),activity=read("./PoliticalGenerationActivity.jsx");
  assert.match(panel,/grantPoliticalWorldV2Calls\(v2Checkpoint, \{amount:v2GrantAmount\}\)/);
  assert.match(panel,/POLITICAL_WORLD_V2_CEILING_GRANT_OPTIONS\.map/);
  assert.match(panel,/timing=\{v2RunTiming\}/);
  assert.match(panel,/<GenerationTiming timing=\{v2Checkpoint\.generationTiming\}/);
  assert.match(activity,/Total elapsed/);
  assert.match(activity,/Current run/);
  assert.match(activity,/Last run/);
  assert.match(activity,/Earlier generation time was not recorded/);
});
