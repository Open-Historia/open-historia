/*! Open Historia — initialise the Modern Day power ledger. AGPL-3.0-or-later (see LICENSE). */
import { useEffect } from "react";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { mutateWorldState } from "../../runtime/gameState.js";
import { getLibraryState } from "../../runtime/library.js";
import { needsPowerBaseline, withPowerBaseline } from "../../runtime/modernDayPower.js";
import { getRuntimeSlice } from "../../runtime/runtimeStore.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";

// Only enter a campaign the player has actually opened. The menu, editor,
// rankings and save previews stay read-only. Check again in the write queue.
export function useOpeningPower(id, scenarioId, ready) {
  useEffect(() => {
    if (!ready || !id || scenarioId !== "default") return;
    let active = true;
    const here = () => active && getLibraryState().activeGameId === id && !isSharedMultiplayerSession() && !isSimulationBusy();
    if (!here() || !needsPowerBaseline(getRuntimeSlice("world"), getRuntimeSlice("game"), scenarioId)) return;
    void mutateWorldState(world => {
      if (!here()) return null;
      const next = withPowerBaseline(world, getRuntimeSlice("game"), scenarioId);
      return next === world ? null : next;
    }, { expectedGameId: id }).catch(() => {
      // If the campaign changed, its next completed day or jump can seed
      // the missing record in its own transaction.
    });
    return () => { active = false; };
  }, [id, scenarioId, ready]);
}
