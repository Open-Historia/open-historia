/*! Open Historia — the Workshop's Achievements tab, wired: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/scenarioAchievementsTab.test.js
//
// The scenario editor names each of its sections in three tables (its label,
// its blurb, its icon) besides the list of sections it shows. The Achievements
// tab first shipped to a real browser with no label, and its button read
// "achievements": every section the editor shows must have all three.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("./libraryBar.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");

const tableKeys = (name) => {
  const start = source.indexOf(`const ${name} = `);
  assert.ok(start >= 0, `${name} is defined`);
  // The table ends at the first line that closes it ("};" or "});").
  const ends = ["\n};", "\n});"].map((close) => source.indexOf(close, start)).filter((at) => at > start);
  const body = source.slice(start, Math.min(...ends));
  return new Set([...body.matchAll(/^\s+([a-z]+):/gm)].map((match) => match[1]));
};

test("every section the scenario editor shows has a label, a blurb and an icon", () => {
  const listed = source.match(/\? \["overview", [^\]]+\]/)?.[0];
  assert.ok(listed, "the scenario's section list is found");
  const sections = [...listed.matchAll(/"([a-z]+)"/g)].map((match) => match[1]);
  assert.ok(sections.includes("achievements"), "the Achievements tab is listed");
  const labels = tableKeys("editorSectionLabels");
  const blurbs = tableKeys("EDITOR_SECTION_BLURBS");
  const icons = source.slice(source.indexOf("const EditorSectionIcon"), source.indexOf("const editorNavButtonStyle"));
  for (const section of sections) {
    assert.ok(labels.has(section), `${section} has a label`);
    assert.ok(blurbs.has(section), `${section} has a blurb`);
    assert.match(icons, new RegExp(`\\b${section}: <`), `${section} has an icon`);
  }
  assert.match(source, /achievements: "Achievements",/);
});

test("the tab saves the scenario's achievements with their format and version", () => {
  assert.match(source, /achievements: scenarioAchievementsRecord\(editorState\.achievements\)/);
});
