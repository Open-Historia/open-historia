// Run: node --test src/Editor/tryIt.render.test.js
//
// Try it as it renders (TryItPanels.jsx): the rehearsal before, while and after it runs, and the test fight with its
// result; and the War workspace's Try it tab holding the rehearsal's panel.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { buildSync } = require("esbuild");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement: h } = require("react");

const load = () => {
  const { outputFiles } = buildSync({
    stdin: {
      contents: [
        'export * from "./TryItPanels.jsx";',
        'export { default as WarMapPanel, TRY_TAB } from "./WarMapPanel.jsx";',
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
const { RehearsalPanel, TestFightPanel, WarMapPanel, TRY_TAB } = load();
const text = (markup) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

const INFO = { countries: ["Aland", "Borduria", "Cisland"], wars: [{ title: "x", sideA: ["Aland"], sideB: ["Borduria"], pretend: false }], land: true };
const hook = (state, view = null) => ({ state, view, rehearse: () => {}, cancel: () => {}, showDay: () => {}, forget: () => {} });
const names = { Aland: "Kingdom of Aland", Borduria: "Borduria", Cisland: "Cisland" };
const polityName = (key) => names[key] ?? key;

test("before a rehearsal: the wars it begins with by name, the pairs to pretend, the days and the button", () => {
  const shown = text(renderToStaticMarkup(h(RehearsalPanel, { info: INFO, rehearsal: hook({ status: "idle", day: 0, days: 0 }), polityName, initial: { days: 180, pretend: [["Borduria", "Cisland"]] } })));
  assert.ok(shown.includes("Kingdom of Aland against Borduria"), shown);
  assert.ok(shown.includes("Borduria against Cisland Pretend"));
  assert.ok(shown.includes("Rehearse"));
  assert.ok(!shown.includes("Cancel"));
  assert.ok(renderToStaticMarkup(h(RehearsalPanel, { info: INFO, rehearsal: hook({ status: "idle" }), initial: { days: 180 } })).includes('value="180"'));
  assert.ok(text(renderToStaticMarkup(h(RehearsalPanel, { info: { ...INFO, wars: [] }, rehearsal: hook({ status: "idle" }) }))).includes("No country begins at war."));
});

test("while it runs: how far it has got, and the way to call it off; after it is called off or fails, said so", () => {
  const running = text(renderToStaticMarkup(h(RehearsalPanel, { info: INFO, rehearsal: hook({ status: "running", day: 45, days: 180 }) })));
  assert.ok(running.includes("Day 45 of 180"));
  assert.ok(running.includes("Cancel") && !running.includes("Rehearse"));
  assert.ok(text(renderToStaticMarkup(h(RehearsalPanel, { info: INFO, rehearsal: hook({ status: "cancelled" }) }))).includes("Called off."));
  assert.ok(text(renderToStaticMarkup(h(RehearsalPanel, { info: INFO, rehearsal: hook({ status: "failed" }) }))).includes("could not be finished"));
});

test("after it: a day slider, and each country's ground gained and lost by region name, formations lost, battles and pockets", () => {
  const summary = [{ owner: "Aland", gained: ["Region 01", "Region 02"], lost: [], formationsLost: 3, battles: 7, pocketsClosed: 1, pocketsLost: 0 }, { owner: "Borduria", gained: [], lost: ["Region 01", "Region 02"], formationsLost: 5, battles: 7, pocketsClosed: 0, pocketsLost: 1 }];
  const markup = renderToStaticMarkup(h(RehearsalPanel, { info: INFO, rehearsal: hook({ status: "done", day: 30, days: 30, ms: 4200, summary }), polityName, onMap: () => {} }));
  const shown = text(markup);
  assert.match(markup, /type="range"[^>]*max="30"/);
  assert.ok(shown.includes("30 days rehearsed in 4 s"));
  assert.ok(shown.includes("Kingdom of Aland"));
  assert.ok(shown.includes("Gained 2 Region 01, Region 02"));
  assert.ok(shown.includes("Lost 2 Region 01, Region 02"));
  assert.ok(shown.includes("3 formations lost") && shown.includes("7 battles") && shown.includes("1 pockets closed"));
  assert.ok(shown.includes("Replay on the map"));
  assert.ok(!/\br\d\d\b/.test(shown), "names, never ids");
});

test("the test fight: the scenario's troops by name, the ground, the weather and the dig-in; its result drawn and told", () => {
  const troops = [{ type: "guards", name: "Guards", kind: "infantry" }, { kind: "infantry" }, { kind: "armor" }];
  const zones = [{ id: "z", name: "Steppe", seasons: [{ name: "Long winter" }] }];
  const fight = { result: null, busy: false, error: "", fight: () => {} };
  const before = text(renderToStaticMarkup(h(TestFightPanel, { troops, regionTypes: [{ id: "marsh", name: "Marsh" }, { id: "sea", name: "Sea", water: true }], zones, fight })));
  for (const word of ["Attackers", "Defenders", "Guards", "Armour", "Marsh", "Steppe", "Not dug in", "Fight"]) assert.ok(before.includes(word), word);
  assert.ok(!before.includes(" Sea "), "no water to fight on");
  const result = { days: 2, strength: [[400, 380, 350], [300, 260, 200]], formations: [[4, 4, 4], [3, 3, 2]], left: [4, 2], held: { regions: 1, of: 6, share: 0.25 } };
  const markup = renderToStaticMarkup(h(TestFightPanel, { troops, zones, fight: { ...fight, result } }));
  const after = text(markup);
  assert.ok(markup.includes("<svg") && (markup.match(/<path/g) || []).length === 2, "a line a side");
  assert.ok(after.includes("4 of 4 formations left · strength 350 of 400"));
  assert.ok(after.includes("2 of 3 formations left · strength 200 of 300"));
  assert.ok(after.includes("The attackers hold 1 of 6 of the defenders' regions, 25% of their ground, after 2 days."));
});

test("the War workspace's Try it tab holds the rehearsal's panel", () => {
  const shown = text(renderToStaticMarkup(h(WarMapPanel, { tab: TRY_TAB, tryIt: h("div", null, "the rehearsal's panel"), onClose: () => {}, onTab: () => {}, setActiveTool: () => {}, onPick: () => {}, onUnpick: () => {}, onZoom: () => {}, onRemove: () => {} })));
  assert.ok(shown.includes("the rehearsal's panel"));
  assert.ok(shown.includes("Try it"));
});
