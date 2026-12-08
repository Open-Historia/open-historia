/*! Open Historia — The new war engine: the way between its banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The update that puts every army on the world map is drawn as a command map:
// the game's own grey as the table, a faint survey grid, the accent as one's
// own troops and the ground they hold, a dull red for the enemy. Keys cut
// square like a map case's tabs, the page markers as small formation counters.

export const CM_GROUND = "#16181b";
export const CM_TABLE = "#1d2024";
export const CM_SEA = "#14191e";
export const CM_OWN = "#2bc1f3";
export const CM_FOE = "#c9564d";
export const CM_INK = "#eceef0";
export const CM_SOFT = "rgba(236,238,240,0.72)";
export const CM_FAINT = "rgba(236,238,240,0.16)";
export const CM_GRID = "rgba(236,238,240,0.055)";
export const CM_LINE = "rgba(43,193,243,0.32)";
export const CM_HELD = "rgba(43,193,243,0.2)";
export const CM_FACE = "\"Bahnschrift\", \"DIN Alternate\", \"Segoe UI\", \"Helvetica Neue\", Arial, system-ui, sans-serif";

export const COMMAND_MAP_CHROME = Object.freeze({
  button: {
    background: CM_OWN,
    border: `1px solid ${CM_OWN}`,
    borderRadius: "2px",
    color: "#051319",
    fontFamily: CM_FACE,
    fontWeight: 800,
    letterSpacing: "0.08em",
    textTransform: "uppercase",
  },
  arrow: {
    background: "rgba(43,193,243,0.07)",
    border: `1px solid ${CM_LINE}`,
    borderRadius: "2px",
    color: CM_OWN,
    fontFamily: CM_FACE,
  },
  dot: { on: CM_OWN, off: "rgba(236,238,240,0.22)", radius: "1px" },
  skip: { color: CM_SOFT, fontFamily: CM_FACE, letterSpacing: "0.08em", textTransform: "uppercase" },
});
