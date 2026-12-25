/*! Open Historia — the page the main menu's mark opens: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/markPage.test.js
//
// "have the achievements and leaderboard pages be tabs in the page that appears
// when clicking the oh logo in the top left corner. make it so the default page
// is achievements now instead of the previous updates page, the previous
// updates page should be a seperate tab" (the owner, 2026-12-03).
//
// MarkPage.jsx is bundled with esbuild (what Vite compiles JSX with) and drawn
// to markup by react-dom/server, with and without a cloud to talk to.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");

const load = () => {
  const { buildSync } = require("esbuild");
  const { outputFiles } = buildSync({
    bundle: true,
    entryPoints: [fileURLToPath(new URL("./MarkPage.jsx", import.meta.url))],
    external: ["react", "react-dom"],
    format: "cjs",
    jsx: "automatic",
    // Stylesheets and pictures are the browser's; the markup does not need them.
    loader: { ".js": "jsx", ".jsx": "jsx", ".css": "empty", ".png": "empty", ".jpg": "empty", ".svg": "empty", ".webp": "empty", ".woff2": "empty" },
    logLevel: "silent",
    platform: "node",
    write: false,
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
  return module.exports;
};
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement: h } = require("react");

const page = load();
// The page's own tabs (the Achievements screen inside has tabs of its own).
const tabNames = (html) => [...html.matchAll(/id="oh-mark-tab-[a-z]+"[^>]*role="tab"[^>]*>([^<]+)</g)].map((match) => match[1]);

test("the mark's page opens on Achievements, with the Update history (and the Leaderboard, with a cloud) as its other tabs", () => {
  const html = renderToStaticMarkup(h(page.MarkPage, { onClose: () => {} }));
  assert.ok(tabNames(html).includes("Achievements"));
  assert.ok(tabNames(html).includes("Update history"));
  assert.equal(tabNames(html)[0], "Achievements", "Achievements comes first");
  assert.match(html, /aria-selected="true"[^>]*>Achievements</, "and is the tab it opens on");
  assert.match(html, /role="tabpanel"[^>]*aria-labelledby="oh-mark-tab-achievements"|aria-labelledby="oh-mark-tab-achievements"[^>]*role="tabpanel"/);
  assert.match(html, /aria-label="Close"/);
});

test("the Leaderboard is a tab only where the build has a cloud", () => {
  const source = read("./MarkPage.jsx");
  assert.match(source, /export const markPageTabs = \(\) => \(accountsOffered\(\) \? TABS : TABS\.filter\(\(tab\) => tab\.id !== "leaderboard"\)\);/);
  assert.match(source, /Object\.freeze\(\{ id: "achievements", label: "Achievements" \}\),\s+Object\.freeze\(\{ id: "leaderboard", label: "Leaderboard" \}\),\s+Object\.freeze\(\{ id: "updates", label: "Update history" \}\),/);
  // A test build has no cloud address, so the page shows two tabs.
  assert.deepEqual(page.markPageTabs().map((tab) => tab.id), ["achievements", "updates"]);
  const html = renderToStaticMarkup(h(page.MarkPage, { onClose: () => {} }));
  assert.deepEqual(tabNames(html), ["Achievements", "Update history"]);
});

test("the main menu's mark opens the page, and its rail no longer has Achievements or the Leaderboard", () => {
  const library = read("./libraryBar.jsx");
  assert.match(library, /const MarkPage = lazy\(\(\) => import\("\.\/MarkPage\.jsx"\)\);/);
  assert.doesNotMatch(library, /id: "achievements", label: "Achievements"|id: "leaderboard", label: "Leaderboard"/);
  assert.doesNotMatch(library, /activeTab === "achievements"|activeTab === "leaderboard"|UpdateHistory/);
  // The rail's mark and a phone's both open it.
  assert.match(library, /<MenuRail activeTab=\{activeTab\} onOpenMark=\{\(\) => setMarkOpen\(true\)\}/);
  assert.match(library, /aria-label=\{markLabel\(\)\} className="oh-tap" onClick=\{\(\) => setMarkOpen\(true\)\}/);
  // From the Leaderboard, Account closes the page and opens the Account page.
  assert.match(library, /onOpenAccount=\{accountsOffered\(\) \? \(\) => \{ setMarkOpen\(false\); setActiveTab\("account"\); \} : undefined\}/);
});

test("Escape closes the page, but not while an update's banners are open over it", () => {
  const source = read("./MarkPage.jsx");
  // Driven by keys and Back in markPageKeys.test.js; here, the wiring.
  assert.match(source, /if \(viewing\) return undefined;\s+const onKey = \(event\) => \{\s+if \(event\.key === "Escape" && !event\.defaultPrevented\) onClose\?\.\(\);/);
  assert.match(source, /useBackToClose\(true, onClose\);\s+useBackToClose\(Boolean\(viewing\), \(\) => setViewing\(null\)\);/);
  assert.match(source, /\{shown === "updates" && <UpdateTimeline onView=\{setViewing\} \/>\}/);
  assert.match(source, /\{viewing && <UpdateNotice onClose=\{\(\) => setViewing\(null\)\} updates=\{\[viewing\]\} \/>\}/);
});

test("the page is grey like the menu: no purple, no gradient", () => {
  const source = read("./MarkPage.jsx");
  assert.doesNotMatch(source, /gradient\(/i);
  assert.doesNotMatch(source, /#(?:8a2be2|9370db|800080|7b68ee|6a5acd|3c3a52)\b/i);
});
