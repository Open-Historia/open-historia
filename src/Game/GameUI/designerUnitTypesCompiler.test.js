import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { normalizeUnitTypes } from "../../runtime/unitTypes.js";

const require = createRequire(import.meta.url);
const { transformSync: babel } = require("@babel/core");
const { transformSync: esbuild } = require("esbuild");
const { createElement: h } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

// Vite uses the React compiler before lowering JSX. Test that same transform,
// not just JSX lowering: memo dependencies may be evaluated during render.
const cache = new Map();
function loadComponent(relative) {
  const url = new URL(relative, import.meta.url);
  const filename = fileURLToPath(url);
  if (cache.has(filename)) return cache.get(filename);
  const localRequire = createRequire(url);
  const mod = { exports: {} };
  const compiled = babel(fs.readFileSync(url, "utf8"), {
    filename, babelrc: false, configFile: false,
    parserOpts: { plugins: ["jsx"] },
    plugins: [["babel-plugin-react-compiler"]],
  }).code;
  const { code } = esbuild(compiled, { loader: "jsx", jsx: "automatic", format: "cjs" });
  new Function("require", "module", "exports", code)(id => {
    if (id.endsWith(".css")) return {};
    if (id === "../../runtime/translator.js") return { uiString: text => text };
    if (id === "./DesignerPoliticsPrimitives.jsx") return {
      PoliticsFlag: () => null, useDesignerScenarioFlags: () => () => null, usePoliticsDomain: () => {},
    };
    if (id === "../../runtime/library.js") return {};
    if (id.endsWith(".jsx") || id === "./useDesignerStartingMilitary.js") return loadComponent(id);
    return localRequire(id);
  }, mod, mod.exports);
  cache.set(filename, mod.exports);
  return mod.exports;
}

const Designer = loadComponent("./DesignerUnitTypes.jsx").default;
const render = value => renderToStaticMarkup(h(Designer, {
  value, world: {}, countries: [], details: {}, busy: false, dirty: false,
  saveDisabled: true, onChange() {}, onSave() {}, onDeployment() {},
}));

test("production-compiled unit designer opens without custom unit types", () => {
  for (const value of [undefined, [], normalizeUnitTypes(undefined)]) {
    const html = render(value);
    assert.match(html, /No custom unit types yet/);
    assert.match(html, /Standard unit class/);
    assert.match(html, /Create custom type/);
    assert.doesNotMatch(html, /Delete unit type/);
  }
});

test("production-compiled unit designer opens with a custom type", () => {
  const html = render(normalizeUnitTypes([{ id: "guards", name: "Guards", base: "infantry" }]));
  assert.match(html, /Guards/);
  assert.match(html, /Duplicate type/);
  assert.match(html, /Delete unit type/);
});

// A land type shows the ground it takes and the share of the armies raised as it; a sea type shows neither.
test("a land type's ground and share are offered in the unit library, and a sea type's are not", () => {
  const land = render(normalizeUnitTypes([{ id: "sappers", name: "Sappers", base: "infantry", ground: 0.5, share: 0.2 }]));
  assert.match(land, /Ground it takes/);
  assert.match(land, /aria-pressed="true"[^>]*>Narrow</);
  assert.match(land, /Share of its armies \(%\)/);
  assert.match(land, /value="20"/);
  const sea = render(normalizeUnitTypes([{ id: "frigate", name: "Frigate", base: "naval" }]));
  assert.doesNotMatch(sea, /Ground it takes/);
  assert.match(sea, /Share of its navies/);
});

// The scenario's deployable list says one thing now: whether players place air wings.
test("the unit library offers one switch for air wings in place of the deployable troop types", () => {
  const html = (allowedUnitTypes) => renderToStaticMarkup(h(Designer, {
    value: [], allowedUnitTypes, onAllowedUnitTypesChange() {}, world: {}, countries: [], details: {}, busy: false, dirty: false,
    saveDisabled: true, onChange() {}, onSave() {}, onDeployment() {},
  }));
  assert.doesNotMatch(html(undefined), /Deployable troop types/);
  assert.match(html(undefined), /role="switch" aria-label="Players may place air wings" aria-checked="true"/);
  assert.match(html(["infantry"]), /role="switch" aria-label="Players may place air wings" aria-checked="false"/);
});

