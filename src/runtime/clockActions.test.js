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
const fixture = ({ saved = null, initial = [], respond, timeout, allowance, inspect } = {}) => {
  const state = { game, actions: initial, world: {} };
  const calls = [];
  let snapshot;
  const service = createClockActions({
    timeout, allowance, inspect, read: () => state, load: () => saved, save: (_, next) => { saved = next; },
    publish(value) { snapshot = value; },
    resolve: (rows, initial, signal, direct) => {
      calls.push({ rows, signal, direct });
      return respond ? respond(rows, signal) : Promise.resolve(answer(rows));
    },
  });
  service.clock(paused);
  return { service, state, calls, snapshot: () => snapshot, status: id => snapshot.stages.get(id), take: () => service.take(state),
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
  const rows = Array.from({ length: 12 }, (_, i) => action("A" + i, { overdue: i === 6 }));
  set(rows);
  service.refresh();
  assert.equal(calls.length, 1);
  await flush();
  service.refresh();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].rows[0].id, "A6");
  assert.equal(take().length, 8);
  const finished = take();
  service.clock({ ...clock, committing: true });
  set(rows.filter(r => !finished.some(x => x.row.id === r.id)));
  service.finish(finished);
  assert.equal(calls.length, 2);
  service.clock(clock);
  await flush();
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => call.rows.length === 4));
  assert.equal(new Set(calls.flatMap(c => c.rows.map(r => r.id))).size, 12);
});

