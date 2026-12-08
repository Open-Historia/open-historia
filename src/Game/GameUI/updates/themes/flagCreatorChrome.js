/*! Open Historia — Flag Creator: the way between its banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// As the Flag Creator banner is dressed (FlagCreator.jsx): a heraldic drafting
// table at night, slate under a lamp, the gold of the emblem being drawn and
// the parchment of the pattern book.

export const STUDIO_SLATE = "#16181b";
export const STUDIO_TABLE = "#1e2125";
export const STUDIO_INK = "#0b0c0e";
export const STUDIO_GOLD = "#e3b23c";
export const STUDIO_PARCHMENT = "#efe6d1";
export const STUDIO_PARCHMENT_SOFT = "rgba(239,230,209,0.74)";
export const STUDIO_RULE = "rgba(239,230,209,0.14)";
export const STUDIO_CRIMSON = "#b3262e";
export const STUDIO_GREEN = "#1f6b45";
export const STUDIO_NAVY = "#1d3a6e";
// The creator's own selection colour, as the picture shows it.
export const STUDIO_HANDLE = "#2bc1f3";
export const STUDIO_FACE = "Cinzel, \"EB Garamond\", Georgia, serif";

export const FLAG_CREATOR_CHROME = Object.freeze({
  button: {
    background: STUDIO_GOLD,
    border: `1px solid ${STUDIO_GOLD}`,
    borderRadius: "3px",
    color: STUDIO_INK,
    fontFamily: STUDIO_FACE,
    fontWeight: 700,
    letterSpacing: "0.1em",
    textTransform: "uppercase",
  },
  arrow: {
    background: "rgba(227,178,60,0.08)",
    border: `1px solid ${STUDIO_GOLD}`,
    borderRadius: "3px",
    color: STUDIO_GOLD,
  },
  dot: { on: STUDIO_GOLD, off: "rgba(239,230,209,0.24)", radius: "1px" },
  skip: { color: STUDIO_PARCHMENT_SOFT, fontFamily: STUDIO_FACE, letterSpacing: "0.08em" },
});
