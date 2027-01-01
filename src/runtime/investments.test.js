/*! Open Historia — investment decisions, site ownership and dated income. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { addGameDays } from "./gameDates.js";
import { normalizeWorldState } from "./gameState.js";
import { seedOpeningEconomy } from "./modernDayEconomy.js";
import { ownSupplyWork, supplyProjectCards } from "../Game/GameUI/supplyProjects.js";
import { investmentReview } from "./investmentOrders.js";
import { changeBook, investmentRows, investmentIncome, investedCapacity } from "./investmentBook.js";
import { investmentYield } from "./investmentTerms.js";
import { investmentDecision } from "./investmentOrders.js";
import { investmentName } from "./investmentBook.js";
import { settleSupply, supplyDecision } from "./supplyDecisions.js";
import { settleSupplyPeriod } from "./strategicReserves.js";
import { formatEconomicDisplayMinor } from "./economicDisplayCurrency.js";
import { quoteExpansion, quoteRepayment } from "./productionProgram.js";
import { previewSanctions, tradeMarkets } from "./modernDayTrade.js";
import { productionSite } from "./industry.js";
import { factoryRegions, openArea } from "./factoryRegions.js";
import { capacityOf } from "./factoryLine.js";
import { movePublicFunds, modernDayFinanceView, writeModernDayCash } from "./modernDayFinance.js";
import { intervalWorld } from "./supplyCalendar.js";
import { renamedGovernment } from "./modernDayNames.js";

const read = k => JSON.parse(readFileSync(new URL("../../server/seed/default/" + k + ".json", import.meta.url), "utf8"));
const owner = "Portugal", host = "Denmark";
const game = { ...read("game"), country: owner };
const first = game.gameDate, day = n => addGameDays(first, n);
const seed = read("world");
const origin = normalizeWorldState(seedOpeningEconomy(seed, seed, null, game, "default"));
writeModernDayCash(origin, owner, 5e13, first);
writeModernDayCash(origin, host, 5e13, first);
const text = k => k;
const reload = w => normalizeWorldState(JSON.parse(JSON.stringify(w)));
const balance = (w, country = owner, d = first) => BigInt(modernDayFinanceView(w, country, d).cashMinor);
const offer = fields => ({ op: "send", terms: { host, kind: "energy", region: "", stake: 100, lots: 1, years: 1, tax: 0, ...fields } });
const signed = { op: "sign", id: 1 };
const quote = (world, order, date = first) => investmentReview(world, owner, date, order);
const act = (world, order, date = first, review = quote(world, order, date)?.review) =>
  supplyDecision({ world, game: { ...game, gameDate: date }, events: [] },
    { actor: owner, type: "investment", revision: 0, target: owner, sector: order, review }, "default", text, text);
const step = (world, start, end) => settleSupply(world, day(end), game, text, text, day(start), null, world);
const paid = (before, start, end, ledger = step(before, start, end).world) => settleSupplyPeriod({
  world: ledger, before, game, fromDate: day(start), toDate: day(end),
}, text, text).world;
const last = world => investmentRows(world).at(-1);

test("only the investor can sign a reviewed counteroffer. No early cash, stale acceptance or double charge", () => {
  const opening = structuredClone(origin);
  const send = offer({});
  const result = act(origin, send);
  const pending = reload(result.world);
  assert.deepEqual(origin, opening);
  assert.equal(last(pending).status, "counter");
  assert.ok(last(pending).tax > 0);
  assert.equal(result.letter.sender, host);
  assert.ok(result.letter.text.includes("Local profit tax " + last(pending).tax + "%"));
  assert.deepEqual(result.event.audience, [owner, host]);
  assert.equal(balance(origin), balance(pending));
  assert.equal(balance(origin, host), balance(pending, host));
  assert.equal(act(pending, send), null);
  const stale = quote(pending, signed).review;
  const changed = movePublicFunds(pending, owner, first, -100n);
  assert.equal(act(changed, signed, first, stale), null);
  assert.equal(act(pending, signed, day(30), stale), null);
  assert.equal(investmentDecision(pending, host, first, { sector: signed, review: stale }, text, text), null);
  const refused = act(pending, { op: "withdraw", id: 1 }).world;
  assert.equal(last(refused).status, "withdrawn");
  assert.equal(act(refused, signed, first, stale), null);
  const expired = step(pending, 0, 31);
  assert.equal(last(expired.world).status, "expired");
  assert.equal(balance(expired.world), balance(origin));
  const funded = act(pending, signed).world;
  assert.equal(balance(origin) - balance(funded), BigInt(last(funded).principal));
  assert.equal(act(reload(funded), signed, first, stale), null);
  assert.equal(last(funded).status, "building");
  assert.equal(last(funded).next, day(90));
  assert.equal(last(funded).stake, 100);
  const blocked = previewSanctions(pending, owner, host, "energy", first);
  assert.equal(act(blocked.world, signed), null);
  const prior = { ...pending, relations: [{ a: host, b: owner, score: -90 }] };
  assert.equal(act(prior, signed), null);
  const hostile = act({ ...origin, relations: prior.relations }, send);
  assert.equal(last(hostile.world).status, "declined");
  assert.equal(balance(hostile.world), balance(origin));
});

test("a wholly foreign business pays local taxes only. The treasury posts profits once, on the due date", () => {
  const proposed = act(origin, offer({ tax: 30 })).world;
  assert.equal(last(proposed).status, "offer");
  const funded = act(proposed, signed).world;
  assert.equal(investedCapacity(funded.modernDayTrade, host, "energy"), 0);
  const opened = step(funded, 0, 90);
  assert.equal(last(opened.world).status, "operating");
  assert.equal(investedCapacity(opened.world.modernDayTrade, host, "energy"), 2);
  assert.equal(last(opened.world).earned, 0);
  assert.equal(step(opened.world, 0, 90).reports.length, 0);
  const earned = step(funded, 0, 120);
  const income = investmentIncome(earned.world, first, day(120));
  const row = last(earned.world);
  assert.ok(row.taxPaid > 0 && row.earned > 0);
  assert.equal(row.partnerPaid, 0);
  assert.equal(income.get(host).get(day(120)).revenue, BigInt(row.taxPaid));
  assert.equal(income.get(owner).get(day(120)).revenue, BigInt(row.earned));
  assert.equal(income.get(owner).size, 1);
  const settled = paid(funded, 0, 120, earned.world);
  const posted = last(settled);
  const receipts = investmentIncome(settled, first, day(120));
  const control = paid(funded, 0, 120, changeBook(earned.world, { payments: [], postingDays: [] }));
  for (const [country, amount] of [[host, posted.taxPaid], [owner, posted.earned]]) {
    assert.equal(receipts.get(country).get(day(120)).revenue, BigInt(amount));
    assert.equal(balance(settled, country, day(120)) - balance(control, country, day(120)), BigInt(amount));
    assert.equal(Number(settled.modernDayFinance.byPolity[country].investmentIncomeMinor), amount);
  }
  const split = paid(reload(paid(funded, 0, 89)), 89, 120);
  assert.deepEqual(last(split), posted);
  assert.equal(balance(split, owner, day(120)), balance(settled, owner, day(120)));
  const sale = { op: "sell", id: row.id };
  const sold = act(settled, sale, day(120)).world;
  assert.equal(balance(sold, owner, day(120)) - balance(settled, owner, day(120)), BigInt(last(sold).recovered));
  assert.ok(last(sold).recovered < row.principal);
  assert.equal(act(sold, sale, day(120)), null);
  assert.equal(investedCapacity(sold.modernDayTrade, host, "energy"), 2);
  const mature = step(funded, 0, 455).world;
  assert.equal(last(mature).status, "matured");
  assert.equal(last(mature).paidPeriods, 12);
  assert.equal(last(mature).recovered, row.principal);
  assert.equal(investmentIncome(mature, first, day(455)).get(owner).get(day(455)).principal, BigInt(row.principal));
  assert.equal(step(mature, 0, 455).reports.length, 0);
});

test("a financed factory occupies one real slot, opens once, adds local output and keeps the investor's share", () => {
  const site = [...factoryRegions(origin).areas.values()].find(a => openArea(a, host, "civil"));
  const region = site.id;
  const order = offer({ kind: "civil", region, stake: 65, tax: 15 });
  const reply = act(origin, order).world;
  const financed = reload(act(reply, signed).world);
  const cards = (w, n) => supplyProjectCards(ownSupplyWork(w, owner), owner, day(n), text);
  assert.equal(cards(reply, 0).length, 0);
  assert.equal(cards(financed, 90)[0].progress, 50);
  assert.equal(cards(financed, 90)[0].paidMinor, last(financed).principal);
  assert.equal(cards(financed, 90)[0].investment.stake, 65);
  const local = w => factoryRegions(w).areas.get(region);
  assert.equal(local(reply).reserved, site.reserved);
  assert.equal(local(financed).reserved, site.reserved + 1);
  assert.equal(local(financed).civil, site.civil);
  assert.equal(act(origin, offer({ kind: "civil", region: "not-a-site" })), null);
  const opened = step(financed, 0, 210);
  const ready = reload(opened.world);
  assert.equal(cards(ready, 210)[0].status, "complete");
  assert.equal(local(ready).reserved, site.reserved);
  assert.equal(local(ready).civil, site.civil + 1);
  assert.deepEqual(local(ready).investors, [{ country: owner, stake: 65, active: true }]);
  assert.ok(last(ready).earned > 0 && last(ready).partnerPaid > 0 && last(ready).taxPaid > 0);
  const markets = tradeMarkets(ready);
  const flow = investmentYield(ready, last(ready), markets.get(host));
  assert.equal(flow.gross, flow.dividend + flow.levy + flow.partner);
  const plants = w => capacityOf(productionSite(w, host, tradeMarkets(w).get(host))).civil;
  assert.equal(plants(ready), plants(origin) + 1);
  const demand = w => tradeMarkets(w).get(host).rows.energy.demand;
  assert.equal(demand(intervalWorld(financed, ready, day(179))), demand(origin));
  assert.ok(demand(intervalWorld(financed, ready, day(180))) > demand(origin));
  assert.equal(local(step(ready, 0, 210).world).civil, site.civil + 1);
  const occupied = { ...financed, regionSovereigntyOverrides: { [region]: host },
    regionOwnershipOverrides: { ...financed.regionOwnershipOverrides, [region]: owner } };
  const paused = step(occupied, 0, 180).world;
  assert.equal(last(paused).status, "suspended");
  assert.equal(local(paused).civil, site.civil);
  const merged = renamedGovernment(ready, host, "New name");
  assert.equal(last(merged).host, "New name");
  assert.equal(last(ready).host, host);
});

test("proceeds and principal are at risk. War, sold assets and forged instructions cannot pay dividends", () => {
  const opening = act(origin, offer({ host: owner, kind: "metals", years: 3 })).world;
  assert.equal(last(opening).status, "building");
  assert.equal(act(origin, offer({ host: owner, stake: 35 })), null);
  assert.equal(act(origin, offer({ host: owner, tax: -1 })), null);
  assert.equal(act(origin, offer({ region: "extra" })), null);
  assert.equal(act(origin, offer({ lots: 1e9 })), null);
  for (const kind of Object.keys(investmentName)) {
    if (kind === "partner" || kind === "civil") continue;
    assert.ok(quote(origin, offer({ kind, host: owner, lots: 10 })));
  }
  const financed = act(act(origin, offer({ tax: 30 })).world, signed).world;
  const operating = step(financed, 0, 90).world;
  const atWar = { ...operating, wars: [{ id: "real", status: "active", sideA: [owner], sideB: [host] }] };
  const hostilities = step(atWar, 90, 150);
  assert.equal(last(hostilities.world).status, "suspended");
  assert.equal(last(hostilities.world).earned, 0);
  assert.ok(last(hostilities.world).equity < last(operating).principal);
  assert.equal(act(hostilities.world, { op: "sell", id: 1 }, day(150)), null);
  const peace = step({ ...hostilities.world, wars: [] }, 150, 182).world;
  assert.equal(last(peace).status, "operating");
  assert.ok(last(peace).earned > 0);
  const broke = structuredClone(origin);
  writeModernDayCash(broke, owner, 0, first);
  assert.equal(act(broke, offer({ host: owner })), null);
});

test("co-financing pays the host the outstanding construction share only once and never duplicates output", () => {
  const expansion = quoteExpansion(origin, host, first, "energy");
  const started = supplyDecision({ world: origin, game: { ...game, country: host }, events: [] },
    { actor: host, target: host, revision: 0, type: "expand", sector: "energy", review: expansion.review }, "default", text, text);
  const hostWorld = started.world;
  const proposal = act(hostWorld, offer({ kind: "partner", stake: 70, tax: 10, lots: 5 })).world;
  const invested = act(proposal, signed).world;
  const transferred = BigInt(Math.floor(expansion.cost / 2));
  assert.equal(balance(invested, host) - balance(hostWorld, host), transferred);
  assert.equal(balance(hostWorld, owner) - balance(invested, owner), transferred);
  assert.equal(act(invested, offer({ kind: "partner", stake: 70, tax: 10, lots: 2 })), null);
  const completed = step(invested, 0, 121).world;
  assert.equal(completed.modernDayTrade.capacity[host].energy, 10);
  assert.equal(investedCapacity(completed.modernDayTrade, host, "energy"), 0);
  assert.ok(last(completed).earned > 0);
});

test("the fiscal calendar sees exactly one new plant on the opening day through a save or one long skip", () => {
  const region = [...factoryRegions(origin).areas.values()].find(a => openArea(a, host, "civil")).id;
  const draft = act(origin, offer({ kind: "civil", region, stake: 70, tax: 15 })).world;
  const financed = act(draft, signed).world;
  const atOnce = paid(financed, 0, 183);
  const previous = paid(financed, 0, 179);
  const opened = paid(reload(previous), 179, 180);
  const across = paid(reload(opened), 180, 183);
  const control = paid(origin, 0, 183);
  const entry = w => w.modernDayFinance.byPolity[host];
  assert.ok(entry(atOnce).manufacturing > entry(control).manufacturing);
  assert.equal(entry(across).manufacturing, entry(atOnce).manufacturing);
  assert.equal(atOnce.countryStats[host].economy.gdp, across.countryStats[host].economy.gdp);
  assert.equal(balance(atOnce, host, day(183)), balance(across, host, day(183)));
  assert.equal(balance(atOnce, owner, day(183)), balance(across, owner, day(183)));
  assert.deepEqual(across.modernDayTrade.reserves, atOnce.modernDayTrade.reserves);
});

test("a payment frozen at maturity waits for access, the balance is not erased by one closed day", () => {
  const funded = act(act(origin, offer({ tax: 30 })).world, signed).world;
  const previous = step(funded, 0, 454).world;
  assert.equal(last(previous).paidPeriods, 11);
  const barred = previewSanctions(previous, owner, host, "energy", day(454)).world;
  const frozen = step(barred, 454, 455).world;
  assert.equal(last(frozen).status, "suspended");
  assert.ok(last(frozen).equity > 0);
  assert.equal(last(frozen).earned, last(previous).earned);
  const released = previewSanctions(frozen, owner, host, "none", day(455)).world;
  const settled = step(released, 455, 486).world;
  assert.equal(last(settled).status, "matured");
  assert.equal(last(settled).earned, last(previous).earned);
  assert.equal(last(settled).recovered, last(frozen).equity);
  assert.equal(investmentIncome(settled, day(455), day(486)).get(owner).get(day(485)).revenue, 0n);
});

test("monthly payouts and a single settlement follow the same fiscal dates", () => {
  const funded = act(act(origin, offer({ tax: 30 })).world, signed).world;
  let month = funded;
  for (let d = 0; d < 455; d += 30) month = reload(paid(month, d, Math.min(455, d + 30)));
  const year = paid(funded, 0, 455);
  assert.deepEqual(last(month), last(year));
  for (const country of [owner, host]) assert.equal(balance(month, country, day(455)), balance(year, country, day(455)));
});

test("a busy month never drops dividends or principal at the forty-contract history limit", () => {
  const funded = act(act(origin, offer({ tax: 30 })).world, signed).world;
  const before = step(funded, 0, 454).world;
  const basis = last(before);
  const owners = [owner, "France", "Norway"];
  assert.equal(basis.paidPeriods, 11);
  const rows = Array.from({ length: 48 }, (_, index) => ({ ...basis, id: index + 1,
    investor: owners[index % owners.length], sector: index < 24 ? "energy" : "industry",
    kind: index < 24 ? "energy" : "industry" }));
  const pooled = changeBook(before, { rows });
  const result = step(pooled, 454, 455).world;
  const payments = result.modernDayTrade.investments.payments;
  assert.equal(payments.length, rows.length);
  const receipts = investmentIncome(reload(result), day(454), day(455));
  for (const country of owners) {
    const total = receipts.get(country).get(day(455));
    assert.equal(total.principal, BigInt(basis.equity) * 16n);
    assert.equal(total.revenue, payments.filter(row => row.investor === country)
      .reduce((sum, item) => sum + BigInt(item.dividend), 0n));
  }
  assert.equal(receipts.get(host).get(day(455)).revenue,
    payments.reduce((sum, item) => sum + BigInt(item.levy), 0n));
  assert.equal(investmentRows(changeBook(result, { rows: investmentRows(result), payments: [] })).length, 40);

  // Two different maturity dates inside one skip. Both settlements must
  // still be provable after the final repricing and a save/load cycle.
  const staggered = changeBook(before, { rows: rows.map((row, i) => i < 24 ? row :
    { ...row, opened: day(91), next: day(456), maturity: day(456) }) });
  const combined = reload(paid(staggered, 454, 456));
  const split = paid(reload(paid(staggered, 454, 455)), 455, 456);
  const statement = investmentIncome(combined, day(454), day(456));
  for (const country of owners) {
    for (const maturity of [455, 456]) {
      assert.equal(statement.get(country).get(day(maturity)).principal, BigInt(basis.equity) * 8n);
    }
    assert.equal(balance(combined, country, day(456)), balance(split, country, day(456)));
  }
});

test("offer, receipt, sale, maturity and debt notices show the campaign currency without changing a payment", () => {
  const local = { ...game, economicDisplayCurrency: "EUR" };
  const display = value => formatEconomicDisplayMinor(value, "EUR");
  const order = (world, sector, date = first) => supplyDecision({
    world, game: { ...local, gameDate: date }, events: [],
  }, { type: "investment", actor: owner, target: owner, revision: 0, sector,
    review: quote(world, sector, date).review }, "default", text, text);
  const proposed = order(origin, offer({}));
  const amount = last(proposed.world).principal;
  assert.equal(balance(proposed.world), balance(origin));
  assert.ok(proposed.letter.text.includes(display(amount)));
  const confirmed = order(proposed.world, signed);
  assert.equal(balance(confirmed.world), balance(origin) - BigInt(amount));
  assert.ok(confirmed.letter.text.includes(display(amount)));
  assert.ok(confirmed.event.description.includes(display(amount)));
  const next = step(confirmed.world, 0, 90).world;
  const sale = order(next, { op: "sell", id: 1 }, day(90));
  assert.ok(sale.event.description.includes(display(last(sale.world).recovered)));
  const maturity = settleSupply(confirmed.world, day(455), local, text, text, first, null, confirmed.world);
  assert.ok(maturity.reports.some(event => event.description.includes("Capital recovered " + display(last(maturity.world).recovered))));
  const debt = quoteRepayment(origin, owner, first, "billion");
  const paid = supplyDecision({ world: origin, game: local, events: [] },
    { actor: owner, target: owner, type: "repay", revision: 0, sector: "billion", review: debt.review }, "default", text, text);
  assert.ok(paid.event.description.includes(display(debt.amount)));
  assert.equal(balance(origin) - balance(paid.world), 100_000_000_000n);
});

test("the cash plan records both sides of due profit and tax without advancing a contract", () => {
  const funded = act(act(origin, offer({ tax: 30 })).world, signed).world;
  const before = reload(paid(funded, 0, 119));
  const snapshot = JSON.stringify(before);
  const review = country => modernDayFinanceView(before, country, day(119));
  const portfolios = [review(owner), review(host), review("Sweden")];
  assert.deepEqual(portfolios[2].cashProjection.distributions, []);
  assert.deepEqual(review(owner), portfolios[0]);
  assert.equal(JSON.stringify(before) === snapshot, true);
  const after = paid(before, 119, 120);
  for (const [i,country] of [owner, host].entries()) {
    const plan = portfolios[i];
    const closed = modernDayFinanceView(after, country, day(120));
    const actual = country === owner ? last(after).earned : last(after).taxPaid;
    assert.ok(actual > 0);
    assert.deepEqual(plan.cashProjection.distributions[0], { date: day(120), incomeMinor: actual, capitalMinor: 0 });
    assert.equal(plan.allocation.dayInvestmentIncomeMinor, actual);
    assert.equal(plan.allocation.investmentIncomeMinor, actual);
    assert.equal(plan.dailyBalanceMinor, plan.allocation.operatingMinor + actual);
    assert.equal(closed.posting.investmentIncomeMinor, actual);
    assert.equal(closed.posting.operatingMinor, plan.allocation.operatingMinor);
    assert.equal(closed.posting.balanceMinor, plan.dailyBalanceMinor);
    assert.equal(closed.cashMinor, plan.cashMinor + plan.dailyCashChangeMinor);
    assert.equal(closed.allocation.dayInvestmentIncomeMinor, 0);
    assert.deepEqual(modernDayFinanceView(reload(after), country, day(120)).cashProjection, closed.cashProjection);
  }
  const embargo = previewSanctions(before, owner, host, "energy", day(119)).world;
  for (const country of [owner,host]) {
    const suspended = modernDayFinanceView(embargo, country, day(119));
    assert.deepEqual(suspended.cashProjection.distributions, []);
    assert.equal(suspended.allocation.dayInvestmentIncomeMinor, 0);
  }
});

test("returned capital is cash, never tax revenue or profit for automatic repayment", () => {
  const funded = act(act(origin, offer({ tax: 30 })).world, signed).world;
  const before = paid(funded, 0, 454);
  const mandate = { enabled: true, percent: 100 };
  const enabled = { ...before, modernDayFinance: { ...before.modernDayFinance, repayments: { [owner]: mandate } } };
  const view = modernDayFinanceView(enabled, owner, day(454));
  const after = paid(enabled, 454, 455);
  const contract = last(after);
  const close = modernDayFinanceView(after, owner, day(455));
  assert.equal(contract.status, "matured");
  assert.ok(contract.recovered > 0);
  assert.equal(view.allocation.dayCapitalReturnedMinor, contract.recovered);
  assert.equal(view.cashProjection.capitalReturnedMinor, contract.recovered);
  assert.equal(view.allocation.dayInvestmentIncomeMinor, contract.lastDividend);
  assert.equal(view.dailyBalanceMinor, view.allocation.operatingMinor + contract.lastDividend);
  assert.equal(view.dailyRepaymentMinor, Math.max(0, view.dailyBalanceMinor));
  assert.equal(close.posting.repaidMinor, view.dailyRepaymentMinor);
  assert.equal(close.posting.balanceMinor, view.dailyBalanceMinor);
  assert.equal(close.posting.capitalReturnedMinor, contract.recovered);
  assert.equal(close.posting.cashChangeMinor, close.posting.balanceMinor + contract.recovered - close.posting.repaidMinor);
  assert.equal(close.cashMinor, view.cashMinor + view.dailyCashChangeMinor);
  assert.deepEqual(close.cashProjection.distributions, []);
  assert.equal(close.allocation.dayCapitalReturnedMinor, 0);
});

test("editing the budget keeps the host market and a foreign investor's share in the denominator", async () => {
  const { patchRevenueBalance } = await import("../Game/GameUI/countryEditorStats.js");
  const funded = act(act(origin, offer({ tax: 30 })).world, signed).world;
  const before = paid(funded, 0, 119);
  for (const country of [owner, host]) {
    const view = modernDayFinanceView(before, country, day(119));
    assert.ok(view.allocation.investmentIncomeMinor > 0);
    const patch = { economy: { budgetBalance: view.balancePercent } };
    patchRevenueBalance(before, country, day(119), patch);
    assert.equal(patch.economy.budgetBalance, before.countryStats[country].economy.budgetBalance);
  }
});

test("automatic project funding uses each country's profit on the payment date, leaving recovered capital alone", async () => {
  const { previewProjectLimit } = await import("./projectAllowance.js");
  const { normalizeProjectPlan, tickProjects } = await import("./projectEngine.js");
  const funded = act(act(origin, offer({ tax: 30 })).world, signed).world;
  const before = paid(funded, 0, 454);
  for (const country of [owner, host]) {
    const sheet = before.countryStats[country];
    const project = { id: "station", ownerCode: country, name: "Rail station", status: "active", funding: "normal",
      progress: 0, spent: 0, plan: normalizeProjectPlan({ durationDays: 180, monthlyCost: 10e9 }) };
    const world = previewProjectLimit({ ...before, projects: [project], countryStats: { ...before.countryStats,
      [country]: { ...sheet, economy: { ...sheet.economy, budgetBalance: 3 } } } }, country, "surplus");
    const plan = modernDayFinanceView(world, country, day(454));
    const a = plan.allocation;
    assert.ok(a.dayInvestmentIncomeMinor > 0 && a.operatingMinor > 0, [country, a.dayInvestmentIncomeMinor, a.operatingMinor].join(" "));
    assert.equal(a.dayCapitalReturnedMinor > 0, country === owner);
    assert.equal(a.dailySurplusMinor, a.operatingMinor + a.dayInvestmentIncomeMinor);
    assert.equal(a.dailyProjectMinor, a.dailySurplusMinor);
    assert.equal(plan.dailyBalanceMinor, 0);
    assert.equal(plan.dailyCashChangeMinor, a.dayCapitalReturnedMinor);
    const tick = tickProjects({ world, projects: world.projects, host: country, fromDate: day(454),
      toDate: day(455), auditPayments: true, treasury: world.nationalTreasury });
    assert.equal(tick.payments.length, 1);
    assert.equal(tick.payments[0].paidMinor, a.dailyProjectMinor);
    const embargo = previewSanctions(world, owner, host, "energy", day(454)).world;
    const restricted = modernDayFinanceView(embargo, country, day(454));
    assert.equal(restricted.allocation.dailySurplusMinor, Math.max(0, restricted.allocation.operatingMinor));
    assert.equal(restricted.allocation.dayInvestmentIncomeMinor, 0);
    assert.equal(restricted.allocation.dayCapitalReturnedMinor, 0);
  }
});
