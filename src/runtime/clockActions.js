/*! Open Historia — orders in continuous time. AGPL-3.0-or-later (see LICENSE). */
import { hasActorControl, playerActionsFor } from "./playerControlActions.js";
import { sameValue } from "./continuousDay.js";
import { diffGameDays } from "./gameDates.js";

export const CLOCK_ACTION_LIMIT = 4;
const MAX_INPUT = 6000;
const control = game => JSON.stringify([game.country, game.playerControl?.revision ?? 0]);

// Single player only. A country switch can leave several governments' queues
// in the same file. Ambiguous identities cannot be used as payment receipts.
export const clockQueue = ({ game, actions, world }) => {
  if (!game?.country || game.humanCountries?.length || !Array.isArray(actions)) return [];
  const counts = new Map();
  for (const row of actions) counts.set(row.id, (counts.get(row.id) || 0) + 1);
  return playerActionsFor(actions, game, world).filter(row => row?.status === "planned" && row.id &&
    counts.get(row.id) === 1 && (hasActorControl(game) || !row.ownerCode || row.ownerCode === game.country));
};

export const clockRoute = row => {
  // Cash ceilings and approved rate changes belong to the full Treasury
  // review. Never discharge them with an ordinary order's news story.
  if (row.fiscalIntent !== undefined || row.fiscalApproval !== undefined) return "turn";
  if (row.unitRevert) return "unit";
  if (row.kind === "chat") return row.chatStarter?.trim() && row.invitees?.length ? "letter" : "turn";
  if (!row.text?.trim() || row.text.length > MAX_INPUT || row.kind !== "action") return "turn";
  return "order";
};

// Record only authority that matters to this decision. An ordinary midnight,
// a change in cash or a march need not invalidate a reply. A war, a switch of
// government, a rollback, or a time skip may change what the order means.
export const actionContext = ({ game, world }) => ({
  actor: control(game), date: game.gameDate, round: game.round,
  wars: (world.wars ?? []).filter(w => w.status === "active" &&
    [...(w.sideA ?? []), ...(w.sideB ?? [])].includes(game.country))
    .map(w => [w.id, w.sideA, w.sideB]),
});
export function actionContextFits(context, state) {
  const next = actionContext(state);
  if (!context || context.actor !== next.actor || !sameValue(context.wars, next.wars)) return false;
  if (next.date === context.date) return next.round === context.round;
  const days = diffGameDays(context.date, next.date);
  if (!(days > 0 && days <= 14)) return false;
  let end = next.date;
  for (const entry of (state.world.simulationHistory ?? []).slice(0, 2)) {
    if (entry.mode !== "clock" || entry.source !== "native" || entry.toDate !== end) return false;
    if (entry.round === context.round && diffGameDays(entry.fromDate, context.date) >= 0) return true;
    if (entry.round === context.round + 1 && entry.fromDate === context.date) return true;
    end = entry.fromDate;
  }
  return false;
}

export const emptyActionStatus = { auto: true, running: false, stages: new Map(), limit: null };
const slow = ["failed", "turn", "review", "stopped"];
const live = (byId, row) => sameValue(row, byId.get(row.id));
const openBudget = () => ({ allowed: true, left: Infinity });

