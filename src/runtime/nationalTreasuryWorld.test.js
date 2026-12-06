/*! Open Historia - government-authorized Treasury rate review regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import * as authority from "./nationalTreasuryWorld.js";
import { financeSourceText } from "./projectFinanceWorld.js";
import { normalizeWorldState, advanceProjectsInWorld } from "./gameState.js";

const game = { country: "France", gameDate: "1912-01-01", round: 1 };
const event = { id: "tax-act", title: "Budget adopted", date: "1912-01-01",
  description: "France adopts a new ordinary fiscal plan.", playerRelated: true, agency: { principal: "France" } };
const other = { ...event, id: "tax-act-2", description: "France adopts another future budget." };
const account = (owner) => ({
  owner, cashAsOfDate: game.gameDate, liquidCashMinor: 1000,
  source: { kind: "scenario", id: `fixture:${owner}` },
  monthlyCashFlows: { revenueMinor: 101, ordinaryExpenditureMinor: 33 },
});
const fixture = () => normalizeWorldState({
  projects: [], countryStats: { France: { economy: { gdp: 1000000, publicDebt: 30, budgetBalance: -2 } } },
  nationalTreasury: { version: 1, accountingUnit: "USD_2026_CENTS",
    accounts: [account("France"), account("Germany")], settlement: { version: 1, receipts: [] } },
});
const command = (source = event, overrides = {}) => ({
  sourceId: source.id, expectedSource: financeSourceText(source), effectiveDate: "1912-01-12",
  monthlyCashFlows: { revenueMinor: 203, ordinaryExpenditureMinor: 61 }, ...overrides,
});
const context = (world, overrides = {}) => ({ world, game, events: [event, other], ...overrides });
const preview = (world, raw = command(), overrides = {}) =>
  authority.previewTreasuryRateAmendment({ ...context(world, overrides), command: raw });
const apply = (world, review, overrides = {}) =>
  authority.applyReviewedTreasuryRateAmendment({
    ...context(world, overrides), review, approval: "confirm-future-fiscal-rates", ...overrides,
  });

test("preview is pure; explicitly confirmed exact review schedules only the government's rates", () => {
  const before = fixture(), frozen = JSON.stringify(before);
  const reviewed = preview(before);
  assert.equal(JSON.stringify(before), frozen);
  assert.equal(reviewed.entry.owner, "France");
  assert.equal(reviewed.entry.sourceEventId, event.id);
  assert.equal(reviewed.entry.acceptedAt, game.gameDate);
  assert.equal(reviewed.entry.effectiveDate, "1912-01-12");
  const next = apply(before, reviewed);
  assert.equal(JSON.stringify(before), frozen);
  assert.deepEqual(next.nationalTreasury.accounts, before.nationalTreasury.accounts);
  assert.deepEqual(next.nationalTreasury.settlement.rateAmendments, [reviewed.entry]);
  assert.deepEqual(next.nationalTreasury.settlement.receipts, []);
  const { nationalTreasury: oldCash, ...oldRest } = before;
  const { nationalTreasury: newCash, ...newRest } = next;
  assert.deepEqual(newRest, oldRest);
  assert.deepEqual(newCash.accounts, oldCash.accounts);
  assert.deepEqual(normalizeWorldState(JSON.parse(JSON.stringify(next))).nationalTreasury, newCash);
});

test("requires explicit confirmation and refuses altered review or stale Treasury/clock", () => {
  const world = fixture(), reviewed = preview(world);
  assert.throws(() => apply(world, reviewed, { approval: undefined }), /Treasury:/);
  const corrupt = structuredClone(reviewed);
  corrupt.entry.monthlyCashFlows.revenueMinor = 999;
  assert.throws(() => apply(world, corrupt), /Treasury:/);
  const altered = structuredClone(reviewed);
  altered.command.monthlyCashFlows.ordinaryExpenditureMinor = 999;
  assert.throws(() => apply(world, altered), /Treasury:/);
  assert.throws(() => apply(world, reviewed, { game: { ...game, round: 2 } }), /Treasury:/);
  const next = apply(world, reviewed);
  const unrelated = preview(world, command(other, { effectiveDate: "1912-02-01" }));
  assert.throws(() => apply(next, unrelated), /Treasury:/);
  assert.throws(() => apply(world, reviewed, { game: { ...game, country: "Germany" } }), /Treasury:/);
});

test("requires a uniquely recorded eligible source, exact reviewed text, and accepted date", () => {
  const world = fixture(), reviewed = preview(world);
  for (const events of [
    [], [event, event], [{ ...event, description: "Changed policy" }],
    [{ ...event, playerRelated: false }], [{ ...event, audience: ["France"] }],
    [{ ...event, kind: "espionage" }], [{ ...event, agency: { principal: "Germany" } }],
  ]) assert.throws(() => apply(world, reviewed, { events }), /Treasury:/);
  const future = { ...event, date: "1912-01-02" };
  const malformed = { ...event, date: "1912-02-30" };
  for (const source of [future, malformed]) {
    assert.throws(() => preview(world, command(source), { events: [source] }), /Treasury:/);
  }
});

test("no shared, hidden, interactive, read-only, nonmonetary or foreign-government booking", () => {
  const world = fixture(), reviewed = preview(world);
  for (const override of [{ shared: true }, { unseen: true }]) {
    assert.throws(() => preview(world, command(), override), /Treasury:/);
    assert.throws(() => apply(world, reviewed, override), /Treasury:/);
  }
  assert.throws(() => preview({ ...world, activeInteractive: { id: "scene" } }), /Treasury:/);
  const readOnly = structuredClone(world);
  delete readOnly.nationalTreasury.settlement;
  assert.throws(() => preview(readOnly), /Treasury:/);
  assert.throws(() => preview({ ...world, projectFundingMode: "nonmonetary" }), /Treasury:/);
  assert.throws(() => preview(world, command(event, { owner: "Germany" })), /Treasury:/);
  assert.throws(() => preview(world, command(), { game: { ...game, country: "Spain" } }), /Treasury:/);
});

test("duplicate events, backdating and malformed rate pairs fail without changing state", () => {
  const world = fixture(), approved = apply(world, preview(world));
  assert.throws(() => preview(approved, command(event, { effectiveDate: "1912-02-01" })), /Treasury:/);
  assert.throws(() => preview(world, command(event, { effectiveDate: game.gameDate })), /Treasury:/);
  assert.throws(() => preview(world, command(event, { monthlyCashFlows: { revenueMinor: 100 } })), /Treasury:/);
  assert.throws(() => preview(world, command(event, { monthlyCashFlows: { revenueMinor: 1.1, ordinaryExpenditureMinor: 0 } })), /Treasury:/);
});

test("reviewed source flows into native daily settlement, leaving foreign account on opening rates", () => {
  const world = fixture(), approved = apply(world, preview(world));
  const next = advanceProjectsInWorld({ baseWorld: approved, world: approved,
    fromDate: game.gameDate, toDate: "1912-01-31", host: "France" }).world;
  const receipts = next.nationalTreasury.settlement.receipts;
  assert.equal(receipts[0].revenueMinor, 169);
  assert.equal(receipts[0].closingCashMinor, 1118);
  assert.equal(receipts[1].revenueMinor, 101);
  assert.equal(receipts[1].closingCashMinor, 1068);
  assert.deepEqual(receipts[0].rateAmendmentIds, [approved.nationalTreasury.settlement.rateAmendments[0].id]);
  assert.equal("rateAmendmentIds" in receipts[1], false);
});

test("review binds current finance history and the actual settled clock", () => {
  const world = fixture(), reviewed = preview(world);
  const withFinance = { ...world, projectFinance: { version: 1, receipts: [] } };
  assert.throws(() => apply(withFinance, reviewed), /Treasury:.*changed/);
  assert.throws(() => preview(world, command(), { game: { ...game, gameDate: "1912-01-02" } }), /Treasury:.*clock/);
});

test("government source aliases resolve to the existing account, not a new account", () => {
  const world = normalizeWorldState({
    ...fixture(),
    polityOverrides: { France: { code: "France", name: "French Republic", status: "active" } },
  });
  const renamed = { ...game, country: "French Republic" };
  const source = { ...event, agency: { principal: "French Republic" } };
  const reviewed = preview(world, command(source), { game: renamed, events: [source] });
  const next = apply(world, reviewed, { game: renamed, events: [source] });
  assert.equal(reviewed.entry.owner, world.nationalTreasury.accounts[0].owner);
  assert.deepEqual(next.nationalTreasury.accounts, world.nationalTreasury.accounts);
});

test("reviewing a future policy after accepted cash never rewrites previous period receipts", () => {
  const world = fixture();
  const accepted = advanceProjectsInWorld({ baseWorld: world, world, fromDate: game.gameDate,
    toDate: "1912-01-10", host: "France" }).world;
  const laterGame = { ...game, gameDate: "1912-01-10", round: 2 };
  const reviewed = preview(accepted, command(), { game: laterGame });
  const next = apply(accepted, reviewed, { game: laterGame });
  assert.deepEqual(next.nationalTreasury.settlement.receipts, accepted.nationalTreasury.settlement.receipts);
  assert.equal(reviewed.entry.afterReceiptId, accepted.nationalTreasury.settlement.receipts[0].id);
  assert.equal(reviewed.entry.acceptedAt, laterGame.gameDate);
});
