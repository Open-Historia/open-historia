import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.resolve(here, relative), "utf8");

test("scenario Politics editor exposes premade canonical institution and logo authoring", () => {
  const designer = read("./AdvancedScenarioDesigner.jsx");
  const panel = read("./InstitutionAuthoringPanel.jsx");
  const core = read("../../runtime/institutionAuthoring.js");

  assert.match(designer, /politicsTab==="institutions"&&<InstitutionAuthoringPanel[^>]*details=\{details\}/);
  assert.match(panel, /Create institutions that already exist when the scenario begins/);
  assert.match(panel, /worldPatch:\s*\{\s*institutions:/);
  assert.match(panel, /Upload small logo/);
  assert.match(panel, /BUILTIN_INSTITUTION_LOGOS/);
  assert.match(panel, /optionStyle/);
  assert.match(panel, /<option key=\{kind\} style=\{optionStyle\}/);
  assert.match(core, /normalizeInstitutionRecord/);
  assert.match(core, /membersText/);
});


test("designer institution dossier retains native draft ownership and existing authoring fields", () => {
  const panel = read("./InstitutionAuthoringPanel.jsx");
  const dossier = read("./DesignerInstitutionProfile.jsx");
  assert.match(panel, /designer\?<DesignerInstitutionProfile/);
  assert.match(panel, /worldPatch:\s*\{\s*institutions:/);
  assert.match(panel, /upsertScenarioInstitution\(world, draft\)/);
  assert.match(dossier, /data-designer-institution-profile="true"/);
  assert.match(dossier, /<DossierField label="Founded"[^>]+kind="date"/);
  assert.match(dossier, /<PolityMultiPicker allowUnlisted/);
  assert.match(dossier, /data-institution-unmatched-members="true"/);
  assert.match(dossier, /edit\("membersText",e.target.value\)/);
  assert.match(dossier, /BUILTIN_INSTITUTION_LOGOS/);
  assert.match(dossier, /onClick=\{\(\)=>removeMember\(name\)\}/);
  assert.doesNotMatch(dossier, /saveScenario|uploadScenarioAsset|normalizeInstitutionRecord/);
});
