/*! Open Historia — the achievements update: the way between its banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// As the achievements banners are dressed (Achievements.jsx): a trophy room
// at night, its medals gold, what is unlocked lit in the game's own blue, and
// the plates engraved in small capitals.

export const TROPHY_INK = "#0d1114";
export const TROPHY_GROUND = "#12171b";
export const TROPHY_SHELF = "#1d252b";
export const TROPHY_LINE = "#3a4650";
export const TROPHY_GOLD = "#e3b04b";
export const TROPHY_GOLD_SOFT = "rgba(227,176,75,0.22)";
export const TROPHY_LIT = "#2bc1f3";
export const TROPHY_CREAM = "#f1ece0";
export const TROPHY_SOFT = "rgba(241,236,224,0.74)";
export const TROPHY_FACE = "\"Trebuchet MS\", \"Segoe UI\", sans-serif";
// The block colours of the scenario page, as the Workshop's editor has them.
export const BLOCK_EVENT = "#d9a52b";
export const BLOCK_CONTROL = "#2bc1f3";
export const BLOCK_WORLD = "#3fb27f";
export const BLOCK_ACTION = "#e0673d";

export const ACHIEVEMENTS_CHROME = Object.freeze({
  button: {
    background: TROPHY_GOLD,
    border: `1px solid ${TROPHY_GOLD}`,
    borderRadius: "8px",
    color: TROPHY_INK,
    fontFamily: TROPHY_FACE,
    fontWeight: 800,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
  },
  arrow: {
    background: "rgba(227,176,75,0.08)",
    border: `1px solid ${TROPHY_GOLD}`,
    borderRadius: "8px",
    color: TROPHY_GOLD,
  },
  dot: { on: TROPHY_LIT, off: "rgba(227,176,75,0.32)", radius: "2px" },
  skip: { color: TROPHY_SOFT, fontFamily: TROPHY_FACE, letterSpacing: "0.06em", textTransform: "uppercase" },
});
