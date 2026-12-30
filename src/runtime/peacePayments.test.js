/*! Open Historia — national payments under a peace treaty. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeWorldState } from "./gameState.js";
import { addGameDays } from "./gameDates.js";
import { advanceDailyEconomy } from "./dailyEconomy.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { advanceModernDayFinance, modernDayFinanceView as view, writeModernDayCash } from "./modernDayFinance.js";
import { nationalTreasuryView } from "./nationalTreasuryView.js";
import { modernReparationIds, peaceObligations } from "./peacePayments.js";
import { reparationsOf } from "./peaceTerms.js";
import { previewProjectLimit } from "./projectAllowance.js";
import { turnWarAndPeace } from "../Game/AI/warAndPeace.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const game = { ...read("game"), country: "Portugal" };
const first = game.gameDate, second = addGameDays(first, 1), third = addGameDays(first, 2);
const source = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(source, source, null, game, "default"));
const payer = "Spain", receiver = "Portugal", bank = "Germany";
const names = [payer, receiver, bank];
const contract = (a = payer, b = receiver, warId = "settlement") => reparationsOf({
  reparations: { payer: a, receiver: b, share: 0.0124, years: 6 },
}, { date: first, warId })[0];
function campaign(funded = true) {
  const w = structuredClone({
    builtInMap: origin.builtInMap, reparations: [contract()],
    countryStats: Object.fromEntries(names.map(name => [name, origin.countryStats[name]])),
    polityOverrides: Object.fromEntries(names.map(name => [name, origin.polityOverrides[name]])),
    nationalTreasury: { ...origin.nationalTreasury, accounts: origin.nationalTreasury.accounts.filter(a => names.includes(a.owner)) },
  });
  for (const name of names) writeModernDayCash(w, name, funded ? 100000000000000 : 0, first);
  return w;
}
const reload = w => normalizeWorldState(JSON.parse(JSON.stringify(w)));
const post = (w, fromDate = first, toDate = addGameDays(fromDate, 1), more = {}) =>
  advanceModernDayFinance({ world: w, before: w, fromDate, toDate, game, ...more });
const cash = (w, name) => BigInt(w.nationalTreasury.accounts.find(a => a.owner === name).liquidCashMinor);
const due = (w, days) => BigInt(w.countryStats[payer].economy.gdp) * 100n * 124n * BigInt(days) / 3650000n;

test("the day after peace transfers exact cash, never a second adjustment of the debt ratio", () => {
  const w = campaign();
  const ids = modernReparationIds(w);
  assert.deepEqual(ids, [w.reparations[0].id]);
  const settled = turnWarAndPeace({ world: w, baseWorld: w, players: [receiver], round: 7, date: second, days: 1,
    deferredReparationIds: ids });
  assert.equal(settled.reparations[0].paidDays, 0);
  assert.equal(settled.countryStats[payer].economy.publicDebt, w.countryStats[payer].economy.publicDebt);
  const control = post({ ...settled, reparations: [] });
  const result = post(settled);
  const amount = due(w, 1);
  assert.equal(result.reparations[0].paidDays, 1);
  assert.equal(cash(result, receiver) - cash(control, receiver), amount);
  assert.equal(cash(control, payer) - cash(result, payer), amount);
  for (const name of names) {
    assert.equal(result.countryStats[name].economy.publicDebt, control.countryStats[name].economy.publicDebt);
    const projected = view(settled, name, first);
    assert.equal(cash(result, name) - cash(w, name), BigInt(projected.dailyCashChangeMinor));
  }
  assert.equal(BigInt(view(settled, payer, first).allocation.paymentsOutMinor), due(w, 30));
  assert.equal(BigInt(view(settled, receiver, first).allocation.paymentsInMinor), due(w, 30));
  assert.equal(BigInt(view(result, receiver, second).posting.paymentsInMinor), amount);
  assert.equal(BigInt(view(result, payer, second).posting.paymentsOutMinor), amount);
  assert.equal(post(result), result);
  const saved = reload(result);
  const next = post(saved, second, third);
  assert.equal(next.reparations[0].paidDays, 2);
  assert.equal(BigInt(next.modernDayFinance.peacePayments.rows[0].paidMinor), due(w, 2) - amount);
  assert.equal(cash(next, receiver), cash(post(w, first, third), receiver));
  assert.equal(cash(next, payer), cash(post(w, first, third), payer));
});

test("insufficient funds stay owed after the term, are private and clear once cash arrives", () => {
  const w = campaign(false);
  w.reparations[0].days = 1;
  const control = post({ ...w, reparations: [] });
  const next = reload(post(w));
  assert.equal(cash(next, receiver), cash(control, receiver));
  assert.equal(next.countryStats[payer].economy.publicDebt, control.countryStats[payer].economy.publicDebt);
  assert.equal(next.reparations[0].cashOutstanding, true);
  assert.equal(BigInt(view(next, receiver, second).allocation.overdueInMinor), due(w, 1));
  assert.equal(BigInt(view(next, payer, second).allocation.overdueOutMinor), due(w, 1));
  assert.equal(view(next, receiver, second).allocation.paymentsInMinor, 0);
  assert.deepEqual(peaceObligations(next, bank), []);
  const desk = (who, target) => nationalTreasuryView(next, { country: who, gameDate: second }, { target });
  const own = desk(receiver, receiver).reparationObligations;
  assert.equal(own.length, 1);
  assert.equal(own[0].direction, "receivable");
  assert.equal(own[0].counterparty, payer);
  assert.equal(desk(bank, receiver).status, "unavailable");
  assert.equal(desk(bank, bank).reparationObligations, undefined);
  writeModernDayCash(next, payer, 100000000000000, second);
  assert.equal(BigInt(view(next, receiver, second).allocation.dayInMinor), due(w, 1));
  const funded = reload(post(next, second, third));
  assert.equal(funded.reparations.length, 0);
  assert.deepEqual(peaceObligations(funded, payer), []);
  assert.equal(BigInt(funded.modernDayFinance.byPolity[receiver].receivedMinor), due(w, 1));
  assert.equal(view(funded, receiver, third).allocation.paymentsInMinor, 0);
});

test("a transfer cannot be respent on another peace the same day and the surplus cap follows receipts", () => {
  const w = campaign(false);
  writeModernDayCash(w, payer, 100000000000000, first);
  w.reparations.push(contract(receiver, bank, "other"));
  const projected = view(previewProjectLimit(w, receiver, "surplus"), receiver, first);
  const next = post(w);
  assert.equal(next.modernDayFinance.byPolity[bank].receivedMinor, 0);
  assert.equal(BigInt(next.modernDayFinance.byPolity[receiver].receivedMinor), due(w, 1));
  const net = BigInt(projected.dailyBalanceMinor);
  assert.equal(BigInt(projected.allocation.dailySurplusMinor), net > 0n ? net : 0n);
  const reversed = post({ ...w, reparations: [...w.reparations].reverse() });
  for (const owner of names) assert.equal(cash(reversed, owner), cash(next, owner));
});

test("adopted accounts, authored ledgers, a new treaty at closing and repeated days are not charged", () => {
  const w = campaign();
  for (const other of [{ ...w, builtInMap: "another" }, { ...w, startingStatBaselines: {} },
    { ...w, nationalTreasury: { ...w.nationalTreasury, settlement: {} } },
    { ...w, nationalTreasury: { ...w.nationalTreasury, accounts: w.nationalTreasury.accounts.filter(a => a.owner !== receiver) } }]) {
    assert.deepEqual(modernReparationIds(other), []);
  }
  const after = advanceModernDayFinance({ world: w, before: { ...w, reparations: [] }, fromDate: first, toDate: second });
  assert.equal(after.reparations[0].paidDays, 0);
  const day = advanceDailyEconomy({ world: w, baseWorld: w, game, scenarioId: "default", fromDate: first, toDate: second });
  assert.equal(day.reparations[0].paidDays, 1);
  assert.equal(advanceDailyEconomy({ world: day, baseWorld: day, game, scenarioId: "default", fromDate: first, toDate: second }), day);
});
