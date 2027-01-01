/*! Open Historia — country dispatches. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createWorldCalendar } from "./worldCalendar.js";
import { editions, worldEdition } from "./worldEditions.js";
import { addGameDays } from "./gameDates.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { normalizeWorldState, normalizeEventEntry } from "./gameState.js";
import { advanceModernDayFinance, modernDayFinanceView, writeModernDayCash } from "./modernDayFinance.js";
import { newsAlerts, newsFeeds } from "./clockNews.js";
import { changesBetween, clockPatch, dayPlan } from "./continuousDay.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), country: "Portugal" };
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
const date = game.gameDate;
const local = (world, issue, country = "Japan", draw = 8) =>
  worldEdition({ world, slot: { date, country, issue, draw }, game });
const civil = (index) => index ? index + Math.floor((index - 1) / 6) : editions.length + Math.floor((editions.length - 1) / 6);

test("a cycle contains each story once, reads in every language and never changes GDP, borders, wars or agreements", () => {
  const clean = structuredClone(origin);
  const titles = new Set();
  for (let i = 0; i < editions.length; i++) {
    const { world, event } = local(origin, civil(i));
    assert.ok(event.title.endsWith(editions[i][0]), event.title);
    titles.add(event.title);
    assert.ok(event.description.includes(editions[i][1]));
    assert.ok(event.description.includes("→"));
    for (const key of ["wars", "agreements", "regionOwnershipOverrides"]) assert.equal(world[key], origin[key]);
    for (const name of event.concerns) {
      assert.notDeepEqual(world.countryStats[name], origin.countryStats[name]);
      assert.equal(world.countryStats[name].economy.gdp, origin.countryStats[name].economy.gdp);
    }
    const translated = worldEdition({ world: origin, game, slot: { date, country: "Japan", issue: civil(i), draw: 8 },
      t: text => "@" + text, nameOf: name => "_" + name });
    assert.deepEqual(translated.world, world);
    assert.ok(translated.event.description.startsWith("@"));
    assert.deepEqual(translated.event.concerns, event.concerns);
  }
  assert.equal(titles.size, editions.length);
  assert.deepEqual(origin, clean);
});

test("diplomatic coverage requires active public ties between countries at peace", () => {
  const pact = { status: "active", type: "trade_economic", parties: ["Japan", "Portugal"] };
  const publish = (deal, patch) => local({ ...origin, ...patch, agreements: [deal] }, civil(6));
  const result = publish(pact);
  assert.deepEqual(result.event.concerns, pact.parties);
  assert.equal(result.event.playerRelated, true);
  assert.equal(result.world.internationalReputation.Portugal, result.world.countryStats.Portugal.indices.internationalReputation);
  for (const priv of [{ secret: true }, { visibility: "private" }, { status: "expired" }, { type: "reparations" }]) {
    assert.deepEqual(publish({ ...pact, ...priv }).event.concerns, ["Japan"]);
  }
  for (const status of ["active", "ceasefire"]) {
    assert.deepEqual(publish(pact, { wars: [{ status, sideA: ["Portugal"], sideB: ["Japan"] }] }).event.concerns, ["Japan"]);
  }
  assert.deepEqual(publish(pact, { modernDayTrade: { sanctions: [
    { from: "Japan", target: "Portugal", sector: "all", date },
  ] } }).event.concerns, ["Japan"]);
});

test("monthly coverage has variety in existing and new games, and the calendar never rerolls the lead", () => {
  for (const start of [date, "2019-08-03"]) {
    const readDay = createWorldCalendar();
    const headlines = new Set();
    let markets = 0, count = 0;
    for (let i = 0; i < 30; i++) {
      const first = addGameDays(start, i);
      const query = { campaignId: "news", first, months: 3, world: origin };
      const slot = readDay(query);
      assert.deepEqual(createWorldCalendar()({ ...query, months: 1 }), slot);
      if (!slot) continue;
      const { event } = worldEdition({ world: origin, slot, game: { ...game, gameDate: first } });
      assert.equal(event.date, first);
      if (slot.issue % 7 === 0) markets++;
      else headlines.add(event.title.split(" · ").at(-1));
      count++;
    }
    assert.ok(count >= 17 && headlines.size >= 13 && markets >= 2 && markets <= 3);
  }
  assert.equal(worldEdition({ world: origin, game, slot: null }).world, origin);
  assert.equal(local({ ...origin, startingStatBaselines: {} }, 2).event, undefined);
});

test("a funded foreign expansion has its own receipt without displacing a story or charging twice", () => {
  const world = structuredClone(origin);
  world.countryStats.Japan.economy.budgetBalance = 3;
  writeModernDayCash(world, "Japan", 1e14, date);
  const { event, receipt, world: after } = local(world, civil(1));
  assert.notEqual(receipt.id, event.id);
  assert.ok(after.modernDayTrade.projects.Japan);
  const account = modernDayFinanceView(after, "Japan", date);
  assert.equal(BigInt(account.cashMinor), 100000000000000n);
  const daily = Math.floor(after.modernDayTrade.projects.Japan.cost / 90);
  assert.ok(daily > 0);
  assert.equal(account.allocation.dailyConstructionMinor, daily);
  const tomorrow = addGameDays(date, 1);
  const post = source => advanceModernDayFinance({ world: source, fromDate: date, toDate: tomorrow });
  const billed = post(after);
  const cash = state => BigInt(modernDayFinanceView(state, "Japan", tomorrow).cashMinor);
  // Keep the civil event's effect on the budget in both runs.
  const sameNews = { ...after, modernDayTrade: world.modernDayTrade };
  assert.equal(cash(post(sameNews)) - cash(billed), BigInt(daily));
  assert.equal(post(billed), billed);
  const events = [receipt, event].map((e, i) => normalizeEventEntry(e, i));
  const feeds = newsFeeds(events, date, game.country);
  assert.equal(feeds.world.length, 2);
  assert.deepEqual(newsAlerts({ date, queue: [], known: new Set() }, feeds, date, true).queue, [events[1]]);
  const yesterday = { ...game, gameDate: addGameDays(date, -1) };
  const base = { game: yesterday, world, events: [], colors: {} };
  const prepared = { base, plan: dayPlan(yesterday, world), world: after, events, changes: changesBetween(world, after), colors: {} };
  const saved = clockPatch(base, prepared).patch;
  assert.equal(saved.events.length, 2);
  assert.equal(clockPatch(saved, prepared).patch, undefined);
});
