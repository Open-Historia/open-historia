// Run: node --test src/Editor/warWorkspace.render.test.js
//
// The War workspace as it renders (WarMapPanel.jsx, WarPreviewPanels.jsx): its
// six tabs, the starting units' panel as its Forces tab, and what the engine's
// own reading of the map shows on each.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { buildSync } = require("esbuild");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement: h } = require("react");

// The panels bundled as the app bundles them (OpenLayers and all), in one bundle so that they share one Panel, React
// left to the test's own copy.
const load = () => {
  const { outputFiles } = buildSync({
    stdin: {
      contents: [
        'export { default as WarMapPanel, WAR_TABS } from "./WarMapPanel.jsx";',
        'export { default as Panel } from "./Panel.jsx";',
        'export * from "./WarPreviewPanels.jsx";',
      ].join(";"),
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
      loader: "jsx",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    loader: { ".js": "jsx", ".css": "empty" },
    jsx: "automatic",
    external: ["react", "react-dom", "react/jsx-runtime"],
    logLevel: "silent",
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
  return module.exports;
};
const { WarMapPanel, WAR_TABS, Panel, FrontsList, OpeningForces, WeatherAhead } = load();

const text = (markup) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const panel = (props) => renderToStaticMarkup(h(WarMapPanel, { onClose: () => {}, onTab: () => {}, setActiveTool: () => {}, onPick: () => {}, onUnpick: () => {}, onZoom: () => {}, onRemove: () => {}, ...props }));

test("the War workspace's six tabs, without the standing introductions the old tabs carried", () => {
  assert.deepEqual(WAR_TABS.map((tab) => tab.label), ["Forces", "Fronts", "Lines", "Ground", "Climate", "Sea and air"]);
  const ground = text(panel({ tab: "terrain" }));
  for (const label of ["Forces", "Fronts", "Lines", "Ground", "Climate", "Sea and air"]) assert.ok(ground.includes(label), label);
  assert.ok(!ground.includes("Ground troops cross more slowly"), "no standing introduction");
  assert.ok(ground.includes("Going"), "the going overlay's switch");
  assert.ok(!text(panel({ tab: "fortification" })).includes("Walls and lines of forts that troops have to break through"));
});

test("the Forces tab is the starting units' panel, shown in the War panel's own column, then the opening forces", () => {
  const Units = () => h(Panel, { title: "Starting units", footer: h("span", null, "Delete all…"), onClose: () => {} }, h("p", null, "The roster"));
  const markup = panel({
    tab: "forces",
    forces: h(Units),
    preview: { value: { tallies: [{ owner: "Aland", land: { placed: 1, home: 0, fronts: 0, asPlaced: true, left: 0 }, sea: { placed: 0, raised: 3, asPlaced: false, left: 0 }, air: { placed: 0, raised: 0, asPlaced: false, left: 0 } }] } },
  });
  const shown = text(markup);
  assert.ok(shown.includes("The roster") && shown.includes("Delete all…"));
  assert.ok(!shown.includes("Starting units"), "no frame or title of its own inside the War panel");
  assert.equal((markup.match(/title="Close"/g) || []).length, 1, "one close: the War panel's");
  assert.ok(shown.includes("Opening forces"));
  assert.ok(shown.includes("Aland"));
});

test("the opening forces by country: placed, raised at home and on fronts, and an arm placed is As placed", () => {
  const shown = text(renderToStaticMarkup(h(OpeningForces, {
    value: {
      wars: { land: true, navies: true, air: false },
      tallies: [
        { owner: "Aland", land: { placed: 2, home: 0, fronts: 3, asPlaced: true, left: 1 }, sea: { placed: 0, raised: 4, asPlaced: false, left: 0 }, air: { placed: 0, raised: 0, asPlaced: false, left: 0 } },
        { owner: "Borduria", land: { placed: 0, home: 12, fronts: 0, asPlaced: false, left: 0 }, sea: { placed: 0, raised: 0, asPlaced: false, left: 0 }, air: { placed: 0, raised: 0, asPlaced: false, left: 0 } },
      ],
    },
    polityName: (key) => ({ Aland: "Kingdom of Aland" })[key] ?? key,
  })));
  assert.ok(shown.includes("Kingdom of Aland"), "by name");
  assert.ok(shown.includes("Formations 5") && shown.includes("2 placed") && shown.includes("3 on fronts"));
  assert.ok(shown.includes("As placed"));
  assert.ok(shown.includes("1 placed could not be stood anywhere"));
  assert.ok(shown.includes("Fleets 4") && shown.includes("4 raised"));
  assert.ok(shown.includes("Formations 12") && shown.includes("12 at home"));
  assert.ok(!shown.includes("Wings 0"), "an arm a country has none of is left out");
  assert.ok(shown.includes("No aircraft in this scenario's wars."));
});

test("the Fronts tab names a member that shares no border with the other side", () => {
  const shown = text(renderToStaticMarkup(h(FrontsList, {
    value: {
      fronts: [{
        name: "Over the Water",
        war: true,
        stance: ["hold", "advance"],
        sides: [[{ owner: "Borduria", km: 0, border: false, count: 0, raised: 0 }], [{ owner: "Cisland", km: 0, border: false, count: 0, raised: 0 }, { owner: "Dorland", km: 120, border: true, count: 4, raised: 1 }]],
        skipped: [0],
        alone: [{ owner: "Borduria", others: ["Cisland", "Dorland"], land: true }, { owner: "Cisland", others: ["Borduria"], land: false }],
      }],
    },
  })));
  assert.ok(shown.includes("Over the Water") && shown.includes("At war"));
  assert.ok(shown.includes("120 km of border · 4 formations, 1 raised on the line"));
  assert.ok(shown.includes("Borduria shares no border with Cisland or Dorland: it stands nobody on this front."));
  assert.ok(shown.includes("Cisland holds no land on the map: it stands nobody on this front."));
  assert.ok(text(renderToStaticMarkup(h(FrontsList, { value: { fronts: [] } }))).includes("This scenario begins with no fronts."));
});

test("the Climate tab's weather: from the day on the slider, at the region picked", () => {
  const value = { on: true, start: "1916-02-21", zone: "Steppe", region: "Kursk", days: [{ d: "1916-03-02", w: "mud" }] };
  const shown = text(renderToStaticMarkup(h(WeatherAhead, { value, day: 10, onDay: () => {}, picked: true, weatherLabels: { mud: "Mud" } })));
  assert.ok(shown.includes("1916-03-02") && shown.includes("Mud") && shown.includes("Kursk") && shown.includes("Steppe"));
  assert.ok(text(renderToStaticMarkup(h(WeatherAhead, { value, day: 0, onDay: () => {}, picked: false }))).includes("Pick a region on the map."));
  assert.ok(text(renderToStaticMarkup(h(WeatherAhead, { value: { on: false }, day: 0, onDay: () => {}, picked: true }))).includes("The weather switch is off"));
});

test("the Sea and air tab places named seas besides the marks, and lists them by name", () => {
  const shown = text(panel({ tab: "sea-air", seas: [{ id: "s1", name: "Narrow Sea", lng: 3, lat: 56 }], preview: { value: { harbours: [{}, {}], offings: [], waters: 2, airfields: [{}] } } }));
  assert.ok(shown.includes("Named sea"));
  assert.ok(shown.includes("Narrow Sea"));
  assert.ok(shown.includes("2 harbours on 2 waters · 1 airfields"));
  assert.ok(shown.includes("Found by the engine"));
});
