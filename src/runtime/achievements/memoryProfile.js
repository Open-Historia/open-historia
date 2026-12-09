/*! Open Historia — a profile held in memory © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The engine's `profile` (engine.js) over a profile object
// (server/achievementProfile.js) that something else keeps: the page's store
// (profileStore.js), the Workshop's scratch one, the tests'. A game reads what
// the OTHER games added to a counter or variable kept across games, and writes
// its own share whole (engine.js keeps it in the game's state).
// Pure, and loads in plain Node.

import { gameShareFolded, normalizeAchievementProfile, profileProgress, profileVariable, withGameShare } from "../../../server/achievementProfile.js";

// `get()` the profile now; `change(fn)` replaces it with fn(profile).
export const gameShareAccess = ({ get, change }) => ({
  progressElsewhere: (key, owner) => profileProgress(get(), key, { except: owner }),
  varElsewhere: (key, name, owner, { initial = 0 } = {}) => profileVariable(get(), key, name, { except: owner, initial }),
  publishShares: (owner, shares) => change((profile) => withGameShare(profile, owner, shares)),
  // Whether the profile folded this game's share into its own count (it is already counted).
  sharesFolded: (owner) => gameShareFolded(get(), owner),
});

// A whole profile in memory (the Workshop's Test, the tests). `unlocked`: keys
// already unlocked; `profile`: a stored profile to start from.
export const createMemoryProfile = ({ unlocked = [], profile = {} } = {}) => {
  let current = normalizeAchievementProfile(profile);
  const done = new Set(unlocked);
  return {
    done,
    isUnlocked: (key) => done.has(key),
    unlock: (key) => done.add(key),
    unlockedCount: () => done.size,
    ...gameShareAccess({ get: () => current, change: (fn) => { current = fn(current); } }),
    // What the screens show: every game's share together.
    getProgress: (key) => profileProgress(current, key),
    getVar: (key, name) => profileVariable(current, key, name),
    stored: () => current,
  };
};
