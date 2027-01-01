/*! Open Historia — one day of military time, AGPL-3.0-or-later (see LICENSE). */
import { addGameDays } from "../../runtime/gameDates.js";
import { applyCountryStatPatchToWorld, applyEventImpactsToWorld, withPeaceBorders } from "../../runtime/gameState.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { logForcesWars } from "../../runtime/forces/warLog.js";
import { withTurnSeaBattles } from "../../runtime/naval/record.js";
import { inSharedGame, isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { turnBlockades, withBlockadeEconomy, withFrontManpower } from "./frontApply.js";
import { forcesOn, releaseClockWorker, runClockInWorker, withForcesWar, withTurnForces } from "./forcesApply.js";
import { forcesOnEvents } from "./forcesTurn.js";

const fields = ["regionOwnershipOverrides", "regionSovereigntyOverrides", "regionClaimants",
  "settledRegionClaims", "groupAreas", "groups", "defunctGroups", "polityOverrides"];
const list = value => Array.isArray(value) ? value : [];
const fold = value => String(value ?? "").trim().toLowerCase();
let generation = 0;

export const releaseClockForces = () => {
  generation++;
  releaseClockWorker();
};

// Apply only native military consequences. The caller owns the date, ledger,
// campaign revision, order checks and atomic save. Never apply the events twice.
export const clockDayResult = ({ world, game, result, resumed = false }) => {
  const toDate = addGameDays(game.gameDate, 1);
  if (!toDate || result?.days !== 1 || !result.forces || result.forces.clock !== (world.forces?.clock ?? 0) + 1)
    throw new Error("The military clock did not advance one day.");
  const wars = list(world.wars);
  const warOf = (from, to) => wars.find(war => war.status !== "ended"
    && [[war.sideA, war.sideB], [war.sideB, war.sideA]].some(([one, other]) =>
      list(one).some(name => fold(name) === fold(from)) && list(other).some(name => fold(name) === fold(to))))?.id ?? "";
  const { events } = forcesOnEvents([], result.flips, { players: humanCountriesOf(game), warOf,
    wars, captures: result.captures, incursions: result.incursions });
  let next = withTurnForces(withPeaceBorders(world, result.peaceBorders), result);
  if (result.flips.length) {
    // A battlefield changes control, preserving legal title. Use the same
    // territorial semantics as a jump, without ticking unrelated systems.
    const applied = applyEventImpactsToWorld({ world: next, events, round: game.round }).world;
    for (const key of fields) if (JSON.stringify(world[key]) !== JSON.stringify(applied[key])) next[key] = applied[key];
  }
  next = withFrontManpower(next, result, applyCountryStatPatchToWorld);
  next.forcesWarLog = logForcesWars(world.forcesWarLog, { wars, result, date: toDate });
  if (result.seas) {
    const sea = { ...result.seas, fromDate: game.gameDate, days: 1 };
    next.seaBattles = withTurnSeaBattles(world.seaBattles, sea.battles, game.round);
    next.blockades = turnBlockades(world, { sea });
    next = withBlockadeEconomy(next, { sea }, applyCountryStatPatchToWorld);
  }
  return { world: next, keys: Object.keys(next).filter(key => next[key] !== world[key]), events, toDate,
    ...(result.borderPresence && { borderPresence: result.borderPresence }),
    enabled: true, resumed, days: 1, fronts: withForcesWar(null, result), battles: result.battles,
    losses: result.losses, incidents: result.incidents, incursions: result.incursions, asks: result.asks };
};

export const forecastClockDay = async ({ world, game, campaignId, loadRegions, signal }) => {
  const token = generation;
  const check = () => {
    if (signal?.aborted || token !== generation) throw new DOMException("Clock stopped.", "AbortError");
    if (inSharedGame() || isSharedMultiplayerSession() || game?.humanCountries?.length)
      throw new Error("The military clock requires a solo campaign.");
  };
  check();
  const toDate = addGameDays(game?.gameDate, 1);
  if (!toDate || !world || !campaignId) throw new Error("Missing campaign or calendar date.");
  if (!forcesOn(world)) return { world, keys: [], events: [], enabled: false, resumed: false, days: 0,
    toDate, fronts: withForcesWar(null, {}), battles: [], losses: [], incidents: [], incursions: [], asks: [] };
  const fought = await runClockInWorker({ world, game, campaignId, loadRegions, signal });
  check();
  if (!forcesOn(world)) throw new DOMException("Military clock disabled.", "AbortError");
  return clockDayResult({ world, game, ...fought });
};
