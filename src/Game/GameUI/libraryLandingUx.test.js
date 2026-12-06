/*! Open Historia — library landing-page UX architecture © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/libraryLandingUx.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("./libraryBar.jsx", import.meta.url), "utf8");

test("desktop library chrome stays grouped and uses named icon actions", () => {
  assert.match(source, /const APP_SHELL_MAX_WIDTH = "3000px"/);
  assert.doesNotMatch(source, /const APP_SHELL_MAX_WIDTH = "1760px"/);
  for (const kind of ["settings", "refresh", "import"]) {
    assert.match(source, new RegExp(`case "${kind}":`));
  }
  // Settings is at the foot of the main menu's rail, by name, on a wide screen.
  assert.match(source, /<ButtonIcon kind="settings" size=\{MENU_RAIL_ICON\} \/>\s*<span>Settings<\/span>/);
  assert.match(source, /icon: "refresh", label: "Refresh"/);
  assert.match(source, /icon: "import", label: "Import Game"/);
  assert.match(source, /icon: "import", label: "Import Scenario"/);
  assert.doesNotMatch(source, /Import game/);
});

test("library landing uses one meaningful browse collection instead of duplicate sort shelves", () => {
  // A shelf's heading can carry an action (Recently deleted's Empty), and
  // keeps its divider.
  assert.match(source, /const MenuRow = \(\{ action, children, description, emptyText, icon, title, layout = "grid" \}\) =>/);
  assert.match(source, /<div style=\{\{ background: "var\(--oh-ui-line, rgba\(255,255,255,0\.08\)\)", flex: 1, height: 1 \}\} \/>/);
  assert.match(source, /const LibraryCollection = \(\{ children, controls, description, emptyText, title, kind = "scenario" \}\) =>/);
  assert.match(source, /const LIBRARY_GRID_TEMPLATE = "repeat\(auto-fill, minmax\(min\(100%, 16\.5rem\), 1fr\)\)"/);
  assert.match(source, /gridTemplateColumns: LIBRARY_GRID_TEMPLATE/);
  assert.doesNotMatch(source, /LIBRARY_GRID_MAX_WIDTH/);
  assert.ok((source.match(/<section style=\{\{ marginBottom: isMobile \? "1\.75rem"/g) || []).length >= 2);
  assert.match(source, /lastPlayedGames\.slice\(0,1\)/);
  assert.match(source, /title="Continue Playing"/);
  assert.match(source, /title="Campaign library"/);
  assert.match(source, /title="Recently Used"/);
  assert.match(source, /title="Scenario Library"/);
  assert.doesNotMatch(source, /title="Most Played"/);
  assert.doesNotMatch(source, /title="Last Updated"/);
  // Recently deleted stays under both libraries.
  assert.match(source, /<RecentlyDeletedRow kind="game" onChanged=\{refreshTrash\} trash=\{trash\} \/>/);
  assert.match(source, /<RecentlyDeletedRow kind="scenario" onChanged=\{refreshTrash\} trash=\{trash\} \/>/);
});

test("games and scenarios expose search, filters and in-place sorting", () => {
  assert.match(source, /aria-label="Search games"/);
  assert.match(source, /\[['"]active['"], ['"]Active['"]\]/);
  assert.match(source, /<option value="turns">Most turns<\/option>/);
  assert.match(source, /aria-label="Search scenarios"/);
  assert.match(source, /\[['"]community['"], ['"]Community['"]\]/);
  assert.match(source, /<option value="updated">Recently updated<\/option>/);
});


test("artwork is readable without darkening it for overlaid metadata",()=>{
  assert.match(source,/const COVER_TINT = "inset 0 0 0 100vmax rgba\(4,6,12,0\.08\)"/);
  assert.equal(source.split("boxShadow: COVER_TINT,").length-1,2);
  assert.match(source,/className="oh-menu-scenario-body">[\s\S]*?<h3 title=\{scenario.heroTitle\|\|scenario.name\}/);
  assert.match(source,/className="oh-menu-campaign-identity">[\s\S]*?<h3>\{game.country \|\| "No player country"\}/);
  const css=fs.readFileSync(new URL("./mainMenuV2.css",import.meta.url),"utf8");
  assert.match(css,/\.oh-menu-game-card,\.oh-menu-scenario-card \{[^}]*background:var\(--oh-ui-surface/);
  assert.match(css,/\.oh-menu-campaign-identity h3,\.oh-menu-scenario-body h3 \{[^}]*color:var\(--oh-ui-text/);
  assert.doesNotMatch(source,/className="oh-menu-game-overlay"/);
});

test("game and scenario actions use the same compact icon vocabulary", () => {
  for (const kind of ["play", "archive", "edit", "clone", "update", "menu"]) {
    assert.match(source, new RegExp(`case "${kind}":`));
  }
  assert.match(source, /<ButtonIcon kind="archive" \/> \{game\.archived \? "Unarchive" : "Archive"\}/);
  assert.match(source, /<ButtonIcon kind="edit" \/> Edit/);
  assert.match(source, /<ButtonIcon kind="clone" \/> Clone Scenario/);
});

test("a scenario's Update shows that it is working, and takes no second press", () => {
  // The card's button turns a ring and says "Updating…" while the post's file
  // is downloaded and put in place; before, it showed nothing and was pressed
  // again, which downloaded and replaced the scenario again.
  assert.match(source, /case "working":/);
  assert.match(source, /<svg aria-hidden="true" className="oh-working-ring" \{\.\.\.common\}>/);
  assert.match(source, /\? <><ButtonIcon kind="working" \/> Updating…<\/>/);
  assert.match(source, /aria-busy=\{updating \|\| undefined\}/);
  assert.match(source, /disabled=\{updating\}/);
  // The same scenario can sit on both shelves (Recently Used and the Scenario
  // Library): every card of it is told.
  assert.equal(source.match(/onUpdate=\{handleScenarioUpdate\}/g)?.length, 2);
  assert.equal(source.match(/updating=\{updatingScenarioIds\.has\(scenario\.id\)\}/g)?.length, 2);
  assert.equal(source.match(/updateNote=\{scenarioUpdateNotes\.get\(scenario\.id\) \?\? ""\}/g)?.length, 2);
  // Which ones are updating is kept outside the component (a game started
  // meanwhile remounts it), a second press starts nothing, and a failed
  // update gives the button back.
  assert.match(source, /^const scenarioUpdates = createWorkInProgress\(\);$/m);
  assert.match(source, /if \(!post\?\.bundleUrl \|\| !scenarioUpdates\.begin\(scenario\.id\)\) return;/);
  // In `finally`, so a failure gives the button back too; with what the update
  // left to say, which the card shows (workInProgress.test.js).
  assert.match(source, /\} finally \{\s+setIsBusy\(false\);\s+scenarioUpdates\.end\(scenario\.id, outcome\);\s+\}/);

  // The ring's turn is the loading logo's; reduced motion stops every
  // animation with one rule, so the ring stays still and the label says it.
  const styles = fs.readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.oh-working-ring \{\s+animation: oh-logo-spin 0\.7s linear infinite;\s+\}/);
  assert.match(styles, /@keyframes oh-logo-spin \{/);
  assert.match(
    styles,
    /@media \(prefers-reduced-motion: reduce\) \{\s+\*,\s+\*::before,\s+\*::after \{\s+animation-duration: 0\.01ms !important;\s+animation-iteration-count: 1 !important;/,
  );
});

test("a copy downloaded the old way asks for its Update in the open, and an edited one is asked before it is replaced", () => {
  // The link of a copy downloaded before the hub checked its files names no
  // release (runtime/hubPosts.js hubUpdateReason: "unchecked"). Its card says
  // why it should be updated where it can be read, not only in a tooltip, in
  // the Recently Used row and in the library's grid.
  assert.match(source, /^const UPDATE_UNCHECKED_NOTE = "This copy was downloaded before the community hub started checking its files\. [^"]+";$/m);
  assert.match(source, /\{updateReason === "unchecked" && !updating && \(/);
  assert.match(source, /<span style=\{\{ flex: "1 1 10rem" \}\}>\{UPDATE_UNCHECKED_NOTE\}<\/span>/);
  assert.equal(source.match(/updateReason=\{scenarioUpdateReason\(scenario\)\}/g)?.length, 2);
  assert.match(source, /const scenarioUpdateReason = \(scenario\) =>\s+hubUpdateReason\(scenario, scenario\.hubOrigin \? hubPostById\?\.\[scenario\.hubOrigin\.postId\] : null\);/);
  // The posts are looked up for every scenario from the hub, edited or not.
  assert.match(source, /activeTab !== "scenarios" \|\| !scenarios\.some\(\(entry\) => entry\.hubOrigin\)\) return undefined;/);

  // An unedited copy's Update takes New Game's place, as it always has. An
  // edited copy keeps New Game, and its Update is a button of its own beside
  // the reason: it replaces the player's changes.
  assert.match(source, /const updateIsPrimary = updateAvailable && !scenario\.hubOrigin\?\.editedAt;/);
  assert.match(source, /onClick=\{\(\) => \(updateIsPrimary \? onUpdate\(scenario\) : onPlay\(scenario\)\)\}/);
  assert.match(source, /\{!updateIsPrimary && \(\s+<button\s+className="oh-tap-row"\s+onClick=\{\(\) => onUpdate\(scenario\)\}/);

  // That press only opens the question. It is asked in the library's own
  // prompt, not window.confirm, and nothing but its first button updates.
  const update = source.slice(source.indexOf("const handleScenarioUpdate = "), source.indexOf("// ---- suggested changes"));
  assert.match(update, /if \(post\?\.bundleUrl && scenario\.hubOrigin\?\.editedAt && !replaceEdits\) \{\s+setReplaceEditsTarget\(\{ scenario, post \}\);\s+return;\s+\}/);
  assert.doesNotMatch(update, /window\.confirm/);
  assert.ok(update.indexOf("setReplaceEditsTarget({ scenario, post })") < update.indexOf("scenarioUpdates.begin(scenario.id)"), "asked before anything is downloaded");
  const question = source.slice(source.indexOf("<Presence open={Boolean(replaceEditsTarget)}"), source.indexOf("ref={importScenarioInputRef}"));
  assert.match(question, />Replace your changes\?<\/div>/);
  assert.match(question, /your changes to it will be lost/);
  assert.match(question, /role="dialog"/);
  assert.match(question, /setReplaceEditsTarget\(null\);\s+handleScenarioUpdate\(pending\.scenario, \{ post: pending\.post, replaceEdits: true \}\);/);
  assert.equal(question.match(/handleScenarioUpdate\(/g)?.length, 1, "one way to say yes");
  assert.match(question, /onClick=\{\(\) => setReplaceEditsTarget\(null\)\}\s+style=\{touchFit\(\{ \.\.\.themeButtonStyle, minHeight: "2\.6rem" \}, touch\)\}\s+type="button"\s+>\s+Not now\s+</);
  assert.match(source, /useBackToClose\(Boolean\(replaceEditsTarget\), \(\) => setReplaceEditsTarget\(null\)\);/);
  // A drawer open on the scenario is loaded again, so its Save cannot write
  // the form it held over the hub's file.
  assert.match(update, /await updateScenarioFromBundle\(scenario\.id, bundle\);[\s\S]*?if \(editorScenarioIdRef\.current === scenario\.id && !await openScenarioEditor\(scenario\.id,\{initialTab:"sharing"\}\)\) \{/);

  // Every link the game makes is stamped where the file is downloaded
  // (hubPosts.js downloadHubScenario), with the checked copy it came from:
  // Update and Import & play here, Import in the Community tab.
  const hub = fs.readFileSync(new URL("./communityHub.jsx", import.meta.url), "utf8");
  assert.equal(source.match(/await downloadHubScenario\(/g)?.length, 2);
  assert.equal(hub.match(/await downloadHubScenario\(/g)?.length, 1);
  for (const text of [source, hub]) assert.doesNotMatch(text, /\.hubOrigin = |downloadHubBundle/);

  // The Community tab's badge says the same of such a copy.
  assert.match(hub, /unchecked: \{ label: "Update available", title: "Your copy was downloaded before the hub started checking its files\. Update it from the Scenarios tab\." \},/);
  assert.match(hub, /const update = status === "update" \|\| status === "unchecked";/);
});

test("Import & play says in its own prompt why the map could not be fetched", () => {
  // No editor is open behind the missing-map prompt, and the editor's error
  // was the only place the reason went: a press that failed showed nothing.
  const importPlay = source.slice(source.indexOf("const handleMissingScenarioImport = "), source.indexOf("const handleCreateScenario = "));
  assert.match(importPlay, /setMissingScenarioError\(""\);\s+setIsBusy\(true\);/, "a new try starts clean");
  assert.match(importPlay, /\} catch \(nextError\) \{\s+setMenuOpen\(true\);\s+setEditorError\(nextError\.message\);\s+setMissingScenarioError\(nextError\.message\);/);
  assert.match(source, /\{missingScenarioError && \(\s+<div role="alert"[^>]*>\s+\{missingScenarioError\}\s+<\/div>\s+\)\}/);
  assert.match(source, /setMissingScenarioError\(""\);\s+setMissingScenarioGame\(game\);/, "and so does the prompt, opened for another game");
});

test("Suggest changes on a copy whose original is gone says to update first, and can", () => {
  const card = fs.readFileSync(new URL("./ScenarioSuggestions.jsx", import.meta.url), "utf8");
  // Asked of the hub's index before anything is downloaded, so what the
  // player reads is what to do, not a download that failed.
  assert.match(card, /if \(hubOriginalGone\(\{ bundleUrl, release \}, hubIndex\)\) \{[\s\S]{0,300}?setPhase\("outdated"\);\s+return;\s+\}\s+(?:\/\/[^\n]*\n\s+)*const \[base, current\] = await Promise\.all\(\[downloadHubBundle\(bundleUrl, \{ update: true \}\), exportScenarioBundle\(scenario\.id\)\]\);/);
  assert.match(card, /\{phase === "outdated" && \(/);
  assert.match(card, /Update the scenario first, then make your changes and suggest them\./);
  // The Update is offered there only while the post is still on the hub.
  assert.match(card, /const canUpdate = phase === "outdated" && Boolean\(hubPost && onUpdate\);/);
  assert.match(card, /\{canUpdate && \(\s+<button type="button" className="oh-tap-row" onClick=\{\(\) => onUpdate\(hubPost\)\}/);
  assert.match(card, /"The community hub no longer offers this scenario, so changes to it cannot be suggested\."/);
  // The library runs it as any other Update, with the post the dialog found:
  // one of an edited copy asks first, like a press on its card.
  assert.match(source, /onUpdate=\{\(post\) => \{\s+const scenario = scenarioById\(suggestTarget\);\s+setSuggestTarget\(null\);\s+handleScenarioUpdate\(scenario, \{ post \}\);\s+\}\}/);
});

test("a scenario can be unlinked from a community post, never linked to one", () => {
  const card = fs.readFileSync(new URL("./ScenarioSuggestions.jsx", import.meta.url), "utf8");
  for (const [name, text] of [["libraryBar.jsx", source], ["ScenarioSuggestions.jsx", card]]) {
    assert.doesNotMatch(
      text,
      /link\s?post|postIdFromInput|linkOpen|postInput|linkError|link my post|link your post|link it again|link it by/i,
      `${name} offers no way to link a post`,
    );
  }
  // The two Unlinks stay, each writes a null, and each confirm says it is for good.
  assert.match(card, />\s+Unlink from the community post\s+</);
  assert.match(card, />\s+Unlink the post\s+</);
  const handler = (name, next) => source.slice(source.indexOf(`const ${name} = `), source.indexOf(`const ${next} = `));
  const unlinkOrigin = handler("handleUnlinkOrigin", "handleForgetPost");
  const unlinkPost = handler("handleForgetPost", "handleRefreshSuggestions");
  assert.match(unlinkOrigin, /saveScenario\(scenario\.id, \{ hubOrigin: null \}\)/);
  assert.match(unlinkPost, /saveScenario\(scenario\.id, \{ hubPublished: null \}\)/);
  for (const text of [unlinkOrigin, unlinkPost]) assert.match(text, /window\.confirm\("[^"]*cannot be undone[^"]*"\)/);
  // Nothing in the interface writes a link: the only hubOrigin a scenario
  // write carries is that null, and a post's own record is written by Publish
  // and by the checks for suggestions, which skip what was unlinked.
  assert.deepEqual(source.match(/saveScenario\([^)]*hubOrigin[^)]*\)/g), ["saveScenario(scenario.id, { hubOrigin: null })"]);
  assert.equal(source.match(/unlinked: scenario\.hubUnlinked,/g)?.length, 2, "both checks for suggestions");
  // Publish keeps a scenario's key only while its record lives: unlinked, the
  // record is gone, so the next post carries a new key and the old one is
  // never found by it.
  const hub = fs.readFileSync(new URL("./communityHub.jsx", import.meta.url), "utf8");
  assert.match(hub, /const publishKey = scenario\.hubPublished\?\.key \|\| newPublishKey\(\);/);
});

test("the UI refresh intentionally leaves the decorative page background for later", () => {
  assert.doesNotMatch(source, /midnight_compass_world_map|landing.*background.*url|world_map\.png/i);
});

// "Restyle this ui so the tabs that are currently on top appear as semi square
// buttons on a menu on the left side of the screen. restyle all 4 main menu
// pages to fit better like this." (the owner, 2026-10-14)
test("STATS8 desktop menu uses balanced themed page tiles and compact utilities", () => {
  assert.match(source, /const MENU_TABS = Object\.freeze\(\[\s+Object\.freeze\(\{ id: "games", label: "Games" \}\),\s+Object\.freeze\(\{ id: "scenarios", label: "Scenarios" \}\),\s+Object\.freeze\(\{ id: "community", label: "Community" \}\),\s+Object\.freeze\(\{ id: "lobbies", label: "Lobbies" \}\),\s+\]\);/);
  const rail = source.slice(source.indexOf("const railButtonStyle = "), source.indexOf("// On a touch screen .oh-tap"));
  const css = fs.readFileSync(new URL("./mainMenuV2.css", import.meta.url), "utf8");
  // Utilities retain compact labelled rows; page navigation uses themed tiles.
  assert.match(rail, /borderRadius: "7px",/);
  assert.match(rail, /flexDirection: "row",/);
  assert.match(rail, /minHeight: "2\.6rem",/);
  assert.match(rail, /width: "100%",/);
  assert.match(source, /const MENU_RAIL_WIDTH = "10\.5rem"/);
  assert.match(source, /const MENU_TILE_ICON = 24/);
  assert.match(rail, /className="oh-menu-rail-pages"/);
  assert.match(rail, /className="oh-tap-row oh-menu-rail-tile"/);
  assert.match(css, /\.oh-menu-rail-pages\s*\{[^}]*margin-block:auto/);
  assert.match(css, /\.oh-menu-rail-tile\s*\{[^}]*flex-direction:column[^}]*min-height:4\.7rem[^}]*background:var\(--oh-ui-surface/);
  assert.match(css, /\.oh-menu-rail-tile\[aria-current="page"\]\s*\{[^}]*var\(--oh-ui-active[^}]*var\(--oh-ui-accent[^}]*var\(--oh-ui-text/);
  assert.match(css, /@media \(max-height:700px\)[^\n]*min-height:3\.6rem/);
  assert.match(rail, /overflowY: "auto"/);
  assert.match(rail, /var\(--oh-ui-accent,/);
  assert.doesNotMatch(rail.slice(0, rail.indexOf("const MenuRail = ")), /999px/, "no pill among the rail's buttons");
  // One per page, each with its own icon, the open one marked as the current page.
  assert.match(rail, /\{MENU_TABS\.map\(\(tab\) => \(\s+<button\s+key=\{tab\.id\}\s+aria-current=\{activeTab === tab\.id \? "page" : undefined\}/);
  assert.match(rail, /<ButtonIcon kind=\{tab\.id\} size=\{MENU_TILE_ICON\} \/>/);
  for (const kind of ["games", "scenarios", "community", "lobbies"]) assert.match(source, new RegExp(`case "${kind}":`));
  // The mark and the name at its head, Settings at its foot.
  assert.ok(rail.indexOf("Open Historia") < rail.indexOf("MENU_TABS.map"));
  assert.ok(rail.indexOf("MENU_TABS.map") < rail.indexOf("<span>Settings</span>"));
  assert.ok(rail.indexOf("MENU_TABS.map") < rail.indexOf("<span>AI debug console</span>"));
  assert.match(rail, /className="oh-tap oh-menu-rail-brand"/);
  assert.match(rail, /onClick=\{onOpenHistory\}/);
  // Grey, as every control on these screens.
  assert.doesNotMatch(rail, /#2bc1f3|rgba\(43, ?193, ?243/i);
});

test("each page has a header of its own on a wide screen: its name and its actions; a phone keeps the row of pages", () => {
  const menu = source.slice(source.indexOf("{/* The Main Menu: a full page over everything in-game."), source.indexOf("<EditorDrawer"));
  assert.match(menu, /flexDirection: isMobile \? "column" : "row",/);
  assert.match(menu, /<MenuRail activeTab=\{activeTab\} onOpenHistory=\{\(\) => setHistoryOpen\(true\)\} onOpenSettings=\{onOpenSettings\} onOpenDebugConsole=\{onOpenDebugConsole\} onTab=\{setActiveTab\} \/>/);
  assert.match(menu, /<h1 style=\{\{[^}]*\}\}>\s+\{MENU_TABS\.find\(\(tab\) => tab\.id === activeTab\)\?\.label \?\? ""\}\s+<\/h1>/);
  assert.match(menu, /\{tabActions\.map\(\(\{ icon, label, run, disabled, primary \}\) => \(/);
  // A phone: the pages across the top, the actions heading the page by name.
  // A phone's header stands on a solid backdrop, so its row of pages reads over the library scrolling under it.
  assert.match(menu, /\{isMobile \? \(\s+<div style=\{\{ background: "var\(--oh-ui-overlay-strong, rgba\(15,15,17,0\.92\)\)", backdropFilter: "blur\(14px\)", borderBottom: "1px solid rgba\(255,255,255,0\.08\)", flexShrink: 0 \}\}>/);
  assert.match(menu, /\{isMobile && \(typeof onOpenSettings === "function" \|\| typeof onOpenDebugConsole === "function" \|\| tabActions\.length > 0\) && \(/);
  // The Lobbies page reads from the left edge like the others; the Community
  // page's controls stay together on the right of its help.
  const lobbies = fs.readFileSync(new URL("../../multiplayer/ui/LobbiesTab.jsx", import.meta.url), "utf8");
  assert.match(lobbies, /maxWidth: "62rem", margin: "0" \}\}/);
  const hub = fs.readFileSync(new URL("./communityHub.jsx", import.meta.url), "utf8");
  assert.match(hub, /flex: "1 1 20rem", fontSize: "0\.78rem", lineHeight: 1\.5, minWidth: 0/);
  assert.match(hub, /justifyContent: "flex-end", marginLeft: "auto" \}\}>\s+<button/);
  assert.match(hub, /className="oh-hub-filter-bar"[\s\S]*?aria-label="Search community scenarios"[\s\S]*?aria-label="From"[\s\S]*?aria-label="To"/);
  assert.match(menu, /className="oh-main-menu-scroll"/);
  assert.match(source,/icon: "create", label: "Create Scenario", run: handleCreateScenario, disabled: isBusy, primary: true/);
  assert.doesNotMatch(source,/const CreateScenarioTile = /);
});

test("scrollbars are thin and dark everywhere, and a hidden one stays hidden", () => {
  const styles = fs.readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
  assert.match(styles, /:root \{\s+scrollbar-color: rgba\(255, 255, 255, 0\.16\) transparent;\s+\}/);
  assert.match(styles, /\* \{\s+scrollbar-width: thin;\s+\}/);
  assert.match(styles, /\*:hover \{\s+scrollbar-color: rgba\(255, 255, 255, 0\.28\) transparent;\s+\}/);
  assert.match(styles, /@supports not \(scrollbar-color: auto\) \{\s+::-webkit-scrollbar \{/);
  // No white thumb anywhere in the stylesheet.
  assert.doesNotMatch(styles, /scrollbar-color: (?:#fff|white|rgba\(255, ?255, ?255, ?(?:0\.[5-9]|1)\))/i);
});
