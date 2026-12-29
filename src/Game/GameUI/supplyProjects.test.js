/*! Open Historia — production on the Projects board. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addGameDays } from "../../runtime/gameDates.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { seedOpeningEconomy } from "../../runtime/modernDayEconomy.js";
import { modernDayFinanceView, writeModernDayCash } from "../../runtime/modernDayFinance.js";
import { tradeMarkets } from "../../runtime/modernDayTrade.js";
import { finishSupplyProjects, investment, supplyDecision } from "../../runtime/supplyDecisions.js";
import { filterProjects, isProjectClosed, sortProjects } from "../../runtime/projects.js";
import { ownSupplyWork, supplyProjectCards } from "./supplyProjects.js";

const owner = "Portugal", due = "2017-08-18", today = "2017-07-04";
const text = key => key;
const legacy = { key: "industry", due };
const original = { countryStats: { Portugal: {}, Japan: {} },
  modernDayTrade: { projects: { Portugal: legacy, Japan: { key: "metals", due, cost: 123 } } } };
const own = world => ownSupplyWork(world, owner);
const cards = (world, day = today) => supplyProjectCards(own(world), owner, day, text);

test("an existing production project uses the game calendar, the player's language, search and board sorting", () => {
  const language = { "Expand domestic production": "Расширить внутреннее производство",
    "Domestic production": "Внутреннее производство", "Industrial inputs": "Промышленное сырьё" };
  const rows = supplyProjectCards(ownSupplyWork(original, "PRT"), owner, today, k => language[k], "ru");
  assert.equal(rows.length, 1);
  const [project] = rows;
  assert.equal(project.name, "Расширить внутреннее производство · Промышленное сырьё");
  assert.equal(project.startedAt, "2017-05-20");
  assert.equal(project.targetDate, due);
  assert.match(project.dueLabel, /18 авг.*2017/);
  assert.equal(project.progress, 50);
  assert.equal(isProjectClosed(project), false);
  assert.equal(project.paidMinor, undefined);
  assert.equal(project.plan, undefined);
  assert.deepEqual(filterProjects(rows, { query: "сырь", tags: ["Внутреннее производство"] }), rows);
  assert.deepEqual(filterProjects(rows, { query: "2017-08-18" }), rows);
  const other = { targetDate: "2017-08-19", progress: 5, status: "active" };
  for (const key of ["finish", "progress"]) assert.equal(sortProjects([other, project], key)[0], project);
  assert.equal(cards(original, "2017-05-20")[0].progress, 0);
  assert.equal(cards(original, "2017-08-17")[0].progress, 98);
});

test("production receipts appear in Closed only after settlement, with no inferred payment on old saves", () => {
  const finish = (world, date) => finishSupplyProjects(world, date, { country: owner, round: 5 }, text, text);
  assert.equal(finish(original, today).world, original);
  const paid = finish(original, due);
  assert.deepEqual(finish(original, "2017-11-01"), paid);
  const [closed] = cards(paid.world, due);
  assert.equal(closed.id, cards(original)[0].id);
  assert.ok(isProjectClosed(closed));
  assert.equal(closed.completedAt, due);
  assert.equal(closed.progress, 100);
  assert.ok(!closed.paidMinor);
  assert.equal(cards(paid.world, today).length, 0);
  assert.equal(finish(paid.world, due).reports.length, 0);
  assert.equal(cards(finish(paid.world, due).world, due).length, 1);
  assert.equal(paid.world.modernDayTrade.capacity.Portugal.industry, 10);
  assert.equal(own(original).active, legacy);
});

test("production receipts stay private across country changes and invalid sectors or dates cannot create cards", () => {
  assert.deepEqual(supplyProjectCards(own(original), "Japan", today, text), []);
  assert.equal(ownSupplyWork(original, "Canada"), null);
  const projects = { Portugal: { ...legacy, key: "coal" } };
  const completed = { Portugal: [{ ...legacy, due: "invalid" }, null] };
  assert.deepEqual(cards({ modernDayTrade: { projects, completed } }), []);
  assert.deepEqual(cards(original, "wrong"), []);
});

test("an expansion is prepaid once, survives reload and completion without entering monthly project funding", () => {
  const read = key => JSON.parse(readFileSync(new URL("../../../server/seed/default/" + key + ".json", import.meta.url), "utf8"));
  const game = { ...read("game"), country: owner };
  const date = game.gameDate;
  const seed = read("world");
  const world = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
  const offer = investment(world, owner, "energy", date, tradeMarkets(world).get(owner));
  const order = { type: "invest", actor: owner, target: owner, sector: "energy", review: offer.cost, revision: 0 };
  const buy = world => supplyDecision({ world, game, events: [] }, order, "default", text, text);
  const reload = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
  const balance = world => BigInt(modernDayFinanceView(world, owner, date).cashMinor);
  writeModernDayCash(world, owner, offer.cost * 3, date);
  const saved = reload(buy(world).world);
  assert.equal(balance(world) - balance(saved), BigInt(offer.cost));
  assert.equal(buy(saved), null, "even enough cash for two more cannot duplicate a pending expansion");
  const before = structuredClone(saved);
  assert.equal(cards(saved, addGameDays(date, 45))[0].paidMinor, offer.cost);
  assert.deepEqual(saved, before);
  const end = addGameDays(date, 90);
  const done = reload(finishSupplyProjects(saved, end, game, text, text).world);
  assert.equal(balance(done), balance(saved));
  assert.equal(cards(done, end)[0].paidMinor, offer.cost);
  assert.deepEqual(done.projects, world.projects);
  assert.equal(done.modernDayTrade.completed[owner].length, 1);
});
