/*! Open Historia — one change to the player's autopilot menu, saved © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The advisor's window and the war room both change the menu (AI/advisorAutopilot.js applyAutopilotOp), through here.
// In a shared game each player's menu is their own and the host keeps it: it is asked to make the change. Throws why
// where it could not be saved.

import { inSharedGame, requestFromHost } from "../../multiplayer/client/sharedGameBridge.js";
import { handsOver, transferCommand } from "../../runtime/commandTransfer.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { mutateCanonicalTurnState, mutateGameData } from "../../runtime/gameState.js";
import { uiString } from "../../runtime/translator.js";
import { withAutopilotOp } from "../AI/advisorAutopilot.js";

export const changeAutopilot = async (op) => {
  if (inSharedGame()) {
    const answer = await requestFromHost("autopilot", { op });
    if (!answer.ok) throw new Error(answer.error || uiString("The host could not save that. Try again."));
    return;
  }
  if (handsOver(op)) {
    await mutateCanonicalTurnState(state => {
      if (isSimulationBusy()) throw new Error(uiString("A turn is running. This can be changed once it ends."));
      return transferCommand(state, op);
    });
  } else await mutateGameData((game) => withAutopilotOp(game, op));
};
