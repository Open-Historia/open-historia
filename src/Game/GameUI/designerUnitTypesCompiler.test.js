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

const StartingFronts = loadComponent("./DesignerStartingFronts.jsx").default;
const Deployment = loadComponent("./DesignerDeployment.jsx").default;
const renderMilitary = (Component, world) => renderToStaticMarkup(h(Component, {
  details: {scenario:{id:"fixture"},data:{world}}, form:{unitTypes:[]},
  onDetailsChange(){},onDomainState(){},onTab(){},onMap(){},onDiplomacy(){},
  navigationRef:{current:null},parentBusy:false,
}));
test("compiled starting military workspaces render empty native lists", () => {
  for (const world of [{},{scenarioFronts:[],units:[]}]) {
    const fronts=renderMilitary(StartingFronts,world),deployment=renderMilitary(Deployment,world);
    assert.match(fronts,/No starting fronts yet/);
    assert.doesNotMatch(fronts,/Delete front/);
    assert.match(deployment,/No units placed yet/);
    assert.doesNotMatch(deployment,/Remove formation/);
  }
});
test("compiled starting military workspaces render authored records", () => {
  const world={
    scenarioFronts:[{name:"Test front",war:true,sides:[["A"],["B"]],troops:[10,20],stance:["hold","hold"],generals:[[],[]]}],
    units:[{id:"u1",name:"Test formation",ownerCode:"A",type:"infantry",strength:100,lng:1,lat:2}],
  };
  assert.match(renderMilitary(StartingFronts,world),/Test front/);
  assert.match(renderMilitary(Deployment,world),/Test formation/);
});
