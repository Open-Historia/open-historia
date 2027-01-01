/*! Open Historia — public expulsion of an identified agent. AGPL-3.0-or-later. */
import { normalizeEventEntry } from "../../runtime/gameState.js";
import { spyEventForLedger } from "../../runtime/spycraft.js";
import { translatedSpyReport } from "../../runtime/spyOrderReports.js";
import { applySettledRelationUpdates, canonicalDiplomaticPolity, relationStatusForScore } from "./nativeDiplomaticDirector.js";

// An expulsion leaves relations at least strained. Use the same rule for
// an immediate decision and an exposure settled together with a turn.
export function exposureUpdate(spy, eventId, { world, round, index, updates = [], canonical }) {
  const owner = canonical(spy.owner), target = canonical(spy.target);
  if (!owner || !target || owner === target) return null;
  const samePair = record => {
    const a = canonical(record?.a), b = canonical(record?.b);
    return (a === owner && b === target) || (a === target && b === owner);
  };
  const latest = [...updates].reverse().find(samePair);
  const old = world.relations?.find(samePair);
  const base = Number.isFinite(Number(latest?.score)) ? Number(latest.score)
    : Number.isFinite(Number(old?.score)) ? Number(old.score) : 0;
  const score = Math.max(-100, Math.min(-31, Math.round(base) - 20));
  return {
    id: "relation-update-espionage-" + round + "-" + index,
    a: owner, b: target, score, status: relationStatusForScore(score),
    eventIndexes: [], eventIds: [eventId],
    summary: "Public exposure of " + owner + "'s espionage operation in " + target + ".",
  };
}

export function expulsionPatch({ world: before, game, events }, world, spyId, t, nameOf) {
  const held = before.spies?.find(row => row.id === spyId);
  const spy = world.spies?.find(row => row.id === spyId);
  if (game.humanCountries?.length || held?.status !== "discovered" || held.identified === false ||
      !spy?.owner || spy.status !== "exposed" || held.owner !== spy.owner || held.target !== spy.target ||
      String(spy.target || "").trim().toLowerCase() !== game.country.trim().toLowerCase()) return { world };
  const { gameDate: date, round = 0 } = game;
  const notice = { kind: "exposed", spyId };
  const report = translatedSpyReport({ date, round, kind: "world", source: "espionage", notable: true },
    notice, spy, t, nameOf);
  const ids = new Set(events.map(e => e.id));
  let index = events.length;
  while (ids.has("expulsion-" + round + "-" + index)) index++;
  const event = normalizeEventEntry({ ...spyEventForLedger(report, notice, spy, [game.country]),
    id: "expulsion-" + round + "-" + index }, index);
  if (!event) return { world };
  const change = exposureUpdate(spy, event.id, { world, round, index,
    canonical: name => canonicalDiplomaticPolity(name, world) });
  const result = change ? applySettledRelationUpdates({
    world, updates: [change], events: [event], stopDate: date, round,
  }).world : world;
  return { world: result, events: [...events, event] };
}
