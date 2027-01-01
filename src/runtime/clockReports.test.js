/*! Open Historia — recover midnight deliveries, never an uncertain request. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { clockStage, createClockActions } from "./clockActions.js";
import { clockReports } from "./clockReports.js";
import { validClockReport } from "../Game/AI/clockDecisions.js";

const game = { country: "Portugal", gameDate: "2016-01-02", round: 1 };
const row = i => ({ id: "proposal-" + i, status: "planned", text: "Confidential instruction " + i, kind: "action" });
const decision = (i, overrides) => ({ id: "A" + (1 + i), outcome: "implement", effect: "none", direction: "unchanged",
  title: "Works complete", report: "Road reopened.", duration: 0, visibility: "private", ...overrides });
const documents = () => {
  const values = new Map(), preferences = new Map(), calls = [];
  const store = {
    read: async id => [...values.values()].filter(r => r.gameId === id),
    async replace(gameId, actor, reports) {
      const key = JSON.stringify([gameId, actor]);
      if (reports.length) values.set(key, structuredClone({ gameId, actor, reports }));
      else values.delete(key);
    },
  };
  return { values, preferences, calls, store };
};
const tick = () => new Promise(resolve => setImmediate(resolve));
const paused = { running: false, enabled: true };
const play = { running: true, enabled: true };

async function open(data, { initial = [], campaign = "local", player = game, world = {}, respond, storage = data.store } = {}) {
  const state = { game: player, actions: initial, world };
  const reports = clockReports(campaign, storage, validClockReport);
  await reports.load();
  let ui;
  const service = createClockActions({
    reports, read: () => state, load: actor => structuredClone(data.preferences.get(actor)),
    save: (actor, value) => data.preferences.set(actor, structuredClone(value)),
    publish: snapshot => { ui = snapshot; },
    resolve: rows => {
      data.calls.push(rows.map(r => r.id));
      return respond ? respond(rows) : new Map(rows.map((r, i) => [r.id, decision(i)]));
    },
  });
  service.clock(paused);
  return { state, service, take: () => service.take(state), status: id => clockStage(ui, id),
    queue: async rows => { state.actions = rows; service.clock(play); await tick(); } };
}

test("eight finished reports survive a restart and save retry, without an extra submission or a second publication", async () => {
  const data = documents();
  const initial = Array.from({ length: 8 }, (_, i) => row(i));
  const first = await open(data);
  await first.queue(initial);
  assert.equal(first.take().length, 8);
  assert.equal(data.calls.length, 2);
  first.service.close();
  assert.ok(!JSON.stringify([...data.values.values()]).includes("Confidential"));
  assert.ok(!JSON.stringify([...data.preferences.values()]).includes("Road"));
  const restored = await open(data, { initial: structuredClone(initial) });
  assert.equal(restored.status(initial[0].id), "paused");
  assert.equal(restored.take().length, 0);
  restored.service.clock(play);
  assert.equal(restored.status(initial[0].id), "ready");
  const pending = restored.take();
  assert.equal(pending.length, 8);
  assert.ok(pending.every(item => item.decision.report === "Road reopened." && item.decision.visibility === "private"));
  assert.deepEqual(restored.take(), pending);
  restored.service.finish(pending);
  assert.deepEqual(restored.take(), []);
  assert.equal(data.values.size, 0);
  assert.equal(data.calls.length, 2);
});

test("incomplete requests stay unconfirmed alongside a complete batch after a crash", async () => {
  const data = documents();
  const initial = Array.from({ length: 8 }, (_, i) => row(i));
  const original = await open(data, { respond: rows => rows[0].id === initial[0].id ?
    new Map(rows.map((r, i) => [r.id, decision(i)])) : new Promise(() => {}) });
  await original.queue(initial);
  assert.equal(data.calls.length, 2);
  original.service.close();
  const next = await open(data, { initial });
  next.service.clock(play);
  assert.equal(next.take().length, 4);
  assert.equal(next.status(initial[7].id), "failed");
  assert.equal(data.calls.length, 2);
});

test("changed orders, another game, rollbacks, damaged responses and lost device storage need review", async () => {
  for (const reason of ["order", "actor", "campaign", "rollback", "war", "tampered", "missing", "storage", "control"]) {
    const data = documents();
    const initial = [reason === "control" ? { ...row(3), ownerCode: game.country } : row(3)];
    const original = await open(data);
    await original.queue(initial);
    original.service.close();
    const options = { initial };
    if (reason === "order") initial[0].text += " changed";
    if (reason === "actor") options.player = { ...game, country: "Italy" };
    if (reason === "campaign") options.campaign = "disconnected";
    if (reason === "rollback") options.player = { ...game, round: 0 };
    if (reason === "war") options.world = { wars: [{ id: "w", status: "active", sideA: ["Portugal"], sideB: ["Spain"] }] };
    if (reason === "tampered") [...data.values.values()][0].reports[0].decision.visibility = "public";
    if (reason === "missing") data.values.clear();
    if (reason === "storage") options.storage = { read: async () => { throw Error("offline"); } };
    if (reason === "control") options.player = { ...game, playerControl: { revision: 1 } };
    const next = await open(data, options);
    next.service.clock(play);
    assert.deepEqual(next.take(), [], reason);
    assert.equal(next.status(initial[0].id), "review", reason);
    assert.equal(data.calls.length, 1, reason);
  }
});

test("no saved result can order troops or replace an indicator that has no assessment", async () => {
  const state = { game, world: {} };
  assert.equal(validClockReport(decision(0), state), true);
  for (const patch of [{ outcome: "staff" }, { outcome: "turn" }, { effect: "technology", direction: "improve" },
    { visibility: "unknown" }, { report: "" }, { secret: true }, { duration: 90 }, { id: null }]) {
    assert.equal(validClockReport(decision(0, patch), state), false);
  }
});

test("the order counter distinguishes a referral from a mandatory time skip", () => {
  const view = { stages: new Map([["ordinary", "turn"], ["approved", "turn"], ["result", "ready"]]),
    recheck: new Set(["ordinary"]), running: false };
  assert.equal(clockStage(view, "ordinary"), "recheck");
  assert.equal(clockStage(view, "approved"), "turn");
  assert.equal(clockStage(view, "result"), "paused");
});
