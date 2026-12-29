/*! Open Historia — Continuous time. AGPL-3.0-or-later (see LICENSE). */

export const BRASS = "#efc57b";
export const DIAL = "#0a2226";

export const CONTINUOUS_TIME_CHROME = Object.freeze({
  button: {
    background: BRASS,
    border: "1px solid #ffe4ad",
    boxShadow: "inset 0 0 0 3px #efc57b, inset 0 0 0 4px #ad8248",
    color: DIAL,
    borderRadius: "6px",
    letterSpacing: "0.035em",
  },
  arrow: { background: DIAL, color: BRASS, border: "1px solid #ac8b55", borderRadius: "50%" },
  dot: { on: BRASS, off: "#48615b", radius: "99px" },
  skip: { color: "#b1d5ca", letterSpacing: "0.04em" },
});
