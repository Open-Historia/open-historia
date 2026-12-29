/*! Open Historia — the project ceiling in the campaign's display currency. */
import assert from "node:assert/strict";
import test from "node:test";
import { limitField, readLimit, surplusLimit } from "./projectLimitInput.js";

test("the project amount distinguishes zero, unlimited and invalid input across game languages", () => {
    assert.equal(limitField(null, "USD"), "");
    assert.equal(limitField(0, "USD"), "0");
    assert.equal(readLimit("0", "USD"), 0);
    for (const text of ["50 000 000,15", "50\u202f000\u00a0000.15", "50000000.15", "٥٠٬٠٠٠٬٠٠٠٫١٥",
        "۵۰۰۰۰۰۰۰٫۱۵", "５０ ０００ ０００.１５", "৫০ ০০০ ০০০.১৫", "५०००००००.१५", "๕๐๐๐๐๐๐๐.๑๕"]) {
        assert.equal(readLimit(text, "USD"), 5_000_000_015, text);
    }
    for (const invalid of ["", " ", "-" , "1.", "-1", 10, "1,23.5", "1,234", "11 0", "1e9", "2.355", "1.00 2",
        "9".repeat(18), "$50", "1B", "∞", null, undefined]) {
        assert.equal(readLimit(invalid, "USD"), undefined);
    }
});

test("currency conversions use the same fixed rates as the rest of the treasury", () => {
    assert.equal(readLimit("78 226,70", "RUB"), 100000);
    assert.equal(readLimit("100", "EUR"), 11664);
    assert.equal(readLimit("0.01", "RUB"), undefined);
    for (const currency of ["USD", "EUR", "RUB", "GBP", "INR", "CNY"]) {
        const cents = 300000000;
        assert.ok(Math.abs(readLimit(limitField(cents, currency), currency) - cents) <= 1);
    }
});

test("using the surplus keeps construction and debt service, and also checks tomorrow's cash flow", () => {
    const offer = (monthly, daily) => surplusLimit({
        balanceMinor: monthly, dailyBalanceMinor: daily,
        allocation: { projectMinor: 120000, dailyProjectMinor: 4000, serviceMinor: 60, constructionMinor: 950 },
    });
    assert.equal(offer(-90_000, -3000), 30_000);
    assert.equal(offer(10_000, -3900), 3_000);
    assert.equal(offer(-120_001, 10), 0);
    assert.equal(offer(-119_999, -4001), 0);
});
