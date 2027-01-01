/*! Open Historia — the same public positions in diplomacy and Country. AGPL-3.0-or-later. */
import { sanctionsOf, sectors } from "../../runtime/modernDayTrade.js";
import { currentResponses, publicRecord } from "../../runtime/warMeasures.js";

const key = value => String(value ?? "").trim().toLowerCase();
const field = value => JSON.stringify(String(value ?? "").slice(0, 100));

// Report counts only. No private obligations, parties to private contracts,
// or estimates of stock levels belong in a general wartime briefing.
export function responseSummary(world, war) {
  const vote = currentResponses(world).find(r => r.warId === war.id);
  if (!vote?.decisions.length) return "";
  const concern = vote.decisions.filter(r => r.sector === "none").length;
  return "Public reaction to the attack by " + field(vote.target) + " on " + field(vote.opponent) + ". " +
    (vote.decisions.length - concern) + " governments imposed war sanctions, " + concern + " called for restraint without sanctions.";
}

function explanation(row) {
  if (!Number.isFinite(row.percent) || row.percent <= 0) return "";
  if (row.reason === "investment") return "Joint investments equal " + row.percent + "% of its GDP.";
  if (row.reason === "buyer") return "Sales to this buyer equal " + row.percent + "% of its GDP.";
  if (row.reason !== "supply" || !Object.hasOwn(sectors, row.key)) return "";
  return "This supplier covers about " + row.percent + "% of its domestic demand for " + sectors[row.key].toLowerCase() + ".";
}

// Restrict explanations to the two governments concerned. Nothing in
// this block can sign a peace, change a restriction or carry out a pledge.
export function tradeBrief(world, names, { bilateral = false } = {}) {
  const participants = new Set(names.map(key).filter(Boolean));
  if (participants.size < 2 || !world?.modernDayTrade) return "";
  const lines = [];
  const controls = sanctionsOf(world).filter(s => publicRecord(s) &&
    participants.has(key(s.from)) && participants.has(key(s.target)));
  for (const control of controls.slice(0, 8)) {
    const sector = control.sector === "all" ? "all resources" : sectors[control.sector].toLowerCase();
    lines.push(field(control.from) + " restricts trade with " + field(control.target) + " in " + sector + "." +
      (control.automatic ? " This measure is linked to the war against " + field(control.opponent) + "." : ""));
  }
  for (const view of currentResponses(world)) {
    if (!participants.has(key(view.target))) continue;
    for (const row of view.decisions) {
      if (lines.length >= 8) break;
      if (row.sector !== "none" || !participants.has(key(row.from)) ||
          controls.some(r => r.from === row.from && r.target === view.target)) continue;
      const note = bilateral && participants.size === 2 ? explanation(row) : "";
      lines.push(field(row.from) + " urged " + field(view.target) + " to stop fighting " + field(view.opponent) +
        " and chose to keep trade open." + (note ? " " + note : ""));
    }
  }
  if (!lines.length) return "";
  return ["[Current trade decisions]", ...lines,
    "A call for restraint does not mean support for the war, a ceasefire or a peace offer. Discuss changes as proposals until they take effect."].join("\n");
}
