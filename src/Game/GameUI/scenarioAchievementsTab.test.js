/*! Open Historia — the Workshop's Achievements tab, wired: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/scenarioAchievementsTab.test.js
//
// The Achievements tab first shipped to a real browser with no label, and its
// button read "achievements": every tab must have a name of its own. Since the
// scenario editor became the Scenario Designer (AdvancedScenarioDesigner.jsx),
// a scenario's Achievements and Mods are tabs of its Overview, each named in
// the tab list itself and each opening its panel.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("./libraryBar.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const designer = fs.readFileSync(new URL("./AdvancedScenarioDesigner.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("every tab the scenario designer's Overview shows has a name and a page; Achievements and Mods are among them", () => {
  const listed = designer.match(/page\.key==="scenario"&&<WorkspaceTabs tabs=\{(\[\[[^\n]*?\]\])\}/)?.[1];
  assert.ok(listed, "the Overview's tab list is found");
  const tabs = JSON.parse(listed);
  for (const [key, label] of tabs) {
    assert.match(key, /^[a-z]+$/);
    assert.ok(typeof label === "string" && label && label !== key, `${key} has a name of its own`);
    assert.ok(designer.includes(`overviewTab==="${key}"`), `${key} opens a page`);
  }
  const names = Object.fromEntries(tabs);
  assert.equal(names.achievements, "Achievements");
  assert.equal(names.mods, "Mods");
  // Each is part of the scenario's form, so the designer's own Save writes it.
  assert.match(designer, /<ScenarioAchievementsPanel countryOptions=\{countryOptions\} details=\{details\} formState=\{form\} statsValue=\{statsValue\}\s+value=\{form\.achievements\?\?\[\]\} onChange=\{next=>recordField\("achievements",next,/);
  assert.match(designer, /<ScenarioModsPanel details=\{details\} value=\{form\.scenarioMods\?\?\[\]\} onChange=\{next=>recordField\("scenarioMods",next,/);
});

test("the tab saves the scenario's achievements with their format and version", () => {
  assert.match(source, /achievements: scenarioAchievementsRecord\(editorState\.achievements\)/);
});
