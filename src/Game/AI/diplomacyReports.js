/*! Open Historia — between-turn diplomatic reports. AGPL-3.0-or-later. */
import { hasActorControl, playerChatsFor } from "../../runtime/playerControlActions.js";
import { replaceActorRecords } from "../../runtime/playerControlTransition.js";
import { withDeclarationLetters } from "./countryLetters.js";
import { completeAccession, resumePeaceEconomy } from "../../runtime/peaceEconomy.js";
import { compareGameDates } from "../../runtime/gameDates.js";
import { settleWarResponses } from "../../runtime/warReactions.js";
import { dayReports } from "../../runtime/clockNews.js";
import { normalizeEventEntry } from "../../runtime/gameState.js";
import { priceTrade, tradeEnabled } from "../../runtime/modernDayTrade.js";

// A peace offer, its answer and the corresponding chat line must not
// outlive each other. Either the line still fits the live thread and both
// documents can be published, or neither half leaves the write queue.
export function withPeaceLetter(state, patch, append) {
  if (!append) return patch;
  if (state.game.humanCountries?.length) return null;
  const before = patch?.chats ?? state.chats;
  const { game, world } = state;
  const mine = playerChatsFor(before, game, world);
  const updated = append(mine, game.gameDate, Boolean(patch));
  if (!Array.isArray(updated) || updated === mine) return null;
  const chats = hasActorControl(game) ? replaceActorRecords(before, updated, game, world, "player") : updated;
  return { ...patch, chats };
}

// Recompute only the ongoing rates. Customs, reserves, interest, payroll
// and monthly treaty payments remain on their normal calendar.
export const tradeAfterDiplomacy = (world, game, scenarioId) =>
  tradeEnabled(world, { game, scenarioId }) ? priceTrade(world) : world;

// A paused declaration must close routes in the very same save. The
// daily calendar will see a standing decision, not a second declaration.
export function immediateResponses(before, world, game, scenarioId, events, t, nameOf) {
  if (!tradeEnabled(world, { game, scenarioId })) return { world, reports: [] };
  const entry = settleWarResponses(before, world, game, game.gameDate, game.gameDate, events, t, nameOf);
  return { world: priceTrade(entry.world), reports: entry.reports };
}

// These decisions happen outside a clock tick. By the following morning
// they are already part of the opening world. Report the actual transition
// once, never the invitation, a draft, or the text of the conversation.
export function diplomacyPatch(state, settled, scenarioId, t, nameOf, catalog) {
  const { game, world: before, events = [] } = state;
  if (!settled || settled === before) return null;
  if (before.wars === settled.wars && before.agreements === settled.agreements &&
      before.institutions === settled.institutions && before.polityOverrides === settled.polityOverrides) {
    return { world: settled };
  }
  const settledEconomy = resumePeaceEconomy(settled, { game, scenarioId, catalog, before });
  for (const treaty of settled.peaceTreaties ?? []) {
    const pair = treaty.terms?.annexed;
    if (!pair?.country || (pair.by !== game.country && !settled.wars?.some(w =>
      w.outcome?.chair === game.country && w.outcome.signatures?.some(row => row.id === treaty.id))) ||
      before.peaceTreaties?.some(old => old.id === treaty.id)) continue;
    if (!completeAccession(before, settledEconomy, { game, scenarioId, source: pair.country, host: pair.by })) return null;
  }
  const reactions = immediateResponses(before, settledEconomy, game, scenarioId, events, t, nameOf);
  const world = reactions.world;
  const { country, gameDate: date, round } = game;
  const reports = dayReports({ before, after: world, country }, t, nameOf);
  if (!reports.length && !reactions.reports.length) return { world };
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
  for (const story of reactions.reports) {
    const event = normalizeEventEntry(story, filed.length);
    if (event && !known.has(event.id)) filed.push(event);
  }
  return withDeclarationLetters(state, { world, events: filed }, filed.slice(events.length), t);
}

// Between two clock ticks dayReports sees a single change of status.
// A jump can finish weeks later. Emit the same report at the actual
// boundary, after settlement. Never describe a cancelled resumption.
export function expiryReports(before, after, fromDate, game, existing, t, nameOf) {
  const opening = before?.wars?.filter?.(war => war?.status === "ceasefire" && war.ceasefireUntil);
  if (!opening?.length || !fromDate || !game?.gameDate) return [];
  const final = new Map((after.wars ?? []).map(war => [war.id, war]));
  const known = new Set(existing.map(event => event.id));
  const result = [];
  const seen = new Set();
  for (const was of opening) {
    const date = was.ceasefireUntil;
    if (compareGameDates(date, fromDate) <= 0 || compareGameDates(date, game.gameDate) > 0) continue;
    const now = final.get(was.id);
    if (!now || now.startedDate !== was.startedDate || (now.status !== "active" &&
        !(now.status === "ended" && now.endedDate && compareGameDates(now.endedDate, date) > 0))) continue;
    const sides = [was.sideA, was.sideB].map(side => [...side].sort().join("|")).sort();
    const pair = JSON.stringify([date, sides]);
    if (seen.has(pair)) continue;
    const [report] = dayReports({ country: game.country, before: { wars: [was] },
      after: { wars: [{ ...now, status: "active", sideA: was.sideA, sideB: was.sideB }] } }, t, nameOf);
    if (!report) continue;
    seen.add(pair);
    if (existing.some(event => event?.date === date && event.warId === was.id && event.title === report.title)) continue;
    let serial = result.length;
    let id;
    do id = "clock-resume-" + game.round + "-" + date + "-" + serial++;
    while (known.has(id));
    const event = normalizeEventEntry({ ...report, id, date, round: game.round }, existing.length + result.length);
    if (event) { known.add(id); result.push(event); }
  }
  return result.sort((a, b) => compareGameDates(a.date, b.date));
}

// Insert each notice before the account of the fighting on that day.
// Leave the relative order and identities of every other event alone.
export function includeExpiries(events, additions, current) {
  for (const item of additions) {
    const index = events.findIndex(event => current.has(event.id) && event.date && compareGameDates(event.date, item.date) >= 0);
    events.splice(index === -1 ? events.length : index, 0, item);
  }
}
