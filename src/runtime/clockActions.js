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

export const emptyActionStatus = { auto: true, running: false, stages: new Map() };
const slow = ["failed", "turn", "review"];
const live = (byId, row) => sameValue(row, byId.get(row.id));

// One batch at a time. Never hold a campaign write lock while waiting for an
// answer. The day takes a copy of ready orders, then rechecks each one in its
// own transaction. Only a successful publication acknowledges this delivery.
export function createClockActions({ read, load, save, resolve, publish, timeout = 120000 }) {
  let actor = "", preferences = null, enabled = false, auto = true;
  let running = false, committing = false, closed = false, pending = null;
  let planned = new Map();
  const ready = new Map(), held = new Map(), acknowledged = new Map();
  let stamp = "";
  const stop = () => {
    const job = pending;
    pending = null;
    job?.controller.abort();
  };
  const display = () => {
    const stages = new Map();
    let letters = 0;
    for (const [id, row] of planned) {
      const mode = clockRoute(row);
      stages.set(id, held.get(id) || (!auto ? "manual" : ready.has(id) ? "ready" :
        pending?.rows.some(r => r.id === id) ? "working" :
        !running ? "paused" : mode === "order" || (mode === "letter" && letters++ >= 2) ? "waiting" : "ready"));
    }
    const next = JSON.stringify([actor, auto, running, [...stages]]);
    if (next === stamp) return;
    stamp = next;
    publish({ auto, running, stages });
  };
  const remember = () => {
    if (!actor || !preferences) return;
    // Only IDs, no order text, chat, or answer in browser preferences.
    const awaiting = new Set([...(pending?.rows ?? []).map(row => row.id), ...ready.keys()]);
    const snapshot = { auto, held: [...held], awaiting: [...awaiting] };
    if (!sameValue(preferences, snapshot)) {
      preferences = snapshot;
      save(actor, snapshot);
    }
  };
  const hold = (id, status) => {
    held.set(id, status);
    ready.delete(id);
  };
  const begin = async (rows, state) => {
    const controller = new AbortController();
    const job = { rows, controller, context: actionContext(state) };
    pending = job;
    remember();
    display();
    const timer = setTimeout(() => controller.abort(), timeout);
    let response;
    try {
      const cancelled = new Promise(done => controller.signal.addEventListener("abort", () => done(null), { once: true }));
      response = await Promise.race([resolve(rows, state, controller.signal), cancelled]);
      controller.signal.throwIfAborted();
    } catch { response = null; }
    finally { clearTimeout(timer); }
    if (job !== pending) return;
    pending = null;
    for (const row of rows) {
      if (!live(planned, row)) continue;
      const decision = response?.get(row.id);
      if (!decision || decision.outcome === "turn") hold(row.id, decision ? "turn" : "failed");
      else ready.set(row.id, { row, context: job.context, decision });
    }
    // A disconnected provider should not be tried once per batch of the
    // backlog. A single explicit retry can release the stopped orders.
    if (!response?.size && rows.some(row => live(planned, row))) {
      for (const [id, row] of planned) if (!held.has(id) && clockRoute(row) === "order" &&
        !rows.some(old => old.id === id && !live(planned, old))) hold(id, "failed");
    }
    refresh();
  };
  function refresh() {
    if (closed || !enabled) return;
    const state = read();
    if (!state?.game?.country || !state.world || !Array.isArray(state.actions) || state.game.humanCountries?.length) {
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
      actor = control(state.game);
      preferences = load(actor) ?? {};
      auto = preferences.auto !== false;
      if (Array.isArray(preferences.held)) {
        // A crash between a request and its midnight save is uncertain.
        // Leave that exact order for an explicit retry after a reload.
        if (Array.isArray(preferences.awaiting)) {
          for (const id of preferences.awaiting) if (next.has(id)) hold(id, "failed");
        }
        for (const pair of preferences.held) {
          if (Array.isArray(pair) && slow.includes(pair[1]) && next.has(pair[0])) held.set(...pair);
        }
      } else {
        // A pre-update save used to promise that the clock left every order
        // untouched. Let the player inspect those commitments before release.
        for (const row of rows) if (clockRoute(row) !== "unit") hold(row.id, "review");
      }
    } else {
      for (const [id, row] of planned) {
        if (live(next, row)) continue;
        ready.delete(id);
        if (!next.has(id) || held.get(id) !== "review") held.delete(id);
      }
      if (pending && !pending.rows.some(row => live(next, row))) stop();
    }
    planned = next;
    for (const row of rows) if (clockRoute(row) === "turn") hold(row.id, "turn");
    remember();
    if (auto && running && !committing && !pending && !ready.size && !state.blocked) {
      const group = rows.filter(row => !held.has(row.id) && clockRoute(row) === "order")
        .sort((a, b) => Number(!!b.overdue) - Number(!!a.overdue)).slice(0, CLOCK_ACTION_LIMIT);
      if (group.length) void begin(group, state);
    }
    display();
  }
  return {
    refresh,
    clock(next) {
      if (closed) return;
      running = next.running;
      committing = next.committing;
      if (!next.enabled) {
        stop();
        enabled = false;
        ready.clear();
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
      if (!auto) stop();
      refresh();
    },
    release(status, id) {
      if (!enabled || closed || committing || !auto || !["review", "failed"].includes(status)) return;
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
