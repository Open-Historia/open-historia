/*! Open Historia — what the achievements say on the page © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The window events the achievements raise, in a module of their own so a
// screen can listen without loading the engine. Pure.

// An achievement was unlocked, or a scenario's program showed a message:
// detail { key, id?, title?, description?, icon?, message?, scenario }.
export const ACHIEVEMENT_UNLOCKED_EVENT = "oh:achievement-unlocked";
// The open game was marked as no longer earning achievements: detail is the mark.
export const ACHIEVEMENTS_VOID_EVENT = "oh:achievements-void";
// Asks the game's screen to open the Achievements panel.
export const OPEN_ACHIEVEMENTS_EVENT = "oh:open-achievements";
// The open game was marked as no longer earning the game's OWN achievements (a
// mod that changes the world): detail is the mark, with the mod's name.
export const ACHIEVEMENTS_GLOBAL_VOID_EVENT = "oh:achievements-global-void";
// A hand change of the open game's world is about to be written: its
// achievements stop at once, before the write reaches the store (cheatMark.js
// suspendAchievements); the mark follows the write. detail { by }.
export const ACHIEVEMENTS_SUSPEND_EVENT = "oh:achievements-suspend";