test("editing or deleting an in-flight action cannot execute stale text, including a partial batch", async () => {
  const q = Promise.withResolvers();
  const edited = Promise.withResolvers();
  const { service, calls, set, take } = fixture({ respond: rows => rows.length === 1 ? edited.promise : q.promise });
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
  edited.resolve(answer([changed]));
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
  assert.equal(status("row0"), "failed");
  assert.equal(status("row11"), "stopped");
  service.clock(paused);
  service.clock(clock);
  assert.equal(calls.length, 1);
  offline = false;
  service.release("stopped", "row11");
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

const backlog = Array.from({ length: 23 }, (_, i) => action("batch-" + i));
const prior = { auto: true, held: backlog.map(row => [row.id, "failed"]), awaiting: [] };
const limited = direct => ({ allowed: direct, reason: direct ? "" : "cap", left: Infinity, resetAt: 350 });

test("the background limit parks new orders without a call or failure and resets automatically", async () => {
  let cap = true;
  const f = fixture({ allowance: direct => cap ? limited(direct) : { allowed: true, left: 10 } });
  f.service.clock(clock);
  f.set([...backlog, letter, deploy]);
  f.service.refresh();
  assert.equal(f.snapshot().limit.reason, "cap");
  assert.equal(f.status("batch-0"), "limit");
  assert.equal(f.status("batch-22"), "limit");
  assert.equal(f.calls.length, 0);
  assert.deepEqual(f.take().map(item => item.mode), ["letter", "unit"]);
  assert.deepEqual(f.prefs().held, []);
  assert.deepEqual(f.prefs().awaiting, []);
  f.service.clock(paused);
  cap = false;
  f.service.refresh();
  assert.equal(f.calls.length, 0);
  f.service.clock(clock);
  await flush();
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(call => !call.direct));
  assert.equal(f.take().length, 10);
  assert.equal(f.snapshot().limit, null);
});

test("legacy unconfirmed attempts need review and one approval never includes new or edited work", async () => {
  const f = fixture({ initial: backlog, saved: prior, allowance: limited });
  f.service.clock(clock);
  assert.equal(f.calls.length, 0);
  assert.equal(f.status("batch-22"), "review");
  const choice = f.service.review();
  assert.equal(choice.requests, 6);
  assert.equal(choice.count, 23);
  f.set([...backlog, action("later")]);
  assert.ok(choice.confirm());
  assert.equal(choice.confirm(), false);
  await flush();
  assert.equal(f.calls.length, 1);
  assert.ok(f.calls[0].direct);
  assert.equal(f.status("batch-4"), "scheduled");
  assert.equal(f.status("later"), "limit");
  assert.equal(f.service.review("later"), null);
  const changed = action("batch-22", { text: "A new objective" });
  f.set([...backlog.slice(0, -1), changed, action("later")]);
  assert.equal(f.status(changed.id), "review");
  for (let i = 0; i < 6; i++) {
    await flush();
    const items = f.take();
    assert.equal(items.length, i === 5 ? 2 : 4);
    f.service.finish(items);
  }
  assert.equal(f.calls.length, 6);
  assert.deepEqual(f.calls.flatMap(call => call.rows), backlog.slice(0, 22));
  assert.equal(f.status("later"), "limit");
  assert.deepEqual(f.prefs().held, [["batch-22", "review"]]);
});

test("a manual request never outlives consent, exhausted player funds, a new war, cancellation or reload", async () => {
  const options = { initial: backlog, saved: prior, allowance: limited };
  const f = fixture(options);
  const old = f.service.review("batch-0");
  f.set([action("batch-0", { text: "Different" }), ...backlog.slice(1)]);
  assert.equal(old.confirm(), false);
  const next = f.service.review("batch-1");
  f.state.world = { wars: [{ id: "new", status: "active", sideB: [game.country] }] };
  assert.equal(next.confirm(), false);
  assert.equal(f.calls.length, 0);
  assert.ok(f.service.review().confirm());
  await flush();
  assert.equal(f.calls.length, 1);
  assert.equal(f.status("batch-0"), "ready");
  assert.equal(f.take().length, 0);
  f.service.cancel();
  f.service.clock(clock);
  f.service.finish(f.take());
  assert.equal(f.calls.length, 1);
  assert.equal(f.status("batch-10"), "review");
  const single = f.service.review("batch-10");
  assert.equal(single.count, 1);
  f.service.close();
  assert.equal(single.confirm(), false);
  let left = 2;
  const g = fixture({ ...options, allowance: direct => ({ allowed: !!left && direct, left, reason: left ? "reserve" : "daily" }) });
  assert.equal(g.service.review().count, 8);
  assert.ok(g.service.review().confirm());
  await flush();
  const saved = g.prefs();
  assert.equal(saved.awaiting.length, 4);
  assert.equal(saved.held.length, 19);
  assert.ok(!JSON.stringify(saved).includes("Test instruction"));
  g.service.close();
  const h = fixture({ ...options, saved });
  h.service.clock(clock);
  assert.equal(h.calls.length, 0);
  assert.equal(h.status("batch-0"), "failed");
  assert.equal(h.status("batch-6"), "review");
  const last = fixture({ ...options, allowance: direct => ({ allowed: direct && !!left, left, reason: left ? "reserve" : "daily" }) });
  const granted = last.service.review("batch-3");
  left = 0;
  assert.equal(granted.confirm(), false);
  last.service.clock(clock);
  assert.equal(last.service.review(), null);
  assert.equal(last.calls.length, 0);
});

test("a limit reached while loading is not a failed answer, and a pending charge is never silently repeated", async () => {
  let cap = false;
  const f = fixture({ allowance: direct => cap ? limited(direct) : { allowed: true, left: Infinity },
    respond: () => { cap = true; return { deferred: limited(false) }; } });
  f.service.clock(clock);
  f.set(backlog);
  await flush();
  assert.equal(f.status(backlog[0].id), "limit");
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.prefs().awaiting, []);
  const g = fixture({ respond: () => new Promise(() => {}) });
  g.set([backlog[0]]);
  g.service.clock(clock);
  g.service.setAuto(false);
  g.service.setAuto(true);
  await flush();
  assert.equal(g.calls.length, 1);
  assert.equal(g.status(backlog[0].id), "review");
  g.service.close();
});

test("reconsider only approved old referrals, never native-only orders, and keep reasons off disk", async () => {
  const ordinary = action("old"), money = action("fiscal", { fiscalApproval: { max: 100 } });
  const held = ["old", "fiscal"].map(id => [id, "turn"]);
  let allowed = false;
  const f = fixture({ initial: [ordinary, money], saved: { version: 2, auto: true, held, awaiting: [] },
    respond: rows => allowed ? answer(rows) : new Map([["old", { outcome: "turn", report: "Private instructions" }]]) });
  f.service.clock(clock);
  assert.equal(f.calls.length, 0);
  assert.deepEqual([...f.snapshot().recheck], ["old"]);
  assert.equal(f.service.review("fiscal", true), null);
  assert.equal(f.calls.length, 0);
  assert.ok(f.service.review("old", true).confirm());
  await flush();
  assert.equal(f.snapshot().reasons.get("old"), "Private instructions");
  assert.ok(!JSON.stringify(f.prefs()).includes("Private"));
  assert.equal(f.status("fiscal"), "turn");
  assert.equal(f.calls.length, 1);
  allowed = true;
  assert.ok(f.service.review(null, true).confirm());
  await flush();
  assert.deepEqual(f.take().map(item => item.row.id), ["old"]);
  assert.equal(f.snapshot().reasons.size, 0);
  assert.deepEqual(f.prefs().held, [["fiscal","turn"]]);
  assert.equal(f.calls.length, 2);
});

