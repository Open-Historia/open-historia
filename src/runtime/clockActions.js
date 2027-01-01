/*! Open Historia — orders in continuous time. AGPL-3.0-or-later (see LICENSE). */
import { hasActorControl, playerActionsFor } from "./playerControlActions.js";
import { sameValue } from "./continuousDay.js";
import { isDissolvedPolity } from "./ownerNames.js";
import { relationsOf } from "./forces/parties.js";
import { diffGameDays } from "./gameDates.js";

export const CLOCK_ACTION_LIMIT = 4;
// Keep at most two complete background batches for the next midnight.
// Explicit extra-budget approvals still settle one batch at a time.
export const READY_LIMIT = 2 * CLOCK_ACTION_LIMIT;
const MAX_INPUT = 6000;
const control = game => JSON.stringify([game.country, game.playerControl?.revision ?? 0]);

// A caller preparing suggestions can read these preferences without
// starting the map, the clock or its workers.
export const clockKey = id => "oh:continuous-time:" + id;
export const orderKey = (id, actor) => "oh:continuous-actions:" + id + ":" + actor;
export function continuousTimeEnabled(id) {
  if (!id) return false;
  try { return JSON.parse(globalThis.localStorage.getItem(clockKey(id)))?.enabled === true; }
  catch { return false; }
}

export function automaticOrdersEnabled(id, game) {
  if (!id || !game?.country || game.humanCountries?.length) return false;
  try {
    return continuousTimeEnabled(id) &&
      JSON.parse(globalThis.localStorage.getItem(orderKey(id, control(game))))?.auto !== false;
  } catch { return false; }
}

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

export const staffEligible = row => clockRoute(row) === "order" && row.source !== "diplomacy" &&
  !row.participants?.length && !row.invitees?.length;
export function clockTargets(game, world) {
  const wars = world.wars ?? [];
  const { hostile } = relationsOf({ wars });
  const targets = new Set();
  for (const war of wars) {
    if (war.status !== "active") continue;
    const a = war.sideA ?? [], b = war.sideB ?? [];
    const others = a.includes(game.country) ? b : b.includes(game.country) ? a : [];
    for (const name of others) if (hostile(game.country, name) && !isDissolvedPolity(world, name)) targets.add(name);
  }
  return [...targets].slice(0, 24);
}

const staffFits = (item, state) => staffEligible(item.row) && ["advance", "hold"].includes(item.decision.land) &&
  actionContextFits(item.context, state) && clockTargets(state.game, state.world).includes(item.decision.area);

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
// The badge, queue totals and each order must give the same next step.
export function clockStage({ stages, running, recheck }, id) {
  const stage = stages.get(id);
  if (stage === "turn" && recheck?.has(id)) return "recheck";
  if (stage === "ready" && !running) return "paused";
  return stage;
}

const slow = ["failed", "turn", "review", "stopped"];
const live = (byId, row) => sameValue(row, byId.get(row.id));
const openBudget = () => ({ allowed: true, left: Infinity });

