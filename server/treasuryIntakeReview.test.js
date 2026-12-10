/*! Open Historia - fresh-game fiscal review is bound to an exact source. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { assertTreasuryIntakeReview, treasuryIntakeReviewFor } from "./treasuryIntakeReview.js";

const opening = () => ({
  nationalTreasury: {
    version: 1, accountingUnit: "USD_2026_CENTS",
    accounts: [
      { owner: "France", cashAsOfDate: "1912-01-01", liquidCashMinor: 23000,
        monthlyCashFlows: { revenueMinor: 100, ordinaryExpenditureMinor: 90 },
        source: { kind: "scenario", id: "source:france" } },
      { owner: "Germany", cashAsOfDate: "1912-01-01", liquidCashMinor: 41000,
        monthlyCashFlows: { revenueMinor: 110, ordinaryExpenditureMinor: 100 },
        source: { kind: "reviewed", id: "unverified-author-claim" } },
    ],
    settlement: { version: 1, receipts: [] },
  },
});
const claim = () => treasuryIntakeReviewFor(opening(), "era-1912", "1912-01-01");

test("review is a deterministic complete source snapshot, not a purported reviewer credential", () => {
  const snapshot = opening();
  const receipt = claim();
  assert.match(receipt.digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(assertTreasuryIntakeReview(snapshot, "era-1912", "1912-01-01", receipt), undefined);
  // JSON serialization order is a transport detail, not an independent cash source.
  const reordered = JSON.parse(JSON.stringify(snapshot));
  reordered.nationalTreasury.accounts[1] = Object.fromEntries(
    Object.entries(reordered.nationalTreasury.accounts[1]).reverse(),
  );
  assert.deepEqual(treasuryIntakeReviewFor(reordered, "era-1912", "1912-01-01"), receipt);
});

test("review cannot transfer across scenario, date, source, owner, cash amount or an ordinary-flow rate", () => {
  const snapshot = opening();
  const receipt = claim();
  for (const [world, scenarioId, date] of [
    [snapshot, "another-scenario", "1912-01-01"],
    [snapshot, "era-1912", "1912-01-02"],
    [{ nationalTreasury: { ...snapshot.nationalTreasury,
      accounts: snapshot.nationalTreasury.accounts.map((v, i) => i ? v : { ...v, liquidCashMinor: 23001 }) } }, "era-1912", "1912-01-01"],
    [{ nationalTreasury: { ...snapshot.nationalTreasury,
      accounts: snapshot.nationalTreasury.accounts.map((v, i) => i ? v : { ...v, owner: "Italy" }) } }, "era-1912", "1912-01-01"],
    [{ nationalTreasury: { ...snapshot.nationalTreasury,
      accounts: snapshot.nationalTreasury.accounts.map((v, i) => i ? v : { ...v, source: { kind: "reviewed", id: "source:france" } }) } }, "era-1912", "1912-01-01"],
    [{ nationalTreasury: { ...snapshot.nationalTreasury,
      accounts: snapshot.nationalTreasury.accounts.map((v, i) => i ? v : { ...v, monthlyCashFlows: { ...v.monthlyCashFlows, revenueMinor: 101 } }) } }, "era-1912", "1912-01-01"],
  ]) assert.throws(() => assertTreasuryIntakeReview(world, scenarioId, date, receipt), /Treasury:.*review/);
});

test("unreviewed opt-in refuses, extra fields refuse, and read-only source needs no review", () => {
  const world = opening();
  assert.throws(() => assertTreasuryIntakeReview(world, "era-1912", "1912-01-01"), /Treasury:.*review/);
  assert.throws(() => assertTreasuryIntakeReview(world, "era-1912", "1912-01-01", {
    ...claim(), userApproved: true,
  }), /Treasury:.*review/);
  const baseline = opening();
  delete baseline.nationalTreasury.settlement;
  assert.equal(treasuryIntakeReviewFor(baseline, "era-1912", "1912-01-01"), null);
  assert.doesNotThrow(() => assertTreasuryIntakeReview(baseline, "era-1912", "1912-01-01"));
  assert.throws(() => assertTreasuryIntakeReview(baseline, "era-1912", "1912-01-01", claim()), /Treasury:.*unexpected/);
});
