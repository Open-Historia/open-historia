/*! Open Historia — the Community tab's three views: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/community/communityScreen.test.js
//
// "The Community tab gets three options to browse: Scenarios, Flags and Mods"
// (the owner, 2026-12-03), behind a switcher styled as the game's segmented
// tabs; Scenarios is the tab as it was; Flags uses the flag menu's door and
// shares no SVG; Mods installs and updates, the Modding tab manages.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
const screen = read("./CommunityScreen.jsx");
const flags = read("./CommunityFlags.jsx");
const mods = read("./CommunityMods.jsx");
const library = read("../libraryBar.jsx");
const modding = read("../mods/ModdingScreen.jsx");

test("three views in the owner's order, remembered on the device, anything else ignored", async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  const { COMMUNITY_VIEWS, communityView, setCommunityView } = await import("../../../runtime/communityView.js");
  assert.deepEqual(COMMUNITY_VIEWS, ["scenarios", "flags", "mods"]);
  assert.equal(communityView(), "scenarios");
  setCommunityView("flags");
  assert.equal(communityView(), "flags");
  assert.equal(store.get("oh:community-view"), "flags");
  setCommunityView("anything");
  assert.equal(communityView(), "flags");
});

test("the switcher is one tab list: a pill slides to the open tab, the accent on its icon, grey otherwise, no gradient", () => {
  assert.match(screen, /role="tablist"/);
  assert.match(screen, /role="tab"/);
  assert.match(screen, /aria-selected=\{active\}/);
  assert.match(screen, /role="tabpanel"/);
  assert.match(screen, /ArrowRight/);
  assert.match(screen, /const ACCENT = "#2bc1f3";/);
  assert.match(screen, /var\(--oh-grey-selected/);
  // No underline and no boxed tab (the owner, 2026-12-07): the pill is the only mark, and it moves.
  assert.doesNotMatch(screen, /boxShadow/);
  assert.match(screen, /transform: `translateX\(\$\{pill\.left\}px\)`/);
  assert.match(screen, /still \? "none" : "transform 240ms/);
  // The open view slides in from the side its tab is on; Reduce motion leaves it still.
  assert.match(screen, /className=\{still \? undefined : VIEW_IN\[from\]\}/);
  assert.match(screen, /key=\{view\}/);
  for (const source of [screen, flags, mods]) assert.doesNotMatch(source, /gradient/i);
  // As wide as its tabs on a desktop, the whole width on a phone.
  assert.match(screen, /width: isMobile \? "100%" : "fit-content"/);
});

test("Scenarios is the Community tab as it was; the menu opens the screen", () => {
  assert.match(screen, /lazy\(\(\) => import\("\.\.\/communityHub\.jsx"\)\)/);
  assert.match(screen, /<CommunityPanel fullPage onPlay=\{onPlay\} \/>/);
  assert.match(library, /<CommunityScreen onOpenModding=\{\(\) => setActiveTab\("modding"\)\} onPlay=\{handleScenarioPlay\} \/>/);
});

test("Flags: Use goes through the flag menu's door; a flag is published as a flag file; no SVG is stored or shared", () => {
  assert.match(flags, /await setPolityFlag\(\{ polity: country, world, dataUrl: picture \}\)/);
  assert.match(flags, /publishFlagFile\(/);
  assert.match(flags, /designSvgForEditor\(file\.design\)/);
  assert.doesNotMatch(flags, /svgFlagDataUrl|image\/svg\+xml/);
});

test("Mods: browse, install and update here; the Modding tab manages and makes, and points here", () => {
  assert.match(mods, /fetchCommunityMods/);
  assert.match(mods, /"Update"/);
  assert.doesNotMatch(modding, /fetchCommunityMods|downloadCommunityMod/);
  assert.match(modding, /Find mods in the Community tab/);
  assert.match(library, /setCommunityView\("mods"\); setActiveTab\("community"\);/);
});
