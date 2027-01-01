/*! Open Historia — scheduled world news. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { addGameDays, addGameMonths, compareGameDates } from "./gameDates.js";
import { changesBetween, clockPatch, dayPlan } from "./continuousDay.js";
import { normalizeEventEntry, normalizeWorldState } from "./gameState.js";
import { createWorldCalendar, planWorldCalendar, resolveWorldEvent } from "./worldCalendar.js";
import { recentNews } from "./clockNews.js";

const sheet = () => ({ stability: 52, economy: { gdp: 10000000, inflation: 2, unemployment: 5, gdpGrowth: 1, budgetBalance: 0 } });
const fresh = () => ({ countryStats: { Aland: sheet(), Borduria: sheet(), Cisland: sheet() }, wars: [] });
const first = "2016-01-31", campaignId = "one";
const sample = { first, campaignId, names: Object.keys(fresh().countryStats) };
const slot = { date: first, country: "Aland", kind: 2, draw: 4 };
const settle = (world, other = {}) => resolveWorldEvent({ date: first, round: 2, slot, world, ...other });

test("one or three calendar months include leap days without rerolling on a settings change", () => {
  const one = planWorldCalendar({ ...sample, months: 1 });
  const three = planWorldCalendar({ ...sample, months: 3 });
  assert.ok(one.size >= 14 && three.size >= 44);
  assert.ok([...three.keys()].every(key => compareGameDates(key, addGameMonths(first, 3)) < 0));
  for (const [key, value] of one) assert.deepEqual(three.get(key), value);
  assert.ok(new Set([...three.values()].map(item => item.country)).size > 1);
  assert.equal(planWorldCalendar({ ...sample, months: 0 }).size, 0);
});

test("reopening, rewinding or changing the buffer leaves each day's story unchanged", () => {
  const read = createWorldCalendar();
  const world = fresh();
  const dates = Array.from({ length: 105 }, (_, i) => addGameDays(first, i));
  const get = (first, months, cache = read) => cache({ first, campaignId, months, world });
  const long = dates.map(date => get(date, 3));
  assert.deepEqual(dates.map(date => get(date, 1)), long);
  assert.deepEqual(dates.map(date => get(date, 1, createWorldCalendar())), long);
  assert.equal(get(first, 0), null);
  const old = long.find(Boolean);
  delete world.countryStats[old.country];
  assert.notEqual(get(old.date, 3)?.country, old.country);
});

test("the day checks war, agreements, dissolved countries and current values before a story can have an effect", () => {
  const world = fresh(), copy = structuredClone(world);
  const normal = settle(world);
  assert.deepEqual(world, copy);
  assert.equal(normal.world.countryStats.Aland.economy.unemployment, 4.88);
  assert.equal(normal.world.countryStats.Aland.economy.gdp, sheet().economy.gdp);
  assert.equal(normal.world.countryStats.Borduria, world.countryStats.Borduria);
  assert.equal(settle(world, { date: "2016-01-30" }).world, world);
  const gone = { ...world, polityOverrides: { Aland: { status: "dissolved" } } };
  assert.equal(settle(gone).world, gone);
  const conflict = { ...world, wars: [{ status: "active", sideA: ["Borduria"], sideB: ["Aland"] }] };
  assert.match(settle(conflict).event.title, /supplies/);
  const deal = { type: "trade_economic", status: "active", parties: ["Aland", "Borduria"] };
  const shared = settle({ ...world, agreements: [deal] }, { slot: { ...slot, kind: 15 } });
  assert.deepEqual(shared.event.concerns, deal.parties);
  const hidden = settle({ ...world, agreements: [{ ...deal, visibility: "private" }] }, { slot: { ...slot, kind: 15 } });
  assert.deepEqual(hidden.event.concerns, ["Aland"]);
  assert.equal(shared.world.countryStats.Borduria.economy.gdpGrowth, 1.08);
  assert.equal(shared.world.countryStats.Cisland.economy.gdpGrowth, 1);
  assert.equal(settle(world, { slot: null }).world, world);
});

test("the event, economy and date are saved together, never on a failed or repeated commit", () => {
  const game = { country: "Aland", round: 1, gameDate: addGameDays(first, -1) };
  const base = { game, world: fresh(), events: [], colors: {} };
  const { world, event } = settle(base.world);
  const prepared = { base, plan: dayPlan(game, base.world), world, colors: {}, changes: changesBetween(base.world, world),
    events: [normalizeEventEntry(event)] };
  assert.equal(recentNews(prepared.events, game.gameDate, game.country).length, 0);
  const changed = structuredClone(base);
  changed.world.countryStats.Aland.stability--;
  assert.deepEqual(clockPatch(changed, prepared), { retry: true });
  const saved = clockPatch(base, prepared).patch;
  assert.equal(saved.events.length, 1);
  assert.equal(saved.events[0].date, first);
  assert.equal(saved.events[0].id, saved.world.simulationHistory[0].eventIds[0]);
  assert.equal(normalizeWorldState(saved.world).countryStats.Aland.economy.unemployment, 4.88);
  assert.equal(clockPatch(saved, prepared).patch, undefined);
});