// One batch at a time. Never hold a campaign write lock while waiting for an
// answer. The day takes a copy of ready orders, then rechecks each one in its
// own transaction. Only a successful publication acknowledges this delivery.
export function createClockActions({ read, load, save, resolve, inspect, reports, publish, allowance = openBudget, timeout = 120000 }) {
  let actor = "", preferences = null, enabled = false, auto = true;
  let running = false, committing = false, closed = false, pending = null;
  let planned = new Map(), limit = null;
  const ready = new Map(), held = new Map(), acknowledged = new Map();
  // Reasons can refer to a private undertaking. Keep them in memory only.
  const reasons = new Map(), proposals = new Map();
  // One explicit confirmation covers only the exact rows on screen. Never
  // extend it to an edit, another government, or work added later.
  const approved = new Map();
  let stamp = "", emptyReplies = 0, scope = {};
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
        working(id) ? "working" : approved.has(id) ? (approved.get(id).standard && limit ? "limit" : "scheduled") :
        mode === "order" && limit ? "limit" :
        !running ? "paused" : mode === "order" || (mode === "letter" && letters++ >= 2) ? "waiting" : "ready"));
    }
    const payable = new Set();
    if (limit?.left && !approved.size) for (const [id, row] of planned) {
      if (clockRoute(row) === "order" && !working(id) && !ready.has(id) && !proposals.has(id) && held.get(id) !== "turn") payable.add(id);
    }
    const recheck = new Set();
    for (const [id, row] of planned) {
      if (held.get(id) === "turn" && clockRoute(row) === "order") recheck.add(id);
    }
    const canCancel = approved.size > 0;
    const fronts = new Map([...proposals].map(([id, item]) => [id, item.decision]));
    const next = JSON.stringify([actor, auto, running, committing, canCancel, limit, [...fronts], [...stages], [...payable], [...reasons], [...recheck]]);
    if (next === stamp) return;
    stamp = next;
    publish({ scope, auto, running, committing, canCancel, stages, limit, payable, recheck, fronts, reasons: new Map(reasons) });
  };
  const remember = () => {
    if (!actor || !preferences) return;
    // Only IDs and fingerprints. No order text, chat or answer in preferences.
    // Closing before a manual batch starts revokes that confirmation.
    const awaiting = new Set([...(pending?.rows ?? []).map(row => row.id), ...ready.keys()]);
    const receipts = reports?.record(actor, ready);
    const snapshot = { version: 2, auto, ...(receipts?.length && { receipts }), held: [...[...held].map(([id, stage]) => [id, stage === "staff" ? "review" : stage]), ...[...approved.keys()].map(id => [id, "review"])], awaiting: [...awaiting] };
    if (!sameValue(preferences, snapshot)) {
      preferences = snapshot;
      save(actor, snapshot);
    }
  };
  const hold = (id, status, reason = "") => {
    if (reason) reasons.set(id, reason);
    else reasons.delete(id);
    proposals.delete(id);
    held.set(id, status);
    approved.delete(id);
    ready.delete(id);
  };
  const begin = async (rows, state, direct) => {
    const controller = new AbortController();
    const job = { rows, controller, context: actionContext(state), personal: approved.size > 0, standard: !!approved.get(rows[0].id)?.standard };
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
      if (job.personal) {
        for (const row of rows) if (live(planned, row)) {
          if (direct || !job.standard) hold(row.id, "review");
          else approved.set(row.id, { ...job.context, standard: true });
        }
      }
      refresh(response.deferred);
      return;
    }
    for (const row of rows) {
      if (!live(planned, row)) continue;
      const decision = response instanceof Map ? response.get(row.id) : null;
      if (!decision) hold(row.id, "failed");
      else if (decision.outcome === "turn") hold(row.id, "turn", decision.report?.trim()?.slice(0, 360));
      else if (decision.outcome === "staff") {
        const item = { row, context: job.context, decision };
        if (typeof inspect !== "function" || !staffFits(item, state)) hold(row.id, "turn");
        else {
          hold(row.id, "staff");
          proposals.set(row.id, item);
        }
      } else ready.set(row.id, { row, context: job.context, decision });
    }
    // A real outage should not cost another attempt for each group. Orders
    // we never submitted must be distinguishable from uncertain results.
    const answered = response instanceof Map && rows.some(row => response.has(row.id));
    emptyReplies = answered ? 0 : emptyReplies + 1;
    if ((!(response instanceof Map) || emptyReplies >= 2) && rows.some(row => live(planned, row))) {
      emptyReplies = 0;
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
    if (changed) {
      scope = {};
      emptyReplies = 0;
      acknowledged.clear();
    }
    const current = new Map(clockQueue(state).map(row => [row.id, row]));
    for (const [id, row] of acknowledged) if (!live(current, row)) acknowledged.delete(id);
    const rows = [...current.values()].filter(row => !acknowledged.has(row.id));
    const next = new Map(rows.map(row => [row.id, row]));
    if (changed) {
      stop();
      ready.clear();
      held.clear();
      reasons.clear();
      proposals.clear();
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
        // A response already finished on this device can still be published
        // at midnight. An interrupted or missing one is never sent again
        // without the player's decision.
        if (Array.isArray(preferences.awaiting)) {
          const saved = new Map(Array.isArray(preferences.receipts) ? preferences.receipts.filter(Array.isArray) : []);
          for (const id of preferences.awaiting) {
            if (!next.has(id) || held.has(id)) continue;
            const item = ready.size < READY_LIMIT && reports?.recover(actor, next.get(id), saved.get(id), state);
            if (item) ready.set(id, item);
            else hold(id, saved.has(id) ? "review" : "failed");
          }
        }
      } else {
        for (const row of rows) if (clockRoute(row) !== "unit") hold(row.id, "review");
      }
    } else {
      for (const [id, row] of planned) {
        if (live(next, row)) continue;
        const manual = proposals.delete(id) || approved.delete(id) || ready.get(id)?.confirmed || (pending?.personal && working(id));
        ready.delete(id);
        reasons.delete(id);
        // An edit to a parked order cannot silently move it back into the
        // paid queue while the player is choosing which entries to retry.
        if (next.has(id) && (manual || held.has(id))) hold(id, "review");
        else held.delete(id);
      }
      if (pending && !pending.rows.some(row => live(next, row))) stop();
    }
    planned = next;
    for (const [id, item] of proposals) if (!staffFits(item, state)) hold(id, "review");
    for (const [id, item] of ready) if (item.confirmed && !staffFits(item, state)) hold(id, "review");
    for (const row of rows) if (clockRoute(row) === "turn") hold(row.id, "turn");
    const budget = auto && rows.some(row => clockRoute(row) === "order" && !proposals.has(row.id) && held.get(row.id) !== "turn" && !ready.has(row.id) && !working(row.id))
      ? (deferred?.reason ? deferred : allowance(false)) : openBudget();
    limit = budget.allowed ? null : budget;
    for (const [id, context] of approved) {
      if (!actionContextFits(context, state) || (!context.standard && budget.left === 0)) hold(id, "review");
    }
    remember();
    // Waiting for a successful publication does not occupy a worker.
    // Always exclude the reviewed results, including during a save retry.
    const standard = approved.values().next().value?.standard === true;
    const room = approved.size && !standard ? (ready.size ? 0 : CLOCK_ACTION_LIMIT) : READY_LIMIT - ready.size;
    // Never split an approved batch to fill spare places. Otherwise a
    // five-order approval could spend three requests instead of two.
    const minimum = approved.size ? Math.min(CLOCK_ACTION_LIMIT, approved.size) : 1;
    if (auto && (running || approved.size) && !committing && !pending && room >= minimum && !state.blocked) {
      const direct = !!approved.size && !standard && !!limit;
      const group = rows.filter(row => !held.has(row.id) && !ready.has(row.id) && clockRoute(row) === "order" &&
        (approved.size ? approved.has(row.id) && (!standard || running && !limit) : !limit))
        .sort((a, b) => Number(!!b.overdue) - Number(!!a.overdue)).slice(0, Math.min(room, CLOCK_ACTION_LIMIT));
      if (group.length) void begin(group, state, direct);
    }
    display();
  }
  // A review is an immutable offer. A player may exchange one order for
  // another within the displayed allowance. Neither selection order nor a
  // changed queue may silently change the instructions that will run.
  function review(id, standard = false, stage = "") {
    if (stage && (!standard || !["review", "stopped", "failed"].includes(stage))) return null;
    const available = () => !closed && enabled && auto && !committing &&
      (!approved.size || (stage && approved.values().next().value.standard));
    if (!available() || (!standard && !limit?.left)) return null;
    const state = read();
    if (!state?.game?.country || !state.world || control(state.game) !== actor || state.game.humanCountries?.length) return null;
    const context = structuredClone({ ...actionContext(state), standard });
    const captured = scope;
    const eligible = row => !working(row.id) && !ready.has(row.id) && !approved.has(row.id) &&
      !proposals.has(row.id) && (stage ? held.get(row.id) === stage :
        clockRoute(row) === "order" && (held.get(row.id) === "turn") === standard);
    const candidates = [...planned.values()].filter(row => (!id || id === row.id) && eligible(row));
    if (!candidates.length) return null;
    const maximum = standard ? candidates.length : Math.min(candidates.length, limit.left * CLOCK_ACTION_LIMIT);
    const snapshot = structuredClone(candidates);
    const prior = new Map(snapshot.map(row => [row.id, held.get(row.id)]));
    const initial = snapshot.slice(0, maximum).map(row => row.id);
    // Keep details inside this review, never in the saved preferences.
    const options = snapshot.map(row => ({
      id: row.id, title: row.title || "",
      text: [...new Set([row.text, row.chatStarter].filter(Boolean))].join("\n"),
      letter: clockRoute(row) === "letter", order: clockRoute(row) === "order",
      reason: reasons.get(row.id) || "",
    }));
    let used = false;
    return {
      scope: captured, options, count: maximum, requests: Math.ceil(maximum / CLOCK_ACTION_LIMIT),
      confirm(ids = initial) {
        if (used || captured !== scope || !available() || !Array.isArray(ids) ||
            !ids.length || ids.length > maximum) return false;
        const chosen = new Set(ids);
        const rows = snapshot.filter(row => chosen.has(row.id));
        if (rows.length !== ids.length) return false;
        used = true;
        const latest = read();
        const budget = standard ? openBudget() : allowance(true);
        if (!latest?.game?.country || !latest.world || !budget.allowed || budget.left < Math.ceil(rows.length / CLOCK_ACTION_LIMIT) ||
            !actionContextFits(context, latest)) return false;
        const queue = new Map(clockQueue(latest).map(row => [row.id, row]));
        if (!rows.every(row => live(queue, row) && live(planned, row) &&
            held.get(row.id) === prior.get(row.id) && eligible(row))) return false;
        for (const row of rows) {
          held.delete(row.id);
          reasons.delete(row.id);
          // Letters and deployments keep their own midnight rules.
          if (clockRoute(row) === "order") approved.set(row.id, context);
        }
        refresh();
        return true;
      },
    };
  }
  // A proposal cannot survive a government switch, a changed war or an
  // edited order. Even after approval the receipt names exact idle units.
  // Never pick newly recruited troops to replace ones that became busy.
  async function reviewFront(id) {
    const item = proposals.get(id);
    const valid = state => item && !closed && enabled && auto && !committing && item === proposals.get(id) &&
      state?.game?.country && state.world && !state.blocked && staffFits(item, state) &&
      clockQueue(state).some(row => sameValue(row, item.row));
    const state = read();
    if (!valid(state)) return null;
    const reserved = () => new Set([...ready.values()].flatMap(order => order.confirmed ?? []));
    let ids;
    try { ids = await inspect(state, item.decision, reserved()); }
    catch { return null; }
    if (!valid(read()) || !Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
      ids.some(id => !id || typeof id !== "string")) return null;
    const confirmed = [...ids];
    return { count: confirmed.length, ...item.decision, confirm() {
      const current = read();
      if (!valid(current)) return false;
      const used = reserved();
      if (confirmed.some(unit => used.has(unit))) return false;
      held.delete(id);
      proposals.delete(id);
      ready.set(id, { ...item, context: actionContext(current), confirmed });
      refresh();
      return true;
    } };
  }
  return {
    refresh, review, reviewFront,
    dismissFront(id) {
      if (!enabled || closed || committing || !proposals.has(id)) return;
      hold(id, "turn");
      refresh();
    },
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
        scope = {};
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
      if (value !== auto) scope = {};
      auto = value;
      if (!auto) {
        for (const [id, item] of ready) if (item.confirmed) hold(id, "review");
        for (const row of pending?.rows ?? []) if (live(planned, row)) hold(row.id, "review");
        for (const id of approved.keys()) hold(id, "review");
        stop();
      }
      refresh();
    },
    release(status, id) {
      if (!enabled || closed || committing || !auto || !slow.includes(status) || status === "turn") return;
      for (const [key, stage] of held) {
        if (stage !== status || (id && id !== key)) continue;
        held.delete(key);
        reasons.delete(key);
      }
      refresh();
    },
    needsFront: () => auto && [...ready.values()].some(item => item.confirmed),
    needsCatalog: () => auto && [...planned.values()].some(row => !held.has(row.id) && clockRoute(row) === "letter"),
    take(state) {
      if (!running || !enabled || !auto || closed || control(state.game) !== actor) return [];
      const list = [];
      for (const row of clockQueue(state)) {
        if (held.has(row.id) || !live(planned, row)) continue;
        const mode = clockRoute(row);
        if (mode === "unit" || mode === "letter") list.push({ row, mode });
        if (mode !== "order") continue;
        const item = ready.get(row.id);
        if (item && sameValue(item.row, row)) list.push({ ...item, mode });
      }
      return list;
    },
    finish(items) {
      if (closed) return;
      for (const { row, issue, reason } of items) {
        if (!live(planned, row)) continue;
        const approved = ready.get(row.id);
        if (issue === "staff" && approved?.confirmed) {
          hold(row.id, "staff", reason);
          const { context, decision } = approved;
          proposals.set(row.id, { row, context, decision });
        } else if (issue) hold(row.id, issue, reason);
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
