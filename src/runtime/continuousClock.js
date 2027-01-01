/*! Open Historia — single-player campaign clock. AGPL-3.0-or-later (see LICENSE). */

// The displayed minutes are a fraction of the day in progress. Only a
// successful commit below crosses midnight. There is no offline catch-up.
const normalDayMs = 60_000;
export const horizonMonths = n => n === 0 || n === 3 ? n : 1;
export const DAY_MS = Object.freeze([0, normalDayMs, normalDayMs / 2, normalDayMs / 3, normalDayMs / 4]);
// Background ticks advance normally. Do not fast-forward a suspended
// campaign when a laptop wakes up or an overloaded tab finally runs.
const maxTickMs = 1500;
const minuteCount = 1440;
const speedOf = n => Number.isInteger(n) && n >= 1 && n <= 4 ? n : 1;
export const clockReasons = {
  busy: "Clock paused. Finish the current turn first.",
  scene: "Clock paused for an interactive event.",
  peace: "Clock paused for a peace offer.",
  ally: "Clock paused for a call to arms.",
  war: "Clock paused because a war started or ended.",
  flight: "Clock paused. Check the flight report in the War Room.",
  rename: "Clock paused. Use a time skip to finish a project that renames a country.",
  save: "Clock paused. The next day could not be saved.",
  changed: "Clock paused. The campaign changed.",
  compute: "Clock paused. The next day could not be calculated.",
  window: "Clock paused. Return to this campaign in one window.",
};
export const initialClock = Object.freeze({
  enabled: false, available: false, running: false, waiting: false, committing: false,
  speed: 1, eventMonths: 1, hour: 0, minute: 0, reason: "",
});

// Preparation may run for seconds in a worker. It owns no lock on user
// input. A pause keeps an already prepared day. Its inputs are checked
// again by commit, inside the campaign's canonical write queue.
export const createCampaignClock = ({
  now, publish, prepare, commit, blocked, release, save, report = () => {},
}) => {
  let state = initialClock;
  let fraction = 0;
  let last = 0;
  let pending = null;
  let campaign = "";
  let date = "";
  let generation = 0;
  let lastSaved = 0;
  const set = patch => {
    const minutes = Math.min(minuteCount - 1, Math.floor(fraction * minuteCount + 1e-8));
    const next = { ...state, hour: Math.floor(minutes / 60), minute: minutes % 60, ...patch };
    if (Object.keys(next).every(key => next[key] === state[key])) return;
    state = next;
    publish(next);
  };
  const remember = () => {
    lastSaved = now();
    if (campaign) save(campaign, { enabled: state.enabled, speed: state.speed, eventMonths: state.eventMonths, fraction, date });
  };
  const cancel = (hold = false) => {
    generation++;
    pending?.control.abort();
    pending = null;
    release(hold);
  };
  const pause = (reason = "") => {
    set({ running: false, waiting: false, reason });
    remember();
  };
  const abort = reason => {
    cancel();
    set({ committing: false });
    pause(reason);
  };
  const check = () => {
    const reason = blocked(campaign, date);
    if (reason) abort(reason);
    return !reason;
  };
  const startDay = () => {
    if (pending || !state.running || state.committing) return;
    const day = { control: new AbortController(), ready: false };
    pending = day;
    Promise.resolve().then(() => {
      if (day === pending) return prepare({ campaignId: campaign, date, eventMonths: state.eventMonths, signal: day.control.signal });
    }).then(value => {
      if (day !== pending) return;
      if (value?.reason) return abort(value.reason);
      day.value = value;
      day.ready = true;
      if (state.running && fraction >= 1) tick();
    }).catch(error => {
      if (day !== pending) return;
      report(error);
      abort(clockReasons.compute);
    });
  };
  const land = async day => {
    const epoch = generation;
    set({ committing: true, waiting: true });
    try {
      const current = () => epoch === generation && state.running && pending === day;
      const result = await commit(day.value, current);
      if (epoch !== generation) return;
      pending = null;
      if (result?.date) {
        date = result.date;
        fraction = 0;
      }
      last = now();
      set({ committing: false, waiting: false });
      if (result?.reason) return abort(result.reason);
      if (!result?.date) release(); // Orders changed. Recompute the same day.
      remember();
      if (state.running && check()) startDay();
    } catch (error) {
      if (epoch !== generation) return;
      report(error);
      abort(clockReasons.save);
    }
  };
  const tick = () => {
    if (!state.running || state.committing || !check()) return;
    const t = now();
    const elapsed = Math.min(maxTickMs, Math.max(0, t - last));
    last = t;
    fraction = Math.min(1, fraction + elapsed / DAY_MS[state.speed]);
    if (1 - fraction < 1e-10) fraction = 1; // Exact tick boundary after fractional steps.
    startDay();
    set({ waiting: fraction >= 1 });
    if (fraction >= 1 && pending?.ready) void land(pending);
    else if (t - lastSaved >= 1500) remember();
  };
  return {
    snapshot: () => state,
    open(id, gameDate, prefs = {}) {
      cancel();
      campaign = id;
      date = gameDate;
      fraction = prefs.date === date && prefs.enabled === true && Number.isFinite(prefs.fraction)
        ? Math.min(1, Math.max(0, prefs.fraction)) : 0;
      state = { ...initialClock, speed: speedOf(prefs.speed), eventMonths: horizonMonths(prefs.eventMonths), enabled: prefs.enabled === true };
      set({ available: !!campaign });
    },
    close() {
      if (campaign) remember();
      cancel();
      campaign = "";
      fraction = 0;
      set(initialClock);
    },
    enable(gameDate) {
      if (!state.available || state.enabled) return;
      date = gameDate;
      fraction = 0;
      set({ enabled: true, reason: "" });
      remember();
    },
    disable() {
      if (!state.enabled || state.committing) return;
      cancel();
      fraction = 0;
      set({ enabled: false, running: false, waiting: false, reason: "" });
      remember();
    },
    play() {
      if (!state.enabled || state.running || state.committing || !check()) return;
      last = now();
      set({ running: true, reason: "" });
      startDay();
    },
    setEventMonths(months) {
      const eventMonths = horizonMonths(months);
      if (!state.enabled || state.committing || state.eventMonths === eventMonths) return;
      set({ eventMonths });
      remember();
      // Leave the displayed hour and the running state alone. An already
      // prepared day must respect the new setting even if the game is paused.
      if (pending) cancel(true);
      if (state.running && check()) startDay();
    },
    setSpeed(speed) {
      if (!state.enabled) return;
      tick();
      set({ speed: speedOf(speed) });
      remember();
    },
    // A changed field order should be visible before the next midnight.
    // The write fence in commit still checks every input at midnight.
    replan() {
      if (!pending || state.committing) return;
      cancel(true);
      if (state.running && check()) startDay();
    },
    tick, pause, abort, remember,
  };
};
