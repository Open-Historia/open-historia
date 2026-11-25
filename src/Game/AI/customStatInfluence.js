/*! Scenario-defined qualitative influences; read-only simulation context. */
import { flattenStatSheetRows, readCustomStatNumber, readCompositionValue } from "../../runtime/statIndexDefinitions.js";
import { buildPolityIdentityIndex, resolvePolityIdentity } from "../../runtime/polityIdentity.js";

const MAX_VALUE_CHARS = 6000;
const MAX_ACTORS = 24; // Existing attention selection normally supplies eight.

const recordedValue = (row, values) => {
  if (!values || !Object.hasOwn(values, row.key)) return null;
  const raw = values[row.key];
  if (row.kind === "composition") {
    const reading = readCompositionValue(raw, row.composition);
    if (!reading) return null;
    const labels = new Map((row.composition.categories || []).map(c => [c.key,c.label]));
    return { sharesPercent: Object.entries(reading.shares).map(([key,bps])=>[labels.get(key)||key,bps/100]) };
  }
  const n = readCustomStatNumber(raw);
  if (n === null || (Number.isFinite(row.minimum) && n < row.minimum)
    || (Number.isFinite(row.maximum) && n > row.maximum)) return null;
  return n;
};

// Only the scenario's opted-in independent readings. Existing descriptions
// still govern measurement. No new effect operation, formula, or AI request.
// Read the opening snapshot, not a projected or guessed mid-segment value.
export const buildCustomStatInfluenceContext = ({ definition, world, actors = [], date = "" } = {}) => {
  if (!definition?.custom) return "";
  const rows = flattenStatSheetRows(definition).filter(row => !row.nativeMetric && row.simulationInfluence);
  if (!rows.length) return "";
  const identityIndex = buildPolityIdentityIndex(world || {});
  const keys = new Set();
  for (const actor of actors) {
    if (keys.size >= MAX_ACTORS) break;
    const identity = resolvePolityIdentity(actor, world || {}, { identityIndex, allowUnknown:true });
    if (identity?.resolved && !String(identity.status).startsWith("ambiguous")) keys.add(identity.resolved);
  }
  const readings = [];
  let omitted = 0;
  // A per-actor share avoids a large composition monopolizing the budget.
  const perActor = Math.floor(MAX_VALUE_CHARS / Math.max(1,keys.size));
  for (const key of keys) {
    const source = Object.hasOwn(world?.countryStats || {},key) ? world.countryStats[key]?.customStats : null;
    const prefix = JSON.stringify(key) + ": ";
    const cells = [];
    let length = prefix.length;
    for (const row of rows) {
      const value = recordedValue(row,source);
      if (value === null) continue;
      const cell = row.key + "=" + JSON.stringify(value);
      if (length+cell.length+2 > perActor) { omitted++; continue; }
      cells.push(cell); length+=cell.length+2;
    }
    if (cells.length) readings.push(prefix+cells.join("; "));
  }
  return [
    "[Scenario custom statistic influences - qualitative guidance]",
    "These scenario-authored relationships describe possible pressures, incentives and consequences, not new measurements, automatic modifiers, scheduled events, or permission to act for a human polity. Use established readings and other campaign evidence; a high value need not cause a fresh event every turn. Respect difficulty, existing canon, native mechanics, authority and all mutation contracts. Only record actual supported outcomes through the existing allowed operations. Do not treat missing or omitted readings as zero, invent a reading to trigger a consequence, or disclose private knowledge to another actor without canonical evidence.",
    ...rows.map(row => row.key+" ("+JSON.stringify(row.label)+"): "+JSON.stringify(row.simulationInfluence)),
    "Recorded opening readings"+(date?" on "+date:"")+" for selected actors (not projected to the end of the segment):",
    ...(readings.length?readings:["No recorded applicable readings in the selected scope."]),
    ...(omitted?["Some recorded readings are omitted by the context budget; omitted values are unknown to this request."]:[]),
    "For other actors, use existing power_info lookups when available; otherwise do not assume their values.",
  ].join("\n");
};