// A scenario with no sea or air types and no mark is fought with the set carried over for its era: said, with the key.
test("the unit library says when the scenario fights with the carried-over set, and not once it has its own", () => {
  const html = (value, warSettings) => renderToStaticMarkup(h(Designer, {
    value, warSettings, gameDate: "1940-05-10", world: {}, countries: [], details: {}, busy: false, dirty: false,
    saveDisabled: true, onChange() {}, onSet() {}, onSave() {}, onDeployment() {},
  }));
  assert.match(html([], null), /carried over for its era/);
  assert.match(html([], null), /Write it into the scenario/);
  assert.doesNotMatch(html([], { arms: "none" }), /Write it into the scenario/);
  assert.doesNotMatch(html(normalizeUnitTypes([{ id: "frigate", name: "Frigate", base: "naval" }]), null), /Write it into the scenario/);
});

const StartingFronts = loadComponent("./DesignerStartingFronts.jsx").default;
const Deployment = loadComponent("./DesignerDeployment.jsx").default;
const renderMilitary = (Component, world) => renderToStaticMarkup(h(Component, {
  details: {scenario:{id:"fixture"},data:{world}}, form:{unitTypes:[]},
  onDetailsChange(){},onDomainState(){},onTab(){},onMap(){},onDiplomacy(){},
  navigationRef:{current:null},parentBusy:false,
}));
test("compiled starting military workspaces render empty native lists", () => {
  for (const world of [{},{scenarioFronts:[],units:[]},{startingForces:null}]) {
    const fronts=renderMilitary(StartingFronts,world),deployment=renderMilitary(Deployment,world);
    assert.match(fronts,/No starting fronts yet/);
    assert.doesNotMatch(fronts,/Delete front/);
    assert.match(deployment,/Nothing placed yet/);
    assert.doesNotMatch(deployment,/>Remove</);
  }
});
test("compiled starting military workspaces render authored records", () => {
  const world={
    scenarioFronts:[{name:"Test front",war:true,sides:[["A"],["B"]],troops:[10,20],stance:["hold","hold"],generals:[[],[]]}],
    units:[{id:"u1",name:"Test formation",ownerCode:"A",type:"infantry",strength:100,lng:1,lat:2}],
  };
  assert.match(renderMilitary(StartingFronts,world),/Test front/);
  assert.match(renderMilitary(Deployment,world),/Test formation/);
  // The scenario's starting forces as they are written now.
  const placed={startingForces:{formations:[{id:"f1",owner:"A",kind:"armor",name:"Panzer Corps",strength:90,lng:1,lat:2,mode:"defend",works:2}],armies:[],fleets:[],wings:[]}};
  const table=renderMilitary(Deployment,placed);
  assert.match(table,/Panzer Corps/);
  assert.match(table,/Defending · Field works/);
});
// Placed units are exactly as placed, said plainly; what the engine does not read is not offered, and stays in the data.
test("the order of battle says placed units are exactly as placed, and neither tab offers what the war engine ignores", () => {
  const world={
    scenarioFronts:[{name:"Test front",war:true,sides:[["A"],["B"]],troops:[10,0],stance:["hold","hold"],generals:[[],[]],forms:["swarm",""]}],
    units:[{id:"u1",name:"Test formation",ownerCode:"A",type:"infantry",strength:100,lng:1,lat:2,composition:"Three regiments",note:"Hold the river"}],
  };
  const deployment=renderMilitary(Deployment,world),fronts=renderMilitary(StartingFronts,world);
  assert.match(deployment,/Exactly as placed: a country with any placed unit of an arm begins with only what was placed for that arm\./);
  assert.doesNotMatch(deployment,/Composition|Starting orders|Three regiments|Hold the river/);
  assert.doesNotMatch(fronts,/Deployment form|What happens on day one|Front geometry|battlefield/i);
  assert.match(fronts,/As many as it takes to hold its stretch of the border/);
});
