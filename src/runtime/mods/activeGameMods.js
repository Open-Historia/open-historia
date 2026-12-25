/*! Open Historia — the mods the open game runs © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The mods of the game being played, as installed and read strictly (language/
// mods.js): set by the program runtime when the game opens (language/
// programRuntime.js), read by the prompts (their AI rules: Game/AI/
// programHappenings.js), the country panel (their figures) and the game's
// screen (their panels). Empty when no game is open, or the game has none.
// A leaf: nothing here pulls the engine in.

import { useSyncExternalStore } from "react";

let mods = Object.freeze([]);
const listeners = new Set();

export const getActiveGameMods = () => mods;
export const setActiveGameMods = (next) => {
  mods = Object.freeze(Array.isArray(next) ? [...next] : []);
  for (const listener of [...listeners]) listener();
};
export const subscribeActiveGameMods = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useActiveGameMods = () => useSyncExternalStore(subscribeActiveGameMods, getActiveGameMods, getActiveGameMods);
