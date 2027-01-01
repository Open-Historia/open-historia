// Run: node --test src/Editor/warWorkspace.render.test.js
//
// The War workspace as it renders (WarMapPanel.jsx, WarPreviewPanels.jsx): its
// seven tabs, the starting units' panel as its Forces tab, and what the engine's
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
        'export { default as StartingForcesPanel } from "./StartingForcesPanel.jsx";',
        'export { default as FrontsTab } from "./FrontsTab.jsx";',
        'export * from "./warPreviewLayers.js";',
        'export { default as VectorSource } from "ol/source/Vector";',
        'export { default as Feature } from "ol/Feature";',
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
const { WarMapPanel, WAR_TABS, Panel, FrontsList, OpeningForces, WeatherAhead, VectorSource, Feature, createWarPreviewLayers, goingFill, waterTint, WATER_TINTS, StartingForcesPanel, FrontsTab } = load();

const text = (markup) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const panel = (props) => renderToStaticMarkup(h(WarMapPanel, { onClose: () => {}, onTab: () => {}, setActiveTool: () => {}, onPick: () => {}, onUnpick: () => {}, onZoom: () => {}, onRemove: () => {}, ...props }));

test("the War workspace's seven tabs, without the standing introductions the old tabs carried", () => {
  assert.deepEqual(WAR_TABS.map((tab) => tab.label), ["Forces", "Fronts", "Lines", "Ground", "Climate", "Sea and air", "Try it"]);
  const ground = text(panel({ tab: "terrain" }));
  for (const label of ["Forces", "Fronts", "Lines", "Ground", "Climate", "Sea and air", "Try it"]) assert.ok(ground.includes(label), label);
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

test("the overlays on the map: one at a time, the open tab's, the going styling the map's own regions", () => {
  const regionSource = new VectorSource();
  const region = new Feature();
  region.setId("r11");
  regionSource.addFeature(region);
  const layers = createWarPreviewLayers({ getZoom: () => 6, regionSource, regionIdOf: (feature) => String(feature.getId()) });
  const [ground, lines, points, held] = layers.layers;
  assert.equal(ground.getSource(), regionSource, "the regions are styled, never copied");
  layers.show("ground", { going: { r11: 0.5 }, barred: [] });
  assert.deepEqual([ground.getVisible(), lines.getVisible(), points.getVisible()], [true, false, false]);
  const fill = ground.getStyleFunction()(region, 1000);
  assert.equal(fill.getFill().getColor(), goingFill(0.5));
  layers.show("sea-air", { harbours: [{ lng: 1, lat: 2, water: 0 }], offings: [{ lng: 3, lat: 4, water: 1 }], airfields: [{ lng: 5, lat: 6, rgb: "rgb(1, 2, 3)" }] });
  assert.deepEqual([ground.getVisible(), points.getVisible(), points.getSource().getFeatures().length], [false, true, 3]);
  const collection = (count) => ({ type: "FeatureCollection", features: Array.from({ length: count }, (_, at) => ({ type: "Feature", geometry: { type: "Point", coordinates: [at, at] }, properties: { rgb: "rgb(1, 2, 3)", glyph: "I", strength: 100 } })) });
  const drawn = { counters: collection(5), stations: collection(2), armies: collection(1), wings: collection(3), bases: collection(1) };
  layers.show("forces", drawn);
  assert.equal(points.getSource().getFeatures().length, drawn.counters.features.length + drawn.stations.features.length + drawn.armies.features.length + drawn.wings.features.length + drawn.bases.features.length);
  // Each is styled as the game draws it from that distance: the counters from close in, the bases and armies from
  // further off (the Workshop's zoom 6 is the game's 5).
  const styled = points.getSource().getFeatures().map((feature) => [feature.get("layerKind"), points.getStyleFunction()(feature, 1000)]);
  assert.ok(styled.filter(([kind]) => kind === "counter").every(([, style]) => style === null), "no counter from this far off");
  assert.ok(styled.filter(([kind]) => kind === "station" || kind === "army").every(([, style]) => style), "the bases and armies instead");
  // A day of a rehearsal: the ground each side held in its colour, the seams where it changed hands, and the forces.
  const square = { type: "MultiPolygon", coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]]] };
  layers.show("rehearsal", {
    forces: { counters: collection(2), stations: collection(1), armies: collection(0), wings: collection(0), bases: collection(0) },
    ground: { fills: { type: "FeatureCollection", features: [{ type: "Feature", geometry: square, properties: { rgb: "rgb(200, 0, 0)" } }] }, borders: { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] }, properties: {} }] } },
  });
  assert.deepEqual([ground.getVisible(), held.getVisible(), points.getVisible(), points.getSource().getFeatures().length, held.getSource().getFeatures().length], [false, true, true, 3, 2]);
  const heldFill = held.getSource().getFeatures().find((feature) => !feature.get("seam"));
  assert.match(held.getStyleFunction()(heldFill).getFill().getColor(), /^rgba\(200, 0, 0, /);
  layers.show(null, null);
  assert.deepEqual([ground.getVisible(), lines.getVisible(), points.getVisible(), held.getVisible()], [false, false, false, false]);
  // The going: the usual unfilled, slower deeper, nobody crosses dark red; each water its own tint.
  assert.equal(goingFill(1), null);
  assert.notEqual(goingFill(0.9), goingFill(0.3));
  assert.match(goingFill(0), /^rgba\(150, 30, 30/);
  assert.equal(waterTint(0), WATER_TINTS[0]);
  assert.notEqual(waterTint(0), waterTint(1));
});

