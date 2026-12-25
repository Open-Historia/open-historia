/*! Open Historia — this device's achievements, in the page © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The player's achievements (server/achievementProfile.js) as the page holds
// them: read once from /api/achievements (the desktop server's data folder; in
// the browser and the Android app, IndexedDB), changed in memory as the engine
// unlocks and counts, and written back a moment later. The store merges every
// write, so nothing unlocked is lost to a write from another tab.
//
// The screens read it with useAchievementProfile; the engine through
// profileAccess (engine.js `profile`).

import { useSyncExternalStore } from "react";
import { mergeAchievementProfiles, normalizeAchievementProfile } from "../../../server/achievementProfile.js";
import { gameShareAccess } from "./memoryProfile.js";
import { registerUpdateGuard } from "../emergencyUpdate.js";

const API = "/api/achievements";
const WRITE_DELAY_MS = 800;

let profile = normalizeAchievementProfile({});
let loaded = false;
let loading = null;
let writeTimer = null;
let dirty = null;
const listeners = new Set();

const notify = () => {
  for (const listener of [...listeners]) listener();
};

export const getAchievementProfile = () => profile;
export const achievementProfileLoaded = () => loaded;

export const subscribeAchievementProfile = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useAchievementProfile = () => useSyncExternalStore(subscribeAchievementProfile, getAchievementProfile, getAchievementProfile);

// Reads the profile (once; again with `force`). Never rejects: a profile that
// cannot be read is an empty one until it can, and nothing is written over it
// meanwhile (writes are merged by the store anyway).
export const loadAchievementProfile = async ({ force = false } = {}) => {
  if (loaded && !force) return profile;
  if (loading) return loading;
  loading = (async () => {
    try {
      const response = await fetch(API, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const stored = await response.json();
      // What this page changed before the read came back stays.
      profile = dirty ? mergeAchievementProfiles(stored, dirty) : normalizeAchievementProfile(stored);
      loaded = true;
      notify();
    } catch (error) {
      console.warn("[achievements] the profile could not be read:", error?.message || error);
    } finally {
      loading = null;
    }
    return profile;
  })();
  return loading;
};

const flush = async () => {
  writeTimer = null;
  if (!dirty) return;
  const body = dirty;
  dirty = null;
  try {
    const response = await fetch(API, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    profile = mergeAchievementProfiles(profile, await response.json());
    notify();
  } catch (error) {
    // Kept to try again with the next change.
    dirty = dirty ? mergeAchievementProfiles(body, dirty) : body;
    console.warn("[achievements] the profile could not be saved:", error?.message || error);
  }
};

const scheduleWrite = () => {
  dirty = profile;
  notify();
  if (writeTimer) return;
  writeTimer = setTimeout(() => void flush(), WRITE_DELAY_MS);
};

// Writes what is waiting now (the page is closing, a test).
export const flushAchievementProfile = async () => {
  if (writeTimer) clearTimeout(writeTimer);
  await flush();
};

// Written before an emergency update takes the game away (runtime/emergencyUpdate.js).
registerUpdateGuard({ save: () => flushAchievementProfile() });

const update = (change) => {
  profile = normalizeAchievementProfile(change(structuredCloneSafe(profile)));
  scheduleWrite();
};

const structuredCloneSafe = (value) => JSON.parse(JSON.stringify(value));

// What the engine reads and writes (engine.js `profile`). `meta`: what an
// unlock records beside its time ({ game, gameName, scenario, date }).
export const profileAccess = (meta = () => ({})) => ({
  isUnlocked: (key) => Boolean(profile.unlocked[key]),
  unlock: (key) => update((next) => {
    if (!next.unlocked[key]) next.unlocked[key] = { at: new Date().toISOString(), ...meta() };
    return next;
  }),
  // What the other games added to a counter or variable kept across games,
  // and this game's own share, written whole (engine.js, memoryProfile.js).
  ...gameShareAccess({ get: () => profile, change: update }),
  unlockedCount: () => Object.keys(profile.unlocked).filter((key) => key.startsWith("global:")).length,
});

// A scenario's achievements as last seen in one of its games, for the main menu.
export const rememberScenarioAchievements = (scenarioKey, name, list) => {
  if (!scenarioKey) return;
  const rows = (Array.isArray(list) ? list : []).map((def) => ({
    id: def.id,
    title: def.title,
    description: def.description,
    icon: def.icon,
    hidden: def.hidden === true,
    ...(def.after ? { after: def.after } : {}),
    ...(def.progress?.target ? { target: def.progress.target } : {}),
  }));
  const current = profile.scenarios[scenarioKey];
  if (current && current.name === name && JSON.stringify(current.list) === JSON.stringify(rows)) return;
  if (!rows.length && !current) return;
  update((next) => {
    next.scenarios[scenarioKey] = { name, updatedAt: new Date().toISOString(), list: rows };
    return next;
  });
};

export const __resetAchievementProfileForTests = (value = {}) => {
  profile = normalizeAchievementProfile(value);
  loaded = true;
  dirty = null;
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
};
