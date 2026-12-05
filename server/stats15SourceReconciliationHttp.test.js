/*! Open Historia — Stats v1.5 source ownership on isolated REAL HTTP disk persistence.
 * Every file is under a fresh OH_DATA_DIR in the OS temp directory; no user's
 * active scenario or game is opened, copied, written, or deleted.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { before, after } from "node:test";

import { mutateWorldState, normalizeWorldState } from "../src/runtime/gameState.js";
import { setRuntimeAssetEndpoints } from "../src/runtime/assets.js";
import { normalizeStatSheetDefinition } from "../src/runtime/statIndexDefinitions.js";
import {
  applyNationalStatsSourceReviewToWorld,
  previewNationalStatsSourceReconciliation,
} from "../src/runtime/statsSourceReconciliation.js";
import { KEEP_NATIVE_DECISION } from "../src/runtime/statsSourceReconciliationRecord.js";
import { resolveNationalStatReading } from "../src/runtime/statsMetricBindings.js";

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "oh-stats15-reconcile-http-"));
process.env.OH_DATA_DIR = DATA_DIR;
process.env.PORT = "0"; // never collide with the developer's running backend

let store;
let httpServer;
let base;
const originalId = "stats15-original";
const cloneId = "stats15-disposable-clone";
const country = "German Empire";

const definition = normalizeStatSheetDefinition({
  version: 2,
  sections: [{
    key: "economy", label: "Economy",
    stats: [
      { key: "gdp", label: "National Output", kind: "currency", nativeMetric: "gdp" },
      { key: "loyalty", label: "Loyalty", kind: "index" },
    ],
  }],
});
const originalWorld = () => normalizeWorldState({
  ownerSchema: 4,
  countryStats: {
    [country]: {
      territorialComponents: [{ geography: "Core", group: "core", population: 1_000_000, gdpPerCapita: 10_000 }],
      economy: { gdpGrowth: 2, publicDebt: 40, budgetBalance: 0 },
      customStats: { gdp: 11_000_000_000, loyalty: 70 },
      continuity: { assessedDate: "1912-01-01", assessedRound: 1 },
    },
    France: {
      population: { total: 40_000_000 },
      customStats: { loyalty: 55 },
    },
  },
  countryStatsHistory: {},
  projects: [],
});
const put = (key, data) => fetch(`${base}/api/runtime/json/${key}`, {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});
const get = async (key) => {
  const response = await fetch(`${base}/api/runtime/json/${key}`);
  if (response.status !== 200) throw new Error(`GET ${key} rejected (${response.status}): ${await response.text()}`);
  return response.json();
};

before(async () => {
  store = await import("./libraryStore.js");
  store.createScenario({ id: "stats15-disposable-scenario", name: "Stats Reconciliation API Fixture" });
  store.createGame({ id: originalId, name: "Original Fixture", scenarioId: "stats15-disposable-scenario", setActive: true });
  ({ httpServer } = await import("./server.js"));
  if (!httpServer.listening) await once(httpServer, "listening");
  const address = httpServer.address();
  assert.ok(address && typeof address === "object");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (httpServer?.listening) await new Promise((resolve, reject) =>
    httpServer.close((error) => error ? reject(error) : resolve()));
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test("P1A/P1B: reviewed native source survives the REAL HTTP game save, clone, and re-open without changing its parent", async () => {
  const original = originalWorld();
  const initialPut = await put("world", original);
  assert.equal(initialPut.status, 200);
  const onDiskOriginal = await get("world");
  assert.equal(onDiskOriginal.countryStats[country].customStats.gdp, 11_000_000_000);

  const clone = store.createGame({ id: cloneId, seedGameId: originalId, setActive: true });
  assert.equal(clone.game.id, cloneId);
  const beforeClone = await get("world");
  assert.deepEqual(beforeClone.countryStats[country], onDiskOriginal.countryStats[country],
    "independent cloned campaign must initially carry the same canonical country sheet");

  const review = previewNationalStatsSourceReconciliation({
    definition, country, sheet: beforeClone.countryStats[country], date: "1912-01-01", round: 1,
  });
  assert.equal(review.canApply, true);
  assert.equal(review.entries[0].legacyValue, 11_000_000_000);
  const next = applyNationalStatsSourceReviewToWorld(beforeClone, review, definition, KEEP_NATIVE_DECISION);
  assert.equal((await put("world", next)).status, 200);
  const saved = await get("world");
  assert.equal(saved.countryStats[country].economy.gdp, 10_000_000_000);
  assert.equal(saved.countryStats[country].customStats.gdp, undefined);
  assert.equal(saved.countryStats[country].customStats.loyalty, 70);
  assert.equal(saved.countryStats[country].statSourceReconciliations[0].legacyValue, 11_000_000_000);
  assert.deepEqual(saved.countryStats.France, beforeClone.countryStats.France);
  assert.equal(resolveNationalStatReading(definition.sections[0].stats[0], saved.countryStats[country]).value, 10_000_000_000);

  // Switch the actual library's active game and reread its disk-backed HTTP endpoint.
  store.setActiveGame(originalId);
  const preserved = await get("world");
  assert.equal(preserved.countryStats[country].customStats.gdp, 11_000_000_000);
  assert.equal(preserved.countryStats[country].statSourceReconciliations, undefined);
  store.setActiveGame(cloneId);
  const reloaded = await get("world");
  assert.equal(reloaded.countryStats[country].statSourceReconciliations[0].legacyValue, 11_000_000_000);
});

test("P1B: actual restore-point HTTP persistence and atomic turn-commit restore retain the pre-migration source", async () => {
  store.setActiveGame(cloneId);
  const before = originalWorld();
  const saved = await get("world");
  assert.ok(saved.countryStats[country].statSourceReconciliations?.length);
  const game = await get("game");

  const rollback = [{
    id: "snap-1-stats15-fixture", round: 1, campaignId: cloneId,
    fromDate: "1912-01-01", toDate: "1912-02-01", capturedAt: "1912-02-01T00:00:00.000Z",
    state: { game: { ...game, gameDate: "1912-01-01", round: 1 }, world: before,
      events: [], actions: [], chat: [], colors: {} },
  }];
  const snapshotResult = await put("snapshots", rollback);
  assert.equal(snapshotResult.status, 200);
  const snapshotRead = await fetch(`${base}/api/runtime/snapshots/snap-1-stats15-fixture`);
  assert.equal(snapshotRead.status, 200);
  const point = await snapshotRead.json();
  assert.equal(point.state.world.countryStats[country].customStats.gdp, 11_000_000_000);

  const changedGame = { ...game, gameDate: "1912-02-01", round: 2 };
  assert.equal((await put("game", changedGame)).status, 200);

  // This is the real atomic six-document transport used by Undo, not a claim
  // that the graphical Undo control itself was clicked in this test.
  const restored = await fetch(`${base}/api/runtime/turn-commit`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      expectedGameId: cloneId,
      game: point.state.game, world: point.state.world, events: point.state.events,
      actions: point.state.actions, chat: point.state.chat, colors: point.state.colors,
    }),
  });
  assert.equal(restored.status, 200, await restored.text());

  const actualWorld = await get("world");
  const actualGame = await get("game");
  assert.equal(actualGame.round, 1);
  assert.equal(actualWorld.countryStats[country].customStats.gdp, 11_000_000_000,
    "atomic restore must put the pre-migration authored value back");
  assert.equal(actualWorld.countryStats[country].statSourceReconciliations, undefined,
    "an undone source decision must not survive in the active country archive");
  assert.equal(actualWorld.countryStats[country].economy.gdp, 10_000_000_000);
  assert.equal(actualWorld.countryStats.France.customStats.loyalty, 55);
  assert.equal((await get("snapshots"))[0].campaignId, cloneId);
});


test("P1B: the actual queued client mutation persists through the isolated HTTP backend and rejects a stale review", async () => {
  store.setActiveGame(cloneId);
  // The runtime client uses relative URLs in the browser. Resolve only those
  // URLs to this test's ephemeral localhost server; the original global fetch
  // and runtime token are restored after the test.
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (request, options) => {
    const url = typeof request === "string" && request.startsWith("/")
      ? new URL(request, base).href : request;
    return nativeFetch(url, options);
  };
  setRuntimeAssetEndpoints({ token: cloneId });
  try {
    const before = await get("world");
    assert.equal(before.countryStats[country].customStats.gdp, 11_000_000_000);
    const review = previewNationalStatsSourceReconciliation({
      definition, country, sheet: before.countryStats[country], date: "1912-01-01", round: 1,
    });
    assert.equal(review.canApply, true);
    const written = await mutateWorldState((current) =>
      applyNationalStatsSourceReviewToWorld(current, review, definition, KEEP_NATIVE_DECISION));
    assert.equal(written.countryStats[country].statSourceReconciliations.length, 1);
    assert.equal((await get("world")).countryStats[country].customStats.gdp, undefined);

    // A second queue transaction changed this exact sheet. Replaying an old
    // review must fail before the server receives any world JSON mutation.
    const newReview = previewNationalStatsSourceReconciliation({
      definition: normalizeStatSheetDefinition({
        version: 2, sections: [{ key: "governance", label: "Governance", stats: [
          { key: "loyalty", label: "Loyalty", kind: "index", nativeMetric: "nationalStability" },
        ] }],
      }),
      country, sheet: (await get("world")).countryStats[country], date: "1912-01-01", round: 1,
    });
    // The synthetic custom metric is still independently held, and its native
    // stability counterpart is absent; the review must correctly refuse it.
    assert.equal(newReview.canApply, false);

    const obsolete = review;
    await assert.rejects(
      mutateWorldState((current) =>
        applyNationalStatsSourceReviewToWorld(current, obsolete, definition, KEEP_NATIVE_DECISION)),
      /changed since the review/,
    );
    const persisted = await get("world");
    assert.equal(persisted.countryStats[country].statSourceReconciliations.length, 1,
      "a rejected duplicate review cannot duplicate its archived value");
    assert.equal(persisted.countryStats[country].customStats.loyalty, 70);
  } finally {
    setRuntimeAssetEndpoints({ token: "" });
    globalThis.fetch = nativeFetch;
  }

  store.setActiveGame(originalId);
  const parent = await get("world");
  assert.equal(parent.countryStats[country].customStats.gdp, 11_000_000_000);
  assert.equal(parent.countryStats[country].statSourceReconciliations, undefined);
});

test("a campaign-fenced World PUT cannot target another active game or rewrite other documents", async () => {
  store.setActiveGame(originalId);
  const priorA = await get("world");
  store.setActiveGame(cloneId);
  const priorB = await get("world"), gameB = await get("game"), eventsB = await get("events");
  const guarded = (query, value, key = "world") => fetch(`${base}/api/runtime/json/${key}?${query}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value),
  });
  const wrong = await guarded(`expectedGameId=${originalId}`, { ...priorA, notes: "wrong target" });
  assert.equal(wrong.status, 400);
  assert.match(await wrong.text(), /campaign|game/i);
  assert.deepEqual(await get("world"), priorB);
  for (const query of ["expectedGameId=", `expectedGameId=${cloneId}&expectedGameId=${originalId}`]) {
    assert.equal((await guarded(query, { ...priorB, notes: "invalid fence" })).status, 400);
    assert.deepEqual(await get("world"), priorB);
  }
  assert.equal((await guarded(`expectedGameId=${cloneId}`, [], "events")).status, 400);
  assert.deepEqual(await get("events"), eventsB);
  const saved = await guarded(`expectedGameId=${cloneId}`, { ...priorB, notes: "correct target" });
  assert.equal(saved.status, 200);
  assert.equal((await get("world")).notes, "correct target");
  assert.deepEqual(await get("game"), gameB);
  assert.deepEqual(await get("events"), eventsB);
  store.setActiveGame(originalId);
  assert.deepEqual(await get("world"), priorA);
});

test("Treasury review uses the actual HTTP queue and target fence even if the store switches campaigns during PUT", async () => {
  const { refreshLibraryCatalog } = await import("../src/runtime/library.js");
  const { captureTreasuryRateReview, previewCapturedTreasuryRateAmendment, commitTreasuryRateReview } =
    await import("../src/runtime/nationalTreasuryReview.js");
  const { governmentSourceText } = await import("../src/runtime/recordedGovernmentSource.js");
  const { CONFIRM_FUTURE_FISCAL_RATES } = await import("../src/runtime/nationalTreasuryWorld.js");
  const { isSimulationBusy } = await import("../src/Game/AI/simulationStatus.js");
  const fiscalA = "stats15-fiscal-a", fiscalB = "stats15-fiscal-b", date = "1912-01-01";
  store.createGame({ id: fiscalA, name: "Fiscal Fixture A", scenarioId: "stats15-disposable-scenario", setActive: true });
  const opening = normalizeWorldState({
    projects: [], notes: "isolated treasury fixture",
    nationalTreasury: {
      version: 1, accountingUnit: "USD_2026_CENTS",
      accounts: [{ owner: "France", cashAsOfDate: date, liquidCashMinor: 1000,
        source: { kind: "scenario", id: "test:source" },
        monthlyCashFlows: { revenueMinor: 101, ordinaryExpenditureMinor: 33 } }],
      settlement: { version: 1, receipts: [] },
    },
  });
  const event = { id: "fiscal-source", title: "Budget adopted", description: "France adopts a new ordinary fiscal plan.",
    date, playerRelated: true, agency: { principal: "France" } };
  assert.equal((await put("game", { ...(await get("game")), country: "France", startDate: date, gameDate: date, round: 1 })).status, 200);
  assert.equal((await put("world", opening)).status, 200);
  assert.equal((await put("events", [event])).status, 200);
  const priorA = await get("world"), gameA = await get("game"), eventsA = await get("events");
  store.createGame({ id: fiscalB, name: "Fiscal Fixture B", seedGameId: fiscalA, setActive: true });
  const priorB = await get("world");
  store.setActiveGame(fiscalA);

  const nativeFetch = globalThis.fetch;
  let switchOnPut = false, requests = [];
  globalThis.fetch = (request, options) => {
    const url = typeof request === "string" && request.startsWith("/") ? new URL(request, base).href : request;
    if (typeof url === "string" && url.startsWith(base + "/api/runtime/json/world")
      && options?.method === "PUT") {
      requests.push(new URL(url).searchParams.get("expectedGameId"));
      if (switchOnPut) { switchOnPut = false; store.setActiveGame(fiscalB); }
    }
    return nativeFetch(url, options);
  };
  try {
    await refreshLibraryCatalog({ force: true });
    const captured = await captureTreasuryRateReview();
    assert.equal(captured.campaignId, fiscalA);
    assert.equal(captured.events.length, 1);
    const source = captured.events[0];
    const ticket = previewCapturedTreasuryRateAmendment(captured, {
      sourceId: source.id, expectedSource: governmentSourceText(source), effectiveDate: "1912-01-12",
      monthlyCashFlows: { revenueMinor: 203, ordinaryExpenditureMinor: 61 },
    });
    switchOnPut = true;
    await assert.rejects(commitTreasuryRateReview(ticket, CONFIRM_FUTURE_FISCAL_RATES), /HTTP 400/);
    assert.equal(isSimulationBusy(), false);
    assert.deepEqual(await get("world"), priorB);
    store.setActiveGame(fiscalA);
    assert.deepEqual(await get("world"), priorA);
    const result = await commitTreasuryRateReview(ticket, CONFIRM_FUTURE_FISCAL_RATES);
    assert.equal(result.published, true);
    assert.deepEqual(requests, [fiscalA, fiscalA]);
    const saved = await get("world");
    assert.deepEqual(saved.nationalTreasury.settlement.rateAmendments, [ticket.review.entry]);
    assert.deepEqual(saved.nationalTreasury.accounts, priorA.nationalTreasury.accounts);
    assert.deepEqual(await get("game"), gameA);
    assert.deepEqual(await get("events"), eventsA);
    store.setActiveGame(fiscalB);
    assert.deepEqual(await get("world"), priorB);
  } finally {
    setRuntimeAssetEndpoints({ token: "" });
    globalThis.fetch = nativeFetch;
    store.setActiveGame(originalId);
  }
});

test("a fenced World request never auto-creates a game after the reviewed campaign was removed", async () => {
  // All catalog games in this process belong exclusively to the disposable
  // OH_DATA_DIR set at the top of this test file.
  for (const fixture of store.getGameCatalog().games) store.deleteGame(fixture.id);
  const empty = store.getGameCatalog();
  assert.equal(empty.games.length, 0);
  assert.ok(!empty.activeGameId);
  const refused = await fetch(`${base}/api/runtime/json/world?expectedGameId=${cloneId}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notes: "stale" }),
  });
  assert.equal(refused.status, 400);
  assert.equal(store.getGameCatalog().games.length, 0);
});
