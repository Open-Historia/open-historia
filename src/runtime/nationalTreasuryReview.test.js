/*! Open Historia - native Treasury review controller regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { refreshLibraryCatalog } from "./library.js";
import { setRuntimeAssetEndpoints } from "./assets.js";
import { readWorldState, normalizeWorldState, mutateWorldState, runInCanonicalWriteQueue } from "./gameState.js";
import { beginSimulation, endSimulation, isSimulationBusy } from "../Game/AI/simulationStatus.js";
import { unseenEvents } from "./unseenEvents.js";
import { setSharedGameRole } from "../multiplayer/client/sharedGameBridge.js";
import { governmentSourceText } from "./recordedGovernmentSource.js";
import { CONFIRM_FUTURE_FISCAL_RATES as APPROVE } from "./nationalTreasuryWorld.js";
import * as controller from "./nationalTreasuryReview.js";

const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json" },
});
const game = { country: "France", gameDate: "1912-01-01", startDate: "1912-01-01", round: 1 };
const policy = { id: "policy", title: "Budget adopted", description: "France adopts a fiscal plan.",
  date: game.gameDate, playerRelated: true, agency: { principal: "France" } };
const future = { ...policy, id: "future", date: "1912-01-02", title: "Future act" };
const privateEvent = { ...policy, id: "private", title: "Private act", audience: ["France"] };
const world = () => normalizeWorldState({
  notes: "original",
  projects: [],
  nationalTreasury: {
    version: 1, accountingUnit: "USD_2026_CENTS",
    accounts: [{ owner: "France", cashAsOfDate: game.gameDate, liquidCashMinor: 1000,
      source: { kind: "scenario", id: "fixture:france" },
      monthlyCashFlows: { revenueMinor: 101, ordinaryExpenditureMinor: 33 } }],
    settlement: { version: 1, receipts: [] },
  },
  simulationHistory: [{ round: 1, fromDate: game.gameDate, toDate: game.gameDate, eventIds: ["policy"] }],
});
let active, generation, catalogs, docs, attempts, writes, beforePut, afterPut;
let serial = 0;
const reset = async () => {
  serial++;
  active = "a";
  generation = "g" + serial;
  docs = new Map(["a", "b"].map((id) => [id, {
    world: { ...world(), notes: id }, game: { ...game }, events: [policy, future, privateEvent],
  }]));
  attempts = []; writes = []; beforePut = null; afterPut = null;
  catalogs = ["a", "b"].map((id) => ({ id, name: id, country: "France", scenarioId: "s" }));
  unseenEvents.clear();
  setSharedGameRole("");
  await refreshLibraryCatalog({ force: true });
};
const switchTo = async (id) => {
  active = id;
  generation += "x";
  await refreshLibraryCatalog({ force: true });
};
globalThis.fetch = async (url, init = {}) => {
  const parsed = new URL(String(url), "http://local");
  if (parsed.pathname === "/api/library") {
    return json({ activeGameId: active, games: catalogs, scenarios: [{ id: "s", name: "Fixture" }], token: generation });
  }
  const key = /^\/api\/runtime\/json\/(\w+)$/.exec(parsed.pathname)?.[1];
  if (!key || !docs.get(active) || !(key in docs.get(active))) return json({ error: "missing" }, 404);
  if (String(init.method ?? "GET").toUpperCase() !== "PUT") return json(docs.get(active)[key]);
  const expected = parsed.searchParams.get("expectedGameId");
  attempts.push({ key, expected });
  if (beforePut) { const hook = beforePut; beforePut = null; await hook(); }
  if (expected && expected !== active) return json({ error: "wrong active game" }, 400);
  const saved = JSON.parse(String(init.body));
  docs.get(active)[key] = saved;
  writes.push({ key, id: active });
  if (afterPut) {
    const hook = afterPut; afterPut = null;
    await hook();
  }
  return json(saved);
};

const command = (source = policy) => ({
  sourceId: source.id, expectedSource: governmentSourceText(source), effectiveDate: "1912-01-12",
  monthlyCashFlows: { revenueMinor: 203, ordinaryExpenditureMinor: 61 },
});
const capture = () => controller.captureTreasuryRateReview();
const ticket = async () => controller.previewCapturedTreasuryRateAmendment(await capture(), command());
const commit = (review, approval = APPROVE) => controller.commitTreasuryRateReview(review, approval);

test("captured review is source-filtered; only explicit confirmation writes a single fenced World", async () => {
  await reset();
  const before = structuredClone(docs.get("a"));
  const snapshot = await capture();
  assert.equal(snapshot.actor, "France");
  assert.deepEqual(snapshot.events.map((event) => event.id), ["policy"]);
  const review = controller.previewCapturedTreasuryRateAmendment(snapshot, command(snapshot.events[0]));
  assert.deepEqual(writes, []);
  await assert.rejects(commit(review, "not approved"), /Treasury:/);
  assert.deepEqual(writes, []);
  const result = await commit(review);
  assert.equal(result.published, true);
  assert.deepEqual(attempts, [{ key: "world", expected: "a" }]);
  assert.deepEqual(writes, [{ key: "world", id: "a" }]);
  assert.deepEqual(result.world.nationalTreasury.settlement.rateAmendments, [review.review.entry]);
  assert.deepEqual(docs.get("a").game, before.game);
  assert.deepEqual(docs.get("a").events, before.events);
  assert.equal(isSimulationBusy(), false);
  assert.deepEqual((await readWorldState({ force: true })).nationalTreasury, result.world.nationalTreasury);
});

test("a queued writer's unrelated update survives the reviewed Treasury mutation", async () => {
  await reset();
  const review = await ticket();
  await mutateWorldState((current) => ({ ...current, notes: "latest unrelated note" }));
  const result = await commit(review);
  assert.equal(result.world.notes, "latest unrelated note");
  assert.equal(result.world.nationalTreasury.settlement.rateAmendments.length, 1);
});

test("changed source or clock after preview refuses and releases the simulation lock", async () => {
  await reset();
  const review = await ticket();
  docs.get("a").events = [{ ...policy, description: "edited" }];
  await assert.rejects(commit(review), /Treasury:/);
  assert.deepEqual(writes, []);
  assert.equal(isSimulationBusy(), false);
  docs.get("a").events = [policy];
  docs.get("a").game.round = 2;
  await assert.rejects(commit(review), /Treasury:/);
  assert.deepEqual(writes, []);
  assert.equal(isSimulationBusy(), false);
});

test("same-looking campaigns and changed runtime generation both refuse stale approval", async () => {
  await reset();
  const review = await ticket();
  await switchTo("b");
  await assert.rejects(commit(review), /Treasury:.*campaign/);
  assert.deepEqual(writes, []);
  await switchTo("a");
  const next = await ticket();
  setRuntimeAssetEndpoints({ token: "different-generation" });
  await assert.rejects(commit(next), /Treasury:.*campaign/);
  assert.deepEqual(writes, []);
});

test("pending simulation, shared role and unseen turn cannot apply a captured review", async () => {
  await reset();
  const review = await ticket();
  beginSimulation();
  try {
    await assert.rejects(capture(), /Treasury:.*simulation/);
    await assert.rejects(commit(review), /Treasury:.*simulation/);
  } finally { endSimulation(); }
  setSharedGameRole("guest");
  try { await assert.rejects(commit(review), /Treasury:.*campaign/); }
  finally { setSharedGameRole(""); }
  unseenEvents.markTurnUnseen(["policy"], { shown: 0 });
  try { await assert.rejects(commit(review), /Treasury:.*reveal/); }
  finally { unseenEvents.clear(); }
  assert.deepEqual(writes, []);
  assert.equal(isSimulationBusy(), false);
});

test("switch while the mutation waits in the canonical queue writes nothing", async () => {
  await reset();
  const review = await ticket();
  let release, entered;
  const blocking = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { entered = resolve; });
  const prior = runInCanonicalWriteQueue(async () => { entered(); await blocking; });
  await started;
  const pending = commit(review);
  // Wait for the actual lock to be acquired before switching.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(isSimulationBusy(), true);
  try { await switchTo("b"); } finally { release(); }
  await prior;
  await assert.rejects(pending, /campaign changed|Treasury:.*campaign/i);
  assert.deepEqual(writes, []);
  assert.equal(isSimulationBusy(), false);
});

test("server-side fence refuses a switch after the request leaves the client", async () => {
  await reset();
  const review = await ticket();
  const originalB = structuredClone(docs.get("b"));
  // Change server's active game without refreshing the client's catalog.
  beforePut = async () => { active = "b"; };
  await assert.rejects(commit(review), /HTTP 400/);
  assert.deepEqual(attempts, [{ key: "world", expected: "a" }]);
  assert.deepEqual(writes, []);
  assert.deepEqual(docs.get("b"), originalB);
  assert.equal(isSimulationBusy(), false);
});

test("a failed write releases the lock; the same unconsumed review can be retried", async () => {
  await reset();
  const review = await ticket();
  beforePut = async () => { active = "b"; };
  await assert.rejects(commit(review), /HTTP 400/);
  active = "a";
  assert.equal(isSimulationBusy(), false);
  assert.equal((await commit(review)).world.nationalTreasury.settlement.rateAmendments.length, 1);
});

test("a switch after the store accepted the World write does not publish the old campaign as current", async () => {
  await reset();
  const review = await ticket();
  const beforeB = structuredClone(docs.get("b"));
  afterPut = async () => { await switchTo("b"); };
  const result = await commit(review);
  assert.equal(result.campaignId, "a");
  assert.equal(result.published, false);
  assert.deepEqual(writes, [{ key: "world", id: "a" }]);
  assert.deepEqual(docs.get("b"), beforeB);
  assert.equal((await readWorldState({ force: true })).notes, "b");
  assert.equal(isSimulationBusy(), false);
});
