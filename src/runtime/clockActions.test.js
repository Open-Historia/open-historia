/*! Open Historia — real-time action scheduling. AGPL-3.0-or-later. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionContext, actionContextFits, createClockActions, clockQueue, clockRoute } from "./clockActions.js";

const game = { country: "Portugal", gameDate: "2016-01-01", round: 1 };
const action = (id, patch) => ({ id, kind: "action", status: "planned", text: "Test instruction " + id, ...patch });
const letter = action("letter", { kind: "chat", invitees: ["Spain"], chatStarter: "A private greeting." });
const deploy = action("unit", { unitRevert: { id: "port" } });
const clock = { running: true, committing: false, enabled: true };
const paused = { ...clock, running: false };
const flush = () => new Promise(resolve => setImmediate(resolve));
const answer = rows => new Map(rows.map(row => [row.id, { outcome: "implement" }]));
const fixture = ({ saved = null, initial = [], respond, timeout } = {}) => {
  const state = { game, actions: initial, world: {} };
  const calls = [];
  let snapshot;
  const service = createClockActions({
    timeout, read: () => state, load: () => saved, save: (_, next) => { saved = next; },
    publish(value) { snapshot = value; },
    resolve: (rows, initial, signal) => {
      calls.push({ rows, signal });
      return respond ? respond(rows, signal) : Promise.resolve(answer(rows));
    },
  });
  service.clock(paused);
  return { service, state, calls, status: id => snapshot.stages.get(id), take: () => service.take(state),
    set: actions => { state.actions = actions; service.refresh(); }, prefs: () => saved };
};

test("an existing queue is opt-in, new orders run automatically, closed panels are irrelevant", async () => {
  const old = action("old");
  const { service, status, calls, set, take, prefs } = fixture({ initial: [old, letter, deploy] });
  service.clock(clock);
  assert.equal(calls.length, 0);
  assert.equal(status("old"), "review");
  assert.equal(status("letter"), "review");
  assert.deepEqual(take().map(x => x.mode), ["unit"]);
  const fresh = action("new", { byAdvisor: true });
  set([old, letter, deploy, fresh]);
  assert.equal(status("new"), "working");
  assert.equal(calls.length, 1);
  service.release("review", "letter");
  assert.equal(status("old"), "review");
  await flush();
  assert.equal(status("new"), "ready");
  assert.deepEqual(take().map(x => x.mode), ["letter", "unit", "order"]);
  const saved = prefs();
  assert.ok(!JSON.stringify(saved).includes("greeting"));
  assert.ok(!JSON.stringify(saved).includes(fresh.text));
  service.close();
  const next = fixture({ initial: [old, letter, fresh], saved });
  next.service.clock(clock);
  assert.equal(next.status("old"), "review");
  assert.equal(next.status("new"), "failed");
  assert.equal(next.calls.length, 0);
  next.service.release("review");
  await flush();
  assert.equal(next.status("old"), "ready");
});

test("pause retains the paid result, a save retry can take it again, late publications never charge twice", async () => {
  const waiting = Promise.withResolvers();
  const f = fixture({ respond: () => waiting.promise });
  const a = action("a");
  f.service.clock(clock);
  f.set([a]);
  f.service.clock(paused);
  waiting.resolve(answer([a]));
  await flush();
  assert.deepEqual(f.take(), []);
  f.service.clock(clock);
  const items = f.take();
  assert.equal(items.length, 1);
  f.service.clock({ ...clock, committing: true });
  assert.deepEqual(f.take(), items);
  f.service.finish(items);
  f.service.clock(clock);
  f.service.refresh();
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.take(), []);
  f.set([{ ...a, status: "resolved" }]);
  assert.equal(f.status("a"), undefined);
});

test("one request per batch, no polling or overlapping requests, no charge for idle clock or local work", async () => {
  const { service, calls, set, take } = fixture();
  service.clock(clock);
  set([letter, deploy]);
  assert.equal(calls.length, 0);
  const rows = Array.from({ length: 8 }, (_, i) => action("A" + i, { overdue: i === 6 }));
  set(rows);
  service.refresh();
  await flush();
  service.refresh();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].rows[0].id, "A6");
  assert.equal(take().length, 4);
  const finished = take();
  service.clock({ ...clock, committing: true });
  set(rows.filter(r => !finished.some(x => x.row.id === r.id)));
  service.finish(finished);
  assert.equal(calls.length, 1);
  service.clock(clock);
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(new Set(calls.flatMap(c => c.rows.map(r => r.id))).size, 8);
});

test("editing or deleting an in-flight action cannot execute stale text, including a partial batch", async () => {
  const q = Promise.withResolvers();
  const { service, calls, set, take } = fixture({ respond: () => q.promise });
  const a = action("a"), b = action("b"), c = action("c");
  service.clock(clock);
  set([a, b, c]);
  const changed = { ...a, text: "Different order." };
  set([changed, c]);
  q.resolve(answer([a, b, c]));
  await flush();
  assert.deepEqual(take().map(x => x.row.id), ["c"]);
  service.finish(take());
  assert.equal(calls[1].rows[0].text, changed.text);
  set([]);
  assert.ok(calls[1].signal.aborted);
  await flush();
  assert.deepEqual(take(), []);
});

test("an outage holds the backlog for explicit retry and manual mode does not dispatch", async () => {
  let offline = true;
  const { service, status, calls, set, prefs } = fixture({ respond: rows => offline ? null : answer(rows) });
  service.clock(clock);
  service.setAuto(false);
  set(Array.from({ length: 12 }, (_, i) => action("row" + i)));
  assert.equal(prefs().auto, false);
  assert.equal(calls.length, 0);
  service.setAuto(true);
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(status("row11"), "failed");
  service.clock(paused);
  service.clock(clock);
  assert.equal(calls.length, 1);
  offline = false;
  service.release("failed", "row11");
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(status("row11"), "ready");
});

test("a timeout or closing a campaign stops providers that do not return on abort", async () => {
  const f = fixture({ respond: () => new Promise(() => {}), timeout: 10 });
  f.service.clock(clock);
  f.set([action("a")]);
  await new Promise(done => setTimeout(done, 25));
  assert.equal(f.status("a"), "failed");
  assert.ok(f.calls[0].signal.aborted);
  f.service.release("failed");
  f.service.close();
  assert.ok(f.calls[1].signal.aborted);
  assert.deepEqual(f.take(), []);
});

test("native-only work, foreign records, duplicated IDs and shared games never enter ordinary requests", () => {
  assert.equal(clockRoute(action("f", { fiscalIntent: {} })), "turn");
  assert.equal(clockRoute(action("g", { fiscalApproval: {} })), "turn");
  assert.equal(clockRoute({ ...letter, invitees: [] }), "turn");
  const rows = [action("i"), action("i"), action("foreign", { ownerCode: "Spain" }), action("a")];
  const state = { actions: rows, world: {}, game };
  assert.deepEqual(clockQueue(state).map(x => x.id), ["a"]);
  assert.deepEqual(clockQueue({ ...state, game: { ...game, humanCountries: ["Spain"] } }), []);
  assert.deepEqual(clockQueue({ ...state, game: { ...game, playerControl: { revision: 3 } },
    actions: [action("1", { ownerCode: "Portugal" }), rows[2]] }).map(x => x.id), ["1"]);
});

test("late answers follow consecutive clock dates but cannot cross a skip, government switch, or war", () => {
  const ctx = actionContext({ game, world: {} });
  const next = { ...game, gameDate: "2016-01-03", round: 2 };
  const head = { mode: "clock", source: "native", fromDate: game.gameDate, toDate: next.gameDate, round: 2 };
  const world = { simulationHistory: [head] };
  assert.ok(actionContextFits(ctx, { game: next, world }));
  assert.ok(!actionContextFits(ctx, { game: next, world: { simulationHistory: [{ ...head, mode: "jump" }] } }));
  assert.ok(!actionContextFits(ctx, { game: { ...next, playerControl: { revision: 2 } }, world }));
  assert.ok(!actionContextFits(ctx, { game: { ...next, country: "Spain" }, world }));
  assert.ok(!actionContextFits(ctx, { game: next, world: { ...world, wars: [{ id: "w", status: "active", sideA: ["Portugal"] }] } }));
  assert.ok(!actionContextFits(ctx, { game: { ...next, gameDate: "2015-12-20" }, world }));
});
