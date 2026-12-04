/*! Open Historia — which of the Community tab's views is open © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */

// The Community tab browses three things (the owner, 2026-12-03): scenarios,
// flags and mods. Which one is open is remembered on this device, and another
// screen can open the tab on one of them (the Modding tab's "Find mods"). A
// convenience only: when the browser keeps nothing, the tab opens on Scenarios.

import { useSyncExternalStore } from "react";

export const COMMUNITY_VIEWS = Object.freeze(["scenarios", "flags", "mods"]);
const KEY = "oh:community-view";

const readSaved = () => {
  try {
    const saved = globalThis.localStorage?.getItem(KEY);
    return COMMUNITY_VIEWS.includes(saved) ? saved : "scenarios";
  } catch {
    return "scenarios";
  }
};

let view = null;
const listeners = new Set();

export const communityView = () => {
  view ??= readSaved();
  return view;
};

export const setCommunityView = (next) => {
  if (!COMMUNITY_VIEWS.includes(next) || next === communityView()) return;
  view = next;
  try {
    globalThis.localStorage?.setItem(KEY, next);
  } catch {
    // Kept for this session only.
  }
  for (const listener of [...listeners]) listener();
};

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useCommunityView = () => useSyncExternalStore(subscribe, communityView, () => "scenarios");
