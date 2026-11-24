import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = name => fs.readFileSync(new URL(name, import.meta.url), "utf8");
const drawer = read("./libraryBar.jsx");
const designer = read("./AdvancedScenarioDesigner.jsx");
const css = read("./advancedScenarioDesigner.css");

test("Advanced Designer opens only for scenario editing, using the existing draft and save door", () => {
  assert.match(drawer, /kind === "scenario" && advancedOpen\) return <AdvancedScenarioDesigner/);
  assert.match(drawer, /form=\{formState\} change=\{onChange\} coverUrl=\{coverUrl\} statsValue=\{statsValue\}/);
  assert.match(drawer, /onStatsChange=\{onStatsChange\} statsFailed=\{editorStatsFailed\}/);
  assert.match(drawer, /onSave=\{onSave\} onReturn=\{onReturnFromAdvanced\}/);
  assert.match(drawer, /onReturnFromAdvanced=\{\(\) => setAdvancedDesignerOpen\(false\)\}/);
  assert.match(drawer, /formDiffers\(editorStats, editorStatsSavedRef.current\)/);
  assert.doesNotMatch(designer, /saveScenario\(|uploadScenarioAsset\(|writeJson\(|localStorage/);
  assert.match(designer, /onChange=\{value => change\(key, value\)\}/);
  assert.match(designer, /disabled=\{busy \|\| saveBlocked \|\| !dirty\} onClick=\{onSave\}/);
});
test("Scenario identity is functional; Stats uses existing draft; unfinished workspaces are placeholders", () => {
  for (const key of ["name", "eyebrow", "subtitle", "description", "heroTitle", "heroSubtitle"]) {
    assert.ok(designer.includes('field("' + key + '"'), key);
  }
  assert.match(designer, /useState\("scenario"\)/);
  assert.match(designer, /<StatsSheetEditor value=\{value\} onChange=\{onChange\}/);
  assert.match(designer, /failed \? <div className="oh-ad-card" role="alert"/);
  assert.match(designer, /: <Placeholder page=\{page\} Icon=\{Icon\}/);
  assert.match(designer, /Lorem ipsum/);
  assert.match(designer, /Illustrative values only/);
  assert.match(designer, /Drag, resize and independent widget placement are not implemented/);
});
test("full-screen workspace uses theme chrome and responsive layout", () => {
  assert.match(css, /\.oh-ad-shell \{ position:fixed; inset:0;/);
  assert.match(css, /background:var\(--oh-grey-bg\); color:var\(--oh-grey-text\)/);
  assert.match(css, /@media\(max-width:650px\)/);
  assert.match(designer, /aria-modal="true"/);
  assert.match(designer, /e.key === "Escape" && !busy/);
  assert.match(drawer, /if \(advancedDesignerOpen\) \{ if \(isBusy\) return false; setAdvancedDesignerOpen\(false\); return false; \}/);
});
