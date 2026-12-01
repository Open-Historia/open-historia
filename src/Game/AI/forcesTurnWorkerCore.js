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
//   { kind: "abort", id }                       the war stops at the end of its day
//
// `ports`: { state, buildAtlas, poolFor(atlas), post(reply) }.

import { applyTurn, forecastTurn, rehearseTurn } from "./forcesTurnCore.js";

const ATLASES_KEPT = 2;

const DOINGS = { forecast: forecastTurn, apply: applyTurn, rehearse: rehearseTurn };

// What can be sent back: the run's result less its ways of asking (a function goes nowhere).
const sendable = (value) => {
  if (!value || typeof value !== "object") return value;
  const strip = (result) => {
    if (result && typeof result === "object" && typeof result.dateOf === "function") {
      const { dateOf: _dateOf, ...rest } = result;
      return rest;
    }
    return result;
  };
  return { ...value, ...(value.result ? { result: strip(value.result) } : {}) };
};

export const answerTurn = async (message, { state, buildAtlas, poolFor = () => null, post }) => {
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
    state.aborted.add(message.id);
    return;
  }
  const doing = DOINGS[message?.kind];
  if (!doing) return;
  const { id } = message;
  const atlas = state.atlases.get(message.key);
  if (!atlas) {
    post({ kind: "failed", id, map: true, error: "the map is not here" });
    return;
  }
  // Between days: an abort heard, and the thread's messages let in.
  const pause = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (state.aborted.has(id)) {
      state.aborted.delete(id);
      throw Object.assign(new Error("The land war's run was called off."), { aborted: true });
    }
  };
  try {
    const value = await doing({ ...message.args, atlas, pause, pool: poolFor(atlas), onDay: (day, days) => post({ kind: "day", id, day, days }) });
    post({ kind: "done", id, value: sendable(value) });
  } catch (error) {
    post({ kind: "failed", id, aborted: error?.aborted === true, error: String(error?.stack ?? error?.message ?? error) });
  }
};