test("one invalid response set does not classify the next valid group as an outage", async () => {
  const f = fixture({ respond: rows => rows[0].id === "0" ? new Map() : answer(rows) });
  f.service.clock(clock);
  f.set(Array.from({ length: 7 }, (_, i) => action(String(i))));
  await flush();
  assert.equal(f.calls.length, 2);
  assert.equal(f.status("0"), "failed");
  assert.deepEqual(f.take().map(item => item.row.id), ["4","5","6"]);
  assert.equal(f.prefs().awaiting.length, 3);
});

test("reassessment never splits an approved group to fill the last free midnight slots", async () => {
  const ordinary = Array.from({ length: 4 }, (_, i) => action("old-" + i));
  const held = ordinary.map(row => [row.id, "turn"]);
  const f = fixture({ initial: ordinary, saved: { version: 2, auto: true, held, awaiting: [] } });
  f.service.clock(clock);
  f.set([...ordinary, ...backlog.slice(0, 6)]);
  await flush();
  assert.equal(f.take().length, 6);
  const review = f.service.review(undefined, true);
  assert.equal(review.requests, 1);
  assert.ok(review.confirm());
  await flush();
  assert.equal(f.calls.length, 2);
  assert.equal(f.snapshot().canCancel, true);
  f.service.finish(f.take());
  await flush();
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls[2].direct, false);
  assert.deepEqual(f.calls[2].rows, ordinary);
  assert.equal(f.snapshot().canCancel, false);
});

test("reassessment waits for both time and allowance and can be cancelled while limited", async () => {
  const ordinary = action("old");
  let cap = true;
  const f = fixture({ initial: [ordinary], saved: { version: 2, auto: true, held: [["old","turn"]], awaiting: [] },
    allowance: direct => cap ? limited(direct) : { allowed: true, left: 10 } });
  assert.ok(f.service.review("old", true).confirm());
  assert.equal(f.snapshot().canCancel, true);
  f.service.clock(clock);
  assert.equal(f.status("old"), "limit");
  f.service.cancel();
  cap = false;
  f.service.refresh();
  await flush();
  assert.equal(f.calls.length, 0);
  assert.equal(f.status("old"), "review");
  f.service.clock(paused);
  f.service.release("review");
  assert.equal(f.calls.length, 0);
  f.service.clock(clock);
  await flush();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].direct, false);
});

test("two completely unusable replies stop the rest of a long queue without charging every batch", async () => {
  const f = fixture({ respond: () => new Map() });
  f.service.clock(clock);
  f.set(Array.from({ length: 18 }, (_, i) => action(String(i))));
  await flush();
  assert.equal(f.calls.length, 2);
  assert.equal(f.status("7"), "failed");
  assert.equal(f.status("8"), "stopped");
});

test("a staff proposal takes no troops until reviewed and stops on a changed war, a changed order or a reload", async () => {
  const war = { id: "war", status: "active", sideA: ["Portugal"], sideB: ["Spain"] };
  const make = async () => {
    const f = fixture({ inspect: (state, decision, reserved) => ["division-1"].filter(id => !reserved.has(id)),
      respond: rows => new Map(rows.map(row => [row.id, { outcome: "staff", area: "Spain", land: "hold" }])) });
    f.state.world = { wars: [war] };
    f.service.clock(clock);
    f.set([action("army"), action("other")]);
    await flush();
    return f;
  };
  const first = await make();
  assert.equal(first.status("army"), "staff");
  assert.equal(first.snapshot().fronts.get("army").area, "Spain");
  assert.equal(first.take().length, 0);
  assert.equal(JSON.stringify(first.prefs()).includes("Spain"), false);
  assert.equal(first.prefs().held[0][1], "review");
  const preview = await first.service.reviewFront("army");
  assert.equal(preview.count, 1);
  first.state.world = { wars: [] };
  assert.equal(preview.confirm(), false);
  first.service.refresh();
  assert.equal(first.status("army"), "review");
  const second = await make();
  const confirm = await second.service.reviewFront("army");
  assert.ok(confirm.confirm());
  assert.equal(confirm.confirm(), false);
  assert.equal(second.service.needsFront(), true);
  assert.equal(await second.service.reviewFront("other"), null);
  assert.deepEqual(second.take()[0].confirmed, ["division-1"]);
  second.set([action("army", { text: "Revised" })]);
  assert.equal(second.take().length, 0);
  assert.equal(second.status("army"), "review");
  assert.equal(second.calls.length, 1);
  const third = await make();
  (await third.service.reviewFront("army")).confirm();
  third.service.finish(third.take().map(item => ({ ...item, issue: "staff" })));
  assert.equal(third.status("army"), "staff");
  third.service.dismissFront("army");
  assert.equal(third.status("army"), "turn");
  assert.equal(third.calls.length, 1);
});

