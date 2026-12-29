/*! Open Historia — what the land war's worker answers what it is sent © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The worker's side of forcesApply.js, apart from the worker itself (forcesTurnWorker.js) so that it is tried in
// plain node: what each message is answered with. Everything in a message is data, as it is sent between threads.
//
//   { kind: "map", key, regions, options }      the map, built here once (runtime/forces/atlas.js); two kept
//   { kind: "forecast" | "apply" | "rehearse", id, key, args }
//                                               a turn's war on the map of that key (forcesTurnCore.js), answered
//                                               { kind: "day", id, day, days } each morning and then
//                                               { kind: "done", id, value } or { kind: "failed", id, error, aborted, map }
//                                               (`map`: the map was not here: send it, and the war again)
//   { kind: "abort", id }                       the war stops at the end of its day: every run of it (a war fought in
//                                               theatres here, on this thread, has several, sharing its pause)
//   { kind: "theatre", id, what, key, args, job, token, from }
//                                               one theatre of a turn's war (runtime/forces/theatres.js) on a core of
//                                               its own (forcesTurnCore.js theatreTurn), answered { kind: "day", id,
//                                               record } each day and then { kind: "done", id, value: its part } or
//                                               { kind: "failed", ... }
//   { kind: "forget" }                          the last forecast's theatres' checkpoints let go
//
// `ports`: { state, buildAtlas, post(reply), theatres }: `theatres(atlas, args)`, where a turn's war fought in theatres
// may be fought on cores of their own, the pool of them for that map (runtime/forces/theatrePool.js), or null.

import { readyForcesCore } from "../../runtime/forces/core/forcesCoreReady.js";
import { applyTurn, clockTurn, forecastTurn, rehearseTurn, releaseClockRun, theatreTurn } from "./forcesTurnCore.js";

const ATLASES_KEPT = 2;

const DOINGS = { forecast: forecastTurn, apply: applyTurn, rehearse: rehearseTurn };

export const answerTurn = async (message, { state, buildAtlas, post, theatres = null }) => {
  if (message?.kind === "releaseClock") {
    releaseClockRun(state);
    return;
  }
  if (message?.kind === "map") {
    try {
      const atlas = buildAtlas(message.regions, message.options ?? {});
      atlas.madeFrom = { key: message.key, regions: message.regions, options: message.options ?? {} };
      state.atlases.set(message.key, atlas);
      while (state.atlases.size > ATLASES_KEPT) state.atlases.delete(state.atlases.keys().next().value);
    } catch (error) {
      console.warn("[forces] the map could not be built for the land war's worker.", error);
    }
    return;
  }
  if (message?.kind === "abort") {
    // (Only of a run going on: one that ended before its abort came leaves nothing behind.)
    if (!state.running || state.running.has(message.id)) state.aborted.add(message.id);
    return;
  }
  if (message?.kind === "forget") {
    state.theatreKept = null;
    return;
  }
  const doing = message?.kind === "theatre" ? null : DOINGS[message?.kind];
  if (!doing && message?.kind !== "theatre" && message?.kind !== "clock") return;
  const { id } = message;
  const atlas = state.atlases.get(message.key);
  if (!atlas) {
    post({ kind: "failed", id, map: true, error: "the map is not here" });
    return;
  }
  // Between days: an abort heard, and the thread's messages let in. The abort stands until the war ends, not until the
  // first to hear it: a war fought in theatres on this thread has a run for each, all sharing this pause, and each must
  // hear it (heard once and let go, the others fought on to their last day after the war was called off).
  const pause = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (state.aborted.has(id)) throw Object.assign(new Error("The land war's run was called off."), { aborted: true });
  };
  (state.running ??= new Set()).add(id);
  try {
    // (The ground is fought in the engine's core, WebAssembly: loaded once, before the first war. forcesCoreReady.js)
    await readyForcesCore();
    if (message.kind === "clock") {
      await pause();
      const value = await clockTurn({ ...message.args, atlas }, state);
      post({ kind: "done", id, value });
      return;
    }
    if (!doing) {
      const part = await theatreTurn(message.what, { ...message.args, atlas }, message.job, { onDay: (record) => post({ kind: "day", id, record }), pause, from: message.from ?? null, token: message.token, state });
      post({ kind: "done", id, value: part });
      return;
    }
    const pool = typeof theatres === "function" ? theatres(atlas, message.args ?? {}) : null;
    const value = await doing({ ...message.args, atlas, pause, onDay: (day, days) => post({ kind: "day", id, day, days }), pool, data: pool ? message.args : null, key: message.key });
    // (A turn's result is data, and sent as it is: forcesTurn.js finishTurn.)
    post({ kind: "done", id, value });
  } catch (error) {
    post({ kind: "failed", id, aborted: error?.aborted === true, error: String(error?.stack ?? error?.message ?? error) });
  } finally {
    state.running.delete(id);
    state.aborted.delete(id);
  }
};
