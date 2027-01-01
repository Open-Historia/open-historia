/*! Open Historia — Country economy layout regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformSync } from "esbuild";
import * as accounts from "./countryAccounts.js";
import * as dates from "../../runtime/gameDates.js";
import { modernDayFinanceView } from "../../runtime/modernDayFinance.js";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const pane = read("./stats.jsx");
const require = createRequire(import.meta.url);
const imports = {
    "./countryAccounts.js": accounts,
    "../../runtime/gameDates.js": dates,
    "../../runtime/i18n.js": { getStoredLanguage: () => "en" },
    "../../runtime/translator.js": { uiString: key => key },
};
function loadPanel(file) {
    const component = { exports: {} };
    const { code } = transformSync(read(file), { loader: "jsx", format: "cjs" });
    new Function("require", "module", "exports", code)(id => imports[id] || require(id), component, component.exports);
    return component.exports;
}
imports["./BusinessCycle.jsx"] = loadPanel("./BusinessCycle.jsx");
imports["./FactoryIcon.jsx"] = loadPanel("./FactoryIcon.jsx");
imports["./industrialMap.css"] = {};
imports["./IndustrySummary.jsx"] = loadPanel("./IndustrySummary.jsx");
imports["./FactoryStaffing.jsx"] = loadPanel("./FactoryStaffing.jsx");
imports["./Workforce.jsx"] = loadPanel("./Workforce.jsx");
const { CountryAccounts } = loadPanel("./CountryAccounts.jsx");
const date = "2016-01-01";
const render = (publicDebt, budgetBalance, props = {}) => {
    const economy = { gdp: 280e9, inflation: 1, publicDebt, budgetBalance };
    const world = { builtInMap: "modern-day-world-2026-10-v1", countryStats: { Portugal: { economy } } };
    const view = modernDayFinanceView(world, "Portugal", date);
    const html = renderToStaticMarkup(createElement(CountryAccounts, { view, publicDebt, date, ...props }));
    return { html, view };
};

test("a single disclosure shows the amount, unit and ratio for each fiscal reading", () => {
    const { html, view } = render(83.25, -2, { cash: 0 });
    const summaries = [...html.matchAll(/<summary data-oh-opening-stat="(\w+)">([\s\S]*?)<\/summary>/g)];
    assert.deepEqual(summaries.map(match => match[1]), ["budgetBalance", "publicDebt"]);
    assert.equal(html.match(/Budget balance/g).length, 1);
    assert.equal(html.match(/Public debt/g).length, 1);
    const budget = summaries[0][2], debt = summaries[1][2];
    const ratio = Number(view.balanceMinor) * 100 / Number(view.revenueMinor);
    assert.ok(ratio < view.balancePercent, "a month of borrowing costs more than today's coupon");
    assert.ok(budget.includes("Budget balance (% of revenue)") && budget.includes(accounts.rateLabel(ratio, true)));
    assert.ok(budget.includes(accounts.cashLabel(view.balanceMinor, undefined, true).exact));
    assert.ok(debt.includes("Public debt"));
    assert.ok(!debt.includes(accounts.rateLabel(83.25)) && html.includes(accounts.rateLabel(83.25)));
    assert.ok(debt.includes(accounts.cashLabel(view.debtMinor).exact));
    assert.doesNotMatch(html, /Default risk|country.debtRisk|country.debtPayment|country.repay(Small|Large|Confirm)|<button/);
    assert.ok(html.includes("Share of GDP"));
    assert.match(html, /treasuryCash[\s\S]+country.dailyCash/);
    assert.match(html, /<\/summary>[\s\S]+Revenue[\s\S]+Spending[\s\S]+<\/details>/);
    assert.match(html, /<\/summary>[\s\S]+Annual interest rate[\s\S]+Debt interest[\s\S]+<\/details>/);
});

test("zero and estimated percentages survive; private balances stay hidden", () => {
    const { html } = render(0, 0, { cash: null, estimatedDebt: true });
    assert.match(html, /~0%/);
    assert.doesNotMatch(html, /treasuryCash|dailyCash|Borrowing per day/);
    assert.match(html, /country.quarterlyReview/);
});

test("opening and assessed economies place public finances and output before resources, with GDP fallbacks only without accounts", () => {
    const opening = pane.slice(pane.indexOf("const StartingEconomy"), pane.indexOf("const RankingSection"));
    assert.match(opening, /accounts \? marketMetrics.filter\(m => m.key !== "publicDebt" && m.key !== "budgetBalance"\) : marketMetrics/);
    assert.match(opening, /<CountryAccounts[\s\S]+markets.map\(row\)[\s\S]+<CountryResources[\s\S]+societyMetrics.map\(row\)/);
    assert.match(opening, /!accounts && own && world.nationalTreasury/);
    const detailed = pane.slice(pane.indexOf("{detailedAccounts && <CountryAccounts"));
    assert.match(detailed, /<CountryAccounts[\s\S]+label="GDP"[\s\S]+<CountryResources[\s\S]+National stability/);
    assert.match(detailed, /!detailedAccounts && <EconomyCard label="Public debt"/);
    assert.match(detailed, /!detailedAccounts && <EconomyCard\s+label="Budget balance"/);
});
