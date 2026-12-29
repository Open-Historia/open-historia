/*! Open Historia — between-turn diplomatic reports. AGPL-3.0-or-later. */
import { dayReports } from "../../runtime/clockNews.js";
import { normalizeEventEntry } from "../../runtime/gameState.js";
import { priceTrade, tradeEnabled } from "../../runtime/modernDayTrade.js";

// Recompute only the ongoing rates. Customs, reserves, interest, payroll
// and monthly treaty payments remain on their normal calendar.
export const tradeAfterDiplomacy = (world, game, scenarioId) =>
  tradeEnabled(world, { game, scenarioId }) ? priceTrade(world) : world;

// These decisions happen outside a clock tick. By the following morning
// they are already part of the opening world. Report the actual transition
// once, never the invitation, a draft, or the text of the conversation.
export function diplomacyPatch({ game, world: before, events = [] }, settled, scenarioId, t, nameOf) {
  if (!settled || settled === before) return null;
  if (before.wars === settled.wars && before.agreements === settled.agreements &&
      before.institutions === settled.institutions && before.polityOverrides === settled.polityOverrides) {
    return { world: settled };
  }
  const world = tradeAfterDiplomacy(settled, game, scenarioId);
  const { country, gameDate: date, round } = game;
  const reports = dayReports({ before, after: world, country }, t, nameOf);
  if (!reports.length) return { world };
  const filed = [...events];
  const known = new Set(events.map(event => event.id));
  let serial = filed.length;
  for (const report of reports) {
    let id;
    do id = "clock-diplomacy-" + round + "-" + date + "-" + serial++;
    while (known.has(id));
    const event = normalizeEventEntry({ ...report, id, date, round }, filed.length);
    if (event) filed.push(event);
  }
  return { world, events: filed };
}
