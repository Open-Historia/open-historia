/*! Open Historia — field alerts. AGPL-3.0-or-later (see LICENSE). */
export const concerns = {
  stalled: { symbol: "!", color: "#ff766a", label: "Stalled", advice: "Clear their orders and try a shorter route or a different crossing." },
  contact: { symbol: "◆", color: "#ffa97b", label: "Held at the line", advice: "The enemy is blocking the advance. Reinforce this sector or try a different approach." },
  dry: { symbol: "↓", color: "#ffb953", label: "Low supply", advice: "Check supply on the map and pull back to supplied ground." },
  tired: { symbol: "Ⅱ", color: "#ffce7b", label: "Exhausted", advice: "Stop the advance and let these divisions rest." },
  fighting: { symbol: "×", color: "#ffe799", label: "In combat", advice: "Send reinforcements or fall back." },
};
export const concernOf = unit => {
  if (unit.dry > 0 || unit.state === "cut-off") return "dry";
  if (unit.tired >= 0.8) return "tired";
  if (unit.state === "fighting") return "fighting";
  // Older saves recorded any contact as a stall, even while moving.
  if (unit.state && unit.state !== "ready") return "";
  if (unit.heldByEnemy && unit.heldByEnemy === unit.order) return "contact";
  if (unit.stalled && unit.stalled === unit.order) return "stalled";
  return "";
};
