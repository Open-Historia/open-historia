/*! Open Historia — production on the Projects board. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addGameDays } from "../../runtime/gameDates.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { seedOpeningEconomy } from "../../runtime/modernDayEconomy.js";
import { modernDayFinanceView, writeModernDayCash } from "../../runtime/modernDayFinance.js";
import { quoteExpansion } from "../../runtime/productionProgram.js";
import { finishSupplyProjects, supplyDecision } from "../../runtime/supplyDecisions.js";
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

test("an expansion displays the daily bill through reload and completion without entering monthly project funding", () => {
  const read = key => JSON.parse(readFileSync(new URL("../../../server/seed/default/" + key + ".json", import.meta.url), "utf8"));
  const game = { ...read("game"), country: owner };
  const date = game.gameDate;
  const seed = read("world");
  const world = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
  writeModernDayCash(world, owner, 3000000000000, date);
  const offer = quoteExpansion(world, owner, date, "energy");
  const order = { type: "expand", actor: owner, target: owner, sector: "energy", review: offer.review, revision: 0 };
  const buy = world => supplyDecision({ world, game, events: [] }, order, "default", text, text);
  const reload = world => normalizeWorldState(JSON.parse(JSON.stringify(world)));
  const balance = world => BigInt(modernDayFinanceView(world, owner, date).cashMinor);
  const saved = reload(buy(world).world);
  assert.equal(balance(world), balance(saved));
  assert.equal(cards(saved, date)[0].paidMinor, 0);
  assert.equal(cards(saved, date)[0].dailyMinor, offer.dailyMinor);
  assert.equal(buy(saved), null, "even enough cash for two more cannot duplicate a pending expansion");
  const before = structuredClone(saved);
  const card = cards(saved, addGameDays(date, 45))[0];
  assert.equal(card.paidMinor, Math.floor(offer.cost / 2));
  assert.equal(card.paidMinor + card.remainingMinor, offer.cost);
  assert.deepEqual(saved, before);
  const end = addGameDays(date, 90);
  const done = reload(finishSupplyProjects(saved, end, game, text, text).world);
  assert.equal(balance(done), balance(saved));
  assert.equal(cards(done, end)[0].paidMinor, offer.cost);
  assert.equal(cards(done, end)[0].remainingMinor, 0);
  assert.equal(cards(done, end)[0].dailyMinor, 0);
  assert.deepEqual(done.projects, world.projects);
  assert.equal(done.modernDayTrade.completed[owner].length, 1);
});

test("unpaid stages stay in queue order after a reorder and keep their identities as work advances", () => {
  const metals = { serial: 2, key: "metals", cost: 4000, billing: "daily" };
  const food = { serial: 3, key: "food", cost: 5000, billing: "daily" };
  const withQueue = rows => ({ ...original, modernDayTrade: { ...original.modernDayTrade, queues: { Portugal: rows } } });
  const queued = withQueue([metals, food]);
  const rows = cards(queued);
  assert.deepEqual(rows.map(row => row.status), ["active", "planning", "planning"]);
  for (const key of ["updated", "finish", "progress", "cost"]) assert.deepEqual(sortProjects(rows, key), rows);
  assert.deepEqual(sortProjects(rows, "name").map(row => row.place || 0), [2, 0, 1]);
  assert.equal(rows[1].paidMinor, 0);
  assert.equal(rows[1].remainingMinor, 4000);
  assert.equal(rows[1].startedAt, rows[0].targetDate);
  assert.equal(rows[2].startedAt, rows[1].targetDate);
  const after = cards(withQueue([food, metals]));
  assert.equal(rows[1].id, after[2].id);
  assert.equal(rows[2].id, after[1].id);
  const advanced = finishSupplyProjects(queued, due, { country: owner, round: 6 }, text, text);
  const next = cards(advanced.world, due);
  assert.equal(next[0].id, rows[1].id);
  assert.equal(next[0].status, "active");
  assert.equal(next[0].paidMinor, 0);
  assert.equal(next[0].dailyMinor, 44);
  assert.equal(next[1].place, 1);
  assert.equal(next[2].status, "complete");
});

test("repair labels follow the current queue and finished receipts retain the actual work", () => {
  const phase = n => ({ serial: n, billing: "daily", cost: 900, key: "industry" });
  const trade = { ...original.modernDayTrade, reconstruction: { Portugal: 20 },
    queues: { Portugal: [phase(2), { ...phase(3), key: "food" }, phase(4)] } };
  const broken = { ...original, modernDayTrade: trade };
  const expected = ["Rebuild industry", "Rebuild industry", "Expand domestic production", "Expand domestic production"];
  const labels = (world, day) => cards(world, day).map(row => row.name.split(" · ")[0]);
  assert.deepEqual(labels(broken, today), expected);
  assert.equal(legacy.repair, undefined);
  assert.equal(trade.queues.Portugal[0].repair, undefined);
  const end = addGameDays(due, 270);
  const restored = finishSupplyProjects(broken, end, { country: owner, round: 1 }, text, text);
  assert.deepEqual(labels(restored.world, end), ["Industrial capacity restored", "Industrial capacity restored", ...expected.slice(2)]);
  assert.deepEqual(labels(original, today), ["Expand domestic production"]);
});
