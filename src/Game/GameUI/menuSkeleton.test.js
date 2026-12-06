/*! Open Historia — the main menu's skeletons: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/menuSkeleton.test.js
//
// "when loading a menu page, it shouldnt say loading, it should show outlines
// of where all the games/scenarios go with a glimmer animation (like youtube
// loading does)" (the owner, 2026-10-14).
//
// The outlines are rendered here as the page renders them: menuSkeleton.jsx
// compiled with esbuild (what Vite compiles JSX with) and drawn to markup by
// react-dom/server.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8");

const skeleton = (() => {
  const { transformSync } = require("esbuild");
  const { code } = transformSync(read("./menuSkeleton.jsx"), { loader: "jsx", jsx: "automatic", format: "cjs" });
  const module = { exports: {} };
  new Function("require", "module", "exports", code)(require, module, module.exports);
  return module.exports;
})();
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement: h } = require("react");

const render = (component, props) => renderToStaticMarkup(h(component, props));
const count = (html, text) => html.split(text).length - 1;
// What is on the screen: the markup without the line only a screen reader reads.
const seen = (html) => html.replace(/<span class="oh-visually-hidden">[^<]*<\/span>/g, "").replace(/<[^>]+>/g, "");
const unseen = (html) => [...html.matchAll(/<span class="oh-visually-hidden">([^<]*)<\/span>/g)].map((match) => match[1]);

const libraryBar = read("./libraryBar.jsx");
const hub = read("./communityHub.jsx");
const constant = (source, name) => new RegExp(`const ${name} = "([^"]+)";`).exec(source)?.[1];
const SHELF = constant(libraryBar, "SHELF_CARD_WIDTH");
const COMMUNITY_GRID = constant(hub, "COMMUNITY_GRID_TEMPLATE");

test("loading outlines match compact campaign rows and artwork-first scenario cards", () => {
  const games = render(skeleton.MenuCardSkeletons,{count:8,kind:"game",width:SHELF});
  assert.equal(count(games,'aria-hidden="true" class="oh-skeleton oh-menu-campaign-row"'),8);
  assert.equal(count(games,"height:2.6rem"),8);
  assert.equal(count(games,"height:2rem"),8);
  const scenarios = render(skeleton.MenuCardSkeletons,{count:3,kind:"scenario",width:SHELF});
  assert.equal(count(scenarios,'aria-hidden="true" class="oh-skeleton oh-menu-scenario-card"'),3);
  assert.equal(count(scenarios,"aspect-ratio:16 / 9"),3);
  assert.equal(count(scenarios,'class="oh-menu-scenario-body"'),3);
  for(const html of [games,scenarios])assert.equal(seen(html).trim(),"");
});
test("real pages and loading outlines share the same new layout classes",()=>{
  const css=read("./mainMenuV2.css");
  assert.match(libraryBar,/oh-menu-resume-card/);
  assert.match(libraryBar,/oh-menu-campaign-row/);
  assert.match(libraryBar,/oh-menu-scenario-card/);
  assert.match(libraryBar,/oh-menu-scenario-grid/);
  assert.match(css,/\.oh-menu-campaign-list-header,\.oh-menu-campaign-row \{ display:grid;grid-template-columns:var\(--campaign-cols\)/);
  assert.match(css,/\.oh-menu-scenario-cover \{[^}]*aspect-ratio:16\/9/);
  assert.match(hub,/aspectRatio: "16 \/ 9",/);
  assert.match(hub,/className="oh-hub-browse"[^>]*gridTemplateColumns: COMMUNITY_GRID_TEMPLATE/);
  assert.match(hub,/className="oh-hub-editorial-body"/);
  const lobbies=read("../../multiplayer/ui/LobbiesTab.jsx");
  assert.match(lobbies,/borderRadius: "10px",\s+padding: "1\.2rem 1\.3rem",/);
  assert.match(lobbies,/<div style=\{\{ display: "grid", gap: "1\.1rem", maxWidth: "62rem", margin: "0" \}\}>/);
});
test("Community loading keeps 16:9 art and actual toolbar geometry",()=>{
  const html=render(skeleton.CommunitySkeleton,{count:6,gridTemplate:COMMUNITY_GRID,label:"Loading community scenarios…"});
  assert.match(html,/^<div role="status"><span class="oh-visually-hidden">Loading community scenarios…<\/span><div aria-hidden="true">/);
  assert.ok(html.includes("grid-template-columns:"+COMMUNITY_GRID));
  assert.equal(count(html,'class="oh-skeleton"'),6);
  assert.equal(count(html,"aspect-ratio:16 / 9"),6);
  assert.equal(count(html,'class="oh-hub-editorial-body"'),6);
  const whole=render(skeleton.CommunitySkeleton,{count:2,gridTemplate:COMMUNITY_GRID,label:"Loading Community…",withHeader:true});
  assert.equal(count(whole,'class="oh-skeleton"'),2);
  assert.equal(count(whole,"height:2rem"),3);
  for(const markup of [html,whole])assert.equal(seen(markup).trim(),"");
  assert.deepEqual(unseen(html),["Loading community scenarios…"]);
  assert.deepEqual(unseen(whole),["Loading Community…"]);
});

test("the Lobbies tab's outlines: its two cards, in its own column", () => {
  const html = render(skeleton.LobbiesSkeleton, { label: "Loading lobbies…" });
  assert.match(html, /^<div role="status"><span class="oh-visually-hidden">Loading lobbies…<\/span><div aria-hidden="true" style="display:grid;gap:1\.1rem;margin:0;max-width:62rem">/);
  assert.equal(count(html, 'class="oh-skeleton"'), 2);
  assert.equal(count(html, "border-radius:10px;padding:1.2rem 1.3rem"), 2);
  assert.equal(seen(html).trim(), "");
});

test("nothing on the screen says Loading: the menu's pages show outlines, and a screen reader alone is told", () => {
  // The four places that wrote it, each now an outline with the old words unseen.
  assert.doesNotMatch(libraryBar, /position: "fixed", right: "1\.25rem", top: "4\.35rem", zIndex: 10028/);
  assert.match(libraryBar, /\{!loaded && \(\s+<div className="oh-visually-hidden" role="status">\s+Loading games and scenarios\.\.\.\s+<\/div>\s+\)\}/);
  assert.match(libraryBar, /<Suspense fallback=\{<LobbiesSkeleton label="Loading lobbies…" \/>\}>/);
  assert.match(libraryBar, /<Suspense fallback=\{<CommunitySkeleton count=\{isMobile \? 3 : 8\} gridTemplate=\{LIBRARY_GRID_TEMPLATE\} label="Loading Community…" withHeader \/>\}>/);
  assert.match(hub, /\{!posts && !error && \(\s+<CommunitySkeleton count=\{isMobile \? 3 : 8\} gridTemplate=\{COMMUNITY_GRID_TEMPLATE\} label="Loading community scenarios…" \/>\s+\)\}/);
  // The fallback cannot read the Community tab's template without loading the
  // tab, so it uses the library's: the same one.
  assert.equal(constant(libraryBar, "LIBRARY_GRID_TEMPLATE"), COMMUNITY_GRID);
  // In the library's own grids, until the library has come: one child either
  // way, so an empty view still says it is empty once it has.
  assert.match(libraryBar, /\{loaded\s+\? browsedGames\.map\(\(game\) => \([\s\S]{0,400}?\)\)\s+: <MenuCardSkeletons count=\{isMobile \? 3 : 8\} kind="game" width=\{SHELF_CARD_WIDTH\} \/>\}/);
  assert.match(libraryBar, /\{loaded\s+\? browsedScenarios\.map\(\(scenario\) => \([\s\S]{0,900}?\)\)\s+: <MenuCardSkeletons count=\{isMobile \? 3 : 7\} kind="scenario" width=\{SHELF_CARD_WIDTH\} \/>\}/);
  // The old words are kept only where a screen reader alone reads them (they
  // are translated already), and the Lobbies tab never had any.
  for (const [source, text] of [[libraryBar, "Loading lobbies…"], [libraryBar, "Loading Community…"], [hub, "Loading community scenarios…"]]) {
    assert.equal(count(source, text), 1, text);
    assert.ok(source.includes(`label="${text}"`), text);
  }
  assert.equal(count(libraryBar, "Loading games and scenarios..."), 1);
  for (const file of ["../../multiplayer/ui/LobbiesTab.jsx", "../../multiplayer/ui/PublicLobbies.jsx"]) assert.doesNotMatch(read(file), /Loading/);
});

test("the glimmer is a flat band carried across each card, and stands still under reduced motion", () => {
  const styles = read("../../styles.css");
  const rule = (selector) => {
    const at = styles.indexOf(`${selector} {`);
    assert.ok(at >= 0, `${selector} is in styles.css`);
    return styles.slice(at, styles.indexOf("}", at));
  };
  assert.match(rule(".oh-skeleton"), /overflow: hidden;\s+position: relative;/);
  const band = rule(".oh-skeleton::after");
  assert.match(band, /animation: oh-skeleton-glimmer [\d.]+s ease-in-out infinite;/);
  assert.match(band, /background: rgba\(255, 255, 255, 0\.0\d\);/);
  assert.match(band, /pointer-events: none;/);
  // At rest it is off the card, to the left: where reduced motion leaves it.
  assert.match(band, /transform: translateX\(-100%\);/);
  assert.doesNotMatch(band, /gradient/);
  assert.match(styles, /@keyframes oh-skeleton-glimmer \{\s+0% \{ transform: translateX\(-100%\); \}\s+65%, 100% \{ transform: translateX\(250%\); \}\s+\}/);
  // Where it stops, the band is clear of the card: moved by its own width
  // times the end of the sweep, it starts at or past the card's right edge.
  const width = Number(/width: (\d+)%;/.exec(band)?.[1]) / 100;
  const end = Number(/65%, 100% \{ transform: translateX\((\d+)%\); \}/.exec(styles)?.[1]) / 100;
  assert.ok(width > 0 && width * end >= 1, `a band ${width} of the card wide stops at ${width * end}`);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{\s+\*,\s+\*::before,\s+\*::after \{\s+animation-duration: 0\.01ms !important;\s+animation-iteration-count: 1 !important;/);
  // Neither the outlines nor the band are placed by an inline style, which
  // would give them the entrance fade every positioned surface gets.
  assert.doesNotMatch(read("./menuSkeleton.jsx"), /position: "(?:fixed|absolute)"/);
  assert.match(rule(".oh-visually-hidden"), /clip-path: inset\(50%\);[\s\S]*position: absolute;[\s\S]*width: 1px;/);
});
