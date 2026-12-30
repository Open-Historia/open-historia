/*! Open Historia — the war room's writes on the forces engine © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
//
// Everything the war room (GameUI/forcesRoom.jsx) changes of the player's
// forces goes through here as an op (runtime/forces/ops.js): an order for
// formations picked out, an order called off, an army made or broken up, men
// called up, formations stood down.
//
// Through the write queue, on the world as it stands when the write's turn
// comes, so it cannot put back a world another writer has changed since. A
// turn that is running is working on the world it began with and will write
// over anything written under it: nothing is written until it has landed, and
// the caller is told so.
//
// In a shared game the world is the host's: the page asks (request "forces"),
// the host checks the formations are the asker's and writes the same op, and
// the next view shows it. A refusal is thrown with the host's reason.
//
// Runs under bare node: the world store and the ops both do.

import { inSharedGame, requestFromHost } from "../multiplayer/client/sharedGameBridge.js";
import { applyForcesOp, atWarWith, cleanForcesOp } from "./forces/ops.js";
import { mutateCanonicalTurnState } from "./gameState.js";
import { manualBranches, takingCommand } from "./commandTransfer.js";
import { eraOf } from "./unitMotion.js";
import { armsOf } from "./unitTypeSets.js";
import { industrialCampaign } from "./industry.js";
import { eraSettingOf } from "./warSettings.js";

export const FORCES_TURN_RUNNING = "A turn is being resolved: orders are taken once it has landed.";

// Applies one op for the player. Resolves with what the op made of it (the
// order given, the army made, how many were called up), throws with a reason a
// person can read when it was refused.
//   turnRunning  whether a turn is being resolved on this page (AI/simulationStatus.js)
//   fieldable    how many formations the player's country can field in all, for a call-up (the host of a shared
//                game works out its own)
//   by           "general" where one of the player's generals gives the order for him (Game/AI/armyGeneral.js):
//                the order is then told as the general's. Anything else is the player's own
//   men          all the men the player's country's people can give under arms, for a call-up (forces/ops.js
//                reserveLeft): Infinity where nobody counts them (the host of a shared game works out its own)
export const sendForcesOp = async (op, { turnRunning = () => false, fieldable = 0, by = "player", men = Infinity } = {}) => {
  const sent = cleanForcesOp(op);
  if (!sent) throw new Error("Nothing was asked.");
  const general = by === "general";
  if (inSharedGame()) {
    const answer = await requestFromHost("forces", { op: sent, ...(general ? { general: true } : {}) });
    if (!answer.ok) throw new Error(answer.error || "The host did not take that.");
    return {};
  }
  if (turnRunning()) throw new Error(FORCES_TURN_RUNNING);
  let refusal = "";
  let made = {};
  await mutateCanonicalTurnState(({ game, world }) => {
    if (turnRunning()) throw new Error(FORCES_TURN_RUNNING);
    const result = applyForcesOp(world?.forces, sent, { separateBatches: industrialCampaign(world, game), player: game?.country, date: game?.gameDate || game?.startDate, fieldable, men, by: general ? "general" : "player", era: eraOf(String(game?.gameDate ?? ""), eraSettingOf(world)), atWar: atWarWith(world?.wars, game?.country), unitTypes: armsOf(world, { era: eraOf(String(game?.gameDate ?? ""), eraSettingOf(world)), date: String(game?.gameDate ?? "") }).unitTypes });
    if (result.error) {
      refusal = result.error;
      return null;
    }
    made = { order: result.order ?? null, army: result.army ?? null, called: result.called ?? 0 };
    return { world: { ...world, forces: result.forces }, ...takingCommand(game, manualBranches(sent)) };
  });
  if (refusal) throw new Error(refusal);
  return made;
};
