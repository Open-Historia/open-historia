/*! Open Historia — committing a player's settlement after victory. AGPL-3.0-or-later. */
import { dissolvePolity, normalizeEventEntry } from "../../runtime/gameState.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { tradeEnabled } from "../../runtime/modernDayTrade.js";
import { diplomacyPatch } from "./diplomacyReports.js";
import { settleVictory } from "./warAndPeace.js";

// Use the same rule for opening, showing and signing a conference as
// for the national accounts it will merge. A guest has no local seats.
export const soloSettlement = game => Boolean(game?.country && !game.humanCountries?.length &&
  !isSharedMultiplayerSession());

// The terms, change of borders, national accounts and public notice are
// one publication. If the national books cannot be joined, leave the
// decision open. A title alone must not retire an unrelated government.
export function victoryPatch(state, decision, { catalog, scenarioId, t, nameOf, words }) {
  const { world, game, events = [] } = state;
  if (!decision || !soloSettlement(game) || game.country !== decision.winner) return null;
  const { warId, winner, loser, stamp, terms } = decision;
  const { gameDate: date, round } = game;
  const applied = settleVictory(world, { warId, winner, loser, stamp, terms, date, round, regions: catalog });
  if (applied === world) return null;
  const treaty = applied.peaceTreaties?.findLast(row => row.warId === warId && row.by === "settled" && row.date === date);
  if (!treaty || (loser && treaty.to !== loser) || world.peaceTreaties?.some(row => row.id === treaty.id)) return null;
  const patch = diplomacyPatch(state, applied, scenarioId, t, nameOf, catalog);
  const subject = treaty.to;
  if (!patch?.world) return null;
  if (treaty.terms.annexed && patch.world.polityOverrides?.[subject]?.status !== "dissolved") {
    if (tradeEnabled(world, { game, scenarioId })) return null;
    const next = structuredClone(patch.world);
    if (!dissolvePolity(next, subject, { heir: treaty.from, date, eventId: treaty.id })) return null;
    patch.world = next;
  }
  const id = "settlement-" + treaty.id;
  const existing = patch.events ?? events;
  if (existing.some(row => row.id === id)) return null;
  const event = normalizeEventEntry({ id, date, round, warId, source: "diplomacy", kind: "world",
    title: t("Peace treaty") + " · " + nameOf(treaty.from) + " / " + nameOf(subject),
    description: words(treaty.terms).join("\n"), playerRelated: true, notable: true, importance: "major",
  }, existing.length);
  return event ? { ...patch, events: [...existing, event] } : null;
}
