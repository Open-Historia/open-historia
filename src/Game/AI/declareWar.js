/*! Open Historia — immediate declarations in continuous time. AGPL-3.0-or-later (see LICENSE). */
import { withDeclarationLetters } from "./countryLetters.js";
import { applyWarUpdates } from "./nativeWarLedger.js";
import { immediateResponses } from "./diplomacyReports.js";
import { settleAlliances } from "./warAndPeace.js";
import { normalizeEventEntry } from "../../runtime/gameState.js";
import { humanCountriesOf, isSharedGame } from "../../runtime/humanPolities.js";
import { contentWarId } from "../../runtime/warRecord.js";
import { currentResponses } from "../../runtime/warMeasures.js";
import { declarationFor } from "../../runtime/warDeclaration.js";

// Project the same alliance calls and trade decisions in the confirmation
// and in the actual order. This step never creates messages or saves data.
function projectDeclaration(state, request, title, regions, { scenarioId, nameOf = key => key, t = key => key } = {}) {
  const { game, world, events } = state;
  if (game.country !== request.actor || !game.gameDate || isSharedGame(game)) return null;
  const current = declarationFor(world, game.country, request.target);
  if (!current || current.review !== request.review) return null;
  const { attacker, defender } = current;
  const { gameDate: date, round } = game;
  const actors = [attacker], opponents = [defender];
  const id = contentWarId({ sideA: actors, sideB: opponents, startedDate: date });
  const event = normalizeEventEntry({
    id: 'declaration-' + id + '-' + events.length, title, date, round, source: "clock",
    description: nameOf(attacker) + " / " + nameOf(defender), playerRelated: true, kind: "world",
    combatants: [attacker, defender], warId: id,
  });
  if (!event || events.some(e => e.id === event.id)) return null;
  const result = applyWarUpdates({
    world, updates: [{ id, op: "start", actors, opponents, eventIds: [event.id] }],
    events: [event], stopDate: date, round,
  });
  if (result.appliedIds.length !== 1) return null;
  const next = settleAlliances({
    world: result.world, baseWorld: world, isolated: true, date, round, players: humanCountriesOf(game), regions,
  });
  const recorded = { ...event, warId: result.appliedIds[0] };
  const reactions = immediateResponses(world, next, game, scenarioId, [recorded], t, nameOf);
  const response = currentResponses(reactions.world).find(entry => entry.warId === recorded.warId);
  const review = JSON.stringify(response?.decisions.map(r => [r.from, r.sector]) ?? []);
  return { reactions, recorded, response, review, defender };
}

export function declarationForecast(game, world, request, regions, scenarioId) {
  const projection = projectDeclaration({ game, world, events: [] }, request, "War declared", regions, { scenarioId });
  return projection && { entry: projection.response, review: projection.review };
}

// Write the shared ledger and its event together. A line of chat, a draft
// and a queued action are never authority to start a war.
export const declarationPatch = (state, request, title, regions, options) => {
  const projection = projectDeclaration(state, request, title, regions, options);
  if (!projection || (request.responses != null && request.responses !== projection.review)) return null;
  const { reactions, recorded, defender } = projection;
  const { events } = state;
  const { t = key => key } = options ?? {};
  const entries = [recorded];
  for (const story of reactions.reports) {
    const entry = normalizeEventEntry(story, events.length + entries.length);
    if (entry && !events.some(row => row.id === entry.id)) entries.push(entry);
  }
  const patch = { world: reactions.world, events: [...events, ...entries] };
  return withDeclarationLetters(state, patch, entries, t, defender);
};