// One batch at a time. Never hold a campaign write lock while waiting for an
// answer. The day takes a copy of ready orders, then rechecks each one in its
// own transaction. Only a successful publication acknowledges this delivery.
export function createClockActions({ read, load, save, resolve, publish, allowance = openBudget, timeout = 120000 }) {
  let actor = "", preferences = null, enabled = false, auto = true;
  let running = false, committing = false, closed = false, pending = null;
  let planned = new Map(), limit = null;
  const ready = new Map(), held = new Map(), acknowledged = new Map();
  // One explicit confirmation covers only the exact rows on screen. Never
  // extend it to an edit, another government, or work added later.
  const approved = new Map();
  let stamp = "";
  const stop = () => {
    const job = pending;
    pending = null;
    job?.controller.abort();
  };
  const working = id => pending?.rows.some(r => r.id === id);
  const display = () => {
    const stages = new Map();
    let letters = 0;
    for (const [id, row] of planned) {
      const mode = clockRoute(row);
      stages.set(id, held.get(id) || (!auto ? "manual" : ready.has(id) ? "ready" :
        working(id) ? "working" : approved.has(id) ? "scheduled" :
        mode === "order" && limit ? "limit" :
        !running ? "paused" : mode === "order" || (mode === "letter" && letters++ >= 2) ? "waiting" : "ready"));
    }
    const payable = new Set();
    if (limit?.left && !approved.size) for (const [id, row] of planned) {
      if (clockRoute(row) === "order" && !working(id) && !ready.has(id) && held.get(id) !== "turn") payable.add(id);
    }
    const next = JSON.stringify([actor, auto, running, committing, limit, [...stages], [...payable]]);
    if (next === stamp) return;
    stamp = next;
    publish({ auto, running, committing, stages, limit, payable });
  };
  const remember = () => {
    if (!actor || !preferences) return;
    // Only IDs, no order text, chat, or answer in browser preferences.
    // Closing before a manual batch starts revokes that confirmation.
    const awaiting = new Set([...(pending?.rows ?? []).map(row => row.id), ...ready.keys()]);
    const snapshot = { version: 2, auto, held: [...held, ...[...approved.keys()].map(id => [id, "review"])], awaiting: [...awaiting] };
    if (!sameValue(preferences, snapshot)) {
      preferences = snapshot;
      save(actor, snapshot);
    }
  };
  const hold = (id, status) => {
    held.set(id, status);
    approved.delete(id);
    ready.delete(id);
  };
  const begin = async (rows, state, direct) => {
    const controller = new AbortController();
    const job = { rows, controller, context: actionContext(state), personal: approved.size > 0 };
    pending = job;
    for (const row of rows) approved.delete(row.id);
    remember();
    display();
    const timer = setTimeout(() => controller.abort(), timeout);
    let response;
    try {
      const cancelled = new Promise(done => controller.signal.addEventListener("abort", () => done(null), { once: true }));
      response = await Promise.race([resolve(rows, state, controller.signal, direct), cancelled]);
      controller.signal.throwIfAborted();
    } catch { response = null; }
    finally { clearTimeout(timer); }
    if (job !== pending) return;
    pending = null;
    if (response?.deferred) {
      if (direct) for (const row of rows) if (live(planned, row)) hold(row.id, "review");
      refresh(response.deferred);
      return;
    }
    for (const row of rows) {
      if (!live(planned, row)) continue;
      const decision = response?.get(row.id);
      if (!decision || decision.outcome === "turn") hold(row.id, decision ? "turn" : "failed");
      else ready.set(row.id, { row, context: job.context, decision });
    }
    // A real outage should not cost another attempt for each group. Orders
    // we never submitted must be distinguishable from uncertain results.
    if (!response?.size && rows.some(row => live(planned, row))) {
      for (const [id, row] of planned) if (!held.has(id) && !ready.has(id) && clockRoute(row) === "order" &&
        !rows.some(old => old.id === id && !live(planned, old))) hold(id, "stopped");
    }
    refresh();
  };
  function refresh(deferred) {
    if (closed || !enabled) return;
    const state = read();
    if (!state?.game?.country || !state.world || !Array.isArray(state.actions) || state.game.humanCountries?.length) {
      for (const row of pending?.rows ?? []) hold(row.id, "review");
      for (const id of approved.keys()) hold(id, "review");
      stop();
      return;
    }
    const changed = actor !== control(state.game);
    if (changed) acknowledged.clear();
    const current = new Map(clockQueue(state).map(row => [row.id, row]));
    for (const [id, row] of acknowledged) if (!live(current, row)) acknowledged.delete(id);
    const rows = [...current.values()].filter(row => !acknowledged.has(row.id));
    const next = new Map(rows.map(row => [row.id, row]));
    if (changed) {
      stop();
      ready.clear();
      held.clear();
      approved.clear();
      actor = control(state.game);
      preferences = load(actor) ?? {};
      auto = preferences.auto !== false;
      if (Array.isArray(preferences.held)) {
        // Old saves marked a whole queue as failed even when the daily
        // allowance stopped the first request before it was submitted.
        for (const [id, stage] of preferences.held.filter(Array.isArray)) {
          if (slow.includes(stage) && next.has(id)) hold(id,
            stage === "failed" && preferences.version !== 2 ? "review" : stage);
        }
        // A crash between a request and its midnight save is uncertain.
        if (Array.isArray(preferences.awaiting)) {
          for (const id of preferences.awaiting) if (next.has(id)) hold(id, "failed");
        }
      } else {
        for (const row of rows) if (clockRoute(row) !== "unit") hold(row.id, "review");
      }
    } else {
      for (const [id, row] of planned) {
        if (live(next, row)) continue;
        ready.delete(id);
        const manual = approved.delete(id) || (pending?.personal && working(id));
        if (next.has(id) && manual) hold(id, "review");
        else if (!next.has(id) || held.get(id) !== "review") held.delete(id);
      }
      if (pending && !pending.rows.some(row => live(next, row))) stop();
    }
    planned = next;
    for (const row of rows) if (clockRoute(row) === "turn") hold(row.id, "turn");
    const budget = auto && rows.some(row => clockRoute(row) === "order" && held.get(row.id) !== "turn" && !ready.has(row.id) && !working(row.id))
      ? (deferred?.reason ? deferred : allowance(false)) : openBudget();
    limit = budget.allowed ? null : budget;
    for (const [id, context] of approved) {
      if (!actionContextFits(context, state) || budget.left === 0) hold(id, "review");
    }
    remember();
    if (auto && (running || approved.size) && !committing && !pending && !ready.size && !state.blocked) {
      const direct = !!approved.size && !!limit;
      const group = rows.filter(row => !held.has(row.id) && clockRoute(row) === "order" &&
        (approved.size ? approved.has(row.id) : !limit))
        .sort((a, b) => Number(!!b.overdue) - Number(!!a.overdue)).slice(0, CLOCK_ACTION_LIMIT);
      if (group.length) void begin(group, state, direct);
    }
    display();
  }
  function review(id) {
    if (closed || !enabled || !auto || committing || !limit || approved.size || !limit.left) return null;
    const state = read();
    if (!state?.game?.country || !state.world || control(state.game) !== actor || state.game.humanCountries?.length) return null;
    const context = actionContext(state);
    const candidates = [...planned.values()].filter(row => (!id || id === row.id) &&
      clockRoute(row) === "order" && !working(row.id) && !ready.has(row.id) && held.get(row.id) !== "turn");
    const rows = candidates.slice(0, limit.left * CLOCK_ACTION_LIMIT);
    if (!rows.length) return null;
    const requests = Math.ceil(rows.length / CLOCK_ACTION_LIMIT);
    let used = false;
    return {
      count: rows.length, requests,
      confirm() {
        if (used || closed || !enabled || !auto || committing || approved.size) return false;
        used = true;
        const latest = read();
        const budget = allowance(true);
        if (!latest?.game?.country || !latest.world || !budget.allowed || budget.left < requests ||
            !actionContextFits(context, latest)) return false;
        const queue = new Map(clockQueue(latest).map(row => [row.id, row]));
        if (!rows.every(row => live(queue, row) && live(planned, row) && !working(row.id) &&
            !ready.has(row.id) && held.get(row.id) !== "turn")) return false;
        for (const row of rows) {
          held.delete(row.id);
          approved.set(row.id, context);
        }
        refresh();
        return true;
      },
    };
  }
  return {
    refresh, review,
    cancel() {
      if (closed || !enabled) return;
      for (const id of approved.keys()) hold(id, "review");
      refresh();
    },
    clock(next) {
      if (closed) return;
      running = next.running;
      committing = next.committing;
      if (!next.enabled) {
        stop();
        enabled = false;
        ready.clear();
        approved.clear();
        planned.clear();
        actor = stamp = "";
        publish(emptyActionStatus);
        return;
      }
      enabled = true;
      refresh();
    },
    setAuto(value) {
      if (closed || !enabled || committing || typeof value !== "boolean") return;
      auto = value;
      if (!auto) {
        for (const row of pending?.rows ?? []) if (live(planned, row)) hold(row.id, "review");
        for (const id of approved.keys()) hold(id, "review");
        stop();
      }
      refresh();
    },
    release(status, id) {
      if (!enabled || closed || committing || !auto || !["review", "failed", "stopped"].includes(status)) return;
      for (const [key, stage] of held) if (stage === status && (!id || id === key)) held.delete(key);
      refresh();
    },
    needsCatalog: () => auto && [...planned.values()].some(row => !held.has(row.id) && clockRoute(row) === "letter"),
    take(state) {
      if (!running || !enabled || !auto || closed || control(state.game) !== actor) return [];
      const list = [];
      let letters = 0;
      for (const row of clockQueue(state)) {
        if (held.has(row.id) || !live(planned, row)) continue;
        const mode = clockRoute(row);
        if (mode === "unit" || (mode === "letter" && letters++ < 2)) list.push({ row, mode });
        if (mode !== "order") continue;
        const item = ready.get(row.id);
        if (item && sameValue(item.row, row)) list.push({ ...item, mode });
      }
      return list;
    },
    finish(items) {
      if (closed) return;
      for (const { row, issue } of items) {
        if (!live(planned, row)) continue;
        if (issue) hold(row.id, issue);
        else {
          ready.delete(row.id);
          // The document subscription may trail the transaction by one render.
          acknowledged.set(row.id, row);
        }
      }
      refresh();
    },
    close() {
      closed = true;
      stop();
      ready.clear();
      publish(emptyActionStatus);
    },
  };
}
