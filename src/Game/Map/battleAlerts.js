/*! Open Historia — field alerts. AGPL-3.0-or-later (see LICENSE). */
export const concerns = {
  stalled: { symbol: "!", color: "#ff766a", label: "Stalled" },
  dry: { symbol: "↓", color: "#ffb953", label: "Low supply" },
  tired: { symbol: "Ⅱ", color: "#ffce7b", label: "Exhausted" },
  fighting: { symbol: "×", color: "#ffe799", label: "In combat" },
};
export const concernOf = unit => {
  if (unit.stalled && unit.stalled === unit.order) return "stalled";
  if (unit.dry > 0 || unit.state === "cut-off") return "dry";
  if (unit.tired >= 0.8) return "tired";
  if (unit.state === "fighting") return "fighting";
  return "";
};
