/*! Open Historia — war at sea: blockades: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/naval/blockade.test.js
//
// "Make blockades affect the economy and land war."

import test from "node:test";
import assert from "node:assert/strict";

import { decodeTroops } from "../fronts/codec.js";
import { DIFFICULTY_EDGES, POOL_PER_TROOP, SHORTAGE_EDGE } from "../fronts/constants.js";
import { runFronts } from "../fronts/engine.js";
import { FAIR_EDGE, shortEdge, sideShortage } from "../fronts/handicap.js";
import { applyFlips, frontInput, syntheticMap } from "../fronts/syntheticMap.js";
import { readBattlefield } from "../fronts/testKit.js";
import {
  BLOCKADE_BITES_DAYS,
  BLOCKADE_CLOSES,
  BLOCKADE_GDP_A_YEAR,
  BLOCKADE_GDP_PERIOD_MOST,
  BLOCKADE_STATIONS_MOST,
  LAND_TRADE_WEIGHT,
  SEA_TRADE_LEAST,
  dayPressure,
  gdpUnderBlockade,
  normalizeBlockades,
  seaShareOf,
  shortageOfBlockade,
  stationsOf,
  withTurnBlockades,
} from "./blockade.js";


test("how much a country lives by sea: an island by nothing else, and nobody with a coast by less than a floor", () => {
  assert.equal(seaShareOf(40, 0), 1, "an island");
  assert.equal(seaShareOf(0, 40), 0, "no coast: nothing to blockade");
  assert.equal(seaShareOf(30, 30), 30 / (30 + 30 * LAND_TRADE_WEIGHT));
  assert.ok(seaShareOf(30, 30) > 0.5, "a land border carries less than the same stretch of coast");
  assert.equal(seaShareOf(2, 400), SEA_TRADE_LEAST);
  // A long coast is read at a few places along it, evenly.
  const coast = Array.from({ length: 500 }, (_, index) => [index, 0]);
  const stations = stationsOf(coast);
  assert.equal(stations.length, BLOCKADE_STATIONS_MOST);
  assert.deepEqual([stations[0], stations.at(-1)[0] > 480], [[0, 0], true]);
  assert.deepEqual(stationsOf([[1, 2], [3, 4]]), [[1, 2], [3, 4]]);
});

test("a day's pressure: the share of the coast in reach, how well it is closed, and how much of the trade that is", () => {
  const km = (lngA, latA, lngB, latB) => Math.abs(lngA - lngB) * 100 + Math.abs(latA - latB) * 100;
  const stations = [[0, 0], [1, 0], [2, 0], [3, 0]];
  const strong = { lng: 0.5, lat: 0, weight: BLOCKADE_CLOSES * 2 };
  assert.deepEqual(dayPressure({ stations, blockaders: [strong], reach: 100, km, seaShare: 1 }), { pressure: 0.5, covered: 0.5 }, "half the coast, closed");
  assert.deepEqual(dayPressure({ stations, blockaders: [strong], reach: 400, km, seaShare: 1 }), { pressure: 1, covered: 1 });
  assert.deepEqual(dayPressure({ stations, blockaders: [strong], reach: 400, km, seaShare: 0.4 }), { pressure: 0.4, covered: 1 }, "and the rest comes over land");
  // A weak squadron reaches the whole coast and closes a part of it; two together close more.
  const weak = { lng: 1.5, lat: 0, weight: BLOCKADE_CLOSES / 4 };
  assert.deepEqual(dayPressure({ stations, blockaders: [weak], reach: 400, km, seaShare: 1 }), { pressure: 0.25, covered: 1 });
  assert.deepEqual(dayPressure({ stations, blockaders: [weak, weak], reach: 400, km, seaShare: 1 }), { pressure: 0.5, covered: 1 });
  assert.deepEqual(dayPressure({ stations, blockaders: [], reach: 400, km }), { pressure: 0, covered: 0 });
  assert.deepEqual(dayPressure({ stations: [], blockaders: [strong], reach: 400, km }), { pressure: 0, covered: 0 });
});

test("the world keeps a blockade with the days it has stood, and lifts one a period no longer pressed", () => {
  const period = [{ country: "Teutonia", by: ["Albion", "Albion", ""], pressure: 0.6123456, covered: 0.9, days: 30 }, { country: "Gallia", by: ["Teutonia"], pressure: 0.001, days: 30 }];
  const first = withTurnBlockades([], period, "1914-08-01");
  assert.deepEqual(first, [{ country: "Teutonia", by: ["Albion"], pressure: 0.612, covered: 0.9, days: 30, since: "1914-08-01" }], "a pressure too small to speak of is no blockade");
  const second = withTurnBlockades(first, [{ country: "teutonia", by: ["Albion"], pressure: 0.7, covered: 1, days: 31 }], "1914-08-31");
  assert.deepEqual([second[0].days, second[0].since, second[0].pressure], [61, "1914-08-01", 0.7]);
  // The same turn applied again from the same world is the same record.
  assert.deepEqual(withTurnBlockades(first, [{ country: "teutonia", by: ["Albion"], pressure: 0.7, covered: 1, days: 31 }], "1914-08-31"), second);
  assert.deepEqual(withTurnBlockades(second, [], "1914-10-01"), [], "lifted");
  assert.deepEqual(withTurnBlockades(second, undefined, ""), []);
  assert.deepEqual(normalizeBlockades([{ country: "X" }, null, "y", { country: "", pressure: 1 }, { country: "Z", pressure: 3, days: -4 }]), [{ country: "Z", by: [], pressure: 1, covered: 0, days: 0, since: "" }]);
});

test("what it costs: a fifth of the economy in a year at full pressure, and on land the more the longer it stands", () => {
  assert.equal(gdpUnderBlockade(1000, 1, 365), 1000 * (1 - BLOCKADE_GDP_A_YEAR));
  assert.ok(Math.abs(gdpUnderBlockade(1000, 0.5, 30) - 1000 * (1 - (BLOCKADE_GDP_A_YEAR * 0.5 * 30) / 365)) < 1e-9);
  assert.equal(gdpUnderBlockade(1000, 0, 365), 1000);
  assert.equal(gdpUnderBlockade(1000, 1, 0), 1000);
  assert.equal(gdpUnderBlockade(1000, 1, 365 * 20), 1000 * (1 - BLOCKADE_GDP_PERIOD_MOST), "one period never takes more than half");
  assert.equal(gdpUnderBlockade(1000, 7, 365), 1000 * (1 - BLOCKADE_GDP_A_YEAR), "a pressure is at most 1");
  assert.ok(Number.isNaN(gdpUnderBlockade(undefined, 1, 30)) && gdpUnderBlockade(0, 1, 30) === 0, "no economy on the sheet: nothing to take it from");
  // Stockpiles last a while: a blockade just laid has hardly begun to bite on land.
  assert.equal(shortageOfBlockade({ pressure: 0.8, days: 0 }), 0);
  assert.equal(shortageOfBlockade({ pressure: 0.8, days: BLOCKADE_BITES_DAYS / 2 }), 0.4);
  assert.equal(shortageOfBlockade({ pressure: 0.8, days: BLOCKADE_BITES_DAYS }), 0.8);
  assert.equal(shortageOfBlockade({ pressure: 0.8, days: BLOCKADE_BITES_DAYS * 9 }), 0.8);
  assert.equal(shortageOfBlockade({ pressure: 0.001, days: 400 }), 0);
  assert.equal(shortageOfBlockade(null), 0);
});

test("a side that is short is weighed for it: slower to mend, fewer reserves, a little weaker and slower", () => {
  assert.equal(shortEdge(FAIR_EDGE, 0), FAIR_EDGE, "short of nothing: the edge itself");
  assert.equal(shortEdge(DIFFICULTY_EDGES.hard, undefined), DIFFICULTY_EDGES.hard);
  assert.deepEqual(shortEdge(FAIR_EDGE, 1), { power: 1 - SHORTAGE_EDGE.power, pace: 1 - SHORTAGE_EDGE.pace, reserves: 1 - SHORTAGE_EDGE.reserves, mend: 1 - SHORTAGE_EDGE.mend });
  assert.deepEqual(shortEdge(FAIR_EDGE, 5), shortEdge(FAIR_EDGE, 1));
  const half = shortEdge(DIFFICULTY_EDGES.hard, 0.5);
  assert.equal(half.reserves, DIFFICULTY_EDGES.hard.reserves * (1 - SHORTAGE_EDGE.reserves / 2), "on top of what the difficulty gives");
  assert.ok(SHORTAGE_EDGE.mend >= SHORTAGE_EDGE.power * 2, "it is supply that a blockade cuts, more than courage");
  // A side is short by its members, each by what it brings.
  const lacks = (name) => ({ Teutonia: 0.8, Austria: 0 })[name] ?? 0;
  assert.equal(sideShortage(["Teutonia"], lacks, () => 10), 0.8);
  assert.equal(sideShortage(["Teutonia", "Austria"], lacks, () => 10), 0.4);
  assert.equal(sideShortage(["Teutonia", "Austria"], lacks, (name) => (name === "Teutonia" ? 30 : 10)), 0.6);
  assert.equal(sideShortage(["Austria"], lacks, () => 10), 0);
  assert.equal(sideShortage(["Teutonia"], null, () => 10), 0);
  assert.equal(sideShortage([], lacks, () => 10), 0);
});

// An even fight on an even sheet (fronts/handicap.test.js): Borduria advances for `days`.
const legend = { A: "Aland", B: "Borduria", "~": null };
const field = () => syntheticMap({ layout: ["AAAABBBB", "AAAABBBB", "AAAABBBB", "AAAABBBB"], legend, west: 20, north: 52, step: 1, stepLat: 0.5, key: "shortage" });
const fight = ({ short = null, attacker = "Borduria", days = 20, battlefields = undefined, fromDate = undefined } = {}) => {
  const world = field();
  const input = frontInput(world, {
    arenas: new Map(),
    days,
    moments: [{ day: 0, type: "order", battlefield: "The Front", side: attacker, order: "advance", sector: "all" }],
    ...(battlefields ? { battlefields, fromDate } : {}),
    ...(short ? { shortageOf: (name) => short[name] ?? 0 } : {}),
  });
  const result = runFronts(input);
  applyFlips(world, result.flips);
  const [record] = result.battlefields;
  const { held } = readBattlefield(record, world);
  return { record, share: held[0] / (held[0] + held[1]) };
};
const strength = (record, side) => decodeTroops(record.troops[side]).reduce((sum, troop) => sum + Math.max(0, troop.strength), 0);

test("on land a country cut off from the sea loses ground it would have held, and gains less than it would have", () => {
  const plain = fight();
  // Nobody short, and a shortage of nothing, are the engine as it was.
  assert.deepEqual(fight({ short: {} }).record, plain.record);
  assert.deepEqual(fight({ short: { Aland: 0, Borduria: 0 } }).record, plain.record);
  // Aland, attacked, keeps less of the sheet when it is the one blockaded; and more when its attacker is.
  const starved = fight({ short: { Aland: 1 } });
  const relieved = fight({ short: { Borduria: 1 } });
  assert.ok(starved.share < plain.share - 0.02, `blockaded: ${starved.share} against ${plain.share}`);
  assert.ok(relieved.share > plain.share + 0.02, `its attacker blockaded: ${relieved.share} against ${plain.share}`);
  // Half a shortage is between the two.
  const partly = fight({ short: { Aland: 0.5 } });
  assert.ok(partly.share <= plain.share && partly.share >= starved.share, `${starved.share} / ${partly.share} / ${plain.share}`);
  // It is in the reserves a side is raised with: the same army in numbers, with half behind it.
  const raised = fight({ short: { Borduria: 1 }, days: 0 }).record;
  const usual = fight({ days: 0 }).record;
  const troops = decodeTroops(usual.troops[1]).length;
  assert.equal(decodeTroops(raised.troops[1]).length, troops);
  assert.equal(usual.pool[1], troops * POOL_PER_TROOP);
  assert.equal(raised.pool[1], troops * POOL_PER_TROOP * (1 - SHORTAGE_EDGE.reserves));
  assert.equal(raised.pool[0], usual.pool[0], "the other side is raised as ever");
  // And nothing of it is kept with the record: a blockade lifted counts from the next run.
  assert.equal(Object.hasOwn(raised, "edge"), false);
  const next = (short) => fight({ short, battlefields: [usual], fromDate: "2024-03-01", days: 15 });
  assert.ok(strength(next({ Aland: 1 }).record, 0) < strength(next(null).record, 0), "its troops are worn down faster than they are made good");
});

test("under a blockade, a place on a frozen coast is shut by the ice; ice alone blockades nobody", () => {
  const km = (lngA, latA, lngB, latB) => Math.abs(lngA - lngB) * 100 + Math.abs(latA - latB) * 100;
  const stations = [[0, 0], [1, 0], [2, 0], [3, 0]];
  const strong = { lng: 0.5, lat: 0, weight: BLOCKADE_CLOSES * 2 };
  const iced = (lng) => lng >= 2;
  assert.deepEqual(dayPressure({ stations, blockaders: [strong], reach: 100, km, seaShare: 1 }), { pressure: 0.5, covered: 0.5 });
  assert.deepEqual(dayPressure({ stations, blockaders: [strong], reach: 100, km, seaShare: 1, iced }), { pressure: 1, covered: 0.5 }, "the fleet closes half, the ice the rest");
  assert.deepEqual(dayPressure({ stations, blockaders: [], reach: 100, km, seaShare: 1, iced }), { pressure: 0, covered: 0 });
});
