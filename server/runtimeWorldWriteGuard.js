/*! Open Historia - optional expected-game fence for native World writes. AGPL-3.0-or-later. */
// Shared by Desktop and the Web/Android store. An omitted fence preserves the
// existing runtime writer contract; malformed or mismatched fences fail closed.
// This is target identity, not authentication or permission to edit World.
export const assertExpectedRuntimeWorldGame = (assetKey, expectedGameId, activeGameId) => {
  if (expectedGameId === undefined) return;
  if (assetKey !== "world" || typeof expectedGameId !== "string"
    || !expectedGameId || expectedGameId !== expectedGameId.trim()) {
    throw new Error("Invalid expected game identity for a World write.");
  }
  if (activeGameId !== expectedGameId) {
    throw new Error(`World write belongs to game "${expectedGameId}", but "${activeGameId || "(none)"}" is active.`);
  }
};
