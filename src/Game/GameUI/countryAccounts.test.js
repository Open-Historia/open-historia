/*! Open Historia — live Country account and editor regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { cashLabel, daysToReview, marketForecastRow, rateLabel, spendingBars } from "./countryAccounts.js";
import { countryStatPatchFromForm, modernEditor, patchCash, patchRevenueBalance } from "./countryEditorStats.js";
import { rankingMetricsFor, rankingValue } from "./countryRanking.js";
import { applyCountryStatPatchToWorld, normalizeWorldState } from "../../runtime/gameState.js";
import { previewEconomy } from "../../runtime/modernDayEconomy.js";
import { modernDayFinanceView } from "../../runtime/modernDayFinance.js";
import { setHostingSharedGame } from "../../runtime/humanPolities.js";

test("market arrows compare both quarterly forecasts in the selected language at the displayed precision", () => {
    assert.deepEqual(marketForecastRow(100, 98.28, 99.13, "ru"), {
        today: "100", before: "98,28", after: "99,13", change: "up",
    });
    assert.equal(marketForecastRow(100, 102.2, 101.8, "en").change, "down");
    assert.equal(marketForecastRow(105, 100.996, 101.004, "da").change, "");
});

const game = { country: "Portugal", startDate: "2016-01-01", gameDate: "2016-01-01" };
const { country, gameDate } = game;
const definition = { custom: false };
const scenario = "default";
const fixture = () => ({
    builtInMap: "modern-day-world-2026-10-v1",
    countryStats: {
        Portugal: {
            economy: { gdp: 280e9, gdpGrowth: 2, publicDebt: 131.18, budgetBalance: -1.943, inflation: 1, unemployment: 5 },
            population: { total: 10e6, annualGrowthRate: 1 },
            indices: { internationalReputation: 50 }, stability: 82,
        },
    },
});

for (const assessed of [false, true]) {
    test("Country, Editor and Ranking agree on edited revenue, debt and cash after reload " +
        (assessed ? "with an older territorial assessment" : "with an opening aggregate"), () => {
        const world = fixture();
        if (assessed) world.countryStats.Portugal.territorialComponents = [
            { geography: "Portugal", group: "core", population: 10e6, gdpPerCapita: 28000 },
        ];
        const form = { budgetBalance: "4", publicDebt: "84", gdpB: "360", treasuryCash: "1000000000.39" };
        const patch = countryStatPatchFromForm({ form, changed: new Set(Object.keys(form)) });
        patchRevenueBalance(world, country, gameDate, patch);
        assert.notEqual(patch.economy.budgetBalance, 4);
        applyCountryStatPatchToWorld(world, country, patch);
        patchCash(world, country, game, scenario, definition, form.treasuryCash);
        const saved = normalizeWorldState(JSON.parse(JSON.stringify(world)));
        const sheet = saved.countryStats.Portugal;
        assert.equal(sheet.economy.gdp, 360e9);
        assert.equal(sheet.economy.publicDebt, 84);
        assert.equal(sheet.economy.inflation, 1);
        if (assessed) assert.equal(sheet.territorialComponents.length, 1);
        else assert.equal(previewEconomy(saved, country, { game, scenarioId: scenario }).sheet, sheet);
        const report = modernDayFinanceView(saved, country, gameDate);
        assert.ok(Math.abs(report.balancePercent - 4) < 0.0001);
        assert.equal(report.cashMinor, 100000000039);
        const editor = modernEditor(saved, country, game, scenario, definition);
        assert.equal(editor.cash, form.treasuryCash);
        assert.equal(editor.balancePercent, report.balancePercent);
        const metric = revenueBudget => rankingMetricsFor({ world: saved, revenueBudget }).find(m => m.key === "budgetBalance");
        assert.equal(rankingValue(metric(true), saved, country), report.balancePercent);
        assert.equal(rankingValue(metric(false), saved, country), sheet.economy.budgetBalance);
    });
}

test("Only a supported, privately controlled treasury can be edited", () => {
    const world = fixture();
    assert.equal(modernEditor(world, country, game, "custom-map", definition), null);
    assert.equal(modernEditor(world, country, game, scenario, { custom: true }), null);
    assert.throws(() => patchCash(world, country, { ...game, country: "France" }, scenario, definition, "12"));
    setHostingSharedGame(true);
    try {
        const host = { ...game, humanCountries: [country, "France"] };
        assert.throws(() => patchCash(world, country, host, scenario, definition, "12"));
    } finally { setHostingSharedGame(false); }
    assert.equal(world.nationalTreasury, undefined);
});

test("Fiscal comparison counts interest once, with a safe scale for zero totals", () => {
    assert.deepEqual(spendingBars({ revenueMinor: "60", expenditureMinor: "100", interestMinor: 15 }), [60, 85, 15]);
    assert.deepEqual(spendingBars({ revenueMinor: 0, expenditureMinor: 0, interestMinor: 0 }), [0, 0, 0]);
    assert.equal(daysToReview(gameDate, { nextReviewDate: "2016-04-01" }), 91);
    assert.equal(daysToReview(gameDate, { nextReviewDate: "2015-04-01" }), null);
});

test("The compact daily quote preserves the sign and exposes exact cents above the safe integer range", () => {
    const large = cashLabel("9007199254740993", undefined, true);
    assert.match(large.text, /^\+/);
    assert.match(large.exact.replace(/\D/g, ""), /^9007199254740993$/);
    assert.match(cashLabel(-123, undefined, true).text, /[-−]/);
    assert.equal(rateLabel(0, true), "0%");
    assert.equal(rateLabel(null, true), "—");
});

test("production costs and account rates follow the interface language on the same desktop", t => {
    let code = "ru";
    const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, "localStorage", previous);
        else delete globalThis.localStorage;
    });
    Object.defineProperty(globalThis, "localStorage", {
        configurable: true, value: { getItem: key => key === "ui_language" ? code : null },
    });
    assert.match(cashLabel(69900000000, "USD").text, /млн/);
    assert.equal(rateLabel(1.25), "1,25%");
    assert.equal(cashLabel(-9289401, "USD").text, "-$92\u00a0894,01");
    assert.equal(cashLabel(5n, "USD").text, "$0,05");
    assert.equal(cashLabel("9007199254740993", "USD", true).exact, "+$90\u00a0071\u00a0992\u00a0547\u00a0409,93");
    code = "da";
    assert.equal(cashLabel("116640", "EUR").text, "€1.000,00");
    code = "bn";
    assert.equal(cashLabel("120030004", "USD").exact, "$১২,০০,৩০০.০৪");
    code = "ar";
    assert.equal(cashLabel("5", "USD").text, "$" + new Intl.NumberFormat("ar").format(0.05));
    code = "en";
    assert.equal(cashLabel(69900000000, "USD").text, "$699M");
    assert.equal(rateLabel(1.25), "1.25%");
    code = "bad_locale";
    assert.equal(cashLabel(69900000000, "USD").text, "$699M");
});

test("signed daily project payments preserve zero and negative cents in every cash label", () => {
    for (const cents of [0n, -1n, -1_000_000_000n, -18014398509481991n]) {
        for (const currency of ["USD", "EUR", "RUB"]) {
            const amount = cashLabel(cents, currency, true);
            assert.notEqual(amount.exact, "—");
            assert.deepEqual(amount, cashLabel(String(cents), currency, true));
        }
    }
});
