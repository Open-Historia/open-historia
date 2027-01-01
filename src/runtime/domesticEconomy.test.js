import test from "node:test";
import assert from "node:assert/strict";
import { normalizePoliticalActors } from "./politicalActors.js";
import { domesticEconomySnapshot, derivePoliticalStructuralSignals } from "./politicalStructuralPressure.js";

const date = "2016-03-01";
const previous = { date: "2016-02-01", gdpGrowth: -1, inflation: 2, unemployment: 5 };
const view = (economy, history = [previous]) => domesticEconomySnapshot({ sheet: { economy }, date, history });

test("the Politics card uses the same contraction, high levels and recent rises as structural pressure", () => {
  for (const [economy, expected] of [
    [{ gdpGrowth: -0.1, inflation: 2, unemployment: 5 }, [true, false, false]],
    [{ gdpGrowth: 0, inflation: 4, unemployment: 6.5 }, [false, true, true]],
    [{ gdpGrowth: 1, inflation: 3.99, unemployment: 6.49 }, [false, false, false]],
  ]) {
    const world = {
      politicalActors: normalizePoliticalActors({ byPolity: { A: { polityKey: "A", parties: [] } } }),
      countryStats: { A: { economy } },
      countryStatsHistory: { A: [previous] },
    };
    const signals = derivePoliticalStructuralSignals(world, { months: 1, updatedAt: date }).A || [];
    const engineFlags = ["gdp-growth", "inflation", "unemployment"].map(id =>
      signals.some(entry => entry.source.id === `stats:A:${id}`));
    assert.deepEqual(engineFlags, expected);
    assert.deepEqual(view(economy).rows.map(row => row.pressure), engineFlags);
  }
  assert.deepEqual(view({ inflation: 8, unemployment: 10 }, []), {
    since: null,
    rows: [
      { key: "inflation", value: 8, change: null, pressure: true },
      { key: "unemployment", value: 10, change: null, pressure: true },
    ],
  });
});

test("compare to the latest earlier reading only, without filling gaps or using future entries", () => {
  const snapshot = view({ gdpGrowth: 0, inflation: 5, unemployment: 1 }, [
    { date, inflation: 0 },
    { date: "2016-03-02", inflation: 80 },
    { date: "2016-02-16", inflation: 4, gdpGrowth: -1 },
    previous,
    { date: "invalid", unemployment: 0 },
  ]);
  assert.deepEqual(snapshot, {
    since: "2016-02-16",
    rows: [
      { key: "gdpGrowth", value: 0, change: 1, pressure: false },
      { key: "inflation", value: 5, change: 1, pressure: false },
      { key: "unemployment", value: 1, change: null, pressure: false },
    ],
  });
});

test("an incomplete sheet can show a real zero without inventing a baseline or leaking other fields", () => {
  const sheet = {
    economy: { inflation: 0, unemployment: -1, gdpGrowth: "10", gdp: 160000 },
    customStats: { gdpGrowth: -5 }, intelligenceService: { report: "private" },
  };
  assert.deepEqual(domesticEconomySnapshot({ sheet, date, history: [{ date: previous.date, inflation: null }] }), {
    since: null,
    rows: [{ key: "inflation", value: 0, change: null, pressure: false }],
  });
  assert.equal(view({ inflation: Infinity, unemployment: 101, gdpGrowth: -101 }), null);
  assert.equal(domesticEconomySnapshot({ sheet: { customStats: { inflation: 17 } }, date }), null);
  assert.equal(domesticEconomySnapshot(), null);
});

test("unresolved territory or a sheet ahead of the visible date cannot supply a briefing", () => {
  for (const continuity of [
    { progressionBlocked: true }, { territorialPendingRegionIds: ["r1"] },
    { assessedDate: "2016-05-01" }, { lastProgressedDate: "2016-03-02" },
  ]) {
    const sheet = { continuity, economy: { gdpGrowth: -9, inflation: 90 } };
    assert.equal(domesticEconomySnapshot({ sheet, date }), null);
  }
});
