/*! Open Historia — paced world updates, AGPL-3.0-or-later (see LICENSE) */

export const REALTIME_INTERVALS = Object.freeze([2, 5, 10]);

// Only completed, ordinary time skips move the world. The clock itself never
// asks a model or invents events, and time spent away is never a backlog of
// paid requests. A full quiet interval follows each update or interruption.
export const createRealtimeClock = ({
  readState,
  advance,
  onChange = () => {},
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
} = {}) => {
  let enabled = false;
  let disposed = false;
  let inFlight = false;
  let timer = null;
  let dueAt = null;
  let campaignId = "";
  let intervalMs = 5 * 60000;
  let generation = 0;

  const clear = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const tell = (status) => {
    if (!disposed) onChange({ enabled, status, remainingMs: dueAt === null ? 0 : Math.max(0, dueAt - now()) });
  };
  const stop = () => {
    enabled = false;
    generation += 1;
    dueAt = null;
    clear();
    tell("stopped");
  };
  const schedule = () => {
    clear();
    if (enabled && !disposed) timer = setTimer(tick, 1000);
  };
  const tick = async () => {
    clear();
    if (!enabled || disposed) return;
    const state = readState();
    if (!state?.campaignId || state.campaignId !== campaignId || state.stop) {
      stop();
      return;
    }
    if (inFlight) return;
    if (state.blocked) {
      dueAt = null;
      tell("waiting");
      schedule();
      return;
    }
    if (dueAt === null) dueAt = now() + intervalMs;
    if (now() < dueAt) {
      tell("countdown");
      schedule();
      return;
    }
    const started = generation;
    inFlight = true;
    dueAt = null;
    tell("updating");
    let completed = false;
    try { completed = (await advance()) === true; } catch { /* the turn UI explains its failure */ }
    finally { inFlight = false; }
    if (disposed || !enabled) return;
    // A stopped session's completion cannot stop or reschedule a later one.
    if (started !== generation) { schedule(); return; }
    if (!completed) { stop(); return; }
    dueAt = now() + intervalMs;
    tell("countdown");
    schedule();
  };

  return {
    start(minutes = 5) {
      if (disposed || enabled || inFlight) return false;
      const state = readState();
      if (!state?.campaignId || state.stop) return false;
      campaignId = state.campaignId;
      intervalMs = (REALTIME_INTERVALS.includes(Number(minutes)) ? Number(minutes) : 5) * 60000;
      enabled = true;
      generation += 1;
      dueAt = now() + intervalMs;
      tell("countdown");
      schedule();
      return true;
    },
    stop,
    // Visibility changes invalidate the deadline immediately, even when the
    // browser suspends every timer while hidden.
    interrupt() {
      if (!enabled || disposed) return;
      dueAt = null;
      if (!inFlight) { tell("waiting"); schedule(); }
    },
    dispose() { disposed = true; stop(); },
  };
};
