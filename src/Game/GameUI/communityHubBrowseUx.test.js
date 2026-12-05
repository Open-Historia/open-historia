/*! Open Historia — community browse UX architecture © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/communityHubBrowseUx.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const source = fs.readFileSync(new URL("./communityHub.jsx", import.meta.url), "utf8");

test("community discovery has one curated spotlight and one sortable browse grid", () => {
  assert.match(source, /<FeaturedShelf posts=\{featuredPosts\}/);
  assert.match(source, /<h2>Browse Community<\/h2>/);
  assert.match(source, /const \[browseSort, setBrowseSort\] = useState\("installs"\)/);
  assert.match(source, /posts=\{searchQuery.trim\(\) \? searchResults : rows.browse\}/);
  assert.match(source, /const COMMUNITY_GRID_TEMPLATE = "repeat\(auto-fill, minmax\(min\(100%, 16\.5rem\), 1fr\)\)"/);
  assert.match(source, /gridTemplateColumns: COMMUNITY_GRID_TEMPLATE/);
  assert.match(source, /fillWidth/);
  for (const obsolete of [/COMMUNITY_GRID_MAX_WIDTH/,/rows\.byInstalls/,/rows\.byLikes/,/rows\.byRecent/]) assert.doesNotMatch(source,obsolete);
});
test("only displayed featured posts are removed from the default catalogue; filtering sees all candidates", () => {
  assert.match(source, /setFeaturedPosts\(featuredForLaunch\(nextPosts\)\)/);
  assert.match(source, /const featuredIds = new Set\(featuredPosts.map\(post => post.id\)\)/);
  assert.match(source, /const browse = filteredPosts.filter\(\(post\) => !featuredIds.has\(post.id\) \|\| creatorFilter \|\| libraryFilter \|\| dateFrom \|\| dateTo\)/);
  assert.match(source, /!searchQuery.trim\(\) && !creatorFilter && !libraryFilter && !dateFrom && !dateTo && <FeaturedShelf/);
  for(const label of ["Most Installed","Most Liked","Newest"])assert.ok(source.includes(">"+label+"</option>"));
  for(const label of ["Creator","Library status","Sort community scenarios"])assert.ok(source.includes('aria-label="'+label+'"'));
});

test("N054 detail renders the actual full author description, constrained artwork and existing library actions", () => {
  const { transformSync } = require("esbuild");
  const { renderToStaticMarkup } = require("react-dom/server");
  const React = require("react");
  const excerpt = source.slice(source.indexOf("const CARD_WIDTH = "), source.indexOf("// A scenario on a detailed map"));
  const { code } = transformSync(excerpt + "\nmodule.exports = { ScenarioDetail, FeaturedShelf, ScenarioCard };", { loader: "jsx", jsx: "automatic", format: "cjs" });
  const module = { exports: {} };
  new Function("require", "module", "LANGUAGES", code)(require, module, [{ code: "en", native: "English" }]);
  const { ScenarioDetail, FeaturedShelf, ScenarioCard } = module.exports;
  const post = { id: 604, title: "Test scenario", author: "Test author", createdAt: "2026-11-04", startDate: "1946-01-01", url: "https://github.com/example/example/issues/604", bundleUrl: "https://example.test/checked.zip", coverImageUrl: "https://example.test/tall.png", fullDescription: "Full author text", description: "Short teaser", installs: 5, upvotes: 2, comments: 1, languages: ["en"] };
  const render = (overrides = {}) => renderToStaticMarkup(React.createElement(ScenarioDetail, { post, busy: false, onImport() {}, onPlay() {}, onBack() {}, touch: false, library: { copy: null, status: null }, ...overrides }));
  const missing = render();
  assert.match(missing, /class="oh-hub-detail-art"/);
  assert.match(missing, /aspect-ratio:16 \/ 9/);
  assert.match(missing, /Full author text/);
  assert.doesNotMatch(missing, /Short teaser/);
  assert.match(missing, /Not in your library/);
  assert.match(missing, /Import &amp; Play/);
  assert.match(missing, /5<\/strong><small>Imports<\/small>/);
  assert.match(missing, /2<\/strong><small>Likes<\/small>/);
  assert.match(missing, /1<\/strong><small>Comments<\/small>/);
  assert.match(missing, />Import<\/button>/);
  assert.match(missing, /English/);
  const local = render({ library: { copy: { name: "Local edited copy" }, status: "edited" }, armed: true });
  assert.match(local, /Play your copy/);
  assert.match(local, /Edited copy in your library/);
  assert.match(local, /Import a second copy/);
  assert.doesNotMatch(local, /Import &amp; Play/);
  const noFile = render({ post: { ...post, bundleUrl: null, coverImageUrl: null, installs: null } });
  assert.match(noFile, /data-missing-cover="true"/);
  assert.match(noFile, /<button[^>]*disabled=""[^>]*>[\s\S]*?Import &amp; Play/);
  assert.doesNotMatch(noFile, /<small>Imports<\/small>/);
  assert.match(noFile, /<button[^>]*disabled=""[^>]*>Import<\/button>/);
  const css = fs.readFileSync(new URL("./mainMenuV2.css", import.meta.url), "utf8");
  assert.match(css, /\.oh-hub-detail-art \{ max-width:100%;/);
  assert.match(css, /\.oh-hub-detail-art \.oh-hub-cover img \{ object-fit:contain/);
  assert.match(css, /\.oh-hub-detail-grid \{ display:grid;grid-template-columns:minmax\(0,1.9fr\) minmax\(17rem,1fr\)/);
  assert.match(css, /@media\(max-width:800px\)[\s\S]*?\.oh-hub-detail-grid,\.oh-hub-detail-lower \{ grid-template-columns:minmax\(0,1fr\)/);
  for(const n of [1,2,3,4,5]){
    const posts=Array.from({length:n},(_,i)=>({...post,id:i+1,title:"Scenario "+(i+1),pinned:true}));
    const shelf=renderToStaticMarkup(React.createElement(FeaturedShelf,{posts,onSelect(){},libraryOf:()=>({status:null})}));
    assert.match(shelf,new RegExp('data-featured-count="'+n+'"'));
    assert.equal((shelf.match(/class="oh-hub-cover-button oh-featured-tile oh-featured-hero"/g)||[]).length,1);
    assert.equal((shelf.match(/class="oh-hub-cover-button oh-featured-tile oh-featured-secondary"/g)||[]).length,n-1);
    assert.equal((shelf.match(/data-post-id=/g)||[]).length,n);
    assert.equal((shelf.match(/View scenario/g)||[]).length,1);
    assert.ok(css.includes('[data-featured-count="'+n+'"]'));
  }
  const card=renderToStaticMarkup(React.createElement(ScenarioCard,{post,onSelect(){},status:"edited",fillWidth:true}));
  assert.match(card,/Edited copy in your library/);assert.match(card,/Test scenario/);assert.doesNotMatch(card,/Import again|Short teaser/);
});

test("N054 opens a detail at the top and restores the same catalogue scroll and focus on Back", () => {
  assert.match(source, /browseScrollRef\.current = \(page\?\.closest\("\.oh-main-menu-scroll"\) \|\| page\)\?\.scrollTop/);
  assert.match(source, /if \(selectedPost\) \{\s+scroll\.scrollTop = 0;/);
  assert.match(source, /restoreBrowseRef\.current = true;\s+setSelectedPost\(null\)/);
  assert.match(source, /scroll\.scrollTop = browseScrollRef\.current;/);
  assert.match(source, /button\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(source, /onClick=\{\(\) => onPlay\(library\.copy\)\}/);
  assert.match(source, /onClick=\{\(\) => onImport\(post, \{ play: true \}\)\}/);
  assert.match(source, /disabled=\{!post\.bundleUrl \|\| busy\}/);
});