test("a limited review can swap in later rows and cannot buy extra requests or change queue priority", async () => {
  const f = fixture({ initial: backlog, saved: prior, allowance: direct => ({ allowed: direct, left: 1, reason: "reserve" }) });
  const choice = f.service.review();
  assert.equal(choice.count, 4);
  assert.equal(choice.options.length, 23);
  assert.equal(choice.requests, 1);
  assert.equal(choice.confirm([]), false);
  assert.equal(choice.confirm(["batch-7", "batch-7"]), false);
  assert.equal(choice.confirm(["missing"]), false);
  assert.equal(choice.confirm(backlog.slice(0, 5).map(r => r.id)), false);
  assert.equal(f.calls.length, 0);
  assert.ok(choice.confirm(["batch-22", "batch-18", "batch-12", "batch-1"]));
  assert.equal(choice.confirm(["batch-0"]), false);
  await flush();
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0].rows.map(r => r.id), ["batch-1", "batch-12", "batch-18", "batch-22"]);
  assert.equal(f.status("batch-0"), "review");
  assert.equal(f.status("batch-12"), "ready");
  assert.equal(JSON.stringify(f.prefs()).includes("Test instruction"), false);
});

test("a filtered retry checks only the captured rows and leaves earlier orders alone", async () => {
  const pending = backlog.map(({ id }, i) => [id, i > 20 ? "failed" : "turn"]);
  const f = fixture({ initial: backlog, saved: { version: 2, auto: true, held: pending } });
  const choice = f.service.review(null, true);
  assert.equal(choice.options.length, 21);
  f.set([action("batch-0", { text: "Revised" }), ...backlog.slice(1)]);
  assert.ok(choice.confirm(["batch-1", "batch-8", "batch-16", "batch-20"]));
  const failed = f.service.review(null, true, "failed");
  assert.equal(failed.options.length, 2);
  assert.equal(failed.confirm(["batch-7"]), false);
  assert.ok(failed.confirm(["batch-22"]));
  assert.equal(f.calls.length, 0);
  f.service.clock(clock);
  await flush();
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.take().map(item => item.row.id), ["batch-1", "batch-8", "batch-16", "batch-20", "batch-22"]);
  assert.equal(f.status("batch-0"), "review");
  assert.equal(f.status("batch-21"), "failed");
  assert.equal(f.status("batch-2"), "turn");
});

test("confirmed batches reject in-place edits, changed approvals, expired sessions and a disabled clock", () => {
  const actions = [action("port", { title: "Harbour report" }), action("river")];
  const f = fixture({ initial: actions });
  const pick = () => f.service.review(null, true, "review");
  const original = pick();
  assert.equal(original.options[0].title, "Harbour report");
  actions[0].text = "Changed in another window";
  assert.equal(original.confirm(["port"]), false);
  const updated = pick();
  f.service.setAuto(false);
  f.service.setAuto(true);
  assert.equal(updated.confirm(["river"]), false);
  const interrupted = pick();
  f.service.clock({ ...paused, enabled: false });
  f.service.clock(paused);
  assert.equal(interrupted.confirm(["river"]), false);
  const last = pick();
  f.service.release("review", "port");
  assert.equal(last.confirm(["port"]), false);
  assert.equal(f.calls.length, 0);
});

test("a retry cannot turn a previous letter into an administrative order", async () => {
  const f = fixture({ initial: [letter, ...backlog] });
  const review = f.service.review(null, true, "review");
  assert.equal(review.options[0].letter, true);
  assert.ok(review.options[0].text.includes("private greeting"));
  assert.ok(review.confirm(["letter", "batch-2"]));
  f.service.clock(clock);
  await flush();
  assert.deepEqual(f.take().map(item => item.mode), ["letter", "order"]);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0].rows, [backlog[2]]);
  assert.ok(!JSON.stringify(f.prefs()).includes("private greeting"));
});
