/*! Open Historia — the accounts update: the way between its banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// As the accounts banners are dressed (Accounts.jsx): graphite greys, one
// signal in the game's own blue for what is sealed, synced and yours, and the
// mono lettering of a recovery code. Markers are squared like the code's
// blocks, so the way between pages reads as part of the same card.

export const ACCT_INK = "#0b0e11";
export const ACCT_GROUND = "#13171b";
export const ACCT_PANEL = "#1a1f25";
export const ACCT_RAISED = "#232a31";
export const ACCT_LINE = "#38424b";
export const ACCT_FAINT = "rgba(232,238,242,0.09)";
export const ACCT_SIGNAL = "#2bc1f3";
export const ACCT_SIGNAL_SOFT = "rgba(43,193,243,0.14)";
export const ACCT_PAPER = "#e8eef2";
export const ACCT_SOFT = "rgba(232,238,242,0.74)";
export const ACCT_DIM = "rgba(232,238,242,0.4)";
export const ACCT_FACE = "\"Segoe UI\", \"Helvetica Neue\", Arial, sans-serif";
export const ACCT_MONO = "\"Cascadia Mono\", Consolas, \"SFMono-Regular\", Menlo, monospace";

export const ACCOUNTS_CHROME = Object.freeze({
  button: {
    background: ACCT_SIGNAL,
    border: `1px solid ${ACCT_SIGNAL}`,
    borderRadius: "6px",
    color: ACCT_INK,
    fontFamily: ACCT_MONO,
    fontWeight: 800,
    letterSpacing: "0.1em",
    textTransform: "uppercase",
  },
  arrow: {
    background: "rgba(43,193,243,0.07)",
    border: `1px solid ${ACCT_SIGNAL}`,
    borderRadius: "6px",
    color: ACCT_SIGNAL,
    fontFamily: ACCT_MONO,
  },
  dot: { on: ACCT_SIGNAL, off: "rgba(232,238,242,0.22)", radius: "2px" },
  skip: { color: ACCT_SOFT, fontFamily: ACCT_MONO, letterSpacing: "0.08em", textTransform: "uppercase" },
});
