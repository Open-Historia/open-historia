/*! Open Historia — emergency updates: the rule, and what the page does about one © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An emergency update is one the owner marked as such in the release's feed
// (electron/emergencyUpdate.cjs has the whole rule and why; this is the same
// rule for the page, and server/emergencyUpdate.test.js runs one table through
// both). The page meets one while the game is open: the update banner's check
// finds it (AppUpdateBanner.jsx), and instead of the banner the game is covered,
// saved and updated without asking (EmergencyUpdateCover.jsx draws it).
//
// Pure: no browser, no server. Everything it touches is handed in.

export { emergencyApplies, emergencyField, readEmergency, toBuildNumber } from "../../server/emergencyUpdateRule.js";

// --- what has to be finished and saved before the game is taken away ---------
//
// The game's parts say for themselves what an update must wait for and what it
// must save, so this file imports none of them: the single-player game (a turn
// or a reply being written), a shared game (the host's round being resolved; a
// guest leaving its table). A guard is { busy?: () => boolean, save?: async () => void }.
const guards = new Set();
export const registerUpdateGuard = (guard) => {
  if (!guard || typeof guard !== "object") return () => {};
  guards.add(guard);
  return () => guards.delete(guard);
};
const anyBusy = (list) => list.some((guard) => {
  try {
    return typeof guard.busy === "function" && Boolean(guard.busy());
  } catch {
    return false; // a guard that throws holds nothing up
  }
});

// A turn takes minutes; one that never ends must not hold an emergency update
// for ever. Past this the update goes ahead: a turn writes the world once, at
// its end, so the game on disk is whole, as it was before the turn began, and
// only the unfinished turn is lost (the same as closing the game during one).
export const EMERGENCY_BUSY_LIMIT_MS = 20 * 60 * 1000;
export const EMERGENCY_BUSY_POLL_MS = 1000;
// One guard's save may not hold the update either.
export const EMERGENCY_SAVE_LIMIT_MS = 15 * 1000;
// A failed update is tried again by itself this often, and at once on Retry.
export const EMERGENCY_RETRY_MS = 60 * 1000;

const defaultWait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One emergency update, from the moment it is detected.
//
//   install({ forced, onProgress })  takes the update. Resolves "restarting"
//       (the app or page is going down into the new version; nothing more to
//       do) or "manual" (the player has to finish it: Android's installer is
//       on screen, or the installer was opened in the browser). Throws when
//       the update could not be had. `forced` is true on a retry.
//   onState(state)  { stage, percent?, error? }, stage one of
//       "waiting"     a turn or a reply is being finished first
//       "saving"      the game's parts are saving
//       "updating"    the update is being fetched and installed
//       "restarting"  going down into the new version
//       "manual"      the player has to finish the install
//       "failed"      it could not be had; tried again by itself and on retry()
//
// There is no way out of it but the update: no stage offers the game. stop()
// is for the owner taking the mark back (a later check says it no longer
// applies), never for the player.
export const createEmergencyUpdate = ({
  install,
  onState = () => {},
  guardList = () => [...guards],
  wait = defaultWait,
  now = () => Date.now(),
  busyLimitMs = EMERGENCY_BUSY_LIMIT_MS,
  busyPollMs = EMERGENCY_BUSY_POLL_MS,
  saveLimitMs = EMERGENCY_SAVE_LIMIT_MS,
  retryMs = EMERGENCY_RETRY_MS,
  log = () => {},
} = {}) => {
  let stopped = false;
  let running = false;
  let attempt = 0;
  let wake = null; // resolves the wait before an automatic retry
  let saved = false;

  const say = (state) => {
    if (!stopped) onState(state);
  };

  const settle = async () => {
    const startedAt = now();
    let told = false;
    while (!stopped && anyBusy(guardList())) {
      if (now() - startedAt >= busyLimitMs) {
        log("the turn in progress did not end in time; updating without it");
        break;
      }
      if (!told) say({ stage: "waiting" });
      told = true;
      await wait(busyPollMs);
    }
  };

  const saveAll = async () => {
    say({ stage: "saving" });
    await Promise.all(guardList().map(async (guard) => {
      if (typeof guard.save !== "function") return;
      try {
        await Promise.race([Promise.resolve().then(() => guard.save()), wait(saveLimitMs)]);
      } catch (error) {
        // One part failing to save must not keep the others, or the update,
        // waiting: what it holds is what it had already written.
        log(`a save before the update failed: ${error?.message || error}`);
      }
    }));
  };

  const run = async () => {
    if (running || stopped) return;
    running = true;
    try {
      for (;;) {
        if (stopped) return;
        attempt += 1;
        try {
          // Saved once: after the first save the game is covered and nothing
          // in it can change. (A failed save is tried again with the update.)
          if (!saved) {
            await settle();
            if (stopped) return;
            await saveAll();
            if (stopped) return;
            saved = true;
          }
          say({ stage: "updating", percent: 0 });
          const outcome = await install({
            forced: attempt > 1,
            onProgress: (percent) => say({ stage: "updating", percent: Math.max(0, Math.min(100, Math.round(Number(percent) || 0))) }),
          });
          if (stopped) return;
          if (outcome === "manual") {
            say({ stage: "manual" });
            return; // retry() starts it again (the installer was closed)
          }
          say({ stage: "restarting" });
          return;
        } catch (error) {
          if (stopped) return;
          const reason = String(error?.message || error || "");
          log(`the emergency update failed: ${reason}`);
          say({ stage: "failed", error: reason });
          // Again by itself after a while, or at once when retry() wakes it.
          await Promise.race([wait(retryMs), new Promise((resolve) => { wake = resolve; })]);
          wake = null;
        }
      }
    } finally {
      running = false;
    }
  };

  return {
    start: () => run(),
    // Retry on the failure screen, and "Install the update" after Android's
    // installer was closed.
    retry: () => {
      if (wake) {
        wake();
        return Promise.resolve();
      }
      return run();
    },
    stop: () => {
      stopped = true;
      wake?.();
    },
  };
};

// The website takes an update by reloading onto the new bundle. A reload that
// lands on the old bundle again (a cache still serving it) would otherwise
// reload for ever, with no word to the player: after this many in a row for one
// build the cover says so and reloads on Retry and once a minute instead.
export const EMERGENCY_RELOAD_KEY = "oh-emergency-reload";
export const EMERGENCY_RELOAD_LIMIT = 2;
export const emergencyReloads = (stored, build) => {
  try {
    const record = JSON.parse(String(stored ?? ""));
    if (!record || typeof record !== "object" || String(record.build) !== String(build)) return 0;
    const reloads = Number(record.reloads);
    return Number.isFinite(reloads) && reloads > 0 ? Math.floor(reloads) : 0;
  } catch {
    return 0;
  }
};
export const recordEmergencyReload = (stored, build) =>
  JSON.stringify({ build: String(build), reloads: emergencyReloads(stored, build) + 1 });
