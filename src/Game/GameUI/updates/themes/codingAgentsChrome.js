/*! Open Historia — Coding agents: the way between its banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The update that lets a coding agent answer as a provider is drawn as a
// patch bay beside a terminal: a graphite ground, the game's own cyan as the
// live line, a warm amber for a jack waiting, and a monospaced hand. Keys cut
// square like a terminal's, the page markers as small cursor blocks.

export const CA_GROUND = "#101315";
export const CA_PANEL = "#171b1e";
export const CA_SIGNAL = "#2bc1f3";
export const CA_AMBER = "#f2b84b";
export const CA_GREEN = "#7bd88f";
export const CA_INK = "#eef2f4";
export const CA_SOFT = "rgba(238,242,244,0.72)";
export const CA_FAINT = "rgba(238,242,244,0.2)";
export const CA_LINE = "rgba(43,193,243,0.3)";
export const CA_FACE = "\"Segoe UI\", \"Helvetica Neue\", Arial, system-ui, sans-serif";
export const CA_MONO = "\"Cascadia Mono\", \"SFMono-Regular\", Consolas, \"Liberation Mono\", monospace";

export const CODING_AGENTS_CHROME = Object.freeze({
  button: {
    background: CA_SIGNAL,
    border: `1px solid ${CA_SIGNAL}`,
    borderRadius: "2px",
    color: "#041217",
    fontFamily: CA_MONO,
    fontWeight: 800,
    letterSpacing: "0.04em",
  },
  arrow: {
    background: "rgba(43,193,243,0.06)",
    border: `1px solid ${CA_LINE}`,
    borderRadius: "2px",
    color: CA_SIGNAL,
    fontFamily: CA_MONO,
  },
  dot: { on: CA_SIGNAL, off: "rgba(238,242,244,0.2)", radius: "1px" },
  skip: { color: CA_SOFT, fontFamily: CA_MONO, letterSpacing: "0.04em" },
});
