/*! Open Historia — the forces engine's next period, fought ahead while the player reads © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Near-instant skips: on desktop, the commander could think ahead while
// you're reading" (the owner's list, 2026-10-16). The old engine's battlefields
// did it (frontPrethink.js); this is the same for the forces engine. A little
// after a turn lands, and again when the war room's orders change, the period a
// skip as long as the last one would fight is fought ahead of time
// (gameplay.js prethinkForces, forcesApply.js forecastTurnForces), and kept:
// a skip of that length with nothing changed since finds its period fought
// (forecastTurnForces keeps the last few by what they were fought from), and
// the run that applies the story goes on from the forecast's last checkpoint
// before the first day the story changed anything (see THE SEAM below). The
// commanders try nothing out (Game/AI/forcesTurn.js gameCommander): a look is
// one reading and a few sums, the same in the forecast and the applied run.
//
// Not on a phone, a tablet or the Android app (their batteries), not on a device
// short of memory (the war fought ahead is held until the skip), not where the
// browser has no workers, not while the window is hidden, and called off as
// soon as a skip or a rehearsal begins (frontPrethink.js stopFrontsPrethink
// calls this off too, so every place that stops or starts thinking ahead does
// both).
//
// THE SEAM. How the period is fought ahead is `foresee`: the land war's own
// worker's forecast (forcesTurnWorker.js, by gameplay.js prethinkForces and
// forcesApply.js forecastTurnForces with `pageToo` false). It is fought there
// whole, never on the page, and the worker keeps its checkpoints: a skip of
// that length finds the forecast made (forecastTurnForces keeps it by what it
// was fought from), and the run that applies the story goes on from the last
// checkpoint before the first day the story changed anything
// (forcesTurnCore.js applyTurn). Where no worker can be had nothing is fought
// ahead. Another may be handed in (setForcesForesee): a test's, or none.

import { forcesAllowed } from "./frontsGate.js";
import { prethinkForces } from "./gameplayLazy.js";
import { isConstrainedDevice } from "../../runtime/deviceProfile.js";
import { isTouchPrimary } from "../../runtime/mobileUi.js";

// How long after a turn lands, or an order is given, the fighting ahead begins.
export const FORCES_PRETHINK_DELAY_MS = 2500;
// Where no skip has been made on this device yet: a month.
export const FORCES_PRETHINK_DAYS = 30;

const workerForesee = (asked) => prethinkForces(asked);
let foresee = workerForesee;
let timer = null;
let running = null;

// How the period is fought ahead: ({ days, signal }) => Promise. None given puts back the worker's forecast.
export const setForcesForesee = (given) => {
  foresee = typeof given === "function" ? given : workerForesee;
};

// Whether this screen fights ahead at all.
export const mayPrethinkForces = () => typeof window !== "undefined"
  && typeof Worker !== "undefined"
  && forcesAllowed()
  && !isTouchPrimary()
  && !isConstrainedDevice()
  && globalThis.document?.visibilityState !== "hidden";

// Calls off what is waiting to begin and what is under way.
export const stopForcesPrethink = () => {
  if (timer) clearTimeout(timer);
  timer = null;
  running?.abort();
  running = null;
};

// Fights the next period ahead, a little from now (anything waiting or under way is called off first): as long as
// `days`, the length of the last skip made here.
export const scheduleForcesPrethink = ({ delay = FORCES_PRETHINK_DELAY_MS, days = FORCES_PRETHINK_DAYS } = {}) => {
  stopForcesPrethink();
  if (!mayPrethinkForces()) return;
  const length = Number(days) > 0 ? Number(days) : FORCES_PRETHINK_DAYS;
  timer = setTimeout(async () => {
    timer = null;
    if (!mayPrethinkForces()) return;
    const controller = new AbortController();
    running = controller;
    try {
      await foresee({ days: length, signal: controller.signal });
    } catch (error) {
      if (error?.name !== "AbortError") console.warn("[forces] the next period could not be fought ahead of time; the skip will fight it.", error);
    } finally {
      if (running === controller) running = null;
    }
  }, Math.max(0, Number(delay) || 0));
};
