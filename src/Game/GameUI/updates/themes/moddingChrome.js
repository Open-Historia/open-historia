/*! Open Historia — the modding update: the way between its banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// As the modding banners are dressed (Modding.jsx): a workbench at night, a
// program written on its left in text and built on its right in blocks, the
// two halves the same program; brass fittings, the game's own blue where the
// two views meet, and the plates stamped in a workshop's monospace.

export const BENCH_INK = "#0b0e11";
export const BENCH_GROUND = "#111518";
export const BENCH_PANEL = "#181e23";
export const BENCH_LINE = "#2e3a43";
export const BENCH_BRASS = "#c9893a";
export const BENCH_BRASS_SOFT = "rgba(201,137,58,0.2)";
export const BENCH_LIT = "#2bc1f3";
export const BENCH_PAPER = "#ece7dc";
export const BENCH_SOFT = "rgba(236,231,220,0.74)";
export const BENCH_FACE = "\"Segoe UI\", \"Trebuchet MS\", sans-serif";
export const BENCH_CODE = "ui-monospace, \"Cascadia Code\", Consolas, monospace";
// The program's own colours, as the text view colours it.
export const CODE_KEYWORD = "#2bc1f3";
export const CODE_STRING = "#e5c07b";
export const CODE_NUMBER = "#9fd88a";
export const CODE_TRIGGER = "#f2a65a";
export const CODE_COMMENT = "#8b8f98";
// The blocks' families, as the block editor has them.
export const BLOCK_HAT = "#c9922f";
export const BLOCK_CONTROL = "#a98a2a";
export const BLOCK_WORLD = "#1f9fcf";
export const BLOCK_MESSAGE = "#5e7f9e";
export const BLOCK_WAR = "#b9544a";

export const MODDING_CHROME = Object.freeze({
  button: {
    background: BENCH_BRASS,
    border: `1px solid ${BENCH_BRASS}`,
    borderRadius: "6px",
    color: BENCH_INK,
    fontFamily: BENCH_CODE,
    fontWeight: 800,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
  },
  arrow: {
    background: "rgba(201,137,58,0.08)",
    border: `1px solid ${BENCH_BRASS}`,
    borderRadius: "6px",
    color: BENCH_BRASS,
  },
  dot: { on: BENCH_LIT, off: "rgba(201,137,58,0.35)", radius: "1px" },
  skip: { color: BENCH_SOFT, fontFamily: BENCH_CODE, letterSpacing: "0.05em", textTransform: "uppercase" },
});