// ---- the Forces tab's starting forces, and the Fronts tab's fronts -------------------------------------------------

const placed = {
  formations: [
    { id: "f1", owner: "Aland", kind: "armor", unitType: "", name: "Panzer Corps", strength: 90, lng: 1, lat: 2, mode: "defend", works: 2, army: "a1" },
    { id: "f2", owner: "Borduria", kind: "infantry", unitType: "", name: "Border Guard", strength: 100, lng: 3, lat: 4, mode: "ease", works: 0, army: "" },
  ],
  armies: [{ id: "a1", owner: "Aland", name: "First Army", general: "Hoth" }],
  fleets: [{ id: "s1", owner: "Aland", unitType: "carrier", name: "Ark Royal", strength: 100, lng: 5, lat: 5, at: "port", patrol: false }],
  wings: [{ id: "w1", owner: "Aland", unitType: "", name: "Deck group", strength: 80, lng: 5, lat: 5, carrier: "s1", grounded: false }],
};
const forcesPanel = (props) => text(renderToStaticMarkup(h(StartingForcesPanel, { forces: placed, polities: [{ key: "Aland", name: "Aland" }, { key: "Borduria", name: "Borduria" }], onClose: () => {}, ...props })));

test("the Forces tab places formations, fleets and wings, each line saying what it does, and edits the one picked", () => {
  const markup = renderToStaticMarkup(h(StartingForcesPanel, { forces: placed, onClose: () => {} }));
  assert.match(markup, /title="Exactly as placed: a country with any placed unit of an arm begins with only what was placed for that arm\."/);
  const formations = forcesPanel({ arm: "formation", initialFocused: "f1" });
  assert.ok(formations.includes("Formations 2") && formations.includes("Fleets 1") && formations.includes("Wings 1"));
  assert.ok(formations.includes("Place formations on the map"));
  assert.ok(formations.includes("Panzer Corps") && formations.includes("Armour · Aland · 90% · Defending · Field works · First Army"));
  // Its armies, each a name and a general.
  assert.ok(markup.includes('value="First Army"') && markup.includes('value="Hoth"'));
  // The one picked, with its mode, how deep it is dug in and its army.
  for (const label of ["Doing", "At ease", "Holding a base", "Defending", "Dug in", "A base", "Army", "In no army", "New army…"]) assert.ok(formations.includes(label), label);
  const fleets = forcesPanel({ arm: "fleet", initialFocused: "s1" });
  assert.ok(fleets.includes("Ark Royal") && fleets.includes("In port"));
  assert.ok(!fleets.includes("On patrol"), "a fleet in port is offered no patrol");
  const wings = forcesPanel({ arm: "wing", initialFocused: "w1" });
  assert.ok(wings.includes("Deck group") && wings.includes("At the nearest airfield") && wings.includes("Kept on the ground"));
  assert.ok(wings.includes("Ark Royal"), "aboard its carrier, by name");
  assert.ok(!/\b(?:s1|f1|a1|w1)\b/.test(formations + fleets + wings), "names, never ids");
  const empty = forcesPanel({ forces: { formations: [], armies: [], fleets: [], wings: [] } });
  assert.ok(empty.includes("No formations placed"));
});

test("the Fronts tab edits each side's members, counts, stances and armies, with what the engine finds of them", () => {
  const fronts = [{ name: "The Western Front", sides: [["Aland", "Free Corps"], ["Borduria"]], war: true, troops: [0, 6], stance: ["dig in", "hold"], generals: [["Foch"], []], armies: [["Army of the North"], []], counts: [{ Aland: 4 }, {}] }];
  const reading = { fronts: [{ name: "The Western Front", sides: [[{ owner: "Aland", km: 120, count: 4, raised: 0, border: true }, { owner: "Free Corps", km: 0, count: 0, raised: 0, border: false }], [{ owner: "Borduria", km: 130, count: 6, raised: 6, border: true }]], alone: [{ owner: "Free Corps", others: ["Borduria"], land: true }], passage: [{ owner: "Aland", hosts: ["Cisland", "Dorland"] }] }] };
  const markup = renderToStaticMarkup(h(FrontsTab, { fronts, setFronts: () => {}, reading, choices: [{ key: "Cisland", name: "Cisland" }], picking: { front: 0, side: 1 }, onPicking: () => {} }));
  const shown = text(markup);
  assert.ok(shown.includes("First side") && shown.includes("Second side"));
  assert.ok(shown.includes("Pick on the map") && shown.includes("Picking on the map"), "the second side is being picked on the map");
  assert.ok(shown.includes("120 km of border · 4 formations"));
  assert.ok(markup.includes('value="4"'), "Aland's own count");
  assert.ok(markup.includes('placeholder="Shared"'));
  assert.ok(markup.includes('value="Foch"') && markup.includes('value="Army of the North"'));
  assert.ok(shown.includes("Free Corps shares no border with Borduria: it stands nobody on this front."));
  assert.ok(shown.includes("Allied passage") && shown.includes("Aland may cross the land of Cisland and Dorland"));
  assert.ok(shown.includes("Add an ally…"));
  assert.ok(text(renderToStaticMarkup(h(FrontsTab, { fronts: [], setFronts: () => {} }))).includes("This scenario begins with no fronts."));
});
