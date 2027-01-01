/*! Open Historia — the public campaign's statistics. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

// Run the entire page script together. In isolation the two number formats
// used to look correct even when one declaration shadowed the other.
function story() {
  const script = readFileSync(new URL("../site/story/game-ui.js", import.meta.url), "utf8");
  const window = {};
  vm.runInNewContext(script.replace("window.OH_GAME_UI = {", "window.OH_GAME_UI = { formatMetric, formatDelta, advanced, advancedChart,"), { window });
  return window.OH_GAME_UI;
}

test("the public GDP chart and its change use the country's units, including trillions and billions", () => {
  const { formatMetric, formatDelta } = story();
  assert.equal(formatMetric("gdp", 2.42e12), "$2.42T");
  assert.equal(formatDelta("gdp", -2e10), "−$20.0B");
  assert.equal(formatMetric("population", 66800000), "66.8M");
  assert.equal(formatMetric("gdpPerCapita", 36500), "$36,500");
  assert.equal(formatMetric("inflation", -0.02), "0.0%");
});

test("narrow and wide charts distinguish all five ticks for small changes in population", () => {
  const { advanced, advancedChart } = story();
  advanced.sel = ["population"];
  for (const narrow of [false, true]) {
    const svg = advancedChart([
      { date: new Date("2016-01-01"), population: 66800000 },
      { date: new Date("2016-09-02"), population: 66844000 },
    ], narrow);
    const ticks = Array.from(svg.matchAll(/<text [^>]+text-anchor="end"[^>]*>([^<]+)<\/text>/g), m => m[1]);
    assert.equal(ticks.length, 5);
    assert.equal(new Set(ticks).size, ticks.length);
    assert.ok(ticks.every(text => /^\d+\.\d+M$/.test(text)));
  }
});
