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
